import { BRAND_CREDIT, GRAPHIC_PALETTE as G, drawBrandLockup } from "@workspace/brand/canvas";

/**
 * Save charts that are on the page as one PNG in the site's colours. The image is composed
 * off-screen: a title, each chart with its heading, an optional legend, and the brand line.
 */
export interface ChartPart { element: HTMLElement | null; heading?: string }
export interface ChartLegendItem { label: string; color: string }

const SANS = "Outfit, Inter, system-ui, sans-serif";

/** A standalone copy of a chart's SVG with every CSS variable replaced by its current value. */
export function standaloneSvg(svg: SVGSVGElement, width: number, height: number): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const root = getComputedStyle(document.documentElement);
  const resolve = (text: string) => text.replace(/var\((--[\w-]+)\)/g, (_, name: string) => root.getPropertyValue(name).trim() || "0 0% 50%");
  for (const node of [clone, ...Array.from(clone.querySelectorAll("*"))]) {
    for (const attribute of Array.from(node.attributes)) if (attribute.value.includes("var(")) node.setAttribute(attribute.name, resolve(attribute.value));
    if (node.tagName.toLowerCase() === "text" && !node.getAttribute("font-family")) node.setAttribute("font-family", SANS);
  }
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width)); clone.setAttribute("height", String(height));
  return new XMLSerializer().serializeToString(clone);
}

const loadImage = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image); image.onerror = () => reject(new Error("The chart could not be drawn."));
  image.src = source;
});

export async function downloadCharts(input: { title: string; subtitle?: string; parts: ChartPart[]; legend?: ChartLegendItem[]; fileName: string }): Promise<void> {
  const scale = 2, pad = 36, gap = 24, headerH = input.subtitle ? 104 : 80;
  const charts: Array<{ image: HTMLImageElement; width: number; height: number; heading?: string }> = [];
  for (const part of input.parts) {
    const svg = part.element?.querySelector<SVGSVGElement>("svg.recharts-surface");
    if (!svg) continue;
    const box = svg.getBoundingClientRect();
    const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(standaloneSvg(svg, box.width, box.height))}`);
    charts.push({ image, width: box.width, height: box.height, heading: part.heading });
  }
  if (!charts.length) return;
  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
  const side = charts.length > 1;
  const width = pad * 2 + (side ? charts.reduce((sum, chart) => sum + chart.width, 0) + gap * (charts.length - 1) : charts[0].width);
  const chartH = Math.max(...charts.map((chart) => chart.height)) + (charts.some((chart) => chart.heading) ? 30 : 0);
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `600 13px ${SANS}`;
  // Wrap the legend into rows that fit the image.
  const rows: ChartLegendItem[][] = [];
  let rowWidth = 0;
  for (const item of input.legend ?? []) {
    const itemWidth = 24 + measure.measureText(item.label).width + 18;
    if (!rows.length || rowWidth + itemWidth > width - pad * 2) { rows.push([]); rowWidth = 0; }
    rows[rows.length - 1].push(item); rowWidth += itemWidth;
  }
  const legendH = rows.length ? rows.length * 24 + 12 : 0;
  const height = headerH + chartH + legendH + 76;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale; canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(scale, scale);
  const page = ctx.createLinearGradient(0, 0, 0, height);
  page.addColorStop(0, G.pageTop); page.addColorStop(1, G.pageBottom);
  ctx.fillStyle = page; ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
  ctx.fillStyle = G.green; ctx.font = `800 28px ${SANS}`; ctx.fillText(input.title, pad, 50);
  if (input.subtitle) { ctx.fillStyle = G.soft; ctx.font = `500 15px ${SANS}`; ctx.fillText(input.subtitle, pad, 78); }
  let x = pad;
  for (const chart of charts) {
    let y = headerH;
    if (chart.heading) { ctx.fillStyle = G.ink; ctx.font = `700 15px ${SANS}`; ctx.fillText(chart.heading, x, y + 16); y += 30; }
    ctx.drawImage(chart.image, x, y, chart.width, chart.height);
    x += chart.width + gap;
  }
  let y = headerH + chartH + 12;
  for (const row of rows) {
    let lx = pad;
    for (const item of row) {
      ctx.fillStyle = item.color; ctx.beginPath(); ctx.arc(lx + 6, y + 7, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = G.soft; ctx.font = `600 13px ${SANS}`; ctx.fillText(item.label, lx + 18, y + 12);
      lx += 24 + ctx.measureText(item.label).width + 18;
    }
    y += 24;
  }
  ctx.fillStyle = G.accent; ctx.font = `700 14px ${SANS}`; ctx.fillText(BRAND_CREDIT, pad, height - 30);
  drawBrandLockup(ctx, width - pad, height - 34, 26, { ink: G.ink, align: "right" });
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = input.fileName;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
