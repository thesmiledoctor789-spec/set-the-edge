import {
  buildBracket,
  computeDivisionStandings,
  computeRecords,
  computeSeeding,
  getTeam,
  type PlayoffMatchup,
  type PlayoffPicks,
  type PickMap,
  type TeamRecord,
} from "@/lib/season";

/**
 * Shareable season prediction, drawn straight onto a canvas and saved as a
 * PNG. Drawing by hand (instead of screenshotting the page) means every row
 * is laid out on one measured center line, so logos, numbers and team codes
 * always sit level and a record like 6-10-1 never wraps.
 */

const C = {
  pageTop: "#14171d",
  pageBottom: "#0b0d11",
  card: "#171a21",
  cardHead: "#1e222b",
  line: "#272c36",
  rowLine: "#20242d",
  ink: "#f2f3f5",
  soft: "#8b93a3",
  faint: "#5d6575",
  accent: "#ffc61a",
  accentInk: "#141414",
  accentTint: "rgba(255, 198, 26, 0.12)",
  afc: "#e5484d",
  nfc: "#4c8dff",
};

const DISPLAY = "Outfit, Inter, system-ui, sans-serif";
const BODY = "Inter, system-ui, sans-serif";

export const GRAPHIC_W = 1080;
const PAD = 48;
const GAP = 24;
const COL_W = (GRAPHIC_W - PAD * 2 - GAP) / 2;

const HEADER_H = 150;
const SECTION_H = 64;
const DIV_HEAD_H = 46;
const DIV_COLS_H = 30;
const DIV_ROW_H = 50;
const DIV_CARD_H = DIV_HEAD_H + DIV_COLS_H + DIV_ROW_H * 4;
const DIV_GAP = 20;
const STANDINGS_H = SECTION_H + DIV_CARD_H * 4 + DIV_GAP * 3;

const BOX_H = 52;
const BOX_W = 196;
const ROUND_LABEL_H = 44;
const MATCH_GAP = 12;
const CHAMP_H = 108;
const FOOTER_H = 84;

const ROUNDS: Array<{ round: PlayoffMatchup["round"]; label: string; count: number }> = [
  { round: "WC", label: "WILD CARD", count: 3 },
  { round: "DIV", label: "DIVISIONAL", count: 2 },
  { round: "CONF", label: "CONFERENCE CHAMPIONSHIP", count: 1 },
];

function roundHeight(count: number) {
  return ROUND_LABEL_H + count * BOX_H + (count - 1) * MATCH_GAP + 28;
}

const BRACKET_H =
  SECTION_H + 44 + 20 +
  ROUNDS.reduce((sum, r) => sum + roundHeight(r.count), 0) +
  roundHeight(1) + CHAMP_H;

export const GRAPHIC_H = HEADER_H + 32 + STANDINGS_H + 40 + BRACKET_H + FOOTER_H;

export interface PredictionGraphicInput {
  picks: PickMap;
  playoffPicks: PlayoffPicks;
  season: number;
}

export function formatRecord(r: TeamRecord | undefined): string {
  if (!r) return "0-0";
  return r.ties ? `${r.wins}-${r.losses}-${r.ties}` : `${r.wins}-${r.losses}`;
}

type Logos = Map<string, HTMLImageElement | null>;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadLogos(abbrs: Iterable<string>): Promise<Logos> {
  const unique = [...new Set(abbrs)];
  const images = await Promise.all(unique.map((abbr) => loadImage(getTeam(abbr).logo)));
  return new Map(unique.map((abbr, i) => [abbr, images[i]]));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Shrink the font until the text fits; never wrap. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, family: string, max: number) {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (s > 10 && ctx.measureText(text).width > max) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${family}`;
  }
}

/** Draw a logo centered on (cx, cy), or a lettered disc if it didn't load. */
function drawLogo(ctx: CanvasRenderingContext2D, logos: Logos, abbr: string, cx: number, cy: number, size: number) {
  const img = logos.get(abbr);
  if (img && img.naturalWidth > 0) {
    const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
    return;
  }
  ctx.fillStyle = getTeam(abbr).color || C.line;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  fitFont(ctx, abbr, 800, Math.round(size * 0.34), DISPLAY, size * 0.78);
  ctx.fillText(abbr, cx, cy + 1);
  ctx.textAlign = "left";
}

function drawWordmark(ctx: CanvasRenderingContext2D, x: number, cy: number) {
  // DI mark
  const mark = 64;
  roundRect(ctx, x, cy - mark / 2, mark, mark, 14);
  ctx.fillStyle = "#111111";
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.font = `italic 800 34px ${DISPLAY}`;
  const dW = ctx.measureText("D").width;
  const iW = ctx.measureText("I").width;
  const markX = x + (mark - (dW + iW - 2)) / 2;
  ctx.fillStyle = C.ink;
  ctx.fillText("D", markX, cy + 1);
  ctx.fillStyle = C.accent;
  ctx.fillText("I", markX + dW - 2, cy + 1);

  // DraftIQu wordmark
  let tx = x + mark + 18;
  ctx.font = `italic 800 44px ${DISPLAY}`;
  ctx.fillStyle = C.ink;
  ctx.fillText("Draft", tx, cy + 1);
  tx += ctx.measureText("Draft").width;
  ctx.fillStyle = C.accent;
  ctx.fillText("IQ", tx, cy + 1);
  tx += ctx.measureText("IQ").width;
  ctx.font = `italic 800 25px ${DISPLAY}`;
  ctx.fillText("u", tx, cy + 13);
}

function drawSectionTitle(ctx: CanvasRenderingContext2D, title: string, y: number) {
  const cy = y + SECTION_H / 2;
  ctx.fillStyle = C.accent;
  ctx.fillRect(PAD, cy - 13, 5, 26);
  ctx.textAlign = "left";
  ctx.fillStyle = C.ink;
  ctx.font = `800 28px ${DISPLAY}`;
  ctx.fillText(title, PAD + 18, cy + 1);
}

function drawDivision(
  ctx: CanvasRenderingContext2D,
  logos: Logos,
  standing: { conference: string; division: string; teams: string[] },
  records: Record<string, TeamRecord>,
  seedOf: Record<string, number>,
  x: number,
  y: number,
) {
  const confColor = standing.conference === "AFC" ? C.afc : C.nfc;
  roundRect(ctx, x, y, COL_W, DIV_CARD_H, 12);
  ctx.fillStyle = C.card;
  ctx.fill();
  ctx.save();
  ctx.clip();

  // Title bar
  ctx.fillStyle = C.cardHead;
  ctx.fillRect(x, y, COL_W, DIV_HEAD_H);
  ctx.fillStyle = confColor;
  ctx.fillRect(x, y, 6, DIV_HEAD_H);
  const titleY = y + DIV_HEAD_H / 2;
  ctx.textAlign = "left";
  ctx.font = `800 20px ${DISPLAY}`;
  ctx.fillStyle = confColor;
  ctx.fillText(standing.conference, x + 22, titleY + 1);
  const confW = ctx.measureText(`${standing.conference} `).width;
  ctx.fillStyle = C.ink;
  ctx.fillText(standing.division.toUpperCase(), x + 22 + confW, titleY + 1);

  // Column grid shared by the header and every row, so they always line up.
  const RECORD_W = 76;
  const col = {
    rank: x + 22,
    logo: x + 72,
    team: x + 102,
    record: x + COL_W - 22,
    seedRight: x + COL_W - 22 - RECORD_W - 10,
  };

  const colsY = y + DIV_HEAD_H + DIV_COLS_H / 2;
  ctx.font = `700 12px ${BODY}`;
  ctx.fillStyle = C.faint;
  ctx.textAlign = "left";
  ctx.fillText("#", col.rank, colsY);
  ctx.fillText("TEAM", col.team, colsY);
  ctx.textAlign = "right";
  ctx.fillText("W-L-T", col.record, colsY);
  ctx.fillStyle = C.line;
  ctx.fillRect(x, y + DIV_HEAD_H + DIV_COLS_H - 1, COL_W, 1);

  standing.teams.forEach((abbr, i) => {
    const rowTop = y + DIV_HEAD_H + DIV_COLS_H + i * DIV_ROW_H;
    const cy = rowTop + DIV_ROW_H / 2;
    if (i > 0) {
      ctx.fillStyle = C.rowLine;
      ctx.fillRect(x + 16, rowTop, COL_W - 32, 1);
    }
    ctx.textAlign = "left";
    ctx.fillStyle = C.soft;
    ctx.font = `700 17px ${BODY}`;
    ctx.fillText(String(i + 1), col.rank, cy);

    drawLogo(ctx, logos, abbr, col.logo, cy, 32);

    ctx.textAlign = "left";
    ctx.fillStyle = C.ink;
    ctx.font = `700 19px ${BODY}`;
    ctx.fillText(abbr, col.team, cy);
    const nameX = col.team + ctx.measureText(abbr).width + 10;

    // Seed pill sits in its own slot just left of the record column.
    let nameLimit = col.seedRight;
    const seed = seedOf[abbr];
    if (seed) {
      const label = `#${seed} SEED`;
      ctx.font = `800 11px ${BODY}`;
      const w = ctx.measureText(label).width + 16;
      const px = col.seedRight - w;
      nameLimit = px;
      roundRect(ctx, px, cy - 10, w, 20, 10);
      ctx.fillStyle = seed === 1 ? C.accent : C.accentTint;
      ctx.fill();
      ctx.fillStyle = seed === 1 ? C.accentInk : C.accent;
      ctx.textAlign = "center";
      ctx.fillText(label, px + w / 2, cy + 0.5);
    }

    ctx.textAlign = "left";
    ctx.fillStyle = C.faint;
    ctx.font = `500 15px ${BODY}`;
    const short = getTeam(abbr).short;
    if (nameX + ctx.measureText(short).width < nameLimit - 12) ctx.fillText(short, nameX, cy);

    ctx.textAlign = "right";
    ctx.fillStyle = i === 0 ? C.accent : C.ink;
    fitFont(ctx, formatRecord(records[abbr]), 800, 20, DISPLAY, RECORD_W);
    ctx.fillText(formatRecord(records[abbr]), col.record, cy + 1);
  });
  ctx.restore();
}

function drawTeamBox(
  ctx: CanvasRenderingContext2D,
  logos: Logos,
  abbr: string | null,
  seed: number | null,
  isWinner: boolean,
  x: number,
  y: number,
  w: number,
) {
  roundRect(ctx, x, y, w, BOX_H, 10);
  ctx.fillStyle = isWinner ? C.accentTint : C.card;
  ctx.fill();
  ctx.strokeStyle = isWinner ? C.accent : C.line;
  ctx.lineWidth = isWinner ? 2 : 1.5;
  ctx.stroke();

  // Fixed slots: [seed][logo][ABBR] on one center line, identical in every box.
  const cy = y + BOX_H / 2;
  if (!abbr) {
    ctx.textAlign = "center";
    ctx.fillStyle = C.faint;
    ctx.font = `600 16px ${BODY}`;
    ctx.fillText("TBD", x + w / 2, cy);
    return;
  }
  ctx.textAlign = "left";
  ctx.fillStyle = C.soft;
  ctx.font = `700 14px ${BODY}`;
  if (seed != null) ctx.fillText(`#${seed}`, x + 14, cy);
  drawLogo(ctx, logos, abbr, x + 66, cy, 32);
  ctx.textAlign = "left";
  ctx.fillStyle = isWinner ? C.accent : C.ink;
  ctx.font = `800 19px ${DISPLAY}`;
  ctx.fillText(abbr, x + 92, cy + 1);
  if (isWinner) {
    // Small check mark on the right edge
    const mx = x + w - 24;
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(mx - 6, cy);
    ctx.lineTo(mx - 1, cy + 5);
    ctx.lineTo(mx + 8, cy - 5);
    ctx.stroke();
  }
}

function drawMatchup(
  ctx: CanvasRenderingContext2D,
  logos: Logos,
  m: PlayoffMatchup | undefined,
  winner: string | undefined,
  centerX: number,
  y: number,
  vs = "@",
) {
  const sepW = 36;
  const left = centerX - sepW / 2 - BOX_W;
  const right = centerX + sepW / 2;
  drawTeamBox(ctx, logos, m?.away ?? null, m?.awaySeed ?? null, !!m?.away && winner === m.away, left, y, BOX_W);
  drawTeamBox(ctx, logos, m?.home ?? null, m?.homeSeed ?? null, !!m?.home && winner === m.home, right, y, BOX_W);
  ctx.textAlign = "center";
  ctx.fillStyle = C.faint;
  ctx.font = `700 16px ${BODY}`;
  ctx.fillText(vs, centerX, y + BOX_H / 2);
}

function drawRoundLabel(ctx: CanvasRenderingContext2D, label: string, y: number) {
  const cy = y + ROUND_LABEL_H / 2 - 4;
  ctx.font = `700 14px ${BODY}`;
  const w = ctx.measureText(label).width;
  const cx = GRAPHIC_W / 2;
  ctx.fillStyle = C.line;
  ctx.fillRect(PAD, cy, cx - w / 2 - 18 - PAD, 1);
  ctx.fillRect(cx + w / 2 + 18, cy, GRAPHIC_W - PAD - (cx + w / 2 + 18), 1);
  ctx.textAlign = "center";
  ctx.fillStyle = C.soft;
  ctx.fillText(label, cx, cy + 1);
}

export function drawPredictionGraphic(canvas: HTMLCanvasElement, input: PredictionGraphicInput, logos: Logos, scale = 2) {
  const { picks, playoffPicks, season } = input;
  const records = computeRecords(picks);
  const standings = computeDivisionStandings(picks, records);
  const seeding = computeSeeding(picks, records);
  const bracket = buildBracket(seeding, playoffPicks);
  const seedOf: Record<string, number> = {};
  for (const { seeds } of seeding) seeds.forEach((abbr, i) => (seedOf[abbr] = i + 1));

  const W = GRAPHIC_W;
  const H = GRAPHIC_H;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, C.pageTop);
  bg.addColorStop(1, C.pageBottom);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = "#0a0b0e";
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.fillStyle = C.accent;
  ctx.fillRect(0, HEADER_H - 4, W, 4);
  drawWordmark(ctx, PAD, HEADER_H / 2 - 2);
  ctx.textAlign = "right";
  ctx.fillStyle = C.ink;
  ctx.font = `800 30px ${DISPLAY}`;
  ctx.fillText("NFL SEASON PREDICTOR", W - PAD, HEADER_H / 2 - 18);
  ctx.fillStyle = C.accent;
  ctx.font = `700 18px ${BODY}`;
  ctx.fillText(`MY ${season} PREDICTIONS`, W - PAD, HEADER_H / 2 + 18);

  // Standings
  let y = HEADER_H + 32;
  drawSectionTitle(ctx, "PREDICTED STANDINGS", y);
  y += SECTION_H;
  const afc = standings.filter((s) => s.conference === "AFC");
  const nfc = standings.filter((s) => s.conference === "NFC");
  for (let i = 0; i < 4; i += 1) {
    const rowY = y + i * (DIV_CARD_H + DIV_GAP);
    drawDivision(ctx, logos, afc[i], records, seedOf, PAD, rowY);
    drawDivision(ctx, logos, nfc[i], records, seedOf, PAD + COL_W + GAP, rowY);
  }
  y += DIV_CARD_H * 4 + DIV_GAP * 3 + 40;

  // Bracket
  drawSectionTitle(ctx, "PLAYOFF BRACKET", y);
  y += SECTION_H;
  const afcX = PAD + COL_W / 2;
  const nfcX = PAD + COL_W + GAP + COL_W / 2;
  for (const [label, cx, color] of [["AFC", afcX, C.afc], ["NFC", nfcX, C.nfc]] as const) {
    roundRect(ctx, cx - COL_W / 2, y, COL_W, 44, 10);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 22px ${DISPLAY}`;
    ctx.fillText(label, cx, y + 23);
  }
  y += 44 + 20;

  for (const { round, label, count } of ROUNDS) {
    drawRoundLabel(ctx, label, y);
    const top = y + ROUND_LABEL_H;
    // Divider between the conferences, only alongside the games.
    ctx.fillStyle = C.line;
    ctx.fillRect(GRAPHIC_W / 2 - 0.5, top, 1, count * BOX_H + (count - 1) * MATCH_GAP);
    for (const [conf, cx] of [["AFC", afcX], ["NFC", nfcX]] as const) {
      const games = bracket.filter((m) => m.round === round && m.conference === conf);
      for (let i = 0; i < count; i += 1) {
        const m = games[i];
        drawMatchup(ctx, logos, m, m ? playoffPicks[m.id] : undefined, cx, top + i * (BOX_H + MATCH_GAP));
      }
    }
    y += roundHeight(count);
  }

  const sb = bracket.find((m) => m.round === "SB");
  const champion = playoffPicks["SB"];
  drawRoundLabel(ctx, "SUPER BOWL", y);
  drawMatchup(ctx, logos, sb, champion, W / 2, y + ROUND_LABEL_H, "vs");
  y += roundHeight(1);

  // Champion banner
  const bannerW = W - PAD * 2;
  roundRect(ctx, PAD, y, bannerW, CHAMP_H - 20, 14);
  const gold = ctx.createLinearGradient(PAD, 0, PAD + bannerW, 0);
  gold.addColorStop(0, "rgba(255, 198, 26, 0.20)");
  gold.addColorStop(1, "rgba(255, 198, 26, 0.06)");
  ctx.fillStyle = gold;
  ctx.fill();
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  const bannerCy = y + (CHAMP_H - 20) / 2;
  if (champion) {
    const name = getTeam(champion).name.toUpperCase();
    ctx.font = `800 30px ${DISPLAY}`;
    const nameW = ctx.measureText(name).width;
    ctx.font = `700 13px ${BODY}`;
    const kicker = "SUPER BOWL CHAMPION";
    const textW = Math.max(nameW, ctx.measureText(kicker).width);
    const groupW = 56 + 18 + textW;
    const gx = W / 2 - groupW / 2;
    drawLogo(ctx, logos, champion, gx + 28, bannerCy, 56);
    ctx.textAlign = "left";
    ctx.fillStyle = C.accent;
    ctx.font = `700 13px ${BODY}`;
    ctx.fillText(kicker, gx + 74, bannerCy - 15);
    ctx.fillStyle = C.ink;
    ctx.font = `800 30px ${DISPLAY}`;
    ctx.fillText(name, gx + 74, bannerCy + 13);
  } else {
    ctx.textAlign = "center";
    ctx.fillStyle = C.soft;
    ctx.font = `700 18px ${BODY}`;
    ctx.fillText("SUPER BOWL CHAMPION: NOT PICKED YET", W / 2, bannerCy);
  }
  y += CHAMP_H;

  // Footer
  const footY = H - FOOTER_H / 2;
  ctx.fillStyle = C.line;
  ctx.fillRect(PAD, H - FOOTER_H, W - PAD * 2, 1);
  ctx.textAlign = "left";
  ctx.fillStyle = C.soft;
  ctx.font = `600 16px ${BODY}`;
  ctx.fillText("Season Record Predictor", PAD, footY);
  ctx.textAlign = "right";
  ctx.fillStyle = C.accent;
  ctx.font = `800 18px ${DISPLAY}`;
  ctx.fillText("draftiqu.com", W - PAD, footY);
}

async function ensureFonts() {
  if (typeof document === "undefined" || !document.fonts) return;
  await Promise.all(
    [
      `800 20px Outfit`,
      `italic 800 20px Outfit`,
      `500 16px Inter`,
      `600 16px Inter`,
      `700 16px Inter`,
      `800 16px Inter`,
    ].map((font) => document.fonts.load(font).catch(() => undefined)),
  );
  await document.fonts.ready.catch(() => undefined);
}

export async function predictionGraphicBlob(input: PredictionGraphicInput): Promise<Blob> {
  const records = computeRecords(input.picks);
  await ensureFonts();
  const logos = await loadLogos(Object.keys(records));
  const canvas = document.createElement("canvas");
  drawPredictionGraphic(canvas, input, logos);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The browser could not create this image."))),
      "image/png",
    );
  });
}
