// Network settings. Every address below was read from SaucerSwap's docs and the Hedera mirror
// node on 2026-12-05 (see FACTS.md). The market data the agent reasons on always comes from the
// mainnet pool (the real market). On testnet the chosen width and skew are applied to the testnet
// pool's own price, because the testnet pool does not track the market.
import "dotenv/config";
import { MAINNET_USDC_HBAR, TESTNET_USDC_HBAR, type PoolSpec } from "./lp.js";

export interface Net {
  name: "mainnet" | "testnet";
  chainId: number;
  rpc: string;
  mirror: string;
  hashscan: string;
  spec: PoolSpec;
  fee: number; // pool fee tier as uint24
  npm: string;
  factory: string;
  pool: string;
  router: string;
  whbarContract: string;
  usdc: { id: string; evm: string };
  whbar: { id: string; evm: string };
  lpNft: { id: string; evm: string };
}

export const NETS: Record<"mainnet" | "testnet", Net> = {
  mainnet: {
    name: "mainnet",
    chainId: 295,
    rpc: process.env.HEDERA_MAINNET_RPC ?? "https://mainnet.hashio.io/api",
    mirror: "https://mainnet.mirrornode.hedera.com",
    hashscan: "https://hashscan.io/mainnet",
    spec: MAINNET_USDC_HBAR,
    fee: 1500,
    npm: "0x00000000000000000000000000000000003ddbb9",
    factory: "0x00000000000000000000000000000000003c3951",
    pool: "0xc5b707348da504e9be1bd4e21525459830e7b11d",
    router: "0x00000000000000000000000000000000003c437a",
    whbarContract: "0x0000000000000000000000000000000000163b59",
    usdc: { id: "0.0.456858", evm: "0x000000000000000000000000000000000006f89a" },
    whbar: { id: "0.0.1456986", evm: "0x0000000000000000000000000000000000163b5a" },
    lpNft: { id: "0.0.4054027", evm: "0x00000000000000000000000000000000003ddc0b" },
  },
  testnet: {
    name: "testnet",
    chainId: 296,
    rpc: process.env.HEDERA_TESTNET_RPC ?? "https://testnet.hashio.io/api",
    mirror: "https://testnet.mirrornode.hedera.com",
    hashscan: "https://hashscan.io/testnet",
    spec: TESTNET_USDC_HBAR,
    fee: 3000,
    npm: "0x000000000000000000000000000000000013f618",
    factory: "0x00000000000000000000000000000000001243ee",
    pool: "0x914b98992d7ed602d1f5d9084ece8160fc0e741a",
    router: "0x0000000000000000000000000000000000159398",
    whbarContract: "0x0000000000000000000000000000000000003ad1",
    usdc: { id: "0.0.5449", evm: "0x0000000000000000000000000000000000001549" },
    whbar: { id: "0.0.15058", evm: "0x0000000000000000000000000000000000003ad2" },
    lpNft: { id: "0.0.1310436", evm: "0x000000000000000000000000000000000013fee4" },
  },
};

export const MARKET_API = "https://api.saucerswap.finance";
export const MARKET_POOL_ID = 9; // mainnet USDC/HBAR 0.15%

export function net(): Net {
  const n = (process.env.TRIKAL_NETWORK ?? "testnet") as "mainnet" | "testnet";
  if (!NETS[n]) throw new Error(`TRIKAL_NETWORK must be mainnet or testnet, got ${n}`);
  return NETS[n];
}

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing ${name} in .env (see .env.example)`);
  return v;
}

/** Policy the vault is deployed with. Widths are in ticks of the target pool. */
export function defaultPolicy(spec: PoolSpec) {
  const ticksFor = (pct: number) => Math.round(Math.log(1 + pct) / Math.log(1.0001));
  const sp = spec.tickSpacing;
  const roundUp = (t: number) => Math.ceil(t / sp) * sp;
  return {
    minWidth: roundUp(2 * ticksFor(0.005)), // ±0.5%
    maxWidth: roundUp(2 * ticksFor(0.11)), // ±10% plus snapping room
    edgeMargin: sp,
    minDelay: 60,
    maxAge: 900,
    cooldown: 3600,
    maxMovesPerDay: 6,
    maxMintFee: 3e8, // tinybars (3 HBAR); the V2 mint fee is $0.05
    scoreWindows: 6,
  };
}
