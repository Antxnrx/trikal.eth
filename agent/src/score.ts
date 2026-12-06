// The scorer. Recomputes every completed window from public data and posts every strategy's result
// for the ones not yet on-chain with settle(). The arena then hands the money to the strategy with
// the best sum over the recent windows (ties keep the leader; the rule leads first).
// Run: npm run score
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { net } from "./config.js";
import { wallet, vault, txLink } from "./hedera.js";
import { recentCandles } from "./market.js";
import { topicMessages, decisionsFrom, scoreWindows, SCORE_UNIT, STRATEGIES } from "./scoring.js";

const n = net();
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
// fixed, and the same in verify.ts and the web page, so the scorer and every checker agree
const SIM = { capitalUsd: 50, costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: pre.simulator.rho, windowHours: 4 };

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
    const tx = await v.settle(s.id, s.id, s.bps, s.holdBps, s.evidenceHash, { gasLimit: 500_000 });
    const rc = await tx.wait();
    let flip = "";
    for (const log of rc!.logs) {
      const ev = v.interface.parseLog(log);
      if (ev?.name === "LeaderChanged")
        flip = ` -> the money now follows ${STRATEGIES[Number(ev.args.to)]} (recent sums ${ev.args.sums.slice(0, s.bps.length).map((x: bigint, j: number) => `${STRATEGIES[j]} ${Number(x) / SCORE_UNIT}`).join(", ")} bps)`;
    }
    settledAny = true;
    console.log(`settled decision #${s.id}: ${s.bps.map((b, j) => `${STRATEGIES[j]} ${(b / SCORE_UNIT).toFixed(2)}`).join(", ")} bps; hold ${(s.holdBps / SCORE_UNIT).toFixed(2)} bps${flip}  ${txLink(rc!.hash)}`);
  }

  // mirror the result into trikal.score on ENS, through the governed account (scorer signs, broadcaster submits)
  if (settledAny && existsSync("deployments/governed.json") && !process.argv.includes("--no-ens")) {
    const sums: bigint[] = await v.recentSums();
    const leader = STRATEGIES[Number(await v.leader())];
    const fmt = (x: bigint) => `${Number(x) >= 0 ? "+" : ""}${(Number(x) / SCORE_UNIT).toFixed(2)}bps`;
    const text = `leader=${leader} ${STRATEGIES.map((id, j) => `${id}=${fmt(sums[j])}`).join(" ")} windows=${Number(await v.scoreCount())} vault=${n.name}:${dep.vault} at=${new Date().toISOString().slice(0, 16)}Z`;
    try {
      execFileSync("npx", ["tsx", "agent/src/governed.ts", "score", text], { stdio: "inherit" });
    } catch (e: any) {
      console.error(`ENS score update failed: ${e.message}`);
    }
    // each agent's own name carries its own record: rule/v1/v2.trikal.eth, trikal.score
    const ens = existsSync("deployments/ens.json") ? JSON.parse(readFileSync("deployments/ens.json", "utf8")) : {};
    const windows = Number(await v.scoreCount());
    for (const [j, id] of STRATEGIES.entries()) {
      if (!ens.agentWriters?.[id]) continue;
      const own = `score=${fmt(sums[j])} over the last ${Math.min(windows, Number((await v.policy()).scoreWindows))} windows; ${leader === id ? "manages the money" : `${leader} manages the money`}; windows=${windows} at=${new Date().toISOString().slice(0, 16)}Z`;
      try {
        execFileSync("npx", ["tsx", "agent/src/governed.ts", "score-agent", `${id} ${own}`], { stdio: "inherit" });
      } catch (e: any) {
        console.error(`ENS score update for ${id} failed: ${e.message}`);
      }
    }
  }
}

// the Hedera SDK client keeps sockets open; exit once the work is done
if (import.meta.url === `file://${process.argv[1]}`) {
  await runScore();
  process.exit(0);
}
