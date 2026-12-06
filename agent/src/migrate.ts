// Moves the money from the first vault (TrikalVault, two-way AI vs rule) to the arena.
// 1. the owner withdraws everything from the old vault (its position is closed; tokens and HBAR come back)
// 2. the owner sends all USDC and WHBAR, and HBAR for mint fees, to the arena vault
// The old vault and its decision log stay on-chain as history (deployments/testnet-v1.json).
// Run: TRIKAL_NETWORK=testnet npx tsx agent/src/migrate.ts [feeHbar=10] [from=testnet-v1]
// (arena 1 -> arena 2: from=testnet-arena1)
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { net } from "./config.js";
import { wallet, txLink } from "./hedera.js";

const n = net();
const old = JSON.parse(readFileSync(`deployments/${process.argv[3] ?? `${n.name}-v1`}.json`, "utf8"));
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
if (dep.kind !== "TrikalArena") throw new Error("deployments file is not the arena yet; run deploy.ts first");
const owner = wallet("OWNER_PRIVATE_KEY");
const ERC20 = ["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"];
const usdc = new ethers.Contract(n.usdc.evm, ERC20, owner);
const whbar = new ethers.Contract(n.whbar.evm, ERC20, owner);

const oldVault = new ethers.Contract(old.vault, ["function withdrawAll()", "function positionSN() view returns (uint256)"], owner);
const sn = await oldVault.positionSN();
const w = await (await oldVault.withdrawAll({ gasLimit: 2_000_000 })).wait();
console.log(`old vault ${old.vault}: withdrew everything (position #${sn} closed)  ${txLink(w!.hash)}`);

const u = await usdc.balanceOf(owner.address);
const h = await whbar.balanceOf(owner.address);
console.log(`owner now holds ${Number(u) / 1e6} USDC, ${Number(h) / 1e8} WHBAR`);
if (u > 0n) console.log(`USDC -> arena  ${txLink((await (await usdc.transfer(dep.vault, u, { gasLimit: 800_000 })).wait())!.hash)}`);
if (h > 0n) console.log(`WHBAR -> arena  ${txLink((await (await whbar.transfer(dep.vault, h, { gasLimit: 800_000 })).wait())!.hash)}`);
const fee = ethers.parseEther(process.argv[2] ?? "10");
console.log(`${ethers.formatEther(fee)} HBAR for mint fees -> arena  ${txLink((await (await owner.sendTransaction({ to: dep.vault, value: fee, gasLimit: 800_000 })).wait())!.hash)}`);
process.exit(0);
