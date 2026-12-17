/**
 * Valuation engine: turns a market value into a value for ONE league.
 *
 * The market value says how the market rates a player in a generic league.
 * A specific league changes that through its scoring (PPR, TE premium, 6-point
 * passing TDs …) and its shape (teams, starters, flex, superflex). This file
 * never moves a position up or down by decree. Every adjustment goes through
 * the same question: how many points per game does this player score ABOVE
 * the best player a team could get for free at his position?
 *
 *   1. pointsPerGame      stat line × the league's scoring rules
 *   2. replacementLevels  who is left once every team has filled its starters
 *   3. adjustValue        market value × (edge in this league ÷ edge in the baseline league)
 *   4. evaluateTrade      compare what each side adds above a free-agent pickup
 *   5. gradeCompletedTrade  what the traded players actually did as starters
 *
 * Everything here is pure: no database, no network. Redraft only (no picks, no age).
 */

export type Position = "QB" | "RB" | "WR" | "TE";
export const POSITIONS: readonly Position[] = ["QB", "RB", "WR", "TE"];
export const isPosition = (value: unknown): value is Position => POSITIONS.includes(value as Position);

/** Season totals for one player. Missing numbers are treated as 0. */
export interface StatLine {
  games: number;
  passYd?: number; passTd?: number; passInt?: number;
  rushYd?: number; rushTd?: number;
  rec?: number; recYd?: number; recTd?: number;
  fumLost?: number;
}

export interface ScoringRules {
  passYd: number; passTd: number; passInt: number;
  rushYd: number; rushTd: number;
  /** Points per reception for everyone. */
  rec: number;
  recYd: number; recTd: number;
  fumLost: number;
  /** Extra points per reception by position, on top of `rec`. TE premium is recBonus.TE. */
  recBonus: Partial<Record<Position, number>>;
}

const BASE_RULES: Omit<ScoringRules, "rec" | "recBonus"> = {
  passYd: 0.04, passTd: 4, passInt: -1, rushYd: 0.1, rushTd: 6, recYd: 0.1, recTd: 6, fumLost: -2,
};
export const SCORING_PRESETS = {
  PPR: { ...BASE_RULES, rec: 1, recBonus: {} },
  HALF_PPR: { ...BASE_RULES, rec: 0.5, recBonus: {} },
  STANDARD: { ...BASE_RULES, rec: 0, recBonus: {} },
} as const satisfies Record<string, ScoringRules>;
export type ScoringPreset = keyof typeof SCORING_PRESETS;

const num = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Rules from a Sleeper-style scoring_settings map. Anything the league doesn't set keeps the standard default. */
export function rulesFromLeagueSettings(settings: Readonly<Record<string, unknown>> | null | undefined, fallback: ScoringRules = SCORING_PRESETS.PPR): ScoringRules {
  const s = settings ?? {};
  const recBonus: Partial<Record<Position, number>> = {};
  for (const [pos, key] of [["RB", "bonus_rec_rb"], ["WR", "bonus_rec_wr"], ["TE", "bonus_rec_te"]] as const) {
    const bonus = num(s[key], fallback.recBonus[pos] ?? 0);
    if (bonus) recBonus[pos] = bonus;
  }
  return {
    passYd: num(s.pass_yd, fallback.passYd), passTd: num(s.pass_td, fallback.passTd), passInt: num(s.pass_int, fallback.passInt),
    rushYd: num(s.rush_yd, fallback.rushYd), rushTd: num(s.rush_td, fallback.rushTd),
    rec: num(s.rec, fallback.rec), recYd: num(s.rec_yd, fallback.recYd), recTd: num(s.rec_td, fallback.recTd),
    fumLost: num(s.fum_lost, fallback.fumLost), recBonus,
  };
}

export function seasonPoints(stats: StatLine, position: Position, rules: ScoringRules): number {
  const v = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
  return (
    v(stats.passYd) * rules.passYd + v(stats.passTd) * rules.passTd + v(stats.passInt) * rules.passInt +
    v(stats.rushYd) * rules.rushYd + v(stats.rushTd) * rules.rushTd +
    v(stats.rec) * (rules.rec + (rules.recBonus[position] ?? 0)) + v(stats.recYd) * rules.recYd + v(stats.recTd) * rules.recTd +
    v(stats.fumLost) * rules.fumLost
  );
}

/** Points per game played. Null when the player has not played, so he is never ranked on zero games. */
export function pointsPerGame(stats: StatLine | null | undefined, position: Position, rules: ScoringRules): number | null {
  if (!stats || !(stats.games > 0)) return null;
  return seasonPoints(stats, position, rules) / stats.games;
}

/** What a league starts. `flex` is RB/WR/TE; `superflex` also allows a QB. */
export interface LeagueShape {
  teams: number;
  qb: number; rb: number; wr: number; te: number;
  flex: number; superflex: number;
  bench: number;
}
export const BASELINE_SHAPE: LeagueShape = { teams: 12, qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: 0, bench: 6 };
/**
 * The league the market value is assumed to describe: 12 teams, one QB, PPR.
 * This is an assumption about the provider's redraft values; change it here if
 * the provider documents a different baseline.
 */
export const BASELINE = { shape: BASELINE_SHAPE, rules: SCORING_PRESETS.PPR as ScoringRules } as const;

export function rosterSize(shape: LeagueShape): number {
  return shape.qb + shape.rb + shape.wr + shape.te + shape.flex + shape.superflex + shape.bench;
}

export interface ReplacementLevels {
  /** Points per game of the best player NOT starting anywhere, by position. */
  ppg: Record<Position, number>;
  /** How many players at each position start across the league, flex spots included. */
  starters: Record<Position, number>;
}

/**
 * Fill every team's lineup from the top of the pool: dedicated spots first, then
 * flex with the best RB/WR/TE left, then superflex with the best player left
 * (usually a QB). Whoever is next at each position is the replacement.
 * How many players "start" at a position therefore comes from the league's own
 * scoring and shape, not from a fixed rule.
 */
export function replacementLevels(pool: ReadonlyArray<{ position: Position; ppg: number }>, shape: LeagueShape): ReplacementLevels {
  const sorted: Record<Position, number[]> = { QB: [], RB: [], WR: [], TE: [] };
  for (const p of pool) if (Number.isFinite(p.ppg)) sorted[p.position].push(p.ppg);
  for (const pos of POSITIONS) sorted[pos].sort((a, b) => b - a);
  const teams = Math.max(1, Math.floor(shape.teams));
  const taken: Record<Position, number> = {
    QB: Math.min(sorted.QB.length, teams * shape.qb), RB: Math.min(sorted.RB.length, teams * shape.rb),
    WR: Math.min(sorted.WR.length, teams * shape.wr), TE: Math.min(sorted.TE.length, teams * shape.te),
  };
  const fill = (slots: number, eligible: readonly Position[]) => {
    for (let i = 0; i < slots; i += 1) {
      let best: Position | null = null;
      for (const pos of eligible) {
        const next = sorted[pos][taken[pos]];
        if (next !== undefined && (best === null || next > sorted[best][taken[best]])) best = pos;
      }
      if (best === null) return;
      taken[best] += 1;
    }
  };
  fill(teams * shape.flex, ["RB", "WR", "TE"]);
  fill(teams * shape.superflex, ["QB", "RB", "WR", "TE"]);
  const ppg = {} as Record<Position, number>;
  for (const pos of POSITIONS) {
    const list = sorted[pos];
    // Next man up; if the pool runs out, the last starter stands in so the level is never invented.
    ppg[pos] = list[taken[pos]] ?? list[list.length - 1] ?? 0;
  }
  return { ppg, starters: taken };
}

/** Points per game above replacement that count as "no edge either way" when comparing two leagues. */
const EDGE_SMOOTHING = 3;
const MIN_FACTOR = 0.5;
const MAX_FACTOR = 1.75;

/**
 * The scoring-and-shape equation.
 *
 *   factor = (edge in this league + s) ÷ (edge in the baseline league + s)
 *   value  = market value × factor,  factor kept within 0.5 … 1.75
 *
 * where edge = points per game above replacement, floored at 0, and s = 3 keeps
 * players near replacement from swinging wildly on a fraction of a point.
 * A TE in a TE-premium league gains only by as much as he out-catches the
 * replacement TE, because the replacement TE gets the same bonus.
 */
export function adjustmentFactor(leagueEdge: number, baselineEdge: number): number {
  const factor = (Math.max(0, leagueEdge) + EDGE_SMOOTHING) / (Math.max(0, baselineEdge) + EDGE_SMOOTHING);
  return Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, factor));
}

export interface PlayerInput { id: string; position: Position; marketValue: number; stats?: StatLine | null }
export interface ValuedPlayer {
  id: string; position: Position; marketValue: number;
  /** Market value adjusted for this league. Equals marketValue when there is no stat line to adjust with. */
  value: number;
  factor: number;
  adjusted: boolean;
  ppg: number | null; replacementPpg: number; edge: number | null;
  baselinePpg: number | null; baselineEdge: number | null;
}

export interface LeagueContext { shape: LeagueShape; rules: ScoringRules }

/** Value every player for one league. Players without a stat line keep their market value and are marked. */
export function valuePlayers(players: readonly PlayerInput[], league: LeagueContext, baseline: LeagueContext = BASELINE): { players: ValuedPlayer[]; replacement: ReplacementLevels; baselineReplacement: ReplacementLevels } {
  const scored = players.map((p) => ({ p, ppg: pointsPerGame(p.stats, p.position, league.rules), base: pointsPerGame(p.stats, p.position, baseline.rules) }));
  const replacement = replacementLevels(scored.filter((s) => s.ppg !== null).map((s) => ({ position: s.p.position, ppg: s.ppg as number })), league.shape);
  const baselineReplacement = replacementLevels(scored.filter((s) => s.base !== null).map((s) => ({ position: s.p.position, ppg: s.base as number })), baseline.shape);
  return {
    replacement, baselineReplacement,
    players: scored.map(({ p, ppg, base }) => {
      const adjusted = ppg !== null && base !== null;
      const edge = ppg === null ? null : ppg - replacement.ppg[p.position];
      const baselineEdge = base === null ? null : base - baselineReplacement.ppg[p.position];
      const factor = adjusted ? adjustmentFactor(edge as number, baselineEdge as number) : 1;
      return { id: p.id, position: p.position, marketValue: p.marketValue, value: p.marketValue * factor, factor, adjusted, ppg, replacementPpg: replacement.ppg[p.position], edge, baselinePpg: base, baselineEdge };
    }),
  };
}

/**
 * The value of the best player nobody rosters: the first one past
 * teams × roster size. A team can always add him for free, so a trade is
 * judged on what each player is worth ABOVE him.
 */
export function freeAgentValue(values: readonly number[], shape: LeagueShape): number {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => b - a);
  return sorted[Math.max(1, Math.floor(shape.teams)) * rosterSize(shape)] ?? 0;
}

export type TradeVerdict = "EVEN" | "FAVORS_A" | "FAVORS_B";
export interface TradeSideResult { playerIds: string[]; value: number; aboveFreeAgent: number }
export interface TradeEvaluation {
  /** What team A receives and what team B receives. */
  a: TradeSideResult; b: TradeSideResult;
  freeAgentValue: number;
  /** Share of the larger side by which the two differ, 0 … 1. */
  gap: number;
  verdict: TradeVerdict;
}
/** Sides within this share of each other are called even. */
export const EVEN_BAND = 0.08;

/**
 * Compare what each team RECEIVES, counting only value above a free-agent
 * pickup. That is what makes two decent players worth less than one star: the
 * team taking two has to cut someone, and the second player is only as useful
 * as his margin over a free replacement.
 */
export function evaluateTrade(aReceives: readonly string[], bReceives: readonly string[], valueOf: (id: string) => number | undefined, freeAgent: number): TradeEvaluation {
  const side = (ids: readonly string[]): TradeSideResult => {
    let value = 0;
    let above = 0;
    for (const id of ids) {
      const v = valueOf(id) ?? 0;
      value += v;
      above += Math.max(0, v - freeAgent);
    }
    return { playerIds: [...ids], value, aboveFreeAgent: above };
  };
  const a = side(aReceives);
  const b = side(bReceives);
  const larger = Math.max(a.aboveFreeAgent, b.aboveFreeAgent);
  const gap = larger > 0 ? Math.abs(a.aboveFreeAgent - b.aboveFreeAgent) / larger : 0;
  const verdict: TradeVerdict = gap <= EVEN_BAND ? "EVEN" : a.aboveFreeAgent > b.aboveFreeAgent ? "FAVORS_A" : "FAVORS_B";
  return { a, b, freeAgentValue: freeAgent, gap, verdict };
}

/** Rank → value for a user's own rankings: the Nth player on their board is worth what the market's Nth player is worth. */
export function valuesFromRanking(rankedIds: readonly string[], marketValuesDescending: readonly number[]): Map<string, number> {
  const out = new Map<string, number>();
  rankedIds.forEach((id, i) => { if (!out.has(id)) out.set(id, marketValuesDescending[i] ?? 0); });
  return out;
}

// ---------------------------------------------------------------------------
// Completed trades

export interface WeekLineup {
  week: number;
  /** For each team: who was rostered (with points scored) and who started. */
  teams: ReadonlyArray<{ teamId: string; points: Readonly<Record<string, number>>; starters: readonly string[] }>;
}
export interface CompletedTradeInput {
  /** First week whose games came after the trade. */
  fromWeek: number;
  a: { teamId: string; received: readonly string[] };
  b: { teamId: string; received: readonly string[] };
  positionOf: (playerId: string) => Position | null;
  weeks: readonly WeekLineup[];
  shape: LeagueShape;
}
export interface TradedPlayerResult {
  playerId: string; position: Position | null;
  weeksRostered: number; weeksStarted: number;
  /** Points scored in the weeks he started for the team that traded for him. */
  startedPoints: number;
  /** Those points minus what a replacement at his position would have scored in the same weeks. */
  overReplacement: number;
}
export interface CompletedTradeGrade {
  weeksCounted: number;
  replacementPpg: Record<Position, number>;
  a: { teamId: string; startedPoints: number; overReplacement: number; players: TradedPlayerResult[] };
  b: { teamId: string; startedPoints: number; overReplacement: number; players: TradedPlayerResult[] };
  /** Points over replacement, A minus B. */
  margin: number;
  verdict: TradeVerdict | "TOO_EARLY";
}
/** Margins inside this many points over replacement per counted week are called even. */
export const EVEN_POINTS_PER_WEEK = 1.5;

/**
 * Replacement level from the league's own results: every rostered player's
 * average in the weeks he scored, run through the same lineup-filling rule as
 * the projections. So "replacement QB" means the best QB who would not start
 * in THIS league, at THIS league's scoring.
 */
export function leagueReplacementPpg(weeks: readonly WeekLineup[], positionOf: (id: string) => Position | null, shape: LeagueShape): Record<Position, number> {
  const totals = new Map<string, { sum: number; n: number }>();
  for (const week of weeks) {
    for (const team of week.teams) {
      for (const [id, pts] of Object.entries(team.points)) {
        // A zero is a bye, an inactive or an injury week; it says nothing about his level.
        if (!Number.isFinite(pts) || pts === 0) continue;
        const t = totals.get(id) ?? { sum: 0, n: 0 };
        t.sum += pts; t.n += 1;
        totals.set(id, t);
      }
    }
  }
  const pool: Array<{ position: Position; ppg: number }> = [];
  for (const [id, t] of totals) {
    const position = positionOf(id);
    if (position) pool.push({ position, ppg: t.sum / t.n });
  }
  return replacementLevels(pool, shape).ppg;
}

/**
 * Who won a completed trade so far. Each player counts only in weeks he was in
 * the starting lineup of the team that traded for him: points on a bench won
 * nobody a matchup. Each started week is credited as points above the league's
 * replacement at his position, so a QB's 20 is weighed against the QB a team
 * could have started instead, not against a receiver's 20.
 */
export function gradeCompletedTrade(input: CompletedTradeInput): CompletedTradeGrade {
  const weeks = input.weeks.filter((w) => w.week >= input.fromWeek);
  // Replacement is measured over the whole season on record, which is steadier than the few weeks since the trade.
  const replacementPpg = leagueReplacementPpg(input.weeks, input.positionOf, input.shape);
  const side = (teamId: string, received: readonly string[]) => {
    const players = received.map((playerId): TradedPlayerResult => {
      const position = input.positionOf(playerId);
      let weeksRostered = 0, weeksStarted = 0, startedPoints = 0, overReplacement = 0;
      for (const week of weeks) {
        const team = week.teams.find((t) => t.teamId === teamId);
        if (!team || !(playerId in team.points)) continue;
        weeksRostered += 1;
        if (!team.starters.includes(playerId)) continue;
        const pts = team.points[playerId] ?? 0;
        weeksStarted += 1;
        startedPoints += pts;
        overReplacement += pts - (position ? replacementPpg[position] : 0);
      }
      return { playerId, position, weeksRostered, weeksStarted, startedPoints, overReplacement };
    });
    return { teamId, players, startedPoints: players.reduce((s, p) => s + p.startedPoints, 0), overReplacement: players.reduce((s, p) => s + p.overReplacement, 0) };
  };
  const a = side(input.a.teamId, input.a.received);
  const b = side(input.b.teamId, input.b.received);
  const margin = a.overReplacement - b.overReplacement;
  const weeksCounted = weeks.length;
  const verdict: CompletedTradeGrade["verdict"] = weeksCounted === 0 ? "TOO_EARLY"
    : Math.abs(margin) <= EVEN_POINTS_PER_WEEK * weeksCounted ? "EVEN" : margin > 0 ? "FAVORS_A" : "FAVORS_B";
  return { weeksCounted, replacementPpg, a, b, margin, verdict };
}
