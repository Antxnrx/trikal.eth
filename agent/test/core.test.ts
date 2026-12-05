import { test } from "node:test";
import assert from "node:assert/strict";
import { MAINNET_USDC_HBAR as S, priceToTick, tickToPrice, rangeAround, liquidityFor, valueUsd, amounts } from "../src/lp.js";
import { ruleDecide, DEFAULT_RULE } from "../src/rule.js";
import { parseAnswer, toRange } from "../src/brain.js";

const LIM = { minHalfPct: 0.005, maxHalfPct: 0.1 };

test("price <-> tick round trip matches the live pool (tick 77379 ~ 22.9 HBAR per USDC)", () => {
  const p = tickToPrice(77379, S);
  assert.ok(Math.abs(p - 22.9) < 0.2, `got ${p}`);
  assert.ok(Math.abs(priceToTick(p, S) - 77379) < 1e-6);
});

test("a range around the price contains it and sits on tick spacing", () => {
  const r = rangeAround(23.5, 0.03, S);
  const t = priceToTick(23.5, S);
  assert.ok(r.lower < t && t < r.upper);
  assert.equal(r.lower % 30, 0);
  assert.equal(r.upper % 30, 0);
});

test("a new position is worth the capital it was opened with", () => {
  const r = rangeAround(23.5, 0.03, S);
  const L = liquidityFor(50, 23.5, r.lower, r.upper, S);
  assert.ok(Math.abs(valueUsd({ ...r, L }, 23.5, S) - 50) < 1e-9);
});

test("below the range the position is all USDC, above it all HBAR", () => {
  const r = rangeAround(23.5, 0.03, S);
  const L = liquidityFor(50, 23.5, r.lower, r.upper, S);
  const low = amounts({ ...r, L }, 20, S);
  const high = amounts({ ...r, L }, 30, S);
  assert.equal(low.hbar, 0);
  assert.equal(high.usdc, 0);
});

test("the rule keeps a range while the price stays inside, and moves when it leaves", () => {
  const flat = Array.from({ length: 25 }, (_, i) => 23.5 * (1 + 0.001 * Math.sin(i)));
  const first = ruleDecide(flat, null, S, { ...DEFAULT_RULE, trigger: "out-of-range" });
  assert.equal(first.action, "move");
  const again = ruleDecide(flat, first, S, { ...DEFAULT_RULE, trigger: "out-of-range" });
  assert.equal(again.action, "keep");
  const jumped = [...flat.slice(1), 26];
  assert.equal(ruleDecide(jumped, first, S, { ...DEFAULT_RULE, trigger: "out-of-range" }).action, "move");
});

test("model answers: garbage, bad action and empty reason are refused", () => {
  assert.equal(parseAnswer("I think we should hold").ok, false);
  assert.equal(parseAnswer('{"action":"buy","why":"x"}').ok, false);
  assert.equal(parseAnswer('{"action":"keep","why":""}').ok, false);
  assert.equal(parseAnswer('noise {"action":"keep","halfWidthPct":0,"skewPct":0,"sameAsRule":true,"why":"calm"} noise').ok, true);
});

test("ranges outside the limits are refused, not clipped", () => {
  const a = { action: "move" as const, halfWidthPct: 25, skewPct: 0, sameAsRule: false, why: "w" };
  assert.ok("problem" in toRange(a, 23.5, S, LIM));
  assert.ok("problem" in toRange({ ...a, halfWidthPct: 0.1 }, 23.5, S, LIM));
  assert.ok("problem" in toRange({ ...a, halfWidthPct: 3, skewPct: 80 }, 23.5, S, LIM));
});

test("positive skew (expect HBAR up) moves the range to lower pool prices", () => {
  const base = { action: "move" as const, halfWidthPct: 3, sameAsRule: false, why: "w" };
  const c = toRange({ ...base, skewPct: 0 }, 23.5, S, LIM) as { lower: number; upper: number };
  const up = toRange({ ...base, skewPct: 40 }, 23.5, S, LIM) as { lower: number; upper: number };
  assert.ok(up.lower < c.lower && up.upper < c.upper);
});
