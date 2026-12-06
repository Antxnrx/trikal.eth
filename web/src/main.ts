// The live page. No server: it reads the Hedera mirror node, SaucerSwap's API and trikal.eth from
// the browser, and recomputes every on-chain score with the same code the scorer uses.
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
gsap.registerPlugin(ScrollTrigger);
import { Interface, sha256, toUtf8Bytes } from "ethers";
import { topicMessages, decisionsFrom, scoreWindows, proposalsFrom, checkProposals, REASONS, SCORE_UNIT, STRATEGIES, type DecisionMsg, type OnchainProposal } from "../../agent/src/scoring.js";
import { recentCandles } from "../../agent/src/market.js";
import vaultAbi from "./vault-abi.json";
import { ENS, readRecords, sepoliaClient } from "../../agent/src/ensread.js";
import { startMarket, setArena, rangesFrom, type Marker } from "./live.js";

const MIRRORS: Record<string, string> = { testnet: "https://testnet.mirrornode.hedera.com", mainnet: "https://mainnet.mirrornode.hedera.com" };
const HASHSCAN: Record<string, string> = { testnet: "https://hashscan.io/testnet", mainnet: "https://hashscan.io/mainnet" };
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const bps = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(2);
const utc = (t: number) => new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ");
const iface = new Interface(vaultAbi as any);
const NAMES: Record<string, string> = { rule: "Rule", v1: "v1", v2: "v2" };
const SAY: Record<string, string> = { rule: "the rule", v1: "v1", v2: "v2" }; // inside a sentence
const HOW: Record<string, string> = {
  rule: "No AI. A fixed formula: when the price leaves its band, it sets a new band around the price, wider when the market is jumpy.",
  v1: "An AI chooses its own price band every round: how wide, and where.",
  v2: "An AI decides only when to move; the band itself comes from the rule's formula.",
};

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

/** "moved to a ±6.2% range", "waited", "kept its range" */
function choice(a: any): string {
  if (a.act !== "move") return a.id === "v2" ? "waited" : "kept its band";
  // from the range actually chosen (after snapping to the pool's tick spacing), so all three compare
  const hw = a.lo !== null && a.hi !== null ? (1.0001 ** ((a.hi - a.lo) / 2) - 1) * 100 : a.hw > 0 ? a.hw : null;
  return `moved to a ${hw ? `±${(+hw).toFixed(1)}% ` : ""}band`;
}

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
    topicId: topicRec?.[2] ?? fallback.topicId ?? null,
    ens: rec["trikal.vault"] ? ENS.name : null,
  };
  const net = cfg.network as string;
  const mirror = MIRRORS[net];
  const scan = HASHSCAN[net];
  const pre = await json("data/preregistration.json");
  const sim = { capitalUsd: 50, costs: { mintFeeUsd: 0.05, gasUsd: 0.1 }, rho: pre.simulator.rho, windowHours: 4 };
  const result1 = await json("data/result.json").catch(() => null);
  const vaultRep = await json("data/vault-replay.json").catch(() => null);
  renderReplay(pre, await json("data/baselines.json"), result1, vaultRep);
  const has = (f: string) => (fallback.files ?? []).includes(f);
  const r2 = has("result-v2.json") ? await json("data/result-v2.json") : null;
  const r3 = has("result-v3.json") ? await json("data/result-v3.json") : null;
  renderReplay2(has("preregistration-v2.json") ? await json("data/preregistration-v2.json") : null, r2);
  if (r3) renderReplay3(await json("data/preregistration-v3.json"), r3);
  if (!forestRows.length) {
    const row = (group: string, label: string, c: any, s: string, tag?: string) => c && typeof c === "object" && c.ci95 && forestRows.push({ group, label, m: c.meanBpsPerWindow ?? c.meanDiffBpsPerWindow, ci: c.ci95, s, tag });
    if (result1) row("Test 1 · 267 windows", "v1 − rule", result1, "v1");
    if (vaultRep) row("Test 1 · 267 windows", "vault following v1, 6-window handover − rule", vaultRep.vaultMinusRule, "arena", "unregistered");
    if (r2) {
      row("Test 2 · 539 windows", "v2 − rule", r2.v2MinusRule, "v2");
      row("Test 2 · 539 windows", "v1 − rule", r2.v1MinusRule, "v1");
      row("Test 2 · 539 windows", "arena, first handover − rule", r2.arena?.arenaMinusRule, "arena");
    }
    if (r3) {
      row("Test 3 · 539 windows", "arena, sticky handover − rule", r3.arenaMinusRule, "arena", "live");
      row("Test 3 · 539 windows", "arena, first handover − rule", r3.test2HandoverMinusRule, "arena");
      row("Test 3 · 539 windows", "v2 − rule", r3.v2MinusRule, "v2");
      row("Test 3 · 539 windows", "v1 − rule", r3.v1MinusRule, "v1");
    }
    renderForest();
    const chip = (id: string, t: string) => { const e = document.getElementById(id); if (e) e.textContent = t; };
    if (result1) chip("t1-chip", `v1: ${verdict(result1)}`);
    if (r2) chip("t2-chip", `v2: ${verdict(r2.v2MinusRule)} · arena: ${verdict(r2.arena.arenaMinusRule)}`);
    if (r3) chip("t3-chip", `fixed arena: ${verdict(r3.arenaMinusRule)} · ${r3.deploy ? "deployed" : "not deployed"}`);
  }
  const agentsMeta = has("agents.json") ? await json("data/agents.json") : {};
  renderAgentNames(agentsMeta).catch(() => {});
  if (has("replay-windows.json") && !replayStarted) {
    replayStarted = true;
    const rwData = await json("data/replay-windows.json");
    renderReplayWindows(rwData);
    initGame(rwData);
  }

  if (!cfg.vault) {
    $("where").textContent = "The vault is not deployed yet.";
    return;
  }
  // the vault links come from trikal.eth too: nothing on the page is hard-coded
  document.querySelectorAll<HTMLAnchorElement>("a.vault-link").forEach((a) => (a.href = `${scan}/contract/${cfg.vault}`));
  if (cfg.topicId) document.querySelectorAll<HTMLAnchorElement>("a.topic-link").forEach((a) => (a.href = `${scan}/topic/${cfg.topicId}`));
  $("where").innerHTML = `Live on Hedera ${esc(net)}. Vault <a href="${scan}/contract/${esc(cfg.vault)}">${esc(cfg.vault.slice(0, 6))}…${esc(cfg.vault.slice(-4))}</a>, decision log <a href="${scan}/topic/${esc(cfg.topicId)}">HCS ${esc(cfg.topicId)}</a>${cfg.ens ? `, both found through <b>${esc(cfg.ens)}</b>` : ""}. Market data: SaucerSwap V2 USDC/HBAR, mainnet.`;

  const [msgs, logs, leadR, sumsR, pol, nR, chR, stR, mR, pR] = await Promise.all([
    topicMessages({ mirror }, cfg.topicId),
    vaultLogs(mirror, cfg.vault),
    call(mirror, cfg.vault, "leader"),
    call(mirror, cfg.vault, "recentSums"),
    call(mirror, cfg.vault, "policy"),
    call(mirror, cfg.vault, "strategyCount"),
    call(mirror, cfg.vault, "challenger"),
    call(mirror, cfg.vault, "streak"),
    call(mirror, cfg.vault, "handoverMargin"),
    call(mirror, cfg.vault, "handoverConfirms"),
  ]);
  const lead = Number(leadR[0]);
  const nStrat = Number(nR[0]);
  const sums = (sumsR[0] as bigint[]).slice(0, nStrat).map((x) => Number(x) / SCORE_UNIT);
  const hand: Hand = { N: Number(pol.scoreWindows ?? 6), M: Number(mR[0]) / SCORE_UNIT, P: Number(pR[0]), challenger: Number(chR[0]), streak: Number(stR[0]) };
  $("nwin").textContent = String(hand.N);

  const decisions = decisionsFrom(msgs);
  const logged = proposalsFrom(msgs);
  const byId = new Map(logged.map((d) => [d.id, d]));
  const results = new Map<number, any>();
  for (const m of msgs) if ((m.json?.type === "executed" || m.json?.type === "refused") && Number.isInteger(m.json.id)) results.set(m.json.id, m.json);
  const proposeTx = new Map<number, string>();
  const onchain = new Map<number, OnchainProposal>();
  const refused: { id: number; reason: string; tx: string }[] = [];
  const settled = new Map<number, { bps: number[]; hold: number; hash: string; tx: string }>();
  const leaderChanges: { from: number; to: number; tx: string }[] = [];
  for (const { ev, tx } of logs) {
    if (ev.name === "Proposed") {
      const id = Number(ev.args.id);
      proposeTx.set(id, tx);
      onchain.set(id, { reasonHash: ev.args.reasonHash, strategy: Number(ev.args.strategy), lower: Number(ev.args.lower), upper: Number(ev.args.upper), ruleLower: Number(ev.args.ruleLower), ruleUpper: Number(ev.args.ruleUpper), hold: ev.args.hold });
    }
    if (ev.name === "Rejected") refused.push({ id: Number(ev.args.id), reason: REASONS[Number(ev.args.reason)], tx });
    if (ev.name === "Settled")
      settled.set(Number(ev.args.fromDecision), { bps: (ev.args.bps as bigint[]).slice(0, nStrat).map(Number), hold: Number(ev.args.holdBps), hash: ev.args.evidenceHash, tx });
    if (ev.name === "LeaderChanged") leaderChanges.push({ from: Number(ev.args.from), to: Number(ev.args.to), tx });
  }
  const lastProp = [...onchain.entries()].filter(([, p]) => p.ruleLower !== p.ruleUpper).sort((a, b) => a[0] - b[0]).at(-1)?.[1];
  setupTry({ mirror, vault: cfg.vault, scan, msgs, ruleLo: lastProp ? lastProp.ruleLower : null, ruleHi: lastProp ? lastProp.ruleUpper : null });
  const tests = logged.filter((d) => d.type === "test").length;
  const nextT = nextDecision();
  const firstW = decisions[0]?.w;

  // recompute every score in the browser, and check the log against the vault
  let scores: Awaited<ReturnType<typeof scoreWindows>> = [];
  try {
    if (decisions.length) {
      const hours = Math.ceil((Date.now() / 1000 - decisions[0].w) / 3600) + 2;
      scores = await scoreWindows(decisions, await recentCandles(hours), sim);
    }
    let bad = 0;
    for (const [id, s] of settled) {
      const r = scores.find((x) => x.id === id);
      if (!r || r.evidenceHash !== s.hash || r.bps.some((b, j) => b !== s.bps[j]) || r.holdBps !== s.hold) bad++;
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
      `none of the ${plural(msgs.length, "record")} in the decision log has been changed`,
      onchain.size === 1 ? "the vault's one move matches its record" : `all ${onchain.size} of the vault's moves match their records`,
      settled.size
        ? `every score in ${settled.size === 1 ? "the one scored round" : `all ${settled.size} scored rounds`} adds up when recalculated from market prices`
        : `no round has been scored yet${firstW ? ` (the first score comes by ${when(scoreDue(firstW))})` : ""}`,
    ];
    $("verify").className = `verify ${ok ? "ok" : "bad"}`;
    $("verify-mini").className = `mini-verify ${ok ? "ok" : "bad"}`;
    $("verify-mini").textContent = ok ? (settled.size ? "Checked in your browser just now: no record was changed, and every score adds up." : "Checked in your browser just now: no record was changed.") : "Mismatch found in your browser. Details below the board.";
    $("verify").textContent = ok
      ? `Checked in your browser just now: ${parts[0]}, ${parts[1]}, and ${parts[2]}.`
      : `Mismatch: ${[breaks && `${breaks} breaks in the log's hash chain`, chk.problems.length && chk.problems.join("; "), bad && `${bad} scored windows differ from the recomputation`].filter(Boolean).join("; ")}.`;
  } catch (e: any) {
    $("verify").className = "verify bad";
    $("verify").textContent = `Could not recompute: ${e.message}`;
    $("verify-mini").className = "mini-verify bad";
    $("verify-mini").textContent = "Could not recompute the scores. Details below the board.";
  }
  const scoreOf = (id: number) => settled.get(id)?.bps ?? null;

  renderCard(decisions.at(-1), results, proposeTx, scoreOf, scan, nextT);
  // the hero shows the latest AI call, in the AI's own words
  {
    const d = decisions.at(-1);
    const ai = d?.agents?.find((x: any) => x.id === "v1" && x.why) ?? d?.agents?.find((x: any) => x.id === "v2" && x.why);
    const hc = $("hero-call");
    if (d && ai) {
      const at = d.at ? Date.parse(d.at) / 1000 : d.w;
      hc.innerHTML = `<span class="hc-k">Latest AI call · ${esc(NAMES[ai.id])} · ${esc(when(at))}</span><q>${esc(ai.why)}</q><a href="#latest">See every player's call and what the vault did →</a>`;
      hc.hidden = false;
    }
  }
  const newest = decisions.at(-1)?.id ?? -1;
  if (lastSeen !== null && newest !== lastSeen) {
    $("card").classList.remove("fresh");
    void $("card").offsetWidth;
    $("card").classList.add("fresh"); // a new decision arrived while the page was open
  }
  lastSeen = newest;
  const markers: Marker[] = decisions.map((d) => {
    const r = results.get(d.id);
    const kind: Marker["kind"] = d.tx?.hold ? "held" : r?.type === "executed" ? "moved" : r?.type === "refused" ? "refused" : "pending";
    const who = SAY[STRATEGIES[d.lead]] ?? "the leader";
    const what = kind === "held" ? `the vault held ${who}'s range` : kind === "moved" ? `the vault moved to ${who}'s range` : kind === "refused" ? `the vault refused (${r?.reason})` : "proposal pending";
    return { t: d.at ? Date.parse(d.at) / 1000 : d.w, id: d.id, kind, label: `${d.agents.map((a: any) => `${NAMES[a.id]} ${choice(a)}`).join("; ")}. ${what}.` };
  });
  setArena(rangesFrom(decisions), STRATEGIES[lead], markers);
  renderBoard(lead, sums, nStrat, settled.size, leaderChanges, agentsMeta, result1, scan, hand);
  const firstDue = firstW ? scoreDue(firstW) : nextT + 5 * HOUR;
  renderMeters(lead, sums, nStrat, settled.size, hand, firstDue);
  // a fresh vault has no scores yet: say so plainly, so an empty scoreboard reads as live, not broken
  const note = $("live-note");
  const firstDec = msgs.find((m) => m.json?.type === "decision")?.json;
  const born = firstDec?.at ? Date.parse(firstDec.at) / 1000 : null;
  note.hidden = settled.size > 0;
  if (!settled.size)
    note.innerHTML = `<b>New vault, live${born ? ` since ${esc(when(born))}` : ""}.</b> Its first score lands at <b>${esc(when(firstDue))}</b>. Until then the scores are empty by design: a round is scored only once its 4 hours of market data are complete. The vault's moves and the agents' reasons are already on-chain below.`;
  renderEval(lead, sums, nStrat, settled.size, hand);
  renderCrosstable([...settled.entries()].sort((a, b) => a[0] - b[0]), nStrat, decisions, scan, firstDue);
  renderDecisionMatrix(decisions);

  // Hero pills — dynamic update
  const pillLeader = document.getElementById("pill-leader");
  const pillRefused = document.getElementById("pill-refused");
  const pillWindows = document.getElementById("pill-windows");
  if (pillLeader) {
    const leadId = STRATEGIES[lead];
    pillLeader.textContent = NAMES[leadId] ?? "—";
    pillLeader.className = `hstat-leader-val s-${leadId}`;
    $("face-hold").className = `face on s-${leadId}`;
  }
  if (pillRefused) pillRefused.textContent = String(refused.length);
  if (pillWindows) {
    if (!pillWindows.dataset.animated) {
      pillWindows.dataset.animated = "1";
      const counter = { n: 0 };
      gsap.to(counter, {
        n: decisions.length,
        duration: 1.8,
        ease: "power2.out",
        onUpdate: () => { pillWindows.textContent = Math.round(counter.n).toString(); },
      });
    } else {
      pillWindows.textContent = String(decisions.length);
    }
  }
  const pwl = document.getElementById("pill-windows-l");
  if (pwl) pwl.textContent = decisions.length === 1 ? "decision" : "decisions";

  // every decision
  ($("all").querySelector("tbody") as HTMLElement).innerHTML = decisions.length
    ? [...decisions]
        .reverse()
        .map((d) => {
          const r = results.get(d.id);
          const out = d.tx?.hold ? "held the holder's range" : r ? (r.type === "executed" ? "moved" : `refused (${r.reason})`) : (byId.get(d.id)?.out ?? "");
          const glyph = d.tx?.hold ? "=" : r?.type === "executed" ? "→" : r?.type === "refused" ? "×" : "";
          const sc = scoreOf(d.id);
          const best = sc ? Math.max(...sc) : null;
          const tx = proposeTx.get(d.id);
          return `<tr><td class="num"><span class="mv">${d.id + 1}.</span> ${d.at ? utc(Date.parse(d.at) / 1000) : utc(d.w)}</td><td>${esc(NAMES[STRATEGIES[d.lead]] ?? d.lead)}</td>${d.agents
            .map((a: any) => `<td title="${esc(a.why)}">${esc(choice(a))}</td>`)
            .join("")}<td>${glyph ? `<b class="glyph${glyph === "×" ? " x" : ""}">${glyph}</b> ` : ""}${tx ? `<a class="proof" href="${scan}/transaction/${tx}">#${d.id}</a> ` : ""}${esc(out)}</td><td class="num">${
            sc ? sc.map((x) => `<span class="${x === best ? "win" : ""}">${bps(x / SCORE_UNIT)}${x === best ? '<span class="glyph">!</span>' : ""}</span>`).join(" / ") : `due by ${esc(when(scoreDue(d.w)).split(",")[0])}`
          }</td></tr>`;
        })
        .join("")
    : `<tr><td colspan="7" class="empty">First decision at ${esc(when(nextT))}.</td></tr>`;

  // refusals
  ($("ref").querySelector("tbody") as HTMLElement).innerHTML = refused.length
    ? [...refused]
        .reverse()
        .map((r) => {
          const d = byId.get(r.id);
          const what = d?.type === "test" ? String(d.what).replace(/^break test: /, "") : d ? `${NAMES[STRATEGIES[d.tx?.s ?? 0]]}'s range ${d.tx.lo} to ${d.tx.hi} (ticks)` : "not in the log";
          return `<tr><td>#${r.id}${d?.type === "test" ? ' <span class="tag">test</span>' : ""}</td><td class="why">${esc(what)}</td><td>${esc(r.reason)}</td><td><a class="proof" href="${scan}/transaction/${r.tx}">${r.tx.slice(0, 10)}…</a></td></tr>`;
        })
        .join("")
    : `<tr><td colspan="4" class="empty">Nothing refused yet. Every proposal so far was inside the owner's limits.</td></tr>`;
  $("foot").textContent = `Prompts: v1 ${pre.promptSha256.slice(0, 12)}…, v2 ${decisions.at(-1)?.prompts?.v2 ?? "…"} · rule k=${pre.rule.k}, re-centre ${pre.rule.trigger} · ${tests ? `${plural(tests, "labelled test")} in the log · ` : ""}updated ${new Date().toISOString().slice(0, 16)} UTC`;
}

function renderCard(d: DecisionMsg | undefined, results: Map<number, any>, proposeTx: Map<number, string>, scoreOf: (id: number) => number[] | null, scan: string, nextT: number) {
  const el = $("card");
  if (!d) {
    el.innerHTML = `<p class="lead">No decision yet. The first is at ${esc(when(nextT))}.</p>`;
    return;
  }
  const i = d.in ?? {};
  const pctS = (x: number | null | undefined) => (x === null || x === undefined ? "?" : `${x >= 0 ? "+" : ""}${x}%`);
  const saw = [
    `HBAR ${pctS(i.c4)} in 4 h and ${pctS(i.c24)} in 24 h`,
    i.vol !== undefined ? `hourly volatility ${(+i.vol).toFixed(2)}%` : null,
    i.vr !== undefined ? `volume ${i.vr}× its 24 h average` : null,
    i.pos !== null && i.pos !== undefined ? `price ${i.pos}% of the way through v2's range` : null,
    i.cost !== undefined ? `a move costs ${i.cost} bps` : null,
    i.fM !== undefined ? `expected fees in the next 4 h: ${i.fM} bps if it moves, ${i.fW} bps if it waits` : null,
  ].filter(Boolean);
  const r = results.get(d.id);
  const ptx = proposeTx.get(d.id);
  const leaderName = SAY[STRATEGIES[d.lead]] ?? String(d.lead);
  const vaultLine = d.tx?.hold
    ? `The vault already held ${esc(leaderName)}'s range, so it recorded a hold${ptx ? ` (<a href="${scan}/transaction/${ptx}">#${d.id}</a>)` : ""}.`
    : r?.type === "executed"
      ? `The vault proposed ${esc(leaderName)}'s range${ptx ? ` (<a href="${scan}/transaction/${ptx}">#${d.id}</a>)` : ""}, waited the 60-second delay, re-checked the owner's limits and moved the liquidity (<a href="${scan}/transaction/${r.etx}">execution</a>).`
      : r?.type === "refused"
        ? `The vault refused to move: ${esc(r.reason)}${r.etx ? ` (<a href="${scan}/transaction/${r.etx}">proof</a>)` : ""}.`
        : `The vault's proposal is <a href="${scan}/transaction/${ptx}">#${d.id}</a>.`;
  const sc = scoreOf(d.id);
  el.innerHTML =
    `<p class="when">Decided ${d.at ? esc(when(Date.parse(d.at) / 1000)) : ""}, on market data up to ${esc(when(d.w).split(",")[0])}. The money followed <b>${esc(leaderName)}</b>.</p>` +
    `<p class="saw"><span class="lead-in">The agents saw</span> ${esc(saw.join(" · "))}.</p>` +
    `<div class="quotes">${d.agents
      .map((a: any, j: number) => {
        const g = a.gain === null || a.gain === undefined ? null : +a.gain;
        const extra = a.id === "v2" && g !== null ? `<p class="note">Its estimate for the next 24 h: ${g < 0 ? `waiting beats moving by ${Math.abs(g).toFixed(0)} bps` : g > 0 ? `moving beats waiting by ${g.toFixed(0)} bps` : "moving and waiting come out even"}, after the cost of the move.</p>` : "";
        const fallbackSay = a.id === "v2" ? "so it did what the rule would do" : a.act === "move" ? "so it started on the rule's range" : "so it kept its range";
        const bad = a.ok === false ? `<p class="note">Answer not usable (${esc(a.err)}), ${fallbackSay}.</p>` : "";
        const followed = j === d.lead;
        return `<figure class="quote s-${esc(a.id)}${followed ? " followed" : ""}"><figcaption><b class="pname s-${esc(a.id)}">${esc(NAMES[a.id] ?? a.id)}</b><span class="stamp${followed ? " ok" : ""}">${followed ? "followed" : "not followed"}</span></figcaption><p class="act">${esc(choice(a))}</p>${
          a.why ? `<blockquote>${esc(a.why)}</blockquote>` : `<blockquote class="plain">${esc(HOW[a.id] ?? "")}</blockquote>`
        }${extra}${bad}${sc ? `<p class="note num">Scored ${bps(sc[j] / SCORE_UNIT)} bps for this window.</p>` : ""}</figure>`;
      })
      .join("")}</div>` +
    `<p class="outcome">${vaultLine}</p>` +
    `<p class="note">${sc ? "Scores are each strategy's own position over the 4-hour window, from public market data." : `Scores for this window are due by ${esc(when(scoreDue(d.w)))}. Next decision at ${esc(when(nextT))}.`}</p>`;
}

interface Hand {
  N: number; // windows summed
  M: number; // margin, bps
  P: number; // windows in a row
  challenger: number; // NO_CHALLENGER (255) when none
  streak: number;
}
const pipRow = (on: number, of: number, id: string) =>
  `<span class="pips" role="img" aria-label="${on} of ${of} windows in a row">${Array.from({ length: of }, (_, k) => `<i class="${k < on ? `on s-${id}` : ""}"></i>`).join("")}</span>`;

/** One meter per challenger: how far it is from taking the money, read live from the vault. */
function renderMeters(lead: number, sums: number[], n: number, scored: number, h: Hand, firstDue: number) {
  const el = $("arena-cards");
  const ids = STRATEGIES.slice(0, n);
  const span = Math.max(2 * h.M, ...sums.map((s) => Math.abs(s - sums[lead]) * 1.15));
  const pos = (d: number) => Math.max(0, Math.min(100, 50 + (d / span) * 50));
  el.innerHTML = ids
    .map((id, j) => {
      if (j === lead)
        return `<article class="meter holder s-${id}"><header><b class="pname s-${id}">${esc(NAMES[id])}</b><span class="stamp ok">holds the money</span></header>
        <p class="big num">${scored ? bps(sums[j]) : "0.00"}<small> basis points over the last ${h.N} rounds (100 = 1%)</small></p>
        <p class="note">${esc(HOW[id])} ${j === 0 ? "It holds the money first, as every new vault starts." : ""} It keeps the money on a tie.</p></article>`;
      const d = sums[j] - sums[lead];
      const on = h.challenger === j ? h.streak : 0;
      const ahead = d > h.M;
      const state = !scored
        ? `No round scored yet; the first score comes by ${esc(when(firstDue))}.`
        : `${d >= 0 ? `${(d / 100).toFixed(2)}% ahead of` : `${(-d / 100).toFixed(2)}% behind`} ${esc(SAY[ids[lead]])} over the last ${h.N} rounds. ${ahead ? `Past the 1% line: ${on} of ${h.P} rounds in a row.` : `Needs to be more than ${(h.M / 100).toFixed(0)}% ahead.`}`;
      return `<article class="meter s-${id}${ahead ? " threat" : ""}"><header><b class="pname s-${id}">${esc(NAMES[id])}</b><span class="stamp">challenger</span></header>
        <div class="track" role="img" aria-label="${esc(NAMES[id])}: ${scored ? `${d.toFixed(2)} bps against the holder` : "not scored yet"}; takeover needs more than ${h.M} bps, ${h.P} windows in a row">
          <span class="zero" style="left:50%"><em>level</em></span>
          <span class="line" style="left:${pos(h.M)}%"><em>takeover +${h.M}</em></span>
          <span class="dot s-${id}" style="left:${pos(scored ? d : 0)}%"></span>
        </div>
        <p class="meter-row">${pipRow(on, h.P, id)}<span class="num">${on} of ${h.P}</span></p>
        <p class="note">${state}</p>
        <p class="note dim">${esc(HOW[id])}</p></article>`;
    })
    .join("");
}

/** The evaluation bar beside the board: the strongest challenger against the holder. */
function renderEval(lead: number, sums: number[], n: number, scored: number, h: Hand) {
  const el = $("eval");
  const ids = STRATEGIES.slice(0, n);
  let best = -1;
  for (let j = 0; j < n; j++) if (j !== lead && (best < 0 || sums[j] > sums[best])) best = j;
  if (best < 0) return void (el.innerHTML = "");
  const d = scored ? sums[best] - sums[lead] : 0;
  const share = Math.max(3, Math.min(97, 50 + (d / (4 * h.M)) * 100)); // the takeover line sits at 75%
  const on = h.challenger === best ? h.streak : 0;
  $("face-chal").className = `face s-${ids[best]}`;
  // before any round is scored there is no challenger yet: say so instead of naming one arbitrarily
  $("clock-chal").textContent = scored ? NAMES[ids[best]] : "AIs";
  $("clock-chal-v").textContent = scored ? `${d >= 0 ? "+" : "−"}${Math.abs(d / 100).toFixed(2)}%` : "no score yet";
  $("clock-chal-c").textContent = scored
    ? `best AI vs holder · ${on} of ${h.P} rounds ahead by >1%`
    : `challenging · first score 17:00 UTC, 6 Dec`;
  el.innerHTML =
    `<span class="eval-name s-${ids[best]}">${esc(NAMES[ids[best]])}</span>` +
    `<div class="eval-bar${scored ? "" : " level"}" title="${esc(NAMES[ids[best]])} against ${esc(SAY[ids[lead]])}: ${d.toFixed(2)} bps over the last ${h.N} windows">` +
    `<span class="eval-top s-${ids[best]}" style="height:${share}%;--share:${share}%"></span><span class="eval-line"><em>takeover</em></span>` +
    `<span class="eval-val">${scored ? bps(d) : "level"}</span></div>` +
    `<span class="eval-name s-${ids[lead]} hold">${esc(NAMES[ids[lead]])}</span>` +
    `<span class="eval-cap">${on} of ${h.P}</span>`;
}

/** Every scored window as a tournament crosstable. */
function renderCrosstable(rows: [number, { bps: number[]; hold: number; tx: string }][], n: number, decisions: DecisionMsg[], scan: string, firstDue: number) {
  const el = $("xtable");
  if (!rows.length) {
    el.innerHTML = `<p class="empty">No round scored yet: this vault went live today. The first score lands at ${esc(when(firstDue))}; each round is scored about 5 hours after its decision, once the market data for it is complete.</p>`;
    return;
  }
  const show = rows.slice(-24);
  const ids = STRATEGIES.slice(0, n);
  const whenOf = (id: number) => {
    const d = decisions.find((x) => x.id === id);
    return d ? utc(d.at ? Date.parse(d.at) / 1000 : d.w).slice(6) : "";
  };
  const tot = (j: number) => show.reduce((a, [, s]) => a + (j < 0 ? s.hold : s.bps[j]), 0) / SCORE_UNIT;
  const head = `<tr><th>Player</th>${show.map(([id, s]) => `<th class="num"><a class="proof" href="${scan}/transaction/${s.tx}" title="decision #${id}, scored on-chain">#${id}</a><small>${esc(whenOf(id))}</small></th>`).join("")}<th class="num">Sum</th></tr>`;
  const row = (label: string, j: number, cls: string) =>
    `<tr class="${cls}"><th scope="row">${label}</th>${show
      .map(([, s]) => {
        const v = j < 0 ? s.hold : s.bps[j];
        const top = j >= 0 && v === Math.max(...s.bps.slice(0, n));
        return `<td class="num${top ? " best" : ""}">${bps(v / SCORE_UNIT)}${top ? '<span class="glyph">!</span>' : ""}</td>`;
      })
      .join("")}<td class="num sum">${bps(tot(j))}</td></tr>`;
  el.innerHTML = `<table class="xt"><thead>${head}</thead><tbody>${ids.map((id, j) => row(`<b class="pname s-${id}">${esc(NAMES[id])}</b>`, j, "")).join("")}${row("Just holding", -1, "ref")}</tbody></table>`;
}

/** The three registered tests as one forest plot: each comparison's mean and 95% interval against zero. */
let forestRows: { group: string; label: string; m: number; ci: number[]; s: string; tag?: string }[] = [];
function renderForest() {
  const svg = document.getElementById("forest") as unknown as SVGSVGElement | null;
  if (!svg || !forestRows.length) return;
  const W = Math.max(320, Math.round(svg.parentElement!.clientWidth));
  const narrow = W < 640;
  const LW = narrow ? 0 : 300; // label column
  const RW = narrow ? 0 : 170; // verdict column
  const rowH = narrow ? 66 : 30;
  const groups = [...new Set(forestRows.map((r) => r.group))];
  const H = 60 + forestRows.length * rowH + groups.length * 30;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.style.height = `${H}px`;
  const lo = Math.floor(Math.min(...forestRows.map((r) => r.ci[0])) / 5) * 5 - 2;
  const hi = Math.ceil(Math.max(...forestRows.map((r) => r.ci[1])) / 5) * 5 + 2;
  const x0 = LW + 12, x1 = W - RW - 12;
  const x = (v: number) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0);
  const out: string[] = [];
  for (let v = Math.ceil(lo / 5) * 5; v <= hi; v += 5) {
    out.push(`<line x1="${x(v)}" x2="${x(v)}" y1="22" y2="${H - 4}" class="fp-grid${v === 0 ? " zero" : ""}"/>`);
    out.push(`<text x="${x(v)}" y="14" class="fp-axis" text-anchor="middle">${v > 0 ? "+" : ""}${v}</text>`);
  }
  out.push(`<text x="${x(lo) + 2}" y="${H - 8}" class="fp-axis dim">← worse than the rule</text><text x="${x(hi) - 2}" y="${H - 8}" class="fp-axis dim" text-anchor="end">better →</text>`);
  let yy = 30;
  for (const g of groups) {
    yy += 22;
    out.push(`<text x="${narrow ? x0 : 0}" y="${yy}" class="fp-group">${esc(g)}</text>`);
    yy += 8;
    for (const r of forestRows.filter((q) => q.group === g)) {
      const cy = yy + (narrow ? 26 : rowH / 2);
      const v = verdict({ ci95: r.ci });
      if (narrow) {
        out.push(`<text x="${x0}" y="${cy - 13}" class="fp-label">${esc(r.label)}</text>`);
        out.push(`<text x="${x0}" y="${cy + 22}" class="fp-v ${v.split(" ")[0]}">${r.m > 0 ? "+" : ""}${r.m.toFixed(2)} · ${esc(v)}${r.tag ? `<tspan class="fp-tag"> · ${esc(r.tag)}</tspan>` : ""}</text>`);
      }
      else {
        out.push(`<text x="0" y="${cy + 4}" class="fp-label">${esc(r.label)}${r.tag ? `<tspan class="fp-tag"> ${esc(r.tag)}</tspan>` : ""}</text>`);
        out.push(`<text x="${W}" y="${cy + 4}" class="fp-v ${v.split(" ")[0]}" text-anchor="end">${r.m > 0 ? "+" : ""}${r.m.toFixed(2)} · ${esc(v)}</text>`);
      }
      out.push(`<line x1="${x(r.ci[0])}" x2="${x(r.ci[1])}" y1="${cy}" y2="${cy}" class="fp-ci s-${r.s}"/>`);
      out.push(`<line x1="${x(r.ci[0])}" x2="${x(r.ci[0])}" y1="${cy - 5}" y2="${cy + 5}" class="fp-ci s-${r.s}"/><line x1="${x(r.ci[1])}" x2="${x(r.ci[1])}" y1="${cy - 5}" y2="${cy + 5}" class="fp-ci s-${r.s}"/>`);
      out.push(`<rect x="${x(r.m) - 5}" y="${cy - 5}" width="10" height="10" class="fp-dot s-${r.s}"><title>${esc(r.label)}: ${r.m} bps per window (95% interval ${r.ci[0]} to ${r.ci[1]})</title></rect>`);
      yy += rowH;
    }
  }
  svg.innerHTML = out.join("");
}
window.addEventListener("resize", () => renderForest());

function initSmoothScroll() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const lenis = new Lenis({ lerp: 0.09 });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
}

function initEntranceAnimations() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  ScrollTrigger.create({
    trigger: "#arena",
    start: "top 82%",
    once: true,
    onEnter: () => {
      gsap.from(".meter", {
        opacity: 0,
        y: 22,
        duration: 0.55,
        stagger: 0.13,
        ease: "power2.out",
        clearProps: "all",
      });
    },
  });
  ScrollTrigger.create({
    trigger: "#scores",
    start: "top 85%",
    once: true,
    onEnter: () => {
      gsap.from("#xtable", { opacity: 0, y: 16, duration: 0.5, ease: "power2.out", clearProps: "all" });
    },
  });
  ScrollTrigger.create({
    trigger: "#playground",
    start: "top 80%",
    once: true,
    onEnter: () => {
      gsap.from(".pg-card", {
        opacity: 0,
        y: 24,
        scale: 0.97,
        duration: 0.5,
        stagger: 0.1,
        ease: "power2.out",
        clearProps: "all",
      });
    },
  });
}

/** Canvas 2D animated particle field for the hero background. */
function initHeroCanvas() {
  const canvas = document.getElementById("hero-canvas") as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let W = window.innerWidth;
  let H = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const resize = () => {
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  // strategy-coloured particles are rare; most are very dim neutrals
  const COLS = [
    "rgba(237,232,220,0.04)", "rgba(237,232,220,0.03)", "rgba(237,232,220,0.06)",
    "rgba(237,232,220,0.03)", "rgba(237,232,220,0.05)", "rgba(237,232,220,0.03)",
    "rgba(237,232,220,0.04)", "rgba(237,232,220,0.07)", "rgba(237,232,220,0.03)",
    "rgba(237,232,220,0.04)", "rgba(237,232,220,0.03)", "rgba(237,232,220,0.05)",
    "rgba(232,166,64,0.55)",  // rule amber
    "rgba(147,161,255,0.5)",  // v1 violet
    "rgba(69,211,179,0.5)",   // v2 teal
  ];

  interface P { x: number; y: number; r: number; vx: number; vy: number; c: string; }
  const count = Math.min(1600, Math.round(W * H / 1300));
  const pts: P[] = Array.from({ length: count }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: Math.random() * 1.4 + 0.3,
    vx: (Math.random() - 0.5) * 0.08,
    vy: (Math.random() - 0.5) * 0.06,
    c: COLS[Math.floor(Math.random() * COLS.length)],
  }));

  let raf = 0;
  const draw = () => {
    ctx.fillStyle = "#12110e";
    ctx.fillRect(0, 0, W, H);
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.c;
      ctx.fill();
      p.x += p.vx; p.y += p.vy;
      if (p.x < -4) p.x = W + 4; else if (p.x > W + 4) p.x = -4;
      if (p.y < -4) p.y = H + 4; else if (p.y > H + 4) p.y = -4;
    }
    raf = requestAnimationFrame(draw);
  };

  window.addEventListener("resize", () => {
    cancelAnimationFrame(raf);
    resize();
    for (const p of pts) {
      if (p.x > W) p.x = Math.random() * W;
      if (p.y > H) p.y = Math.random() * H;
    }
    raf = requestAnimationFrame(draw);
  }, { passive: true });

  draw();
}

/** Hero h1 lines + eyebrow entrance, then statement + kinetic scroll animations. */
function initCinematicAnimations() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // hero entrance
  const lines = document.querySelectorAll<HTMLElement>(".sh1-line");
  if (lines.length) {
    gsap.from(lines, { y: 50, opacity: 0, duration: 0.95, stagger: 0.12, ease: "power3.out", delay: 0.35, clearProps: "all" });
    gsap.from(".scene-eyebrow", { y: 15, opacity: 0, duration: 0.6, ease: "power2.out", delay: 0.2, clearProps: "all" });
    gsap.from(".hero-left .sub, .hero-left .actions", { y: 12, opacity: 0, duration: 0.7, stagger: 0.1, ease: "power2.out", delay: 0.75, clearProps: "all" });
    gsap.from(".hero-stats", { y: 20, opacity: 0, duration: 0.65, ease: "power2.out", delay: 0.6, clearProps: "all" });
  }

  // statement sections scroll-reveal
  document.querySelectorAll<HTMLElement>(".scene-statement").forEach((section) => {
    const h = section.querySelector<HTMLElement>(".scene-st-h");
    const p = section.querySelector<HTMLElement>(".scene-st-body");
    if (h) gsap.from(h, { scrollTrigger: { trigger: section, start: "top 78%", once: true }, y: 44, opacity: 0, duration: 1, ease: "power3.out", clearProps: "all" });
    if (p) gsap.from(p, { scrollTrigger: { trigger: section, start: "top 73%", once: true }, y: 20, opacity: 0, duration: 0.75, delay: 0.18, ease: "power2.out", clearProps: "all" });
  });

  // kinetic word sections scroll-reveal
  document.querySelectorAll<HTMLElement>(".scene-kinetic").forEach((section) => {
    const word = section.querySelector<HTMLElement>(".kinetic-word");
    const meta = section.querySelector<HTMLElement>(".kinetic-meta");
    if (meta) gsap.from(meta, { scrollTrigger: { trigger: section, start: "top 80%", once: true }, y: 18, opacity: 0, duration: 0.65, ease: "power2.out", clearProps: "all" });
    if (word) gsap.from(word, { scrollTrigger: { trigger: section, start: "top 72%", once: true }, y: 60, opacity: 0, duration: 1.1, delay: 0.08, ease: "power3.out", clearProps: "all" });
  });
}

/** Every decision as a coloured dot grid: amber = rule, violet = v1, teal = v2. */
function renderDecisionMatrix(decisions: DecisionMsg[]) {
  const el = document.getElementById("decision-matrix");
  if (!el || !decisions.length) return;
  const HEX: Record<string, string> = { rule: "#e8a640", v1: "#93a1ff", v2: "#45d3b3" };
  const W = 10, G = 3;
  const perRow = Math.min(Math.ceil(Math.sqrt(decisions.length * 2.8)), 60);
  const rows = Math.ceil(decisions.length / perRow);
  const svgW = perRow * (W + G) - G;
  const svgH = rows * (W + G) - G;
  let out = `<svg viewBox="0 0 ${svgW} ${svgH}" style="max-height:160px">`;
  for (let i = 0; i < decisions.length; i++) {
    const d = decisions[i];
    const col = i % perRow;
    const row = Math.floor(i / perRow);
    const id = STRATEGIES[d.lead];
    out += `<rect x="${col*(W+G)}" y="${row*(W+G)}" width="${W}" height="${W}" rx="2" fill="${HEX[id] ?? "#444"}"><title>#${d.id+1} · ${NAMES[id]}</title></rect>`;
  }
  out += "</svg>";
  el.innerHTML = out;
}

function initReveal() {
  const els = document.querySelectorAll<HTMLElement>(".reveal");
  if (!els.length) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    els.forEach(el => el.classList.add("revealed"));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        const delay = +(e.target as HTMLElement).dataset.delay! || 0;
        setTimeout(() => e.target.classList.add("revealed"), delay);
        io.unobserve(e.target);
      }
    });
  }, { threshold: 0.25 });
  els.forEach((el, i) => {
    el.dataset.delay = String(i * 160);
    io.observe(el);
  });
}

function renderBoard(lead: number, sums: number[], n: number, scored: number, changes: { from: number; to: number; tx: string }[], meta: any, result1: any, scan: string, h: Hand) {
  const ids = STRATEGIES.slice(0, n);
  const lost1 = result1 && result1.ci95[1] < 0;
  $("board-lead").textContent =
    `${SAY[ids[lead]][0].toUpperCase()}${SAY[ids[lead]].slice(1)} manages the money now. ` +
    (scored
      ? `The money has changed hands ${plural(changes.length, "time")}. An AI takes over only when it beats the holder by more than ${(h.M / 100).toFixed(0)}% over the last ${h.N} rounds, ${h.P} rounds in a row. A tie keeps the holder.`
      : `No round has been scored yet, so the rule keeps the money. An AI takes over only when it beats the holder by more than ${(h.M / 100).toFixed(0)}% over the last ${h.N} rounds, ${h.P} rounds in a row. A tie keeps the holder.`);
  ($("board").querySelector("tbody") as HTMLElement).innerHTML = ids
    .map((id, j) => {
      const m = meta?.[id] ?? {};
      const ident = [
        m.ens ? `<code>${esc(m.ens)}</code>` : null,
        m.erc8004 ? `<a href="${scan}/contract/${esc(m.registry)}">ERC-8004 #${esc(m.erc8004)}</a> on Hedera` : null,
      ].filter(Boolean);
      const how = HOW[id] + (id === "v1" && lost1 ? " It lost to the rule in test 1 (below)." : "");
      return `<tr class="${j === lead ? "leadrow" : ""}"><td><b class="pname s-${id}">${esc(NAMES[id])}</b>${j === lead ? ' <span class="tag">manages the money</span>' : ""}</td><td class="why">${esc(how)}</td><td class="num">${scored ? bps(sums[j]) : "–"}</td><td class="num">${scored}</td><td>${ident.join("<br>") || "–"}</td></tr>`;
    })
    .join("");
}

const HOUR = 3600;
/** "19:00 UTC, 00:30 your time", or just UTC when the visitor is on UTC. */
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
/** A window with data up to w is scored over the next 4 hourly candles, complete at w+4h; the scorer runs hourly. */
const scoreDue = (w: number) => w + 5 * HOUR;
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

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
    `<p class="lead">The agents read their limits from <b>${esc(ENS.name)}</b> (Sepolia, ENSv2) every window, and this page found the vault and the log from the same name. Each record has its own writer.</p>` +
    `<p class="mandate"><b>The mandate now:</b> ${esc(mandate)}.<small>Only the governed account may change it, after a 1-day time lock.</small></p>` +
    `<details class="fold dark"><summary>The ${rows.length} records on ${esc(ENS.name)}, and who may change each</summary><div class="scroll"><table><thead><tr><th>Record</th><th>Value</th><th>Who may change it</th></tr></thead><tbody>${rows
      .map(([k, v, w]) => `<tr><td><code>${esc(k)}</code></td><td class="why">${esc(v)}</td><td>${esc(w)}</td></tr>`)
      .join("")}</tbody></table></div></details>` +
    (txs.length
      ? `<details class="fold dark"><summary>Changes allowed and refused on-chain, with proof</summary><div class="scroll"><table><thead><tr><th>Action</th><th>What happened</th><th>Proof</th></tr></thead><tbody>${txs
          .filter(([k]) => /allowed|rejected|mandate/.test(k))
          .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="why">${esc(v.note)}</td><td><a class="proof" href="${ES}${esc(v.hash)}">${esc(String(v.hash).slice(0, 10))}…</a></td></tr>`)
          .join("")}</tbody></table></div></details>`
      : "");
}

// ---------------------------------------------------------------- replay of real disagreements

const USD = (tick: number) => 1 / (1.0001 ** tick / 100); // mainnet pool 9: dec1 - dec0 = 2
function parseChoice(x: string): { act: "move" | "keep"; lo?: number; hi?: number } {
  const m = /^move (-?\d+)\.\.(-?\d+)$/.exec(x);
  return m ? { act: "move", lo: +m[1], hi: +m[2] } : { act: "keep" };
}
const said = (c: { act: string; lo?: number; hi?: number }) => (c.act === "move" ? `moved to a ±${((1.0001 ** ((c.hi! - c.lo!) / 2) - 1) * 100).toFixed(1)}% band` : "kept its band");

function renderReplayWindows(data: { model: string; total: number; aiWins: number; windows: any[] }) {
  const ws = data.windows;
  let k = ws.length - 1; // start on the most recent one, not a chosen one
  $("rw-lead").textContent = `Real windows from test 1, where v1 (${data.model}) and the rule chose differently: ${ws.length} of ${data.total}. v1 did better in ${data.aiWins} of them. Same simulated $50 position as the test; each result is that strategy's return over the next 4 hours.`;
  const show = () => {
    const w = ws[k];
    const ai = parseChoice(w.ai);
    const rule = parseChoice(w.rule);
    const diff = w.aiBps - w.ruleBps;
    const verdict = Math.abs(diff) < 0.05 ? "Same result for both." : diff > 0 ? `v1 did better, by ${diff.toFixed(1)} bps.` : `The rule did better, by ${(-diff).toFixed(1)} bps.`;
    $("rw").innerHTML =
      `<div class="rw-top"><p class="when">Window starting ${esc(new Date(w.t * 1000).toISOString().slice(0, 16).replace("T", " "))} UTC · ${k + 1} of ${ws.length}</p>` +
      `<div class="rw-nav"><button type="button" id="rw-prev"${k === 0 ? " disabled" : ""}>Earlier</button><button type="button" id="rw-next"${k === ws.length - 1 ? " disabled" : ""}>Later</button></div></div>` +
      `<div class="quotes two"><div class="quote s-rule"><p class="label"><b class="pname s-rule">Rule</b></p><p class="act">${esc(said(rule))}</p><p class="rw-bps ${w.ruleBps >= w.aiBps ? "win" : ""}">${bps(w.ruleBps)} bps in the next 4 h</p></div>` +
      `<div class="quote s-v1"><p class="label"><b class="pname s-v1">v1</b></p><p class="act">${esc(said(ai))}</p><blockquote>${esc(w.why)}</blockquote><p class="rw-bps ${w.aiBps > w.ruleBps ? "win" : ""}">${bps(w.aiBps)} bps in the next 4 h</p></div></div>` +
      `<svg class="rw-chart" viewBox="0 0 1000 170" role="img" aria-label="HBAR price around this window, with the range each side moved to"></svg>` +
      `<p class="outcome">${esc(verdict)}</p>`;
    drawWindow($("rw").querySelector("svg") as unknown as SVGSVGElement, w, ai, rule);
    ($("rw-prev") as HTMLButtonElement).onclick = () => (k = Math.max(0, k - 1), show());
    ($("rw-next") as HTMLButtonElement).onclick = () => (k = Math.min(ws.length - 1, k + 1), show());
  };
  show();
}

function drawWindow(svg: SVGSVGElement, w: any, ai: any, rule: any) {
  const p: [number, number][] = w.path;
  if (p.length < 2) return;
  const W = Math.max(320, Math.round(svg.parentElement!.clientWidth - 36)), H = W < 600 ? 150 : 170, L = 8, R = W < 600 ? 64 : 96, T = 12, B = 24;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); // coordinates match the rendered width, so text keeps its CSS size
  const bands = [ai, rule].filter((c) => c.act === "move").map((c) => [USD(c.hi), USD(c.lo)]);
  let lo = Math.min(...p.map((x) => x[1]));
  let hi = Math.max(...p.map((x) => x[1]));
  for (const [a, b] of bands) (lo = Math.min(lo, Math.max(a, lo * 0.9))), (hi = Math.max(hi, Math.min(b, hi * 1.1)));
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;
  const x = (t: number) => L + ((t - p[0][0]) / (p.at(-1)![0] - p[0][0])) * (W - L - R);
  const y = (v: number) => Math.max(T, Math.min(H - B, T + (1 - (v - lo) / (hi - lo)) * (H - T - B)));
  const el: string[] = [];
  el.push(`<rect x="${x(w.t)}" y="${T}" width="${W - R - x(w.t)}" height="${H - T - B}" class="rw-scored"/>`);
  el.push(`<text x="${W - R - 4}" y="${T - 6}" class="mk-axis" text-anchor="end">the 4 scored hours</text>`);
  [ai, rule].forEach((c, j) => {
    if (c.act !== "move") return;
    // a higher tick is a higher pool price, which is a LOWER HBAR price in USD
    const top = y(USD(c.lo)), bot = y(USD(c.hi));
    el.push(`<rect x="${x(w.t)}" y="${top}" width="${W - R - x(w.t)}" height="${Math.max(2, bot - top)}" class="rw-band s-${j === 0 ? "v1" : "rule"}"/>`);
    el.push(`<text x="${x(w.t) + 4}" y="${j === 0 ? top + 16 : bot - 8}" class="mk-band">${j === 0 ? "v1's new range" : "the rule's new range"}</text>`);
  });
  el.push(`<line x1="${x(w.t)}" x2="${x(w.t)}" y1="${T}" y2="${H - B}" class="mk-dec"/>`);
  el.push(`<path d="${p.map((q, i) => `${i ? "L" : "M"}${x(q[0]).toFixed(1)},${y(q[1]).toFixed(1)}`).join("")}" class="mk-line"/>`);
  el.push(`<text x="${x(w.t)}" y="${H - 6}" class="mk-axis" text-anchor="middle">decision</text>`);
  el.push(`<text x="${W - R + 6}" y="${y(p.at(-1)![1]) + 4}" class="mk-axis">$${p.at(-1)![1].toFixed(4)}</text>`);
  svg.innerHTML = el.join("");
}

/** Each agent's own ENS name, read live through the Universal Resolver. */
async function renderAgentNames(meta: Record<string, any>) {
  const ids = Object.keys(meta);
  if (!ids.length) return;
  const pub = sepoliaClient();
  const recs = await Promise.all(ids.map((id) => readRecords(pub, meta[id].ens, ["trikal.score", "trikal.strategy"]).catch(() => ({}) as Record<string, string>)));
  let box = document.getElementById("agent-names");
  if (!box) {
    box = document.createElement("div");
    box.id = "agent-names";
    $("ens").after(box);
  }
  box.innerHTML =
    `<p class="lead">Each agent is a resolver-only subname of ${esc(ENS.name)}, linked (ENSIP-25) to its ERC-8004 identity on Hedera testnet. Its score record is written after every window by its own score writer, which only the governed account can call, for the scorer.</p>` +
    `<div class="scroll"><table><thead><tr><th>Name</th><th>ERC-8004 on Hedera</th><th>trikal.score (live from ENS)</th></tr></thead><tbody>${ids
      .map((id, j) => `<tr><td><code>${esc(meta[id].ens)}</code></td><td>#${esc(meta[id].erc8004)}</td><td class="why">${esc(recs[j]["trikal.score"] || "not written yet")}</td></tr>`)
      .join("")}</tbody></table></div>`;
}

const COLS = ["strategy", "return bps", "fees $", "costs $", "moves", "time in range"];
function table(id: string, rows: any[]) {
  ($(id).querySelector("thead") as HTMLElement).innerHTML = `<tr>${COLS.map((c, i) => `<th class="${i ? "num" : ""}">${esc(c)}</th>`).join("")}</tr>`;
  ($(id).querySelector("tbody") as HTMLElement).innerHTML = rows.map((r: any) => `<tr>${COLS.map((c, i) => `<td class="${i ? "num" : ""}">${esc(r[c] ?? "")}</td>`).join("")}</tr>`).join("");
}
const verdict = (c: { ci95: number[] }) => (c.ci95[0] > 0 ? "better" : c.ci95[1] < 0 ? "worse" : "no clear difference");

function renderReplay(pre: any, base: any[], result: any, vault: any) {
  $("rep-lead").textContent =
    `Before the AI ran, the rule's setting was picked as the best of ${pre.trainTable.length} on ${pre.trainSpan[0].slice(0, 10)} to ${pre.trainSpan[1].slice(0, 10)}, and the prompt's hash was committed. ` +
    `The AI and that rule are compared on ${pre.testSpan[0].slice(0, 10)} to ${pre.testSpan[1].slice(0, 10)}, which neither was tuned on. Simulated $${pre.simulator.capitalUsd} position on real hourly volume of the mainnet pool.`;
  table("rep", result ? [...(vault ? [vault.table[0]] : []), ...result.table] : base);
  $("rep-note").textContent = result
    ? `${verdict(result) === "worse" ? "v1 lost to the rule." : verdict(result) === "better" ? "v1 beat the rule." : "No clear winner."} v1 minus rule per 4-hour window: ${result.meanDiffBpsPerWindow} bps (95% interval ${result.ci95[0]} to ${result.ci95[1]}) over ${result.testWindows} windows. They disagreed ${result.disagreementsCount} times; v1 did better in ${result.aiWinsDisagreements}.` +
      (vault
        ? ` A vault that hands the money to the rule whenever v1 trails over its last 6 windows finished ${vault.vaultMinusRule.meanBpsPerWindow} bps per window behind the rule (95% interval ${vault.vaultMinusRule.ci95[0]} to ${vault.vaultMinusRule.ci95[1]}) and ${vault.vaultMinusAi.meanBpsPerWindow} ahead of v1 alone. That replay was not registered in advance; its handover setting was.`
        : "")
    : "No AI result yet.";
}

function renderReplay2(pre: any, r: any) {
  if (!pre) {
    $("rep2-lead").textContent = "Not registered yet.";
    return;
  }
  $("rep2-lead").textContent =
    `Registered ${pre.registeredAt.slice(0, 16).replace("T", " ")} UTC, before any model call: the v2 prompt's hash, the data file's hash, the win rule and the arena's handover rule. ` +
    `Test span ${pre.testSpan[0].slice(0, 10)} to ${pre.testSpan[1].slice(0, 10)}: 90 days just before any data either version had seen. Same rule setting and simulator as test 1, not re-tuned. v2's design came from studying v1's losses in test 1, which is why it is tested here.`;
  if (!r) {
    $("rep2-note").textContent = "Not finished yet. The first run stopped when the free model quota ran out; it resumes from the saved answers on a second host of the same model. The result goes here, whatever it is.";
    return;
  }
  $("rep2-wrap").hidden = false;
  table("rep2", r.table);
  const parts = [`v2 minus rule: ${r.v2MinusRule.meanBpsPerWindow} bps per window (95% interval ${r.v2MinusRule.ci95[0]} to ${r.v2MinusRule.ci95[1]}), ${verdict(r.v2MinusRule)}, over ${r.windows} windows.`];
  if (typeof r.v1MinusRule === "object") parts.push(`v1 minus rule: ${r.v1MinusRule.meanBpsPerWindow} (${r.v1MinusRule.ci95[0]} to ${r.v1MinusRule.ci95[1]}), ${verdict(r.v1MinusRule)}.`);
  if (typeof r.arena === "object")
    parts.push(
      `The arena (the vault follows the best recent record): ${r.arena.arenaMinusRule.meanBpsPerWindow} bps per window against the rule (${r.arena.arenaMinusRule.ci95[0]} to ${r.arena.arenaMinusRule.ci95[1]}), ${verdict(r.arena.arenaMinusRule)}; windows led: ${Object.entries(r.arena.windowsLedBy)
        .map(([k, v]) => `${k} ${v}`)
        .join(", ")}.`,
    );
  $("rep2-note").textContent = parts.join(" ");
}

function renderReplay3(pre: any, r: any) {
  const h = r.handover;
  $("rep3-lead").textContent =
    `Test 2 showed the first arena lost to the rule by switching leaders on noise (136 changes). The fix: a challenger takes the money only when its sum over the last ${h.N} windows beats the leader's by more than ${h.M} bps, ${h.P} scored windows in a row. ` +
    `Tuned on test 2's span only, registered ${String(pre.registeredAt ?? "").slice(0, 16).replace("T", " ")} UTC before any model call, with the rule "deploy unless the whole interval against the rule is below zero". Test span ${r.testSpan[0].slice(0, 10)} to ${r.testSpan[1].slice(0, 10)}.`;
  $("rep3-wrap").hidden = false;
  table("rep3", r.table);
  const a = r.arenaMinusRule;
  $("rep3-note").textContent =
    `Fixed arena minus rule: ${a.meanBpsPerWindow} bps per window (95% interval ${a.ci95[0]} to ${a.ci95[1]}), ${verdict(a)}; leader changes fell from ${r.test2HandoverMinusRule.leaderChanges} to ${r.arena.leaderChanges}. ` +
    `The old handover on the same days: ${r.test2HandoverMinusRule.meanBpsPerWindow} (${r.test2HandoverMinusRule.ci95[0]} to ${r.test2HandoverMinusRule.ci95[1]}), ${verdict(r.test2HandoverMinusRule)}. ` +
    `v2 minus rule: ${r.v2MinusRule.meanBpsPerWindow} (${r.v2MinusRule.ci95[0]} to ${r.v2MinusRule.ci95[1]}), ${verdict(r.v2MinusRule)}; v1: ${r.v1MinusRule.meanBpsPerWindow} (${r.v1MinusRule.ci95[0]} to ${r.v1MinusRule.ci95[1]}), ${verdict(r.v1MinusRule)}. ` +
    `${r.deploy ? "The registered rule said deploy, so the fixed arena is the live vault since 2026-12-06." : "The registered rule said do not deploy."} Every strategy still lost to simply holding.`;
}


// ---------------------------------------------------------------- playground game
// Real windows where the AI and the rule chose differently: pick the winner, see the outcome.

function initGame(data: { model: string; total: number; aiWins: number; windows: any[] }) {
  const game = document.getElementById("pg-game");
  if (!game) return;
  document.getElementById("pg-loading")?.remove();
  (game as HTMLElement).hidden = false;

  const ws = data.windows;
  let k = ws.length - 1;
  let wins = 0, played = 0;

  const g = (id: string) => document.getElementById(id)!;

  const show = () => {
    const w = ws[k];
    const ai = parseChoice(w.ai);
    const rule = parseChoice(w.rule);
    (g("pg-pick-rule") as HTMLButtonElement).disabled = false;
    (g("pg-pick-v1") as HTMLButtonElement).disabled = false;
    g("pg-pick-rule").className = "pg-card s-rule";
    g("pg-pick-v1").className = "pg-card s-v1";
    g("pg-when").textContent = new Date(w.t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
    g("pg-action-rule").textContent = said(rule);
    g("pg-action-v1").textContent = said(ai);
    (g("pg-outcome-rule") as HTMLElement).hidden = true;
    (g("pg-outcome-v1") as HTMLElement).hidden = true;
    (g("pg-reveal") as HTMLElement).hidden = true;
    (g("pg-prev") as HTMLButtonElement).disabled = k === 0;
    (g("pg-next") as HTMLButtonElement).disabled = k === ws.length - 1;
    g("pg-idx").textContent = `${k + 1} / ${ws.length}`;
    const chart = g("pg-chart");
    if (chart) chart.innerHTML = "";
  };

  const reveal = (choice: "rule" | "v1") => {
    const w = ws[k];
    played++;
    const won = choice === "rule" ? w.ruleBps >= w.aiBps : w.aiBps > w.ruleBps;
    if (won) wins++;
    g("pg-score").textContent = `${wins} of ${played}`;
    const orEl = g("pg-outcome-rule");
    const ovEl = g("pg-outcome-v1");
    orEl.textContent = `${bps(w.ruleBps)} bps`;
    ovEl.textContent = `${bps(w.aiBps)} bps`;
    (orEl as HTMLElement).hidden = false;
    (ovEl as HTMLElement).hidden = false;
    orEl.className = `pg-outcome${w.ruleBps >= w.aiBps ? " win" : ""}`;
    ovEl.className = `pg-outcome${w.aiBps > w.ruleBps ? " win" : ""}`;
    g("pg-pick-rule").className = `pg-card s-rule${choice === "rule" ? " picked" : ""}${w.ruleBps >= w.aiBps ? " winner" : ""}`;
    g("pg-pick-v1").className = `pg-card s-v1${choice === "v1" ? " picked" : ""}${w.aiBps > w.ruleBps ? " winner" : ""}`;
    (g("pg-pick-rule") as HTMLButtonElement).disabled = true;
    (g("pg-pick-v1") as HTMLButtonElement).disabled = true;

    const diff = w.aiBps - w.ruleBps;
    const ruleWon = w.ruleBps >= w.aiBps;
    const winner = Math.abs(diff) < 0.05 ? "tie" : ruleWon ? "Rule" : "v1";
    const revealEl = g("pg-reveal");
    revealEl.innerHTML =
      `<span class="pg-verdict-line ${won ? "ok" : "miss"}">${won ? "Correct." : "Wrong."} ${winner === "tie" ? "It was a tie." : `${winner} won by ${Math.abs(diff).toFixed(1)} bps.`}</span>` +
      (w.why ? `<p class="pg-why"><b class="pname s-v1">v1 said</b> "${esc(w.why.slice(0, 240))}${w.why.length > 240 ? "…" : ""}"</p>` : "") +
      `<svg class="rw-chart" id="pg-chart" viewBox="0 0 1000 170" role="img" aria-label="HBAR price around this window"></svg>`;
    (revealEl as HTMLElement).hidden = false;
    const svgEl = document.getElementById("pg-chart") as unknown as SVGSVGElement | null;
    if (svgEl) drawWindow(svgEl, w, parseChoice(w.ai), parseChoice(w.rule));
  };

  g("pg-pick-rule").addEventListener("click", () => reveal("rule"));
  g("pg-pick-v1").addEventListener("click", () => reveal("v1"));
  g("pg-prev").addEventListener("click", () => { k = Math.max(0, k - 1); show(); });
  g("pg-next").addEventListener("click", () => { k = Math.min(ws.length - 1, k + 1); show(); });

  show();
}

// ---------------------------------------------------------------- try it yourself
// Three hands-on tools, all read-only: a proposal checked by the live vault contract, a tamper test
// on the decision log's hash chain, and trikal's MCP endpoint.
interface TryCtx {
  mirror: string;
  vault: string;
  scan: string;
  msgs: { body: string; json: any }[];
  ruleLo: number | null;
  ruleHi: number | null;
}
let tryCtx: TryCtx | null = null;
let tryWired = false;
const CHECKS: [string, number][] = [
  ["Is this player the one holding the money?", 10],
  ["Is the band valid?", 2],
  ["Is it wide enough?", 3],
  ["Is it narrow enough?", 4],
  ["While the rule holds the money, is it the rule's own band?", 8],
];
const pctOfHalf = (ticks: number) => (1.0001 ** ticks - 1) * 100;
const PLAIN_REASON: Record<number, string> = {
  10: "only the player holding the money can move it",
  2: "that band is not valid",
  3: "the band is too narrow",
  4: "the band is too wide",
  8: "while the rule holds the money, only the rule's own band is allowed",
};

function setupTry(ctx: TryCtx) {
  tryCtx = ctx;
  const rule = ctx.ruleLo !== null && ctx.ruleHi !== null ? pctOfHalf((ctx.ruleHi - ctx.ruleLo) / 2) : null;
  $("pp-rule").textContent = rule === null ? "not set yet" : `±${rule.toFixed(1)}%`;
  ($("pp-go") as HTMLButtonElement).disabled = false;
  ($("pp-own") as HTMLButtonElement).disabled = rule === null;
  if (!$("pp-out").dataset.used) $("pp-out").innerHTML = `<p class="note">Pick a player and a width, then ask.</p>`;
  const k0 = pickTamper(ctx.msgs);
  if (k0 >= 0 && !$("tp-out").dataset.used) {
    $("tp-msg").innerHTML = decisionText(ctx.msgs[k0].json);
    ($("tp-go") as HTMLButtonElement).disabled = false;
  }
  if (tryWired) return;
  tryWired = true;

  const range = $("pp-range") as HTMLInputElement;
  const showW = () => ($("pp-w").textContent = `±${(+range.value).toFixed(1)}%`);
  range.addEventListener("input", showW);
  let own = false;
  range.addEventListener("input", () => (own = false));
  $("pp-own").addEventListener("click", () => {
    own = true;
    (document.querySelector('input[name="who"][value="0"]') as HTMLInputElement).checked = true;
    if (rule !== null) range.value = String(Math.min(15, Math.max(0.2, +pctOfHalf(((tryCtx!.ruleHi ?? 0) - (tryCtx!.ruleLo ?? 0)) / 2).toFixed(1))));
    showW();
    ask();
  });
  $("pp-go").addEventListener("click", () => ask());

  async function ask() {
    const c = tryCtx!;
    const out = $("pp-out");
    out.dataset.used = "1";
    out.innerHTML = `<p class="note">Asking the vault on Hedera testnet…</p>`;
    try {
      const who = Number((document.querySelector('input[name="who"]:checked') as HTMLInputElement).value);
      const [tickR, spR] = await Promise.all([call(c.mirror, c.vault, "currentTick"), call(c.mirror, c.vault, "tickSpacing")]);
      const tick = Number(tickR[0]);
      const sp = Number(spR[0]);
      let lower: number, upper: number;
      if (own && c.ruleLo !== null && c.ruleHi !== null) [lower, upper] = [c.ruleLo, c.ruleHi];
      else {
        // the width snaps to the pool's tick grid, so very narrow ranges stay narrow
        const width = Math.max(sp, Math.round((2 * Math.log(1 + +range.value / 100)) / Math.log(1.0001) / sp) * sp);
        const mid = Math.round(tick / sp) * sp;
        lower = mid - Math.floor(width / 2 / sp) * sp;
        upper = lower + width;
      }
      const code = Number((await call(c.mirror, c.vault, "checkStatic", [who, lower, upper, c.ruleLo ?? lower, c.ruleHi ?? upper]))[0]);
      const failAt = CHECKS.findIndex(([, r]) => r === code);
      const ok = code === 0;
      const name = NAMES[STRATEGIES[who]];
      out.innerHTML =
        `<p class="verdict-line ${ok ? "ok" : "no"}">${ok ? `Allowed. The vault would accept ${esc(name)}'s band.` : `Refused: ${esc(PLAIN_REASON[code] ?? REASONS[code] ?? `reason ${code}`)}.`}</p>` +
        `<p class="note">You asked: ${esc(name)} wants a ±${pctOfHalf((upper - lower) / 2).toFixed(2)}% band around today's price.</p>` +
        `<ol class="checks">${CHECKS.map(([q], i) => `<li class="${ok || i < failAt ? "pass" : i === failAt ? "fail" : "skip"}">${esc(q)}</li>`).join("")}</ol>` +
        `<p class="note dim">For the curious: the live contract answered <code>checkStatic(${who}, ${lower}, ${upper}, ${c.ruleLo ?? lower}, ${c.ruleHi ?? upper})</code> = ${code}, a read-only call to <a href="${c.scan}/contract/${esc(c.vault)}" target="_blank" rel="noopener">the vault</a>. At execution, after a 60-second delay, it also checks that the price is inside the range, the cooldown and the daily cap.</p>`;
    } catch (e: any) {
      out.innerHTML = `<p class="verdict-line no">The Hedera mirror node did not answer (${esc(e.message)}). Try again in a moment.</p>`;
    }
  }

  // tamper: change one digit in the first message and re-check the chain
  let tampered: string | null = null;
  $("tp-go").addEventListener("click", () => {
    const c = tryCtx!;
    const k = pickTamper(c.msgs);
    const body = c.msgs[k].body;
    // change one letter of an agent's stated reason if there is one, else the first digit
    const w = body.indexOf('"why":"');
    const j = w >= 0 ? w + 7 + body.slice(w + 7).search(/[a-z]/) : body.search(/\d/);
    const ch = body[j];
    tampered = /\d/.test(ch) ? body.slice(0, j) + ((+ch + 1) % 10) + body.slice(j + 1) : body.slice(0, j) + (ch === "x" ? "y" : "x") + body.slice(j + 1);
    const real = sha256(toUtf8Bytes(body)).slice(2);
    const fake = sha256(toUtf8Bytes(tampered)).slice(2);
    const expected = c.msgs[k + 1].json?.prev;
    $("tp-msg").innerHTML = decisionText(JSON.parse(tampered), c.msgs[k].json);
    $("tp-out").dataset.used = "1";
    $("tp-out").innerHTML =
      `<p class="verdict-line no">Caught! The next record no longer matches.</p>` +
      `<p class="note">You changed one letter in a reason above (highlighted): “${esc(ch)}” became “${esc(tampered[j])}”.</p>` +
      `<ol class="checks"><li class="pass">The real record has the fingerprint <code>${real.slice(0, 16)}…</code></li>` +
      `<li class="fail">Your edited record has the fingerprint <code>${fake.slice(0, 16)}…</code></li>` +
      `<li class="pass">The next record was sealed with the real fingerprint, <code>${String(expected).slice(0, 16)}…</code>, so the change is exposed</li></ol>` +
      `<p class="note dim">This check runs on every record each time the page loads. (Technically: each message in the Hedera log carries the SHA-256 hash of the one before it, and the vault stores each move's reason hash too.)</p>`;
    ($("tp-undo") as HTMLButtonElement).disabled = false;
    ($("tp-go") as HTMLButtonElement).disabled = true;
  });
  $("tp-undo").addEventListener("click", () => {
    tampered = null;
    $("tp-msg").innerHTML = decisionText(tryCtx!.msgs[pickTamper(tryCtx!.msgs)].json);
    $("tp-out").innerHTML = `<p class="verdict-line ok">Restored. Everything matches again.</p>`;
    ($("tp-undo") as HTMLButtonElement).disabled = true;
    ($("tp-go") as HTMLButtonElement).disabled = false;
  });

  // MCP: the same endpoint AI clients use, same origin as this page
  document.querySelectorAll<HTMLButtonElement>("#try [data-tool]").forEach((b) =>
    b.addEventListener("click", async () => {
      const out = $("mcp-out");
      document.querySelectorAll("#try [data-tool]").forEach((x) => x.classList.toggle("ghost", x !== b));
      out.innerHTML = `<p class="note">Asking trikal…</p>`;
      try {
        const r = await fetch("/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: b.dataset.tool, arguments: JSON.parse(b.dataset.args ?? "{}") } }),
        });
        const j = await r.json();
        const txt = j.result?.content?.[0]?.text ?? JSON.stringify(j.error ?? j, null, 1);
        out.innerHTML = j.error ? `<p>trikal could not answer: ${esc(j.error.message ?? "unknown error")}</p>` : mcpText(b.dataset.tool!, txt);
      } catch (e: any) {
        out.innerHTML = `<p>trikal did not answer (${esc(e.message)}). Try again in a moment.</p>`;
      }
    }),
  );
}

// ---- plain-English rendering of log records and MCP replies (no raw JSON on the page)
const VERB: Record<string, string> = { move: "set a new price band", keep: "stayed put", wait: "waited" };
const bandPct = (lo: number, hi: number) => `±${pctOfHalf((hi - lo) / 2).toFixed(1)}%`;
const RESULT: Record<string, string> = { executed: "and the move went through", refused: "but the vault refused the move", held: "and nothing needed to move" };
/** One player's choice as a sentence; `mark` highlights one character of the reason. */
const PLAIN_ERR: Record<string, string> = { "keep with no position open": "it wanted to stay put, but there was nothing to keep yet" };
function choiceLine(id: string, act: string, lo: number | null, hi: number | null, why: string, mark = -1, err: string | null = null) {
  const band = act === "move" && lo !== null && hi !== null && hi > lo ? ` (a ${bandPct(lo, hi)} band)` : "";
  const fell = err ? `${esc(PLAIN_ERR[err] ?? `its own choice could not be used (${err})`)}, so it ` : "";
  const reason = mark >= 0 ? esc(why.slice(0, mark)) + `<mark>${esc(why[mark])}</mark>` + esc(why.slice(mark + 1)) : esc(why);
  return `<li><b class="s-${id}">${esc(NAMES[id] ?? id)}</b>: ${fell}${esc(VERB[act] ?? act)}${band}.<q>${reason}</q></li>`;
}
/** A decision record from the log, as English. `orig` lets an edited copy show which letter changed. */
function decisionText(j: any, orig?: any) {
  if (!j || j.type !== "decision") return `<p class="note">A ${esc(j?.type ?? "log")} record.</p>`;
  const t = new Date((j.w ?? Date.parse(j.at) / 1000) * 1000);
  const rows = (j.agents ?? []).map((a: any, i: number) => {
    const ow = orig?.agents?.[i]?.why ?? a.why;
    let m = -1;
    if (ow !== a.why) for (let k = 0; k < a.why.length; k++) if (a.why[k] !== ow[k]) { m = k; break; }
    return choiceLine(a.id, a.act, a.lo ?? null, a.hi ?? null, String(a.why ?? ""), m, a.ok === false ? a.err : null);
  });
  return `<p class="said-h">Round starting ${esc(when(t.getTime() / 1000))} · the money was with ${esc(SAY[STRATEGIES[j.lead]] ?? "the rule")}</p><ul class="said-list">${rows.join("")}</ul>`;
}
function mcpText(tool: string, txt: string): string {
  let j: any;
  try {
    j = JSON.parse(txt);
  } catch {
    return `<p>${esc(txt)}</p>`;
  }
  if (tool === "who_manages_the_money") {
    const sums = Object.entries(j.recent_sums_bps ?? {}).map(([k, v]) => `${esc(NAMES[k] ?? k)} ${(Number(v) / 100).toFixed(2)}%`).join(", ");
    const ch = j.challenge_in_progress;
    return `<p class="said-big"><b class="s-${esc(j.manages_the_money)}">${esc(NAMES[j.manages_the_money] ?? j.manages_the_money)}</b> manages the money right now.</p>
      <p>Rounds scored so far: ${j.windows_scored}. Result over the last ${j.windows_counted} rounds: ${sums}.</p>
      <p>${ch ? `${esc(NAMES[ch.challenger] ?? ch.challenger)} is challenging: ahead by more than 1% for ${ch.windows_in_a_row} round${ch.windows_in_a_row === 1 ? "" : "s"} in a row (3 needed).` : "No AI is challenging right now."} An AI takes over only by beating the holder by more than 1% over the last ${j.windows_counted} rounds, three rounds in a row.</p>
      <p class="note dim">trikal found its own vault and log through the name ${esc(j.found_through ?? "trikal.eth")}.</p>`;
  }
  if (tool === "latest_decisions") {
    const d = (Array.isArray(j) ? j : [j])[0];
    if (!d) return `<p>No decision yet.</p>`;
    const t = new Date(d.window_start_utc);
    const res = RESULT[d.vault_result] ?? `(${esc(d.vault_result)})`;
    return `<p class="said-h">Decision ${d.decision + 1} · round starting ${esc(when(t.getTime() / 1000))}</p>
      <ul class="said-list">${(d.choices ?? []).map((c: any) => choiceLine(c.strategy, c.action, c.range?.[0] ?? null, c.range?.[1] ?? null, String(c.why ?? ""))).join("")}</ul>
      <p>The vault followed <b class="s-${esc(d.vault_followed)}">${esc(SAY[d.vault_followed] ?? d.vault_followed)}</b>, ${res}.</p>`;
  }
  if (tool === "agents") {
    return `<ul class="said-list">${(j.agents ?? [])
      .map((a: any) => {
        const id = String(a.name).split(".")[0];
        const m = /score=(-?[\d.]+)bps over the last (\d+) windows; ([^;]+);.*at=(\S+)/.exec(a.score ?? "");
        const at = m ? Date.parse(m[4].replace(/Z$/, ":00Z")) : NaN;
        const start = Date.parse(tryCtx?.msgs[0]?.json?.at ?? "");
        const old = at < start;
        const score = m
          ? `Score on its name: ${(+m[1] / 100).toFixed(2)}% over ${m[2]} rounds${old ? ", from the first arena, retired today; the new vault's first score replaces it" : ""}.`
          : esc(a.score ?? "");
        return `<li><b class="s-${esc(id)}">${esc(a.name)}</b> ${esc(HOW[id] ?? "")}<br><span class="note">${score} <a href="${esc(a.registration)}" target="_blank" rel="noopener">Its ID card</a>.</span></li>`;
      })
      .join("")}</ul>`;
  }
  return `<p>${esc(txt)}</p>`;
}

/** The first decision message that has a successor (so its edit is detectable); else the first message. */
function pickTamper(msgs: { json: any }[]) {
  const k = msgs.findIndex((m, i) => m.json?.type === "decision" && i < msgs.length - 1);
  return k >= 0 ? k : msgs.length > 1 ? 0 : -1;
}

let lastSeen: number | null = null;
let replayStarted = false;
initHeroCanvas();
initSmoothScroll();
initReveal();
initEntranceAnimations();
initCinematicAnimations();
startMarket($("market"), () => nextDecision());
// keep the page live: re-read the log, the vault and the scores every 3 minutes; after a failed read
// (the public testnet mirror node sometimes answers 500 or 503), try again in 30 seconds
let retry: number | undefined;
const load = () =>
  main()
    .then(() => $("where").classList.remove("down"))
    .catch((e) => {
      const msg = `The Hedera mirror node did not answer (${/\b[45]\d\d\b/.exec(e.message)?.[0] ?? e.message}), so nothing could be checked this time. Trying again in 30 seconds.`;
      if (!$("verify").classList.contains("ok")) {
        $("verify").className = "verify";
        $("verify").textContent = msg;
        $("verify-mini").className = "mini-verify";
        $("verify-mini").textContent = "The Hedera mirror node is not answering; retrying in 30 seconds.";
      }
      $("where").textContent = msg;
      clearTimeout(retry);
      retry = window.setTimeout(load, 30_000);
    });
load();
setInterval(load, 180_000);
