// What the agent sees at a decision point. Built only from data up to and including candle i,
// so the replay cannot leak the future. Prices are indexed (now = 100) and times are relative,
// so a model cannot recognise the real dates and recall what HBAR did next.

import { priceToTick, realisedVol, tickToPrice, type PoolSpec } from "./lp.js";
import type { Candle } from "./sim.js";
import type { RuleDecision } from "./rule.js";

export interface Features {
  hourUtc: number;
  weekday: string;
  priceIndexed24h: number[]; // HBAR value in USD, indexed so now = 100, hourly, oldest first
  hbarChange4hPct: number;
  hbarChange24hPct: number;
  hbarChange7dPct: number;
  vol1hPct24h: number; // realised hourly volatility over 24 h, %
  vol1hPct7d: number;
  volumeLast4hVs24hAvg: number; // ratio
  volumeLast24hVs7dAvg: number;
  current: null | { lowerPct: number; upperPct: number; pricePositionPct: number; hoursSinceMove: number };
  rule: { action: string; halfWidthPct: number; why: string };
  moveCostBps: number; // cost of one move in basis points of capital
  feeBpsPerDayInRangeEstimate: number;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** HBAR in USD from the pool price (HBAR per USDC). */
const usd = (p: number) => 1 / p;

export function buildFeatures(args: {
  candles: Candle[];
  i: number;
  s: PoolSpec;
  current: { lower: number; upper: number } | null;
  hoursSinceMove: number;
  rule: RuleDecision;
  moveCostBps: number;
  feeBpsPerDayInRangeEstimate: number;
}): Features {
  const { candles, i, s } = args;
  const now = candles[i];
  const pastN = (n: number) => candles.slice(Math.max(0, i - n), i + 1);
  const h24 = pastN(24);
  const h168 = pastN(168);
  const nowUsd = usd(now.p);
  const chg = (n: number) => {
    const c = candles[Math.max(0, i - n)];
    return (nowUsd / usd(c.p) - 1) * 100;
  };
  const avgVol = (xs: Candle[]) => xs.reduce((a, c) => a + c.volumeUsd, 0) / Math.max(1, xs.length);
  const d = new Date(now.t * 1000);

  let current: Features["current"] = null;
  if (args.current) {
    // range edges as HBAR-in-USD % from now (note: a higher pool price = cheaper HBAR)
    const loUsd = usd(tickToPrice(args.current.upper, s));
    const hiUsd = usd(tickToPrice(args.current.lower, s));
    const t = priceToTick(now.p, s);
    current = {
      lowerPct: round((loUsd / nowUsd - 1) * 100),
      upperPct: round((hiUsd / nowUsd - 1) * 100),
      pricePositionPct: round(((t - args.current.lower) / (args.current.upper - args.current.lower)) * 100),
      hoursSinceMove: args.hoursSinceMove,
    };
  }

  return {
    hourUtc: d.getUTCHours(),
    weekday: DAYS[d.getUTCDay()],
    priceIndexed24h: h24.map((c) => round((usd(c.p) / nowUsd) * 100, 2)),
    hbarChange4hPct: round(chg(4)),
    hbarChange24hPct: round(chg(24)),
    hbarChange7dPct: round(chg(168)),
    vol1hPct24h: round(realisedVol(h24.map((c) => c.p)) * 100, 3),
    vol1hPct7d: round(realisedVol(h168.map((c) => c.p)) * 100, 3),
    volumeLast4hVs24hAvg: round(avgVol(pastN(4)) / Math.max(1e-9, avgVol(h24)), 2),
    volumeLast24hVs7dAvg: round(avgVol(h24) / Math.max(1e-9, avgVol(h168)), 2),
    current,
    rule: { action: args.rule.action, halfWidthPct: round(args.rule.halfPct * 100, 2), why: args.rule.why },
    moveCostBps: round(args.moveCostBps, 1),
    feeBpsPerDayInRangeEstimate: round(args.feeBpsPerDayInRangeEstimate, 1),
  };
}

function round(x: number, d = 2): number {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
