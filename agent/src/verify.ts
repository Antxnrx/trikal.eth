// Anyone can run this. It needs no keys: it reads the HCS log (mirror node), the vault (JSON-RPC)
// and the market candles (SaucerSwap API), and checks:
//   1. the log's hash chain is unbroken
//   2. every proposal in the vault has a log entry that hashes to its reasonHash, with the same
//      ranges, and every logged proposal exists in the vault (decisions and labelled break tests)
//   3. every on-chain score (every strategy's) equals the score recomputed from public data
// Run: npm run verify            (TRIKAL_NETWORK=testnet|mainnet)
import { readFileSync } from "node:fs";
import { net } from "./config.js";
import { provider, vault } from "./hedera.js";
import { sha256 } from "./hcs.js";
import { recentCandles } from "./market.js";
import { topicMessages, decisionsFrom, scoreWindows, proposalsFrom, checkProposals, STRATEGIES } from "./scoring.js";

const n = net();
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const SIM = { capitalUsd: Number(process.env.TRIKAL_CAPITAL_USD ?? 50), costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: pre.simulator.rho, windowHours: Number(process.env.TRIKAL_WINDOW_HOURS ?? 4) };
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

// 2. proposals: log vs vault, both directions
const v = vault(provider(n), dep.vault);
const decisions = decisionsFrom(msgs);
const logged = proposalsFrom(msgs);
const total = Number(await v.decisionCount());
const onchain = new Map<number, any>();
for (let id = 0; id < total; id++) {
  const d = await v.decision(id);
  onchain.set(id, { reasonHash: d.reasonHash, strategy: Number(d.strategy), lower: Number(d.lower), upper: Number(d.upper), ruleLower: Number(d.ruleLower), ruleUpper: Number(d.ruleUpper), hold: d.hold });
}
const chk = checkProposals(logged, onchain);
for (const p of chk.problems) fail(p);
const tests = logged.filter((d) => d.type === "test").length;
console.log(`2. ${total} proposals in the vault, ${chk.matched} matched to the log (${logged.length - tests} decisions, ${tests} labelled tests): ${chk.problems.length ? "NO" : "yes"}`);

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
    else {
      const onc = r.bps.map((_, j) => Number(s.bps[j]));
      if (r.evidenceHash !== s.evidenceHash || onc.some((x, j) => x !== r.bps[j]) || Number(s.holdBps) !== r.holdBps)
        fail(`score ${k} (decision #${s.fromDecision}): on-chain ${onc.join("/")}, recomputed ${r.bps.join("/")}`);
    }
  }
}
console.log(`3. ${count} on-chain scores recomputed from public data: ${failures === f3 ? "match" : "MISMATCH"}`);
const sums: bigint[] = await v.recentSums();
console.log(`the money follows: ${STRATEGIES[Number(await v.leader())]} (recent sums ${STRATEGIES.map((id, j) => `${id} ${Number(sums[j]) / 100}`).join(", ")} bps)`);
process.exit(failures ? 1 : 0);
