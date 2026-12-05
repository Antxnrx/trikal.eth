import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { checkProposals, committedHash, proposalsFrom, reassemble } from "../src/scoring.js";

// The agent hashes with node:crypto (loop.ts); the checker and the page with ethers. They must agree.
const nodeHash = (x: unknown) => "0x" + createHash("sha256").update(JSON.stringify(x)).digest("hex");

const decision = {
  type: "decision", w: 1796479200, lead: 2, mkt: -77000, in: { c4: -1.2 },
  agents: [{ id: "rule", act: "move", lo: 76290, hi: 78240, why: "" }, { id: "v1", act: "keep", lo: null, hi: null, why: "x" }, { id: "v2", act: "move", lo: 76290, hi: 78240, why: "y" }],
  tx: { s: 2, hold: false, lo: 76290, hi: 78240, rlo: 76290, rhi: 78240, tick: 77250 }, model: "m", prompts: { v1: "p", v2: "q" }, mand: "abc",
};
const test1 = { type: "test", what: "break test: too wide", tx: { hold: false, lo: 0, hi: 2400, rlo: 0, rhi: 2400, tick: 1200 } };
const onchainOf = (e: any, extra = {}) => ({ reasonHash: nodeHash(e), strategy: e.tx.s ?? 0, lower: e.tx.lo, upper: e.tx.hi, ruleLower: e.tx.rlo, ruleUpper: e.tx.rhi, hold: e.tx.hold, ...extra });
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
  const edited = { ...decision, agents: [decision.agents[0], { ...decision.agents[1], why: "something else" }, decision.agents[2]] };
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

test("a proposal logged for one strategy but made for another is caught", () => {
  const r = checkProposals(proposalsFrom([posted(decision, 0)]), new Map([[0, onchainOf(decision, { strategy: 0 })]]));
  assert.ok(r.problems.some((p) => /strategy or ranges differ/.test(p)));
});

test("a message split into HCS chunks is put back together, even inside a multi-byte character", () => {
  const body = JSON.stringify({ type: "decision", why: "price −1.2% · re-centre" });
  const bytes = Buffer.from(body, "utf8");
  const cut = bytes.indexOf(Buffer.from("−")) + 1; // split the 3-byte minus sign
  const id = { account_id: "0.0.1", transaction_valid_start: "1.2" };
  const raw = [
    { sequence_number: 7, message: Buffer.from("{\"type\":\"genesis\"}").toString("base64") },
    { sequence_number: 8, message: bytes.subarray(0, cut).toString("base64"), chunk_info: { initial_transaction_id: id, number: 1, total: 2 } },
    { sequence_number: 9, message: bytes.subarray(cut).toString("base64"), chunk_info: { initial_transaction_id: id, number: 2, total: 2 } },
  ];
  const out = reassemble(raw);
  assert.equal(out.length, 2);
  assert.equal(out[1].body, body);
  assert.equal(out[1].seq, 9);
});
