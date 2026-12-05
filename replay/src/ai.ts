// The AI as a replay strategy. Each decision is cached by (window index, prompt hash, model), so
// a replay can be re-run and re-scored without calling the model again, and the cache file is
// the evidence: every answer the model gave, in order.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fullRangeLiquidity, liquidityFor, type PoolSpec } from "../../agent/src/lp.js";
import { ruleDecide, type RuleParams } from "../../agent/src/rule.js";
import { buildFeatures } from "../../agent/src/features.js";
import { decide, PROMPT_HASH, type ModelClient, type BrainDecision } from "../../agent/src/brain.js";
import type { Strategy, Costs, Candle } from "../../agent/src/sim.js";
import { closes } from "./baselines.js";

export interface AiLogRow {
  i: number;
  t: number;
  decision: BrainDecision;
  rule: { action: string; lower: number; upper: number };
  features: unknown;
}

export function aiStrategy(opts: {
  model: ModelClient;
  s: PoolSpec;
  rp: RuleParams;
  costs: Costs;
  capitalUsd: number;
  rho: number;
  cacheFile: string;
}): Strategy & { log: AiLogRow[] } {
  const { s, rp } = opts;
  const cache = new Map<number, AiLogRow>();
  if (existsSync(opts.cacheFile)) {
    for (const line of readFileSync(opts.cacheFile, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row: AiLogRow = JSON.parse(line);
      cache.set(row.i, row);
    }
  }
  let lastMove = -1;
  const log: AiLogRow[] = [];
  return {
    name: `AI (${opts.model.name})`,
    log,
    async decide({ i, candles, current }) {
      const cur = current ? { lower: current.lower, upper: current.upper } : null;
      const rule = ruleDecide(closes(candles, i), cur, s, rp);
      let row = cache.get(i);
      if (!row) {
        const f = buildFeatures({
          candles,
          i,
          s,
          current: cur,
          hoursSinceMove: lastMove < 0 ? -1 : i - lastMove,
          rule,
          moveCostBps: ((opts.costs.mintFeeUsd + opts.costs.gasUsd) / opts.capitalUsd) * 1e4,
          feeBpsPerDayInRangeEstimate: feeEstimate(candles, i, s, rule.lower, rule.upper, opts.capitalUsd, opts.rho),
        });
        const d = await decide(opts.model, f, candles[i].p, s, { minHalfPct: rp.minHalfPct, maxHalfPct: rp.maxHalfPct }, !!current);
        // an API failure is not a decision: stop here; the cache lets the run resume from this window
        if (d.problem?.startsWith("model call failed")) throw new Error(`window ${i}: ${d.problem}`);
        row = { i, t: candles[i].t, decision: d, rule: { action: rule.action, lower: rule.lower, upper: rule.upper }, features: f };
        appendFileSync(opts.cacheFile, JSON.stringify(row) + "\n");
        cache.set(i, row);
      }
      log.push(row);
      const d = row.decision;
      if (d.action === "move" && d.lower !== undefined && d.upper !== undefined) {
        lastMove = i;
        return { action: "move", lower: d.lower, upper: d.upper };
      }
      if (!current) {
        // an invalid first answer: fall back to the rule's range so the run can continue (recorded in the log)
        lastMove = i;
        return { action: "move", lower: rule.lower, upper: rule.upper };
      }
      return { action: "keep" };
    },
  };
}

/** Fee estimate, in bps of capital per day, for a range over the last 24 h of real volume. */
export function feeEstimate(candles: Candle[], i: number, s: PoolSpec, lower: number, upper: number, capitalUsd: number, rho: number): number {
  const p = candles[i].p;
  const L = liquidityFor(capitalUsd, p, lower, upper, s);
  let fees = 0;
  for (const c of candles.slice(Math.max(0, i - 23), i + 1)) {
    const Lact = rho * fullRangeLiquidity(c.tvlUsd, c.p);
    fees += s.feeTier * c.volumeUsd * (L / (Lact + L));
  }
  return (fees / capitalUsd) * 1e4;
}

export const cacheName = (model: string) => `replay/data/ai-${model.replace(/[^a-z0-9.-]/gi, "_")}-${PROMPT_HASH.slice(0, 8)}.jsonl`;
