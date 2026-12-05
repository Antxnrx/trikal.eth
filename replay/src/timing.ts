// v2 as a replay strategy: the rule decides the range, the model decides when to move.
// Every answer is cached by window index, so a run can resume and be re-scored without new calls;
// the cache file is the evidence (every answer, with the inputs it saw).
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { rangeAround, priceToTick, type PoolSpec } from "../../agent/src/lp.js";
import { ruleDecide, type RuleParams } from "../../agent/src/rule.js";
import { buildFeatures } from "../../agent/src/features.js";
import { decideTiming, TIMING_PROMPT_HASH, type TimingDecision, type TimingFeatures } from "../../agent/src/timing.js";
import type { ModelClient } from "../../agent/src/brain.js";
import type { Strategy, Costs, Candle } from "../../agent/src/sim.js";
import { closes } from "./baselines.js";
import { feeEstimate } from "./ai.js";

export interface TimingLogRow {
  i: number;
  t: number;
  decision: TimingDecision | { action: "move"; first: true };
  rule: { action: string; lower: number; upper: number; halfPct: number };
  target: { lower: number; upper: number };
  features?: TimingFeatures;
}

/** The range a "move" goes to: the rule's own range when it moves, else the rule's width centred now. */
export function timingTarget(rule: ReturnType<typeof ruleDecide>, p: number, s: PoolSpec) {
  return rule.action === "move" ? { lower: rule.lower, upper: rule.upper } : rangeAround(p, rule.halfPct, s);
}

/** Inputs for v2 at candle i, from the shadow position `cur` (shared by the replay and the live agent). */
export function timingFeatures(a: {
  candles: Candle[]; i: number; s: PoolSpec; cur: { lower: number; upper: number } | null; hoursSinceMove: number;
  rule: ReturnType<typeof ruleDecide>; target: { lower: number; upper: number }; costs: Costs; capitalUsd: number; rho: number;
}): TimingFeatures {
  const base = buildFeatures({
    candles: a.candles, i: a.i, s: a.s, current: a.cur, hoursSinceMove: a.hoursSinceMove, rule: a.rule,
    moveCostBps: ((a.costs.mintFeeUsd + a.costs.gasUsd) / a.capitalUsd) * 1e4,
    feeBpsPerDayInRangeEstimate: feeEstimate(a.candles, a.i, a.s, a.target.lower, a.target.upper, a.capitalUsd, a.rho),
  });
  const t = priceToTick(a.candles[a.i].p, a.s);
  const inRange = a.cur ? t >= a.cur.lower && t < a.cur.upper : false;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    ...base,
    feeBps4hIfMove: r1(feeEstimate(a.candles, a.i, a.s, a.target.lower, a.target.upper, a.capitalUsd, a.rho) / 6),
    feeBps4hIfWait: a.cur && inRange ? r1(feeEstimate(a.candles, a.i, a.s, a.cur.lower, a.cur.upper, a.capitalUsd, a.rho) / 6) : 0,
  };
}

export function timingStrategy(opts: {
  model: ModelClient; s: PoolSpec; rp: RuleParams; costs: Costs; capitalUsd: number; rho: number; cacheFile: string;
}): Strategy & { log: TimingLogRow[] } {
  const { s, rp } = opts;
  const cache = new Map<number, TimingLogRow>();
  if (existsSync(opts.cacheFile))
    for (const line of readFileSync(opts.cacheFile, "utf8").split("\n")) if (line.trim()) { const r: TimingLogRow = JSON.parse(line); cache.set(r.i, r); }
  let lastMove = -1;
  const log: TimingLogRow[] = [];
  return {
    name: `v2 timing (${opts.model.name})`,
    log,
    async decide({ i, candles, current }) {
      const cur = current ? { lower: current.lower, upper: current.upper } : null;
      const rule = ruleDecide(closes(candles, i), cur, s, rp);
      const target = timingTarget(rule, candles[i].p, s);
      let row = cache.get(i);
      if (!row) {
        if (!cur) {
          row = { i, t: candles[i].t, decision: { action: "move", first: true }, rule: { action: rule.action, lower: rule.lower, upper: rule.upper, halfPct: rule.halfPct }, target };
        } else {
          const f = timingFeatures({ candles, i, s, cur, hoursSinceMove: lastMove < 0 ? -1 : i - lastMove, rule, target, costs: opts.costs, capitalUsd: opts.capitalUsd, rho: opts.rho });
          const d = await decideTiming(opts.model, f, rule.action === "move");
          // an API failure is not a decision: stop; the cache lets the run resume from this window
          if (d.problem?.startsWith("model call failed")) throw new Error(`window ${i}: ${d.problem}`);
          row = { i, t: candles[i].t, decision: d, rule: { action: rule.action, lower: rule.lower, upper: rule.upper, halfPct: rule.halfPct }, target, features: f };
        }
        appendFileSync(opts.cacheFile, JSON.stringify(row) + "\n");
        cache.set(i, row);
      }
      log.push(row);
      if (row.decision.action === "move") {
        lastMove = i;
        return { action: "move", lower: row.target.lower, upper: row.target.upper };
      }
      return { action: "keep" };
    },
  };
}

export const timingCacheName = (model: string, tag: string) => `replay/data/v2-${model.replace(/[^a-z0-9.-]/gi, "_")}-${TIMING_PROMPT_HASH.slice(0, 8)}-${tag}.jsonl`;
