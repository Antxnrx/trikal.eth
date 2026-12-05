import { test } from "node:test";
import assert from "node:assert/strict";
import { MAINNET_USDC_HBAR as S, rangeAround } from "../src/lp.js";
import { scoreWindows, type DecisionMsg } from "../src/scoring.js";
import type { Candle } from "../src/sim.js";

const SIM = { capitalUsd: 50, costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: 5, windowHours: 4 };
const t0 = 1_764_900_000 - (1_764_900_000 % 3600);
// a price that drifts up 0.4% per hour (HBAR falling), so ranges matter
const candles: Candle[] = Array.from({ length: 30 }, (_, k) => ({ t: t0 + k * 3600, p: 23.5 * 1.004 ** k, volumeUsd: 80_000, tvlUsd: 3_800_000 }));
const narrow = rangeAround(23.5, 0.01, S);
const wide = rangeAround(23.5, 0.08, S);
// strategy 0 is the rule, strategy 1 an AI
const dec = (k: number, id: number, ai: any, rule: any): DecisionMsg => ({ seq: id + 2, type: "decision", w: candles[k].t, id, lead: 0, agents: [{ id: "rule", why: "", ...rule }, { id: "v1", ...ai }] });

test("identical choices score identically", async () => {
  const same = { act: "move", lo: wide.lower, hi: wide.upper, why: "x" };
  const s = await scoreWindows([dec(0, 0, same, same)], candles, SIM);
  assert.ok(s.length >= 1);
  assert.equal(s[0].bps[1], s[0].bps[0]);
});

test("a range the price leaves scores worse than one it stays in, and evidence hashes differ", async () => {
  const s = await scoreWindows(
    [dec(0, 0, { act: "move", lo: wide.lower, hi: wide.upper, why: "wide" }, { act: "move", lo: narrow.lower, hi: narrow.upper }), dec(4, 1, { act: "keep", lo: null, hi: null, why: "k" }, { act: "keep", lo: narrow.lower, hi: narrow.upper })],
    candles,
    SIM,
  );
  assert.equal(s.length, 2);
  assert.ok(s[1].bps[1] !== s[1].bps[0]);
  assert.notEqual(s[0].evidenceHash, s[1].evidenceHash);
});

test("windows without a logged decision are not scored", async () => {
  const s = await scoreWindows([dec(0, 0, { act: "move", lo: wide.lower, hi: wide.upper, why: "x" }, { act: "move", lo: wide.lower, hi: wide.upper })], candles, SIM);
  assert.deepEqual(s.map((x) => x.id), [0]);
});

test("decisions off the 4-hour grid are still scored, and a window ends at the next decision", async () => {
  const mv = (r: { lower: number; upper: number }) => ({ act: "move", lo: r.lower, hi: r.upper, why: "x" });
  const keep = { act: "keep", lo: null, hi: null, why: "k" };
  const s = await scoreWindows([dec(0, 0, mv(wide), mv(narrow)), dec(1, 1, keep, keep), dec(5, 2, keep, keep)], candles, SIM);
  assert.deepEqual(s.map((x) => x.id), [0, 1, 2]);
  assert.deepEqual((s[0].evidence as any).window, [candles[0].t, candles[1].t]); // cut short by decision #1
  assert.deepEqual((s[1].evidence as any).window, [candles[1].t, candles[5].t]);
  assert.deepEqual((s[2].evidence as any).window, [candles[5].t, candles[9].t]);
});

test("with decisions exactly 4 hours apart, hourly scoring equals the 4-hour replay", async () => {
  const { simulate } = await import("../src/sim.js");
  const mv = (r: { lower: number; upper: number }) => ({ act: "move", lo: r.lower, hi: r.upper, why: "x" });
  const keep = { act: "keep", lo: null, hi: null, why: "k" };
  const ds = [dec(0, 0, mv(narrow), mv(wide)), dec(4, 1, keep, keep), dec(8, 2, mv(wide), keep)];
  const s = await scoreWindows(ds, candles, SIM);
  const byT = new Map(ds.map((d) => [d.w, d]));
  const r = await simulate(
    { name: "ai", decide: ({ i }) => { const a: any = byT.get(candles[i].t)?.agents[1]; return a?.act === "move" ? { action: "move", lower: a.lo, upper: a.hi } : { action: "keep" }; } },
    candles,
    { s: S, ...SIM, startIndex: 0 },
  );
  for (const [k, w] of r.windows.slice(0, 3).entries()) assert.equal(s[k].bps[1], Math.round(((w.endValue - w.startValue) / w.startValue) * 1e4 * 100));
});
