// Second pre-registered test: v2 (timing agent), v1 again, and the arena, on 90 days that no
// version was built or tuned on (2026-06-08 .. 2026-09-06, just before the first test's data).
//
//   tsx replay/src/older.ts --register   writes replay/data/preregistration-v2.json (once; refuses to overwrite)
//   tsx replay/src/older.ts --test       runs v2 (then v1 if --with-v1), writes replay/data/result-v2.json
//   tsx replay/src/older.ts --test --offline [--with-v1]   re-scores from the saved answers only (no key)
//
// The registration is committed before the first model call. v2's design came from studying v1's
// losses on the first test; that is why it is tested here, on data it has never seen.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { MAINNET_USDC_HBAR as S } from "../../agent/src/lp.js";
import { simulate, holdValue, type Candle, type SimResult, type Strategy, type Choice } from "../../agent/src/sim.js";
import { PROMPT_HASH, modelFromEnv, type ModelClient } from "../../agent/src/brain.js";
import { TIMING_PROMPT_HASH } from "../../agent/src/timing.js";
import { ruleStrategy, fixedStrategy } from "./baselines.js";
import { aiStrategy } from "./ai.js";
import { timingStrategy, timingCacheName } from "./timing.js";
import { summarise } from "./run.js";
import "dotenv/config";

const DATA = "replay/data/pool9-hourly-older.json";
const PRE1 = "replay/data/preregistration.json";
const PRE = "replay/data/preregistration-v2.json";
const OUT = "replay/data/result-v2.json";
const raw = readFileSync(DATA, "utf8");
const candles: Candle[] = JSON.parse(raw).candles;
const dataHash = createHash("sha256").update(raw).digest("hex");
const pre1 = JSON.parse(readFileSync(PRE1, "utf8"));
const START = 168; // one week of history before the first decision
const OPTS = { s: S, costs: pre1.simulator.costs, rho: pre1.simulator.rho, capitalUsd: pre1.simulator.capitalUsd, windowHours: pre1.simulator.windowHours, startIndex: START };
const MODEL = process.env.TRIKAL_MODEL ?? "openai/gpt-oss-120b";
const LOOKBACK = 6; // the vault's scoreWindows (agent/src/config.ts defaultPolicy)
const v1Cache = `replay/data/ai-${MODEL.replace(/[^a-z0-9.-]/gi, "_")}-${PROMPT_HASH.slice(0, 8)}-older.jsonl`;
const v2Cache = timingCacheName(MODEL, "older");

function register() {
  if (existsSync(PRE)) throw new Error(`${PRE} exists; a registration is written once`);
  const pre = {
    registeredAt: new Date().toISOString(),
    purpose: "Second pre-registered test, on data no version was built or tuned on.",
    dataFile: DATA,
    dataSha256: dataHash,
    dataSource: JSON.parse(raw).source,
    testSpan: [new Date(candles[START].t * 1000).toISOString(), new Date(candles.at(-1)!.t * 1000).toISOString()],
    rule: pre1.rule,
    ruleNote: "The same rule and setting as the first registration (chosen on 2026-09-06..10-22); not re-tuned.",
    simulator: { capitalUsd: OPTS.capitalUsd, costs: OPTS.costs, rho: OPTS.rho, windowHours: OPTS.windowHours, startIndex: START, rhoNote: "the first registration's measured value, kept fixed" },
    model: MODEL,
    prompts: { v1Sha256: PROMPT_HASH, v2Sha256: TIMING_PROMPT_HASH },
    v2Design: "The rule decides the range; the model decides only whether to re-centre now (move) or wait. Unusable answers fall back to the rule's choice.",
    primary: {
      metric: "mean per-window return difference (v2 - rule), bps of window start value, bootstrap 95% CI over windows (2000 resamples, seed 7)",
      win: "v2 beats the rule if the whole 95% interval is above 0; loses if the whole interval is below 0; otherwise no clear difference",
    },
    secondary: [
      "v1 - rule on the same windows, same metric (does the first result repeat?)",
      "arena - rule and arena - best single agent, same metric",
    ],
    arena: {
      agents: ["rule", "v1", "v2"],
      leader: `argmax over agents of the sum of each agent's own window returns (its shadow position) over the last ${LOOKBACK} completed windows; ties keep the current leader; the first leader is the rule`,
      vault: "the vault holds the leader's current range: it moves when the leader moves, and once on a change of leader if the ranges differ",
    },
    order: "v2 runs first; v1 runs after, if the model quota allows. The arena result is computed only if both complete.",
  };
  writeFileSync(PRE, JSON.stringify(pre, null, 1));
  console.log(`registered ${PRE}: v2 prompt ${TIMING_PROMPT_HASH.slice(0, 12)}, data ${dataHash.slice(0, 12)}, test ${pre.testSpan.join(" .. ")}`);
}

const bps = (w: { startValue: number; endValue: number }) => ((w.endValue - w.startValue) / w.startValue) * 1e4;
function ci(d: number[], n = 2000, seed = 7): [number, number] {
  let x = seed;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  const m: number[] = [];
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let q = 0; q < d.length; q++) s += d[Math.floor(rnd() * d.length)];
    m.push(s / d.length);
  }
  m.sort((a, b) => a - b);
  return [m[Math.floor(0.025 * n)], m[Math.floor(0.975 * n)]];
}
function cmp(a: number[], b: number[]) {
  const d = a.map((v, j) => v - b[j]);
  const mean = d.reduce((s, v) => s + v, 0) / d.length;
  const [lo, hi] = ci(d);
  return { meanBpsPerWindow: +mean.toFixed(2), ci95: [+lo.toFixed(2), +hi.toFixed(2)], verdict: lo > 0 ? "better" : hi < 0 ? "worse" : "no clear difference", windows: d.length };
}

/** Wrap a strategy to record its choice and its range after each window. */
function recorded(st: Strategy) {
  const range = new Map<number, { lower: number; upper: number }>();
  let cur: { lower: number; upper: number } | null = null;
  const wrapped: Strategy = {
    name: st.name,
    async decide(ctx) {
      const ch: Choice = await st.decide(ctx);
      if (ch.action === "move") cur = { lower: ch.lower, upper: ch.upper };
      if (cur) range.set(ctx.i, cur);
      return ch;
    },
  };
  return { wrapped, range };
}

async function test() {
  const pre = JSON.parse(readFileSync(PRE, "utf8"));
  if (pre.dataSha256 !== dataHash) throw new Error("data file changed since registration");
  if (pre.prompts.v2Sha256 !== TIMING_PROMPT_HASH || pre.prompts.v1Sha256 !== PROMPT_HASH) throw new Error("a prompt changed since registration");
  const offline = process.argv.includes("--offline");
  const withV1 = process.argv.includes("--with-v1");
  const model: ModelClient | null = offline
    ? { name: MODEL, complete: async () => { throw new Error("--offline: no saved answer for this window"); } }
    : modelFromEnv();
  if (!model) throw new Error("set GROQ_API_KEY (or pass --offline to reuse saved answers)");

  const rule = recorded(ruleStrategy(S, pre.rule));
  const v2s = timingStrategy({ model, s: S, rp: pre.rule, costs: OPTS.costs, capitalUsd: OPTS.capitalUsd, rho: OPTS.rho, cacheFile: v2Cache });
  const v2 = recorded(v2s);
  const rRule = await simulate(rule.wrapped, candles, OPTS);
  const rV2 = await simulate(v2.wrapped, candles, OPTS);
  console.log("v2 done");
  let rV1: SimResult | null = null;
  let v1: ReturnType<typeof recorded> | null = null;
  if (withV1) {
    v1 = recorded(aiStrategy({ model, s: S, rp: pre.rule, costs: OPTS.costs, capitalUsd: OPTS.capitalUsd, rho: OPTS.rho, cacheFile: v1Cache }));
    rV1 = await simulate(v1.wrapped, candles, OPTS);
    console.log("v1 done");
  }
  const fixed = [await simulate(fixedStrategy(S, 0.05), candles, OPTS), await simulate(fixedStrategy(S, 0.15), candles, OPTS)];
  const bRule = rRule.windows.map(bps);
  const bV2 = rV2.windows.map(bps);

  // arena: leader from completed windows only; the vault holds the leader's range
  let arena: any = null;
  let rArena: SimResult | null = null;
  if (rV1 && v1) {
    const agents = [
      { name: "rule", b: bRule, range: rule.range },
      { name: "v1", b: rV1.windows.map(bps), range: v1.range },
      { name: "v2", b: bV2, range: v2.range },
    ];
    let leader = 0;
    const leaders: number[] = [];
    let held: { lower: number; upper: number } | null = null;
    const vault: Strategy = {
      name: "arena vault (rule, v1, v2)",
      async decide({ i }) {
        const k = (i - START) / OPTS.windowHours;
        const lo = Math.max(0, k - LOOKBACK);
        const sums = agents.map((a) => a.b.slice(lo, k).reduce((s, x) => s + x, 0));
        for (let j = 0; j < agents.length; j++) if (sums[j] > sums[leader]) leader = j;
        leaders.push(leader);
        const want = agents[leader].range.get(i)!;
        if (!held || held.lower !== want.lower || held.upper !== want.upper) {
          held = want;
          return { action: "move", lower: want.lower, upper: want.upper };
        }
        return { action: "keep" };
      },
    };
    rArena = await simulate(vault, candles, OPTS);
    const bA = rArena.windows.map(bps);
    const best = agents.slice(1).reduce((a, b) => (a.b.reduce((s, x) => s + x, 0) >= b.b.reduce((s, x) => s + x, 0) ? a : b));
    arena = {
      arenaMinusRule: cmp(bA, bRule),
      arenaMinusBestAi: { agent: best.name, ...cmp(bA, best.b) },
      windowsLedBy: Object.fromEntries(agents.map((a, j) => [a.name, leaders.filter((x) => x === j).length])),
      leaderChanges: leaders.filter((x, j) => j > 0 && x !== leaders[j - 1]).length,
    };
  }

  const v2log = v2s.log.filter((r) => "valid" in r.decision);
  const disagree = v2s.log.filter((r) => (r.decision.action === "move") !== (r.rule.action === "move")).length;
  const hold = holdValue(candles, START, rRule.windows.at(-1)!.i1, OPTS.capitalUsd);
  const result = {
    registration: PRE,
    model: MODEL,
    servedBy: offline ? "saved answers (offline re-run)" : model.host ?? "unknown",
    testSpan: pre.testSpan,
    windows: bV2.length,
    v2MinusRule: cmp(bV2, bRule),
    v2: {
      moves: rV2.windows.filter((w) => w.moved).length,
      ruleMoves: rRule.windows.filter((w) => w.moved).length,
      windowsDisagreeingWithRule: disagree,
      invalidAnswers: v2log.filter((r: any) => !r.decision.valid).length,
    },
    v1MinusRule: rV1 ? cmp(rV1.windows.map(bps), bRule) : "not run",
    arena: arena ?? "not run (needs v1)",
    table: [...[rV2, ...(rV1 ? [rV1] : []), rRule, ...(rArena ? [rArena] : []), ...fixed].map((r) => summarise(r, OPTS.capitalUsd)), { strategy: "hold 50/50", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) }],
  };
  writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.table(result.table);
  console.log(JSON.stringify({ ...result, table: undefined }, null, 1));
}

if (process.argv.includes("--register")) register();
else if (process.argv.includes("--test")) await test();
else console.log("usage: tsx replay/src/older.ts --register | --test [--with-v1] [--offline]");
