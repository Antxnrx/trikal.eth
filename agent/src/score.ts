// The scorer. Recomputes every completed window from public data and posts the ones not yet
// on-chain with settle(). The vault flips to RULE mode when the model's recent windows sum
// below the rule's, and back when they do not.
// Run: npm run score
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { net } from "./config.js";
import { wallet, vault, txLink } from "./hedera.js";
import { recentCandles } from "./market.js";
import { topicMessages, decisionsFrom, scoreWindows, SCORE_UNIT } from "./scoring.js";

const n = net();
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const SIM = { capitalUsd: Number(process.env.TRIKAL_CAPITAL_USD ?? 50), costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: pre.simulator.rho, windowHours: Number(process.env.TRIKAL_WINDOW_HOURS ?? 4) };

export async function runScore() {
  const decisions = decisionsFrom(await topicMessages(n, dep.topicId));
  if (!decisions.length) return console.log("no decisions logged yet");
  const hours = Math.ceil((Date.now() / 1000 - decisions[0].w) / 3600) + 2;
  const candles = await recentCandles(hours);
  const scores = await scoreWindows(decisions, candles, SIM);
  const v = vault(wallet("SCORER_PRIVATE_KEY"), dep.vault);
  const count = Number(await v.scoreCount());
  const lastTo = count ? Number((await v.score(count - 1)).toDecision) : -1;
  mkdirSync(`evidence/${n.name}`, { recursive: true });
  let settledAny = false;
  for (const s of scores) {
    if (s.id <= lastTo) continue;
    writeFileSync(`evidence/${n.name}/${s.id}.json`, JSON.stringify(s.evidence));
    const tx = await v.settle(s.id, s.id, s.aiBps, s.ruleBps, s.holdBps, s.evidenceHash, { gasLimit: 400_000 });
    const rc = await tx.wait();
    let flip = "";
    for (const log of rc!.logs) {
      const ev = v.interface.parseLog(log);
      if (ev?.name === "ModeChanged") flip = ` -> mode now ${Number(ev.args.mode) === 0 ? "AI" : "RULE"} (AI ${Number(ev.args.agentSum) / SCORE_UNIT} vs rule ${Number(ev.args.ruleSum) / SCORE_UNIT} bps over recent windows)`;
    }
    settledAny = true;
    console.log(`settled decision #${s.id}: AI ${(s.aiBps / SCORE_UNIT).toFixed(2)} bps, rule ${(s.ruleBps / SCORE_UNIT).toFixed(2)} bps, hold ${(s.holdBps / SCORE_UNIT).toFixed(2)} bps${flip}  ${txLink(rc!.hash)}`);
  }

  // mirror the result into trikal.score on ENS, through the governed account (scorer signs, broadcaster submits)
  if (settledAny && existsSync("deployments/governed.json") && !process.argv.includes("--no-ens")) {
    const [a, r] = await v.recentSums();
    const mode = Number(await v.mode()) === 0 ? "AI" : "RULE";
    const fmt = (x: bigint) => `${Number(x) >= 0 ? "+" : ""}${(Number(x) / SCORE_UNIT).toFixed(2)}bps`;
    const text = `mode=${mode} ai=${fmt(a)} rule=${fmt(r)} windows=${Number(await v.scoreCount())} vault=${n.name}:${dep.vault} at=${new Date().toISOString().slice(0, 16)}Z`;
    try {
      execFileSync("npx", ["tsx", "agent/src/governed.ts", "score", text], { stdio: "inherit" });
    } catch (e: any) {
      console.error(`ENS score update failed: ${e.message}`);
    }
  }
}

// the Hedera SDK client keeps sockets open; exit once the work is done
if (import.meta.url === `file://${process.argv[1]}`) {
  await runScore();
  process.exit(0);
}
