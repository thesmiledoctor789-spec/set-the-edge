/**
 * Brand drawing for generated graphics (canvas PNGs). No React and no image
 * loading: the app icon is drawn from paths, so it can never fail to load or
 * taint a canvas. Every downloadable graphic in the suite should take its
 * icon, name and credit line from here.
 *
 * The icon is the same drawing as BrandPlayMark in BrandLogo.tsx and the
 * home-screen icon built by scripts/brand/build-icons.py.
 */

export const BRAND_NAME = "Set the Edge";
/** The wordmark is set as one word in two colors. */
export const BRAND_WORDMARK = ["SetThe", "Edge"] as const;
/** Credit line printed on graphics: the suite's web address. */
export const BRAND_CREDIT = "settheedge.app";

export const BRAND_COLORS = {
  green: "#163F33",
  cream: "#FCF9F1",
  orange: "#D9652A",
} as const;

/**
 * The palette for generated graphics: the site's cream page, green ink and
 * orange accent. Graphics should take their colors from here so they stay in
 * step with the site (lib/brand/src/theme.css).
 */
export const GRAPHIC_PALETTE = {
  pageTop: "#FBF7EC",
  page: "#F7F2E6",
  pageBottom: "#F3EDDD",
  panel: "#FFFCF5",
  panelHead: "#EFE8D6",
  chip: "#F0E9D8",
  line: "#D9D0BA",
  rowLine: "#E8E0CC",
  ink: "#12302A",
  soft: "#55675F",
  faint: "#8A968F",
  /** Header bands and solid fills. */
  green: "#163F33",
  onGreen: "#FCF9F1",
  /** Orange dark enough for text on cream. */
  accent: "#C8571F",
  /** Orange light enough for text on green. */
  accentOnGreen: "#EC8046",
  onAccent: "#FCF9F1",
  good: "#1F8A55",
  bad: "#C7362F",
  blue: "#1F5FBF",
} as const;

const WORDMARK_FONT = "Outfit, Inter, system-ui, sans-serif";

/**
 * The app icon: cream X's and O's with the orange route arrow on a green
 * rounded square. `x`,`y` is the top-left corner. The orange border keeps it
 * visible on dark backgrounds; pass `border: false` on light ones if wanted.
 */
export function drawBrandAppIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  options: { border?: boolean } = {},
): void {
  const k = size / 40;
  const radius = 9 * k;
  ctx.save();
  ctx.translate(x, y);

  const square = (inset: number, r: number) => {
    const s = size - inset * 2;
    ctx.beginPath();
    ctx.moveTo(inset + r, inset);
    ctx.arcTo(inset + s, inset, inset + s, inset + s, r);
    ctx.arcTo(inset + s, inset + s, inset, inset + s, r);
    ctx.arcTo(inset, inset + s, inset, inset, r);
    ctx.arcTo(inset, inset, inset + s, inset, r);
    ctx.closePath();
  };
  square(0, radius);
  ctx.fillStyle = BRAND_COLORS.green;
  ctx.fill();
  if (options.border !== false) {
    const w = 1.6 * k;
    square(w / 2, radius - w / 2);
    ctx.lineWidth = w;
    ctx.strokeStyle = BRAND_COLORS.orange;
    ctx.stroke();
  }

  // The diagram sits inside the square with a margin.
  ctx.translate(4.5 * k, 4.5 * k);
  ctx.scale(0.775 * k, 0.775 * k);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = BRAND_COLORS.cream;
  ctx.lineWidth = 2.7;
  for (const [cx, cy] of [[6.5, 18.5], [14.5, 10.5], [25, 6.5]] as const) {
    ctx.beginPath();
    ctx.moveTo(cx - 2.7, cy - 2.7);
    ctx.lineTo(cx + 2.7, cy + 2.7);
    ctx.moveTo(cx + 2.7, cy - 2.7);
    ctx.lineTo(cx - 2.7, cy + 2.7);
    ctx.stroke();
  }
  for (const [cx, cy] of [[8.5, 29], [17, 22.5], [26, 18]] as const) {
    ctx.beginPath();
    ctx.arc(cx, cy, 3.1, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = BRAND_COLORS.orange;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(13, 36.5);
  ctx.quadraticCurveTo(31, 35.5, 34, 14);
  ctx.stroke();
  ctx.fillStyle = BRAND_COLORS.orange;
  ctx.beginPath();
  ctx.moveTo(34.2, 5.5);
  ctx.lineTo(39.2, 15.1);
  ctx.lineTo(28, 13.7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Width of the wordmark at a given pixel size, for right- or center-aligning. */
export function measureBrandWordmark(ctx: CanvasRenderingContext2D, px: number): number {
  ctx.save();
  ctx.font = `italic 800 ${px}px ${WORDMARK_FONT}`;
  const width = ctx.measureText(BRAND_WORDMARK[0]).width + ctx.measureText(BRAND_WORDMARK[1]).width;
  ctx.restore();
  return width;
}

/**
 * "SetTheEdge" in italic bold, "Edge" in orange. `x` is the left edge and `y`
 * follows the context's current textBaseline. `ink` is the color of "SetThe":
 * green on light graphics, a light color on dark ones. Returns the width.
 */
export function drawBrandWordmark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  px: number,
  ink: string = BRAND_COLORS.green,
): number {
  const baseline = ctx.textBaseline;
  ctx.save();
  ctx.textBaseline = baseline;
  ctx.textAlign = "left";
  ctx.font = `italic 800 ${px}px ${WORDMARK_FONT}`;
  ctx.fillStyle = ink;
  ctx.fillText(BRAND_WORDMARK[0], x, y);
  const first = ctx.measureText(BRAND_WORDMARK[0]).width;
  ctx.fillStyle = BRAND_COLORS.orange;
  ctx.fillText(BRAND_WORDMARK[1], x + first, y);
  const width = first + ctx.measureText(BRAND_WORDMARK[1]).width;
  ctx.restore();
  return width;
}

/**
 * App icon followed by the wordmark, vertically centered on `cy`. `align`
 * says which edge `x` is. Returns the total width.
 */
export function drawBrandLockup(
  ctx: CanvasRenderingContext2D,
  x: number,
  cy: number,
  iconSize: number,
  options: { ink?: string; align?: "left" | "right" | "center"; border?: boolean } = {},
): number {
  const px = Math.round(iconSize * 0.62);
  const gap = Math.round(iconSize * 0.28);
  const total = iconSize + gap + measureBrandWordmark(ctx, px);
  const left = options.align === "right" ? x - total : options.align === "center" ? x - total / 2 : x;
  drawBrandAppIcon(ctx, left, cy - iconSize / 2, iconSize, { border: options.border });
  ctx.save();
  ctx.textBaseline = "middle";
  drawBrandWordmark(ctx, left + iconSize + gap, cy + 1, px, options.ink);
  ctx.restore();
  return total;
}
