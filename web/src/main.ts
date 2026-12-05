// The live page. No server: it reads the Hedera mirror node and the SaucerSwap API from the
// browser, and recomputes every on-chain score with the same code the scorer uses.
import { Interface, sha256, toUtf8Bytes } from "ethers";
import { topicMessages, decisionsFrom, scoreWindows, proposalsFrom, checkProposals, REASONS, SCORE_UNIT, type DecisionMsg } from "../../agent/src/scoring.js";
import { recentCandles } from "../../agent/src/market.js";
import vaultAbi from "./vault-abi.json";
import { ENS, readRecords, sepoliaClient } from "../../agent/src/ensread.js";

const MIRRORS: Record<string, string> = { testnet: "https://testnet.mirrornode.hedera.com", mainnet: "https://mainnet.mirrornode.hedera.com" };
const HASHSCAN: Record<string, string> = { testnet: "https://hashscan.io/testnet", mainnet: "https://hashscan.io/mainnet" };
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const bps = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(2);
const utc = (t: number) => new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ");
const iface = new Interface(vaultAbi as any);

async function json(url: string) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function call(mirror: string, to: string, fn: string, args: unknown[] = []) {
  const data = iface.encodeFunctionData(fn, args);
  const r = await fetch(`${mirror}/api/v1/contracts/call`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data, to, block: "latest" }) });
  if (!r.ok) throw new Error(`contract call ${fn}: ${r.status}`);
  return iface.decodeFunctionResult(fn, (await r.json()).result);
}

async function vaultLogs(mirror: string, vault: string) {
  const out: any[] = [];
  let url: string | null = `${mirror}/api/v1/contracts/${vault}/results/logs?order=asc&limit=100`;
  while (url) {
    const j: any = await json(url);
    for (const l of j.logs ?? []) {
      try {
        const ev = iface.parseLog({ topics: l.topics, data: l.data });
        if (ev) out.push({ ev, tx: l.transaction_hash, ts: l.timestamp });
      } catch {}
    }
    url = j.links?.next ? `${mirror}${j.links.next}` : null;
  }
  return out;
}

const describe = (x: { act: string; lo: number | null; hi: number | null }, hw?: number | null) =>
  x.act === "move" ? `moved to a ${hw ? `±${(+hw).toFixed(1)}% ` : ""}range` : "kept its range";

async function main() {
  // Everything is found from the ENS name. data/site.json is only a fallback while records are unset.
  const fallback = await json("data/site.json").catch(() => ({}));
  const rec = await readRecords(sepoliaClient(), ENS.name).catch(() => ({}) as Record<string, string>);
  renderIdentity(rec, await json("data/governed.json").catch(() => null));
  const vaultRec = /^eip155:(\d+):(0x[0-9a-fA-F]{40})$/.exec(rec["trikal.vault"] ?? "");
  const topicRec = /^hedera:(testnet|mainnet):(0\.0\.\d+)$/.exec(rec["trikal.topic"] ?? "");
  const cfg = {
    network: topicRec?.[1] ?? fallback.network ?? "testnet",
    vault: vaultRec?.[2] ?? fallback.vault ?? null,
    vaultAccountId: vaultRec ? null : fallback.vaultAccountId,
    topicId: topicRec?.[2] ?? fallback.topicId ?? null,
    ens: rec["trikal.vault"] ? ENS.name : null,
  };
  const net = cfg.network as string;
  const mirror = MIRRORS[net];
  const scan = HASHSCAN[net];
  const pre = await json("data/preregistration.json");
  const sim = { capitalUsd: 50, costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: pre.simulator.rho, windowHours: 4 };
  renderReplay(pre, await json("data/baselines.json"), await json("data/result.json").catch(() => null), await json("data/vault-replay.json").catch(() => null));

  if (!cfg.vault) {
    $("where").textContent = "The vault is not deployed yet. The replay below is ready.";
    for (const id of ["mode", "ai-sum", "rule-sum", "ndec", "nref"]) $(id).textContent = "–";
    for (const t of ["dis", "ref"]) ($(t).querySelector("tbody td") as HTMLElement).textContent = "Starts when the vault is deployed.";
    $("verify").textContent = "Nothing on-chain to check yet.";
    return;
  }
  $("where").innerHTML = `Live on Hedera ${esc(net)}. Vault <a href="${scan}/contract/${esc(cfg.vault)}">${esc(cfg.vaultAccountId ?? cfg.vault)}</a>, decision log <a href="${scan}/topic/${esc(cfg.topicId)}">HCS ${esc(cfg.topicId)}</a>${cfg.ens ? `, identity <b>${esc(cfg.ens)}</b>` : ""}. Market data: SaucerSwap V2 USDC/HBAR, mainnet.`;

  const [msgs, logs, modeR, sumsR, pol] = await Promise.all([
    topicMessages({ mirror }, cfg.topicId),
    vaultLogs(mirror, cfg.vault),
    call(mirror, cfg.vault, "mode"),
    call(mirror, cfg.vault, "recentSums"),
    call(mirror, cfg.vault, "policy"),
  ]);
  const mode = Number(modeR[0]) === 0 ? "AI" : "RULE";
  $("mode").textContent = mode === "AI" ? "The AI" : "The rule";
  $("mode").className = `big ${mode === "AI" ? "ai" : "rule"}`;
  $("mode-why").textContent = mode === "AI" ? "The AI is not behind the rule over the recent windows." : "The AI fell behind the rule, so the vault now accepts only the rule's range.";
  $("nwin").textContent = String(Number(pol.scoreWindows ?? pol[0]?.scoreWindows ?? 6));
  $("ai-sum").textContent = bps(Number(sumsR[0]) / SCORE_UNIT);
  $("rule-sum").textContent = bps(Number(sumsR[1]) / SCORE_UNIT);
  const firstW = decisionsFrom(msgs)[0]?.w;

  const decisions = decisionsFrom(msgs);
  const proposeTx = new Map<number, string>();
  const onchain = new Map<number, { reasonHash: string; lower: number; upper: number; ruleLower: number; ruleUpper: number; hold: boolean }>();
  const refused: { id: number; reason: string; tx: string }[] = [];
  const settled = new Map<number, { agent: number; rule: number; hash: string; tx: string }>();
  for (const { ev, tx } of logs) {
    if (ev.name === "Proposed") {
      proposeTx.set(Number(ev.args.id), tx);
      onchain.set(Number(ev.args.id), { reasonHash: ev.args.reasonHash, lower: Number(ev.args.lower), upper: Number(ev.args.upper), ruleLower: Number(ev.args.ruleLower), ruleUpper: Number(ev.args.ruleUpper), hold: ev.args.hold });
    }
    if (ev.name === "Rejected") refused.push({ id: Number(ev.args.id), reason: REASONS[Number(ev.args.reason)], tx });
    if (ev.name === "Settled") settled.set(Number(ev.args.fromDecision), { agent: Number(ev.args.agentBps), rule: Number(ev.args.ruleBps), hash: ev.args.evidenceHash, tx });
  }
  const logged = proposalsFrom(msgs);
  const byId = new Map(logged.map((d) => [d.id, d]));
  const tests = logged.filter((d) => d.type === "test").length;
  const nextT = nextDecision();
  $("ndec").textContent = String(proposeTx.size - tests);
  $("nref").textContent = String(refused.length);
  $("nref-note").textContent = refused.length
    ? `Proposals that broke the owner's limits${tests ? `, including ${plural(tests, "deliberate test")}` : ""}. Recorded on-chain, never executed.`
    : "None yet. Every proposal so far was inside the owner's limits.";

  // recompute every score in the browser
  let scores: Awaited<ReturnType<typeof scoreWindows>> = [];
  try {
    if (decisions.length) {
      const hours = Math.ceil((Date.now() / 1000 - decisions[0].w) / 3600) + 2;
      scores = await scoreWindows(decisions, await recentCandles(hours), sim);
    }
    let bad = 0;
    for (const [id, s] of settled) {
      const r = scores.find((x) => x.id === id);
      if (!r || r.evidenceHash !== s.hash || r.aiBps !== s.agent || r.ruleBps !== s.rule) bad++;
    }
    let chain = "genesis";
    let breaks = 0;
    for (const m of msgs) {
      if (m.json?.prev !== chain) breaks++;
      chain = sha256(toUtf8Bytes(m.body)).slice(2);
    }
    const chk = checkProposals(logged, onchain);
    const ok = !bad && !breaks && !chk.problems.length;
    const parts = [
      `the ${plural(msgs.length, "message")} in the decision log form an unbroken hash chain`,
      onchain.size === 1 ? "the one proposal in the vault matches its log entry" : `all ${onchain.size} proposals in the vault match their log entries`,
      settled.size
        ? settled.size === 1 ? "the one on-chain score matches the recomputation from market data" : `all ${settled.size} on-chain scores match the recomputation from market data`
        : `there is no score to recompute yet${firstW ? `; the first is due after ${when(scoreDue(firstW))}` : ""}`,
    ];
    $("verify").className = `verify ${ok ? "ok" : "bad"}`;
    $("verify").textContent = ok
      ? `Checked in your browser just now: ${parts[0]}, ${parts[1]}, and ${parts[2]}.`
      : `Mismatch: ${[breaks && `${breaks} breaks in the log's hash chain`, chk.problems.length && chk.problems.join("; "), bad && `${bad} scores differ from the recomputation`].filter(Boolean).join("; ")}.`;
  } catch (e: any) {
    $("verify").className = "verify bad";
    $("verify").textContent = `Could not recompute: ${e.message}`;
  }

  if (!settled.size) {
    $("ai-sum").textContent = "–";
    $("rule-sum").textContent = "–";
    $("score-note").textContent = firstW
      ? `No window scored yet. A window is scored after its 4 hours end; the first is due after ${when(scoreDue(firstW))}. Scores are returns in basis points, fees minus costs, on the real HBAR/USDC market.`
      : "Scores start after the first decision.";
  }

  // disagreements
  const scoreById = new Map(scores.map((s) => [s.id, s]));
  const rows = decisions.filter(disagree).reverse();
  const won = rows.filter((d) => {
    const s = scoreById.get(d.id);
    return s && s.aiBps > s.ruleBps;
  }).length;
  const scoredDis = rows.filter((d) => scoreById.has(d.id)).length;
  $("ndis").textContent = decisions.length
    ? `${rows.length ? `${plural(rows.length, "window")} where they disagreed; of ${scoredDis} scored, the AI did better in ${won}` : "No disagreements so far"}. Next decision at ${when(nextT)}.`
    : `First decision at ${when(nextT)}.`;
  ($("dis").querySelector("tbody") as HTMLElement).innerHTML = rows.length
    ? rows
        .map((d) => {
          const s = scoreById.get(d.id);
          const a = s ? s.aiBps / SCORE_UNIT : null;
          const r = s ? s.ruleBps / SCORE_UNIT : null;
          const cls = a === null || r === null ? "" : a > r ? "win" : a < r ? "lose" : "";
          const tx = proposeTx.get(d.id);
          return `<tr><td class="num">${utc(d.w)}</td><td>${esc(describe(d.ai, (d.ai as any).hw))}</td><td>${esc(describe(d.rule, (d.rule as any).hw))}</td><td class="why">${esc(d.ai.why || (d.ai as any).err)}</td><td class="num ${cls}">${a === null ? "pending" : bps(a)}</td><td class="num">${r === null ? "pending" : bps(r)}</td><td>${tx ? `<a class="proof" href="${scan}/transaction/${tx}">#${d.id}</a>` : ""}</td></tr>`;
        })
        .join("")
    : `<tr><td colspan="7" class="empty">None yet. In ${plural(decisions.length, "window")} so far the AI chose the same as the rule. Next decision at ${esc(when(nextT))}; every 4 hours after that.</td></tr>`;

  ($("ref").querySelector("tbody") as HTMLElement).innerHTML = refused.length
    ? refused
        .reverse()
        .map((r) => {
          const d = byId.get(r.id);
          const what = d?.type === "test" ? String(d.what).replace(/^break test: /, "") : d ? `${d.mode === "rule" ? "rule's" : "AI's"} range ${d.tx.lo} to ${d.tx.hi} (ticks)` : "not in the log";
          return `<tr><td>#${r.id}${d?.type === "test" ? ' <span class="tag">test</span>' : ""}</td><td class="why">${esc(what)}</td><td>${esc(r.reason)}</td><td><a class="proof" href="${scan}/transaction/${r.tx}">${r.tx.slice(0, 10)}…</a></td></tr>`;
        })
        .join("")
    : `<tr><td colspan="4" class="empty">Nothing refused yet. Every proposal so far was inside the owner's limits.</td></tr>`;
  $("foot").textContent = `Prompt sha256 ${pre.promptSha256.slice(0, 16)}… · rule k=${pre.rule.k}, re-centre ${pre.rule.trigger} · updated ${new Date().toISOString().slice(0, 16)} UTC`;
}

const HOUR = 3600;
/** "19:00 UTC (00:30 your time)", or just UTC when the visitor is on UTC. */
function when(t: number): string {
  const d = new Date(t * 1000);
  const utcHm = d.toISOString().slice(11, 16);
  const local = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const sameDay = new Date().toDateString() === d.toDateString();
  const day = sameDay ? "" : ` ${d.toLocaleDateString([], { weekday: "short" })}`;
  return d.getTimezoneOffset() === 0 ? `${utcHm} UTC${day}` : `${utcHm} UTC, ${local}${day} your time`;
}
/** The agent decides at UTC hours divisible by 4, five minutes past. */
function nextDecision(now = Date.now() / 1000): number {
  const block = 4 * HOUR;
  let t = Math.floor(now / block) * block + 5 * 60;
  if (t <= now) t += block;
  return t;
}
/** A window starting at w is scorable once the hourly candle at w+4h closes; the scorer runs hourly. */
const scoreDue = (w: number) => w + 5 * HOUR;
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function disagree(d: DecisionMsg) {
  if (d.ai.act !== d.rule.act) return true;
  return d.ai.act === "move" && (d.ai.lo !== d.rule.lo || d.ai.hi !== d.rule.hi);
}

function renderIdentity(rec: Record<string, string>, gov: any) {
  const el = $("ens");
  if (!rec["trikal.mandate"]) {
    el.innerHTML = `<p class="lead">${esc(ENS.name)} on Sepolia is not set up yet.</p>`;
    return;
  }
  let mandate = rec["trikal.mandate"];
  try {
    const m = JSON.parse(mandate);
    mandate = `ranges ±${m.minHalfWidthPct}% to ±${m.maxHalfWidthPct}%, a decision every ${m.windowHours} h, $${m.capitalUsd} capital, at most ${m.maxMovesPerDay} moves a day`;
  } catch {}
  const rows: [string, string, string][] = [
    ["trikal.mandate", mandate, "Only the governed account, after a 1-day time lock"],
    ["trikal.score", rec["trikal.score"] || "not written yet", "Only the score writer, called by the governed account for the scorer"],
    ["trikal.vault", rec["trikal.vault"] || "not set", "The owner"],
    ["trikal.topic", rec["trikal.topic"] || "not set", "The owner"],
    ["trikal.governance", rec["trikal.governance"] || "not set", "The owner"],
  ];
  const ES = "https://sepolia.etherscan.io/tx/";
  const txs = gov?.txs ? Object.entries(gov.txs as Record<string, any>) : [];
  el.innerHTML =
    `<p class="lead">The agent reads its limits from <b>${esc(ENS.name)}</b> (Sepolia, ENSv2) every window, and this page found the vault and the log from the same name. Each record has its own writer.</p>` +
    `<div class="scroll"><table><thead><tr><th>Record</th><th>Value</th><th>Who may change it</th></tr></thead><tbody>${rows
      .map(([k, v, w]) => `<tr><td><code>${esc(k)}</code></td><td class="why">${esc(v)}</td><td>${esc(w)}</td></tr>`)
      .join("")}</tbody></table></div>` +
    (txs.length
      ? `<h3>Allowed and refused on-chain</h3><div class="scroll"><table><thead><tr><th>Action</th><th>What happened</th><th>Proof</th></tr></thead><tbody>${txs
          .filter(([k]) => /allowed|rejected|mandate/.test(k))
          .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="why">${esc(v.note)}</td><td><a class="proof" href="${ES}${esc(v.hash)}">${esc(String(v.hash).slice(0, 10))}…</a></td></tr>`)
          .join("")}</tbody></table></div>`
      : "");
}

function renderReplay(pre: any, base: any[], result: any, vault: any) {
  $("rep-lead").textContent =
    `Before the AI ran, the rule's setting was picked as the best of ${pre.trainTable.length} on ${pre.trainSpan[0].slice(0, 10)} to ${pre.trainSpan[1].slice(0, 10)}, and the prompt's hash was committed. ` +
    `The AI and that rule are compared on ${pre.testSpan[0].slice(0, 10)} to ${pre.testSpan[1].slice(0, 10)}, which neither was tuned on. Simulated $${pre.simulator.capitalUsd} position on real hourly volume of the mainnet pool.`;
  const table = result ? [...(vault ? [vault.table[0]] : []), ...result.table] : base;
  const cols = ["strategy", "return bps", "fees $", "costs $", "moves", "time in range"];
  ($("rep").querySelector("thead") as HTMLElement).innerHTML = `<tr>${cols.map((c, i) => `<th class="${i ? "num" : ""}">${esc(c)}</th>`).join("")}</tr>`;
  ($("rep").querySelector("tbody") as HTMLElement).innerHTML = table.map((r: any) => `<tr>${cols.map((c, i) => `<td class="${i ? "num" : ""}">${esc(r[c] ?? "")}</td>`).join("")}</tr>`).join("");
  const lost = result && result.ci95[1] < 0;
  const won = result && result.ci95[0] > 0;
  $("rep-note").textContent = result
    ? `${lost ? "The AI lost to the rule." : won ? "The AI beat the rule." : "No clear winner."} AI minus rule per 4-hour window: ${result.meanDiffBpsPerWindow} bps (95% interval ${result.ci95[0]} to ${result.ci95[1]}) over ${result.testWindows} windows. They disagreed ${result.disagreementsCount} times; the AI did better in ${result.aiWinsDisagreements}.` +
      (vault
        ? ` The vault, which hands the money to the rule whenever the AI trails over its last 6 scored windows, finished ${vault.vaultMinusRule.meanBpsPerWindow} bps per window behind the rule (95% interval ${vault.vaultMinusRule.ci95[0]} to ${vault.vaultMinusRule.ci95[1]}) and ${vault.vaultMinusAi.meanBpsPerWindow} ahead of the AI alone. The AI kept control for ${vault.windowsInAiMode} of ${vault.windows} windows. This vault replay was not registered in advance; its handover setting was.`
        : "")
    : "Full 90 days, no AI yet: HBAR fell about 49% over this span, so every liquidity strategy lost money against simply holding. Wider, lazier ranges lost least.";
}

main().catch((e) => {
  $("where").textContent = `Could not load live state: ${e.message}`;
});
