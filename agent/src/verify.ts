// Anyone can run this. It needs no keys: it reads the HCS log (mirror node), the vault (JSON-RPC)
// and the market candles (SaucerSwap API), and checks:
//   1. the log's hash chain is unbroken
//   2. every logged decision hashes to the reasonHash stored on-chain, with the same ranges
//   3. every on-chain score equals the score recomputed from public data
// Run: npm run verify            (TRIKAL_NETWORK=testnet|mainnet)
import { readFileSync } from "node:fs";
import { net } from "./config.js";
import { provider, vault } from "./hedera.js";
import { sha256 } from "./hcs.js";
import { recentCandles } from "./market.js";
import { topicMessages, decisionsFrom, scoreWindows } from "./scoring.js";

const n = net();
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const SIM = { capitalUsd: Number(process.env.TRIKAL_CAPITAL_USD ?? 50), costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: pre.simulator.rho, windowHours: Number(process.env.TRIKAL_WINDOW_HOURS ?? 4) };
const ENTRY_KEYS = ["type", "w", "mode", "mkt", "ai", "rule", "tx", "model", "prompt", "mand"];
let failures = 0;
const fail = (s: string) => (failures++, console.log(`  FAIL ${s}`));

const msgs = await topicMessages(n, dep.topicId);
console.log(`topic ${dep.topicId}: ${msgs.length} messages`);

// 1. hash chain
let prev = "genesis";
for (const m of msgs) {
  if (!m.json) fail(`seq ${m.seq} is not JSON`);
  else if (m.json.prev !== prev) fail(`seq ${m.seq} prev ${String(m.json.prev).slice(0, 12)} != ${prev.slice(0, 12)}`);
  prev = sha256(m.body);
}
console.log(`1. hash chain: ${failures ? "BROKEN" : "intact"}`);

// 2. decisions vs chain
const v = vault(provider(n), dep.vault);
const decisions = decisionsFrom(msgs);
const f2 = failures;
for (const d of decisions) {
  if (d.id < 0) continue;
  const entry: Record<string, unknown> = {};
  for (const k of ENTRY_KEYS) entry[k] = (d as any)[k];
  const h = "0x" + sha256(JSON.stringify(entry));
  const onchain = await v.decision(d.id);
  if (onchain.reasonHash !== h) fail(`decision #${d.id}: log hash ${h.slice(0, 12)} != on-chain ${onchain.reasonHash.slice(0, 12)}`);
  const t = (d as any).tx;
  if (Number(onchain.lower) !== t.lo || Number(onchain.upper) !== t.hi || Number(onchain.ruleLower) !== t.rlo || Number(onchain.ruleUpper) !== t.rhi || onchain.hold !== t.hold)
    fail(`decision #${d.id}: logged ranges differ from on-chain`);
}
console.log(`2. ${decisions.length} logged decisions match the vault: ${failures === f2 ? "yes" : "NO"}`);

// 3. scores
const f3 = failures;
const count = Number(await v.scoreCount());
if (decisions.length) {
  const hours = Math.ceil((Date.now() / 1000 - decisions[0].w) / 3600) + 2;
  const mine = new Map((await scoreWindows(decisions, await recentCandles(hours), SIM)).map((s) => [s.id, s]));
  for (let k = 0; k < count; k++) {
    const s = await v.score(k);
    const r = mine.get(Number(s.fromDecision));
    if (!r) fail(`score ${k}: no recomputed window for decision #${s.fromDecision}`);
    else if (r.evidenceHash !== s.evidenceHash || BigInt(r.aiBps) !== s.agentBps || BigInt(r.ruleBps) !== s.ruleBps)
      fail(`score ${k} (decision #${s.fromDecision}): on-chain AI ${s.agentBps} rule ${s.ruleBps}, recomputed AI ${r.aiBps} rule ${r.ruleBps}`);
  }
}
console.log(`3. ${count} on-chain scores recomputed from public data: ${failures === f3 ? "match" : "MISMATCH"}`);
const [a, r] = await v.recentSums();
console.log(`mode now: ${Number(await v.mode()) === 0 ? "AI" : "RULE"} (recent AI ${Number(a) / 100} bps vs rule ${Number(r) / 100} bps)`);
process.exit(failures ? 1 : 0);
