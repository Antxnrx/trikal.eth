// Live market data: hourly candles of mainnet SaucerSwap V2 pool 9 (USDC/HBAR 0.15%), the same
// source and shape as the replay. Only complete hours are returned.
export const MARKET_API = "https://api.saucerswap.finance";
export const MARKET_POOL_ID = 9; // mainnet USDC/HBAR 0.15%
import type { Candle } from "./sim.js";

async function get(url: string): Promise<any> {
  let last = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    last = `${r.status}`;
    await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
  }
  throw new Error(`GET ${url} failed (${last})`);
}

export async function recentCandles(hours = 24 * 8, nowSec = Date.now() / 1000): Promise<Candle[]> {
  // SaucerSwap stamps each hourly candle with the END of its hour (timestampSeconds; the start is
  // startTimestampSeconds). A candle stamped at or before the start of the current hour is complete.
  const end = Math.floor(nowSec / 3600) * 3600;
  const rows: any[] = [];
  for (let a = end - hours * 3600; a < end; a += 7 * 86400) {
    const b = Math.min(end + 1, a + 7 * 86400);
    rows.push(...(await get(`${MARKET_API}/v2/pools/conversionRates/${MARKET_POOL_ID}?from=${a}&to=${b}&interval=HOUR`)));
  }
  const seen = new Set<number>();
  return rows
    .filter((r) => r.timestampSeconds <= end && (seen.has(r.timestampSeconds) ? false : (seen.add(r.timestampSeconds), true)))
    .sort((x, y) => x.timestampSeconds - y.timestampSeconds)
    .map((r) => ({ t: r.timestampSeconds, p: r.close, volumeUsd: Number(r.volumeUsd), tvlUsd: Number(r.tvlUsd) }));
}
