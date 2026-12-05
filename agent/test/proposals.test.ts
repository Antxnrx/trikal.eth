import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { checkProposals, committedHash, proposalsFrom } from "../src/scoring.js";

// The agent hashes with node:crypto (loop.ts); the checker and the page with ethers. They must agree.
const nodeHash = (x: unknown) => "0x" + createHash("sha256").update(JSON.stringify(x)).digest("hex");

const decision = {
  type: "decision", w: 1796479200, mode: "ai", mkt: -77000,
  ai: { act: "move", lo: 76290, hi: 78240, why: "x" }, rule: { act: "move", lo: 76290, hi: 78240, hw: 6 },
  tx: { hold: false, lo: 76290, hi: 78240, rlo: 76290, rhi: 78240, tick: 77250 }, model: "m", prompt: "p", mand: "abc",
};
const test1 = { type: "test", what: "break test: too wide", tx: { hold: false, lo: 0, hi: 2400, rlo: 0, rhi: 2400, tick: 1200 } };
const onchainOf = (e: any, extra = {}) => ({ reasonHash: nodeHash(e), lower: e.tx.lo, upper: e.tx.hi, ruleLower: e.tx.rlo, ruleUpper: e.tx.rhi, hold: e.tx.hold, ...extra });
// what the agent posts: the hashed entry plus id, tx and outcome
const posted = (e: any, id: number) => ({ seq: id + 2, json: { v: 1, prev: "h", at: "t", ...e, id, rh: nodeHash(e), ptx: "0x", out: "pending" } });

test("node:crypto and ethers hash the same entry identically", () => {
  assert.equal(committedHash({ ...decision, id: 0, rh: "ignored", out: "x" }), nodeHash(decision));
  assert.equal(committedHash({ ...test1, id: 1 }), nodeHash(test1));
});

test("matching log and vault pass, including a labelled test", () => {
  const logged = proposalsFrom([posted(decision, 0), posted(test1, 1), { seq: 9, json: { type: "executed", id: 0 } }]);
  const r = checkProposals(logged, new Map([[0, onchainOf(decision)], [1, onchainOf(test1)]]));
  assert.deepEqual(r, { matched: 2, problems: [] });
});

test("an edited log entry is caught", () => {
  const edited = { ...decision, ai: { ...decision.ai, why: "something else" } };
  const r = checkProposals(proposalsFrom([posted(edited, 0)]), new Map([[0, onchainOf(decision)]]));
  assert.equal(r.matched, 0);
  assert.match(r.problems[0], /does not hash/);
});

test("a proposal missing from the log is caught", () => {
  const r = checkProposals(proposalsFrom([posted(decision, 0)]), new Map([[0, onchainOf(decision)], [1, onchainOf(test1)]]));
  assert.ok(r.problems.some((p) => /#1 is on-chain but missing from the log/.test(p)));
});

test("different on-chain ranges are caught", () => {
  const r = checkProposals(proposalsFrom([posted(decision, 0)]), new Map([[0, onchainOf(decision, { upper: 78300 })]]));
  assert.ok(r.problems.some((p) => /ranges differ/.test(p)));
});
