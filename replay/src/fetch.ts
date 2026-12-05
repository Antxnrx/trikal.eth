// Downloads 90 days of hourly candles for SaucerSwap V2 pool 9 (USDC/HBAR, 0.15%, mainnet)
// from SaucerSwap's public REST API, plus the pool's current on-chain state, into replay/data/.
// Run: npm run replay:fetch
import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

const POOL_ID = 9;
const API = "https://api.saucerswap.finance";
const DAYS = Number(process.env.REPLAY_DAYS ?? 90);
// REPLAY_FROM / REPLAY_TO (ISO dates) fetch a fixed span instead, into REPLAY_OUT
const FIXED_FROM = process.env.REPLAY_FROM ? Date.parse(process.env.REPLAY_FROM) / 1000 : null;
const FIXED_TO = process.env.REPLAY_TO ? Date.parse(process.env.REPLAY_TO) / 1000 : null;
const OUT = process.env.REPLAY_OUT ?? "replay/data/pool9-hourly.json";

async function get(url: string): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
  }
  throw new Error(`GET failed: ${url}`);
}

const now = FIXED_TO ?? Math.floor(Date.now() / 1000 / 3600) * 3600;
const from = FIXED_FROM ?? now - DAYS * 86400;
const rows: any[] = [];
for (let a = from; a < now; a += 7 * 86400) {
  const b = Math.min(now, a + 7 * 86400);
  const chunk = await get(`${API}/v2/pools/conversionRates/${POOL_ID}?from=${a}&to=${b}&interval=HOUR`);
  rows.push(...chunk);
}
const seen = new Set<number>();
const candles = rows
  .filter((r) => (seen.has(r.timestampSeconds) ? false : (seen.add(r.timestampSeconds), true)))
  .sort((x, y) => x.timestampSeconds - y.timestampSeconds)
  .filter((r) => r.timestampSeconds >= from && r.timestampSeconds <= now)
  .map((r) => ({ t: r.timestampSeconds, p: r.close, volumeUsd: Number(r.volumeUsd), tvlUsd: Number(r.tvlUsd) }));

const pools = await get(`${API}/v2/pools`);
const pool = pools.find((x: any) => x.id === POOL_ID);

mkdirSync("replay/data", { recursive: true });
const out = {
  source: `${API}/v2/pools/conversionRates/${POOL_ID}?interval=HOUR`,
  fetchedAt: new Date().toISOString(),
  pool: { id: POOL_ID, contractId: pool.contractId, fee: pool.fee, tickCurrent: pool.tickCurrent, liquidity: pool.liquidity, sqrtRatioX96: pool.sqrtRatioX96 },
  candles,
};
const body = JSON.stringify(out);
writeFileSync(OUT, body);
const hash = createHash("sha256").update(body).digest("hex");
console.log(`saved ${candles.length} hourly candles (${new Date(candles[0].t * 1000).toISOString()} .. ${new Date(candles.at(-1)!.t * 1000).toISOString()}) sha256=${hash}`);
