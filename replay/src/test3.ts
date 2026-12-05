// Third registered test: the arena with a sticky handover, on 90 days before test 2's data.
//
// Test 2 showed the registered handover (follow the best 6-window sum, switch on any lead) reacting
// to noise: 136 changes of leader in 539 windows, each paying a move. The sticky handover: a
// challenger takes the money only when its sum over the last N windows beats the leader's by more than
// M bps, for P scored windows in a row. Otherwise the leader keeps it. The rule leads first.
//
//   tsx replay/src/test3.ts --tune                 pick N, M, P on test 2's span (saved answers, no calls)
//   tsx replay/src/test3.ts --register N M P       write replay/data/preregistration-v3.json (once)
//   tsx replay/src/test3.ts --test [--offline]     run v2 and v1 on the new span, write replay/data/result-v3.json
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { MAINNET_USDC_HBAR as S } from "../../agent/src/lp.js";
import { simulate, holdValue, type Candle, type SimResult, type Strategy, type Choice } from "../../agent/src/sim.js";
import { PROMPT_HASH, modelFromEnv, type ModelClient } from "../../agent/src/brain.js";
import { TIMING_PROMPT_HASH } from "../../agent/src/timing.js";
import { ruleStrategy } from "./baselines.js";
import { aiStrategy } from "./ai.js";
import { timingStrategy } from "./timing.js";
import { summarise } from "./run.js";
import "dotenv/config";

const MODEL = process.env.TRIKAL_MODEL ?? "openai/gpt-oss-120b";
const m8 = MODEL.replace(/[^a-z0-9.-]/gi, "_");
export const PRE1 = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
export const START = 168;
export const OPTS = { s: S, costs: PRE1.simulator.costs, rho: PRE1.simulator.rho, capitalUsd: PRE1.simulator.capitalUsd, windowHours: PRE1.simulator.windowHours, startIndex: START };
const PRE = "replay/data/preregistration-v3.json";
const OUT = "replay/data/result-v3.json";
export const SPAN = {
  // test 2's span and saved answers: used only to tune N, M, P
  tune: { data: "replay/data/pool9-hourly-older.json", v1: `replay/data/ai-${m8}-${PROMPT_HASH.slice(0, 8)}-older.jsonl`, v2: `replay/data/v2-${m8}-${TIMING_PROMPT_HASH.slice(0, 8)}-older.jsonl` },
  // the new, untouched span
  test: { data: "replay/data/pool9-hourly-oldest.json", v1: `replay/data/ai-${m8}-${PROMPT_HASH.slice(0, 8)}-oldest.jsonl`, v2: `replay/data/v2-${m8}-${TIMING_PROMPT_HASH.slice(0, 8)}-oldest.jsonl` },
};

export interface Handover {
  N: number; // windows in the record
  M: number; // margin, bps, the challenger's sum must exceed the leader's by
  P: number; // scored windows in a row the challenger must hold that lead
}

export const bps = (w: { startValue: number; endValue: number }) => ((w.endValue - w.startValue) / w.startValue) * 1e4;

/** Who leads at each window, from the windows before it only. Mirrors TrikalArena.settle. */
export function leaders(records: number[][], h: Handover): number[] {
  const n = records[0].length;
  let lead = 0;
  let pending = -1;
  let streak = 0;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    if (k > 0) {
      const lo = Math.max(0, k - h.N);
      const sums = records.map((b) => b.slice(lo, k).reduce((s, x) => s + x, 0));
      let best = lead;
      for (let j = 0; j < records.length; j++) if (sums[j] > sums[best]) best = j;
      if (best !== lead && sums[best] - sums[lead] > h.M) {
        streak = pending === best ? streak + 1 : 1;
        pending = best;
        if (streak >= h.P) (lead = best), (pending = -1), (streak = 0);
      } else (pending = -1), (streak = 0);
    }
    out.push(lead);
  }
  return out;
}

/** Wrap a strategy to record the range it holds after each window. */
export function recorded(st: Strategy) {
  const range = new Map<number, { lower: number; upper: number }>();
  let cur: { lower: number; upper: number } | null = null;
  return {
    range,
    wrapped: {
      name: st.name,
      async decide(ctx) {
        const ch: Choice = await st.decide(ctx);
        if (ch.action === "move") cur = { lower: ch.lower, upper: ch.upper };
        if (cur) range.set(ctx.i, cur);
        return ch;
      },
    } as Strategy,
  };
}

export async function shadows(data: string, files: { v1: string; v2: string }, model: ModelClient) {
  const candles: Candle[] = JSON.parse(readFileSync(data, "utf8")).candles;
  const rule = recorded(ruleStrategy(S, PRE1.rule));
  const v1 = recorded(aiStrategy({ model, s: S, rp: PRE1.rule, costs: OPTS.costs, capitalUsd: OPTS.capitalUsd, rho: OPTS.rho, cacheFile: files.v1 }));
  const v2 = recorded(timingStrategy({ model, s: S, rp: PRE1.rule, costs: OPTS.costs, capitalUsd: OPTS.capitalUsd, rho: OPTS.rho, cacheFile: files.v2 }));
  const rRule = await simulate(rule.wrapped, candles, OPTS);
  const rV2 = await simulate(v2.wrapped, candles, OPTS);
  console.log("v2 done");
  const rV1 = await simulate(v1.wrapped, candles, OPTS);
  console.log("v1 done");
  return { candles, agents: [{ name: "rule", r: rRule, range: rule.range }, { name: "v1", r: rV1, range: v1.range }, { name: "v2", r: rV2, range: v2.range }] };
}

/** The vault holds the leader's current range: it moves when the leader moves, and once on a change of leader. */
async function arena(candles: Candle[], agents: { range: Map<number, { lower: number; upper: number }> }[], lead: number[]): Promise<SimResult> {
  let held: { lower: number; upper: number } | null = null;
  const vault: Strategy = {
    name: "arena",
    async decide({ i }) {
      const k = (i - START) / OPTS.windowHours;
      const want = agents[lead[k]].range.get(i)!;
      if (!held || held.lower !== want.lower || held.upper !== want.upper) {
        held = want;
        return { action: "move", lower: want.lower, upper: want.upper };
      }
      return { action: "keep" };
    },
  };
  return simulate(vault, candles, OPTS);
}

export function ci(d: number[], n = 2000, seed = 7): [number, number] {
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
export function cmp(a: number[], b: number[]) {
  const d = a.map((v, j) => v - b[j]);
  const mean = d.reduce((s, v) => s + v, 0) / d.length;
  const [lo, hi] = ci(d);
  return { meanBpsPerWindow: +mean.toFixed(2), ci95: [+lo.toFixed(2), +hi.toFixed(2)], verdict: lo > 0 ? "better" : hi < 0 ? "worse" : "no clear difference", windows: d.length };
}

export const offlineModel = (): ModelClient => ({ name: MODEL, complete: async () => { throw new Error("--offline: no saved answer for this window"); } });

async function tune() {
  const { candles, agents } = await shadows(SPAN.tune.data, SPAN.tune, offlineModel());
  const recs = agents.map((a) => a.r.windows.map(bps));
  const rule = recs[0];
  const rows = [];
  for (const N of [6, 12, 18])
    for (const M of [0, 30, 60, 100])
      for (const P of [1, 2, 3]) {
        const lead = leaders(recs, { N, M, P });
        const r = await arena(candles, agents, lead);
        const c = cmp(r.windows.map(bps), rule);
        rows.push({ N, M, P, "arena-rule bps/window": c.meanBpsPerWindow, ci: c.ci95.join(".."), changes: lead.filter((x, j) => j && x !== lead[j - 1]).length, "return bps": ((r.finalValue / OPTS.capitalUsd - 1) * 1e4).toFixed(0) });
      }
  rows.sort((a, b) => b["arena-rule bps/window"] - a["arena-rule bps/window"]);
  console.table(rows.slice(0, 12));
}

function register(N: number, M: number, P: number) {
  if (existsSync(PRE)) throw new Error(`${PRE} exists; a registration is written once`);
  const raw = readFileSync(SPAN.test.data, "utf8");
  const candles: Candle[] = JSON.parse(raw).candles;
  const pre = {
    registeredAt: new Date().toISOString(),
    purpose: "Third registered test: the arena with a sticky handover, chosen on test 2's span, tested on 90 days before it.",
    dataFile: SPAN.test.data,
    dataSha256: createHash("sha256").update(raw).digest("hex"),
    testSpan: [new Date(candles[START].t * 1000).toISOString(), new Date(candles.at(-1)!.t * 1000).toISOString()],
    rule: PRE1.rule,
    simulator: { ...OPTS, s: undefined },
    model: MODEL,
    prompts: { v1Sha256: PROMPT_HASH, v2Sha256: TIMING_PROMPT_HASH },
    handover: { N, M, P, description: `a challenger takes the money only when its sum over the last ${N} windows beats the leader's by more than ${M} bps, for ${P} scored windows in a row; ties and smaller leads keep the leader; the rule leads first; the vault holds the leader's range` },
    tunedOn: "test 2's span (2026-06-08..2026-09-06) with its saved answers; this span was not used",
    primary: {
      metric: "mean per-window return difference (arena - rule), bps, bootstrap 95% CI over windows (2000 resamples, seed 7)",
      deploy: "the sticky arena replaces the live arena unless the whole 95% interval is below zero (clearly worse than the rule)",
    },
    secondary: ["v2 - rule (third look at v2)", "v1 - rule", "the test-2 handover (switch on any lead, N=6) on this span, for comparison"],
  };
  writeFileSync(PRE, JSON.stringify(pre, null, 1));
  console.log(`registered ${PRE}: N=${N} M=${M} P=${P}, data ${pre.dataSha256.slice(0, 12)}, test ${pre.testSpan.join(" .. ")}`);
}

async function test() {
  const pre = JSON.parse(readFileSync(PRE, "utf8"));
  const raw = readFileSync(SPAN.test.data, "utf8");
  if (createHash("sha256").update(raw).digest("hex") !== pre.dataSha256) throw new Error("data changed since registration");
  if (pre.prompts.v1Sha256 !== PROMPT_HASH || pre.prompts.v2Sha256 !== TIMING_PROMPT_HASH) throw new Error("a prompt changed since registration");
  const model = process.argv.includes("--offline") ? offlineModel() : modelFromEnv();
  if (!model) throw new Error("set GROQ_API_KEY(S), or pass --offline");
  const { candles, agents } = await shadows(SPAN.test.data, SPAN.test, model);
  const recs = agents.map((a) => a.r.windows.map(bps));
  const lead = leaders(recs, pre.handover);
  const sticky = await arena(candles, agents, lead);
  const leadOld = leaders(recs, { N: 6, M: 0, P: 1 });
  const old = await arena(candles, agents, leadOld);
  const changes = (l: number[]) => l.filter((x, j) => j && x !== l[j - 1]).length;
  const hold = holdValue(candles, START, agents[0].r.windows.at(-1)!.i1, OPTS.capitalUsd);
  const result = {
    registration: PRE,
    model: MODEL,
    testSpan: pre.testSpan,
    windows: recs[0].length,
    handover: { N: pre.handover.N, M: pre.handover.M, P: pre.handover.P },
    arenaMinusRule: cmp(sticky.windows.map(bps), recs[0]),
    arena: { leaderChanges: changes(lead), windowsLedBy: Object.fromEntries(agents.map((a, j) => [a.name, lead.filter((x) => x === j).length])) },
    deploy: cmp(sticky.windows.map(bps), recs[0]).ci95[1] >= 0,
    v2MinusRule: cmp(recs[2], recs[0]),
    v1MinusRule: cmp(recs[1], recs[0]),
    test2HandoverMinusRule: { ...cmp(old.windows.map(bps), recs[0]), leaderChanges: changes(leadOld) },
    table: [
      ...[{ ...sticky, name: `arena, sticky handover (N=${pre.handover.N}, M=${pre.handover.M}, P=${pre.handover.P})` }, { ...old, name: "arena, test-2 handover" }, ...agents.map((a) => ({ ...a.r, name: a.name }))].map((r) => summarise(r as SimResult, OPTS.capitalUsd)),
      { strategy: "hold 50/50", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) },
    ],
  };
  writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.table(result.table);
  console.log(JSON.stringify({ ...result, table: undefined }, null, 1));
}

const a = process.argv;
if (import.meta.url !== `file://${process.argv[1]}`) {
  // imported by test4.ts: no command line
} else if (a.includes("--tune")) await tune();
else if (a.includes("--register")) register(Number(a[a.indexOf("--register") + 1]), Number(a[a.indexOf("--register") + 2]), Number(a[a.indexOf("--register") + 3]));
else if (a.includes("--test")) await test();
else console.log("usage: --tune | --register N M P | --test [--offline]");
