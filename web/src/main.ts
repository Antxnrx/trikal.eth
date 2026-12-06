// The live page. No server: it reads the Hedera mirror node, SaucerSwap's API and trikal.eth from
// the browser, and recomputes every on-chain score with the same code the scorer uses.
import { Interface, sha256, toUtf8Bytes } from "ethers";
import { topicMessages, decisionsFrom, scoreWindows, proposalsFrom, checkProposals, REASONS, SCORE_UNIT, STRATEGIES, type DecisionMsg, type OnchainProposal } from "../../agent/src/scoring.js";
import { recentCandles } from "../../agent/src/market.js";
import vaultAbi from "./vault-abi.json";
import { ENS, readRecords, sepoliaClient } from "../../agent/src/ensread.js";
import { startMarket, setArena, rangesFrom, type Marker } from "./live.js";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

gsap.registerPlugin(ScrollTrigger);

const MIRRORS: Record<string, string> = { testnet: "https://testnet.mirrornode.hedera.com", mainnet: "https://mainnet.mirrornode.hedera.com" };
const HASHSCAN: Record<string, string> = { testnet: "https://hashscan.io/testnet", mainnet: "https://hashscan.io/mainnet" };
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const bps = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(2);
const utc = (t: number) => new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ");
const iface = new Interface(vaultAbi as any);
const NAMES: Record<string, string> = { rule: "Rule", v1: "v1", v2: "v2" };
const STRAT_HEX: Record<string, string> = { rule: "#E09217", v1: "#A46FF3", v2: "#26C5AE" };
const SAY: Record<string, string> = { rule: "the rule", v1: "v1", v2: "v2" }; // inside a sentence
const HOW: Record<string, string> = {
  rule: "Re-centres when the price leaves its range. Width from recent volatility. No AI.",
  v1: "An AI picks its own range every window: how wide, and where to centre it.",
  v2: "An AI decides only when to re-centre. The rule decides the range.",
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
  if (a.act !== "move") return a.id === "v2" ? "waited" : "kept its range";
  // from the range actually chosen (after snapping to the pool's tick spacing), so all three compare
  const hw = a.lo !== null && a.hi !== null ? (1.0001 ** ((a.hi - a.lo) / 2) - 1) * 100 : a.hw > 0 ? a.hw : null;
  return `moved to a ${hw ? `±${(+hw).toFixed(1)}% ` : ""}range`;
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
  renderReplay(pre, await json("data/baselines.json"), result1, await json("data/vault-replay.json").catch(() => null));
  const has = (f: string) => (fallback.files ?? []).includes(f);
  renderReplay2(has("preregistration-v2.json") ? await json("data/preregistration-v2.json") : null, has("result-v2.json") ? await json("data/result-v2.json") : null);
  if (has("result-v3.json")) renderReplay3(await json("data/preregistration-v3.json"), await json("data/result-v3.json"));
  const agentsMeta = has("agents.json") ? await json("data/agents.json") : {};
  renderAgentNames(agentsMeta).catch(() => {});
  if (has("replay-windows.json") && !replayStarted) {
    replayStarted = true;
    renderReplayWindows(await json("data/replay-windows.json"));
  }

  if (!cfg.vault) {
    $("where").textContent = "The vault is not deployed yet.";
    return;
  }
  // the vault links come from trikal.eth too: nothing on the page is hard-coded
  document.querySelectorAll<HTMLAnchorElement>("a.vault-link").forEach((a) => (a.href = `${scan}/contract/${cfg.vault}`));
  $("where").innerHTML = `Live on Hedera ${esc(net)}. Vault <a href="${scan}/contract/${esc(cfg.vault)}">${esc(cfg.vault.slice(0, 6))}…${esc(cfg.vault.slice(-4))}</a>, decision log <a href="${scan}/topic/${esc(cfg.topicId)}">HCS ${esc(cfg.topicId)}</a>${cfg.ens ? `, both found through <b>${esc(cfg.ens)}</b>` : ""}. Market data: SaucerSwap V2 USDC/HBAR, mainnet.`;

  const [msgs, logs, leadR, sumsR, pol, nR] = await Promise.all([
    topicMessages({ mirror }, cfg.topicId),
    vaultLogs(mirror, cfg.vault),
    call(mirror, cfg.vault, "leader"),
    call(mirror, cfg.vault, "recentSums"),
    call(mirror, cfg.vault, "policy"),
    call(mirror, cfg.vault, "strategyCount"),
  ]);
  const lead = Number(leadR[0]);
  const nStrat = Number(nR[0]);
  const sums = (sumsR[0] as bigint[]).slice(0, nStrat).map((x) => Number(x) / SCORE_UNIT);
  $("nwin").textContent = String(Number(pol.scoreWindows ?? 6));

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
      `the ${plural(msgs.length, "message")} in the decision log form an unbroken hash chain`,
      onchain.size === 1 ? "the one proposal in the vault matches its log entry" : `all ${onchain.size} proposals in the vault match their log entries`,
      settled.size
        ? `every strategy's score in ${settled.size === 1 ? "the one scored window" : `all ${settled.size} scored windows`} matches the recomputation from market data`
        : `there is no score to recompute yet${firstW ? `; the first is due by ${when(scoreDue(firstW))}` : ""}`,
    ];
    $("verify").className = `verify ${ok ? "ok" : "bad"}`;
    $("verify").textContent = ok
      ? `Checked in your browser just now: ${parts[0]}, ${parts[1]}, and ${parts[2]}.`
      : `Mismatch: ${[breaks && `${breaks} breaks in the log's hash chain`, chk.problems.length && chk.problems.join("; "), bad && `${bad} scored windows differ from the recomputation`].filter(Boolean).join("; ")}.`;
  } catch (e: any) {
    $("verify").className = "verify bad";
    $("verify").textContent = `Could not recompute: ${e.message}`;
  }
  const scoreOf = (id: number) => settled.get(id)?.bps ?? null;

  renderCard(decisions.at(-1), results, proposeTx, scoreOf, scan, nextT);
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
    return { t: d.at ? Date.parse(d.at) / 1000 : d.w, kind, label: `${d.agents.map((a: any) => `${NAMES[a.id]} ${choice(a)}`).join("; ")}. ${what}.` };
  });
  setArena(rangesFrom(decisions), STRATEGIES[lead], markers);
  renderBoard(lead, sums, nStrat, settled.size, leaderChanges, agentsMeta, result1, scan);
  renderArenaCards(lead, sums, nStrat, settled.size, agentsMeta);
  renderDecisionMatrix(decisions);
  requestAnimationFrame(() => animateStrategyRows());

  // Hero pills — dynamic update
  const pillLeader = document.getElementById("pill-leader");
  const pillRefused = document.getElementById("pill-refused");
  const pillWindows = document.getElementById("pill-windows");
  if (pillLeader) {
    const leadId = STRATEGIES[lead];
    pillLeader.textContent = NAMES[leadId] ?? "—";
    pillLeader.className = `stat-num-lg ${leadId}`;
  }
  if (pillRefused) pillRefused.textContent = String(refused.length);
  if (pillWindows && pillWindows.textContent === "—") {
    const counter = { n: 0 };
    gsap.to(counter, { n: decisions.length, duration: 1.8, ease: "power2.out", onUpdate: () => { pillWindows.textContent = String(Math.round(counter.n)); } });
  } else if (pillWindows) {
    pillWindows.textContent = String(decisions.length);
  }

  // every decision
  ($("all").querySelector("tbody") as HTMLElement).innerHTML = decisions.length
    ? [...decisions]
        .reverse()
        .map((d) => {
          const r = results.get(d.id);
          const out = d.tx?.hold ? "held the leader's range" : r ? (r.type === "executed" ? "moved" : `refused (${esc(r.reason)})`) : (byId.get(d.id)?.out ?? "");
          const sc = scoreOf(d.id);
          const best = sc ? Math.max(...sc) : null;
          const tx = proposeTx.get(d.id);
          return `<tr><td class="num">${d.at ? utc(Date.parse(d.at) / 1000) : utc(d.w)}</td><td>${esc(NAMES[STRATEGIES[d.lead]] ?? d.lead)}</td>${d.agents
            .map((a: any) => `<td title="${esc(a.why)}">${esc(choice(a))}</td>`)
            .join("")}<td>${tx ? `<a class="proof" href="${scan}/transaction/${tx}">#${d.id}</a> ` : ""}${esc(out)}</td><td class="num">${
            sc ? sc.map((x) => `<span class="${x === best ? "win" : ""}">${bps(x / SCORE_UNIT)}</span>`).join(" / ") : `due by ${esc(when(scoreDue(d.w)).split(",")[0])}`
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
    `<p class="saw"><span class="label">What the agents saw</span>${esc(saw.join(" · "))}</p>` +
    `<div class="agents">${d.agents
      .map((a: any, j: number) => {
        const g = a.gain === null || a.gain === undefined ? null : +a.gain;
        const extra = a.id === "v2" && g !== null ? `<p class="note">Its estimate for the next 24 h: ${g < 0 ? `waiting beats moving by ${Math.abs(g).toFixed(0)} bps` : g > 0 ? `moving beats waiting by ${g.toFixed(0)} bps` : "moving and waiting come out even"}, after the cost of the move.</p>` : "";
        const fallbackSay = a.id === "v2" ? "so it did what the rule would do" : a.act === "move" ? "so it started on the rule's range" : "so it kept its range";
        const bad = a.ok === false ? `<p class="note">Answer not usable (${esc(a.err)}), ${fallbackSay}.</p>` : "";
        return `<div class="agent${j === d.lead ? " leader" : ""}"><p class="label">${esc(NAMES[a.id] ?? a.id)}${j === d.lead ? ' <span class="tag">manages the money</span>' : ""}</p><p class="act">${esc(choice(a))}</p>${
          a.why ? `<blockquote>${esc(a.why)}</blockquote>` : ""
        }${extra}${bad}${sc ? `<p class="note">Scored ${bps(sc[j] / SCORE_UNIT)} bps for this window.</p>` : ""}</div>`;
      })
      .join("")}</div>` +
    `<p class="outcome">${vaultLine}</p>` +
    `<p class="note">${sc ? "Scores are each strategy's own position over the 4-hour window, from public market data." : `Scores for this window are due by ${esc(when(scoreDue(d.w)))}. Next decision at ${esc(when(nextT))}.`}</p>`;
}

function isoSceneSVG(heights: number[], activeIdx: number, color: string): string {
  const W = 280, H = 140;
  const TW = 20, TH = 10, UH = 28, DZ = 0.5;
  // Centre the 3-bar group midpoint at W/2
  const OX = W / 2 - (1.5 - DZ / 2) * TW;
  const OY = H - 30;

  const isoX = (wx: number, wz: number) => OX + (wx - wz) * TW;
  const isoY = (wx: number, wy: number, wz: number) => OY + (wx + wz) * TH - wy * UH;
  const pt = (wx: number, wy: number, wz: number) =>
    `${isoX(wx, wz).toFixed(1)},${isoY(wx, wy, wz).toFixed(1)}`;

  const poly = (pts: string[], fill: string, fo: number, stroke: string, so: number, sw = 0.8) =>
    `<polygon points="${pts.join(" ")}" fill="${fill}" fill-opacity="${fo.toFixed(2)}" `
    + `stroke="${stroke}" stroke-width="${sw}" stroke-opacity="${so.toFixed(2)}"/>`;

  let defs = `<defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%">`
    + `<feGaussianBlur stdDeviation="5" result="blur"/>`
    + `<feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>`
    + `</filter></defs>`;

  let scene = "";

  // Dot grid
  for (let gx = -1; gx <= 5; gx++) {
    for (let gz = -1; gz <= 2; gz++) {
      const sx = isoX(gx, gz), sy = isoY(gx, 0, gz);
      if (sx > -6 && sx < W + 6 && sy > 0 && sy < H + 6)
        scene += `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="1.4" fill="#fff" fill-opacity="0.1"/>`;
    }
  }

  // Bars back-to-front (gx=0 furthest, gx=2 nearest in ISO perspective)
  for (let idx = 0; idx < heights.length; idx++) {
    const gx = idx, gz = 0, h = Math.max(heights[idx], 0.4);
    const isActive = idx === activeIdx;
    const c = isActive ? color : "#ffffff";

    if (isActive) {
      // Floor glow ellipse under active bar
      const cx = (isoX(gx, gz) + isoX(gx + 1, gz + DZ)) / 2;
      const cy = isoY(gx + 0.5, 0, gz + DZ / 2);
      scene += `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="28" ry="7" `
        + `fill="${c}" fill-opacity="0.18" filter="url(#glow)"/>`;
    }

    // Side face (x=gx+1 edge, z varies 0→DZ)
    scene += poly(
      [pt(gx+1,0,gz), pt(gx+1,0,gz+DZ), pt(gx+1,h,gz+DZ), pt(gx+1,h,gz)],
      c, isActive ? 0.36 : 0.04, c, isActive ? 0.72 : 0.20
    );
    // Front face (z=gz edge, x varies gx→gx+1)
    scene += poly(
      [pt(gx,0,gz), pt(gx+1,0,gz), pt(gx+1,h,gz), pt(gx,h,gz)],
      c, isActive ? 0.55 : 0.06, c, isActive ? 0.76 : 0.22
    );
    // Top face — brightest
    scene += poly(
      [pt(gx,h,gz), pt(gx+1,h,gz), pt(gx+1,h,gz+DZ), pt(gx,h,gz+DZ)],
      c, isActive ? 0.85 : 0.10, c, isActive ? 0.90 : 0.25
    );
  }

  // Labels below each bar
  const LBLS = ["R", "V1", "V2"];
  for (let idx = 0; idx < heights.length; idx++) {
    const lx = isoX(idx + 0.5, DZ / 2);
    const ly = isoY(idx + 0.5, -0.15, DZ / 2);
    if (ly < H)
      scene += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="8" `
        + `fill="${idx === activeIdx ? color : "#fff"}" fill-opacity="${idx === activeIdx ? 0.80 : 0.25}" `
        + `font-family="IBM Plex Mono,monospace" font-weight="500" letter-spacing="0.08em">${LBLS[idx]}</text>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" `
    + `xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="width:100%;height:100%">${defs}${scene}</svg>`;
}

function renderArenaCards(lead: number, sums: number[], n: number, scored: number, meta: any) {
  const el = document.getElementById("arena-cards");
  if (!el) return;
  const ids = STRATEGIES.slice(0, n);
  const maxAbs = Math.max(Math.abs(Math.min(...sums)), Math.abs(Math.max(...sums)), 10);

  const minS = Math.min(...sums.slice(0, n));
  const maxS = Math.max(...sums.slice(0, n));
  const scoreRange = Math.max(maxS - minS, 0.001);
  const isoHeights = sums.slice(0, n).map(s => 0.6 + ((s - minS) / scoreRange) * 3.2);

  el.innerHTML = ids.map((id, j) => {
    const m = meta?.[id] ?? {};
    const isLead = j === lead;
    const sum = sums[j] ?? 0;
    const fillPct = Math.min(94, Math.max(6, 50 + (sum / maxAbs) * 44));
    const scoreText = scored ? bps(sum) + " bps" : "—";
    const isoSvg = scored ? isoSceneSVG(isoHeights, j, STRAT_HEX[id]) : isoSceneSVG([2, 2, 2], j, STRAT_HEX[id]);
    return `<div class="strategy-row strategy-${id}${isLead ? " competitor-lead" : ""}">
      <div class="strat-info">
        ${isLead ? `<div class="strat-leads-badge"><span class="live-dot"></span> leads</div>` : ""}
        <p class="strat-tag">${esc(NAMES[id])}</p>
        <p class="strat-desc">${esc(HOW[id])}</p>
        <div class="strat-score-line">
          <span class="strat-score">${esc(scoreText)}</span>
          ${scored ? '<span class="strat-score-label">cumulative bps</span>' : ""}
        </div>
        <div class="strat-bar-wrap"><div class="strat-bar-fill" style="width:${fillPct}%"></div></div>
        ${m.ens ? `<span class="strat-ens">${esc(m.ens)}</span>` : ""}
      </div>
      <div class="strat-vis">${isoSvg}</div>
    </div>`;
  }).join("");
}

function renderDecisionMatrix(decisions: any[]) {
  const el = document.getElementById("decision-matrix");
  if (!el || !decisions.length) return;
  const DOT = 8, GAP = 3;
  const COLS = Math.min(Math.round(Math.sqrt(decisions.length * 4)), 56);
  const ROWS = Math.ceil(decisions.length / COLS);
  const W = COLS * (DOT + GAP) - GAP;
  const H = ROWS * (DOT + GAP) - GAP;
  const rects = decisions.map((d, i) => {
    const id = STRATEGIES[d.lead] ?? "rule";
    const fill = STRAT_HEX[id] ?? "rgba(242,239,232,0.15)";
    const cx = (i % COLS) * (DOT + GAP);
    const cy = Math.floor(i / COLS) * (DOT + GAP);
    return `<rect x="${cx}" y="${cy}" width="${DOT}" height="${DOT}" rx="1.5" fill="${fill}" opacity="0.78"/>`;
  }).join("");
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="width:100%;height:auto">${rects}</svg>`;
}

function initReveal() {
  const els = document.querySelectorAll<HTMLElement>(".reveal");
  if (!els.length) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    els.forEach(el => el.classList.add("revealed"));
    return;
  }
  els.forEach((el, i) => {
    gsap.set(el, { opacity: 0, y: 22 });
    ScrollTrigger.create({
      trigger: el,
      start: "top 88%",
      onEnter: () => gsap.to(el, { opacity: 1, y: 0, duration: 0.7, delay: i * 0.12, ease: "power2.out" }),
      once: true,
    });
  });
}

function initSmoothScroll() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const lenis = new Lenis({ lerp: 0.09 });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
}

function initScrollStory() {
  const story = document.querySelector<HTMLElement>(".scroll-story");
  if (!story) return;
  const panels = Array.from(story.querySelectorAll<HTMLElement>(".ss-panel"));
  if (!panels.length) return;

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    gsap.set(panels[0], { opacity: 1, y: 0 });
    panels[0].classList.add("active");
    return;
  }

  // Initial state: first panel visible, rest hidden
  gsap.set(panels[0], { opacity: 1, y: 0 });
  gsap.set(panels.slice(1), { opacity: 0, y: 28 });
  panels[0].classList.add("active");

  let currentIdx = 0;

  ScrollTrigger.create({
    trigger: story,
    start: "top top",
    end: "bottom bottom",
    onUpdate: (self) => {
      const idx = Math.min(panels.length - 1, Math.floor(self.progress * panels.length));
      if (idx === currentIdx) return;
      const dir = idx > currentIdx ? 1 : -1;
      const prev = panels[currentIdx];
      const next = panels[idx];
      gsap.to(prev, { opacity: 0, y: -24 * dir, duration: 0.38, ease: "power2.in",
        onComplete: () => prev.classList.remove("active") });
      gsap.fromTo(next, { opacity: 0, y: 28 * dir }, { opacity: 1, y: 0, duration: 0.55, ease: "power2.out" });
      next.classList.add("active");
      currentIdx = idx;
    },
  });
}

function animateStrategyRows() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll<HTMLElement>(".strategy-row:not(.sr-anim)").forEach((row) => {
    row.classList.add("sr-anim");
    const info = row.querySelector<HTMLElement>(".strat-info");
    const vis = row.querySelector<HTMLElement>(".strat-vis");
    const bar = row.querySelector<HTMLElement>(".strat-bar-fill");
    const targetW = bar?.style.width ?? "0%";

    gsap.set(info, { opacity: 0, y: 24 });
    gsap.set(vis, { opacity: 0, y: 24 });
    if (bar) bar.style.width = "0%";

    ScrollTrigger.create({
      trigger: row,
      start: "top 82%",
      onEnter: () => {
        gsap.to(info, { opacity: 1, y: 0, duration: 0.65, ease: "power2.out" });
        gsap.to(vis, { opacity: 1, y: 0, duration: 0.65, delay: 0.12, ease: "power2.out" });
        if (bar) gsap.to(bar, { width: targetW, duration: 1.1, delay: 0.3, ease: "power3.out" });
      },
      once: true,
    });
  });
  ScrollTrigger.refresh();
}

function renderBoard(lead: number, sums: number[], n: number, scored: number, changes: { from: number; to: number; tx: string }[], meta: any, result1: any, scan: string) {
  const ids = STRATEGIES.slice(0, n);
  const lost1 = result1 && result1.ci95[1] < 0;
  $("board-lead").textContent =
    `${SAY[ids[lead]][0].toUpperCase()}${SAY[ids[lead]].slice(1)} manages the money now. ` +
    (scored
      ? `Control has changed hands ${plural(changes.length, "time")}. An AI takes over only with a strictly better sum than the current leader.`
      : "No window is scored yet, so the rule keeps the money: an AI takes over only by beating it on scored windows.");
  ($("board").querySelector("tbody") as HTMLElement).innerHTML = ids
    .map((id, j) => {
      const m = meta?.[id] ?? {};
      const ident = [
        m.ens ? `<code>${esc(m.ens)}</code>` : null,
        m.erc8004 ? `<a href="${scan}/contract/${esc(m.registry)}">ERC-8004 #${esc(m.erc8004)}</a> on Hedera` : null,
      ].filter(Boolean);
      const how = HOW[id] + (id === "v1" && lost1 ? " It lost to the rule in test 1 (below)." : "");
      return `<tr class="${j === lead ? "leadrow" : ""}"><td><b>${esc(NAMES[id])}</b>${j === lead ? ' <span class="tag">manages the money</span>' : ""}</td><td class="why">${esc(how)}</td><td class="num">${scored ? bps(sums[j]) : "–"}</td><td class="num">${scored}</td><td>${ident.join("<br>") || "–"}</td></tr>`;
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

// ---------------------------------------------------------------- replay of real disagreements

const USD = (tick: number) => 1 / (1.0001 ** tick / 100); // mainnet pool 9: dec1 - dec0 = 2
function parseChoice(x: string): { act: "move" | "keep"; lo?: number; hi?: number } {
  const m = /^move (-?\d+)\.\.(-?\d+)$/.exec(x);
  return m ? { act: "move", lo: +m[1], hi: +m[2] } : { act: "keep" };
}
const said = (c: { act: string; lo?: number; hi?: number }) => (c.act === "move" ? `moved to a ±${((1.0001 ** ((c.hi! - c.lo!) / 2) - 1) * 100).toFixed(1)}% range` : "kept its range");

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
      `<div class="rw-nav"><button type="button" id="rw-prev"${k === 0 ? " disabled" : ""}>‹ Earlier</button><button type="button" id="rw-next"${k === ws.length - 1 ? " disabled" : ""}>Later ›</button></div></div>` +
      `<div class="agents two"><div class="agent"><p class="label">Rule</p><p class="act">${esc(said(rule))}</p><p class="rw-bps ${w.ruleBps >= w.aiBps ? "win" : ""}">${bps(w.ruleBps)} bps in the next 4 h</p></div>` +
      `<div class="agent"><p class="label">v1</p><p class="act">${esc(said(ai))}</p><blockquote>${esc(w.why)}</blockquote><p class="rw-bps ${w.aiBps > w.ruleBps ? "win" : ""}">${bps(w.aiBps)} bps in the next 4 h</p></div></div>` +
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
  el.push(`<text x="${W - R - 4}" y="${T + 13}" class="mk-axis" text-anchor="end">the 4 scored hours</text>`);
  [ai, rule].forEach((c, j) => {
    if (c.act !== "move") return;
    // a higher tick is a higher pool price, which is a LOWER HBAR price in USD
    const top = y(USD(c.lo)), bot = y(USD(c.hi));
    el.push(`<rect x="${x(w.t)}" y="${top}" width="${W - R - x(w.t)}" height="${Math.max(2, bot - top)}" fill="${j === 0 ? "#A46FF3" : "#E09217"}" fill-opacity="0.13" stroke="${j === 0 ? "#A46FF3" : "#E09217"}" stroke-opacity=".6" stroke-dasharray="3 3"/>`);
    el.push(`<text x="${x(w.t) + 4}" y="${j === 0 ? bot - 5 : top + 13}" class="mk-band">${j === 0 ? "v1's new range" : "the rule's new range"}</text>`);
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
    `<h3>One name per agent</h3><p class="lead">Each agent is a resolver-only subname of ${esc(ENS.name)}, linked (ENSIP-25) to its ERC-8004 identity on Hedera testnet. Its score record is written after every window by its own score writer, which only the governed account can call, for the scorer.</p>` +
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

let lastSeen: number | null = null;
let replayStarted = false;
initSmoothScroll();
initReveal();
initScrollStory();
startMarket($("market"), () => nextDecision());
main().catch((e) => {
  $("where").textContent = `Could not load live state: ${e.message}`;
});
// keep the page live: re-read the log, the vault and the scores every 3 minutes
setInterval(() => main().catch(() => {}), 180_000);
