import { BRAND_CREDIT, GRAPHIC_PALETTE as G, drawBrandLockup } from "@workspace/brand/canvas";

/**
 * Shareable card for one trade, drawn off-screen in the site's colours and saved as a PNG.
 * With the grade on, each side's market value is totalled at the bottom and a winner named.
 */
export interface TradeGraphicSide { teamName: string; players: Array<{ name: string; position: string | null; value: number | null }>; extras: string[]; total: number | null }
export interface TradeGraphicInput { leagueName: string; when: string; sides: TradeGraphicSide[]; grade: boolean; valueLabel: string }

const W = 1080;
const PAD = 56;
const SANS = "Outfit, Inter, system-ui, sans-serif";
const ROW = 54;

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number, size: number, min: number, weight: number): string {
  for (let px = size; px >= min; px -= 1) {
    ctx.font = `${weight} ${px}px ${SANS}`;
    if (ctx.measureText(text).width <= max) return text;
  }
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > max) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** Who got more value, with sides within 8% called even. Null when a side has no total. */
export function tradeGraphicWinner(sides: readonly TradeGraphicSide[]): { index: number | null; even: boolean } | null {
  if (sides.length !== 2 || sides.some((side) => side.total == null)) return null;
  const [a, b] = [sides[0].total!, sides[1].total!];
  const bigger = Math.max(a, b);
  if (bigger <= 0 || Math.abs(a - b) / bigger <= 0.08) return { index: null, even: true };
  return { index: a > b ? 0 : 1, even: false };
}

export function tradeGraphicHeight(input: TradeGraphicInput): number {
  const rows = Math.max(1, ...input.sides.map((side) => side.players.length + side.extras.length));
  return 250 + 86 + rows * ROW + 36 + (input.grade ? 190 : 0) + 96;
}

export function drawTradeGraphic(canvas: HTMLCanvasElement, input: TradeGraphicInput): void {
  const H = tradeGraphicHeight(input);
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");
  const page = ctx.createLinearGradient(0, 0, 0, H);
  page.addColorStop(0, G.pageTop); page.addColorStop(1, G.pageBottom);
  ctx.fillStyle = page; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";

  ctx.textAlign = "center";
  ctx.fillStyle = G.soft; ctx.font = `600 28px ${SANS}`;
  ctx.fillText(fitText(ctx, input.leagueName.toUpperCase(), W - PAD * 2, 28, 18, 600), W / 2, 92);
  ctx.fillStyle = G.green; ctx.font = `900 92px ${SANS}`;
  ctx.fillText("TRADE", W / 2, 186);
  ctx.fillStyle = G.accent; ctx.font = `700 22px ${SANS}`;
  ctx.fillText(input.when.toUpperCase(), W / 2, 226);

  const winner = input.grade ? tradeGraphicWinner(input.sides) : null;
  const gap = 24;
  const colW = (W - PAD * 2 - gap * (input.sides.length - 1)) / input.sides.length;
  const rows = Math.max(1, ...input.sides.map((side) => side.players.length + side.extras.length));
  const top = 250;
  input.sides.forEach((side, index) => {
    const x = PAD + index * (colW + gap);
    const won = winner?.index === index;
    ctx.fillStyle = G.panel; ctx.fillRect(x, top, colW, 86 + rows * ROW + 12);
    ctx.fillStyle = won ? G.accent : G.green; ctx.fillRect(x, top, colW, 70);
    ctx.fillStyle = G.onGreen; ctx.textAlign = "left";
    ctx.fillText(fitText(ctx, side.teamName, colW - 150, 30, 18, 800), x + 20, top + 45);
    ctx.textAlign = "right"; ctx.font = `700 17px ${SANS}`;
    ctx.fillText(won ? "WINNER" : "GETS", x + colW - 20, top + 44);
    let y = top + 86;
    const line = (label: string, tag: string | null, value: string | null) => {
      ctx.textAlign = "left"; ctx.fillStyle = G.ink;
      const text = fitText(ctx, label, colW - 40 - (value ? 110 : 0) - (tag ? 60 : 0), 26, 17, 700);
      ctx.fillText(text, x + 20, y + 34);
      if (tag) { const w = ctx.measureText(text).width; ctx.fillStyle = G.soft; ctx.font = `700 16px ${SANS}`; ctx.fillText(tag, x + 30 + w, y + 33); }
      if (value) { ctx.textAlign = "right"; ctx.fillStyle = G.soft; ctx.font = `600 22px ${SANS}`; ctx.fillText(value, x + colW - 20, y + 34); }
      ctx.fillStyle = G.rowLine; ctx.fillRect(x + 20, y + ROW - 1, colW - 40, 1);
      y += ROW;
    };
    if (!side.players.length && !side.extras.length) line("Nothing", null, null);
    for (const player of side.players) line(player.name, player.position, input.grade && player.value != null ? Math.round(player.value).toLocaleString() : null);
    for (const extra of side.extras) line(extra, null, null);
  });

  let y = top + 86 + rows * ROW + 36;
  if (input.grade) {
    ctx.textAlign = "center"; ctx.fillStyle = G.soft; ctx.font = `700 18px ${SANS}`;
    ctx.fillText(input.valueLabel.toUpperCase(), W / 2, y + 20);
    input.sides.forEach((side, index) => {
      const cx = PAD + index * (colW + gap) + colW / 2;
      ctx.fillStyle = winner?.index === index ? G.accent : G.ink; ctx.font = `900 58px ${SANS}`;
      ctx.fillText(side.total == null ? "-" : Math.round(side.total).toLocaleString(), cx, y + 88);
    });
    ctx.fillStyle = G.green;
    const verdict = !winner ? "Not enough value history to call it" : winner.even ? "Even trade" : `${input.sides[winner.index!].teamName} wins`;
    ctx.fillText(fitText(ctx, verdict, W - PAD * 2, 40, 22, 900), W / 2, y + 150);
    y += 190;
  }
  ctx.textAlign = "left"; ctx.fillStyle = G.accent; ctx.font = `700 20px ${SANS}`;
  ctx.fillText(BRAND_CREDIT, PAD, y + 50);
  drawBrandLockup(ctx, W - PAD, y + 44, 38, { ink: G.ink, align: "right" });
}

/** Draw off-screen and save. Nothing is added to the page. */
export async function downloadCanvasImage(draw: (canvas: HTMLCanvasElement) => void, fileName: string): Promise<void> {
  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
  const canvas = document.createElement("canvas");
  draw(canvas);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The browser could not create this image."))), "image/png"));
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = fileName;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "league";
