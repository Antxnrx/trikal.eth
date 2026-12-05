// The live agent. Every window (default 4 h, at UTC hours divisible by the window):
//   1. read the last 8 days of the real market (mainnet pool 9), complete hours only
//   2. the rule decides (its own shadow position), the model decides (its own shadow position)
//   3. the vault's mode says whose choice it follows: AI mode -> the model's, RULE mode -> the rule's
//   4. propose on-chain with the rule's range beside it, wait the vault's delay, execute
//   5. log the decision and the outcome to the HCS topic (hash chained)
// Run: npm run agent            (loop)     npm run agent:once     (one window, now)
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "node:fs";
import { ethers } from "ethers";
import { net, defaultPolicy } from "./config.js";
import { MAINNET_USDC_HBAR as M, priceToTick, rangeAround, tickToPrice } from "./lp.js";
import { ruleDecide, type Range, type RuleParams } from "./rule.js";
import { buildFeatures } from "./features.js";
import { decide, modelFromEnv, toRange, PROMPT_HASH } from "./brain.js";
import { recentCandles } from "./market.js";
import { wallet, vault, poolTick, mintFeeTinybar, txLink } from "./hedera.js";
import { post, sha256 } from "./hcs.js";
import { feeEstimate } from "../../replay/src/ai.js";
import { readMandate } from "./ensread.js";

const n = net();
const WINDOW_H = Number(process.env.TRIKAL_WINDOW_HOURS ?? 4);
const CAPITAL_USD = Number(process.env.TRIKAL_CAPITAL_USD ?? 50);
const COSTS = { mintFeeUsd: 0.05, gasUsd: 0.1 };
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const RP: RuleParams = pre.rule;
const RHO: number = pre.simulator.rho;
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const STATE = `.trikal/state-${n.name}.json`;
const LOCAL_LOG = `.trikal/decisions-${n.name}.jsonl`;
let LIM = { minHalfPct: RP.minHalfPct, maxHalfPct: RP.maxHalfPct };
let mandateTag = "default";

interface State {
  ai: Range | null; // the model's own shadow position, in mainnet ticks
  aiMovedAt: number | null;
  rule: Range | null; // the rule's shadow position, in mainnet ticks
  lastWindow: number | null;
}

const load = (): State => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { ai: null, aiMovedAt: null, rule: null, lastWindow: null });
const save = (s: State) => {
  mkdirSync(".trikal", { recursive: true });
  writeFileSync(STATE, JSON.stringify(s, null, 1));
};
/** Hedera charges for at least 80% of the gas limit, so use the estimate plus 20% instead of a fixed ceiling. */
async function gasFor(estimate: () => Promise<bigint>, fallback: bigint): Promise<bigint> {
  try {
    return ((await estimate()) * 12n) / 10n;
  } catch {
    return fallback;
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REASONS = ["none", "paused", "bad range", "too narrow", "too wide", "price near edge", "cooldown", "daily cap", "rule mode", "expired"];

export async function runWindow() {
  const model = modelFromEnv();
  if (!model) throw new Error("set ANTHROPIC_API_KEY, GROQ_API_KEY or OPENROUTER_API_KEY in .env");
  // limits come from the trikal.eth mandate record (Sepolia ENSv2); the vault enforces its own copy on-chain
  const m = await readMandate();
  if (m) {
    LIM = { minHalfPct: m.minHalfWidthPct / 100, maxHalfPct: m.maxHalfWidthPct / 100 };
    mandateTag = sha256(JSON.stringify(m)).slice(0, 8);
  } else mandateTag = "unreadable-default";
  const st = load();
  const candles = await recentCandles(24 * 8);
  const i = candles.length - 1;
  const c = candles[i];
  if (st.lastWindow === c.t) {
    console.log(`window ${new Date(c.t * 1000).toISOString()} already decided`);
    return;
  }

  // the rule and the model each decide for their own shadow position (as in the replay)
  const closes = candles.slice(-25).map((x) => x.p);
  const rule = ruleDecide(closes, st.rule, M, RP);
  const f = buildFeatures({
    candles,
    i,
    s: M,
    current: st.ai,
    hoursSinceMove: st.aiMovedAt ? Math.round((c.t - st.aiMovedAt) / 3600) : -1,
    rule: ruleDecide(closes, st.ai, M, RP), // what the rule would do from the model's position
    moveCostBps: ((COSTS.mintFeeUsd + COSTS.gasUsd) / CAPITAL_USD) * 1e4,
    feeBpsPerDayInRangeEstimate: feeEstimate(candles, i, M, rule.lower, rule.upper, CAPITAL_USD, RHO),
  });
  const d = await decide(model, f, c.p, M, LIM, !!st.ai);
  let aiMove: Range | null = d.action === "move" ? { lower: d.lower!, upper: d.upper! } : null;
  if (!st.ai && !aiMove) aiMove = { lower: rule.lower, upper: rule.upper }; // first window, invalid answer: start on the rule's range (logged)

  // whose choice does the vault follow?
  const agentW = wallet("AGENT_PRIVATE_KEY");
  const v = vault(agentW, dep.vault);
  const mode = Number(await v.mode()); // 0 AI, 1 RULE
  const follow = mode === 0 ? "ai" : "rule";

  // map to the pool the vault trades in. On mainnet these are the same ticks. On testnet the pool
  // does not track the market, so the same width and skew are applied around its own price.
  const tTick = await poolTick(n);
  let target: Range | null; // null = hold
  let ruleTarget: Range;
  if (n.name === "mainnet") {
    ruleTarget = rule.action === "move" ? { lower: rule.lower, upper: rule.upper } : (st.rule ?? { lower: rule.lower, upper: rule.upper });
    target = follow === "ai" ? aiMove : rule.action === "move" ? ruleTarget : null;
  } else {
    const pT = tickToPrice(tTick, n.spec);
    const rt = rangeAround(pT, rule.halfPct, n.spec);
    ruleTarget = rt;
    if (follow === "ai") {
      if (!aiMove) target = null;
      else if (d.answer && d.action === "move") {
        const r = toRange(d.answer, pT, n.spec, LIM);
        target = "problem" in r ? rt : r;
      } else target = rt;
    } else target = rule.action === "move" ? rt : null;
  }
  // a vault with no position cannot hold
  if (!target && (await v.positionSN()) === 0n) target = ruleTarget;

  const pol = defaultPolicy(n.spec);
  const entry = {
    type: "decision" as const,
    w: c.t,
    mode: follow,
    mkt: Math.round(priceToTick(c.p, M)),
    ai: {
      act: aiMove ? "move" : "keep",
      lo: aiMove?.lower ?? null,
      hi: aiMove?.upper ?? null,
      hw: d.answer?.halfWidthPct ?? null,
      sk: d.answer?.skewPct ?? null,
      same: d.answer?.sameAsRule ?? null,
      why: (d.answer?.why ?? "").slice(0, 240),
      ok: d.valid,
      err: d.problem ?? null,
    },
    rule: { act: rule.action, lo: rule.lower, hi: rule.upper, hw: +(rule.halfPct * 100).toFixed(2) },
    tx: { hold: !target, lo: target?.lower ?? 0, hi: target?.upper ?? 0, rlo: ruleTarget.lower, rhi: ruleTarget.upper, tick: tTick },
    model: d.model,
    prompt: PROMPT_HASH.slice(0, 16),
    mand: mandateTag,
  };
  const reasonHash = "0x" + sha256(JSON.stringify(entry));

  const pargs = [entry.tx.lo, entry.tx.hi, entry.tx.rlo, entry.tx.rhi, entry.tx.hold, reasonHash] as const;
  const ptx = await v.propose(...pargs, { gasLimit: await gasFor(() => v.propose.estimateGas(...pargs), 600_000n) });
  const prc = await ptx.wait();
  let id = -1;
  let outcome = "pending";
  let reason = 0;
  for (const log of prc!.logs) {
    const ev = v.interface.parseLog(log);
    if (!ev) continue;
    if (ev.name === "Proposed") id = Number(ev.args.id);
    if (ev.name === "Held") outcome = "held";
    if (ev.name === "Rejected") (outcome = "refused"), (reason = Number(ev.args.reason));
  }
  console.log(`[${new Date().toISOString()}] decision #${id} mode=${follow} ai=${entry.ai.act} rule=${entry.rule.act} -> ${outcome}${reason ? ` (${REASONS[reason]})` : ""}  ${txLink(prc!.hash)}`);
  const hcs = await post(dep.topicId, { ...entry, id, rh: reasonHash, ptx: prc!.hash, out: outcome, why_refused: reason ? REASONS[reason] : null });
  appendFileSync(LOCAL_LOG, JSON.stringify({ entry, id, reasonHash, proposeTx: prc!.hash, outcome, reason, features: f, raw: d.raw, hcsSeq: hcs.seq }) + "\n");

  if (outcome === "pending") {
    await sleep((pol.minDelay + 4) * 1000);
    const fee = await mintFeeTinybar(n);
    const etx = await v.execute(id, 0, 0, fee, { gasLimit: await gasFor(() => v.execute.estimateGas(id, 0, 0, fee), 3_000_000n) });
    const erc = await etx.wait();
    let res: Record<string, unknown> = { type: "refused" };
    for (const log of erc!.logs) {
      const ev = v.interface.parseLog(log);
      if (!ev) continue;
      if (ev.name === "Executed")
        res = { type: "executed", sn: Number(ev.args.positionSN), liq: ev.args.liquidity.toString(), u0: ev.args.used0.toString(), u1: ev.args.used1.toString(), f0: ev.args.collected0.toString(), f1: ev.args.collected1.toString(), tick: Number(ev.args.tick) };
      if (ev.name === "Rejected") res = { type: "refused", reason: REASONS[Number(ev.args.reason)], tick: Number(ev.args.tick) };
    }
    console.log(`  execute #${id}: ${res.type}${res.reason ? ` (${res.reason})` : ""}  ${txLink(erc!.hash)}`);
    await post(dep.topicId, { ...(res as any), id, etx: erc!.hash });
  }

  // shadow positions move whether or not the vault followed them; they are what gets scored
  if (aiMove) (st.ai = aiMove), (st.aiMovedAt = c.t);
  if (rule.action === "move") st.rule = { lower: rule.lower, upper: rule.upper };
  st.lastWindow = c.t;
  save(st);
}

async function main() {
  if (process.argv.includes("--once")) return runWindow();
  for (;;) {
    try {
      await runWindow();
    } catch (e: any) {
      console.error(`[${new Date().toISOString()}] window failed: ${e.shortMessage ?? e.message}`);
      try {
        await post(dep.topicId, { type: "error", msg: String(e.shortMessage ?? e.message).slice(0, 300) });
      } catch {}
    }
    // next run: 5 minutes after the next UTC hour divisible by the window
    const now = Date.now() / 1000;
    const next = (Math.floor(now / (WINDOW_H * 3600)) + 1) * WINDOW_H * 3600 + 300;
    console.log(`next window at ${new Date(next * 1000).toISOString()}`);
    await sleep((next - now) * 1000);
  }
}

// the Hedera SDK client keeps sockets open; exit once the work is done
if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
  process.exit(0);
}
