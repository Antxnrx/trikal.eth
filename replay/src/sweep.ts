// Finds the strongest simple rule on the replay data. The agent is compared with this one,
// so the bar is set by the rule's best case, not a weak default.
import { readFileSync } from "node:fs";
import { MAINNET_USDC_HBAR as S } from "../../agent/src/lp.js";
import { DEFAULT_RULE } from "../../agent/src/rule.js";
import { simulate, type Candle } from "../../agent/src/sim.js";
import { ruleStrategy } from "./baselines.js";
import { OPTS, summarise } from "./run.js";

const candles: Candle[] = JSON.parse(readFileSync("replay/data/pool9-hourly.json", "utf8")).candles;
const rows = [];
for (const capitalUsd of [50, 1000])
  for (const trigger of ["middle-half", "out-of-range"] as const)
    for (const k of [1.5, 2, 3, 4, 6]) {
      const r = await simulate(ruleStrategy(S, { ...DEFAULT_RULE, k, trigger }), candles, { ...OPTS, capitalUsd });
      rows.push({ capital: capitalUsd, trigger, k, ...summarise(r, capitalUsd) });
    }
console.table(rows.map(({ strategy, ...x }) => x));
