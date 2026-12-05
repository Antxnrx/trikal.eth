// One simulator for every strategy (the AI, the rule, fixed ranges, holding).
// The live scorer uses the same code on the live window, so the replay and the
// on-chain scores are computed the same way.
//
// Fee model (stated in the README, same for every strategy):
//   fees in hour h = feeTier * volumeUsd_h * L / (L_active_h + L)   when the price is in range
//   L_active_h     = rho * fullRangeLiquidity(tvlUsd_h, price_h)
// rho is the pool's measured concentration: current on-chain active liquidity divided by the
// liquidity the same TVL would have as a full-range position. It is measured once and passed in.
// Costs of a move: the SaucerSwap mint fee, gas, and the pool fee on the part that must be swapped
// to the new range's token ratio.

import { amounts, fullRangeLiquidity, inRange, liquidityFor, valueUsd, type PoolSpec, type Position } from "./lp.js";

export interface Candle {
  t: number; // unix seconds, end of the hour
  p: number; // close price, HBAR per USDC
  volumeUsd: number;
  tvlUsd: number;
}

export interface Costs {
  mintFeeUsd: number; // SaucerSwap V2 mintFee() = 5e8 tinycents = $0.05
  gasUsd: number; // per move (collect + decrease + collect + mint)
}

export interface Ctx {
  i: number; // index of the current candle (decision time)
  candles: Candle[]; // full series; a strategy must only read candles[0..i]
  current: Position | null;
}

// "exit" closes the position and holds the tokens it returns (the arena's sit-out); it pays gas only
export type Choice = { action: "move"; lower: number; upper: number } | { action: "keep" } | { action: "exit" };

export interface Strategy {
  name: string;
  decide(ctx: Ctx): Promise<Choice> | Choice;
}

export interface WindowResult {
  i0: number;
  i1: number;
  startValue: number;
  endValue: number;
  fees: number;
  costs: number;
  moved: boolean;
  range: { lower: number; upper: number } | null;
  hoursInRange: number;
  hours: number;
}

export interface SimResult {
  name: string;
  windows: WindowResult[];
  finalValue: number;
  totalFees: number;
  totalCosts: number;
  moves: number;
  hoursInRange: number;
  hours: number;
}

export async function simulate(
  strat: Strategy,
  candles: Candle[],
  opts: { s: PoolSpec; costs: Costs; rho: number; capitalUsd: number; windowHours: number; startIndex: number },
): Promise<SimResult> {
  const { s, costs, rho, windowHours } = opts;
  let pos: Position | null = null;
  let idleUsd = opts.capitalUsd; // value not in a position (in USDC terms, at current price)
  let idleHbar = 0; // HBAR held after an exit (0 unless a strategy exits)
  const windows: WindowResult[] = [];
  let totalFees = 0;
  let totalCosts = 0;
  let moves = 0;
  let hir = 0;
  let hrs = 0;

  for (let i0 = opts.startIndex; i0 + windowHours < candles.length; i0 += windowHours) {
    const p0 = candles[i0].p;
    const startValue = (pos ? valueUsd(pos, p0, s) : 0) + idleUsd + idleHbar / p0;
    let costsW = 0;
    let moved = false;

    const choice = await strat.decide({ i: i0, candles, current: pos });
    if (choice.action === "move") {
      const v = startValue;
      // swap cost: move from the current token mix to the new range's mix
      // idle value (start capital or collected fees) is held as USDC
      const haveUsdc = (pos ? amounts(pos, p0, s).usdc : 0) + idleUsd;
      const L = liquidityFor(v, p0, choice.lower, choice.upper, s);
      const need = amounts({ lower: choice.lower, upper: choice.upper, L }, p0, s);
      const swapUsd = Math.abs(haveUsdc - need.usdc);
      costsW = costs.mintFeeUsd + costs.gasUsd + swapUsd * s.feeTier;
      const L2 = liquidityFor(Math.max(0, v - costsW), p0, choice.lower, choice.upper, s);
      pos = { lower: choice.lower, upper: choice.upper, L: L2 };
      idleUsd = 0;
      idleHbar = 0;
      moved = true;
      moves++;
    } else if (choice.action === "exit" && pos) {
      const a = amounts(pos, p0, s);
      costsW = costs.gasUsd;
      idleUsd += a.usdc - costsW;
      idleHbar += a.hbar;
      pos = null;
      moved = true;
      moves++;
    }

    let feesW = 0;
    let inR = 0;
    for (let h = i0 + 1; h <= i0 + windowHours; h++) {
      const c = candles[h];
      if (pos && inRange(pos, c.p, s)) {
        const Lact = rho * fullRangeLiquidity(c.tvlUsd, c.p);
        feesW += s.feeTier * c.volumeUsd * (pos.L / (Lact + pos.L));
        inR++;
      }
    }
    const p1 = candles[i0 + windowHours].p;
    // fees are kept as idle USDC until the next move reinvests them
    idleUsd += feesW;
    const endValue = (pos ? valueUsd(pos, p1, s) : 0) + idleUsd + idleHbar / p1;

    totalFees += feesW;
    totalCosts += costsW;
    hir += inR;
    hrs += windowHours;
    windows.push({
      i0,
      i1: i0 + windowHours,
      startValue,
      endValue,
      fees: feesW,
      costs: costsW,
      moved,
      range: pos ? { lower: pos.lower, upper: pos.upper } : null,
      hoursInRange: inR,
      hours: windowHours,
    });
  }

  const last = windows[windows.length - 1];
  return {
    name: strat.name,
    windows,
    finalValue: last ? last.endValue : opts.capitalUsd,
    totalFees,
    totalCosts,
    moves,
    hoursInRange: hir,
    hours: hrs,
  };
}

/** Value of simply holding the starting mix (half USDC, half HBAR) over the same span. */
export function holdValue(candles: Candle[], i0: number, i1: number, capitalUsd: number): number {
  const p0 = candles[i0].p;
  const p1 = candles[i1].p;
  const usdc = capitalUsd / 2;
  const hbar = (capitalUsd / 2) * p0; // HBAR bought with half the USDC
  return usdc + hbar / p1;
}
