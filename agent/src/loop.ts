// The live arena. Every window (default 4 h, at UTC hours divisible by the window):
//   1. read the last 8 days of the real market (mainnet pool 9), complete hours only
//   2. each strategy decides for its own shadow position: the rule; v1 (the model picks a range);
//      v2 (the rule picks the range, the model picks when to move)
//   3. read the leader from the vault (the strategy with the best recent record; the rule first)
//   4. the vault holds the leader's range: propose a move when the leader moved or the leader
//      changed, otherwise record a hold; wait the vault's delay; execute
//   5. log every strategy's choice, its reason and the outcome to the HCS topic (hash chained)
// Run: npm run agent            (loop)     npm run agent:once     (one window, now)
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "node:fs";
import { net } from "./config.js";
import { MAINNET_USDC_HBAR as M, priceToTick, snap } from "./lp.js";
import { ruleDecide, type Range, type RuleParams } from "./rule.js";
import { buildFeatures } from "./features.js";
import { decide, modelFromEnv, PROMPT_HASH } from "./brain.js";
import { decideTiming, TIMING_PROMPT_HASH } from "./timing.js";
import { recentCandles } from "./market.js";
import { wallet, vault, poolTick, mintFeeTinybar, txLink } from "./hedera.js";
import { post, sha256 } from "./hcs.js";
import { feeEstimate } from "../../replay/src/ai.js";
import { timingFeatures, timingTarget } from "../../replay/src/timing.js";
import { readMandate } from "./ensread.js";
import { REASONS, STRATEGIES } from "./scoring.js";

const n = net();
const WINDOW_H = Number(process.env.TRIKAL_WINDOW_HOURS ?? 4);
const CAPITAL_USD = Number(process.env.TRIKAL_CAPITAL_USD ?? 50);
const COSTS = { mintFeeUsd: 0.05, gasUsd: 0.1 };
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const RP: RuleParams = pre.rule;
const RHO: number = pre.simulator.rho;
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const STATE = `.trikal/arena-state-${n.name}.json`;
const LOCAL_LOG = `.trikal/arena-decisions-${n.name}.jsonl`;
let LIM = { minHalfPct: RP.minHalfPct, maxHalfPct: RP.maxHalfPct };
let mandateTag = "default";

interface Shadow {
  range: Range | null; // in mainnet ticks
  movedAt: number | null; // candle time of the last move
}
interface State {
  agents: Record<(typeof STRATEGIES)[number], Shadow>;
  vault: { s: number; lower: number; upper: number } | null; // the shadow range the vault last took on
  lastWindow: number | null;
}

const empty = (): State => ({ agents: { rule: { range: null, movedAt: null }, v1: { range: null, movedAt: null }, v2: { range: null, movedAt: null } }, vault: null, lastWindow: null });
const load = (): State => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : empty());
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
const same = (a: Range | null, b: Range | null) => !!a && !!b && a.lower === b.lower && a.upper === b.upper;

export async function runWindow() {
  const model = modelFromEnv();
  if (!model) throw new Error("set GROQ_API_KEY (or OPENROUTER_API_KEY) in .env");
  // limits come from the trikal.eth mandate record (Sepolia ENSv2); the vault enforces its own copy on-chain
  const m = await readMandate();
  if (m) {
    LIM = { minHalfPct: m.minHalfWidthPct / 100, maxHalfPct: m.maxHalfWidthPct / 100 };
    mandateTag = sha256(JSON.stringify(m)).slice(0, 8);
  } else {
    LIM = { minHalfPct: RP.minHalfPct, maxHalfPct: RP.maxHalfPct }; // the label must match the limits used
    mandateTag = "unreadable-default";
  }
  const st = load();
  const candles = await recentCandles(24 * 8);
  const i = candles.length - 1;
  const c = candles[i];
  if (st.lastWindow === c.t) {
    console.log(`window ${new Date(c.t * 1000).toISOString()} already decided`);
    return;
  }
  const closes = candles.slice(-25).map((x) => x.p);
  const hoursSince = (sh: Shadow) => (sh.movedAt ? Math.round((c.t - sh.movedAt) / 3600) : -1);

  // 1. the rule, for its own shadow
  const rule = ruleDecide(closes, st.agents.rule.range, M, RP);

  // 2. v1: the model picks a range (the first, pre-registered design; it lost its first test)
  const v1Rule = ruleDecide(closes, st.agents.v1.range, M, RP);
  const f1 = buildFeatures({
    candles, i, s: M, current: st.agents.v1.range, hoursSinceMove: hoursSince(st.agents.v1), rule: v1Rule,
    moveCostBps: ((COSTS.mintFeeUsd + COSTS.gasUsd) / CAPITAL_USD) * 1e4,
    feeBpsPerDayInRangeEstimate: feeEstimate(candles, i, M, v1Rule.lower, v1Rule.upper, CAPITAL_USD, RHO),
  });
  const d1 = await decide(model, f1, c.p, M, LIM, !!st.agents.v1.range);
  let v1Move: Range | null = d1.action === "move" ? { lower: d1.lower!, upper: d1.upper! } : null;
  if (!st.agents.v1.range && !v1Move) v1Move = { lower: v1Rule.lower, upper: v1Rule.upper }; // first window, unusable answer: start on the rule's range

  // 3. v2: the rule picks the range, the model picks when
  const v2Rule = ruleDecide(closes, st.agents.v2.range, M, RP);
  const target = timingTarget(v2Rule, c.p, M);
  const f2 = timingFeatures({ candles, i, s: M, cur: st.agents.v2.range, hoursSinceMove: hoursSince(st.agents.v2), rule: v2Rule, target, costs: COSTS, capitalUsd: CAPITAL_USD, rho: RHO });
  const d2 = st.agents.v2.range ? await decideTiming(model, f2, v2Rule.action === "move") : null;
  const v2Move: Range | null = !st.agents.v2.range || d2?.action === "move" ? target : null;

  // shadows after this window's decisions (they are what gets scored)
  const next: State["agents"] = {
    rule: rule.action === "move" ? { range: { lower: rule.lower, upper: rule.upper }, movedAt: c.t } : st.agents.rule,
    v1: v1Move ? { range: v1Move, movedAt: c.t } : st.agents.v1,
    v2: v2Move ? { range: v2Move, movedAt: c.t } : st.agents.v2,
  };

  // 4. the vault holds the leader's range
  const agentW = wallet("AGENT_PRIVATE_KEY");
  const v = vault(agentW, dep.vault);
  const lead = Number(await v.leader());
  const leadId = STRATEGIES[lead];
  const want = next[leadId].range!;
  const pol = await v.policy(); // the vault's own policy, not a local copy: the owner can change it
  const mkt = Math.round(priceToTick(c.p, M));
  const tTick = await poolTick(n);
  // map to the pool the vault trades in: the same offsets from the price, so the price sits at the
  // same place in the range (on mainnet these are the market's own ticks)
  const toPool = (r: Range): Range => {
    if (n.name === "mainnet") return r;
    const sp = n.spec.tickSpacing;
    let lower = snap(tTick + (r.lower - mkt), sp, "floor");
    let upper = snap(tTick + (r.upper - mkt), sp, "ceil");
    while (upper - lower < Number(pol.minWidth)) (lower -= sp), (upper += sp); // the testnet pool's spacing is coarser
    return { lower, upper };
  };
  const ruleNow = toPool(next.rule.range!);
  const vaultHasPosition = (await v.positionSN()) !== 0n;
  const changed = !st.vault || st.vault.s !== lead || st.vault.lower !== want.lower || st.vault.upper !== want.upper;
  const move = !vaultHasPosition || changed;
  const poolRange = toPool(want);
  const tx = move
    ? { s: lead, hold: false, lo: lead === 0 ? ruleNow.lower : poolRange.lower, hi: lead === 0 ? ruleNow.upper : poolRange.upper, rlo: ruleNow.lower, rhi: ruleNow.upper, tick: tTick }
    : { s: lead, hold: true, lo: 0, hi: 0, rlo: ruleNow.lower, rhi: ruleNow.upper, tick: tTick };

  const pct = (x: number) => Math.round(x * 100) / 100;
  const entry = {
    type: "decision" as const,
    w: c.t,
    lead,
    mkt,
    // what the AI agents saw, in short (the full inputs are in the agent's local log)
    in: { c4: f2.hbarChange4hPct, c24: f2.hbarChange24hPct, vol: f2.vol1hPct24h, vr: f2.volumeLast4hVs24hAvg, pos: f2.current?.pricePositionPct ?? null, cost: f2.moveCostBps, fM: f2.feeBps4hIfMove, fW: f2.feeBps4hIfWait },
    agents: [
      { id: "rule", act: rule.action, lo: rule.action === "move" ? rule.lower : null, hi: rule.action === "move" ? rule.upper : null, hw: pct(rule.halfPct * 100), why: rule.why },
      { id: "v1", act: v1Move ? "move" : "keep", lo: v1Move?.lower ?? null, hi: v1Move?.upper ?? null, hw: d1.answer?.halfWidthPct ?? null, sk: d1.answer?.skewPct ?? null, why: (d1.answer?.why ?? "").slice(0, 240), ok: d1.valid, err: d1.problem ?? null },
      { id: "v2", act: v2Move ? "move" : "keep", lo: v2Move?.lower ?? null, hi: v2Move?.upper ?? null, gain: d2?.answer?.gainBps ?? null, why: d2 ? (d2.answer?.why ?? "").slice(0, 240) : "first window: start on the rule's range", ok: d2 ? d2.valid : true, err: d2?.problem ?? null },
    ],
    tx,
    model: model.name,
    prompts: { v1: PROMPT_HASH.slice(0, 16), v2: TIMING_PROMPT_HASH.slice(0, 16) },
    mand: mandateTag,
  };
  const reasonHash = "0x" + sha256(JSON.stringify(entry));

  const pargs = [tx.s, tx.lo, tx.hi, tx.rlo, tx.rhi, tx.hold, reasonHash] as const;
  const ptx = await v.propose(...pargs, { gasLimit: await gasFor(() => v.propose.estimateGas(...pargs), 700_000n) });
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
  const say = entry.agents.map((a) => `${a.id}=${a.act}`).join(" ");
  console.log(`[${new Date().toISOString()}] decision #${id} lead=${leadId} ${say} -> ${outcome}${reason ? ` (${REASONS[reason]})` : ""}  ${txLink(prc!.hash)}`);
  const hcs = await post(dep.topicId, { ...entry, id, rh: reasonHash, ptx: prc!.hash, out: outcome, why_refused: reason ? REASONS[reason] : null });
  appendFileSync(LOCAL_LOG, JSON.stringify({ entry, id, reasonHash, proposeTx: prc!.hash, outcome, reason, inputs: { v1: f1, v2: f2 }, raw: { v1: d1.raw, v2: d2?.raw ?? null }, hcsSeq: hcs.seq }) + "\n");
  // the decision is on-chain and logged: the shadows now match the log, whatever happens next
  st.agents = next;
  st.lastWindow = c.t;
  save(st);

  if (outcome === "pending") {
    await sleep((Number(pol.minDelay) + 4) * 1000);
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
    if (res.type === "executed") {
      st.vault = { s: lead, lower: want.lower, upper: want.upper };
      save(st);
    }
  }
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
