import { BRAND_NAME, GRAPHIC_PALETTE as G, drawBrandAppIcon } from "@workspace/brand/canvas";
import type { Bet, Metrics, TrendPoint } from "@workspace/dih-api-client-react";

export type CardType = "picks" | "results" | "season";
export type SeasonType = "regular" | "postseason";

export interface SocialCreator { id: number; name: string; slug: string }
export interface SocialOptions {
  creators: SocialCreator[];
  seasons: { season: string; season_type: SeasonType; weeks: number[] }[];
  site_url: string;
}
export interface SocialCardData {
  creator: SocialCreator;
  season: string;
  season_type: SeasonType;
  week: number;
  site_url: string;
  season_summary: { metrics: Metrics; trend: TrendPoint[] };
  week_summary: { metrics: Metrics; trend: TrendPoint[] };
  week_bets: Bet[];
  closing: { samples: number; beaten: number; beat_pct: number | null };
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "include", headers: { Accept: "application/json" } });
  let body: unknown = null;
  try { body = await res.json(); } catch { body = null; }
  if (!res.ok) {
    const msg = (body as { error?: unknown } | null)?.error;
    const err = new Error(typeof msg === "string" ? msg : res.status === 401 ? "Your admin session expired. Sign in again." : `Request failed (${res.status})`);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  if (body == null) throw new Error("The server returned an empty or unreadable response.");
  return body as T;
}

export const socialOptionsKey = ["admin", "social-cards", "options"] as const;
export const fetchSocialOptions = () => getJson<SocialOptions>("/api/dih/admin/social-cards/options");
export const socialCardKey = (creatorId: number, season: string, seasonType: string, week: number) => ["admin", "social-cards", creatorId, season, seasonType, week] as const;
export function fetchSocialCard(creatorId: number, season: string, seasonType: string, week: number) {
  const q = new URLSearchParams({ creator_id: String(creatorId), season, season_type: seasonType, week: String(week) });
  return getJson<SocialCardData>(`/api/dih/admin/social-cards?${q}`);
}

/* ---------------- formatting ---------------- */

export const W = 1080;
export const H = 1350;

const C = {
  bg: G.page, panel: G.panel, line: G.line, text: G.ink, dim: G.soft, faint: G.faint,
  /** The accent. Still called amber from the old dark look; it is the suite orange now. */
  amber: G.accent, band: G.green, onBand: G.onGreen, win: G.good, loss: G.bad, gray: "#7C8780",
};
const MONO = '"JetBrains Mono", ui-monospace, Menlo, monospace';

/** Holiday dress for the weekly picks/results cards. Colors and art only: every number is drawn exactly as on the default card. */
export type CardTheme = "default" | "thanksgiving";
/** One-time: NFL 2026 regular-season Week 12 is Thanksgiving week (Nov 25-30, 2026). */
export function cardTheme(d: Pick<SocialCardData, "season" | "season_type" | "week">): CardTheme {
  return String(d.season) === "2026" && d.season_type === "regular" && d.week === 12 ? "thanksgiving" : "default";
}
const HOLIDAY = { pumpkin: "#e8792b", rust: "#b5451b", gold: "#f4c040", leather: "#7a4a21" };

const minus = (s: string) => s.replace("-", "\u2212");
export const domainOf = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/+$/, "") || url;
const fmtOdds = (n: number) => (n > 0 ? `+${Math.round(n)}` : minus(`${Math.round(n)}`));
export const hitPct = (m: Metrics) => (m.wins + m.losses > 0 ? `${m.hit_rate.toFixed(1)}%` : "n/a");
export const unitsStr = (m: Metrics) => {
  if (m.priced_settled <= 0) return "n/a";
  const v = m.profit;
  return `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(2)}u`;
};
export const roiStr = (m: Metrics) => (m.priced_settled > 0 && m.staked > 0 ? `${m.roi > 0 ? "+" : m.roi < 0 ? "\u2212" : ""}${Math.abs(m.roi).toFixed(1)}%` : "n/a");
export const recordStr = (m: Metrics) => `${m.wins}-${m.losses}${m.pushes ? `-${m.pushes}` : ""}`;
const clStr = (c: SocialCardData["closing"]) => (c.samples > 0 && c.beat_pct != null ? `${c.beat_pct.toFixed(1)}%` : "n/a");

export function oddsLabel(b: Bet): { text: string; tone: "verified" | "manual" | "na" } {
  if (b.verified_odds != null && Number.isFinite(b.verified_odds)) {
    if (b.line_status === "found") return { text: `${fmtOdds(b.verified_odds)} VERIFIED`, tone: "verified" };
    if (b.line_status === "manual") return { text: `${fmtOdds(b.verified_odds)} MANUAL`, tone: "manual" };
  }
  return { text: "n/a", tone: "na" };
}

export const isTdPick = (b: Bet) => /td|touchdown/i.test(`${b.market_key} ${b.selection}`);
export const playerOf = (b: Bet) => (b.player_name?.trim() || b.selection || "n/a");

export type RowStatus = "WIN" | "LOSS" | "VOID" | "PUSH" | "PENDING" | "NO BET";
export const statusOf = (b: Bet): RowStatus =>
  b.record_excluded ? "NO BET" : b.result === "win" ? "WIN" : b.result === "loss" ? "LOSS" : b.result === "void" ? "VOID" : b.result === "push" ? "PUSH" : "PENDING";

/** Original post order: no stronger source-order field exists on Bet, so posted_at then id. */
export function sortedBets(bets: Bet[]) {
  return [...bets].sort((a, b) => a.posted_at.localeCompare(b.posted_at) || a.id - b.id);
}

/** Lists are never paginated now; one card grows (max 2400px tall). Kept for callers. */
export function pageCount(_type: CardType, _bets: Bet[]) { return 1; }

export const MAX_H = 2400;
export const MIN_H = 1080;
const LIST_TOP = 300;      // first row y
const LIST_BOTTOM = 280;   // space under rows: gap + stats box + footer
const ROW_H = 52;

/** Bounded list geometry: 52px rows until the card hits 2400px, then rows shrink to fit. */
export function listLayout(n: number) {
  const rows = Math.max(n, 1);
  const natural = LIST_TOP + rows * ROW_H + LIST_BOTTOM;
  const height = Math.max(MIN_H, Math.min(MAX_H, natural));
  const rowH = Math.min(ROW_H, (height - LIST_TOP - LIST_BOTTOM) / rows);
  const fontSize = Math.min(34, rowH * 34 / ROW_H);
  return { width: W, height, top: LIST_TOP, rowH, fontSize, listBottom: LIST_TOP + rows * rowH, statsTop: height - 220, columns: 1 as const };
}

export function cardDims(type: CardType, bets: Bet[]) {
  return type === "season" ? { width: W, height: H } : { width: W, height: listLayout(bets.length).height };
}

export function titleLines(type: "picks" | "results", d: SocialCardData): [string, string] {
  const post = d.season_type === "postseason" ? " (Postseason)" : "";
  return [d.creator.name, `${type === "picks" ? "NFL TD Watch" : "Did It Hit?"} \u00b7 Week ${d.week}${post}`];
}

const BOOKS: Record<string, string> = { draftkings: "DraftKings", fanduel: "FanDuel", betmgm: "BetMGM", caesars: "Caesars", williamhill_us: "Caesars", espnbet: "ESPN BET", betrivers: "BetRivers", fanatics: "Fanatics", pointsbetus: "PointsBet", bovada: "Bovada", hardrockbet: "Hard Rock Bet" };
export const bookName = (k: string) => BOOKS[k.toLowerCase()] ?? k;
const isVerified = (b: Bet) => b.line_status === "found" && b.verified_odds != null && Number.isFinite(b.verified_odds);

export function picksSubtitle(bets: Bet[]) {
  const live = bets.filter((b) => !b.record_excluded);
  const ver = live.filter(isVerified);
  const books = new Map<string, number>();
  ver.forEach((b) => { const k = b.verified_book?.trim(); if (k) { const n = bookName(k); books.set(n, (books.get(n) ?? 0) + 1); } });
  const bookList = [...books.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const bookTxt = bookList.length ? ` (${bookList.slice(0, 2).join(", ")}${bookList.length > 2 ? " +" : ""})` : "";
  const parts = [`${live.length} pick${live.length === 1 ? "" : "s"}`];
  if (ver.length === live.length && live.length) parts.push(`prices verified at post time${bookTxt}`);
  else if (ver.length) parts.push(`${ver.length} verified at post time${bookTxt}`);
  const manual = live.filter((b) => !isVerified(b) && b.line_status === "manual" && b.verified_odds != null).length;
  const none = live.length - ver.length - manual;
  if (manual) parts.push(`${manual} manual line${manual === 1 ? "" : "s"}`);
  if (none) parts.push(`${none} unpriced`);
  return parts.join(" \u00b7 ");
}

export function resultsSubtitle(w: Metrics) {
  const parts = [`Week ${w.wins}/${w.wins + w.losses} hits`, `${unitsStr(w)} flat`];
  if (w.pending) parts.push(`${w.pending} pending`);
  if (w.voids) parts.push(`${w.voids} void`);
  return parts.join(" \u00b7 ");
}

export function cardTitle(type: CardType, d: SocialCardData) {
  const post = d.season_type === "postseason" ? " (Postseason)" : "";
  if (type === "picks") return `${d.creator.name} \u2014 NFL TD Watch \u00b7 Week ${d.week}${post}`;
  if (type === "results") return `${d.creator.name} \u2014 Did It Hit? \u00b7 Week ${d.week}${post}`;
  return `Did It Hit? \u2014 ${d.creator.name} ${d.season} NFL${post}`;
}

/* ---------------- caption ---------------- */

export function buildCaption(type: CardType, d: SocialCardData, page: number, pages: number) {
  const s = d.season_summary.metrics;
  const w = d.week_summary.metrics;
  const dom = domainOf(d.site_url);
  const pg = pages > 1 ? ` (${page + 1}/${pages})` : "";
  const nonTd = d.week_bets.filter((b) => !isTdPick(b)).length;
  const lines: string[] = [];
  if (type === "picks") {
    lines.push(`${cardTitle("picks", d)}${pg}`);
    lines.push(`${picksSubtitle(sortedBets(d.week_bets))}${nonTd ? ` (incl. ${nonTd} non-TD)` : ""}.`);
    lines.push(`Season: ${s.wins}/${s.wins + s.losses} hits, ${hitPct(s)}, ${unitsStr(s)} flat.`);
  } else if (type === "results") {
    lines.push(`${cardTitle("results", d)}${pg}`);
    lines.push(`Week: ${w.wins}/${w.wins + w.losses} hits, ${unitsStr(w)} flat${w.pending ? `, ${w.pending} pending` : ""}${w.voids ? `, ${w.voids} void` : ""}.`);
    lines.push(`Season: ${s.wins}/${s.wins + s.losses} hits, ${hitPct(s)}, ${unitsStr(s)} flat.`);
  } else {
    lines.push(cardTitle("season", d));
    lines.push(`Record ${recordStr(s)} | Hit ${hitPct(s)} | ${unitsStr(s)} flat | ROI ${roiStr(s)}`);
    lines.push(`Beat closing line: ${clStr(d.closing)}${d.closing.samples ? ` of ${d.closing.samples}` : ""}.`);
  }
  lines.push(`Every pick logged: ${dom}`);
  return lines.join("\n");
}

/* ---------------- canvas ---------------- */

export async function ensureFonts() {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await Promise.all([400, 500, 600, 700, 800].map((w) => document.fonts.load(`${w} 34px ${MONO}`)));
    await document.fonts.ready;
  } catch { /* fall back to system mono */ }
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}\u2026`).width > max) t = t.slice(0, -1);
  return `${t}\u2026`;
}

function wrapTitle(ctx: CanvasRenderingContext2D, text: string, max: number) {
  for (let size = 60; size >= 40; size -= 2) {
    ctx.font = `800 ${size}px ${MONO}`;
    const words = text.split(" ");
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(next).width > max && cur) { lines.push(cur); cur = w; } else cur = next;
    }
    lines.push(cur);
    if (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= max)) return { size, lines };
  }
  ctx.font = `800 40px ${MONO}`;
  return { size: 40, lines: [fit(ctx, text, max)] };
}

function mark(ctx: CanvasRenderingContext2D, s: RowStatus, x: number, y: number, r: number) {
  ctx.save();
  ctx.lineWidth = Math.max(3, r * 0.28);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const col = s === "WIN" ? C.win : s === "LOSS" ? C.loss : s === "PENDING" ? C.amber : C.gray;
  ctx.strokeStyle = col;
  ctx.beginPath();
  if (s === "WIN") { ctx.moveTo(x - r * 0.75, y); ctx.lineTo(x - r * 0.2, y + r * 0.6); ctx.lineTo(x + r * 0.8, y - r * 0.6); }
  else if (s === "LOSS") { ctx.moveTo(x - r * 0.65, y - r * 0.65); ctx.lineTo(x + r * 0.65, y + r * 0.65); ctx.moveTo(x + r * 0.65, y - r * 0.65); ctx.lineTo(x - r * 0.65, y + r * 0.65); }
  else if (s === "PENDING") { ctx.lineWidth = 2.5; ctx.arc(x, y, r * 0.7, 0, Math.PI * 2); }
  else if (s === "PUSH") { ctx.moveTo(x - r * 0.7, y - r * 0.25); ctx.lineTo(x + r * 0.7, y - r * 0.25); ctx.moveTo(x - r * 0.7, y + r * 0.25); ctx.lineTo(x + r * 0.7, y + r * 0.25); }
  else { ctx.moveTo(x - r * 0.7, y); ctx.lineTo(x + r * 0.7, y); }
  ctx.stroke();
  ctx.restore();
}

function chrome(ctx: CanvasRenderingContext2D, d: SocialCardData, title: string, sub: string) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  // ledger grid
  ctx.strokeStyle = "rgba(22,63,51,0.05)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 36) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 36) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
  // top band
  ctx.fillStyle = C.band;
  ctx.fillRect(0, 0, W, 64);
  ctx.fillStyle = C.bg;
  for (let x = 12; x < W; x += 24) { ctx.beginPath(); ctx.arc(x, 64, 5, 0, Math.PI * 2); ctx.fill(); }
  ctx.font = `800 24px ${MONO}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  drawBrandAppIcon(ctx, 60, 9, 44);
  ctx.fillStyle = C.onBand;
  ctx.fillText(`${BRAND_NAME.toUpperCase()} \u00b7 DID IT HIT?`, 118, 33);
  ctx.textAlign = "right";
  ctx.font = `700 18px ${MONO}`;
  ctx.fillText(`NFL ${d.season} \u00b7 ${d.season_type.toUpperCase()}`, W - 60, 33);
  ctx.textAlign = "left";
  // title
  const t = wrapTitle(ctx, title, W - 120);
  ctx.fillStyle = C.text;
  ctx.font = `800 ${t.size}px ${MONO}`;
  ctx.textBaseline = "alphabetic";
  let y = 150;
  for (const l of t.lines) { ctx.fillText(l, 60, y); y += t.size * 1.12; }
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = C.dim;
  ctx.fillText(fit(ctx, sub, W - 120), 60, y + 6);
  return y + 36;
}

function footer(ctx: CanvasRenderingContext2D, d: SocialCardData, stats: { label: string; value: string; color?: string }[], y0 = 1120, H = 1350) {
  ctx.fillStyle = C.panel;
  ctx.fillRect(60, y0, W - 120, 140);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(60, y0, W - 120, 140);
  const cw = (W - 120) / stats.length;
  stats.forEach((s, i) => {
    const x = 60 + cw * i + 24;
    if (i) { ctx.beginPath(); ctx.moveTo(60 + cw * i, y0 + 20); ctx.lineTo(60 + cw * i, y0 + 120); ctx.strokeStyle = C.line; ctx.stroke(); }
    ctx.fillStyle = C.dim;
    ctx.font = `700 16px ${MONO}`;
    ctx.fillText(fit(ctx, s.label.toUpperCase(), cw - 40), x, y0 + 44);
    ctx.fillStyle = s.color ?? C.text;
    ctx.font = `800 38px ${MONO}`;
    let v = s.value;
    let size = 38;
    while (size > 22 && ctx.measureText(v).width > cw - 40) { size -= 2; ctx.font = `800 ${size}px ${MONO}`; }
    v = fit(ctx, v, cw - 40);
    ctx.fillText(v, x, y0 + 98);
  });
  ctx.font = `700 22px ${MONO}`;
  ctx.fillStyle = C.amber;
  ctx.fillText(domainOf(d.site_url), 60, H - 40);
  ctx.textAlign = "right";
  ctx.fillStyle = C.faint;
  ctx.font = `500 16px ${MONO}`;
  ctx.fillText("flat 1u \u00b7 priced picks only", W - 60, H - 40);
  ctx.textAlign = "left";
}

const plColor = (m: Metrics) => (m.priced_settled <= 0 ? C.gray : m.profit > 0 ? C.win : m.profit < 0 ? C.loss : C.text);

/** A football wearing a fan of turkey tail feathers, resting on baseY. Spans about 120px either side of cx and 140px up. */
function turkeyBall(ctx: CanvasRenderingContext2D, cx: number, baseY: number) {
  ctx.save();
  const feathers = [HOLIDAY.rust, HOLIDAY.gold, HOLIDAY.pumpkin, HOLIDAY.rust, HOLIDAY.pumpkin, HOLIDAY.gold, HOLIDAY.rust];
  feathers.forEach((color, i) => {
    ctx.save();
    ctx.translate(cx, baseY - 8);
    ctx.rotate(((i - 3) * 18 * Math.PI) / 180);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.ellipse(0, -84, 15, 46, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  });
  const by = baseY - 28;
  ctx.fillStyle = HOLIDAY.leather; ctx.strokeStyle = C.bg; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(cx, by, 50, 27, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = C.onBand; ctx.lineWidth = 3.5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(cx - 18, by); ctx.lineTo(cx + 18, by);
  for (const dx of [-12, -4, 4, 12]) { ctx.moveTo(cx + dx, by - 6); ctx.lineTo(cx + dx, by + 6); }
  ctx.stroke();
  ctx.restore();
}

function listChrome(ctx: CanvasRenderingContext2D, d: SocialCardData, H: number, lines: [string, string], sub: string, theme: CardTheme = "default") {
  const holiday = theme === "thanksgiving";
  const titleMax = holiday ? 700 : W - 120; // leave the top-right corner for the holiday art
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(22,63,51,0.05)"; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 36) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 36) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
  ctx.fillStyle = holiday ? HOLIDAY.pumpkin : C.band; ctx.fillRect(0, 0, W, 64);
  ctx.fillStyle = C.bg;
  for (let x = 12; x < W; x += 24) { ctx.beginPath(); ctx.arc(x, 64, 5, 0, Math.PI * 2); ctx.fill(); }
  if (holiday) { turkeyBall(ctx, 905, 226); ctx.fillStyle = C.bg; }
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.font = `800 24px ${MONO}`; drawBrandAppIcon(ctx, 60, 9, 44); ctx.fillStyle = C.onBand;
  ctx.fillText(`${BRAND_NAME.toUpperCase()} \u00b7 ${holiday ? "DID IT HIT? \u00b7 THANKSGIVING WEEK" : "DID IT HIT?"}`, 118, 33);
  ctx.textAlign = "right"; ctx.font = `700 18px ${MONO}`;
  ctx.fillText(`NFL ${d.season} \u00b7 ${d.season_type.toUpperCase()}`, W - 60, 33);
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  let size = 62;
  ctx.font = `800 ${size}px ${MONO}`;
  while (size > 36 && ctx.measureText(lines[0]).width > titleMax) { size -= 2; ctx.font = `800 ${size}px ${MONO}`; }
  ctx.fillStyle = C.text; ctx.fillText(fit(ctx, lines[0], titleMax), 60, 150);
  ctx.font = `700 34px ${MONO}`; ctx.fillStyle = C.amber; ctx.fillText(fit(ctx, lines[1], titleMax), 60, 204);
  ctx.font = `500 22px ${MONO}`; ctx.fillStyle = C.dim; ctx.fillText(fit(ctx, sub, W - 120), 60, 250);
  ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(60, 278); ctx.lineTo(W - 60, 278); ctx.stroke();
}

function drawList(ctx: CanvasRenderingContext2D, type: "picks" | "results", rows: Bet[], L: ReturnType<typeof listLayout>) {
  const x0 = 60, x1 = W - 60;
  ctx.font = `700 ${L.fontSize}px ${MONO}`;
  const oddsW = ctx.measureText("NO BET").width; // fixed right column (>= "+1000", "n/a")
  const oddsX = x1 - 14;
  const markR = L.rowH * 0.22;
  const nameX0 = x0 + 16 + (type === "results" ? markR * 2 + 16 : 0);
  const nameMax = oddsX - oddsW - 28 - nameX0;
  ctx.textBaseline = "middle";
  rows.forEach((b, i) => {
    const y = L.top + i * L.rowH, mid = y + L.rowH / 2;
    if (i % 2 === 1) { ctx.fillStyle = "rgba(22,63,51,0.045)"; ctx.fillRect(x0, y, x1 - x0, L.rowH); }
    const st = statusOf(b);
    const excluded = !!b.record_excluded;
    const dim = type === "results" && (st === "LOSS" || excluded);
    ctx.globalAlpha = dim ? 0.65 : 1;
    if (type === "results") {
      if (st === "VOID" || excluded) {
        ctx.font = `800 ${L.fontSize * 0.45}px ${MONO}`; ctx.fillStyle = C.gray; ctx.textAlign = "center";
        ctx.fillText(excluded ? "NO" : "VOID", x0 + 16 + markR, mid); ctx.textAlign = "left";
      } else mark(ctx, st, x0 + 16 + markR, mid, markR);
    }
    // name + team, shrinking the font for this row before ever truncating
    const player = isTdPick(b) ? playerOf(b) : `${playerOf(b)} [${b.market_key}]`;
    const team = b.matched_team?.trim().toUpperCase() || "";
    let fs = L.fontSize;
    const measure = () => {
      ctx.font = `700 ${fs}px ${MONO}`; const nw = ctx.measureText(player).width;
      ctx.font = `600 ${Math.round(fs * 0.62)}px ${MONO}`; const tw = team ? ctx.measureText(team).width + fs * 0.4 : 0;
      return nw + tw;
    };
    while (fs > 11 && measure() > nameMax) fs -= 1;
    ctx.font = `700 ${fs}px ${MONO}`;
    ctx.fillStyle = excluded ? C.gray : C.text;
    const nameTxt = fit(ctx, player, nameMax);
    const nw = ctx.measureText(nameTxt).width;
    ctx.fillText(nameTxt, nameX0, mid);
    if (excluded) { ctx.strokeStyle = C.gray; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(nameX0, mid); ctx.lineTo(nameX0 + nw, mid); ctx.stroke(); }
    if (team) {
      ctx.font = `600 ${Math.round(fs * 0.62)}px ${MONO}`; ctx.fillStyle = C.faint;
      const tx = nameX0 + nw + fs * 0.4;
      if (tx < nameX0 + nameMax) ctx.fillText(fit(ctx, team, nameX0 + nameMax - tx), tx, mid + 1);
    }
    // odds column
    let txt: string, col: string;
    if (excluded) { txt = "NO BET"; col = C.gray; }
    else if (b.verified_odds != null && Number.isFinite(b.verified_odds) && (b.line_status === "found" || b.line_status === "manual")) {
      txt = fmtOdds(b.verified_odds); col = b.line_status === "manual" ? C.amber : C.text;
    } else { txt = "n/a"; col = C.gray; }
    ctx.font = `700 ${L.fontSize}px ${MONO}`; ctx.fillStyle = col; ctx.textAlign = "right";
    ctx.fillText(txt, oddsX, mid); ctx.textAlign = "left";
    ctx.globalAlpha = 1;
  });
  ctx.textBaseline = "alphabetic";
}

function sparkline(ctx: CanvasRenderingContext2D, trend: TrendPoint[], x: number, y: number, w: number, h: number) {
  ctx.fillStyle = C.panel;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = C.dim;
  ctx.font = `700 16px ${MONO}`;
  ctx.fillText("CUMULATIVE UNITS", x + 24, y + 36);
  const pts = trend.map((t) => t.official);
  if (pts.length < 2) {
    ctx.fillStyle = C.faint;
    ctx.font = `600 20px ${MONO}`;
    ctx.fillText("n/a \u00b7 not enough graded priced picks", x + 24, y + h / 2 + 14);
    return;
  }
  const vals = [0, ...pts];
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const ix = x + 24, iw = w - 48, iy = y + 56, ih = h - 80;
  const py = (v: number) => iy + ih - ((v - min) / span) * ih;
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = C.faint;
  ctx.beginPath(); ctx.moveTo(ix, py(0)); ctx.lineTo(ix + iw, py(0)); ctx.stroke();
  ctx.setLineDash([]);
  const last = pts[pts.length - 1];
  ctx.strokeStyle = last >= 0 ? C.win : C.loss;
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.beginPath();
  vals.forEach((v, i) => { const px = ix + (i / (vals.length - 1)) * iw; if (i) ctx.lineTo(px, py(v)); else ctx.moveTo(px, py(v)); });
  ctx.stroke();
}

export function renderCard(canvas: HTMLCanvasElement, type: CardType, d: SocialCardData, _page = 0) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not supported in this browser.");
  const s = d.season_summary.metrics;
  const w = d.week_summary.metrics;
  const bets = sortedBets(d.week_bets);

  if (type === "season") {
    const top = chrome(ctx, d, cardTitle(type, d), "Season to date \u00b7 all recorded NFL weeks");
    const big = [
      { label: "Record W-L-P", value: `${s.wins}-${s.losses}-${s.pushes}`, color: C.text, note: `${s.settled} graded \u00b7 ${s.pending} pending` },
      { label: "Hit rate", value: hitPct(s), color: C.amber, note: `${s.wins}/${s.wins + s.losses} wins/decisions` },
      { label: "Flat-unit P/L", value: unitsStr(s), color: plColor(s), note: `${s.priced_settled} priced graded` },
      { label: "ROI", value: roiStr(s), color: plColor(s), note: s.staked ? `on ${s.staked}u risked` : "no priced sample" },
    ];
    const gx = 60, gy = top + 10, gw = (W - 120 - 20) / 2, gh = 210;
    big.forEach((b, i) => {
      const x = gx + (i % 2) * (gw + 20), y = gy + Math.floor(i / 2) * (gh + 20);
      ctx.fillStyle = C.panel; ctx.fillRect(x, y, gw, gh);
      ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.strokeRect(x, y, gw, gh);
      ctx.fillStyle = C.dim; ctx.font = `700 18px ${MONO}`; ctx.fillText(b.label.toUpperCase(), x + 28, y + 44);
      ctx.fillStyle = b.color;
      let size = 84;
      ctx.font = `800 ${size}px ${MONO}`;
      while (size > 30 && ctx.measureText(b.value).width > gw - 56) {
        size -= 2; ctx.font = `800 ${size}px ${MONO}`;
      }
      ctx.fillText(b.value, x + 28, y + 140);
      ctx.fillStyle = C.faint; ctx.font = `500 18px ${MONO}`; ctx.fillText(fit(ctx, b.note, gw - 56), x + 28, y + 184);
    });
    const cy = gy + 2 * (gh + 20);
    ctx.fillStyle = C.panel; ctx.fillRect(60, cy, W - 120, 110);
    ctx.strokeStyle = C.line; ctx.strokeRect(60, cy, W - 120, 110);
    ctx.fillStyle = C.dim; ctx.font = `700 18px ${MONO}`; ctx.fillText("BEAT THE CLOSING LINE", 88, cy + 44);
    ctx.fillStyle = d.closing.beat_pct != null && d.closing.samples ? C.amber : C.gray; ctx.font = `800 46px ${MONO}`;
    const cl = clStr(d.closing);
    ctx.fillText(cl, 88, cy + 94);
    const clw = ctx.measureText(cl).width;
    ctx.fillStyle = C.faint; ctx.font = `500 20px ${MONO}`;
    ctx.fillText(d.closing.samples ? `${d.closing.beaten} of ${d.closing.samples} picks with closing prices` : "no closing-line samples yet", 88 + clw + 24, cy + 92);
    sparkline(ctx, d.season_summary.trend, 60, cy + 130, W - 120, Math.min(260, 1290 - (cy + 130) - 30));
    ctx.font = `700 22px ${MONO}`; ctx.fillStyle = C.amber; ctx.fillText(domainOf(d.site_url), 60, H - 40);
    ctx.textAlign = "right"; ctx.fillStyle = C.faint; ctx.font = `500 16px ${MONO}`; ctx.fillText("flat 1u \u00b7 priced sample only", W - 60, H - 40); ctx.textAlign = "left";
    return;
  }

  const L = listLayout(bets.length);
  canvas.height = L.height;
  listChrome(ctx, d, L.height, titleLines(type, d), type === "picks" ? picksSubtitle(bets) : resultsSubtitle(w), cardTheme(d));
  if (!bets.length) { ctx.fillStyle = C.faint; ctx.font = `600 26px ${MONO}`; ctx.fillText("No picks logged for this week.", 60, L.top + 40); }
  else drawList(ctx, type, bets, L);
  footer(ctx, d, [
    { label: "Season hits/bets", value: `${s.wins}/${s.wins + s.losses}` },
    { label: "Hit %", value: hitPct(s), color: C.amber },
    { label: "Flat units", value: unitsStr(s), color: plColor(s) },
  ], L.statsTop, L.height);
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode PNG."))), "image/png"));
}
