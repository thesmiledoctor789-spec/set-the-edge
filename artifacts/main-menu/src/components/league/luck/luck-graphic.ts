import { BRAND_CREDIT, BRAND_NAME, GRAPHIC_PALETTE as G, drawBrandLockup } from "@workspace/brand/canvas";
import { formatAllPlay, formatLuck, formatRecord, luckReason, type LuckReport, type LuckTeam } from "./luck";

/**
 * Shareable luck report, drawn on a plain canvas so it downloads as a PNG
 * with no extra libraries. Three looks; the layout is the same for each.
 */
export type LuckTheme = "gold" | "parchment" | "settheedge" | "midnight" | "gridiron" | "newsprint" | "sunset" | "ice";

export const LUCK_THEMES: Array<{ id: LuckTheme; label: string }> = [
  { id: "settheedge", label: BRAND_NAME },
  { id: "gold", label: "Black & Gold" },
  { id: "parchment", label: "Parchment" },
  { id: "midnight", label: "Midnight" },
  { id: "gridiron", label: "Gridiron" },
  { id: "newsprint", label: "Newsprint" },
  { id: "sunset", label: "Sunset" },
  { id: "ice", label: "Ice" },
];

interface Palette {
  page: [string, string];
  sheet: string | null;
  sheetEdge: string;
  ink: string;
  soft: string;
  accent: string;
  title: string;
  tableBg: string;
  tableInk: string;
  tableSoft: string;
  tableLine: string;
  headBg: string;
  headInk: string;
  track: string;
  good: string;
  bad: string;
  display: string;
  label: string;
  body: string;
}

const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "Outfit, Inter, system-ui, sans-serif";

const PALETTES: Record<LuckTheme, Palette> = {
  gold: {
    page: ["#2a241d", "#090807"], sheet: null, sheetEdge: "#8a6f3c",
    ink: "#f2ead8", soft: "#b9a578", accent: "#d9b76e", title: "#d9b76e",
    tableBg: "rgba(0,0,0,0)", tableInk: "#f6f0e2", tableSoft: "#d8d0c0", tableLine: "#3a2f1f",
    headBg: "#e2cf9f", headInk: "#24180a", track: "#1d1915", good: "#d9b76e", bad: "#e0693e",
    display: SERIF, label: SERIF, body: SERIF,
  },
  parchment: {
    page: ["#1e1915", "#070605"], sheet: "#e6d9ba", sheetEdge: "#a88f5c",
    ink: "#17110a", soft: "#3a2d18", accent: "#8a6a22", title: "#17110a",
    tableBg: "#0e0c0a", tableInk: "#e2c98e", tableSoft: "#cfc3a6", tableLine: "#3d321e",
    headBg: "#0e0c0a", headInk: "#d4b06a", track: "#1c1814", good: "#d4b06a", bad: "#c8503f",
    display: SERIF, label: SERIF, body: SERIF,
  },
  settheedge: {
    page: [G.pageTop, G.pageBottom], sheet: null, sheetEdge: G.line,
    ink: G.ink, soft: G.soft, accent: G.accent, title: G.green,
    tableBg: G.panel, tableInk: G.ink, tableSoft: G.soft, tableLine: G.rowLine,
    headBg: G.green, headInk: G.onGreen, track: G.rowLine, good: G.good, bad: G.bad,
    display: SANS, label: SANS, body: SANS,
  },
  midnight: {
    page: ["#16233f", "#070b16"], sheet: null, sheetEdge: "#31456f",
    ink: "#eef3ff", soft: "#9fb0d3", accent: "#6fb1ff", title: "#ffffff",
    tableBg: "rgba(0,0,0,0)", tableInk: "#eef3ff", tableSoft: "#b4c2df", tableLine: "#22304f",
    headBg: "#6fb1ff", headInk: "#07122a", track: "#1a2743", good: "#5fd3a2", bad: "#ff7a7a",
    display: SANS, label: SANS, body: SANS,
  },
  gridiron: {
    page: ["#1f6b3a", "#0c3319"], sheet: null, sheetEdge: "#ffffff",
    ink: "#ffffff", soft: "#cfe6d5", accent: "#ffd84a", title: "#ffffff",
    tableBg: "rgba(0,0,0,0)", tableInk: "#ffffff", tableSoft: "#d5ead9", tableLine: "#2f7d49",
    headBg: "#ffffff", headInk: "#0c3319", track: "#145229", good: "#ffd84a", bad: "#ff9d8a",
    display: SANS, label: SANS, body: SANS,
  },
  newsprint: {
    page: ["#fbfaf6", "#ece9e0"], sheet: null, sheetEdge: "#111111",
    ink: "#111111", soft: "#55524a", accent: "#b3261e", title: "#111111",
    tableBg: "rgba(0,0,0,0)", tableInk: "#111111", tableSoft: "#4a473f", tableLine: "#d3cfc3",
    headBg: "#111111", headInk: "#fbfaf6", track: "#dedacd", good: "#1c6b3c", bad: "#b3261e",
    display: SERIF, label: SERIF, body: SERIF,
  },
  sunset: {
    page: ["#4a1d5c", "#160a26"], sheet: null, sheetEdge: "#ff9f5a",
    ink: "#fff3e6", soft: "#d9b8d6", accent: "#ff9f5a", title: "#ffb877",
    tableBg: "rgba(0,0,0,0)", tableInk: "#fff3e6", tableSoft: "#dcc3da", tableLine: "#4b2a5e",
    headBg: "#ff9f5a", headInk: "#2a0f33", track: "#32183f", good: "#ffd166", bad: "#ff6b8b",
    display: SANS, label: SANS, body: SANS,
  },
  ice: {
    page: ["#f4faff", "#d9ebf7"], sheet: null, sheetEdge: "#8fb8d6",
    ink: "#0e2a40", soft: "#4a6b83", accent: "#1273b8", title: "#0e2a40",
    tableBg: "#ffffff", tableInk: "#0e2a40", tableSoft: "#4a6b83", tableLine: "#dce9f2",
    headBg: "#0e2a40", headInk: "#f4faff", track: "#e3eef6", good: "#1273b8", bad: "#d1495b",
    display: SANS, label: SANS, body: SANS,
  },
};

/** Shrink the font until the text fits; only cut it off if it still does not fit at the smallest size. */
function fitText(ctx: CanvasRenderingContext2D, text: string, max: number, size: number, min: number, font: (px: number) => string): string {
  for (let px = size; px >= min; px -= 1) {
    ctx.font = font(px);
    if (ctx.measureText(text).width <= max) return text;
  }
  return fit(ctx, text, max);
}

export const LUCK_IMG_W = 1080;
const PAD = 56;
const ROW_H = 58;

export function luckGraphicHeight(report: LuckReport): number {
  return 330 + 64 + report.teams.length * ROW_H + 36 + 170 + 100;
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = fit(ctx, `${kept[maxLines - 1]} …`, max);
    return kept;
  }
  return lines;
}

export interface LuckGraphicInput {
  leagueName: string;
  report: LuckReport;
  theme: LuckTheme;
}

export function drawLuckGraphic(canvas: HTMLCanvasElement, { leagueName, report, theme }: LuckGraphicInput): void {
  const p = PALETTES[theme];
  const W = LUCK_IMG_W;
  const H = luckGraphicHeight(report);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");

  const page = ctx.createRadialGradient(W / 2, H * 0.2, 50, W / 2, H * 0.2, H);
  page.addColorStop(0, p.page[0]);
  page.addColorStop(1, p.page[1]);
  ctx.fillStyle = page;
  ctx.fillRect(0, 0, W, H);

  if (p.sheet) {
    ctx.fillStyle = p.sheet;
    ctx.fillRect(24, 24, W - 48, H - 48);
    ctx.strokeStyle = p.sheetEdge;
    ctx.lineWidth = 2;
    ctx.strokeRect(34, 34, W - 68, H - 68);
  }

  const cx = W / 2;
  ctx.textBaseline = "alphabetic";

  // Header
  ctx.textAlign = "center";
  ctx.fillStyle = p.soft;
  ctx.font = `600 30px ${p.label}`;
  ctx.fillText(fit(ctx, leagueName.toUpperCase(), W - PAD * 2), cx, 110);
  ctx.fillStyle = p.title;
  ctx.font = `900 104px ${p.display}`;
  ctx.fillText("LUCK REPORT", cx, 218);
  const pill = report.lastWeek != null ? `THROUGH WEEK ${report.lastWeek}` : "SEASON TO DATE";
  ctx.font = `700 26px ${p.label}`;
  const pillW = ctx.measureText(pill).width + 56;
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - pillW / 2, 248, pillW, 48);
  ctx.beginPath();
  ctx.moveTo(PAD, 272); ctx.lineTo(cx - pillW / 2 - 16, 272);
  ctx.moveTo(cx + pillW / 2 + 16, 272); ctx.lineTo(W - PAD, 272);
  ctx.stroke();
  ctx.fillStyle = p.accent;
  ctx.fillText(pill, cx, 281);

  let y = 330;

  // Table
  const tableX = PAD;
  const tableW = W - PAD * 2;
  const tableH = 64 + report.teams.length * ROW_H;
  if (p.tableBg !== "rgba(0,0,0,0)") {
    ctx.fillStyle = p.tableBg;
    ctx.fillRect(tableX - 12, y - 8, tableW + 24, tableH + 16);
  }
  const cols = { team: tableX + 16, record: tableX + 560, xw: tableX + 690, barX: tableX + 770, barW: 110, num: tableX + tableW - 14 };
  ctx.fillStyle = p.headBg;
  ctx.fillRect(tableX, y, tableW, 54);
  ctx.fillStyle = p.headInk;
  ctx.font = `700 22px ${p.label}`;
  ctx.textAlign = "left";
  ctx.fillText("TEAM", cols.team, y + 36);
  ctx.textAlign = "center";
  ctx.fillText("RECORD", cols.record, y + 36);
  ctx.fillText("DESERVED", cols.xw, y + 36);
  ctx.fillText("LUCK", cols.barX + cols.barW / 2 + 34, y + 36);
  y += 64;

  const maxLuck = Math.max(1, ...report.teams.map(team => Math.abs(team.luck)));
  report.teams.forEach((team, index) => {
    const mid = y + index * ROW_H + ROW_H / 2;
    ctx.fillStyle = p.tableInk;
    ctx.textAlign = "left";
    ctx.fillText(fitText(ctx, team.teamName, 470, 27, 18, (px) => `700 ${px}px ${p.body}`), cols.team, mid + 9);
    ctx.textAlign = "center";
    ctx.font = `700 27px ${p.body}`;
    ctx.fillText(formatRecord(team), cols.record, mid + 9);
    ctx.fillStyle = p.tableSoft;
    ctx.font = `600 25px ${p.body}`;
    ctx.fillText(team.expectedWins.toFixed(1), cols.xw, mid + 9);

    ctx.fillStyle = p.track;
    ctx.fillRect(cols.barX, mid - 7, cols.barW, 14);
    const half = cols.barW / 2;
    const width = (Math.abs(team.luck) / maxLuck) * half;
    ctx.fillStyle = team.luck >= 0 ? p.good : p.bad;
    ctx.fillRect(team.luck >= 0 ? cols.barX + half : cols.barX + half - width, mid - 6, width, 12);
    ctx.fillStyle = p.tableSoft;
    ctx.fillRect(cols.barX + half - 1, mid - 12, 2, 24);

    ctx.textAlign = "right";
    ctx.fillStyle = team.luck >= 0 ? p.good : p.bad;
    ctx.font = `700 27px ${p.body}`;
    ctx.fillText(formatLuck(team.luck), cols.num, mid + 9);

    ctx.fillStyle = p.tableLine;
    ctx.fillRect(tableX, y + (index + 1) * ROW_H - 1, tableW, 1);
  });
  y += report.teams.length * ROW_H + 36;

  // Verdicts
  const cards: Array<{ label: string; team: LuckTeam | null; headline: string; text: string; tone: string }> = [
    { label: "LUCKIEST", team: report.luckiest, tone: p.good,
      headline: report.luckiest ? `${report.luckiest.teamName} ${formatLuck(report.luckiest.luck)}` : "-",
      text: report.luckiest ? luckReason(report.luckiest, report) : "" },
    { label: "UNLUCKIEST", team: report.unluckiest, tone: p.bad,
      headline: report.unluckiest ? `${report.unluckiest.teamName} ${formatLuck(report.unluckiest.luck)}` : "-",
      text: report.unluckiest ? luckReason(report.unluckiest, report) : "" },
  ];
  const gap = 18;
  const cardW = (W - PAD * 2 - gap) / 2;
  cards.forEach((card, index) => {
    const x = PAD + index * (cardW + gap);
    ctx.strokeStyle = card.tone;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, cardW, 150);
    ctx.textAlign = "center";
    ctx.fillStyle = card.tone;
    ctx.font = `700 18px ${p.label}`;
    ctx.fillText(card.label, x + cardW / 2, y + 36);
    ctx.fillStyle = p.ink;
    ctx.fillText(fitText(ctx, card.headline.toUpperCase(), cardW - 32, 32, 18, (px) => `900 ${px}px ${p.display}`), x + cardW / 2, y + 80);
    ctx.fillStyle = p.soft;
    ctx.font = `500 20px ${p.body}`;
    wrap(ctx, card.text, cardW - 32, 2).forEach((line, i) => ctx.fillText(line, x + cardW / 2, y + 112 + i * 24));
  });
  y += 170;

  // Footer
  ctx.textAlign = "left";
  ctx.fillStyle = p.accent;
  ctx.font = `700 20px ${SANS}`;
  ctx.fillText(BRAND_CREDIT, PAD, y + 50);
  drawBrandLockup(ctx, W - PAD, y + 44, 38, { ink: p.ink, align: "right" });
}

export async function luckGraphicBlob(input: LuckGraphicInput): Promise<Blob> {
  // Make sure the site fonts are ready before measuring text.
  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
  const canvas = document.createElement("canvas");
  drawLuckGraphic(canvas, input);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("The browser could not create this image."))), "image/png");
  });
}

export function luckGraphicFileName(leagueName: string, week: number | null): string {
  const slug = leagueName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "league";
  return `${slug}-luck-report${week != null ? `-week-${week}` : ""}.png`;
}
