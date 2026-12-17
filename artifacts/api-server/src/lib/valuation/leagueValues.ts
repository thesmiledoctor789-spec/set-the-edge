/**
 * Market values re-priced for one league: its scoring (PPR amount, TE premium,
 * touchdown and yardage settings), its size and its starting lineup.
 *
 * Every player moves by how his points over a replacement player at his
 * position change between the league the market assumes and this league.
 * No position is raised or lowered as a block.
 */
import { pool } from "@workspace/db";
import { loadSeasonStats, matchStatLines } from "../sharedNfl/playerStats.js";
import { BASELINE_SHAPE, SCORING_PRESETS, isPosition, rulesFromLeagueSettings, valuePlayers, type LeagueContext, type LeagueShape, type Position, type ScoringRules, type StatLine } from "./engine.js";

interface SettingsLike {
  scoringFormat?: string | null; pprValue?: number | null; teamCount: number;
  qbSlots: number; rbSlots: number; wrSlots: number; teSlots: number; flexSlots: number;
  superflex: boolean; benchSpots: number; values?: unknown;
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export function leagueShape(settings: SettingsLike): LeagueShape {
  return {
    teams: Math.max(2, count(settings.teamCount)), qb: count(settings.qbSlots), rb: count(settings.rbSlots), wr: count(settings.wrSlots),
    te: count(settings.teSlots), flex: count(settings.flexSlots), superflex: settings.superflex ? 1 : 0, bench: count(settings.benchSpots),
  };
}

/** The league's own scoring where the sync saved it; otherwise its PPR amount on standard scoring. */
export function leagueRules(settings: SettingsLike): ScoringRules {
  const preset = settings.scoringFormat === "STANDARD" ? SCORING_PRESETS.STANDARD : settings.scoringFormat === "HALF_PPR" ? SCORING_PRESETS.HALF_PPR : SCORING_PRESETS.PPR;
  const fallback: ScoringRules = typeof settings.pprValue === "number" && Number.isFinite(settings.pprValue) ? { ...preset, rec: settings.pprValue } : preset;
  const saved = record(settings.values);
  return rulesFromLeagueSettings(record(saved.scoringSettings ?? saved.scoring_settings), fallback);
}

/** The league the market values were priced for: 12 teams, PPR, one quarterback unless it is the superflex list. */
export function marketBaseline(format: string | null | undefined): LeagueContext {
  const superflex = typeof format === "string" && format.startsWith("sf");
  return { shape: { ...BASELINE_SHAPE, superflex: superflex ? 1 : 0 }, rules: SCORING_PRESETS.PPR };
}

export interface LeagueValues { values: Map<string, number>; adjusted: number; total: number }

export function adjustLeagueValues(input: {
  marketValues: ReadonlyMap<string, number>; positions: ReadonlyMap<string, string>;
  statLines: ReadonlyMap<string, StatLine>; league: LeagueContext; baseline: LeagueContext;
}): LeagueValues {
  const players = [...input.marketValues].filter(([id, value]) => value > 0 && isPosition(input.positions.get(id)))
    .map(([id, marketValue]) => ({ id, position: input.positions.get(id) as Position, marketValue, stats: input.statLines.get(id) ?? null }));
  const valued = valuePlayers(players, input.league, input.baseline).players;
  const typical = new Map<Position, number>();
  for (const position of ["QB", "RB", "WR", "TE"] as const) {
    const factors = valued.filter((p) => p.position === position && p.adjusted).map((p) => p.factor).sort((a, b) => a - b);
    typical.set(position, factors.length ? factors[factors.length >> 1] : 1);
  }
  const values = new Map(input.marketValues);
  let adjusted = 0;
  for (const player of valued) {
    if (player.adjusted) adjusted += 1;
    // No stat line yet (a rookie, a long injury): move with the typical player at the position.
    values.set(player.id, Math.round(player.marketValue * (player.adjusted ? player.factor : typical.get(player.position) ?? 1)));
  }
  return { values, adjusted, total: valued.length };
}

/** Load names and stat lines, then re-price. With no stat lines stored the market values come back unchanged. */
export async function leagueAdjustedValues(input: {
  marketValues: ReadonlyMap<string, number>; positions: ReadonlyMap<string, string>;
  settings: SettingsLike; format: string | null | undefined; season: number;
}): Promise<LeagueValues & { statsSeason: number | null }> {
  const stats = await loadSeasonStats(input.season);
  if (!stats.players.length) return { values: new Map(input.marketValues), adjusted: 0, total: input.marketValues.size, statsSeason: null };
  let names: Array<{ id: string; display_name: string }> = [];
  try {
    names = (await pool.query<{ id: string; display_name: string }>("SELECT id, display_name FROM canonical_players WHERE id = ANY($1::text[])", [[...input.marketValues.keys()]])).rows;
  } catch { /* unadjusted below */ }
  const statLines = matchStatLines(names.map((row) => ({ id: row.id, name: row.display_name, position: input.positions.get(row.id) ?? null })), stats.players);
  const result = adjustLeagueValues({ marketValues: input.marketValues, positions: input.positions, statLines, league: { shape: leagueShape(input.settings), rules: leagueRules(input.settings) }, baseline: marketBaseline(input.format) });
  return { ...result, statsSeason: stats.season };
}
