// What the vault itself would have done on the test half: follow the AI while its recent shadow
// windows are not behind the rule's, otherwise follow the rule. The handover rule is the vault's
// own (TrikalVault.recentSums over policy.scoreWindows = 6, agent/src/config.ts), committed before
// the AI test ran. Uses the AI's cached test-half answers; no model calls.
// Run: tsx replay/src/vault.ts   -> replay/data/vault-replay.json
import { readFileSync, writeFileSync } from "node:fs";
import { MAINNET_USDC_HBAR as S } from "../../agent/src/lp.js";
import { simulate, holdValue, type Candle, type Strategy, type Choice } from "../../agent/src/sim.js";
import { defaultPolicy } from "../../agent/src/config.js";
import { ruleStrategy } from "./baselines.js";
import { aiStrategy, cacheName } from "./ai.js";
import { OPTS, summarise } from "./run.js";

const candles: Candle[] = JSON.parse(readFileSync("replay/data/pool9-hourly.json", "utf8")).candles;
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const W = OPTS.windowHours;
const nWin = Math.floor((candles.length - 1 - OPTS.startIndex) / W);
const mid = OPTS.startIndex + Math.floor(nWin / 2) * W;
const opts = { ...OPTS, startIndex: mid };
const K = defaultPolicy(S).scoreWindows;
const offline = { name: "openai/gpt-oss-120b", complete: async () => { throw new Error("not cached"); } };

// 1. the two shadows, recording each one's choice per window
const record = (st: Strategy) => {
  const log = new Map<number, Choice>();
  return { log, st: { name: st.name, decide: async (c: any) => { const ch = await st.decide(c); log.set(c.i, ch); return ch; } } as Strategy };
};
const ai = record(aiStrategy({ model: offline, s: S, rp: pre.rule, costs: OPTS.costs, capitalUsd: OPTS.capitalUsd, rho: OPTS.rho, cacheFile: cacheName("openai/gpt-oss-120b") }));
const rule = record(ruleStrategy(S, pre.rule));
const rA = await simulate(ai.st, candles, opts);
const rR = await simulate(rule.st, candles, opts);
const bps = (w: { startValue: number; endValue: number }) => ((w.endValue - w.startValue) / w.startValue) * 1e4;
const aBps = rA.windows.map(bps);
const rBps = rR.windows.map(bps);

// 2. the vault: mode from the last K settled windows, then follow that side's choice
const modes: string[] = [];
const vault: Strategy = {
  name: `vault (AI, hands over after ${K} windows)`,
  decide: async ({ i, current }) => {
    const k = (i - mid) / W;
    const lo = Math.max(0, k - K);
    const sa = aBps.slice(lo, k).reduce((s, x) => s + x, 0);
    const sr = rBps.slice(lo, k).reduce((s, x) => s + x, 0);
    const mode = sa >= sr ? "AI" : "RULE";
    modes.push(mode);
    const ch = (mode === "AI" ? ai : rule).log.get(i)!;
    if (ch.action === "keep" && !current) return rule.log.get(i)!.action === "move" ? rule.log.get(i)! : ai.log.get(i)!;
    return ch;
  },
};
const rV = await simulate(vault, candles, opts);
const vBps = rV.windows.map(bps);

function ci(d: number[], n = 2000, seed = 7): [number, number] {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const m: number[] = [];
  for (let j = 0; j < n; j++) { let s = 0; for (let q = 0; q < d.length; q++) s += d[Math.floor(rnd() * d.length)]; m.push(s / d.length); }
  m.sort((a, b) => a - b);
  return [m[Math.floor(0.025 * n)], m[Math.floor(0.975 * n)]];
}
const cmp = (x: number[], y: number[]) => { const d = x.map((v, j) => v - y[j]); const mean = d.reduce((s, v) => s + v, 0) / d.length; const [a, b] = ci(d); return { meanBpsPerWindow: +mean.toFixed(2), ci95: [+a.toFixed(2), +b.toFixed(2)] }; };
const hold = holdValue(candles, mid, rV.windows.at(-1)!.i1, OPTS.capitalUsd);
const out = {
  note: "Handover rule fixed in code before the AI test (scoreWindows=6, commit d64c474). Same windows and simulator as result.json. Not a separate pre-registered test.",
  windows: vBps.length,
  windowsInAiMode: modes.filter((m) => m === "AI").length,
  modeChanges: modes.filter((m, j) => j > 0 && m !== modes[j - 1]).length,
  vaultMinusRule: cmp(vBps, rBps),
  vaultMinusAi: cmp(vBps, aBps),
  table: [...[rV, rA, rR].map((r) => summarise(r, OPTS.capitalUsd)), { strategy: "hold 50/50", "return bps": ((hold / OPTS.capitalUsd - 1) * 1e4).toFixed(1) }],
};
writeFileSync("replay/data/vault-replay.json", JSON.stringify(out, null, 1));
console.table(out.table);
console.log(JSON.stringify({ ...out, table: undefined }, null, 1));
