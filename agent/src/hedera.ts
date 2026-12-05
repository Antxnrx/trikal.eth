// Thin helpers over Hedera's JSON-RPC relay (ethers v6) and the mirror node.
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { net, need, type Net } from "./config.js";

export function provider(n: Net = net()) {
  // batchMaxCount 1: the Hashio relay does not accept batched requests (SaucerSwap docs note this too)
  return new ethers.JsonRpcProvider(n.rpc, n.chainId, { batchMaxCount: 1, staticNetwork: true });
}

export function wallet(keyEnv: string, n: Net = net()) {
  return new ethers.Wallet(need(keyEnv), provider(n));
}

export function vaultArtifact(): { abi: any[]; bytecode: string } {
  const j = JSON.parse(readFileSync(new URL("../../contracts/out/TrikalArena.sol/TrikalArena.json", import.meta.url), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

export function vault(runner: ethers.ContractRunner, address = need("TRIKAL_VAULT")) {
  return new ethers.Contract(address, vaultArtifact().abi, runner);
}

export const POOL_ABI = ["function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)", "function liquidity() view returns (uint128)"];
export const FACTORY_ABI = ["function mintFee() view returns (uint256)"];
export const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function approve(address,uint256) returns (bool)",
  "function associate() returns (int64)",
];

export async function poolTick(n: Net = net()): Promise<number> {
  const pool = new ethers.Contract(n.pool, POOL_ABI, provider(n));
  const s = await pool.slot0();
  return Number(s.tick);
}

/** SaucerSwap V2 mint fee in tinybars: factory.mintFee() is in tinycents; convert with the network rate. */
export async function mintFeeTinybar(n: Net = net()): Promise<bigint> {
  const f = new ethers.Contract(n.factory, FACTORY_ABI, provider(n));
  const tinycent = Number(await f.mintFee());
  const r = await (await fetch(`${n.mirror}/api/v1/network/exchangerate`)).json();
  const centPerHbar = r.current_rate.cent_equivalent / r.current_rate.hbar_equivalent;
  return BigInt(Math.ceil((tinycent / centPerHbar) * 1.05)); // 5% headroom, refunded by refundETH
}

/** Hedera account id (0.0.x) for an EVM address, from the mirror node. */
export async function accountId(evm: string, n: Net = net()): Promise<string | null> {
  const r = await fetch(`${n.mirror}/api/v1/accounts/${evm}`);
  if (!r.ok) return null;
  return (await r.json()).account ?? null;
}

export const txLink = (hash: string, n: Net = net()) => `${n.hashscan}/transaction/${hash}`;
