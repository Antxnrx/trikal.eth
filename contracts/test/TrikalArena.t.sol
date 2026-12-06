// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TrikalArena} from "../src/TrikalArena.sol";
import {MockToken, MockPool, MockNPM, MockHTS} from "./Mocks.sol";

contract TrikalArenaTest is Test {
    uint8 constant RULE = 0;
    uint8 constant V1 = 1;
    uint8 constant V2 = 2;
    TrikalArena v;
    MockToken t0;
    MockToken t1;
    MockPool pool;
    MockNPM npm;

    address owner = address(this);
    address agent = makeAddr("agent");
    address scorer = makeAddr("scorer");
    address stranger = makeAddr("stranger");

    int24 constant SP = 30; // tick spacing of the 0.15% tier
    uint256 now_ = 1_800_000_000; // via-ir caches block.timestamp in tests, so track time here

    receive() external payable {}

    function _wait(uint256 s) internal {
        now_ += s;
        vm.warp(now_);
    }

    function setUp() public {
        vm.warp(1_800_000_000);
        t0 = new MockToken();
        t1 = new MockToken();
        pool = new MockPool();
        npm = new MockNPM(t0, t1);
        MockHTS hts = new MockHTS();
        vm.etch(address(0x167), address(hts).code);

        TrikalArena.Policy memory p = TrikalArena.Policy({
            minWidth: 60,
            maxWidth: 1200,
            edgeMargin: 30,
            minDelay: 60,
            maxAge: 900,
            cooldown: 3600,
            maxMovesPerDay: 6,
            maxMintFee: 5e8,
            scoreWindows: 3
        });
        v = new TrikalArena(address(npm), address(pool), address(t0), address(t1), 1500, SP, agent, scorer, p, 3);
        t0.mint(address(v), 1_000e6);
        t1.mint(address(v), 2_000e6);
        vm.deal(address(v), 10e8);
        pool.setTick(0);
    }

    // ---------------------------------------------------------------- helpers

    function _propose(int24 lo, int24 hi) internal returns (uint256) {
        uint8 who = v.leader(); // read first: vm.prank applies to the next call only
        vm.prank(agent);
        return v.propose(who, lo, hi, lo, hi, false, keccak256("why"));
    }

    function _proposeAs(uint8 strategy, int24 lo, int24 hi, int24 rlo, int24 rhi) internal returns (uint256) {
        vm.prank(agent);
        return v.propose(strategy, lo, hi, rlo, rhi, false, keccak256("why"));
    }

    function _settle(int64 a, int64 b, int64 c) internal {
        int64[] memory s = new int64[](3);
        (s[0], s[1], s[2]) = (a, b, c);
        vm.prank(scorer);
        v.settle(0, 1, s, 0, bytes32(0));
    }

    function _exec(uint256 id) internal returns (bool) {
        vm.prank(agent);
        return v.execute(id, 0, 0, 1e8);
    }

    function _status(uint256 id) internal view returns (TrikalArena.Status) {
        return v.decision(id).status;
    }

    // ------------------------------------------------------------ happy path

    function test_proposeThenExecuteMovesLiquidity() public {
        uint256 id = _propose(-300, 300);
        assertEq(uint8(_status(id)), uint8(TrikalArena.Status.Pending));
        _wait(60);
        assertTrue(_exec(id));
        assertEq(uint8(_status(id)), uint8(TrikalArena.Status.Executed));
        assertEq(v.positionSN(), 1);
        assertEq(t0.balanceOf(address(npm)), 1_000e6);
        assertEq(npm.lastFeeReceived(), 1e8);
    }

    function test_rebalanceReportsFeesSeparatelyFromPrincipal() public {
        uint256 id = _propose(-300, 300);
        _wait(60);
        _exec(id);
        npm.addFees(1, 7, 9);

        _wait(3600);
        uint256 id2 = _propose(-600, 600);
        _wait(60);
        vm.expectEmit(true, false, false, true);
        emit TrikalArena.Executed(id2, 2, uint128(1_000e6 + 7 + 2_000e6 + 9), 1_000e6 + 7, 2_000e6 + 9, 7, 9, 0); // fees reinvested
        vm.prank(agent);
        v.execute(id2, 0, 0, 1e8);
        assertEq(v.positionSN(), 2);
    }

    function test_holdIsRecordedAndMovesNothing() public {
        vm.prank(agent);
        uint256 id = v.propose(RULE, 0, 0, -300, 300, true, keccak256("calm"));
        assertEq(uint8(_status(id)), uint8(TrikalArena.Status.Held));
        assertEq(v.positionSN(), 0);
    }

    // ------------------------------------------------------- refused proposals

    function test_tooWideIsRefusedOnChainNotReverted() public {
        uint256 id = _propose(-3000, 3000);
        TrikalArena.Decision memory d = v.decision(id);
        assertEq(uint8(d.status), uint8(TrikalArena.Status.Rejected));
        assertEq(d.reason, v.R_TOO_WIDE());
    }

    function test_tooNarrowIsRefused() public {
        uint256 id = _propose(0, 30);
        assertEq(v.decision(id).reason, v.R_TOO_NARROW());
    }

    function test_offSpacingTickIsRefused() public {
        uint256 id = _propose(-301, 300);
        assertEq(v.decision(id).reason, v.R_BAD_RANGE());
    }

    function test_executeBeforeDelayReverts() public {
        uint256 id = _propose(-300, 300);
        _wait(59);
        vm.prank(agent);
        vm.expectRevert(TrikalArena.TooEarly.selector);
        v.execute(id, 0, 0, 1e8);
    }

    function test_priceMovedToEdgeDuringDelayIsRefused() public {
        uint256 id = _propose(-300, 300);
        pool.setTick(280); // inside the range but within the 30-tick margin
        _wait(60);
        assertFalse(_exec(id));
        assertEq(v.decision(id).reason, v.R_PRICE_NEAR_EDGE());
        assertEq(v.positionSN(), 0);
    }

    function test_staleProposalIsRefused() public {
        uint256 id = _propose(-300, 300);
        _wait(901);
        assertFalse(_exec(id));
        assertEq(v.decision(id).reason, v.R_EXPIRED());
    }

    function test_cooldownBetweenMoves() public {
        uint256 a = _propose(-300, 300);
        _wait(60);
        _exec(a);
        uint256 b = _propose(-600, 600);
        _wait(60);
        assertFalse(_exec(b));
        assertEq(v.decision(b).reason, v.R_COOLDOWN());
    }

    function test_dailyCap() public {
        TrikalArena.Policy memory p = _policy();
        p.cooldown = 0;
        p.maxMovesPerDay = 2;
        v.setPolicy(p);
        now_ = 1_800_000_000 - (1_800_000_000 % 1 days) + 1 hours; // early in a UTC day
        vm.warp(now_);
        for (uint256 i; i < 2; ++i) {
            uint256 id = _propose(-300, 300);
            _wait(60);
            assertTrue(_exec(id));
        }
        uint256 third = _propose(-300, 300);
        _wait(60);
        assertFalse(_exec(third));
        assertEq(v.decision(third).reason, v.R_DAILY_CAP());
    }

    function test_pausedRefusesEverything() public {
        v.setPaused(true);
        uint256 id = _propose(-300, 300);
        assertEq(v.decision(id).reason, v.R_PAUSED());
    }

    function test_mintFeeIsCapped() public {
        uint256 id = _propose(-300, 300);
        _wait(60);
        vm.prank(agent);
        v.execute(id, 0, 0, 50e8);
        assertEq(npm.lastFeeReceived(), 5e8);
    }

    // ------------------------------------------------------------ roles

    function test_agentCannotWithdraw() public {
        vm.prank(agent);
        vm.expectRevert(TrikalArena.NotOwner.selector);
        v.withdrawAll();
    }

    function test_agentCannotLoosenPolicy() public {
        TrikalArena.Policy memory p = _policy();
        p.maxWidth = 100000;
        vm.prank(agent);
        vm.expectRevert(TrikalArena.NotOwner.selector);
        v.setPolicy(p);
    }

    function test_agentCannotSettleItsOwnScore() public {
        int64[] memory s = new int64[](3);
        s[1] = 100;
        vm.prank(agent);
        vm.expectRevert(TrikalArena.NotScorer.selector);
        v.settle(0, 1, s, 0, bytes32(0));
    }

    function test_strangerCannotPropose() public {
        vm.prank(stranger);
        vm.expectRevert(TrikalArena.NotAgent.selector);
        v.propose(RULE, -300, 300, -300, 300, false, bytes32(0));
    }

    function test_ownerWithdrawsEverythingIncludingPosition() public {
        uint256 id = _propose(-300, 300);
        _wait(60);
        _exec(id);
        npm.addFees(1, 5, 5);
        uint256 before0 = t0.balanceOf(owner);
        v.withdrawAll();
        assertEq(t0.balanceOf(owner) - before0, 1_000e6 + 5);
        assertEq(t0.balanceOf(address(v)), 0);
        assertEq(v.positionSN(), 0);
    }

    function test_associateAcceptsAlreadyAssociated() public {
        address[] memory toks = new address[](2);
        toks[0] = address(t0);
        toks[1] = address(t0);
        v.associate(toks);
    }

    // ------------------------------------------------------------ the arena

    function test_ruleLeadsFirstAndAnAiCannotMoveTheMoney() public {
        assertEq(v.leader(), RULE);
        uint256 id = _proposeAs(V2, -150, 150, -600, 600);
        assertEq(v.decision(id).reason, v.R_NOT_LEADER());
        // a refused proposal is stored, not reverted
        assertEq(uint8(_status(id)), uint8(TrikalArena.Status.Rejected));
    }

    function test_whileTheRuleLeadsOnlyItsRangeGoesThrough() public {
        uint256 off = _proposeAs(RULE, -150, 150, -600, 600);
        assertEq(v.decision(off).reason, v.R_RULE_MODE());
        uint256 on = _proposeAs(RULE, -600, 600, -600, 600);
        _wait(60);
        assertTrue(_exec(on));
    }

    function test_anAiThatOutscoresTheRuleTakesTheMoney() public {
        _settle(10, 30, 5); // rule 10, v1 30, v2 5
        assertEq(v.leader(), V1);
        uint256 own = _proposeAs(V1, -150, 150, -600, 600); // its own range, not the rule's
        _wait(60);
        assertTrue(_exec(own));
        uint256 ruleNow = _proposeAs(RULE, -600, 600, -600, 600);
        assertEq(v.decision(ruleNow).reason, v.R_NOT_LEADER());
    }

    function test_bestRecentRecordLeads() public {
        _settle(5, 20, 40);
        assertEq(v.leader(), V2);
        _settle(5, 30, -20); // sums: rule 10, v1 50, v2 20
        assertEq(v.leader(), V1);
    }

    function test_tiesKeepTheLeader() public {
        _settle(10, 10, 10);
        assertEq(v.leader(), RULE);
        _settle(0, 5, 0); // v1 ahead
        assertEq(v.leader(), V1);
        _settle(5, 0, 5); // all at 15: v1 keeps it
        assertEq(v.leader(), V1);
    }

    function test_aiLosesTheMoneyBackToTheRule() public {
        _settle(0, 20, 0);
        assertEq(v.leader(), V1);
        _settle(30, -10, 0); // rule 30, v1 10
        assertEq(v.leader(), RULE);
    }

    function test_onlyRecentWindowsCount() public {
        _settle(0, 1000, 0); // a big old win for v1
        _settle(10, 0, 0);
        _settle(10, 0, 0);
        assertEq(v.leader(), V1); // window of 3 still includes the win
        _settle(10, 0, 0); // the win drops out
        assertEq(v.leader(), RULE);
    }

    function test_aMoveForAnOldLeaderIsRefusedAtExecution() public {
        uint256 id = _proposeAs(RULE, -600, 600, -600, 600);
        _settle(0, 50, 0); // v1 takes the lead during the delay
        _wait(60);
        assertFalse(_exec(id));
        assertEq(v.decision(id).reason, v.R_NOT_LEADER());
        assertEq(v.positionSN(), 0);
    }

    function test_settleNeedsOneScorePerStrategy() public {
        int64[] memory s = new int64[](2);
        vm.prank(scorer);
        vm.expectRevert(TrikalArena.BadScores.selector);
        v.settle(0, 1, s, 0, bytes32(0));
    }

    function test_ownerAdmitsAStrategyUpToFour() public {
        v.admitStrategy();
        assertEq(v.strategyCount(), 4);
        vm.expectRevert(TrikalArena.BadStrategyCount.selector);
        v.admitStrategy();
        vm.prank(agent);
        vm.expectRevert(TrikalArena.NotOwner.selector);
        v.admitStrategy();
    }

    /// After any sequence of scores, the leader has the best recent sum, and the rule leads
    /// whenever no AI has strictly more.
    function testFuzz_leaderHasTheBestRecentRecord(int64[12] memory raw) public {
        int256[3][4] memory last; // last 3 windows (scoreWindows = 3)
        uint8 expect = RULE;
        for (uint256 w; w < 4; ++w) {
            int64 a = int64(bound(raw[w * 3], -1e6, 1e6));
            int64 b = int64(bound(raw[w * 3 + 1], -1e6, 1e6));
            int64 c = int64(bound(raw[w * 3 + 2], -1e6, 1e6));
            _settle(a, b, c);
            last[w] = [int256(a), int256(b), int256(c)];
            int256[3] memory sums;
            for (uint256 k = (w >= 2 ? w - 2 : 0); k <= w; ++k) for (uint256 j; j < 3; ++j) sums[j] += last[k][j];
            for (uint8 j; j < 3; ++j) if (sums[j] > sums[expect]) expect = j;
            assertEq(v.leader(), expect);
            for (uint8 j; j < 3; ++j) assertLe(sums[j], sums[v.leader()]);
        }
    }

    // ------------------------------------------------- sticky handover (test 3)

    function test_stickyChallengerNeedsMarginForPWindowsInARow() public {
        v.setHandover(100, 3);
        _settle(0, 150, 0); // v1 leads by 150 > 100: streak 1
        assertEq(v.leader(), RULE);
        assertEq(v.challenger(), V1);
        assertEq(v.streak(), 1);
        _settle(0, 0, 0); // still 150 ahead: streak 2
        assertEq(v.leader(), RULE);
        _settle(0, 0, 0); // streak 3: hands over
        assertEq(v.leader(), V1);
        assertEq(v.challenger(), v.NO_CHALLENGER());
    }

    function test_stickyLeadWithinMarginKeepsTheLeader() public {
        v.setHandover(100, 1);
        _settle(0, 100, 0); // exactly the margin is not enough
        assertEq(v.leader(), RULE);
        _settle(0, 1, 0); // 101 > 100
        assertEq(v.leader(), V1);
    }

    function test_stickyStreakResetsWhenTheLeadFades() public {
        v.setHandover(100, 3);
        _settle(0, 150, 0);
        _settle(0, 0, 0); // streak 2
        _settle(0, -100, 0); // v1 only 50 ahead: reset
        assertEq(v.streak(), 0);
        _settle(0, 200, 0); // last 3 windows: v1 0 - 100 + 200 = 100, not more than the margin
        assertEq(v.leader(), RULE);
    }

    function test_stickyANewChallengerRestartsTheStreak() public {
        v.setHandover(100, 2);
        _settle(0, 150, 0); // v1 streak 1
        _settle(0, 0, 300); // v2 now best: streak restarts at 1 for v2
        assertEq(v.challenger(), V2);
        assertEq(v.streak(), 1);
        assertEq(v.leader(), RULE);
        _settle(0, 0, 0);
        assertEq(v.leader(), V2);
    }

    function test_onlyTheOwnerSetsTheHandover() public {
        vm.prank(agent);
        vm.expectRevert(TrikalArena.NotOwner.selector);
        v.setHandover(100, 3);
        vm.expectRevert(TrikalArena.BadHandover.selector);
        v.setHandover(100, 0);
        vm.expectRevert(TrikalArena.BadHandover.selector);
        v.setHandover(-1, 3);
    }

    /// The contract picks the same leader as test 3's registered simulator (replay/src/test3.ts
    /// leaders()) for any scores: N = scoreWindows = 3 here, margin M, P windows in a row.
    function testFuzz_stickyMatchesTheRegisteredSimulator(int64[24] memory raw, uint16 m, uint8 p) public {
        int64 M = int64(uint64(bound(m, 0, 3000)));
        uint8 P = uint8(bound(p, 1, 4));
        v.setHandover(M, P);
        int256[3][8] memory rec;
        uint8 lead = RULE;
        uint8 pending = type(uint8).max;
        uint8 st;
        for (uint256 w; w < 8; ++w) {
            int64 a = int64(bound(raw[w * 3], -2000, 2000));
            int64 b = int64(bound(raw[w * 3 + 1], -2000, 2000));
            int64 c = int64(bound(raw[w * 3 + 2], -2000, 2000));
            _settle(a, b, c);
            rec[w] = [int256(a), int256(b), int256(c)];
            int256[3] memory sums;
            for (uint256 k = (w >= 2 ? w - 2 : 0); k <= w; ++k) for (uint256 j; j < 3; ++j) sums[j] += rec[k][j];
            uint8 best = lead;
            for (uint8 j; j < 3; ++j) if (sums[j] > sums[best]) best = j;
            if (best != lead && sums[best] - sums[lead] > M) {
                st = pending == best ? st + 1 : 1;
                pending = best;
                if (st >= P) (lead, pending, st) = (best, type(uint8).max, 0);
            } else (pending, st) = (type(uint8).max, 0);
            assertEq(v.leader(), lead);
        }
    }

    // ------------------------------------------------------------ fuzz

    /// Whatever the agent proposes, an executed move always respects the width limits.
    function testFuzz_executedRangesRespectWidth(int24 lo, int24 hi) public {
        lo = int24(bound(lo, -20000, 20000)) / SP * SP;
        hi = int24(bound(hi, -20000, 20000)) / SP * SP;
        uint256 id = _propose(lo, hi);
        if (_status(id) != TrikalArena.Status.Pending) return;
        pool.setTick((lo + hi) / 2 / SP * SP);
        _wait(60);
        if (_exec(id)) {
            int24 w = hi - lo;
            assertGe(w, 60);
            assertLe(w, 1200);
        }
    }

    function _policy() internal view returns (TrikalArena.Policy memory p) {
        (p.minWidth, p.maxWidth, p.edgeMargin, p.minDelay, p.maxAge, p.cooldown, p.maxMovesPerDay, p.maxMintFee, p.scoreWindows) =
            v.policy();
    }
}
