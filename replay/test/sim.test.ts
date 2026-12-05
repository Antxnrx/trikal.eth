import { test } from "node:test";
import assert from "node:assert/strict";
import { MAINNET_USDC_HBAR as S, rangeAround } from "../../agent/src/lp.js";
import { simulate, type Candle, type Strategy } from "../../agent/src/sim.js";

const flat: Candle[] = Array.from({ length: 49 }, (_, i) => ({ t: i * 3600, p: 23.5, volumeUsd: 100_000, tvlUsd: 3_000_000 }));
const opts = { s: S, costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: 5, capitalUsd: 50, windowHours: 4, startIndex: 0 };
const once = (half: number): Strategy => ({
  name: "once",
  decide: ({ i, candles, current }) => (current ? { action: "keep" } : { action: "move", ...rangeAround(candles[i].p, half, S) }),
});

test("on a flat price a position earns fees and pays exactly one move", async () => {
  const r = await simulate(once(0.03), flat, opts);
  assert.equal(r.moves, 1);
  assert.ok(r.totalFees > 0);
  assert.ok(r.totalCosts >= 0.15 && r.totalCosts < 0.25, `costs ${r.totalCosts}`);
  assert.equal(r.hoursInRange, r.hours);
});

test("a narrower range earns more on a flat price", async () => {
  const narrow = await simulate(once(0.01), flat, opts);
  const wide = await simulate(once(0.1), flat, opts);
  assert.ok(narrow.totalFees > wide.totalFees * 3);
});

test("no fees when the price is outside the range", async () => {
  const jump = flat.map((c, i) => (i > 0 ? { ...c, p: 30 } : c));
  const r = await simulate(once(0.03), jump, opts);
  assert.equal(r.totalFees, 0);
});
