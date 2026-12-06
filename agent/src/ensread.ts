// Reading trikal.eth (Sepolia ENSv2) through the Universal Resolver. Used by the agent (it takes its
// limits from the mandate record) and by the web page (it finds the vault and the log from the
// records), so neither hard-codes them. Runs in Node and in the browser.
import { createPublicClient, http, parseAbi, encodeFunctionData, decodeFunctionResult, toHex, type Address, type Hex, type PublicClient } from "viem";
import { namehash, packetToBytes } from "viem/ens";
import { sepolia } from "viem/chains";

export const ENS = {
  name: "trikal.eth",
  registrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3" as Address,
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4" as Address,
  mockUsdc: "0x240b0316df57887dbbe58b586508b19e633a14aa" as Address,
  factory: "0xda70306c98e97ece36f997a21368e53298572991" as Address,
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c" as Address,
  universalResolver: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as Address,
  identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e" as Address,
};
export const TEXT_KEYS = ["description", "url", "agent-context", "agent-endpoint[web]", "agent-endpoint[mcp]", "trikal.mandate", "trikal.score", "trikal.vault", "trikal.topic", "trikal.rule", "trikal.prompt", "trikal.governance"];

export const dns = (n: string) => toHex(packetToBytes(n));

/** ERC-7930 interoperable address (v1, eip155). */
export function interop(chainId: number, addr: Address): Hex {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, "0")}${ref}14${addr.slice(2).toLowerCase()}` as Hex;
}

const urAbi = parseAbi(["function resolve(bytes name, bytes data) view returns (bytes, address)"]);
const recAbi = parseAbi(["function text(bytes32 node, string key) view returns (string)", "function data(bytes32 node, string key) view returns (bytes)"]);

export function sepoliaClient(rpc = "https://ethereum-sepolia-rpc.publicnode.com"): PublicClient {
  return createPublicClient({ chain: sepolia, transport: http(rpc) }) as PublicClient;
}

export async function readText(pub: PublicClient, name: string, key: string): Promise<string> {
  try {
    const call = encodeFunctionData({ abi: recAbi, functionName: "text", args: [namehash(name), key] });
    const [raw] = (await pub.readContract({ address: ENS.universalResolver, abi: urAbi, functionName: "resolve", args: [dns(name), call] })) as [Hex, Address];
    return decodeFunctionResult({ abi: recAbi, functionName: "text", data: raw }) as string;
  } catch {
    return "";
  }
}

export async function readRecords(pub: PublicClient, name: string, keys = TEXT_KEYS): Promise<Record<string, string>> {
  const vals = await Promise.all(keys.map((k) => readText(pub, name, k)));
  return Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
}

export interface Mandate {
  v: number;
  minHalfWidthPct: number;
  maxHalfWidthPct: number;
  windowHours: number;
  capitalUsd: number;
  maxMovesPerDay: number;
}

/** The agent's limits, from trikal.mandate. Returns null when ENS is unreachable or the record is malformed. */
export async function readMandate(pub: PublicClient = sepoliaClient(), name = ENS.name): Promise<Mandate | null> {
  const t = await readText(pub, name, "trikal.mandate");
  try {
    const m = JSON.parse(t);
    const ok = m.v === 1 && m.minHalfWidthPct > 0 && m.maxHalfWidthPct >= m.minHalfWidthPct && m.maxHalfWidthPct <= 25 && m.windowHours >= 1 && m.capitalUsd > 0;
    return ok ? m : null;
  } catch {
    return null;
  }
}
