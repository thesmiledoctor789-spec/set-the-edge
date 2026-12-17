/**
 * Player projections for a week.
 *
 *  - Sims: the suite's own simulation, read from its public game feed. Used for the week it has run.
 *  - Sleeper: Sleeper's projections feed, used for weeks Sims has not simulated.
 *
 * Both are turned into fantasy points with the league's own scoring.
 */
import { logger } from "../logger.js";
import { isPosition, seasonPoints, type Position, type ScoringRules, type StatLine } from "../valuation/engine.js";
import { nameKey } from "./playerStats.js";

export interface SimsPlayer { name: string; team: string | null; position: Position; stats: StatLine; hasTouchdowns: boolean }
export interface SleeperProjection { playerId: string; position: string | null; ptsStd: number; rec: number }

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : null);

/** The names Sims uses for each stat (the same list its box score accepts). */
const SIMS_STATS: Record<keyof Omit<StatLine, "games" | "fumLost">, string[]> = {
  passYd: ["passing_yards", "pass_yards"], passTd: ["passing_tds", "pass_tds", "passing_touchdowns"], passInt: ["interceptions", "ints", "passing_interceptions"],
  rushYd: ["rushing_yards", "rush_yards"], rushTd: ["rushing_tds", "rush_tds", "rushing_touchdowns"],
  rec: ["receptions"], recYd: ["receiving_yards", "rec_yards"], recTd: ["receiving_tds", "rec_tds", "receiving_touchdowns"],
};

/** Read one Sims game: one projected stat line per player. Rows may be one per stat or one wide row per player. */
export function parseSimsGame(payload: unknown): SimsPlayer[] {
  const game = Object.keys(record(record(payload).game)).length ? record(record(payload).game) : record(payload);
  const means = new Map<string, { name: string; team: string | null; position: Position; values: Map<string, number> }>();
  for (const raw of list(game.players)) {
    const row = record(raw);
    const position = String(row.position ?? "").toUpperCase();
    if (typeof row.player_name !== "string" || !isPosition(position)) continue;
    const key = `${row.team}|${row.player_name}`;
    const entry = means.get(key) ?? { name: row.player_name, team: typeof row.team === "string" ? row.team : null, position, values: new Map<string, number>() };
    if (typeof row.stat === "string") { const mean = num(row.mean); if (mean != null) entry.values.set(row.stat, mean); }
    for (const [field, value] of Object.entries(row)) if (field.endsWith("_mean")) { const mean = num(value); if (mean != null) entry.values.set(field.slice(0, -5), mean); }
    means.set(key, entry);
  }
  const out: SimsPlayer[] = [];
  for (const entry of means.values()) {
    const stats: StatLine = { games: 1 };
    let any = false, touchdowns = false;
    for (const [field, names] of Object.entries(SIMS_STATS) as Array<[keyof typeof SIMS_STATS, string[]]>) {
      const found = names.map((name) => entry.values.get(name)).find((value) => value != null);
      if (found == null) continue;
      stats[field] = found; any = true;
      if (field === "passTd" || field === "rushTd" || field === "recTd") touchdowns = true;
    }
    if (any) out.push({ name: entry.name, team: entry.team, position: entry.position, stats, hasTouchdowns: touchdowns });
  }
  return out;
}

/** Game ids Sims has published for a season and week. */
export function simsGameIds(core: unknown, season: number, week: number): string[] {
  return list(record(core).games).map(record).filter((game) => num(game.season) === season && num(game.week) === week)
    .map((game) => String(game.game_id ?? game.id ?? "")).filter(Boolean);
}

/** Read Sleeper's weekly projections: a list of rows, or an object keyed by player id. */
export function parseSleeperProjections(payload: unknown): SleeperProjection[] {
  const rows: Array<[string, Record<string, unknown>]> = Array.isArray(payload)
    ? payload.map((raw) => { const row = record(raw); return [String(row.player_id ?? ""), row]; })
    : Object.entries(record(payload)).map(([key, raw]) => [key, record(raw)]);
  const out: SleeperProjection[] = [];
  for (const [playerId, row] of rows) {
    const stats = Object.keys(record(row.stats)).length ? record(row.stats) : row;
    const rec = num(stats.rec) ?? 0;
    // Standard points when given; otherwise PPR points with the catches taken back out.
    const std = num(stats.pts_std) ?? (num(stats.pts_ppr) != null ? num(stats.pts_ppr)! - rec : num(stats.pts_half_ppr) != null ? num(stats.pts_half_ppr)! - rec / 2 : null);
    if (!playerId || std == null) continue;
    const player = record(row.player);
    out.push({ playerId, position: typeof player.position === "string" ? player.position : typeof row.position === "string" ? row.position : null, ptsStd: std, rec });
  }
  return out;
}

/** Sleeper projects in standard scoring; add this league's points per catch. */
export function sleeperLeaguePoints(projection: SleeperProjection, rules: ScoringRules, position: string | null): number {
  const bonus = isPosition(position) ? rules.recBonus[position] ?? 0 : 0;
  return Math.round((projection.ptsStd + projection.rec * (rules.rec + bonus)) * 100) / 100;
}

export function simsLeaguePoints(player: SimsPlayer, rules: ScoringRules): number {
  return Math.round(seasonPoints(player.stats, player.position, rules) * 100) / 100;
}

export const simsKey = (name: string, position: string | null | undefined) => `${String(position ?? "").toUpperCase()}|${nameKey(name)}`;

type Fetcher = (url: string) => Promise<unknown>;
const fetchJson: Fetcher = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${new URL(url).host} responded ${response.status}`);
  return response.json();
};
const SIMS_BASE = () => (process.env.SIMS_BASE_URL || "https://sundayledger.net").replace(/\/+$/, "");
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, minutes: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < minutes * 60_000) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Sims projections for a week, or an empty list when Sims has not run it or lacks touchdowns. */
export async function loadSimsWeek(season: number, week: number, fetcher: Fetcher = fetchJson): Promise<SimsPlayer[]> {
  try {
    return await cached(`sims|${season}|${week}`, 20, async () => {
      const ids = simsGameIds(await fetcher(`${SIMS_BASE()}/api/public/core`), season, week);
      const players: SimsPlayer[] = [];
      for (const id of ids) {
        try { players.push(...parseSimsGame(await fetcher(`${SIMS_BASE()}/api/public/game/${encodeURIComponent(id)}`))); } catch (err) { logger.warn({ err, id }, "[projections] sims game failed"); }
      }
      // Without touchdowns the totals would run far too low, so the feed is not used at all.
      return players.some((player) => player.hasTouchdowns) ? players : [];
    });
  } catch (err) {
    logger.warn({ err, season, week }, "[projections] sims unavailable");
    return [];
  }
}

export async function loadSleeperWeek(season: number, week: number, fetcher: Fetcher = fetchJson): Promise<SleeperProjection[]> {
  try {
    return await cached(`sleeper|${season}|${week}`, 60, async () => parseSleeperProjections(await fetcher(
      `https://api.sleeper.app/projections/nfl/${season}/${week}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE&position[]=K&position[]=DEF`)));
  } catch (err) {
    logger.warn({ err, season, week }, "[projections] sleeper unavailable");
    return [];
  }
}
