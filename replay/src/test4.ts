// Fourth registered test: the arena with "hold" as a fourth competitor, and the sticky handover.
//
// Every liquidity strategy lost to simply holding in tests 1 and 2. Research on concentrated
// liquidity says the same: a position pays only while its fees beat the loss that price moves cause.
// So "hold" competes too: its record is what holding the tokens made in each window (the scorer's
// holdBps). When hold has the best record, by the sticky rule, the vault exits its position and sits
// in the tokens; when a liquidity strategy leads again, it re-enters.
//
//   tsx replay/src/test4.ts --tune                 pick N, M, P on test 2's span (saved answers, no calls)
//   tsx replay/src/test4.ts --register N M P       write replay/data/preregistration-v4.json (once)
//   tsx replay/src/test4.ts --test [--offline]     run on the new span, write replay/data/result-v4.json
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { simulate, holdValue, type Candle, type SimResult, type Strategy } from "../../agent/src/sim.js";
import { PROMPT_HASH, modelFromEnv } from "../../agent/src/brain.js";
import { TIMING_PROMPT_HASH } from "../../agent/src/timing.js";
import { summarise } from "./run.js";
import { leaders, shadows, cmp, bps, offlineModel, OPTS, START, SPAN, PRE1, type Handover } from "./test3.js";
import "dotenv/config";

const MODEL = process.env.TRIKAL_MODEL ?? "openai/gpt-oss-120b";
const m8 = MODEL.replace(/[^a-z0-9.-]/gi, "_");
const PRE = "replay/data/preregistration-v4.json";
const OUT = "replay/data/result-v4.json";
const TEST = { data: "replay/data/pool9-hourly-earliest.json", v1: `replay/data/ai-${m8}-${PROMPT_HASH.slice(0, 8)}-earliest.jsonl`, v2: `replay/data/v2-${m8}-${TIMING_PROMPT_HASH.slice(0, 8)}-earliest.jsonl` };
const HOLD = 3;

/** Hold's record: per window, holding a 50/50 mix bought at the window's start (the scorer's holdBps). */
function holdRecord(candles: Candle[], windows: { i0: number; i1: number }[]): number[] {
  return windows.map((w) => (holdValue(candles, w.i0, w.i1, OPTS.capitalUsd) / OPTS.capitalUsd - 1) * 1e4);
}

/** The vault holds the leader's range, or sits out in the tokens while hold leads. */
async function arena(candles: Candle[], agents: { range: Map<number, { lower: number; upper: number }> }[], lead: number[]): Promise<SimResult> {
  let held: { lower: number; upper: number } | "out" | null = null;
  const vault: Strategy = {
    name: "arena",
    async decide({ i }) {
      const k = (i - START) / OPTS.windowHours;
      if (lead[k] === HOLD) {
        if (held && held !== "out") {
          held = "out";
          return { action: "exit" };
        }
        if (!held) held = "out"; // never entered: the capital simply stays idle (as USDC in the simulator)
        return { action: "keep" };
      }
      const want = agents[lead[k]].range.get(i)!;
      if (!held || held === "out" || held.lower !== want.lower || held.upper !== want.upper) {
        held = want;
        return { action: "move", lower: want.lower, upper: want.upper };
      }
      return { action: "keep" };
    },
  };
  return simulate(vault, candles, OPTS);
}

async function run(data: string, files: { v1: string; v2: string }, model: any) {
  const { candles, agents } = await shadows(data, files, model);
  const recs = agents.map((a) => a.r.windows.map(bps));
  recs.push(holdRecord(candles, agents[0].r.windows));
  return { candles, agents, recs };
}

async function tune() {
  const { candles, agents, recs } = await run(SPAN.tune.data, SPAN.tune, offlineModel());
  const rows = [];
  for (const N of [6, 12, 18])
    for (const M of [0, 30, 60, 100])
      for (const P of [1, 2, 3]) {
        const lead = leaders(recs, { N, M, P });
        const r = await arena(candles, agents, lead);
        const vsRule = cmp(r.windows.map(bps), recs[0]);
        const vsHold = cmp(r.windows.map(bps), recs[HOLD]);
        rows.push({ N, M, P, "vs rule": vsRule.meanBpsPerWindow, "vs hold": vsHold.meanBpsPerWindow, changes: lead.filter((x, j) => j && x !== lead[j - 1]).length, "windows out": lead.filter((x) => x === HOLD).length, "return bps": ((r.finalValue / OPTS.capitalUsd - 1) * 1e4).toFixed(0) });
      }
  rows.sort((a, b) => b["vs rule"] - a["vs rule"]);
  console.table(rows.slice(0, 14));
}

function register(N: number, M: number, P: number) {
  if (existsSync(PRE)) throw new Error(`${PRE} exists; a registration is written once`);
  const raw = readFileSync(TEST.data, "utf8");
  const candles: Candle[] = JSON.parse(raw).candles;
  const pre = {
    registeredAt: new Date().toISOString(),
    purpose: "Fourth registered test: the arena with hold as a fourth competitor and the sticky handover, chosen on test 2's span, tested on 90 days before test 3's data.",
    dataFile: TEST.data,
    dataSha256: createHash("sha256").update(raw).digest("hex"),
    testSpan: [new Date(candles[START].t * 1000).toISOString(), new Date(candles.at(-1)!.t * 1000).toISOString()],
    rule: PRE1.rule,
    model: MODEL,
    prompts: { v1Sha256: PROMPT_HASH, v2Sha256: TIMING_PROMPT_HASH },
    competitors: ["rule", "v1", "v2", "hold (record: a 50/50 mix bought at each window's start)"],
    handover: { N, M, P, description: `a challenger takes the money only when its sum over the last ${N} windows beats the leader's by more than ${M} bps, for ${P} scored windows in a row; the rule leads first; while hold leads, the vault exits and sits in the tokens it gets back` },
    tunedOn: "test 2's span (2026-06-08..2026-09-06) with its saved answers; this span was not used",
    primary: {
      metric: "mean per-window return difference (arena - rule), bps, bootstrap 95% CI over windows (2000 resamples, seed 7)",
      deploy: "the arena with hold goes live unless the whole 95% interval against the rule is below zero",
    },
    secondary: ["arena - hold", "v2 - rule (fourth look)", "v1 - rule"],
  };
  writeFileSync(PRE, JSON.stringify(pre, null, 1));
  console.log(`registered ${PRE}: N=${N} M=${M} P=${P}, data ${pre.dataSha256.slice(0, 12)}, test ${pre.testSpan.join(" .. ")}`);
}

async function test() {
  const pre = JSON.parse(readFileSync(PRE, "utf8"));
  const raw = readFileSync(TEST.data, "utf8");
  if (createHash("sha256").update(raw).digest("hex") !== pre.dataSha256) throw new Error("data changed since registration");
  if (pre.prompts.v1Sha256 !== PROMPT_HASH || pre.prompts.v2Sha256 !== TIMING_PROMPT_HASH) throw new Error("a prompt changed since registration");
  const model = process.argv.includes("--offline") ? offlineModel() : modelFromEnv();
  if (!model) throw new Error("set GROQ_API_KEY(S), or pass --offline");
  const { candles, agents, recs } = await run(TEST.data, TEST, model);
  const h: Handover = pre.handover;
  const lead = leaders(recs, h);
  const r = await arena(candles, agents, lead);
  const b = r.windows.map(bps);
  const vsRule = cmp(b, recs[0]);
  const hold = holdValue(candles, START, agents[0].r.windows.at(-1)!.i1, OPTS.capitalUsd);
  const result = {
    registration: PRE,
    model: MODEL,
    testSpan: pre.testSpan,
    windows: b.length,
    handover: { N: h.N, M: h.M, P: h.P },
    arenaMinusRule: vsRule,
    arenaMinusHold: cmp(b, recs[HOLD]),
    deploy: vsRule.ci95[1] >= 0,
    arena: { leaderChanges: lead.filter((x, j) => j && x !== lead[j - 1]).length, windowsLedBy: Object.fromEntries(["rule", "v1", "v2", "hold"].map((n, j) => [n, lead.filter((x) => x === j).length])) },
    v2MinusRule: cmp(recs[2], recs[0]),
    v1MinusRule: cmp(recs[1], recs[0]),
    table: [
      ...[{ ...r, name: `arena with hold, sticky handover (N=${h.N}, M=${h.M}, P=${h.P})` }, ...agents.map((a) => ({ ...a.r, name: a.name }))].map((x) => summarise(x as SimResult, OPTS.capitalUsd)),
      { strategy: "hold 50/50 (whole span)", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) },
    ],
  };
  writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.table(result.table);
  console.log(JSON.stringify({ ...result, table: undefined }, null, 1));
}

const a = process.argv;
if (a.includes("--tune")) await tune();
else if (a.includes("--register")) register(Number(a[a.indexOf("--register") + 1]), Number(a[a.indexOf("--register") + 2]), Number(a[a.indexOf("--register") + 3]));
else if (a.includes("--test")) await test();
else console.log("usage: --tune | --register N M P | --test [--offline]");
