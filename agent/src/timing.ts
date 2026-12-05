// v2: the timing agent. The rule decides the range (its width and where it sits); the model decides
// only WHEN to re-centre: move now, or wait. Built after v1 lost its pre-registered test: v1 chose
// its own width and tilt, lost in 42 of the 44 windows where it did, and paid for 45 moves against
// the rule's 16. v2 keeps the part of v1 that held up (waiting when the rule wanted to move) and
// drops the part that did not. It is tested only on data neither version has seen
// (replay/src/older.ts), with its prompt hash committed first.
//
// The model must say, in numbers, what it weighed. Code checks the answer; anything malformed
// falls back to doing what the rule would do, with the reason recorded.
import { createHash } from "node:crypto";
import type { Features } from "./features.js";
import type { ModelClient } from "./brain.js";

export const TIMING_PROMPT = `You manage the timing of one concentrated liquidity position in a HBAR/USDC pool (0.15% fee).
A separate rule sets the range width from recent volatility, and tells you what it would do now.
Every 4 hours you decide one thing: "move" (re-centre the range on the current price, at the rule's width) or "wait" (keep the current range).

What decides the outcome:
- Fees accrue only while the price is inside the range. Out of range, the position earns nothing.
- Each move costs moveCostBps of capital. A move pays only if it earns back more than that over the next windows.
- After a trend, re-centring locks in the loss of holding more of the falling asset. If the price is likely to come back, waiting can recover it. If it is likely to keep going, waiting earns nothing.

You are scored against the rule over the same windows. The rule re-centres whenever the price leaves the range.
You beat it only by waiting when a move will not pay for itself, and moving early when waiting will clearly cost more.

Inputs are indexed prices (now = 100) and relative times only. feeBps4hIfMove and feeBps4hIfWait estimate the fees over the next 4 hours from the last 24 hours of real volume, if the price stays where it is.
Answer with one JSON object and nothing else:
{"action":"move"|"wait","gainBps":number,"why":string}
- gainBps: your estimate of what moving gains over waiting in the next 24 hours, net of moveCostBps, in basis points of capital. Negative means waiting is better.
- why: one or two plain sentences, under 240 characters, naming the numbers you weighed.`;

export const TIMING_PROMPT_HASH = createHash("sha256").update(TIMING_PROMPT).digest("hex");

export interface TimingFeatures extends Features {
  feeBps4hIfMove: number;
  feeBps4hIfWait: number;
}

export interface TimingAnswer {
  action: "move" | "wait";
  gainBps: number;
  why: string;
}

export interface TimingDecision {
  action: "move" | "wait";
  answer: TimingAnswer | null;
  raw: string;
  valid: boolean;
  problem?: string;
  fallback?: boolean; // true when the answer was unusable and the rule's choice was taken instead
  model: string;
}

export function parseTiming(raw: string): { ok: true; a: TimingAnswer } | { ok: false; problem: string } {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, problem: "no JSON object in the answer" };
  let j: any;
  try {
    j = JSON.parse(m[0]);
  } catch {
    return { ok: false, problem: "answer is not valid JSON" };
  }
  if (j.action !== "move" && j.action !== "wait") return { ok: false, problem: `action must be move or wait, got ${String(j.action)}` };
  const g = Number(j.gainBps);
  if (!Number.isFinite(g)) return { ok: false, problem: "gainBps is not a number" };
  const why = String(j.why ?? "").slice(0, 280);
  if (!why) return { ok: false, problem: "why is empty" };
  return { ok: true, a: { action: j.action, gainBps: Math.round(g * 10) / 10, why } };
}

/** @param ruleMoves what the rule would do now; used only when the answer is unusable. */
export async function decideTiming(model: ModelClient, f: TimingFeatures, ruleMoves: boolean): Promise<TimingDecision> {
  const user = `Inputs:\n${JSON.stringify(f)}\n\nYour JSON answer:`;
  let raw = "";
  try {
    raw = await model.complete(TIMING_PROMPT, user);
  } catch (e: any) {
    return { action: ruleMoves ? "move" : "wait", answer: null, raw: "", valid: false, problem: `model call failed: ${e.message}`, fallback: true, model: model.name };
  }
  const p = parseTiming(raw);
  if (!p.ok) return { action: ruleMoves ? "move" : "wait", answer: null, raw, valid: false, problem: p.problem, fallback: true, model: model.name };
  return { action: p.a.action, answer: p.a, raw, valid: true, model: model.name };
}
