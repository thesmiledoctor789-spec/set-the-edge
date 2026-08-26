// Configuration for the season-long player-props pipeline.
//
// Sportsbooks are declared here (The Odds API bookmaker key + display title),
// mirroring the Season Predictor's winOdds config style — same provider (The
// Odds API), same bookmaker-key filter passed on every fetch. Player props
// INCLUDE FanDuel (winOdds keeps it commented out); FanDuel stays registered
// and is surfaced as "unavailable" until it exposes season markets — we never
// fabricate data for it.
//
// Normalized market keys are the fixed public contract shared with the client.

export interface SportsbookConfig {
  key: string; // The Odds API bookmaker key
  title: string; // display name, e.g. "DraftKings"
}

export const SPORTSBOOKS: SportsbookConfig[] = [
  { key: "draftkings", title: "DraftKings" },
  { key: "betmgm", title: "BetMGM" },
  { key: "bet365", title: "bet365" },
  { key: "fanduel", title: "FanDuel" },
];

export const ODDS_API_BASE_URL = "https://api.the-odds-api.com/v4";

// SportsGameOdds (SGO) — the PRODUCTION live provider. Base URL + rate-limit
// facts verified from GET /v2/account/usage on the current "amateur" free tier:
//   - 10 requests/minute
//   - 2,500 max-entities PER MONTH  (every returned object counts as one entity)
// The monthly entity budget — not request rate — is the binding constraint, so
// we poll DAILY (see REFRESH_INTERVAL_MS), not near the provider's ~10min data
// refresh. SGO bookmaker keys match our SPORTSBOOK keys (draftkings, betmgm,
// bet365, fanduel), verified in the /v2/markets support map.
export const SGO_BASE_URL = "https://api.sportsgameodds.com/v2";
export const SGO_LEAGUE_ID = "NFL";
// Minimum spacing between SGO requests to respect 10 req/min (6s + margin).
// Overridable via SGO_MIN_REQUEST_SPACING_MS env (used by tests to run fast);
// production leaves it unset and gets the safe 7s default.
export const SGO_MIN_REQUEST_SPACING_MS = Number(
  process.env.SGO_MIN_REQUEST_SPACING_MS ?? 7_000,
);
// Monthly entity budget + warning threshold surfaced in admin diagnostics.
export const SGO_MONTHLY_ENTITY_BUDGET = 2_500;
export const SGO_BUDGET_WARN_RATIO = 0.8;

// Conservative 2026-NFL-season window used to validate returned events by their
// status.startsAt when the provider carries no explicit season field. The NFL
// 2026 season (offseason futures through playoffs) falls within this range.
export const SGO_SEASON_WINDOW_START = new Date("2026-03-01T00:00:00.000Z");
export const SGO_SEASON_WINDOW_END = new Date("2027-03-01T00:00:00.000Z");

// Explicit ALLOWLIST of season-long / futures period IDs. Verified against the
// SGO NFL markets catalog: the only non-per-game period offered is "reg"; we
// also allow "season"/"full" as the natural futures period names in case SGO
// publishes season-long player props under one of them. Anything NOT in this
// set (game/quarters/halves AND any new/unknown period) is treated as weekly /
// non-season and rejected — an allowlist, not a denylist, so an unrecognized
// provider period can never be silently ingested as season-long.
export const SGO_SEASON_PERIOD_IDS = new Set<string>([
  "reg",
  "season",
  "full",
]);

// ── BettingPros (aggregator source for season-long player futures) ──────────
//
// BettingPros exposes NFL season-long player futures through a structured
// public API. It is an AGGREGATOR (not a live sportsbook feed) and sits BELOW
// SportsGameOdds in source precedence. Endpoint + IDs verified during the
// one-time CSV import (scripts/import-bettingpros-props.ts) and reused verbatim.
export const BETTINGPROS_BASE_URL = "https://api.bettingpros.com/v3";
// PUBLIC browser API key embedded in BettingPros' own website HTML — NOT a user
// secret. Documented constant, env-overridable for rotation/testing.
export const BETTINGPROS_API_KEY =
  process.env.BETTINGPROS_API_KEY ?? "CHi8Hy5CEE4khd46XNYL23dCFX96oUdw6qOt1Dnh";
export const BETTINGPROS_ORIGIN = "https://www.bettingpros.com";
// limit MUST be 5 — larger values return HTTP 400 (verified).
export const BETTINGPROS_PAGE_LIMIT = 5;
// Modest spacing between paged requests (env-overridable so tests run fast).
export const BETTINGPROS_REQUEST_SPACING_MS = Number(
  process.env.BETTINGPROS_REQUEST_SPACING_MS ?? 400,
);

// Explicit market_id → normalized MarketKey ALLOWLIST. New BettingPros markets
// are NEVER auto-included — they must be added here to enter the pipeline. This
// map IS the season-scope validation for this source (these market_ids are the
// player-futures/season category), together with the season=2026 query param.
// 303 (interceptions) is currently empty upstream but included so it lights up.
export const BETTINGPROS_MARKET_IDS: Record<number, MarketKey> = {
  300: "passYds",
  304: "passTds",
  303: "passInts",
  301: "rushYds",
  305: "rushTds",
  302: "recYds",
  306: "recTds",
  330: "receptions",
};

// Book IDs → our registered sportsbook display titles. Book id 0 = BettingPros
// Consensus (EXCLUDED). Any other book id is counted as otherBooksSeen in
// diagnostics but never ingested into the primary dataset.
export const BETTINGPROS_BOOK_IDS: Record<number, string> = {
  12: "DraftKings",
  10: "FanDuel",
  19: "BetMGM",
  24: "bet365",
};
export const BETTINGPROS_CONSENSUS_BOOK_ID = 0;

// Sanity thresholds for a safe commit. A refresh that yields fewer accepted
// rows / matched players than these is treated as a VALIDATION FAILURE and is
// NOT committed (the previous valid dataset is preserved). Env-overridable.
export const BETTINGPROS_MIN_ACCEPTED_ROWS = Number(
  process.env.BETTINGPROS_MIN_ACCEPTED_ROWS ?? 200,
);
export const BETTINGPROS_MIN_MATCHED_PLAYERS = Number(
  process.env.BETTINGPROS_MIN_MATCHED_PLAYERS ?? 80,
);

// Daily overnight scheduled refresh hour (UTC). Default 9 = overnight US.
export const BETTINGPROS_REFRESH_HOUR_UTC = Number(
  process.env.BETTINGPROS_REFRESH_HOUR_UTC ?? 9,
);
// On startup, only run once if the dataset is empty or older than this.
export const BETTINGPROS_STARTUP_STALE_HOURS = 26;

// Daily refresh (season-long lines move slowly; monthly entity budget forbids
// frequent polling — see SGO notes above).
export const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

// ── WEEKLY board (Milestone 2) ──────────────────────────────────────────────
//
// Weekly odds move faster than season-long futures, but the SAME free-tier
// monthly entity budget (2,500/month) is the binding constraint — every
// returned object counts. So the weekly refresh is a SMALL number of scheduled
// runs per day (env-tunable), NOT a continuous poll. Each run pages NFL match
// events (finalized=false) for the active + upcoming week only.
//
// CADENCE MATH (measured against the live 2026 preseason board):
//   * A WINDOWED query (active + next week only, ~16-day span) returns ~32
//     events / ~1 page, estimated ~400 entities but actual billed usage
//     (measured via /account/usage delta) was ~300 for a 100-event run and is
//     proportionally lower for 32 events. We treat the /account/usage delta as
//     authoritative and the objectsReturned tally as a conservative pre-call
//     estimate for admission control.
//   * With a monthly admission budget of 1800 entities (leaving ~700 headroom
//     under the 2500 amateur cap for the season-long pipeline that SHARES this
//     key), a sustainable cadence is ~2 runs/day. Default is 2 UTC hours/day.
// Tune via WEEKLY_ODDS_REFRESH_HOURS_UTC (comma list of hours 0-23).
export const WEEKLY_ODDS_REFRESH_HOURS_UTC: number[] = (
  process.env.WEEKLY_ODDS_REFRESH_HOURS_UTC ?? "13,23"
)
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n >= 0 && n <= 23);

// Hard cap on event pages fetched per weekly refresh (budget guard).
// SportsGameOdds bills /events by event object, regardless of nested odds.
// weeklyRequestLimits() additionally clamps pageLimit*maxPages to the pre-call
// reservation so env overrides cannot consume more entities than admitted.
export const WEEKLY_ODDS_MAX_PAGES = Number(
  process.env.WEEKLY_ODDS_MAX_PAGES ?? 2,
);
export const WEEKLY_ODDS_PAGE_LIMIT = Number(
  process.env.WEEKLY_ODDS_PAGE_LIMIT ?? 50,
);

// Provider query window: only fetch events starting from (now - lookback) up to
// (now + lookahead) so we cover the ACTIVE week plus the NEXT week around the
// Tuesday rollover, and never pull the whole finalized=false NFL slate. This is
// the single biggest entity-cost reduction.
export const WEEKLY_ODDS_WINDOW_LOOKBACK_DAYS = Number(
  process.env.WEEKLY_ODDS_WINDOW_LOOKBACK_DAYS ?? 2,
);
export const WEEKLY_ODDS_WINDOW_LOOKAHEAD_DAYS = Number(
  process.env.WEEKLY_ODDS_WINDOW_LOOKAHEAD_DAYS ?? 16,
);

// ENFORCED monthly admission budget. After a non-billable account-usage
// preflight, but before any billable /events call, current account-wide usage +
// this reservation must fit. Default 1800 leaves 700 entities of headroom under
// the 2500 amateur cap for the season-long pipeline sharing the same API key.
export const WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET = Number(
  process.env.WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET ?? 1800,
);
// Absolute safety envelope for one weekly run. weeklyRequestLimits() clamps the
// real request below this and admission reserves that exact enforced maximum
// (100 with the default 2 pages × 50 events), not this legacy fixed estimate.
export const WEEKLY_ODDS_PRECALL_ESTIMATE = Number(
  process.env.WEEKLY_ODDS_PRECALL_ESTIMATE ?? 450,
);
// Sanity floor: a "successful" parse yielding fewer than this many events is
// treated as an implausible/partial response — NO commit, NO cleanup, prior
// snapshot preserved. 0 disables the floor (still rejects strictly-empty).
export const WEEKLY_ODDS_MIN_EVENTS = Number(
  process.env.WEEKLY_ODDS_MIN_EVENTS ?? 1,
);

// Consumers treat the weekly board as STALE when the last successful refresh is
// older than this many hours (surfaced honestly in the board status).
export const WEEKLY_ODDS_STALE_AFTER_HOURS = Number(
  process.env.WEEKLY_ODDS_STALE_AFTER_HOURS ?? 6,
);

// Exponential backoff base + cap for repeated provider errors / rate limits.
export const WEEKLY_ODDS_BACKOFF_BASE_MS = Number(
  process.env.WEEKLY_ODDS_BACKOFF_BASE_MS ?? 60_000,
);
export const WEEKLY_ODDS_BACKOFF_MAX_MS = Number(
  process.env.WEEKLY_ODDS_BACKOFF_MAX_MS ?? 60 * 60 * 1000,
);

// Official NFL weekly rollover: Tuesday 02:00 America/Chicago. The active board
// stays on the current week until this boundary; then it rolls to the next.
export const WEEKLY_ROLLOVER_TZ = "America/Chicago";
export const WEEKLY_ROLLOVER_WEEKDAY = 2; // Tuesday (0=Sun)
export const WEEKLY_ROLLOVER_HOUR = 2; // 02:00 local

// The 2026 NFL regular season kickoff (first Thursday). Events before this are
// PRESEASON. Used to label weeks honestly (SGO's seasonWeek doesn't distinguish
// preseason from regular). 2026 regular season starts Thu Sep 10, 2026.
export const NFL_2026_REGULAR_SEASON_START = new Date(
  "2026-09-10T00:00:00.000Z",
);
// End of the 2026 regular season / start of the postseason window (approx).
export const NFL_2026_POSTSEASON_START = new Date("2027-01-06T00:00:00.000Z");

// The season this pipeline serves.
export const SEASON = 2026;

// Public contract: consumers treat rows older than this as stale.
export const STALE_AFTER_HOURS = 36;

// Normalized market keys (string union, extensible). Every provider/upload
// market is normalized to one of these before it is stored.
export const MARKET_KEYS = [
  "passYds",
  "passTds",
  "passInts",
  "passAtt",
  "passComp",
  "rushAtt",
  "rushYds",
  "rushTds",
  "receptions",
  "recTargets",
  "recYds",
  "recTds",
] as const;

export type MarketKey = (typeof MARKET_KEYS)[number];

const MARKET_KEY_SET = new Set<string>(MARKET_KEYS);

export function isMarketKey(v: string): v is MarketKey {
  return MARKET_KEY_SET.has(v);
}

/**
 * Map raw market identifiers (The Odds API market keys, common aliases, and
 * loose human labels) to a normalized MarketKey. Returns null when the raw
 * market isn't one we model.
 */
export function normalizeMarketKey(raw: string): MarketKey | null {
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");

  // Direct match against our own normalized keys (case-insensitive).
  for (const k of MARKET_KEYS) {
    if (k.toLowerCase() === cleaned) return k;
  }

  const aliases: Record<string, MarketKey> = {
    // Passing yards
    passingyards: "passYds",
    passyards: "passYds",
    playerpassyds: "passYds",
    playerpassingyards: "passYds",
    passyds: "passYds",
    // Passing TDs
    passingtds: "passTds",
    passingtouchdowns: "passTds",
    playerpasstds: "passTds",
    passtds: "passTds",
    passtd: "passTds",
    // Interceptions
    interceptions: "passInts",
    passinginterceptions: "passInts",
    playerpassinterceptions: "passInts",
    ints: "passInts",
    passints: "passInts",
    // Pass attempts
    passingattempts: "passAtt",
    playerpassattempts: "passAtt",
    passattempts: "passAtt",
    passatt: "passAtt",
    // Completions
    passingcompletions: "passComp",
    playerpasscompletions: "passComp",
    completions: "passComp",
    passcomp: "passComp",
    passcompletions: "passComp",
    // Rush attempts / carries
    rushingattempts: "rushAtt",
    playerrushattempts: "rushAtt",
    carries: "rushAtt",
    rushattempts: "rushAtt",
    rushatt: "rushAtt",
    // Rushing yards
    rushingyards: "rushYds",
    playerrushyds: "rushYds",
    rushyards: "rushYds",
    rushyds: "rushYds",
    // Rushing TDs
    rushingtds: "rushTds",
    rushingtouchdowns: "rushTds",
    playerrushtds: "rushTds",
    rushtds: "rushTds",
    rushtd: "rushTds",
    // Receptions
    playerreceptions: "receptions",
    recs: "receptions",
    catches: "receptions",
    // Targets
    playerreceptiontargets: "recTargets",
    targets: "recTargets",
    receptiontargets: "recTargets",
    rectargets: "recTargets",
    // Receiving yards
    receivingyards: "recYds",
    playerreceptionyds: "recYds",
    recyards: "recYds",
    recyds: "recYds",
    // Receiving TDs
    receivingtds: "recTds",
    receivingtouchdowns: "recTds",
    playerreceptiontds: "recTds",
    rectds: "recTds",
    rectd: "recTds",
  };

  return aliases[cleaned] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// MILESTONE 3 — SPORTSBOOK DISCREPANCY ENGINE CONFIG (centralized + documented)
// ─────────────────────────────────────────────────────────────────────────────
//
// The discrepancy engine ranks markets where sportsbooks disagree. To keep the
// Top-N list from being dominated by markets with large RAW numbers (e.g. a
// 3-yard passing-yards gap is noise; a 3-point spread gap is huge), every raw
// line spread is normalized RELATIVE TO A TYPICAL MAGNITUDE for that market
// type. All of that lives here so it can be tuned without touching engine code.
//
// ── SCORING METHODOLOGY (documented — updated for architect review) ──────────
// For each selection (event → market → side) with >= WEEKLY_DISCREPANCY_MIN_BOOKS
// books that carry valid data, we compute two independent 0-100 components and
// blend them. A selection is ONLY emitted if it has a MATERIAL discrepancy in at
// least one dimension (see MATERIALITY below); zero-discrepancy selections (all
// books identical on both line and price) are excluded from the endpoint — they
// still render normally on the game board.
//
//   lineDiscrepancy  (0-100)  — only for markets with a numeric line
//     Distribution-aware: blends the raw high-low spread with the largest
//     single-book deviation from the MEDIAN (consensus), each normalized by the
//     market-type scale. This makes a lone outlier score DIFFERENTLY from an
//     evenly split market with the same extrema (spec requires
//     "difference from median/consensus" as an input).
//       scale       = WEEKLY_DISCREPANCY_LINE_SCALE[marketKey] (typical magnitude)
//       spreadNorm  = min(1, (high - low) / scale)
//       devNorm     = min(1, max_i |line_i - median| / scale)
//       lineDisc    = 100 * min(1,
//                        WEEKLY_DISCREPANCY_LINE_SPREAD_WEIGHT     * spreadNorm
//                      + WEEKLY_DISCREPANCY_LINE_DEVIATION_WEIGHT  * devNorm)
//     For a 2-book market spread==2*deviation, so both split and outlier cases
//     coincide; for 3+ books an outlier (one book off, rest at median) yields a
//     larger devNorm relative to its spread than an evenly split market, so the
//     two rank differently and sensibly.
//
//   priceDiscrepancy (0-100) — computed ONLY among books sharing the SAME line
//     (per spec: never compare prices across different lines). The line group is
//     chosen by ONE deterministic rule (dominantPriceGroup, see engine): the
//     group with the MOST books; on a size tie, the group whose line is closest
//     to the median of all lines, breaking further ties toward the LOWEST line.
//     The SAME group drives both bestPrice and priceDiscrepancy, so ranking is
//     independent of DB row order. Within the group we convert each American
//     price to implied probability and take the max-min gap, scaled by
//     WEEKLY_DISCREPANCY_PRICE_SCALE. If no line group has >= 2 books, price is
//     null (not scored).
//
//   normalizedScore (0-100) = round(
//       WEEKLY_DISCREPANCY_LINE_WEIGHT  * lineDiscrepancy
//     + WEEKLY_DISCREPANCY_PRICE_WEIGHT * priceDiscrepancy
//     ) * bookConfidence * stalePenalty
//
//   Moneyline has NO line, so its score is price-only (line weight ignored).
//   bookConfidence scales 0.6→1.0 as book count rises 2→4+ (thin markets are
//   inherently noisier). stalePenalty dampens (does not hide) selections whose
//   book timestamps diverge beyond the freshness threshold.
//
//   discrepancyType reflects ONLY the dimensions that are actually non-zero:
//   'line' (material line spread, no material price gap), 'price' (material
//   price gap, no material line spread), or 'both'.
//
// No player-specific hard-coded thresholds: the ONLY per-market tuning is the
// typical-magnitude scale below, keyed by normalized market type.

// Minimum number of books with valid data before a selection is eligible for
// discrepancy ranking (spec default 2). Below this, the market still renders on
// the game board but is excluded from the discrepancy endpoint.
export const WEEKLY_DISCREPANCY_MIN_BOOKS = Number(
  process.env.WEEKLY_DISCREPANCY_MIN_BOOKS ?? 2,
);

// Blend weights for the final normalized score (must be meaningful, need not
// sum to 1 — the score is clamped to 0-100 regardless).
export const WEEKLY_DISCREPANCY_LINE_WEIGHT = Number(
  process.env.WEEKLY_DISCREPANCY_LINE_WEIGHT ?? 0.6,
);
export const WEEKLY_DISCREPANCY_PRICE_WEIGHT = Number(
  process.env.WEEKLY_DISCREPANCY_PRICE_WEIGHT ?? 0.4,
);

// Implied-probability gap (0..1) that maps to a full 100 price component.
// e.g. 0.10 means a 10-percentage-point implied-prob gap between two books on
// the SAME line is treated as a maximal price discrepancy.
export const WEEKLY_DISCREPANCY_PRICE_SCALE = Number(
  process.env.WEEKLY_DISCREPANCY_PRICE_SCALE ?? 0.1,
);

// Sub-weights for the distribution-aware LINE component: the high-low spread
// term and the max-deviation-from-median (outlier) term. Both normalized by the
// market-type scale, then blended and clamped to [0,1] before scaling to 0-100.
export const WEEKLY_DISCREPANCY_LINE_SPREAD_WEIGHT = Number(
  process.env.WEEKLY_DISCREPANCY_LINE_SPREAD_WEIGHT ?? 0.5,
);
export const WEEKLY_DISCREPANCY_LINE_DEVIATION_WEIGHT = Number(
  process.env.WEEKLY_DISCREPANCY_LINE_DEVIATION_WEIGHT ?? 0.5,
);

// MATERIALITY thresholds. A selection is emitted only if it has a material
// discrepancy in >= 1 dimension. Line is material when the high-low spread is
// strictly > 0. Price is material when the identical-line implied-probability
// gap exceeds this epsilon (guards against float noise; a gap of exactly 0 —
// identical prices — is never material). Zero-in-both selections are excluded.
export const WEEKLY_DISCREPANCY_PRICE_EPSILON = Number(
  process.env.WEEKLY_DISCREPANCY_PRICE_EPSILON ?? 1e-9,
);

// Book timestamps within a selection that diverge by more than this many hours
// are flagged with staleWarning and the score is dampened. Reuses the same
// freshness philosophy as the board; centralized so it can be tuned later.
export const WEEKLY_DISCREPANCY_STALE_DIVERGENCE_HOURS = Number(
  process.env.WEEKLY_DISCREPANCY_STALE_DIVERGENCE_HOURS ??
    WEEKLY_ODDS_STALE_AFTER_HOURS,
);
// Multiplicative penalty applied to a selection's score when staleWarning is
// set (0..1; 1 = no penalty). Dampens without silently hiding.
export const WEEKLY_DISCREPANCY_STALE_PENALTY = Number(
  process.env.WEEKLY_DISCREPANCY_STALE_PENALTY ?? 0.7,
);

// TYPICAL LINE MAGNITUDE per market type, in the market's NATIVE units. A raw
// high-low spread is divided by this to normalize. Larger scale => a given raw
// spread contributes LESS (yards are cheap); smaller scale => contributes more
// (spread/total points are expensive). Keyed by our normalized market keys plus
// the game market keys 'spread' and 'total'. 'moneyline' is intentionally
// absent (price-only). Unknown keys fall back to WEEKLY_DISCREPANCY_LINE_SCALE_DEFAULT.
export const WEEKLY_DISCREPANCY_LINE_SCALE_DEFAULT = Number(
  process.env.WEEKLY_DISCREPANCY_LINE_SCALE_DEFAULT ?? 4,
);
export const WEEKLY_DISCREPANCY_LINE_SCALE: Record<string, number> = {
  // Game markets — points are precious; a 2-3 pt gap is enormous.
  spread: 2,
  total: 3,
  // Passing yards — large magnitude; typical gap 5-10 yds is modest.
  passYds: 12,
  passAtt: 3,
  passComp: 3,
  passTds: 0.75,
  passInts: 0.5,
  // Rushing — mid magnitude.
  rushYds: 8,
  rushAtt: 2.5,
  rushTds: 0.5,
  // Receiving — mid/low magnitude.
  recYds: 10,
  receptions: 1,
  recTargets: 1.5,
  recTds: 0.5,
};

/** Typical line magnitude (native units) for a market key; never returns 0. */
export function discrepancyLineScale(marketKey: string): number {
  const s = WEEKLY_DISCREPANCY_LINE_SCALE[marketKey];
  return s && s > 0 ? s : WEEKLY_DISCREPANCY_LINE_SCALE_DEFAULT;
}

// Default number of ranked items returned by the discrepancy endpoint.
export const WEEKLY_DISCREPANCY_DEFAULT_LIMIT = Number(
  process.env.WEEKLY_DISCREPANCY_DEFAULT_LIMIT ?? 10,
);
export const WEEKLY_DISCREPANCY_MAX_LIMIT = Number(
  process.env.WEEKLY_DISCREPANCY_MAX_LIMIT ?? 50,
);
