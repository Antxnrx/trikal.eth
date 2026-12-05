// The rule the agent has to beat. Deliberately simple, deliberately strong:
// width follows recent volatility, and it only moves when the price drifts
// out of the middle half of the range. A fixed ±2% range lost to this rule in
// 66 of 70 disagreeing windows on 90 days of HBAR data, so it is a fair bar.

import { priceToTick, rangeAround, realisedVol, type PoolSpec } from "./lp.js";

export interface RuleParams {
  k: number; // half-width = k * sigma over one decision window
  windowHours: number; // decision interval
  minHalfPct: number;
  maxHalfPct: number;
  trigger: "middle-half" | "out-of-range"; // when to re-centre
}

export const DEFAULT_RULE: RuleParams = { k: 2, windowHours: 4, minHalfPct: 0.005, maxHalfPct: 0.1, trigger: "middle-half" };

export interface Range {
  lower: number;
  upper: number;
}

export interface RuleDecision {
  action: "move" | "keep";
  lower: number;
  upper: number;
  halfPct: number;
  sigmaHourly: number;
  why: string;
}

/**
 * @param hourly last 25+ hourly closes (oldest first), last element is now
 * @param current the range currently in place, or null when there is none
 */
export function ruleDecide(hourly: number[], current: Range | null, s: PoolSpec, rp: RuleParams = DEFAULT_RULE): RuleDecision {
  const p = hourly[hourly.length - 1];
  const sigma = realisedVol(hourly.slice(-25));
  const raw = rp.k * sigma * Math.sqrt(rp.windowHours);
  const halfPct = Math.min(rp.maxHalfPct, Math.max(rp.minHalfPct, raw));
  const target = rangeAround(p, halfPct, s);

  if (!current) {
    return { action: "move", ...target, halfPct, sigmaHourly: sigma, why: "no position yet" };
  }
  const t = priceToTick(p, s);
  const w = current.upper - current.lower;
  const innerLo = rp.trigger === "middle-half" ? current.lower + w / 4 : current.lower;
  const innerHi = rp.trigger === "middle-half" ? current.upper - w / 4 : current.upper;
  const targetW = target.upper - target.lower;
  if (t < innerLo || t > innerHi) {
    return { action: "move", ...target, halfPct, sigmaHourly: sigma, why: rp.trigger === "middle-half" ? "price left the middle half of the range" : "price left the range" };
  }
  if (targetW > 2 * w || targetW < w / 2) {
    return { action: "move", ...target, halfPct, sigmaHourly: sigma, why: "volatility changed the target width by more than 2x" };
  }
  return {
    action: "keep",
    lower: current.lower,
    upper: current.upper,
    halfPct,
    sigmaHourly: sigma,
    why: rp.trigger === "middle-half" ? "price is in the middle half and width still fits" : "price is still in range and width still fits",
  };
}
