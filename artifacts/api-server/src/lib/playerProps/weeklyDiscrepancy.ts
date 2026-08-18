/**
 * MILESTONE 3 — SportsbookDiscrepancyEngine (pure; no UI, no HTTP).
 *
 * Consumes the ACTIVE-week `weekly_odds_lines` rows (via the Milestone 2 board
 * reader + normalization/best-line services — it does NOT duplicate that logic)
 * and surfaces where sportsbooks disagree, ranked by a normalized 0-100 score.
 *
 * It groups rows by event → market → selection:
 *   - Game markets: (moneyline | spread | total) per side (home/away/over/under).
 *   - Player props: per (player + normalized market + side).
 *
 * Two INDEPENDENT discrepancy dimensions (never collapsed):
 *   - LINE:  consensus = MEDIAN available line; high/low/spread; high/low books.
 *   - PRICE: compared ONLY between books on an IDENTICAL line, using correct
 *            American-odds ordering (+115 > +105; -105 > -120). Cross-line price
 *            comparisons are never made → bestPrice is null when ambiguous.
 *
 * Scoring uses the CENTRALIZED, documented market-type normalization config in
 * config.ts (WEEKLY_DISCREPANCY_*). No player-specific hard-coded thresholds.
 *
 * The output preserves the normalized selection tuple
 * (eventId / marketKey / selection / book / line / odds) so Milestone 4's parlay
 * builder can consume items without a rebuild.
 *
 * IMPORTANT: this module imports ONLY weekly modules. It NEVER references the
 * season-long lines table or any season-long projection/consensus/ranking.
 */
import {
  SEASON,
  MARKET_KEYS,
  WEEKLY_DISCREPANCY_MIN_BOOKS,
  WEEKLY_DISCREPANCY_LINE_WEIGHT,
  WEEKLY_DISCREPANCY_PRICE_WEIGHT,
  WEEKLY_DISCREPANCY_PRICE_SCALE,
  WEEKLY_DISCREPANCY_LINE_SPREAD_WEIGHT,
  WEEKLY_DISCREPANCY_LINE_DEVIATION_WEIGHT,
  WEEKLY_DISCREPANCY_PRICE_EPSILON,
  WEEKLY_DISCREPANCY_STALE_DIVERGENCE_HOURS,
  WEEKLY_DISCREPANCY_STALE_PENALTY,
  WEEKLY_DISCREPANCY_DEFAULT_LIMIT,
  WEEKLY_DISCREPANCY_MAX_LIMIT,
  WEEKLY_ODDS_STALE_AFTER_HOURS,
  discrepancyLineScale,
} from "./config.js";
import {
  MARKET_LABELS,
  WEEKLY_BOOK_KEYS,
  type WeeklyBookKey,
  type BoardStatus,
  type WeeklyDbRow,
  type ActiveWeek,
  determineActiveWeek,
  computeBoardStatus,
  getWeeklyDiagnostics,
  persistedLastSuccessfulUpdate,
  persistedAgeHours,
  readWeeklyRows,
} from "./weekly.js";

// ── Public contract types (FIXED — both FE + BE build against these) ─────────

export type DiscrepancyCategory =
  | "game"
  | "passing"
  | "rushing"
  | "receiving"
  | "other";
export type DiscrepancyType = "line" | "price" | "both";
export type MarketClass = "game" | "player_prop";
export type Selection = "over" | "under" | "home" | "away";

export interface BookQuote {
  book: string;
  line: number | null;
  odds: number;
  lastUpdated: string;
}
export interface PriceQuote {
  book: string;
  line: number | null;
  odds: number;
}
export interface LineRange {
  low: number;
  high: number;
  spread: number;
}

export interface DiscrepancyItem {
  id: string;
  eventId: string;
  eventLabel: string;
  startsAt: string | null;
  marketKey: string;
  marketLabel: string;
  marketClass: MarketClass;
  category: DiscrepancyCategory;
  playerName: string | null;
  providerPlayerId: string | null;
  selection: Selection;
  selectionLabel: string;
  consensusLine: number | null;
  lineRange: LineRange | null;
  highestLineBook: string | null;
  lowestLineBook: string | null;
  bestPrice: PriceQuote | null;
  worstPrice: PriceQuote | null;
  books: BookQuote[];
  bookCount: number;
  lineDiscrepancy: number | null;
  priceDiscrepancy: number | null;
  normalizedScore: number;
  discrepancyType: DiscrepancyType;
  staleWarning: boolean;
  lastUpdated: string;
}

export interface DiscrepancyResponse {
  season: number;
  week: number | null;
  weekLabel: string | null;
  status: BoardStatus;
  statusNote: string | null;
  lastSuccessfulUpdate: string | null;
  freshnessThresholdHours: number;
  items: DiscrepancyItem[];
}

export interface DiscrepancyFilters {
  category?: "all" | DiscrepancyCategory;
  type?: "all" | "line" | "price";
  book?: "all" | string;
  limit?: number;
}

// ── American-odds helpers (line-aware; correct ordering) ─────────────────────

/** Implied probability (0..1) of an American price. -110 → ~0.524, +150 → 0.4. */
export function impliedProbability(odds: number): number {
  if (odds === 0) return 0;
  return odds > 0 ? 100 / (odds + 100) : -odds / (-odds + 100);
}

/**
 * DETERMINISTIC dominant price group — the SINGLE source of truth for which
 * identical-line group is used for BOTH bestPrice AND priceDiscrepancy so
 * ranking never depends on DB row order.
 *
 * Rule (documented in config.ts):
 *   1. Group quotes by line value (null lines — moneyline — all share one group).
 *   2. Choose the group with the MOST books.
 *   3. On a size tie, choose the group whose line is CLOSEST TO THE MEDIAN of
 *      all lines; break a remaining tie toward the LOWEST line value.
 *   4. The chosen group must have >= 2 books, else there is no comparable group.
 *
 * Returns the chosen group's quotes (a stable copy) or null when none qualifies.
 */
export function dominantPriceGroup(quotes: PriceQuote[]): PriceQuote[] | null {
  if (quotes.length === 0) return null;
  const groups = new Map<string, PriceQuote[]>();
  for (const q of quotes) {
    const key = q.line === null ? "ml" : String(q.line);
    const g = groups.get(key) ?? [];
    g.push(q);
    groups.set(key, g);
  }
  const allLines = quotes
    .map((q) => q.line)
    .filter((l): l is number => l !== null);
  const med = allLines.length ? median(allLines) : 0;

  let chosen: { line: number | null; quotes: PriceQuote[] } | null = null;
  for (const [key, g] of groups.entries()) {
    const line = key === "ml" ? null : Number(key);
    if (!chosen) {
      chosen = { line, quotes: g };
      continue;
    }
    if (g.length > chosen.quotes.length) {
      chosen = { line, quotes: g };
    } else if (g.length === chosen.quotes.length) {
      // Deterministic tiebreak: closest to median, then lowest line.
      const dNew = line === null ? Number.POSITIVE_INFINITY : Math.abs(line - med);
      const dCur =
        chosen.line === null
          ? Number.POSITIVE_INFINITY
          : Math.abs(chosen.line - med);
      if (
        dNew < dCur ||
        (dNew === dCur &&
          line !== null &&
          (chosen.line === null || line < chosen.line))
      ) {
        chosen = { line, quotes: g };
      }
    }
  }
  if (!chosen || chosen.quotes.length < 2) return null;
  return chosen.quotes;
}

/**
 * BEST/WORST price among quotes on the deterministic dominant identical line
 * (per spec: prices are ONLY comparable at an identical line). Higher American
 * number is the better price (+115 > +105 > -105 > -120). A tie for best →
 * best null (no single dominant book). Cross-line comparisons never happen.
 */
export function bestPriceAtCommonLine(
  quotes: PriceQuote[],
): { best: PriceQuote | null; worst: PriceQuote | null } {
  const dominant = dominantPriceGroup(quotes);
  if (!dominant) return { best: null, worst: null };

  let best = dominant[0];
  let worst = dominant[0];
  let bestTie = false;
  for (const q of dominant.slice(1)) {
    if (q.odds > best.odds) {
      best = q;
      bestTie = false;
    } else if (q.odds === best.odds) {
      bestTie = true;
    }
    if (q.odds < worst.odds) worst = q;
  }
  return {
    best: bestTie ? null : { book: best.book, line: best.line, odds: best.odds },
    worst: { book: worst.book, line: worst.line, odds: worst.odds },
  };
}

/** Median of a numeric array (mean of the two middles for even counts). */
export function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const n = s.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// ── Category mapping (player-prop market → passing|rushing|receiving|other) ──

const PASSING = new Set(["passYds", "passTds", "passInts", "passAtt", "passComp"]);
const RUSHING = new Set(["rushAtt", "rushYds", "rushTds"]);
const RECEIVING = new Set(["receptions", "recTargets", "recYds", "recTds"]);

/** Normalize a stored category/market into a contract category. */
export function contractCategory(
  marketClass: string,
  marketKey: string,
  storedCategory: string,
): DiscrepancyCategory {
  if (marketClass === "game") return "game";
  if (storedCategory === "passing" || PASSING.has(marketKey)) return "passing";
  if (storedCategory === "rushing" || RUSHING.has(marketKey)) return "rushing";
  if (storedCategory === "receiving" || RECEIVING.has(marketKey))
    return "receiving";
  return "other";
}

// ── Selection labels (neutral language only) ─────────────────────────────────

function marketLabelFor(marketClass: string, marketKey: string): string {
  if (marketClass === "game") {
    if (marketKey === "moneyline") return "Moneyline";
    if (marketKey === "spread") return "Spread";
    if (marketKey === "total") return "Total";
  }
  return MARKET_LABELS[marketKey] ?? marketKey;
}

/**
 * Neutral selection label, e.g. "OVER 78.5", "HOU -3.5", "KC ML", "Total OVER".
 * consensusLine (median) is used for the displayed number where it applies.
 */
function selectionLabelFor(
  marketClass: string,
  marketKey: string,
  selection: Selection,
  consensusLine: number | null,
  homeTeam: string,
  awayTeam: string,
): string {
  const team = selection === "home" ? homeTeam : awayTeam;
  if (marketClass === "game") {
    if (marketKey === "moneyline") return `${team} ML`;
    if (marketKey === "spread") {
      const n = consensusLine;
      const signed = n === null ? "" : ` ${n > 0 ? "+" : ""}${n}`;
      return `${team}${signed}`;
    }
    if (marketKey === "total") {
      const n = consensusLine === null ? "" : ` ${consensusLine}`;
      return `${selection.toUpperCase()}${n}`;
    }
  }
  const n = consensusLine === null ? "" : ` ${consensusLine}`;
  return `${selection.toUpperCase()}${n}`;
}

// ── Grouping key ─────────────────────────────────────────────────────────────

interface Group {
  eventId: string;
  homeTeam: string;
  awayTeam: string;
  startsAt: Date | null;
  marketKey: string;
  marketClass: string;
  category: string;
  side: Selection;
  playerName: string | null;
  providerPlayerId: string | null;
  // one entry per book (last write wins on duplicate book — should not happen
  // due to the unique index, but we defend against it).
  byBook: Map<string, { line: number | null; odds: number; lastUpdated: Date }>;
}

function groupKey(r: WeeklyDbRow): string {
  const pid = r.marketClass === "player_prop" ? r.providerPlayerId || r.playerName || "?" : "";
  return `${r.providerEventId}|${r.marketKey}|${r.side}|${pid}`;
}

// ── The engine: pure build from rows ─────────────────────────────────────────

/**
 * Build ranked discrepancy items from ACTIVE-week rows. `active` scopes to the
 * active (week, weekType) exactly like the board. Selections with fewer than
 * WEEKLY_DISCREPANCY_MIN_BOOKS valid books are excluded from ranking entirely.
 */
export function buildDiscrepancyItems(
  rows: WeeklyDbRow[],
  active: ActiveWeek | null,
  now: number = Date.now(),
): DiscrepancyItem[] {
  const activeRows = active
    ? rows.filter(
        (r) =>
          (r.week ?? null) === (active.week ?? null) &&
          r.weekType === active.weekType,
      )
    : rows;

  const groups = new Map<string, Group>();
  for (const r of activeRows) {
    if (r.available === false) continue; // never fabricate unavailable data
    const side = r.side as Selection;
    if (side !== "over" && side !== "under" && side !== "home" && side !== "away")
      continue;
    const k = groupKey(r);
    let g = groups.get(k);
    if (!g) {
      g = {
        eventId: r.providerEventId,
        homeTeam: r.homeTeam,
        awayTeam: r.awayTeam,
        startsAt: r.eventStart,
        marketKey: r.marketKey,
        marketClass: r.marketClass,
        category: r.category,
        side,
        playerName: r.marketClass === "player_prop" ? r.playerName : null,
        providerPlayerId:
          r.marketClass === "player_prop" ? r.providerPlayerId || null : null,
        byBook: new Map(),
      };
      groups.set(k, g);
    }
    g.byBook.set(r.sportsbook, {
      line: r.line,
      odds: r.odds,
      lastUpdated: r.lastUpdated,
    });
  }

  const items: DiscrepancyItem[] = [];
  for (const g of groups.values()) {
    const bookEntries = [...g.byBook.entries()];
    if (bookEntries.length < WEEKLY_DISCREPANCY_MIN_BOOKS) continue; // depth rule

    const books: BookQuote[] = bookEntries
      .map(([book, v]) => ({
        book,
        line: v.line,
        odds: v.odds,
        lastUpdated: v.lastUpdated.toISOString(),
      }))
      .sort((a, b) => a.book.localeCompare(b.book));

    const lines = bookEntries
      .map(([, v]) => v.line)
      .filter((l): l is number => l !== null);
    const hasLine = lines.length > 0 && g.marketKey !== "moneyline";

    // ── LINE dimension (median consensus, range, high/low books) ──────────
    let consensusLine: number | null = null;
    let lineRange: LineRange | null = null;
    let highestLineBook: string | null = null;
    let lowestLineBook: string | null = null;
    let lineDiscrepancy: number | null = null;
    if (hasLine) {
      consensusLine = median(lines);
      const high = Math.max(...lines);
      const low = Math.min(...lines);
      const spread = Math.round((high - low) * 1000) / 1000;
      lineRange = { low, high, spread };
      // Which books sit at the extremes (first match, stable by book name).
      const withLines = bookEntries
        .filter(([, v]) => v.line !== null)
        .sort((a, b) => a[0].localeCompare(b[0]));
      highestLineBook = withLines.find(([, v]) => v.line === high)?.[0] ?? null;
      lowestLineBook = withLines.find(([, v]) => v.line === low)?.[0] ?? null;
      // Distribution-aware normalization: blend the raw high-low SPREAD with the
      // largest single-book DEVIATION FROM THE MEDIAN (consensus), each divided
      // by the market-type typical magnitude. A lone outlier (one book far from
      // an otherwise-tight consensus) yields a larger devNorm relative to its
      // spread than an evenly split market, so the two rank differently.
      const scale = discrepancyLineScale(g.marketKey);
      const spreadNorm = Math.min(1, spread / scale);
      const maxDev = Math.max(...lines.map((l) => Math.abs(l - consensusLine!)));
      const devNorm = Math.min(1, maxDev / scale);
      const blendedNorm = Math.min(
        1,
        WEEKLY_DISCREPANCY_LINE_SPREAD_WEIGHT * spreadNorm +
          WEEKLY_DISCREPANCY_LINE_DEVIATION_WEIGHT * devNorm,
      );
      lineDiscrepancy = 100 * blendedNorm;
    }

    // ── PRICE dimension (identical-line only; correct American ordering) ──
    const quotes: PriceQuote[] = bookEntries.map(([book, v]) => ({
      book,
      line: v.line,
      odds: v.odds,
    }));
    const { best: bestPrice, worst: worstPrice } = bestPriceAtCommonLine(quotes);
    // Price discrepancy is scored on the SAME deterministic group that drives
    // bestPrice, so the score is independent of DB row order (and null exactly
    // when bestPrice is ambiguous because no single line group qualifies).
    let priceDiscrepancy: number | null = null;
    let priceGap = 0;
    const priceGroup = dominantPriceGroup(quotes);
    if (priceGroup) {
      const probs = priceGroup.map((q) => impliedProbability(q.odds));
      priceGap = Math.max(...probs) - Math.min(...probs);
      priceDiscrepancy = Math.min(
        100,
        (priceGap / WEEKLY_DISCREPANCY_PRICE_SCALE) * 100,
      );
    }

    // ── Materiality: a dimension counts only when it is actually non-zero ──
    const materialLine = (lineRange?.spread ?? 0) > 0;
    const materialPrice = priceGap > WEEKLY_DISCREPANCY_PRICE_EPSILON;

    // ── Discrepancy type reflects ONLY the material (non-zero) dimensions ──
    let discrepancyType: DiscrepancyType;
    if (materialLine && materialPrice) discrepancyType = "both";
    else if (materialLine) discrepancyType = "line";
    else discrepancyType = "price";

    // ── Exclude zero-discrepancy selections entirely (fix #1) ─────────────
    // If books agree on BOTH line and price there is no discrepancy to rank;
    // the market still renders on the game board via /board. Only material
    // selections reach the discrepancy endpoint, so Top-N is never padded.
    if (!materialLine && !materialPrice) continue;

    // ── Staleness across books (timestamp divergence) ─────────────────────
    const times = bookEntries.map(([, v]) => v.lastUpdated.getTime());
    const maxTime = Math.max(...times);
    const minTime = Math.min(...times);
    const divergenceHours = (maxTime - minTime) / 3_600_000;
    const staleWarning =
      divergenceHours > WEEKLY_DISCREPANCY_STALE_DIVERGENCE_HOURS;

    // ── Blend into a normalized 0-100 score ───────────────────────────────
    const bookCount = bookEntries.length;
    // Confidence grows 0.6→1.0 as books rise 2→4+.
    const bookConfidence = Math.min(1, 0.6 + (bookCount - 2) * 0.2);
    const stalePenalty = staleWarning ? WEEKLY_DISCREPANCY_STALE_PENALTY : 1;
    const lineComp = lineDiscrepancy ?? 0;
    const priceComp = priceDiscrepancy ?? 0;
    // Moneyline (no line) is price-only; markets with a line blend both.
    const blended = hasLine
      ? WEEKLY_DISCREPANCY_LINE_WEIGHT * lineComp +
        WEEKLY_DISCREPANCY_PRICE_WEIGHT * priceComp
      : priceComp;
    const normalizedScore = Math.max(
      0,
      Math.min(100, Math.round(blended * bookConfidence * stalePenalty)),
    );

    const category = contractCategory(g.marketClass, g.marketKey, g.category);
    const eventLabel = `${g.awayTeam} @ ${g.homeTeam}`;
    const selectionLabel = selectionLabelFor(
      g.marketClass,
      g.marketKey,
      g.side,
      consensusLine,
      g.homeTeam,
      g.awayTeam,
    );

    items.push({
      id: groupKey({
        providerEventId: g.eventId,
        marketKey: g.marketKey,
        side: g.side,
        providerPlayerId: g.providerPlayerId ?? "",
        marketClass: g.marketClass,
        playerName: g.playerName,
      } as WeeklyDbRow),
      eventId: g.eventId,
      eventLabel,
      startsAt: g.startsAt ? g.startsAt.toISOString() : null,
      marketKey: g.marketKey,
      marketLabel: marketLabelFor(g.marketClass, g.marketKey),
      marketClass: g.marketClass as MarketClass,
      category,
      playerName: g.playerName,
      providerPlayerId: g.providerPlayerId,
      selection: g.side,
      selectionLabel,
      consensusLine,
      lineRange,
      highestLineBook,
      lowestLineBook,
      bestPrice,
      worstPrice,
      books,
      bookCount,
      lineDiscrepancy: hasLine ? Math.round(lineComp) : null,
      priceDiscrepancy: priceDiscrepancy === null ? null : Math.round(priceComp),
      normalizedScore,
      discrepancyType,
      staleWarning,
      lastUpdated: new Date(maxTime).toISOString(),
    });
  }

  // Rank by score desc, then bookCount desc, then id for stability.
  items.sort(
    (a, b) =>
      b.normalizedScore - a.normalizedScore ||
      b.bookCount - a.bookCount ||
      a.id.localeCompare(b.id),
  );
  return items;
}

// ── Server-side filtering (applied BEFORE limit so Top-N is per-filter) ──────

export function applyDiscrepancyFilters(
  items: DiscrepancyItem[],
  filters: DiscrepancyFilters,
): DiscrepancyItem[] {
  const category = filters.category ?? "all";
  const type = filters.type ?? "all";
  const book = filters.book ?? "all";
  let out = items;
  if (category !== "all") out = out.filter((i) => i.category === category);
  if (type !== "all") {
    // 'line' includes items whose type is 'line' or 'both'; 'price' includes
    // 'price' or 'both' — a filter selects items that HAVE that dimension.
    out = out.filter((i) =>
      type === "line"
        ? i.discrepancyType === "line" || i.discrepancyType === "both"
        : i.discrepancyType === "price" || i.discrepancyType === "both",
    );
  }
  if (book !== "all")
    out = out.filter((i) => i.books.some((bq) => bq.book === book));
  return out;
}

function clampLimit(limit: number | undefined): number {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return WEEKLY_DISCREPANCY_DEFAULT_LIMIT;
  return Math.min(Math.floor(n), WEEKLY_DISCREPANCY_MAX_LIMIT);
}

// ── Public async entry (serves from DB/cache ONLY — never a provider call) ───

export async function getDiscrepancies(
  filters: DiscrepancyFilters = {},
  season = SEASON,
): Promise<DiscrepancyResponse> {
  const rows = await readWeeklyRows(season);
  const active = determineActiveWeek(rows);
  // Same persisted-freshness status logic as /board.
  const ageHours = persistedAgeHours(rows);
  const lastSuccessfulUpdate = persistedLastSuccessfulUpdate(rows);
  const { status, note } = computeBoardStatus(
    getWeeklyDiagnostics(),
    ageHours,
    rows.length > 0,
  );

  const all = buildDiscrepancyItems(rows, active);
  const filtered = applyDiscrepancyFilters(all, filters);
  const limited = filtered.slice(0, clampLimit(filters.limit));

  return {
    season: active?.season ?? season,
    week: active?.week ?? null,
    weekLabel: active?.weekLabel ?? null,
    status,
    statusNote: note,
    lastSuccessfulUpdate,
    freshnessThresholdHours: WEEKLY_ODDS_STALE_AFTER_HOURS,
    items: limited,
  };
}

// Re-export the fixed book keys so the route can validate the `book` filter.
export { WEEKLY_BOOK_KEYS };
export type { WeeklyBookKey };
// Re-export normalized market keys for consumers/tests.
export { MARKET_KEYS };
