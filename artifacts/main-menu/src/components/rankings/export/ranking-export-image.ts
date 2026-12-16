import { BRAND_CREDIT, drawBrandLockup } from "@workspace/brand/canvas";
import { getInitials } from "../PlayerHeadshot";
import { formatDifference, type ExportRow, type RankingExport } from "./ranking-export";

/**
 * Native-canvas renderer (no existing image renderer in this checkout).
 * Pages are capped well inside every browser's canvas limits (Safari: 16.7M px area,
 * 16384px edge) — long lists split into numbered parts instead of being clipped.
 */
export const IMG_W = 1080;
export const MAX_PAGE_H = 7600; // 1080 × 7600 ≈ 8.2M px
const HEADER_H = 200;
const FOOTER_H = 64;
const ROW_H = 60;
const PAD = 40;
const TIER_LABEL_W = 170;
const CHIP_COLS = 3;
/** Two wrapped name lines + a meta line; comparison adds a labelled My/Mkt/Diff line. */
export const chipHeight = (exp: RankingExport) => (exp.lens === "comparison" ? 100 : 82);
const TIER_PAD = 10;

const C = {
  bg: "#0e1117", panel: "#161b24", line: "#262e3b", ink: "#eef1f5", muted: "#8a94a6",
  accent: "#e9b949", chip: "#1d2430", badge: "#2a3342", pos: { QB: "#e5735e", RB: "#5ec2a0", WR: "#6aa8e8", TE: "#e2a34f" } as Record<string, string>,
};
// Same sequence as TierBoard's tier colours.
const TIER_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#3b82f6", "#6366f1", "#a855f7", "#ec4899"];

export type ListSegment = { kind: "list"; rows: ExportRow[] };
export type TierSegment = { kind: "tier"; groupIndex: number; name: string; rows: ExportRow[]; continued: boolean; emptyText: string | null; unassigned: boolean };
export interface ImagePage { height: number; list?: ListSegment; tiers?: TierSegment[] }

const tierBlockH = (lines: number, ch: number) => Math.max(1, lines) * (ch + TIER_PAD) + TIER_PAD;

export function layoutPages(exp: RankingExport): ImagePage[] {
  const bodyMax = MAX_PAGE_H - HEADER_H - FOOTER_H;
  if (!exp.groups) {
    const per = Math.floor(bodyMax / ROW_H);
    const pages: ImagePage[] = [];
    for (let i = 0; i < Math.max(1, exp.rows.length); i += per) {
      const rows = exp.rows.slice(i, i + per);
      pages.push({ height: HEADER_H + FOOTER_H + Math.max(1, rows.length) * ROW_H, list: { kind: "list", rows } });
    }
    return pages;
  }
  const CHIP_H = chipHeight(exp);
  const pages: ImagePage[] = [];
  let cur: TierSegment[] = [];
  let used = 0;
  const flush = () => { pages.push({ height: HEADER_H + FOOTER_H + used, tiers: cur }); cur = []; used = 0; };
  exp.groups.forEach((g, groupIndex) => {
    const lines = Math.ceil(g.rows.length / CHIP_COLS);
    let offset = 0;
    let continued = false;
    for (;;) {
      const available = Math.floor((bodyMax - used - TIER_PAD) / (CHIP_H + TIER_PAD));
      if (available < 1) { flush(); continue; }
      const take = Math.min(available, Math.max(1, lines - offset));
      const rows = g.rows.slice(offset * CHIP_COLS, (offset + take) * CHIP_COLS);
      cur.push({ kind: "tier", groupIndex, name: g.name, rows, continued, unassigned: g.unassigned,
        emptyText: g.rows.length === 0 ? (g.total > 0 ? "No matching players in this tier" : g.unassigned ? "No unassigned players" : "Empty tier") : null });
      used += tierBlockH(take, CHIP_H);
      offset += take;
      continued = true;
      if (offset >= lines) break;
    }
  });
  if (cur.length || pages.length === 0) flush();
  return pages;
}

export type ImageSource = CanvasImageSource | null;
export interface RenderDeps {
  createCanvas?: (w: number, h: number) => HTMLCanvasElement;
  loadImage?: (url: string, signal?: AbortSignal) => Promise<ImageSource>;
  logoUrl?: string | null;
}

export function loadCorsImage(url: string, signal?: AbortSignal): Promise<ImageSource> {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(null); return; }
    const img = new Image();
    const finish = (image: ImageSource) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      img.onload = null;
      img.onerror = null;
      resolve(image);
    };
    const abort = () => { img.src = ""; finish(null); };
    const timer = setTimeout(() => finish(null), 5000);
    signal?.addEventListener("abort", abort, { once: true });
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function defaultCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

/** Greedy word wrap, shrinking the font until the full text fits in maxLines. */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number, sizes: number[], weight: string) {
  const words = text.split(/\s+/).filter(Boolean);
  let lines: string[] = [];
  for (const size of sizes) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    lines = [];
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (!line || ctx.measureText(next).width <= maxW) line = next;
      else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines && lines.every(l => ctx.measureText(l).width <= maxW)) return { size, lines };
  }
  // Extreme names only: keep smallest size, ellipsize the overflow rather than clipping silently.
  const kept = lines.slice(0, maxLines);
  kept[kept.length - 1] = fit(ctx, lines.slice(maxLines - 1).join(" "), maxW);
  return { size: sizes[sizes.length - 1], lines: kept.map(l => fit(ctx, l, maxW)) };
}

function headshot(ctx: CanvasRenderingContext2D, img: ImageSource, name: string, x: number, y: number, d: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = C.badge;
  ctx.fill();
  if (img) {
    ctx.clip();
    ctx.drawImage(img, x - d * 0.15, y, d * 1.3, d * 0.95);
  } else {
    ctx.fillStyle = C.muted;
    ctx.font = `700 ${Math.round(d * 0.36)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(getInitials(name), x + d / 2, y + d / 2 + 1);
  }
  ctx.restore();
}

function drawHeader(ctx: CanvasRenderingContext2D, exp: RankingExport, logo: ImageSource, part: string | null) {
  ctx.fillStyle = C.accent;
  ctx.fillRect(0, 0, IMG_W, 6);
  // The app icon is drawn from paths, so it shows even when images are skipped.
  void logo;
  drawBrandLockup(ctx, PAD, 54, 40, { ink: C.ink });
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "right";
  ctx.fillStyle = C.accent;
  ctx.font = "700 15px system-ui, sans-serif";
  ctx.fillText(exp.statusLabel.toUpperCase(), IMG_W - PAD, 62);
  ctx.textAlign = "left";
  ctx.fillStyle = C.ink;
  ctx.font = "800 42px system-ui, sans-serif";
  ctx.fillText(fit(ctx, exp.title, IMG_W - PAD * 2), PAD, 126);
  ctx.fillStyle = C.muted;
  ctx.font = "500 18px system-ui, sans-serif";
  const sub = [exp.setName, exp.meta, exp.filterNote, part].filter(Boolean).join("  ·  ");
  ctx.fillText(fit(ctx, sub, IMG_W - PAD * 2), PAD, 162);
  ctx.fillStyle = C.line;
  ctx.fillRect(PAD, HEADER_H - 12, IMG_W - PAD * 2, 1);
}

function drawFooter(ctx: CanvasRenderingContext2D, height: number) {
  ctx.fillStyle = C.muted;
  ctx.font = "500 14px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("Working rankings — not a published snapshot", PAD, height - 26);
  ctx.textAlign = "right";
  ctx.fillText(BRAND_CREDIT, IMG_W - PAD, height - 26);
}

function rankLabel(row: ExportRow, lens: RankingExport["lens"]) {
  if (lens === "market") return row.marketRank !== null ? String(row.marketRank) : "—";
  return String(row.rank);
}

/** Right edges of list columns; each column is ≥ 80px from its neighbour. */
export function listColumns(lens: RankingExport["lens"]) {
  const right = IMG_W - PAD;
  return lens === "comparison"
    ? { team: right - 340, pos: right - 250, market: right - 110, diff: right }
    : { team: right - 110, pos: right, market: null, diff: null };
}

function drawList(ctx: CanvasRenderingContext2D, exp: RankingExport, seg: ListSegment, images: Map<string, ImageSource>) {
  let y = HEADER_H;
  const col = listColumns(exp.lens);
  const nameX = PAD + 128;
  ctx.fillStyle = C.muted; ctx.font = "700 12px system-ui, sans-serif"; ctx.textBaseline = "alphabetic";
  ctx.textAlign = "right";
  ctx.fillText(exp.lens === "market" ? "MKT" : exp.lens === "comparison" ? "MY RANK" : "RANK", PAD + 52, HEADER_H - 20);
  ctx.fillText("TEAM", col.team, HEADER_H - 20);
  ctx.fillText("POS", col.pos, HEADER_H - 20);
  if (col.market !== null) ctx.fillText("MARKET", col.market, HEADER_H - 20);
  if (col.diff !== null) ctx.fillText("DIFF", col.diff, HEADER_H - 20);
  ctx.textAlign = "left";
  ctx.fillText("PLAYER", nameX, HEADER_H - 20);
  if (seg.rows.length === 0) {
    ctx.fillStyle = C.muted; ctx.font = "500 20px system-ui, sans-serif"; ctx.textAlign = "left";
    ctx.fillText("No players in this export.", PAD, y + 36);
  }
  seg.rows.forEach((row, i) => {
    if (i % 2 === 0) { ctx.fillStyle = C.panel; ctx.fillRect(PAD - 12, y, IMG_W - PAD * 2 + 24, ROW_H); }
    const mid = y + ROW_H / 2;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillStyle = C.accent;
    ctx.font = "800 24px system-ui, sans-serif";
    ctx.fillText(rankLabel(row, exp.lens), PAD + 52, mid);
    headshot(ctx, images.get(row.playerId) ?? null, row.playerName, PAD + 66, y + 8, ROW_H - 16);
    ctx.textAlign = "left";
    ctx.fillStyle = C.ink;
    const nameMax = col.team - 60 - nameX;
    const { size, lines } = wrapText(ctx, row.playerName, nameMax, 1, [22, 20, 18, 16], "700");
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    ctx.fillText(lines[0], nameX, mid);
    ctx.fillStyle = C.muted;
    ctx.font = "600 17px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(row.team ?? "FA", col.team, mid);
    ctx.fillStyle = C.pos[row.position ?? ""] ?? C.muted;
    ctx.font = "800 18px system-ui, sans-serif";
    ctx.fillText(row.posRank ?? row.position ?? "—", col.pos, mid);
    if (col.market !== null && col.diff !== null) {
      ctx.fillStyle = C.ink; ctx.font = "700 18px system-ui, sans-serif";
      ctx.fillText(row.marketRank !== null ? String(row.marketRank) : "—", col.market, mid);
      ctx.fillStyle = row.difference === null ? C.muted : row.difference > 0 ? "#5ec2a0" : row.difference < 0 ? "#e5735e" : C.muted;
      ctx.font = "800 18px system-ui, sans-serif";
      ctx.fillText(formatDifference(row.difference), col.diff, mid);
    }
    y += ROW_H;
  });
}

function drawTiers(ctx: CanvasRenderingContext2D, exp: RankingExport, segs: TierSegment[], images: Map<string, ImageSource>) {
  let y = HEADER_H;
  const CHIP_H = chipHeight(exp);
  const chipAreaX = PAD + TIER_LABEL_W + TIER_PAD;
  const chipW = (IMG_W - PAD - chipAreaX - TIER_PAD * (CHIP_COLS - 1)) / CHIP_COLS;
  for (const seg of segs) {
    const lines = Math.max(1, Math.ceil(seg.rows.length / CHIP_COLS));
    const h = tierBlockH(lines, CHIP_H);
    ctx.fillStyle = seg.unassigned ? C.badge : TIER_COLORS[seg.groupIndex % TIER_COLORS.length];
    ctx.fillRect(PAD, y, TIER_LABEL_W, h - 4);
    ctx.fillStyle = C.panel;
    ctx.fillRect(PAD + TIER_LABEL_W, y, IMG_W - PAD * 2 - TIER_LABEL_W, h - 4);
    ctx.fillStyle = seg.unassigned ? C.ink : "#10131a";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const maxLabelLines = Math.max(1, Math.min(4, Math.floor((h - 20 - (seg.continued ? 18 : 0)) / 20)));
    const label = wrapText(ctx, seg.name, TIER_LABEL_W - 16, maxLabelLines, [26, 22, 18, 16, 14], "800");
    ctx.font = `800 ${label.size}px system-ui, sans-serif`;
    const lh = label.size * 1.15;
    const top = y + (h - 4) / 2 - ((label.lines.length - 1) * lh) / 2 - (seg.continued ? 9 : 0);
    label.lines.forEach((l, k) => ctx.fillText(l, PAD + TIER_LABEL_W / 2, top + k * lh));
    if (seg.continued) { ctx.font = "600 13px system-ui, sans-serif"; ctx.fillText("(cont.)", PAD + TIER_LABEL_W / 2, top + (label.lines.length - 1) * lh + 22); }
    if (seg.emptyText) {
      ctx.fillStyle = C.muted; ctx.textAlign = "left"; ctx.font = "italic 500 17px system-ui, sans-serif";
      ctx.fillText(seg.emptyText, chipAreaX + 6, y + TIER_PAD + CHIP_H / 2);
    }
    seg.rows.forEach((row, i) => {
      const cx = chipAreaX + (i % CHIP_COLS) * (chipW + TIER_PAD);
      const cy = y + TIER_PAD + Math.floor(i / CHIP_COLS) * (CHIP_H + TIER_PAD);
      ctx.fillStyle = C.chip;
      ctx.fillRect(cx, cy, chipW, CHIP_H);
      const d = 48;
      headshot(ctx, images.get(row.playerId) ?? null, row.playerName, cx + 8, cy + 10, d);
      const tx = cx + d + 16;
      const tw = chipW - d - 22;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = C.ink;
      const name = wrapText(ctx, row.playerName, tw, 2, [17, 15, 13], "700");
      ctx.font = `700 ${name.size}px system-ui, sans-serif`;
      name.lines.forEach((l, k) => ctx.fillText(l, tx, cy + 24 + k * (name.size + 3)));
      ctx.fillStyle = C.pos[row.position ?? ""] ?? C.muted;
      ctx.font = "800 13px system-ui, sans-serif";
      const metaY = cy + 66;
      const meta = exp.lens === "market" ? `  ·  Mkt ${row.marketRank ?? "—"}` : "";
      ctx.fillText(fit(ctx, `${row.posRank ?? row.position ?? "—"}  ${row.team ?? "FA"}${meta}`, tw), tx, metaY);
      if (exp.lens === "comparison") {
        ctx.fillStyle = C.muted;
        ctx.font = "700 13px system-ui, sans-serif";
        ctx.fillText(fit(ctx, `My ${row.rank}  ·  Mkt ${row.marketRank ?? "—"}  ·  Diff ${formatDifference(row.difference)}`, chipW - 16), cx + 8, cy + 88);
      }
    });
    y += h;
  }
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error("The browser could not encode this image."))), "image/png");
    } catch (error) {
      reject(error);
    }
  });
}

const IMAGE_LOADING_BUDGET_MS = 10_000;

async function loadAll(urls: Map<string, string>, logoUrl: string | null | undefined, load: (url: string, signal?: AbortSignal) => Promise<ImageSource>) {
  const out = new Map<string, ImageSource>();
  const entries = [...urls];
  if (!entries.length && !logoUrl) return { images: out, logo: null };
  const controller = new AbortController();
  let expired = false;
  let logo: ImageSource = null;
  let next = 0;
  const worker = async () => {
    while (!expired && next < entries.length) {
      const [id, url] = entries[next++];
      const image = await Promise.resolve().then(() => load(url, controller.signal)).catch(() => null);
      if (!expired) out.set(id, image);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<void>(resolve => {
      timer = setTimeout(() => { expired = true; controller.abort(); resolve(); }, IMAGE_LOADING_BUDGET_MS);
    });
    const loading = Promise.all([
      ...Array.from({ length: Math.min(8, entries.length) }, worker),
      ...(logoUrl ? [Promise.resolve().then(() => load(logoUrl, controller.signal)).then(image => {
        if (!expired) logo = image;
      }).catch(() => {})] : []),
    ]);
    await Promise.race([loading, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    expired = true;
    controller.abort();
  }
  return { images: out, logo };
}

export interface RenderResult { blobs: Blob[]; missingHeadshots: number; usedInitialsFallback: boolean }

export async function renderRankingImages(
  exp: RankingExport,
  resolveHeadshot: (id: string) => string | null,
  deps: RenderDeps = {},
): Promise<RenderResult> {
  const make = deps.createCanvas ?? defaultCanvas;
  const load = deps.loadImage ?? loadCorsImage;
  const urls = new Map<string, string>();
  for (const r of exp.rows) {
    const url = resolveHeadshot(r.playerId); // existing resolver only
    if (url) urls.set(r.playerId, url);
  }
  const { images, logo } = await loadAll(urls, deps.logoUrl, load);
  const pages = layoutPages(exp);

  const draw = (withImages: boolean) => Promise.all(pages.map((page, i) => {
    const canvas = make(IMG_W, page.height);
    canvas.width = IMG_W; canvas.height = page.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image export isn't supported in this browser.");
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, IMG_W, page.height);
    const imgs = withImages ? images : new Map<string, ImageSource>();
    drawHeader(ctx, exp, withImages ? logo : null, pages.length > 1 ? `Part ${i + 1} of ${pages.length}` : null);
    if (page.list) drawList(ctx, exp, page.list, imgs);
    if (page.tiers) drawTiers(ctx, exp, page.tiers, imgs);
    drawFooter(ctx, page.height);
    return toBlob(canvas);
  }));

  const missing = exp.rows.filter(r => !images.get(r.playerId)).length;
  try {
    return { blobs: await draw(true), missingHeadshots: missing, usedInitialsFallback: false };
  } catch (error) {
    // A headshot host without CORS taints the canvas; redraw with initials instead of failing.
    if ((error as Error)?.name !== "SecurityError") throw error;
    return { blobs: await draw(false), missingHeadshots: exp.rows.length, usedInitialsFallback: true };
  }
}
