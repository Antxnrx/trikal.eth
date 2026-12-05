// Replays strategies over the downloaded candles and prints one comparison table.
// Run: npm run replay            (baselines only)
//      npm run replay -- --ai    (also the AI, using cached or fresh model decisions)
import { readFileSync, writeFileSync } from "node:fs";
import { MAINNET_USDC_HBAR as S, fullRangeLiquidity } from "../../agent/src/lp.js";
import { simulate, holdValue, type Candle, type SimResult, type Strategy } from "../../agent/src/sim.js";
import { ruleStrategy, fixedStrategy } from "./baselines.js";

const data = JSON.parse(readFileSync("replay/data/pool9-hourly.json", "utf8"));
const candles: Candle[] = data.candles;
const pNow = candles.at(-1)!.p;
const Lhuman = Number(data.pool.liquidity) / 1e7; // sqrt(10^6 * 10^8)
const rho = Lhuman / fullRangeLiquidity(candles.at(-1)!.tvlUsd, pNow);

export const OPTS = {
  s: S,
  costs: { mintFeeUsd: 0.05, gasUsd: 0.1 },
  rho,
  capitalUsd: 50,
  windowHours: 4,
  startIndex: 24, // the first day only warms up the volatility estimate
};

export function summarise(r: SimResult, cap: number) {
  const ret = (r.finalValue / cap - 1) * 1e4;
  return {
    strategy: r.name,
    "return bps": ret.toFixed(1),
    "fees $": r.totalFees.toFixed(3),
    "costs $": r.totalCosts.toFixed(3),
    moves: r.moves,
    "time in range": ((100 * r.hoursInRange) / r.hours).toFixed(1) + "%",
  };
}

export async function runAll(extra: Strategy[] = []) {
  const strategies: Strategy[] = [ruleStrategy(S), fixedStrategy(S, 0.02), fixedStrategy(S, 0.05), fixedStrategy(S, 0.15), ...extra];
  const results: SimResult[] = [];
  for (const st of strategies) results.push(await simulate(st, candles, OPTS));
  const lastIdx = results[0].windows.at(-1)!.i1;
  const hold = holdValue(candles, OPTS.startIndex, lastIdx, OPTS.capitalUsd);
  return { results, hold, lastIdx };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { results, hold, lastIdx } = await runAll();
  console.log(`pool concentration rho = ${rho.toFixed(2)}  span ${new Date(candles[OPTS.startIndex].t * 1000).toISOString().slice(0, 10)} .. ${new Date(candles[lastIdx].t * 1000).toISOString().slice(0, 10)}  windows ${results[0].windows.length}`);
  console.table([...results.map((r) => summarise(r, OPTS.capitalUsd)), { strategy: "hold 50/50", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) }]);
  writeFileSync("replay/data/baselines.json", JSON.stringify([...results.map((r) => summarise(r, OPTS.capitalUsd)), { strategy: "hold 50/50", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) }], null, 1));
}
