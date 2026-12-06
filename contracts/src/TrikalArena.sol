// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {INonfungiblePositionManager, IUniswapV3PoolSlot0, IERC20Min, IHederaTokenService} from "./interfaces/ISaucerSwapV2.sol";

/// @title TrikalArena
/// @notice Holds one owner's liquidity for one SaucerSwap V2 pool on Hedera, and lets several
/// strategies compete for the right to manage it. Strategy 0 is a simple volatility rule; the
/// others are AI agents. Each strategy runs a shadow position off-chain; a scorer key posts every
/// strategy's result for each window, computed from public market data. The vault follows the
/// strategy with the best sum over the most recent windows (the leader). Ties keep the current
/// leader, and the rule leads first, so an AI gets the money only by out-scoring the rule.
/// Sticky handover (test 3, replay/data/preregistration-v3.json): a challenger takes over only when
/// its recent sum beats the leader's by more than `handoverMargin`, at `handoverConfirms` settled
/// windows in a row. With the defaults (margin 0, one confirmation) any strict lead hands over.
/// A proposal is accepted only on behalf of the leader; it is then checked against the owner's
/// limits, waits a fixed delay, is checked again, and only then moves the liquidity.
/// Same money-handling code as TrikalVault (the first, two-way version, kept as history).
contract TrikalArena {
    // ---------------------------------------------------------------- types

    enum Status {
        None,
        Pending, // accepted, waiting for the delay
        Executed, // liquidity moved
        Held, // agent chose not to move
        Rejected // refused by a limit; reason code stored
    }

    // Reason codes for Rejected. Kept as small numbers so the HCS log and the
    // web page can show a plain sentence for each.
    uint8 public constant R_NONE = 0;
    uint8 public constant R_PAUSED = 1;
    uint8 public constant R_BAD_RANGE = 2; // lower >= upper or not on tick spacing
    uint8 public constant R_TOO_NARROW = 3;
    uint8 public constant R_TOO_WIDE = 4;
    uint8 public constant R_PRICE_NEAR_EDGE = 5; // current price outside range minus margin
    uint8 public constant R_COOLDOWN = 6;
    uint8 public constant R_DAILY_CAP = 7;
    uint8 public constant R_RULE_MODE = 8; // the rule leads and the range differs from the rule's
    uint8 public constant R_EXPIRED = 9; // executed too late
    uint8 public constant R_NOT_LEADER = 10; // proposed on behalf of a strategy that does not lead

    uint8 public constant MAX_STRATEGIES = 4;
    uint8 public constant RULE = 0; // strategy 0 is the rule

    struct Policy {
        int24 minWidth; // ticks, upper - lower
        int24 maxWidth; // ticks
        int24 edgeMargin; // ticks the current price must sit inside the range at execution
        uint32 minDelay; // seconds between propose and execute
        uint32 maxAge; // seconds after which a pending proposal can no longer execute
        uint32 cooldown; // seconds between two executed moves
        uint8 maxMovesPerDay;
        uint64 maxMintFee; // tinybars the vault may send per mint
        uint8 scoreWindows; // how many recent scored windows decide the leader
    }

    struct Decision {
        uint64 proposedAt;
        uint8 strategy; // whose choice this is
        int24 lower;
        int24 upper;
        int24 ruleLower;
        int24 ruleUpper;
        int24 tickAtProposal;
        Status status;
        uint8 reason;
        bool hold;
        bytes32 reasonHash; // keccak256 of the agent's written reason (full text is on HCS)
    }

    struct Score {
        uint64 settledAt;
        uint64 fromDecision;
        uint64 toDecision;
        int64[4] bps; // each strategy's result for the window (index = strategy), hundredths of a bp
        int64 holdBps; // just holding both tokens
        bytes32 evidenceHash; // hash of the inputs file anyone can recompute
    }

    // ------------------------------------------------------------ immutables

    INonfungiblePositionManager public immutable npm;
    address public immutable pool;
    address public immutable token0;
    address public immutable token1;
    uint24 public immutable fee;
    int24 public immutable tickSpacing;
    address public constant HTS = address(0x167);

    // ----------------------------------------------------------------- state

    address public owner;
    address public agent;
    address public scorer;
    bool public paused;
    uint8 public strategyCount;
    uint8 public leader; // starts as the rule
    Policy public policy;

    uint256 public positionSN; // current LP NFT serial number, 0 when none
    uint64 public lastMoveAt;
    uint64 public movesDay; // UTC day index of movesToday
    uint8 public movesToday;

    int64 public handoverMargin; // hundredths of a bp; a challenger must lead by more than this
    uint8 public handoverConfirms = 1; // settled windows in a row the challenger must lead by the margin
    uint8 public challenger = NO_CHALLENGER; // strategy currently building a streak
    uint8 public streak; // its windows in a row so far
    uint8 public constant NO_CHALLENGER = type(uint8).max;

    Decision[] internal _decisions;
    Score[] internal _scores;

    // --------------------------------------------------------------- events

    event Proposed(uint256 indexed id, uint8 strategy, int24 lower, int24 upper, int24 ruleLower, int24 ruleUpper, bool hold, bytes32 reasonHash, int24 tick);
    event Rejected(uint256 indexed id, uint8 reason, int24 tick);
    event Held(uint256 indexed id);
    event Executed(
        uint256 indexed id,
        uint256 positionSN,
        uint128 liquidity,
        uint256 used0,
        uint256 used1,
        uint256 collected0,
        uint256 collected1,
        int24 tick
    );
    event Settled(uint256 indexed scoreId, uint64 fromDecision, uint64 toDecision, int64[4] bps, int64 holdBps, bytes32 evidenceHash);
    event LeaderChanged(uint8 from, uint8 to, int256[4] sums);
    event Challenge(uint8 challenger, uint8 streak, int256[4] sums);
    event HandoverSet(int64 margin, uint8 confirms);
    event StrategyAdmitted(uint8 strategy);
    event PolicyChanged(Policy policy);
    event RoleChanged(bytes32 role, address account);
    event PausedSet(bool paused);
    event Withdrawn(address to, uint256 amount0, uint256 amount1, uint256 hbar);

    // ------------------------------------------------------------ modifiers

    error NotOwner();
    error NotAgent();
    error NotScorer();
    error BadId();
    error NotPending();
    error TooEarly();
    error AssociateFailed(address token, int64 code);
    error TransferFailed();
    error BadScores();
    error BadStrategyCount();
    error BadHandover();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    modifier onlyScorer() {
        if (msg.sender != scorer) revert NotScorer();
        _;
    }

    // ---------------------------------------------------------- constructor

    constructor(
        address _npm,
        address _pool,
        address _token0,
        address _token1,
        uint24 _fee,
        int24 _tickSpacing,
        address _agent,
        address _scorer,
        Policy memory _policy,
        uint8 _strategyCount
    ) {
        if (_strategyCount < 2 || _strategyCount > MAX_STRATEGIES) revert BadStrategyCount();
        strategyCount = _strategyCount;
        npm = INonfungiblePositionManager(_npm);
        pool = _pool;
        token0 = _token0;
        token1 = _token1;
        fee = _fee;
        tickSpacing = _tickSpacing;
        owner = msg.sender;
        agent = _agent;
        scorer = _scorer;
        policy = _policy;
        emit PolicyChanged(_policy);
    }

    receive() external payable {}

    // ------------------------------------------------------------- owner ops

    /// @notice Associate the vault with the pool tokens and the LP NFT token (Hedera needs this
    /// before the vault can hold them).
    function associate(address[] calldata tokens) external onlyOwner {
        for (uint256 i; i < tokens.length; ++i) {
            int64 code = IHederaTokenService(HTS).associateToken(address(this), tokens[i]);
            // 22 = SUCCESS, 194 = TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT
            if (code != 22 && code != 194) revert AssociateFailed(tokens[i], code);
        }
    }

    function setPolicy(Policy calldata p) external onlyOwner {
        policy = p;
        emit PolicyChanged(p);
    }

    /// @notice Set the sticky handover. Resets any challenge in progress.
    function setHandover(int64 margin, uint8 confirms) external onlyOwner {
        if (margin < 0 || confirms == 0) revert BadHandover();
        handoverMargin = margin;
        handoverConfirms = confirms;
        challenger = NO_CHALLENGER;
        streak = 0;
        emit HandoverSet(margin, confirms);
    }

    /// @notice Open one more seat for a strategy. Its scores count from the next settled window.
    function admitStrategy() external onlyOwner {
        if (strategyCount >= MAX_STRATEGIES) revert BadStrategyCount();
        emit StrategyAdmitted(strategyCount);
        strategyCount += 1;
    }

    function setAgent(address a) external onlyOwner {
        agent = a;
        emit RoleChanged("agent", a);
    }

    function setScorer(address s) external onlyOwner {
        scorer = s;
        emit RoleChanged("scorer", s);
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit PausedSet(p);
    }

    function transferOwnership(address o) external onlyOwner {
        owner = o;
        emit RoleChanged("owner", o);
    }

    /// @notice Exit the position and send every token and all HBAR to the owner.
    /// The agent has no path to this.
    function withdrawAll() external onlyOwner {
        _exitPosition(block.timestamp);
        uint256 b0 = IERC20Min(token0).balanceOf(address(this));
        uint256 b1 = IERC20Min(token1).balanceOf(address(this));
        if (b0 > 0 && !IERC20Min(token0).transfer(owner, b0)) revert TransferFailed();
        if (b1 > 0 && !IERC20Min(token1).transfer(owner, b1)) revert TransferFailed();
        uint256 hb = address(this).balance;
        if (hb > 0) {
            (bool ok,) = owner.call{value: hb}("");
            if (!ok) revert TransferFailed();
        }
        emit Withdrawn(owner, b0, b1, hb);
    }

    // ------------------------------------------------------------- agent ops

    /// @notice Record a decision on behalf of `strategy`. Never reverts on a limit: a refused
    /// proposal is stored with its reason, so refusals are as visible on-chain as accepted moves.
    function propose(uint8 strategy, int24 lower, int24 upper, int24 ruleLower, int24 ruleUpper, bool hold, bytes32 reasonHash)
        external
        onlyAgent
        returns (uint256 id)
    {
        int24 tick = currentTick();
        id = _decisions.length;
        _decisions.push(
            Decision({
                proposedAt: uint64(block.timestamp),
                strategy: strategy,
                lower: lower,
                upper: upper,
                ruleLower: ruleLower,
                ruleUpper: ruleUpper,
                tickAtProposal: tick,
                status: Status.Pending,
                reason: R_NONE,
                hold: hold,
                reasonHash: reasonHash
            })
        );
        emit Proposed(id, strategy, lower, upper, ruleLower, ruleUpper, hold, reasonHash, tick);

        if (paused) return _reject(id, R_PAUSED, tick);
        if (strategy != leader) return _reject(id, R_NOT_LEADER, tick);
        if (hold) {
            _decisions[id].status = Status.Held;
            emit Held(id);
            return id;
        }
        uint8 r = checkStatic(strategy, lower, upper, ruleLower, ruleUpper);
        if (r != R_NONE) return _reject(id, r, tick);
    }

    /// @notice Move the liquidity for an accepted proposal, after the delay, if the limits still hold.
    /// @param mintFeeTinybar HBAR (tinybars) to send with mint; capped by policy.maxMintFee.
    function execute(uint256 id, uint256 amount0Min, uint256 amount1Min, uint256 mintFeeTinybar)
        external
        onlyAgent
        returns (bool moved)
    {
        if (id >= _decisions.length) revert BadId();
        Decision storage d = _decisions[id];
        if (d.status != Status.Pending) revert NotPending();
        if (block.timestamp < d.proposedAt + policy.minDelay) revert TooEarly();

        int24 tick = currentTick();
        uint8 r = checkDynamic(d, tick);
        if (r == R_NONE) r = checkStatic(d.strategy, d.lower, d.upper, d.ruleLower, d.ruleUpper); // leader or policy may have changed
        if (r != R_NONE) {
            _reject(id, r, tick);
            return false;
        }

        (uint256 c0, uint256 c1) = _exitPosition(block.timestamp);
        (uint256 sn, uint128 liq, uint256 used0, uint256 used1) = _mint(d.lower, d.upper, amount0Min, amount1Min, mintFeeTinybar);

        positionSN = sn;
        d.status = Status.Executed;
        _countMove();
        emit Executed(id, sn, liq, used0, used1, c0, c1, tick);
        return true;
    }

    // ------------------------------------------------------------ scorer ops

    /// @notice Post every strategy's result for one scoring window (index = strategy). The numbers
    /// are computed off-chain from public pool data by `npm run score`; evidenceHash is the hash of
    /// that input file so anyone can recompute it. The vault then picks the leader.
    function settle(uint64 fromDecision, uint64 toDecision, int64[] calldata bps, int64 holdBps, bytes32 evidenceHash)
        external
        onlyScorer
        returns (uint256 scoreId)
    {
        if (bps.length != strategyCount) revert BadScores();
        int64[4] memory b;
        for (uint256 j; j < bps.length; ++j) b[j] = bps[j];
        scoreId = _scores.length;
        _scores.push(Score(uint64(block.timestamp), fromDecision, toDecision, b, holdBps, evidenceHash));
        emit Settled(scoreId, fromDecision, toDecision, b, holdBps, evidenceHash);

        int256[4] memory sums = recentSums();
        uint8 best = leader;
        for (uint8 j; j < strategyCount; ++j) {
            if (sums[j] > sums[best]) best = j; // strictly better; ties keep the current leader
        }
        if (best != leader && sums[best] - sums[leader] > handoverMargin) {
            streak = challenger == best ? streak + 1 : 1;
            challenger = best;
            if (streak >= handoverConfirms) {
                emit LeaderChanged(leader, best, sums);
                leader = best;
                challenger = NO_CHALLENGER;
                streak = 0;
            } else {
                emit Challenge(best, streak, sums);
            }
        } else {
            challenger = NO_CHALLENGER;
            streak = 0;
        }
    }

    // ---------------------------------------------------------------- views

    function currentTick() public view returns (int24 tick) {
        (, tick,,,,,) = IUniswapV3PoolSlot0(pool).slot0();
    }

    /// @notice Limits that do not depend on time or price: who may move, and the shape of the range.
    function checkStatic(uint8 strategy, int24 lower, int24 upper, int24 ruleLower, int24 ruleUpper) public view returns (uint8) {
        if (strategy != leader) return R_NOT_LEADER;
        if (lower >= upper || lower % tickSpacing != 0 || upper % tickSpacing != 0) return R_BAD_RANGE;
        int24 width = upper - lower;
        if (width < policy.minWidth) return R_TOO_NARROW;
        if (width > policy.maxWidth) return R_TOO_WIDE;
        if (leader == RULE && (lower != ruleLower || upper != ruleUpper)) return R_RULE_MODE;
        return R_NONE;
    }

    function checkDynamic(Decision storage d, int24 tick) internal view returns (uint8) {
        if (paused) return R_PAUSED;
        if (block.timestamp > d.proposedAt + policy.maxAge) return R_EXPIRED;
        if (tick < d.lower + policy.edgeMargin || tick >= d.upper - policy.edgeMargin) return R_PRICE_NEAR_EDGE;
        if (lastMoveAt != 0 && block.timestamp < lastMoveAt + policy.cooldown) return R_COOLDOWN;
        if (_day() == movesDay && movesToday >= policy.maxMovesPerDay) return R_DAILY_CAP;
        return R_NONE;
    }

    /// @notice Each strategy's sum over the most recent `scoreWindows` windows (index = strategy).
    function recentSums() public view returns (int256[4] memory sums) {
        uint256 n = _scores.length;
        uint256 k = policy.scoreWindows == 0 ? 1 : policy.scoreWindows;
        uint256 start = n > k ? n - k : 0;
        for (uint256 i = start; i < n; ++i) {
            for (uint256 j; j < MAX_STRATEGIES; ++j) sums[j] += _scores[i].bps[j];
        }
    }

    function decisionCount() external view returns (uint256) {
        return _decisions.length;
    }

    function scoreCount() external view returns (uint256) {
        return _scores.length;
    }

    function decision(uint256 id) external view returns (Decision memory) {
        return _decisions[id];
    }

    function score(uint256 id) external view returns (Score memory) {
        return _scores[id];
    }

    // ------------------------------------------------------------- internal

    function _reject(uint256 id, uint8 reason, int24 tick) internal returns (uint256) {
        _decisions[id].status = Status.Rejected;
        _decisions[id].reason = reason;
        emit Rejected(id, reason, tick);
        return id;
    }

    /// @dev Collects earned fees first (reported as c0/c1), then removes the liquidity and collects
    /// the principal. Fees and principal are reported separately so the score can use real fees.
    function _exitPosition(uint256 deadline) internal returns (uint256 c0, uint256 c1) {
        uint256 sn = positionSN;
        if (sn == 0) return (0, 0);
        INonfungiblePositionManager.CollectParams memory all = INonfungiblePositionManager.CollectParams({
            tokenSN: sn,
            recipient: address(this),
            amount0Max: type(uint128).max,
            amount1Max: type(uint128).max
        });
        (c0, c1) = npm.collect(all);
        (,,,,, uint128 liq,,,,) = npm.positions(sn);
        if (liq > 0) {
            npm.decreaseLiquidity(
                INonfungiblePositionManager.DecreaseLiquidityParams({
                    tokenSN: sn,
                    liquidity: liq,
                    amount0Min: 0,
                    amount1Min: 0,
                    deadline: deadline
                })
            );
            npm.collect(all);
        }
        // The empty NFT stays in the vault; burning it needs an HTS allowance and gains nothing.
        positionSN = 0;
    }

    function _mint(int24 lower, int24 upper, uint256 amount0Min, uint256 amount1Min, uint256 mintFeeTinybar)
        internal
        returns (uint256 sn, uint128 liq, uint256 used0, uint256 used1)
    {
        uint256 b0 = IERC20Min(token0).balanceOf(address(this));
        uint256 b1 = IERC20Min(token1).balanceOf(address(this));
        IERC20Min(token0).approve(address(npm), b0);
        IERC20Min(token1).approve(address(npm), b1);
        uint256 feeToSend = mintFeeTinybar > policy.maxMintFee ? policy.maxMintFee : mintFeeTinybar;
        (sn, liq, used0, used1) = npm.mint{value: feeToSend}(
            INonfungiblePositionManager.MintParams({
                token0: token0,
                token1: token1,
                fee: fee,
                tickLower: lower,
                tickUpper: upper,
                amount0Desired: b0,
                amount1Desired: b1,
                amount0Min: amount0Min,
                amount1Min: amount1Min,
                recipient: address(this),
                deadline: block.timestamp
            })
        );
        npm.refundETH();
    }

    function _countMove() internal {
        uint64 day = _day();
        if (day != movesDay) {
            movesDay = day;
            movesToday = 0;
        }
        movesToday += 1;
        lastMoveAt = uint64(block.timestamp);
    }

    function _day() internal view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }
}
