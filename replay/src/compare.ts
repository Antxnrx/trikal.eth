// The pre-registered comparison.
//   npm run replay -- (baselines only)          see run.ts
//   tsx replay/src/compare.ts --register        picks the rule on the first half, writes preregistration.json
//   tsx replay/src/compare.ts --test            runs the AI and the registered rule on the second half
//
// The rule is chosen on the first half only (its best setting there), so the bar is the rule's
// best case, picked without seeing the test half. The prompt hash is written down before the AI
// sees the test half. The test result reports the mean per-window difference with a bootstrap
// 95% interval, and every window where the AI and the rule chose differently.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { MAINNET_USDC_HBAR as S } from "../../agent/src/lp.js";
import { DEFAULT_RULE, type RuleParams } from "../../agent/src/rule.js";
import { simulate, holdValue, type Candle, type SimResult } from "../../agent/src/sim.js";
import { PROMPT_HASH, modelFromEnv } from "../../agent/src/brain.js";
import { ruleStrategy, fixedStrategy } from "./baselines.js";
import { aiStrategy, cacheName } from "./ai.js";
import { OPTS, summarise } from "./run.js";
import "dotenv/config";

const DATA = "replay/data/pool9-hourly.json";
const raw = readFileSync(DATA, "utf8");
const candles: Candle[] = JSON.parse(raw).candles;
const dataHash = createHash("sha256").update(raw).digest("hex");
const W = OPTS.windowHours;
const nWin = Math.floor((candles.length - 1 - OPTS.startIndex) / W);
const mid = OPTS.startIndex + Math.floor(nWin / 2) * W;
const PRE = "replay/data/preregistration.json";

async function register() {
  const rows: { rp: RuleParams; r: SimResult }[] = [];
  const train = candles.slice(0, mid + 1);
  for (const trigger of ["middle-half", "out-of-range"] as const)
    for (const k of [1.5, 2, 3, 4, 6]) {
      const rp = { ...DEFAULT_RULE, k, trigger };
      rows.push({ rp, r: await simulate(ruleStrategy(S, rp), train, OPTS) });
    }
  rows.sort((a, b) => b.r.finalValue - a.r.finalValue);
  const best = rows[0];
  const pre = {
    registeredAt: new Date().toISOString(),
    dataFile: DATA,
    dataSha256: dataHash,
    trainSpan: [new Date(candles[OPTS.startIndex].t * 1000).toISOString(), new Date(candles[mid].t * 1000).toISOString()],
    testSpan: [new Date(candles[mid].t * 1000).toISOString(), new Date(candles.at(-1)!.t * 1000).toISOString()],
    rule: best.rp,
    ruleTrainReturnBps: Math.round((best.r.finalValue / OPTS.capitalUsd - 1) * 1e4),
    promptSha256: PROMPT_HASH,
    simulator: { capitalUsd: OPTS.capitalUsd, costs: OPTS.costs, rho: OPTS.rho, windowHours: W },
    metric: "mean per-window return difference (AI - rule) in bps of window start value, test half, bootstrap 95% CI over windows (2000 resamples, seed 7)",
    trainTable: rows.map((x) => ({ k: x.rp.k, trigger: x.rp.trigger, returnBps: Math.round((x.r.finalValue / OPTS.capitalUsd - 1) * 1e4), moves: x.r.moves })),
  };
  writeFileSync(PRE, JSON.stringify(pre, null, 1));
  console.log(`registered rule k=${best.rp.k} trigger=${best.rp.trigger}; prompt ${PROMPT_HASH.slice(0, 12)}; test from ${pre.testSpan[0]}`);
}

function windowBps(r: SimResult) {
  return r.windows.map((w) => ((w.endValue - w.startValue) / w.startValue) * 1e4);
}

function bootstrap(diffs: number[], n = 2000, seed = 7): [number, number] {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const means: number[] = [];
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let j = 0; j < diffs.length; j++) s += diffs[Math.floor(rnd() * diffs.length)];
    means.push(s / diffs.length);
  }
  means.sort((a, b) => a - b);
  return [means[Math.floor(0.025 * n)], means[Math.floor(0.975 * n)]];
}

async function test() {
  if (!existsSync(PRE)) throw new Error("run --register first");
  const pre = JSON.parse(readFileSync(PRE, "utf8"));
  if (pre.promptSha256 !== PROMPT_HASH) throw new Error("prompt changed since registration; register again and say so in the README");
  if (pre.dataSha256 !== dataHash) throw new Error("data file changed since registration");
  // --offline: reuse the saved answers only (no key needed; any window without one is an error).
  // This is how CI and anyone else reproduce result.json exactly.
  const offline = process.argv.includes("--offline");
  const model = offline
    ? { name: process.env.TRIKAL_MODEL ?? "openai/gpt-oss-120b", complete: async () => { throw new Error("--offline: no saved answer for this window"); } }
    : modelFromEnv();
  if (!model) throw new Error("set GROQ_API_KEY or OPENROUTER_API_KEY in .env, or pass --offline to reuse the saved answers");
  const rp: RuleParams = pre.rule;
  const opts = { ...OPTS, startIndex: mid };
  const ai = aiStrategy({ model, s: S, rp, costs: OPTS.costs, capitalUsd: OPTS.capitalUsd, rho: OPTS.rho, cacheFile: cacheName(model.name) });
  const rAi = await simulate(ai, candles, opts);
  const rRule = await simulate(ruleStrategy(S, rp), candles, opts);
  const others = [await simulate(fixedStrategy(S, 0.05), candles, opts), await simulate(fixedStrategy(S, 0.15), candles, opts)];
  const a = windowBps(rAi);
  const b = windowBps(rRule);
  const diffs = a.map((x, j) => x - b[j]);
  const mean = diffs.reduce((s, x) => s + x, 0) / diffs.length;
  const ci = bootstrap(diffs);

  const disagreements = ai.log
    .map((row, j) => ({ row, j }))
    .filter(({ row }) => {
      const d = row.decision;
      const ruleMoves = row.rule.action === "move";
      if (d.action === "keep") return ruleMoves;
      return !ruleMoves || d.lower !== row.rule.lower || d.upper !== row.rule.upper;
    })
    .map(({ row, j }) => ({
      t: new Date(row.t * 1000).toISOString(),
      ai: row.decision.action === "move" ? `move ${row.decision.lower}..${row.decision.upper}` : "keep",
      rule: row.rule.action === "move" ? `move ${row.rule.lower}..${row.rule.upper}` : "keep",
      why: row.decision.answer?.why ?? row.decision.problem,
      aiWindowBps: +a[j].toFixed(1),
      ruleWindowBps: +b[j].toFixed(1),
    }));
  const invalid = ai.log.filter((r) => !r.decision.valid).length;
  const hold = holdValue(candles, mid, rAi.windows.at(-1)!.i1, OPTS.capitalUsd);
  const result = {
    model: model.name,
    promptSha256: PROMPT_HASH,
    registeredRule: rp,
    testWindows: diffs.length,
    meanDiffBpsPerWindow: +mean.toFixed(2),
    ci95: ci.map((x) => +x.toFixed(2)),
    aiWinsDisagreements: disagreements.filter((d) => d.aiWindowBps > d.ruleWindowBps).length,
    disagreementsCount: disagreements.length,
    invalidAnswers: invalid,
    table: [...[rAi, rRule, ...others].map((r) => summarise(r, OPTS.capitalUsd)), { strategy: "hold 50/50", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) }],
    disagreements,
  };
  writeFileSync("replay/data/result.json", JSON.stringify(result, null, 1));
  console.table(result.table);
  console.log(`AI - rule per window: ${mean.toFixed(2)} bps (95% CI ${ci[0].toFixed(2)} .. ${ci[1].toFixed(2)}), windows ${diffs.length}`);
  console.log(`disagreements ${disagreements.length}, AI better in ${result.aiWinsDisagreements}; invalid answers ${invalid}`);
}

if (process.argv.includes("--register")) await register();
else if (process.argv.includes("--test")) await test();
else console.log("usage: tsx replay/src/compare.ts --register | --test");
