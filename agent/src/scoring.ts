// One scoring function, used by the scorer (which posts the result on-chain) and by verify.ts
// (which anyone can run to recompute it). Inputs are public: the HCS decision log and the
// SaucerSwap hourly candles of mainnet pool 9. The model's and the rule's logged choices are each
// replayed through the same simulator as the replay, over the same real hours.
import { sha256, toUtf8Bytes } from "ethers";
import { MAINNET_USDC_HBAR as M } from "./lp.js";
import { simulate, holdValue, type Candle, type Strategy } from "./sim.js";

/** Works in Node and in the browser (the web page runs this same file). */
export const hashJson = (x: unknown) => sha256(toUtf8Bytes(JSON.stringify(x)));
const b64utf8 = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));

export interface DecisionMsg {
  seq: number;
  type: "decision";
  w: number;
  id: number;
  mode: "ai" | "rule";
  ai: { act: "move" | "keep"; lo: number | null; hi: number | null; why: string };
  rule: { act: "move" | "keep"; lo: number; hi: number };
  [k: string]: any;
}

export interface WindowScore {
  id: number; // on-chain decision id for the window
  w: number; // window start (candle time, s)
  aiBps: number;
  ruleBps: number;
  holdBps: number;
  evidenceHash: string;
  evidence: unknown;
}

export async function topicMessages(n: { mirror: string }, topicId: string): Promise<{ seq: number; body: string; json: any }[]> {
  const out: { seq: number; body: string; json: any }[] = [];
  let url: string | null = `${n.mirror}/api/v1/topics/${topicId}/messages?order=asc&limit=100`;
  while (url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`mirror ${r.status} for ${url}`);
    const j: any = await r.json();
    for (const m of j.messages ?? []) {
      const body = b64utf8(m.message);
      let json: any = null;
      try {
        json = JSON.parse(body);
      } catch {}
      out.push({ seq: m.sequence_number, body, json });
    }
    url = j.links?.next ? `${n.mirror}${j.links.next}` : null;
  }
  return out;
}

export const SCORE_UNIT = 100; // on-chain scores are in hundredths of a basis point

export async function scoreWindows(
  decisions: DecisionMsg[],
  candles: Candle[],
  sim: { capitalUsd: number; costs: { mintFeeUsd: number; gasUsd: number }; rho: number; windowHours: number },
): Promise<WindowScore[]> {
  if (!decisions.length) return [];
  const byT = new Map(decisions.map((d) => [d.w, d]));
  const startIndex = candles.findIndex((c) => c.t === decisions[0].w);
  if (startIndex < 0) throw new Error("candles do not reach back to the first decision");
  const follow = (pick: (d: DecisionMsg) => { act: string; lo: number | null; hi: number | null }): Strategy => ({
    name: "logged",
    decide: ({ i, candles }) => {
      const d = byT.get(candles[i].t);
      if (!d) return { action: "keep" };
      const x = pick(d);
      return x.act === "move" && x.lo !== null && x.hi !== null ? { action: "move", lower: x.lo, upper: x.hi } : { action: "keep" };
    },
  });
  const opts = { s: M, ...sim, startIndex };
  const a = await simulate(follow((d) => d.ai), candles, opts);
  const r = await simulate(follow((d) => d.rule), candles, opts);
  const out: WindowScore[] = [];
  a.windows.forEach((wa, k) => {
    const wr = r.windows[k];
    const d = byT.get(candles[wa.i0].t);
    if (!d || d.id < 0) return; // no decision in this window (agent was down): not scored
    const bps = (x: { startValue: number; endValue: number }) => ((x.endValue - x.startValue) / x.startValue) * 1e4;
    const holdBps = (holdValue(candles, wa.i0, wa.i1, sim.capitalUsd) / sim.capitalUsd - 1) * 1e4;
    const evidence = {
      decisionId: d.id,
      hcsSeq: d.seq,
      window: [candles[wa.i0].t, candles[wa.i1].t],
      candles: candles.slice(wa.i0, wa.i1 + 1).map((c) => [c.t, c.p, c.volumeUsd, c.tvlUsd]),
      ai: { range: wa.range, moved: wa.moved, fees: wa.fees, costs: wa.costs, start: wa.startValue, end: wa.endValue },
      rule: { range: wr.range, moved: wr.moved, fees: wr.fees, costs: wr.costs, start: wr.startValue, end: wr.endValue },
      sim,
    };
    out.push({
      id: d.id,
      w: d.w,
      aiBps: Math.round(bps(wa) * SCORE_UNIT),
      ruleBps: Math.round(bps(wr) * SCORE_UNIT),
      holdBps: Math.round(holdBps * SCORE_UNIT),
      evidenceHash: hashJson(evidence),
      evidence,
    });
  });
  return out;
}

export function decisionsFrom(msgs: { seq: number; json: any }[]): DecisionMsg[] {
  return msgs.filter((m) => m.json?.type === "decision").map((m) => ({ ...m.json, seq: m.seq }));
}

// What the on-chain reasonHash commits to. The agent hashes exactly these fields, in this order,
// before it proposes; the posted log message adds the decision id, the proposal tx and the outcome.
export const DECISION_KEYS = ["type", "w", "mode", "mkt", "ai", "rule", "tx", "model", "prompt", "mand"] as const;
export const TEST_KEYS = ["type", "what", "tx"] as const;

/** Every log message that claims an on-chain proposal: real decisions and labelled break tests. */
export function proposalsFrom(msgs: { seq: number; json: any }[]): any[] {
  return msgs.filter((m) => (m.json?.type === "decision" || m.json?.type === "test") && Number.isInteger(m.json?.id) && m.json.id >= 0).map((m) => ({ ...m.json, seq: m.seq }));
}

/** The reasonHash a log message should match on-chain. */
export function committedHash(msg: Record<string, unknown>): string {
  const keys = msg.type === "test" ? TEST_KEYS : DECISION_KEYS;
  const entry: Record<string, unknown> = {};
  for (const k of keys) entry[k] = msg[k];
  return hashJson(entry);
}

/** Compare logged proposals with the vault's Proposed events (id -> {reasonHash, ranges}). */
export function checkProposals(
  logged: any[],
  onchain: Map<number, { reasonHash: string; lower: number; upper: number; ruleLower: number; ruleUpper: number; hold: boolean }>,
): { matched: number; problems: string[] } {
  const problems: string[] = [];
  const seen = new Set<number>();
  let matched = 0;
  for (const d of logged) {
    seen.add(d.id);
    const p = onchain.get(d.id);
    if (!p) {
      problems.push(`#${d.id} is logged but not on-chain`);
      continue;
    }
    const t = d.tx;
    const hashOk = p.reasonHash.toLowerCase() === committedHash(d).toLowerCase();
    const rangesOk = p.lower === t.lo && p.upper === t.hi && p.ruleLower === t.rlo && p.ruleUpper === t.rhi && p.hold === t.hold;
    if (!hashOk) problems.push(`#${d.id}: logged entry does not hash to the on-chain reasonHash`);
    if (!rangesOk) problems.push(`#${d.id}: logged ranges differ from on-chain`);
    if (hashOk && rangesOk) matched++;
  }
  for (const id of onchain.keys()) if (!seen.has(id)) problems.push(`#${id} is on-chain but missing from the log`);
  return { matched, problems };
}

/** The vault's refusal reason codes (TrikalVault.R_*), by number. */
export const REASONS = ["none", "paused", "bad range", "too narrow", "too wide", "price near edge", "cooldown", "daily cap", "rule mode", "expired"];
