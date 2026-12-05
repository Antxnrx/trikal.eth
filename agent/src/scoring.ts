// One scoring function, used by the scorer (which posts the result on-chain), by verify.ts and by
// the web page (which anyone can use to recompute it). Inputs are public: the HCS decision log and
// the SaucerSwap hourly candles of mainnet pool 9. Each strategy's logged choices (the rule, v1, v2)
// are replayed through the same simulator as the replay, over the same real hours.
import { sha256, toUtf8Bytes } from "ethers";
import { MAINNET_USDC_HBAR as M } from "./lp.js";
import { simulate, holdValue, type Candle, type Strategy } from "./sim.js";

/** Works in Node and in the browser (the web page runs this same file). */
export const hashJson = (x: unknown) => sha256(toUtf8Bytes(JSON.stringify(x)));
const b64bytes = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

/** The strategies in the arena, by index (index 0 is the rule, as in TrikalArena). */
export const STRATEGIES = ["rule", "v1", "v2"] as const;

export interface AgentChoice {
  id: string;
  act: "move" | "keep";
  lo: number | null;
  hi: number | null;
  why: string;
  [k: string]: unknown;
}

export interface DecisionMsg {
  seq: number;
  type: "decision";
  w: number; // window start (candle time, s)
  id: number; // on-chain decision id
  lead: number; // the strategy the vault followed
  agents: AgentChoice[]; // index = strategy
  [k: string]: any;
}

export interface WindowScore {
  id: number; // on-chain decision id for the window
  w: number;
  bps: number[]; // per strategy, in SCORE_UNIT (hundredths of a bp)
  holdBps: number;
  evidenceHash: string;
  evidence: unknown;
}

/**
 * Every message of a topic, oldest first. A message longer than one HCS chunk (1024 bytes) is sent
 * in chunks; they are put back together here, and the message takes the sequence number of its
 * last chunk.
 */
export async function topicMessages(n: { mirror: string }, topicId: string): Promise<{ seq: number; body: string; json: any }[]> {
  const raw: any[] = [];
  let url: string | null = `${n.mirror}/api/v1/topics/${topicId}/messages?order=asc&limit=100`;
  while (url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`mirror ${r.status} for ${url}`);
    const j: any = await r.json();
    raw.push(...(j.messages ?? []));
    url = j.links?.next ? `${n.mirror}${j.links.next}` : null;
  }
  return reassemble(raw);
}

/** Join chunked HCS messages (mirror-node format) into whole messages. */
export function reassemble(raw: any[]): { seq: number; body: string; json: any }[] {
  const out: { seq: number; body: string; json: any }[] = [];
  const open = new Map<string, { parts: Uint8Array[]; total: number }>();
  for (const m of raw) {
    const ci = m.chunk_info;
    let bytes: Uint8Array | null = b64bytes(m.message);
    if (ci && ci.total > 1) {
      const key = JSON.stringify(ci.initial_transaction_id);
      const g = open.get(key) ?? { parts: [], total: ci.total };
      g.parts[ci.number - 1] = bytes;
      open.set(key, g);
      if (g.parts.filter(Boolean).length < g.total) continue;
      open.delete(key);
      const len = g.parts.reduce((s, p) => s + p.length, 0);
      bytes = new Uint8Array(len);
      let o = 0;
      for (const p of g.parts) bytes.set(p, o), (o += p.length);
    }
    const body = new TextDecoder().decode(bytes);
    let json: any = null;
    try {
      json = JSON.parse(body);
    } catch {}
    out.push({ seq: Number(m.sequence_number), body, json });
  }
  return out;
}

export const SCORE_UNIT = 100; // on-chain scores are in hundredths of a basis point

/**
 * Score every logged decision whose window has closed. Each strategy's logged choices are replayed
 * hour by hour (it acts only at its own decision hours), so decisions need not sit on a fixed grid.
 * A decision's window runs from its data hour for `windowHours`, or until the next decision if that
 * comes sooner, so no hour is counted twice. With decisions exactly `windowHours` apart this gives the
 * same numbers as the 4-hour replay.
 */
export async function scoreWindows(
  decisions: DecisionMsg[],
  candles: Candle[],
  sim: { capitalUsd: number; costs: { mintFeeUsd: number; gasUsd: number }; rho: number; windowHours: number },
): Promise<WindowScore[]> {
  if (!decisions.length) return [];
  const idx = new Map(candles.map((c, i) => [c.t, i]));
  const ds = [...decisions].filter((d) => idx.has(d.w)).sort((a, b) => a.w - b.w);
  if (!ds.length) throw new Error("candles do not reach back to the first decision");
  const byT = new Map(ds.map((d) => [d.w, d]));
  const startIndex = idx.get(ds[0].w)!;
  const n = ds[0].agents.length;
  const follow = (j: number): Strategy => ({
    name: `strategy ${j}`,
    decide: ({ i, candles }) => {
      const x = byT.get(candles[i].t)?.agents[j];
      return x && x.act === "move" && x.lo !== null && x.hi !== null ? { action: "move", lower: x.lo, upper: x.hi } : { action: "keep" };
    },
  });
  const opts = { s: M, ...sim, windowHours: 1, startIndex };
  const runs: Awaited<ReturnType<typeof simulate>>[] = [];
  for (let j = 0; j < n; j++) runs.push(await simulate(follow(j), candles, opts));
  const hour = (r: (typeof runs)[number], i: number) => r.windows[i - startIndex]; // hourly window starting at candle i
  const out: WindowScore[] = [];
  ds.forEach((d, k) => {
    if (d.id < 0) return;
    const i0 = idx.get(d.w)!;
    const next = ds[k + 1] ? idx.get(ds[k + 1].w)! : Infinity;
    const i1 = Math.min(i0 + sim.windowHours, next);
    if (i1 <= i0 || i1 >= candles.length) return; // window not closed yet
    const per = runs.map((r) => {
      const ws = r.windows.slice(i0 - startIndex, i1 - startIndex);
      const first = ws[0];
      const last = ws[ws.length - 1];
      return {
        range: last.range,
        moved: ws.some((w) => w.moved),
        fees: ws.reduce((s, w) => s + w.fees, 0),
        costs: ws.reduce((s, w) => s + w.costs, 0),
        start: first.startValue,
        end: last.endValue,
      };
    });
    if (per.some((x) => !x || x.start === undefined) || !hour(runs[0], i1 - 1)) return;
    const holdBps = (holdValue(candles, i0, i1, sim.capitalUsd) / sim.capitalUsd - 1) * 1e4;
    const evidence = {
      decisionId: d.id,
      hcsSeq: d.seq,
      window: [candles[i0].t, candles[i1].t],
      candles: candles.slice(i0, i1 + 1).map((c) => [c.t, c.p, c.volumeUsd, c.tvlUsd]),
      strategies: per.map((x, j) => ({ id: STRATEGIES[j] ?? `s${j}`, ...x })),
      sim: { ...sim, stepHours: 1 },
    };
    out.push({
      id: d.id,
      w: d.w,
      bps: per.map((x) => Math.round(((x.end - x.start) / x.start) * 1e4 * SCORE_UNIT)),
      holdBps: Math.round(holdBps * SCORE_UNIT),
      evidenceHash: hashJson(evidence),
      evidence,
    });
  });
  return out;
}

export function decisionsFrom(msgs: { seq: number; json: any }[]): DecisionMsg[] {
  return msgs.filter((m) => m.json?.type === "decision" && Array.isArray(m.json.agents)).map((m) => ({ ...m.json, seq: m.seq }));
}

// What the on-chain reasonHash commits to. The agent hashes exactly these fields, in this order,
// before it proposes; the posted log message adds the decision id, the proposal tx and the outcome.
export const DECISION_KEYS = ["type", "w", "lead", "mkt", "in", "agents", "tx", "model", "prompts", "mand"] as const;
export const TEST_KEYS = ["type", "what", "tx"] as const;

/** Every log message that claims an on-chain proposal: real decisions and labelled break tests. */
export function proposalsFrom(msgs: { seq: number; json: any }[]): any[] {
  return msgs.filter((m) => (m.json?.type === "decision" || m.json?.type === "test") && Number.isInteger(m.json?.id) && m.json.id >= 0).map((m) => ({ ...m.json, seq: m.seq }));
}

/** The entry the agent hashed (the fields the on-chain reasonHash commits to). */
export function committedEntry(msg: Record<string, unknown>): Record<string, unknown> {
  const keys = msg.type === "test" ? TEST_KEYS : DECISION_KEYS;
  const entry: Record<string, unknown> = {};
  for (const k of keys) entry[k] = msg[k];
  return entry;
}

/** The reasonHash a log message should match on-chain. */
export const committedHash = (msg: Record<string, unknown>) => hashJson(committedEntry(msg));

export interface OnchainProposal {
  reasonHash: string;
  strategy: number;
  lower: number;
  upper: number;
  ruleLower: number;
  ruleUpper: number;
  hold: boolean;
}

/** Compare logged proposals with the vault's Proposed events (id -> proposal), both directions. */
export function checkProposals(logged: any[], onchain: Map<number, OnchainProposal>): { matched: number; problems: string[] } {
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
    const rangesOk = p.lower === t.lo && p.upper === t.hi && p.ruleLower === t.rlo && p.ruleUpper === t.rhi && p.hold === t.hold && p.strategy === (t.s ?? 0);
    if (!hashOk) problems.push(`#${d.id}: logged entry does not hash to the on-chain reasonHash`);
    if (!rangesOk) problems.push(`#${d.id}: logged strategy or ranges differ from on-chain`);
    if (hashOk && rangesOk) matched++;
  }
  for (const id of onchain.keys()) if (!seen.has(id)) problems.push(`#${id} is on-chain but missing from the log`);
  return { matched, problems };
}

/** The vault's refusal reason codes (TrikalArena.R_*), by number. */
export const REASONS = ["none", "paused", "bad range", "too narrow", "too wide", "price near edge", "cooldown", "daily cap", "rule mode", "expired", "not the leader"];
