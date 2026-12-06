// The model proposes; code decides. The model returns a small JSON object. Code checks every
// field, turns it into ticks, and falls back to "keep" (with the reason recorded) when the
// answer is malformed or outside the limits. The vault then checks the limits again on-chain.

import { createHash } from "node:crypto";
import { priceToTick, snap, TICK_BASE, type PoolSpec } from "./lp.js";
import type { Features } from "./features.js";

export const SYSTEM_PROMPT = `You manage one concentrated liquidity position in a HBAR/USDC pool (0.15% fee).
Every 4 hours you choose: keep the current range, or move to a new range around the current price.
Your result is compared with a simple rule bot that sets the range width from recent volatility.
You win only by making choices the rule cannot: the rule ignores trend, volume, time of day, day of week and the cost of moving.

Facts you must weigh:
- Fees are earned only while the price is inside the range. Narrower ranges earn more per hour in range but fall out of range sooner.
- When the price trends, a concentrated position ends up holding more of the falling asset. Re-centring after a trend locks that loss in. Wider ranges lose less in trends.
- Every move costs moveCostBps of capital. Do not move unless the expected gain over the next windows clearly exceeds that cost.
- A skew shifts the range towards where you expect the price to go. Positive skewPct = you expect HBAR to rise.

Inputs are indexed prices (now = 100) and relative times only.
Answer with one JSON object and nothing else:
{"action":"keep"|"move","halfWidthPct":number,"skewPct":number,"sameAsRule":boolean,"why":string}
- halfWidthPct: half the range width in percent of price, between 0.5 and 10. Ignored for "keep".
- skewPct: between -50 and 50, percent of the half-width to shift the centre. Ignored for "keep".
- sameAsRule: true if your choice matches the rule's.
- why: one or two plain sentences, under 240 characters, naming the input that drove the choice.`;

export const PROMPT_HASH = createHash("sha256").update(SYSTEM_PROMPT).digest("hex");

export interface ModelAnswer {
  action: "keep" | "move";
  halfWidthPct: number;
  skewPct: number;
  sameAsRule: boolean;
  why: string;
}

export interface BrainDecision {
  action: "keep" | "move";
  lower?: number;
  upper?: number;
  answer: ModelAnswer | null;
  raw: string;
  valid: boolean;
  problem?: string;
  model: string;
}

export interface Limits {
  minHalfPct: number;
  maxHalfPct: number;
}

export function parseAnswer(raw: string): { ok: true; a: ModelAnswer } | { ok: false; problem: string } {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, problem: "no JSON object in the answer" };
  let j: any;
  try {
    j = JSON.parse(m[0]);
  } catch {
    return { ok: false, problem: "answer is not valid JSON" };
  }
  if (j.action !== "keep" && j.action !== "move") return { ok: false, problem: `action must be keep or move, got ${String(j.action)}` };
  const hw = Number(j.halfWidthPct);
  const sk = Number(j.skewPct ?? 0);
  if (j.action === "move" && !Number.isFinite(hw)) return { ok: false, problem: "halfWidthPct is not a number" };
  if (!Number.isFinite(sk)) return { ok: false, problem: "skewPct is not a number" };
  const why = String(j.why ?? "").slice(0, 280);
  if (!why) return { ok: false, problem: "why is empty" };
  return { ok: true, a: { action: j.action, halfWidthPct: hw, skewPct: sk, sameAsRule: Boolean(j.sameAsRule), why } };
}

/** Turn a valid answer into ticks. Positive skew (HBAR up) moves the range to lower pool prices. */
export function toRange(a: ModelAnswer, p: number, s: PoolSpec, lim: Limits): { lower: number; upper: number } | { problem: string } {
  const half = a.halfWidthPct / 100;
  if (half < lim.minHalfPct || half > lim.maxHalfPct)
    return { problem: `halfWidthPct ${a.halfWidthPct} is outside ${lim.minHalfPct * 100}..${lim.maxHalfPct * 100}` };
  if (Math.abs(a.skewPct) > 50) return { problem: `skewPct ${a.skewPct} is outside -50..50` };
  const t = priceToTick(p, s);
  const halfTicks = Math.log(1 + half) / Math.log(TICK_BASE);
  const centre = t - (a.skewPct / 100) * halfTicks;
  let lower = snap(centre - halfTicks, s.tickSpacing, "floor");
  let upper = snap(centre + halfTicks, s.tickSpacing, "ceil");
  if (upper - lower < 2 * s.tickSpacing) upper = lower + 2 * s.tickSpacing;
  // the current price must sit inside with at least one tick spacing of margin
  if (t < lower + s.tickSpacing || t >= upper - s.tickSpacing) return { problem: "skew puts the current price at the edge of the range" };
  return { lower, upper };
}

// ------------------------------------------------------------------ model call

export interface ModelClient {
  name: string;
  host?: string; // which provider served the answers
  complete(system: string, user: string): Promise<string>;
}

export function modelFromEnv(env = process.env): ModelClient | null {
  if (env.ANTHROPIC_API_KEY) {
    const model = env.TRIKAL_MODEL ?? "claude-haiku-5-5";
    return {
      name: model,
      async complete(system, user) {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model, max_tokens: 400, temperature: 0, system, messages: [{ role: "user", content: user }] }),
        });
        if (!r.ok) throw new Error(`anthropic ${r.status}: ${(await r.text()).slice(0, 200)}`);
        const j: any = await r.json();
        return j.content?.map((c: any) => c.text ?? "").join("") ?? "";
      },
    };
  }
  // Every provider below serves the same open-weights model, gpt-oss-120b. The first one with a key is
  // used. `name` stays the registered model name, so saved answers and registrations line up; the
  // host that served each answer is recorded in the replay's result file.
  const model = env.TRIKAL_MODEL ?? "openai/gpt-oss-120b";
  const groqKeys = [...new Set([env.GROQ_API_KEY, env.GROQ_API_KEY_2, ...(env.GROQ_API_KEYS ?? "").split(",")].map((k) => k?.trim()).filter(Boolean) as string[])];
  const providers = [
    { key: env.CEREBRAS_API_KEY, host: "cerebras", url: "https://api.cerebras.ai/v1/chat/completions", apiModel: model.replace(/^openai\//, "") },
    { key: env.OPENROUTER_API_KEY, host: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions", apiModel: model },
  ];
  const first = providers.find((p) => p.key && env.TRIKAL_PROVIDER !== "groq");
  const oa = first
    ? { keys: [first.key!], url: first.url, model: first.apiModel, host: first.host }
    : groqKeys.length
      ? { keys: groqKeys, url: "https://api.groq.com/openai/v1/chat/completions", model, host: "groq" }
      : null;
  if (!oa) return null;
  let k = 0;
  const spent = new Set<number>(); // keys that hit their daily token cap: skipped for the rest of this run
  return {
    name: model,
    host: oa.host,
    async complete(system, user) {
      let last = "";
      // rotate keys on every call; set aside a key at its daily cap; wait and retry on transient errors
      for (let attempt = 0; attempt < 3 * oa.keys.length + 3; attempt++) {
        if (spent.size >= oa.keys.length) throw new Error(`${oa.url} every key is at its daily token cap (${last})`);
        while (spent.has(k % oa.keys.length)) k++;
        const ki = k % oa.keys.length;
        k++;
        const r = await fetch(oa.url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${oa.keys[ki]}` },
          body: JSON.stringify({
            model: oa.model,
            temperature: 0,
            max_tokens: 1500,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
          }),
        });
        if (r.ok) {
          const j: any = await r.json();
          return j.choices?.[0]?.message?.content ?? "";
        }
        const body = (await r.text()).slice(0, 300);
        last = `${r.status}: ${body.replace(/gsk_[A-Za-z0-9]+/g, "gsk_***").slice(0, 160)}`;
        if (r.status === 429 && /per day|TPD|RPD/i.test(body)) {
          spent.add(ki);
          continue;
        }
        if (r.status !== 429 && r.status < 500) break;
        await new Promise((res) => setTimeout(res, 1500 * Math.min(attempt + 1, 6)));
      }
      throw new Error(`${oa.url} ${last}`);
    },
  };
}

export async function decide(
  model: ModelClient,
  f: Features,
  p: number,
  s: PoolSpec,
  lim: Limits,
  hasPosition: boolean,
  note?: string, // optional extra line before the inputs (the v1 sleeve uses it to open its first position); the arena never passes one
): Promise<BrainDecision> {
  const user = `${note ? note + "\n\n" : ""}Inputs:\n${JSON.stringify(f)}\n\nYour JSON answer:`;
  let raw = "";
  try {
    raw = await model.complete(SYSTEM_PROMPT, user);
  } catch (e: any) {
    return { action: "keep", answer: null, raw: "", valid: false, problem: `model call failed: ${e.message}`, model: model.name };
  }
  const parsed = parseAnswer(raw);
  if (!parsed.ok) return { action: "keep", answer: null, raw, valid: false, problem: parsed.problem, model: model.name };
  const a = parsed.a;
  if (a.action === "keep") {
    if (!hasPosition) return { action: "keep", answer: a, raw, valid: false, problem: "keep with no position open", model: model.name };
    return { action: "keep", answer: a, raw, valid: true, model: model.name };
  }
  const r = toRange(a, p, s, lim);
  if ("problem" in r) return { action: "keep", answer: a, raw, valid: false, problem: r.problem, model: model.name };
  return { action: "move", lower: r.lower, upper: r.upper, answer: a, raw, valid: true, model: model.name };
}
