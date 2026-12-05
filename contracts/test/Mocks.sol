// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {INonfungiblePositionManager} from "../src/interfaces/ISaucerSwapV2.sol";

/// Test doubles. Each one mirrors only the behaviour the vault relies on.

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        require(balanceOf[msg.sender] >= a, "bal");
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        require(allowance[f][msg.sender] >= a, "allow");
        require(balanceOf[f] >= a, "bal");
        allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

contract MockPool {
    int24 public tick;

    function setTick(int24 t) external {
        tick = t;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (0, tick, 0, 0, 0, 0, true);
    }
}

/// Mints a position that holds all desired tokens; fees are added with addFees().
contract MockNPM {
    struct P {
        address owner;
        int24 lower;
        int24 upper;
        uint128 liquidity;
        uint256 held0;
        uint256 held1;
        uint256 fees0;
        uint256 fees1;
    }

    MockToken public t0;
    MockToken public t1;
    uint256 public next = 1;
    uint256 public lastFeeReceived;
    mapping(uint256 => P) public ps;

    constructor(MockToken a, MockToken b) {
        t0 = a;
        t1 = b;
    }

    function mint(INonfungiblePositionManager.MintParams calldata p)
        external
        payable
        returns (uint256 sn, uint128 liq, uint256 a0, uint256 a1)
    {
        lastFeeReceived = msg.value;
        require(p.amount0Desired >= p.amount0Min && p.amount1Desired >= p.amount1Min, "Price slippage check");
        t0.transferFrom(msg.sender, address(this), p.amount0Desired);
        t1.transferFrom(msg.sender, address(this), p.amount1Desired);
        sn = next++;
        liq = uint128(p.amount0Desired + p.amount1Desired);
        ps[sn] = P(p.recipient, p.tickLower, p.tickUpper, liq, p.amount0Desired, p.amount1Desired, 0, 0);
        return (sn, liq, p.amount0Desired, p.amount1Desired);
    }

    function addFees(uint256 sn, uint256 f0, uint256 f1) external {
        t0.mint(address(this), f0);
        t1.mint(address(this), f1);
        ps[sn].fees0 += f0;
        ps[sn].fees1 += f1;
    }

    function positions(uint256 sn)
        external
        view
        returns (address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128)
    {
        P memory p = ps[sn];
        return (address(t0), address(t1), 1500, p.lower, p.upper, p.liquidity, 0, 0, 0, 0);
    }

    function decreaseLiquidity(INonfungiblePositionManager.DecreaseLiquidityParams calldata d)
        external
        payable
        returns (uint256, uint256)
    {
        P storage p = ps[d.tokenSN];
        require(msg.sender == p.owner, "not authorized");
        require(d.liquidity == p.liquidity, "partial not mocked");
        p.liquidity = 0;
        p.fees0 += p.held0; // principal becomes owed
        p.fees1 += p.held1;
        (uint256 a, uint256 b) = (p.held0, p.held1);
        p.held0 = 0;
        p.held1 = 0;
        return (a, b);
    }

    function collect(INonfungiblePositionManager.CollectParams calldata c) external payable returns (uint256 a, uint256 b) {
        P storage p = ps[c.tokenSN];
        require(msg.sender == p.owner, "not authorized");
        (a, b) = (p.fees0, p.fees1);
        p.fees0 = 0;
        p.fees1 = 0;
        if (a > 0) t0.transfer(c.recipient, a);
        if (b > 0) t1.transfer(c.recipient, b);
    }

    function refundETH() external payable {
        uint256 bal = address(this).balance;
        if (bal > 0) {
            (bool ok,) = msg.sender.call{value: bal}("");
            require(ok);
        }
    }

    receive() external payable {}
}

/// Stand-in for the Hedera Token Service system contract at 0x167.
contract MockHTS {
    mapping(address => mapping(address => bool)) public associated;

    function associateToken(address account, address token) external returns (int64) {
        if (associated[account][token]) return 194;
        associated[account][token] = true;
        return 22;
    }
}
