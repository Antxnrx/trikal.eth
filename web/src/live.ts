// The live market panel: HBAR's price on mainnet SaucerSwap pool 9 (5-minute candles, last 24 h,
// refreshed every minute), the range the vault holds for the leader, each strategy's current range,
// and every decision on the timeline. Hand-written SVG; no chart library.
import { MAINNET_USDC_HBAR as M, tickToPrice } from "../../agent/src/lp.js";

const API = "https://api.saucerswap.finance/v2/pools/conversionRates/9";
const COLORS: Record<string, string> = { rule: "#E09217", v1: "#A46FF3", v2: "#26C5AE" }; // dark-surface palette matching CSS --rule/--v1/--v2
const LABEL: Record<string, string> = { rule: "Rule", v1: "v1", v2: "v2" };
// The chart's coordinates match its rendered width, so text stays at its CSS size on any screen.
let W = 960;
let H = 300;
let PAD = { l: 12, r: 150, t: 22, b: 28 };
function size(svg: SVGSVGElement) {
  W = Math.max(320, Math.round(svg.parentElement!.clientWidth - 12));
  H = W < 600 ? 240 : 300;
  PAD = { l: 8, r: W < 600 ? 116 : 150, t: 22, b: 28 };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
}
const NS = "http://www.w3.org/2000/svg";
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Pt {
  t: number; // candle end, s
  usd: number; // HBAR in USD
}
export interface AgentRange {
  id: string;
  lo: number; // USD
  hi: number; // USD
}
export interface Marker {
  t: number; // decision time, s
  label: string; // e.g. "held the rule's range"
  kind: "moved" | "held" | "refused" | "pending";
}

const usdOfTick = (tick: number) => 1 / tickToPrice(tick, M);
/** Each strategy's current range, in USD, from the logged decisions (the last range it moved to). */
export function rangesFrom(decisions: any[]): AgentRange[] {
  const out = new Map<string, AgentRange>();
  for (const d of decisions)
    for (const a of d.agents ?? [])
      if (a.act === "move" && a.lo !== null && a.hi !== null) out.set(a.id, { id: a.id, lo: usdOfTick(a.hi), hi: usdOfTick(a.lo) });
  return ["rule", "v1", "v2"].map((id) => out.get(id)).filter(Boolean) as AgentRange[];
}

let points: Pt[] = [];
let ranges: AgentRange[] = [];
let leader = "rule";
let markers: Marker[] = [];
let nextAt = 0;
let fetchedAt = 0;
let root: HTMLElement;

export function startMarket(el: HTMLElement, nextDecision: () => number) {
  root = el;
  nextAt = nextDecision();
  const tick = async () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      const r = await fetch(`${API}?from=${now - 86400}&to=${now}&interval=FIVEMIN`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const rows: any[] = await r.json();
      points = rows.filter((x) => x.close > 0).map((x) => ({ t: x.timestampSeconds, usd: 1 / x.close }));
      fetchedAt = Date.now();
      draw();
    } catch (e: any) {
      (root.querySelector(".mk-status") as HTMLElement).textContent = `Could not load the market: ${e.message}`;
    }
  };
  tick();
  setInterval(tick, 60_000);
  let rs: number | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(rs);
    rs = window.setTimeout(() => points.length && draw(), 150);
  });
  setInterval(() => {
    if (Date.now() / 1000 > nextAt) nextAt = nextDecision();
    clock();
  }, 1000);
}

export function setArena(r: AgentRange[], lead: string, m: Marker[]) {
  ranges = r;
  leader = lead;
  markers = m;
  if (points.length) draw();
}

function clock() {
  const left = Math.max(0, Math.round(nextAt - Date.now() / 1000));
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  const cd = root.querySelector(".mk-next b");
  if (cd) cd.textContent = `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  const ago = root.querySelector(".mk-ago");
  if (ago && fetchedAt) ago.textContent = `price updated ${Math.round((Date.now() - fetchedAt) / 1000)} s ago`;
}

const fmt = (x: number) => `$${x.toFixed(5)}`;
const timeLabel = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function draw() {
  if (points.length < 2) {
    (root.querySelector(".mk-status") as HTMLElement).textContent = "SaucerSwap returned no recent prices; retrying every minute.";
    return;
  }
  const last = points.at(-1)!;
  const first = points[0];
  const chg = (last.usd / first.usd - 1) * 100;
  (root.querySelector(".mk-price") as HTMLElement).textContent = fmt(last.usd);
  const c = root.querySelector(".mk-chg") as HTMLElement;
  c.textContent = `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}% in 24 h`;
  (root.querySelector(".mk-status") as HTMLElement).textContent = "";

  // y range: the price, widened to show the leader's range if it is near
  const lead = ranges.find((r) => r.id === leader);
  let lo = Math.min(...points.map((p) => p.usd));
  let hi = Math.max(...points.map((p) => p.usd));
  for (const r of ranges) {
    lo = Math.min(lo, Math.max(r.lo, lo * 0.85));
    hi = Math.max(hi, Math.min(r.hi, hi * 1.15));
  }
  const padY = (hi - lo) * 0.06;
  lo -= padY;
  hi += padY;
  const x = (t: number) => PAD.l + ((t - first.t) / (last.t - first.t)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const clampY = (v: number) => Math.max(PAD.t, Math.min(H - PAD.b, y(v)));

  const svg = root.querySelector("svg.mk-chart") as SVGSVGElement;
  size(svg);
  svg.innerHTML = "";
  const add = (tag: string, attrs: Record<string, string | number>, parent: Element = svg) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    parent.appendChild(e);
    return e;
  };

  // recessive grid with price labels
  for (let k = 0; k <= 3; k++) {
    const v = lo + ((hi - lo) * k) / 3;
    add("line", { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), class: "mk-grid" });
    add("text", { x: W - PAD.r + 6, y: y(v) + 4, class: "mk-axis" }).textContent = fmt(v);
  }
  const step = W < 600 ? 28800 : 14400;
  for (let t = Math.ceil(first.t / step) * step; t <= last.t; t += step) add("text", { x: x(t), y: H - 8, class: "mk-axis", "text-anchor": "middle" }).textContent = timeLabel(t);

  // the vault's range: the leader's
  if (lead) {
    const top = clampY(lead.hi);
    const bot = clampY(lead.lo);
    add("rect", { x: PAD.l, y: top, width: W - PAD.l - PAD.r, height: Math.max(1, bot - top), fill: COLORS[lead.id], "fill-opacity": 0.08 });
    for (const v of [lead.hi, lead.lo]) if (v > lo && v < hi) add("line", { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), stroke: COLORS[lead.id], "stroke-width": 1, "stroke-dasharray": "4 4", "stroke-opacity": 0.7 });
    add("text", { x: PAD.l + 6, y: top + 14, class: "mk-band" }).textContent = `the vault's range, set by ${leader === "rule" ? "the rule" : leader}${lead.hi > hi ? " (top edge above the chart)" : ""}`;
  }

  // each strategy's current range, as a bracket on the right
  ranges.forEach((r, j) => {
    const bx = W - PAD.r + (W < 600 ? 66 : 76) + j * (W < 600 ? 17 : 24);
    const top = clampY(r.hi);
    const bot = clampY(r.lo);
    add("rect", { x: bx, y: top, width: 6, height: Math.max(4, bot - top), rx: 3, fill: COLORS[r.id], class: "mk-bracket" });
    add("text", { x: bx + 3, y: PAD.t - 4, class: "mk-axis", "text-anchor": "middle" }).textContent = LABEL[r.id];
  });

  // decisions on the timeline
  for (const m of markers) {
    if (m.t < first.t || m.t > last.t + 3600) continue;
    const mx = Math.min(x(m.t), W - PAD.r);
    add("line", { x1: mx, x2: mx, y1: PAD.t, y2: H - PAD.b, class: `mk-dec mk-${m.kind}` });
    const g = add("g", { class: "mk-pin", tabindex: 0 });
    add("circle", { cx: mx, cy: H - PAD.b, r: 5, class: `mk-pinc mk-${m.kind}` }, g);
    add("title", {}, g).textContent = `${timeLabel(m.t)}: ${m.label}`;
  }

  // the price line
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.usd).toFixed(1)}`).join("");
  const line = add("path", { d: path, class: "mk-line" }) as SVGPathElement;
  if (!reduced() && !svg.dataset.drawn) {
    const len = line.getTotalLength();
    line.style.strokeDasharray = `${len}`;
    line.style.strokeDashoffset = `${len}`;
    line.getBoundingClientRect();
    line.style.transition = "stroke-dashoffset 1.4s ease-out";
    line.style.strokeDashoffset = "0";
  }
  svg.dataset.drawn = "1";
  add("circle", { cx: x(last.t), cy: y(last.usd), r: 9, class: "mk-pulse" });
  add("circle", { cx: x(last.t), cy: y(last.usd), r: 4, class: "mk-now" });

  // crosshair + tooltip
  const hair = add("line", { x1: 0, x2: 0, y1: PAD.t, y2: H - PAD.b, class: "mk-hair", visibility: "hidden" });
  const dot = add("circle", { r: 4, class: "mk-now", visibility: "hidden" });
  const tip = root.querySelector(".mk-tip") as HTMLElement;
  const hit = add("rect", { x: PAD.l, y: 0, width: W - PAD.l - PAD.r, height: H, fill: "transparent" });
  const move = (ev: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    const sx = ((ev.clientX - box.left) / box.width) * W;
    const t = first.t + ((sx - PAD.l) / (W - PAD.l - PAD.r)) * (last.t - first.t);
    let best = points[0];
    for (const p of points) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    hair.setAttribute("x1", String(x(best.t)));
    hair.setAttribute("x2", String(x(best.t)));
    dot.setAttribute("cx", String(x(best.t)));
    dot.setAttribute("cy", String(y(best.usd)));
    hair.setAttribute("visibility", "visible");
    dot.setAttribute("visibility", "visible");
    const inside = ranges.filter((r) => best.usd >= r.lo && best.usd <= r.hi).map((r) => LABEL[r.id]);
    tip.textContent = `${timeLabel(best.t)} · HBAR ${fmt(best.usd)} · inside the current range of: ${inside.length ? inside.join(", ") : "none"}`;
    tip.hidden = false;
  };
  hit.addEventListener("pointermove", move as any);
  hit.addEventListener("pointerleave", () => {
    hair.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });

  // legend (identity never by colour alone: names next to swatches)
  (root.querySelector(".mk-legend") as HTMLElement).innerHTML =
    `<span><i class="sw line"></i>HBAR price (USD)</span>` +
    ranges.map((r) => `<span><i class="sw" style="background:${COLORS[r.id]}"></i>${LABEL[r.id]}'s current range${r.id === leader ? " (manages the money)" : ""}</span>`).join("") +
    `<span><i class="sw dotm"></i>a decision (hover for what happened)</span>`;
  clock();
}
