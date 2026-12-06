// The board: HBAR's price on mainnet SaucerSwap pool 9 as real candles (5-minute OHLC, last 24 h,
// refreshed every minute), drawn on a row of squares, one per 4-hour window. On top: each strategy's
// current range from the moment it moved there, the range the vault holds for the strategy that
// manages the money, every decision, and the empty square until the next move. Hand-written SVG.
import { MAINNET_USDC_HBAR as M, tickToPrice } from "../../agent/src/lp.js";

const API = "https://api.saucerswap.finance/v2/pools/conversionRates/9";
const LABEL: Record<string, string> = { rule: "Rule", v1: "v1", v2: "v2" };
const WINDOW = 4 * 3600;
const NS = "http://www.w3.org/2000/svg";
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Coordinates match the rendered width, so text keeps its CSS size on any screen.
let W = 960;
let H = 420;
let PAD = { l: 6, r: 132, t: 26, b: 30 };
function size(svg: SVGSVGElement) {
  W = Math.max(300, Math.round(svg.parentElement!.clientWidth));
  H = W < 600 ? 300 : W < 1000 ? 360 : 390;
  PAD = { l: 4, r: W < 600 ? 74 : 132, t: 26, b: 30 };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
}

interface Candle {
  t: number; // start, s
  o: number; // USD per HBAR
  h: number;
  l: number;
  c: number;
}
export interface AgentRange {
  id: string;
  lo: number; // USD
  hi: number; // USD
  t: number; // when it moved to this range, s
}
export interface Marker {
  t: number; // decision time, s
  id: number;
  label: string;
  kind: "moved" | "held" | "refused" | "pending";
}

const usdOfTick = (tick: number) => 1 / tickToPrice(tick, M);
/** Each strategy's current range, in USD, from the logged decisions (the last range it moved to). */
export function rangesFrom(decisions: any[]): AgentRange[] {
  const out = new Map<string, AgentRange>();
  for (const d of decisions)
    for (const a of d.agents ?? [])
      if (a.act === "move" && a.lo !== null && a.hi !== null) out.set(a.id, { id: a.id, lo: usdOfTick(a.hi), hi: usdOfTick(a.lo), t: d.at ? Date.parse(d.at) / 1000 : d.w });
  return ["rule", "v1", "v2"].map((id) => out.get(id)).filter(Boolean) as AgentRange[];
}

let candles: Candle[] = [];
let ranges: AgentRange[] = [];
let leader = "rule";
let markers: Marker[] = [];
let nextAt = 0;
let fetchedAt = 0;
let root: HTMLElement;
let revealed = false;

export function startMarket(el: HTMLElement, nextDecision: () => number) {
  root = el;
  nextAt = nextDecision();
  const tick = async () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      const r = await fetch(`${API}?from=${now - 86400}&to=${now}&interval=FIVEMIN`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const rows: any[] = await r.json();
      // The pool quotes HBAR per USDC; the page shows USD per HBAR, so high and low swap.
      candles = rows
        .filter((x) => x.open > 0 && x.close > 0 && x.high > 0 && x.low > 0)
        .map((x) => ({ t: x.startTimestampSeconds ?? x.timestampSeconds - 300, o: 1 / x.open, c: 1 / x.close, h: 1 / x.low, l: 1 / x.high }))
        .sort((a, b) => a.t - b.t);
      fetchedAt = Date.now();
      draw();
    } catch (e: any) {
      status(`Could not load the market: ${e.message}. Retrying every minute.`);
    }
  };
  tick();
  setInterval(tick, 60_000);
  let rs: number | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(rs);
    rs = window.setTimeout(() => candles.length && draw(), 150);
  });
  setInterval(() => {
    if (Date.now() / 1000 > nextAt) {
      nextAt = nextDecision();
      if (candles.length) draw();
    }
    clock();
  }, 1000);
}

export function setArena(r: AgentRange[], lead: string, m: Marker[]) {
  ranges = r;
  leader = lead;
  markers = m;
  if (candles.length) draw();
}

const status = (s: string) => ((root.querySelector(".mk-status") as HTMLElement).textContent = s);

function clock() {
  const left = Math.max(0, Math.round(nextAt - Date.now() / 1000));
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  const txt = `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  root.querySelectorAll(".mk-next b").forEach((b) => (b.textContent = txt));
  const fut = root.querySelector(".mk-future-t");
  if (fut) fut.textContent = txt;
  const ago = root.querySelector(".mk-ago");
  if (ago && fetchedAt) ago.textContent = `Price updated ${Math.round((Date.now() - fetchedAt) / 1000)} s ago.`;
}

const fmt = (x: number, d = 5) => `$${x.toFixed(d)}`;
const hm = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Merge consecutive candles so each stays at least `px` wide on narrow screens. */
function group(cs: Candle[], n: number): Candle[] {
  if (n <= 1) return cs;
  const out: Candle[] = [];
  for (let i = 0; i < cs.length; i += n) {
    const g = cs.slice(i, i + n);
    out.push({ t: g[0].t, o: g[0].o, c: g.at(-1)!.c, h: Math.max(...g.map((x) => x.h)), l: Math.min(...g.map((x) => x.l)) });
  }
  return out;
}

function draw() {
  if (candles.length < 2) {
    status("SaucerSwap returned no recent prices; retrying every minute.");
    return;
  }
  const last = candles.at(-1)!;
  const first = candles[0];
  const chg = (last.c / first.o - 1) * 100;
  (root.querySelector(".mk-price") as HTMLElement).textContent = fmt(last.c);
  const c = root.querySelector(".mk-chg") as HTMLElement;
  c.textContent = `${chg >= 0 ? "+" : "−"}${Math.abs(chg).toFixed(2)}% in 24 h`;
  c.className = `mk-chg ${chg >= 0 ? "up" : "down"}`;
  status("");

  const svg = root.querySelector("svg.mk-chart") as SVGSVGElement;
  size(svg);
  const t0 = first.t;
  const t1 = Math.max(nextAt, last.t + 300) + 60;
  const plotW = W - PAD.l - PAD.r;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * plotW;
  const per = plotW / ((t1 - t0) / 300); // px per 5-minute candle
  const cs = group(candles, Math.ceil(4 / per));
  const cw = per * Math.ceil(4 / per); // px per drawn candle

  // y: the candles, widened to show the ranges when they are near
  let lo = Math.min(...cs.map((p) => p.l));
  let hi = Math.max(...cs.map((p) => p.h));
  const span0 = hi - lo;
  for (const r of ranges) {
    lo = Math.min(lo, Math.max(r.lo, lo - span0 * 0.9));
    hi = Math.max(hi, Math.min(r.hi, hi + span0 * 0.9));
  }
  const padY = (hi - lo) * 0.07;
  lo -= padY;
  hi += padY;
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const clampY = (v: number) => Math.max(PAD.t, Math.min(H - PAD.b, y(v)));

  svg.innerHTML = "";
  const add = (tag: string, attrs: Record<string, string | number>, parent: Element = svg) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    parent.appendChild(e);
    return e;
  };
  const defs = add("defs", {});
  const hatch = add("pattern", { id: "mk-hatch", width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
  add("line", { x1: 0, y1: 0, x2: 0, y2: 7, class: "mk-hatch-l" }, hatch);
  const clip = add("clipPath", { id: "mk-reveal" }, defs);
  const clipR = add("rect", { x: 0, y: 0, width: revealed || reduced() ? W : 0, height: H }, clip);

  // the board: one square per 4-hour window, alternating like a chessboard file
  const nowT = Date.now() / 1000;
  for (let s = Math.floor(t0 / WINDOW) * WINDOW; s < t1; s += WINDOW) {
    const a = Math.max(PAD.l, x(s));
    const b = Math.min(W - PAD.r, x(s + WINDOW));
    if (b <= a) continue;
    const future = s + WINDOW > nowT && s > nowT - WINDOW && x(s + WINDOW) > x(last.t + 300);
    add("rect", { x: a, y: PAD.t, width: b - a, height: H - PAD.t - PAD.b, class: `mk-sq ${(s / WINDOW) % 2 ? "odd" : "even"}` });
    if (x(s) >= PAD.l && !future) add("text", { x: x(s) + 5, y: H - 10, class: "mk-axis" }).textContent = hm(s);
  }
  // the square still being played: from now until the next move
  const nowX = x(last.t + 300);
  const nextX = Math.min(W - PAD.r, x(nextAt));
  add("rect", { x: nowX, y: PAD.t, width: Math.max(0, nextX - nowX), height: H - PAD.t - PAD.b, fill: "url(#mk-hatch)", class: "mk-future" });
  add("line", { x1: nextX, x2: nextX, y1: PAD.t - 8, y2: H - PAD.b, class: "mk-next-line" });
  const nt = add("text", { x: nextX - 6, y: PAD.t - 10, class: "mk-axis mk-next-lbl", "text-anchor": "end" });
  nt.textContent = "next move ";
  const tsp = add("tspan", { class: "mk-future-t" }, nt);
  tsp.textContent = "";

  // price grid
  for (let k = 0; k <= 4; k++) {
    const v = lo + ((hi - lo) * k) / 4;
    add("line", { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), class: "mk-grid" });
    if (Math.abs(y(v) - y(candles.at(-1)!.c)) > 16) add("text", { x: W - PAD.r + 8, y: y(v) + 4, class: "mk-axis" }).textContent = fmt(v, 4);
  }

  // ranges: the vault's (the holder's) filled, the others outlined, each from when it was set
  const order = [...ranges].sort((a, b) => (a.id === leader ? -1 : b.id === leader ? 1 : 0));
  const labels: { y: number; id: string; lead: boolean }[] = [];
  for (const r of order.reverse()) {
    const isLead = r.id === leader;
    const top = clampY(r.hi);
    const bot = clampY(r.lo);
    const a = Math.max(PAD.l, x(r.t));
    const b = nextX;
    if (isLead) add("rect", { x: a, y: top, width: Math.max(0, b - a), height: Math.max(2, bot - top), class: `mk-range lead s-${r.id}` });
    for (const [v, edge] of [[r.hi, top], [r.lo, bot]] as const)
      if (v > lo && v < hi) add("line", { x1: a, x2: b, y1: edge, y2: edge, class: `mk-edge s-${r.id}${isLead ? " lead" : ""}` });
    labels.push({ y: (top + bot) / 2, id: r.id, lead: isLead });
    if (isLead) {
      const ty = top > PAD.t + 4 ? top - 7 : top + 16;
      const narrow = W < 600 || b - a < 260;
      add("text", { x: narrow ? b - 6 : a + 8, y: ty, "text-anchor": narrow ? "end" : "start", class: `mk-band s-${r.id}` }).textContent = narrow
        ? "the money is here"
        : `the money is here: ${r.id === "rule" ? "the rule" : r.id}'s range${r.hi > hi ? " (top edge above the board)" : ""}`;
    }
  }
  // range tags in the right gutter, spaced so overlapping ranges stay readable
  labels.sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 18) labels[i].y = labels[i - 1].y + 18;
  if (W >= 600) for (const l of labels) {
    const gx = W - PAD.r + (W < 600 ? 4 : 66);
    add("rect", { x: gx, y: l.y - 9, width: W < 600 ? 30 : 46, height: 18, rx: 2, class: `mk-tag s-${l.id}${l.lead ? " lead" : ""}` });
    add("text", { x: gx + (W < 600 ? 15 : 23), y: l.y + 4, "text-anchor": "middle", class: `mk-tag-t${l.lead ? " lead" : ""}` }).textContent = LABEL[l.id];
  }

  // candles: white pieces closed higher, black pieces lower
  const g = add("g", { "clip-path": "url(#mk-reveal)" });
  const bw = Math.max(1.6, cw * 0.62);
  for (const k of cs) {
    const cx = x(k.t) + cw / 2;
    const up = k.c >= k.o;
    add("line", { x1: cx, x2: cx, y1: y(k.h), y2: y(k.l), class: `mk-wick ${up ? "up" : "down"}` }, g);
    const top = y(Math.max(k.o, k.c));
    add("rect", { x: cx - bw / 2, y: top, width: bw, height: Math.max(1, y(Math.min(k.o, k.c)) - top), class: `mk-body ${up ? "up" : "down"}` }, g);
  }
  if (!revealed && !reduced()) {
    revealed = true;
    clipR.animate([{ width: "0px" }, { width: `${W}px` }], { duration: 1100, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards" }).onfinish = () => clipR.setAttribute("width", String(W));
  } else revealed = true;

  // the last price, tagged on the axis
  const ly = y(last.c);
  add("line", { x1: PAD.l, x2: W - PAD.r, y1: ly, y2: ly, class: "mk-last" });
  add("rect", { x: W - PAD.r + 2, y: ly - 10, width: W < 600 ? 70 : 62, height: 20, rx: 2, class: "mk-last-tag" });
  add("text", { x: W - PAD.r + 7, y: ly + 4, class: "mk-last-t" }).textContent = fmt(last.c, 4);

  // decisions: a line on the board and a numbered piece on the bottom rank
  for (const m of markers) {
    if (m.t < t0 || m.t > nowT + 60) continue;
    const mx = x(m.t);
    add("line", { x1: mx, x2: mx, y1: PAD.t, y2: H - PAD.b, class: `mk-dec mk-${m.kind}` });
    const pin = add("g", { class: `mk-pin mk-${m.kind}`, tabindex: 0, role: "img", "aria-label": `Decision ${m.id}: ${m.label}` });
    add("rect", { x: mx - 11, y: H - PAD.b - 22, width: 22, height: 18, rx: 2 }, pin);
    add("text", { x: mx, y: H - PAD.b - 9, "text-anchor": "middle" }, pin).textContent = `${m.id}`;
    add("title", {}, pin).textContent = `#${m.id}, ${hm(m.t)}: ${m.label}`;
  }

  // crosshair with the candle's OHLC
  const hair = add("line", { x1: 0, x2: 0, y1: PAD.t, y2: H - PAD.b, class: "mk-hair", visibility: "hidden" });
  const tip = root.querySelector(".mk-tip") as HTMLElement;
  const hit = add("rect", { x: PAD.l, y: 0, width: Math.max(0, nowX - PAD.l), height: H - PAD.b - 24, fill: "transparent" });
  const move = (ev: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    const sx = ((ev.clientX - box.left) / box.width) * W;
    const t = t0 + ((sx - PAD.l) / plotW) * (t1 - t0);
    let best = cs[0];
    for (const p of cs) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    const hx = x(best.t) + cw / 2;
    hair.setAttribute("x1", String(hx));
    hair.setAttribute("x2", String(hx));
    hair.setAttribute("visibility", "visible");
    const inside = ranges.filter((r) => best.c >= r.lo && best.c <= r.hi).map((r) => LABEL[r.id]);
    tip.innerHTML = `<b>${hm(best.t)}</b> O ${fmt(best.o)} H ${fmt(best.h)} L ${fmt(best.l)} C ${fmt(best.c)} <span>inside the range of: ${inside.length ? inside.join(", ") : "none"}</span>`;
    tip.hidden = false;
  };
  hit.addEventListener("pointermove", move as any);
  hit.addEventListener("pointerleave", () => {
    hair.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });

  // legend: identity never by colour alone
  (root.querySelector(".mk-legend") as HTMLElement).innerHTML =
    `<span><i class="sw candle"></i>5-min candles</span>` +
    ranges.map((r) => `<span><i class="sw s-${r.id}${r.id === leader ? " holder" : ""}"></i>${LABEL[r.id]}'s range${r.id === leader ? ", where the money is" : ""}</span>`).join("") +
    `<span><i class="sw pin"></i>a decision (hover)</span>`;
  clock();
}
