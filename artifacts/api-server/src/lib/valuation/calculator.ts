/**
 * The standalone trade calculator: any league setup, no synced league needed.
 *
 * Values are the market board re-priced for the settings the user picks. With
 * "my rankings" (premium) the same values are handed out by the user's own
 * positional order: their RB13 is worth what the market's RB13 is worth.
 */
import { pool } from "@workspace/db";
import { getUserEntitlements } from "../entitlements";
import { getRankingsBaseline } from "../rankings";
import { parseRankingsQuery } from "../rankingsBaseline";
import { loadSeasonStats, matchStatLines } from "../sharedNfl/playerStats.js";
import { SCORING_PRESETS, evaluateTrade, freeAgentValue, type LeagueShape, type ScoringPreset, type ScoringRules } from "./engine.js";
import { adjustLeagueValues, marketBaseline } from "./leagueValues.js";

export interface CalculatorSettings {
  scoring: ScoringPreset; teams: number; qb: number; rb: number; wr: number; te: number; flex: number;
  superflex: boolean; bench: number; tePremium: number;
}
export const DEFAULT_SETTINGS: CalculatorSettings = { scoring: "PPR", teams: 12, qb: 1, rb: 2, wr: 2, te: 1, flex: 1, superflex: false, bench: 6, tePremium: 0 };

const clamp = (value: unknown, min: number, max: number, fallback: number, whole = true) => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  const bounded = Math.min(max, Math.max(min, n));
  return whole ? Math.round(bounded) : Math.round(bounded * 100) / 100;
};

/** Anything missing or out of range falls back to a standard 12-team PPR league. */
export function parseCalculatorSettings(input: Readonly<Record<string, unknown>> | null | undefined): CalculatorSettings {
  const s = input ?? {};
  const d = DEFAULT_SETTINGS;
  return {
    scoring: s.scoring === "HALF_PPR" || s.scoring === "STANDARD" ? s.scoring : "PPR",
    teams: clamp(s.teams, 4, 20, d.teams), qb: clamp(s.qb, 0, 2, d.qb), rb: clamp(s.rb, 0, 4, d.rb), wr: clamp(s.wr, 0, 5, d.wr),
    te: clamp(s.te, 0, 3, d.te), flex: clamp(s.flex, 0, 4, d.flex), superflex: s.superflex === true || s.superflex === "true",
    bench: clamp(s.bench, 0, 20, d.bench), tePremium: clamp(s.tePremium, 0, 2, d.tePremium, false),
  };
}

export const settingsShape = (s: CalculatorSettings): LeagueShape =>
  ({ teams: s.teams, qb: s.qb, rb: s.rb, wr: s.wr, te: s.te, flex: s.flex, superflex: s.superflex ? 1 : 0, bench: s.bench });
export const settingsRules = (s: CalculatorSettings): ScoringRules =>
  ({ ...SCORING_PRESETS[s.scoring], recBonus: s.tePremium > 0 ? { TE: s.tePremium } : {} });

/**
 * Re-price players by the user's own rankings, position by position: their RB13 is worth what the
 * market's RB13 is worth. Players they have not ranked, or with no known position, keep their value.
 */
export function applyUserRanking(values: ReadonlyMap<string, number>, rankedIds: readonly string[], positions: ReadonlyMap<string, string>): Map<string, number> {
  const out = new Map(values);
  const marketByPosition = new Map<string, number[]>();
  for (const [id, value] of values) {
    const position = positions.get(id);
    if (!position) continue;
    const list = marketByPosition.get(position) ?? [];
    list.push(value); marketByPosition.set(position, list);
  }
  for (const list of marketByPosition.values()) list.sort((a, b) => b - a);
  const seen = new Map<string, number>();
  for (const id of rankedIds) {
    const position = positions.get(id);
    if (!position || !values.has(id)) continue;
    const index = seen.get(position) ?? 0;
    seen.set(position, index + 1);
    const value = marketByPosition.get(position)?.[index];
    if (value != null) out.set(id, value);
  }
  return out;
}

export class CalculatorError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

/** The user's ranking set in rank order, or an error if it is not theirs. */
export async function userRankingOrder(userId: string, rankingSetId: string): Promise<string[]> {
  const result = await pool.query<{ canonical_player_id: string }>(
    `SELECT e.canonical_player_id FROM ranking_set_entries e
       JOIN ranking_sets r ON r.id = e.ranking_set_id
      WHERE r.id = $1 AND r.owner_user_id = $2 ORDER BY e.rank`,
    [rankingSetId, userId],
  );
  if (!result.rowCount) throw new CalculatorError(404, "RANKING_SET_NOT_FOUND", "Ranking set not found.");
  return result.rows.map((row) => row.canonical_player_id);
}

/** The user's ranking order when they asked for it and may use it; null for market values. */
export async function rankingOrderFor(userId: string, rankingSetId: unknown): Promise<string[] | null> {
  if (typeof rankingSetId !== "string" || !rankingSetId.trim()) return null;
  if (!(await getUserEntitlements(userId)).premium) throw new CalculatorError(403, "PREMIUM_REQUIRED", "Grading by your own rankings is a premium feature.");
  return userRankingOrder(userId, rankingSetId.trim());
}

export interface CalculatorPlayer { id: string; name: string; position: string; team: string | null; value: number }
export interface CalculatorBoard { settings: CalculatorSettings; players: CalculatorPlayer[]; freeAgentValue: number; valuesAsOf: string | null }

type Baseline = Awaited<ReturnType<typeof getRankingsBaseline>>;
let market: { at: number; value: Promise<{ board: Baseline; stats: Awaited<ReturnType<typeof loadSeasonStats>> }> } | null = null;
/** The market board and stat lines, shared by every request for a minute. */
function loadMarket() {
  if (!market || Date.now() - market.at > 60_000) {
    const value = (async () => {
      const board = await getRankingsBaseline(parseRankingsQuery({ mode: "DRAFT", scoringFormat: "PPR" }));
      return { board, stats: await loadSeasonStats(board.season) };
    })();
    market = { at: Date.now(), value };
    value.catch(() => { market = null; });
  }
  return market.value;
}

export function buildBoard(input: {
  players: ReadonlyArray<{ canonicalPlayerId: string; playerName: string; position: string; team: string | null; baselineValue: number }>;
  stats: Parameters<typeof matchStatLines>[1]; settings: CalculatorSettings; rankedIds?: readonly string[] | null; valuesAsOf?: string | null;
}): CalculatorBoard {
  const priced = input.players.filter((player) => player.baselineValue > 0);
  const statLines = matchStatLines(priced.map((p) => ({ id: p.canonicalPlayerId, name: p.playerName, position: p.position })), input.stats);
  let values: ReadonlyMap<string, number> = adjustLeagueValues({
    marketValues: new Map(priced.map((p) => [p.canonicalPlayerId, p.baselineValue])),
    positions: new Map(priced.map((p) => [p.canonicalPlayerId, p.position])),
    statLines, league: { shape: settingsShape(input.settings), rules: settingsRules(input.settings) }, baseline: marketBaseline("non_sf_redraft"),
  }).values;
  if (input.rankedIds) values = applyUserRanking(values, input.rankedIds, new Map(priced.map((p) => [p.canonicalPlayerId, p.position])));
  const players = priced.map((p) => ({ id: p.canonicalPlayerId, name: p.playerName, position: p.position, team: p.team, value: values.get(p.canonicalPlayerId) ?? 0 }))
    .sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
  return { settings: input.settings, players, freeAgentValue: freeAgentValue(players.map((p) => p.value), settingsShape(input.settings)), valuesAsOf: input.valuesAsOf ?? null };
}

export async function getCalculatorBoard(settings: CalculatorSettings, rankedIds?: readonly string[] | null): Promise<CalculatorBoard> {
  const { board, stats } = await loadMarket();
  return buildBoard({ players: board.players, stats: stats.players, settings, rankedIds, valuesAsOf: board.baseline?.sourceAsOf ?? null });
}

export function evaluateOnBoard(board: CalculatorBoard, aReceives: readonly string[], bReceives: readonly string[]) {
  const byId = new Map(board.players.map((player) => [player.id, player]));
  const known = (ids: readonly string[]) => [...new Set(ids)].filter((id) => byId.has(id)).slice(0, 12);
  const a = known(aReceives);
  const b = known(bReceives).filter((id) => !a.includes(id));
  return { ...evaluateTrade(a, b, (id) => byId.get(id)?.value, board.freeAgentValue), players: [...a, ...b].map((id) => byId.get(id)!) };
}
