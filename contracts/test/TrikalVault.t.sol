// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TrikalVault} from "../src/TrikalVault.sol";
import {MockToken, MockPool, MockNPM, MockHTS} from "./Mocks.sol";

contract TrikalVaultTest is Test {
    TrikalVault v;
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

        TrikalVault.Policy memory p = TrikalVault.Policy({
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
        v = new TrikalVault(address(npm), address(pool), address(t0), address(t1), 1500, SP, agent, scorer, p);
        t0.mint(address(v), 1_000e6);
        t1.mint(address(v), 2_000e6);
        vm.deal(address(v), 10e8);
        pool.setTick(0);
    }

    // ---------------------------------------------------------------- helpers

    function _propose(int24 lo, int24 hi) internal returns (uint256) {
        vm.prank(agent);
        return v.propose(lo, hi, lo, hi, false, keccak256("why"));
    }

    function _proposeWithRule(int24 lo, int24 hi, int24 rlo, int24 rhi) internal returns (uint256) {
        vm.prank(agent);
        return v.propose(lo, hi, rlo, rhi, false, keccak256("why"));
    }

    function _exec(uint256 id) internal returns (bool) {
        vm.prank(agent);
        return v.execute(id, 0, 0, 1e8);
    }

    function _status(uint256 id) internal view returns (TrikalVault.Status) {
        return v.decision(id).status;
    }

    // ------------------------------------------------------------ happy path

    function test_proposeThenExecuteMovesLiquidity() public {
        uint256 id = _propose(-300, 300);
        assertEq(uint8(_status(id)), uint8(TrikalVault.Status.Pending));
        _wait(60);
        assertTrue(_exec(id));
        assertEq(uint8(_status(id)), uint8(TrikalVault.Status.Executed));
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
        emit TrikalVault.Executed(id2, 2, uint128(1_000e6 + 7 + 2_000e6 + 9), 1_000e6 + 7, 2_000e6 + 9, 7, 9, 0); // fees reinvested
        vm.prank(agent);
        v.execute(id2, 0, 0, 1e8);
        assertEq(v.positionSN(), 2);
    }

    function test_holdIsRecordedAndMovesNothing() public {
        vm.prank(agent);
        uint256 id = v.propose(0, 0, -300, 300, true, keccak256("calm"));
        assertEq(uint8(_status(id)), uint8(TrikalVault.Status.Held));
        assertEq(v.positionSN(), 0);
    }

    // ------------------------------------------------------- refused proposals

    function test_tooWideIsRefusedOnChainNotReverted() public {
        uint256 id = _propose(-3000, 3000);
        TrikalVault.Decision memory d = v.decision(id);
        assertEq(uint8(d.status), uint8(TrikalVault.Status.Rejected));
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
        vm.expectRevert(TrikalVault.TooEarly.selector);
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
        TrikalVault.Policy memory p = _policy();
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
        vm.expectRevert(TrikalVault.NotOwner.selector);
        v.withdrawAll();
    }

    function test_agentCannotLoosenPolicy() public {
        TrikalVault.Policy memory p = _policy();
        p.maxWidth = 100000;
        vm.prank(agent);
        vm.expectRevert(TrikalVault.NotOwner.selector);
        v.setPolicy(p);
    }

    function test_agentCannotSettleItsOwnScore() public {
        vm.prank(agent);
        vm.expectRevert(TrikalVault.NotScorer.selector);
        v.settle(0, 1, 100, 0, 0, bytes32(0));
    }

    function test_strangerCannotPropose() public {
        vm.prank(stranger);
        vm.expectRevert(TrikalVault.NotAgent.selector);
        v.propose(-300, 300, -300, 300, false, bytes32(0));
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

    // ------------------------------------------------------------ the rule test

    function test_losingToTheRuleHandsControlToTheRule() public {
        vm.startPrank(scorer);
        v.settle(0, 1, 10, 30, 0, bytes32(0)); // agent 10 bps, rule 30 bps
        vm.stopPrank();
        assertEq(uint8(v.mode()), uint8(TrikalVault.Mode.RULE));

        // In RULE mode the agent's own range is refused ...
        uint256 own = _proposeWithRule(-150, 150, -600, 600);
        assertEq(v.decision(own).reason, v.R_RULE_MODE());
        // ... and the rule's range goes through.
        uint256 rule = _proposeWithRule(-600, 600, -600, 600);
        _wait(60);
        assertTrue(_exec(rule));
    }

    function test_agentWinsControlBackWhenAheadOverRecentWindows() public {
        vm.startPrank(scorer);
        v.settle(0, 1, 10, 30, 0, bytes32(0));
        assertEq(uint8(v.mode()), uint8(TrikalVault.Mode.RULE));
        v.settle(1, 2, 40, 5, 0, bytes32(0)); // sums: agent 50, rule 35
        vm.stopPrank();
        assertEq(uint8(v.mode()), uint8(TrikalVault.Mode.AI));
    }

    function test_onlyRecentWindowsCount() public {
        vm.startPrank(scorer);
        v.settle(0, 1, 1000, 0, 0, bytes32(0)); // big old win
        v.settle(1, 2, 0, 10, 0, bytes32(0));
        v.settle(2, 3, 0, 10, 0, bytes32(0));
        assertEq(uint8(v.mode()), uint8(TrikalVault.Mode.AI)); // window of 3 still includes the win
        v.settle(3, 4, 0, 10, 0, bytes32(0)); // the win drops out
        vm.stopPrank();
        assertEq(uint8(v.mode()), uint8(TrikalVault.Mode.RULE));
    }

    // ------------------------------------------------------------ fuzz

    /// Whatever the agent proposes, an executed move always respects the width limits.
    function testFuzz_executedRangesRespectWidth(int24 lo, int24 hi) public {
        lo = int24(bound(lo, -20000, 20000)) / SP * SP;
        hi = int24(bound(hi, -20000, 20000)) / SP * SP;
        uint256 id = _propose(lo, hi);
        if (_status(id) != TrikalVault.Status.Pending) return;
        pool.setTick((lo + hi) / 2 / SP * SP);
        _wait(60);
        if (_exec(id)) {
            int24 w = hi - lo;
            assertGe(w, 60);
            assertLe(w, 1200);
        }
    }

    function _policy() internal view returns (TrikalVault.Policy memory p) {
        (p.minWidth, p.maxWidth, p.edgeMargin, p.minDelay, p.maxAge, p.cooldown, p.maxMovesPerDay, p.maxMintFee, p.scoreWindows) =
            v.policy();
    }
}
