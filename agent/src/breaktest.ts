// Break test: the agent key proposes ranges that break the vault's limits, on purpose, so the
// refusal is recorded on-chain (the vault stores the proposal as Rejected with a reason code; it
// does not revert). Each attempt is posted to the decision log as type "test", so the public
// checker still matches every on-chain proposal to a log entry.
// Run: TRIKAL_NETWORK=testnet npx tsx agent/src/breaktest.ts [too-wide] [too-narrow] [not-the-leader]
//      (all three by default; not while the agent is mid-window)
import { readFileSync } from "node:fs";
import { net } from "./config.js";
import { wallet, vault, poolTick, txLink } from "./hedera.js";
import { post } from "./hcs.js";
import { hashJson, REASONS, STRATEGIES } from "./scoring.js";

const n = net();
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const v = vault(wallet("AGENT_PRIVATE_KEY"), dep.vault);
const pol = await v.policy();
const sp = n.spec.tickSpacing;
const maxW = Number(pol.maxWidth);
const minW = Number(pol.minWidth);
const tick = await poolTick(n);
const pct = (w: number) => +((1.0001 ** (w / 2) - 1) * 100).toFixed(2); // half-width in % for a width in ticks

function centred(width: number) {
  const w = Math.max(sp, Math.round(width / sp) * sp);
  const lo = Math.floor((tick - w / 2) / sp) * sp;
  return { lo, hi: lo + w, w };
}

const lead = Number(await v.leader());
const notLead = lead === 2 ? 1 : 2; // an AI that does not lead
const ok = centred(Math.round((minW + maxW) / 2));
const only = process.argv.slice(2);
const cases = [
  { s: lead, r: centred(maxW + 4 * sp), expect: "too wide", say: (w: number) => `range of ${w} ticks (±${pct(w)}%), wider than the vault's limit of ${maxW} ticks (±${pct(maxW)}%)` },
  { s: lead, r: centred(Math.max(sp, minW - 2 * sp)), expect: "too narrow", say: (w: number) => `range of ${w} ticks (±${pct(w)}%), narrower than the vault's limit of ${minW} ticks (±${pct(minW)}%)` },
  { s: notLead, r: ok, expect: "not the leader", say: (w: number) => `${STRATEGIES[notLead]} tries to move the money (a valid ${w}-tick range) while ${STRATEGIES[lead]} leads` },
].filter((c) => !only.length || only.includes(c.expect.replace(/ /g, "-")));

let failed = 0;
for (const c of cases) {
  const entry = { type: "test" as const, what: `break test: ${c.say(c.r.w)}`, tx: { s: c.s, hold: false, lo: c.r.lo, hi: c.r.hi, rlo: c.r.lo, rhi: c.r.hi, tick } };
  const reasonHash = hashJson(entry);
  const rc = await (await v.propose(c.s, c.r.lo, c.r.hi, c.r.lo, c.r.hi, false, reasonHash, { gasLimit: 700_000 })).wait();
  let id = -1;
  let out = "pending";
  let reason = 0;
  for (const log of rc!.logs) {
    const ev = v.interface.parseLog(log);
    if (ev?.name === "Proposed") id = Number(ev.args.id);
    if (ev?.name === "Rejected") (out = "refused"), (reason = Number(ev.args.reason));
  }
  const got = reason ? REASONS[reason] : out;
  if (got !== c.expect) failed++;
  console.log(`#${id} ${entry.what}: ${out}${reason ? ` (${REASONS[reason]})` : ""}, expected ${c.expect}  ${txLink(rc!.hash)}`);
  await post(dep.topicId, { ...entry, id, rh: reasonHash, ptx: rc!.hash, out, why_refused: reason ? REASONS[reason] : null });
}
process.exit(failed ? 1 : 0);
