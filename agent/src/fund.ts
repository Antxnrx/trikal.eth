// Owner funds the vault on testnet: wraps HBAR into WHBAR, swaps HBAR for USDC on SaucerSwap V2,
// sends both to the vault, and sends HBAR for mint fees.
// Run: npm run fund -- [wrapHbar] [swapHbar] [feeHbar]     defaults 40 40 10
// Mainnet funding is done by the owner by hand (a plain token transfer to the vault address).
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { net } from "./config.js";
import { wallet, ERC20_ABI, txLink } from "./hedera.js";

const n = net();
if (n.name !== "testnet") throw new Error("fund.ts runs on testnet only; fund a mainnet vault by hand");
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const owner = wallet("OWNER_PRIVATE_KEY");
const [wrap, swap, fee] = process.argv.slice(2).map(Number);
const W = ethers.parseEther(String(wrap || 40));
const S = ethers.parseEther(String(swap || 40));
const F = ethers.parseEther(String(fee || 10));
const tb = (x: bigint) => x / 10n ** 10n; // weibar (18 dp, JSON-RPC value) -> tinybar (8 dp, token amounts)

const usdc = new ethers.Contract(n.usdc.evm, ERC20_ABI, owner);
const whbar = new ethers.Contract(n.whbar.evm, ERC20_ABI, owner);
for (const [name, t] of [["USDC", usdc], ["WHBAR", whbar]] as const) {
  try {
    const r = await (await t.associate({ gasLimit: 800_000 })).wait();
    console.log(`owner associated ${name}  ${txLink(r!.hash)}`);
  } catch (e: any) {
    console.log(`owner associate ${name}: ${e.shortMessage ?? e.message} (fine if already associated)`);
  }
}

// 1. wrap HBAR -> WHBAR (WHBAR helper contract: deposit() payable)
const helper = new ethers.Contract(n.whbarContract, ["function deposit() payable"], owner);
let r = await (await helper.deposit({ value: W, gasLimit: 300_000 })).wait();
console.log(`wrapped ${ethers.formatEther(W)} HBAR  ${txLink(r!.hash)}`);

// 2. swap HBAR -> USDC through the V2 router (multicall: exactInput + refundETH)
const router = new ethers.Contract(
  n.router,
  [
    "function exactInput((bytes path,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256)",
    "function refundETH() payable",
    "function multicall(bytes[]) payable returns (bytes[])",
  ],
  owner,
);
const path = ethers.solidityPacked(["address", "uint24", "address"], [n.whbar.evm, n.fee, n.usdc.evm]);
const deadline = Math.floor(Date.now() / 1000) + 600;
const calls = [
  router.interface.encodeFunctionData("exactInput", [{ path, recipient: owner.address, deadline, amountIn: tb(S), amountOutMinimum: 0 }]),
  router.interface.encodeFunctionData("refundETH"),
];
r = await (await router.multicall(calls, { value: S, gasLimit: 1_500_000 })).wait();
console.log(`swapped ${ethers.formatEther(S)} HBAR for USDC  ${txLink(r!.hash)}`);

// 3. move everything to the vault
const u = await usdc.balanceOf(owner.address);
const w = await whbar.balanceOf(owner.address);
console.log(`owner holds ${Number(u) / 1e6} USDC, ${Number(w) / 1e8} WHBAR`);
r = await (await usdc.transfer(dep.vault, u, { gasLimit: 800_000 })).wait();
console.log(`USDC -> vault  ${txLink(r!.hash)}`);
r = await (await whbar.transfer(dep.vault, w, { gasLimit: 800_000 })).wait();
console.log(`WHBAR -> vault  ${txLink(r!.hash)}`);
r = await (await owner.sendTransaction({ to: dep.vault, value: F, gasLimit: 100_000 })).wait();
console.log(`${ethers.formatEther(F)} HBAR for mint fees -> vault  ${txLink(r!.hash)}`);
