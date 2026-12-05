// Strategies that need no model: the rule, fixed-width ranges, and "never move".
import { rangeAround, type PoolSpec } from "../../agent/src/lp.js";
import { ruleDecide, DEFAULT_RULE, type RuleParams } from "../../agent/src/rule.js";
import type { Strategy, Candle } from "../../agent/src/sim.js";

export function closes(candles: Candle[], i: number, n = 25): number[] {
  return candles.slice(Math.max(0, i - n + 1), i + 1).map((c) => c.p);
}

export function ruleStrategy(s: PoolSpec, rp: RuleParams = DEFAULT_RULE): Strategy {
  return {
    name: `rule (k=${rp.k})`,
    decide: ({ i, candles, current }) => {
      const d = ruleDecide(closes(candles, i), current ? { lower: current.lower, upper: current.upper } : null, s, rp);
      return d.action === "move" ? { action: "move", lower: d.lower, upper: d.upper } : { action: "keep" };
    },
  };
}

/** Re-centres a fixed ±half range whenever the price leaves it. */
export function fixedStrategy(s: PoolSpec, half: number): Strategy {
  return {
    name: `fixed ±${(half * 100).toFixed(0)}%`,
    decide: ({ i, candles, current }) => {
      const p = candles[i].p;
      const r = rangeAround(p, half, s);
      if (!current) return { action: "move", ...r };
      const t = Math.log(p * 100) / Math.log(1.0001);
      if (t < current.lower || t >= current.upper) return { action: "move", ...r };
      return { action: "keep" };
    },
  };
}
