// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import "../src/TrikalScoreWriter.sol";

contract MockResolver is ITextResolverV2 {
    mapping(bytes32 => string) public text;
    address public lastCaller;
    function setText(bytes calldata name, string calldata key, string calldata value) external {
        text[keccak256(abi.encode(name, key))] = value;
        lastCaller = msg.sender;
    }
    function get(bytes memory name, string memory key) external view returns (string memory) {
        return text[keccak256(abi.encode(name, key))];
    }
}

contract TrikalScoreWriterTest is Test {
    MockResolver r;
    TrikalScoreWriter w;
    address acct = address(0xA11CE);
    bytes nameDns = hex"0674726b616c0365746800"; // any bytes; the writer passes them through

    function setUp() public {
        r = new MockResolver();
        w = new TrikalScoreWriter(acct, address(r), nameDns);
    }

    function test_accountWritesScoreKeyOnly() public {
        vm.prank(acct);
        w.setScore("ai=+1.20bps rule=-0.40bps mode=AI");
        assertEq(r.get(nameDns, "trikal.score"), "ai=+1.20bps rule=-0.40bps mode=AI");
        assertEq(r.get(nameDns, "trikal.mandate"), "");
        assertEq(r.lastCaller(), address(w));
    }

    function test_anyoneElseIsRefused(address who) public {
        vm.assume(who != acct);
        vm.prank(who);
        vm.expectRevert(TrikalScoreWriter.NotAccount.selector);
        w.setScore("x");
    }
}
