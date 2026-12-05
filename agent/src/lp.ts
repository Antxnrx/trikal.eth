// Concentrated-liquidity math shared by the live agent, the scorer and the replay.
//
// Price convention: `p` is the pool price as SaucerSwap's API reports it for pool 9,
// i.e. HBAR per 1 USDC (token1 per token0, decimals already applied). USD value of
// 1 HBAR is 1 / p. Ticks follow Uniswap v3: rawPrice = 1.0001^tick, where
// rawPrice = p * 10^(dec1 - dec0).

export const TICK_BASE = 1.0001;

export interface PoolSpec {
  dec0: number; // token0 decimals (USDC = 6)
  dec1: number; // token1 decimals (WHBAR = 8)
  tickSpacing: number;
  feeTier: number; // fraction, 0.0015 for the 1500 tier
}

export const MAINNET_USDC_HBAR: PoolSpec = { dec0: 6, dec1: 8, tickSpacing: 30, feeTier: 0.0015 };
export const TESTNET_USDC_HBAR: PoolSpec = { dec0: 6, dec1: 8, tickSpacing: 60, feeTier: 0.003 };

export function priceToTick(p: number, s: PoolSpec): number {
  return Math.log(p * 10 ** (s.dec1 - s.dec0)) / Math.log(TICK_BASE);
}

export function tickToPrice(t: number, s: PoolSpec): number {
  return TICK_BASE ** t / 10 ** (s.dec1 - s.dec0);
}

export function snap(t: number, spacing: number, mode: "floor" | "ceil" | "round" = "round"): number {
  const q = t / spacing;
  const r = mode === "floor" ? Math.floor(q) : mode === "ceil" ? Math.ceil(q) : Math.round(q);
  return r * spacing;
}

/** A range centred on `p` with half-width `halfPct` (0.03 = ±3%), snapped outward to the tick spacing. */
export function rangeAround(p: number, halfPct: number, s: PoolSpec): { lower: number; upper: number } {
  const t = priceToTick(p, s);
  const half = Math.log(1 + halfPct) / Math.log(TICK_BASE);
  let lower = snap(t - half, s.tickSpacing, "floor");
  let upper = snap(t + half, s.tickSpacing, "ceil");
  if (upper - lower < 2 * s.tickSpacing) upper = lower + 2 * s.tickSpacing;
  return { lower, upper };
}

// ---- Position value in "price units": everything is measured in token1 per unit of token0 terms,
// but we only need ratios, so we work with a position of value V (in USDC) at price p.
// Using sqrt prices of the *human* price works because decimals cancel in ratios.

export interface Position {
  lower: number; // tick
  upper: number; // tick
  L: number; // liquidity in human units (sqrt-price space of human price)
}

function sq(t: number, s: PoolSpec): number {
  return Math.sqrt(tickToPrice(t, s));
}

/** Amounts of token0 (USDC) and token1 (HBAR) held by liquidity L at human price p. */
export function amounts(pos: Position, p: number, s: PoolSpec): { usdc: number; hbar: number } {
  const sa = sq(pos.lower, s);
  const sb = sq(pos.upper, s);
  const sp = Math.min(Math.max(Math.sqrt(p), sa), sb);
  // token0 = USDC is the base; price p = token1 per token0.
  // Uniswap v3 with price P = y/x: x = L(1/sp - 1/sb), y = L(sp - sa)
  return { usdc: pos.L * (1 / sp - 1 / sb), hbar: pos.L * (sp - sa) };
}

/** Value in USDC of a position at price p (HBAR per USDC). */
export function valueUsd(pos: Position, p: number, s: PoolSpec): number {
  const a = amounts(pos, p, s);
  return a.usdc + a.hbar / p;
}

/** Liquidity for a position of `valueUsd` USDC opened at price p over [lower, upper]. */
export function liquidityFor(valueUsdc: number, p: number, lower: number, upper: number, s: PoolSpec): number {
  const unit = valueUsd({ lower, upper, L: 1 }, p, s);
  return valueUsdc / unit;
}

export function inRange(pos: Position, p: number, s: PoolSpec): boolean {
  const t = priceToTick(p, s);
  return t >= pos.lower && t < pos.upper;
}

/** Liquidity a full-range position of `valueUsdc` would have at price p (for comparing with pool liquidity). */
export function fullRangeLiquidity(valueUsdc: number, p: number): number {
  // full range: value = L(1/sqrt p) + L*sqrt p / p = 2L/sqrt(p)  (in USDC)
  return (valueUsdc * Math.sqrt(p)) / 2;
}

/** Realised volatility (standard deviation of log returns) of a price series. */
export function realisedVol(prices: number[]): number {
  if (prices.length < 3) return 0;
  const r: number[] = [];
  for (let i = 1; i < prices.length; i++) r.push(Math.log(prices[i] / prices[i - 1]));
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length;
  return Math.sqrt(v);
}
