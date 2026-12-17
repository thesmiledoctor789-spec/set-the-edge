/**
 * Season stat lines for NFL skill players, pulled once a day from ESPN's public
 * season statistics feed and kept in nfl_player_season_stats.
 *
 * These are what let one set of market values be re-scored for a league: a
 * player's catches, yards and touchdowns turn into points under any scoring.
 */
import { pool } from "@workspace/db";
import { logger } from "../logger.js";
import type { Position, StatLine } from "../valuation/engine.js";
import { isPosition } from "../valuation/engine.js";
import { ensureSharedNflSchema } from "./schema.js";

const FEED = "https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/statistics/byathlete";
const CATEGORIES = [
  { category: "offense:passing", sort: "passing.passingYards:desc" },
  { category: "offense:rushing", sort: "rushing.rushingYards:desc" },
  { category: "offense:receiving", sort: "receiving.receivingYards:desc" },
] as const;
// A page of 250 players is several megabytes; small pages stay quick and well inside the timeout.
const PAGE_SIZE = 50;
const MAX_PAGES = 14;

export interface PlayerSeasonStats {
  athleteId: string; displayName: string; position: Position; team: string | null; stats: StatLine;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Read one page of the feed. Columns are found by name, so a reordered feed still parses. */
export function parseStatsPage(payload: unknown): { players: PlayerSeasonStats[]; pages: number } {
  const root = record(payload);
  const columns = new Map<string, string[]>();
  for (const raw of list(root.categories)) {
    const category = record(raw);
    if (typeof category.name === "string") columns.set(category.name, list(category.names).map(String));
  }
  const players: PlayerSeasonStats[] = [];
  for (const raw of list(root.athletes)) {
    const entry = record(raw);
    const athlete = record(entry.athlete);
    const position = record(athlete.position).abbreviation;
    if (typeof athlete.id !== "string" || typeof athlete.displayName !== "string" || !isPosition(position)) continue;
    const values = new Map<string, number>();
    for (const rawCategory of list(entry.categories)) {
      const category = record(rawCategory);
      const names = typeof category.name === "string" ? columns.get(category.name) : undefined;
      if (!names) continue;
      list(category.values).forEach((value, index) => {
        if (typeof value === "number" && Number.isFinite(value) && names[index]) values.set(names[index], value);
      });
    }
    const games = values.get("gamesPlayed") ?? 0;
    if (games <= 0) continue;
    const get = (name: string) => values.get(name) ?? 0;
    players.push({
      athleteId: athlete.id, displayName: athlete.displayName, position,
      team: typeof athlete.teamShortName === "string" ? athlete.teamShortName : null,
      stats: {
        games,
        passYd: get("passingYards"), passTd: get("passingTouchdowns"), passInt: get("interceptions"),
        rushYd: get("rushingYards"), rushTd: get("rushingTouchdowns"),
        rec: get("receptions"), recYd: get("receivingYards"), recTd: get("receivingTouchdowns"),
        fumLost: get("rushingFumblesLost") + get("receivingFumblesLost"),
      },
    });
  }
  const pages = Number(record(root.pagination).pages);
  return { players, pages: Number.isFinite(pages) && pages > 0 ? pages : 1 };
}

type Fetcher = (url: string) => Promise<unknown>;
const fetchJson: Fetcher = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`ESPN statistics responded ${response.status}`);
  return response.json();
};

async function fetchCategory(season: number, group: (typeof CATEGORIES)[number], fetcher: Fetcher): Promise<PlayerSeasonStats[]> {
  const out: PlayerSeasonStats[] = [];
  for (let page = 1, pages = 1; page <= pages && page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ region: "us", lang: "en", contentorigin: "espn", isqualified: "false", page: String(page), limit: String(PAGE_SIZE), category: group.category, sort: group.sort, season: String(season), seasontype: "2" });
    const parsed = parseStatsPage(await fetcher(`${FEED}?${query}`));
    pages = parsed.pages;
    out.push(...parsed.players);
  }
  return out;
}

/** Every skill player with a stat line this season. Each player appears once. */
export async function fetchSeasonStats(season: number, fetcher: Fetcher = fetchJson): Promise<PlayerSeasonStats[]> {
  const byId = new Map<string, PlayerSeasonStats>();
  // Every row carries the player's whole line, so the first copy seen is complete.
  for (const group of CATEGORIES) for (const player of await fetchCategory(season, group, fetcher)) if (!byId.has(player.athleteId)) byId.set(player.athleteId, player);
  return [...byId.values()];
}

export async function saveSeasonStats(season: number, players: readonly PlayerSeasonStats[]): Promise<number> {
  if (!players.length || !(await ensureSharedNflSchema())) return 0;
  await pool.query(
    `INSERT INTO nfl_player_season_stats (season, provider_player_id, display_name, position, team, games, stats, updated_at)
     SELECT $1::integer, row.id, row.name, row.position, row.team, row.games, row.stats, now()
       FROM jsonb_to_recordset($2::jsonb) AS row(id text, name text, position text, team text, games integer, stats jsonb)
     ON CONFLICT (season, provider, provider_player_id) DO UPDATE
       SET display_name = EXCLUDED.display_name, position = EXCLUDED.position, team = EXCLUDED.team,
           games = EXCLUDED.games, stats = EXCLUDED.stats, updated_at = now()`,
    [season, JSON.stringify(players.map((p) => ({ id: p.athleteId, name: p.displayName, position: p.position, team: p.team, games: Math.round(p.stats.games), stats: p.stats })))],
  );
  return players.length;
}

export interface StatsRefreshState { at: string; ok: boolean; players: number; error: string | null; running: boolean }
let lastRefresh: StatsRefreshState | null = null;
export const statsRefreshState = (): StatsRefreshState | null => lastRefresh;

let running: Promise<number> | null = null;
/** Pull and store one season. Each category is saved as it arrives, so one failed request does not lose the rest. */
export function refreshSeasonStats(season: number, fetcher: Fetcher = fetchJson): Promise<number> {
  running ??= (async () => {
    const seen = new Set<string>();
    lastRefresh = { at: new Date().toISOString(), ok: false, players: 0, error: null, running: true };
    try {
      for (const group of CATEGORIES) {
        const players = (await fetchCategory(season, group, fetcher)).filter((player) => !seen.has(player.athleteId));
        await saveSeasonStats(season, players);
        for (const player of players) seen.add(player.athleteId);
        lastRefresh = { ...lastRefresh, players: seen.size };
      }
      lastRefresh = { ...lastRefresh, ok: seen.size > 0, running: false, error: seen.size ? null : "The feed returned no players." };
      logger.info({ season, players: seen.size }, "[shared-nfl] player season stats refreshed");
    } catch (err) {
      lastRefresh = { ...lastRefresh, running: false, ok: false, error: String((err as Error)?.message ?? err).slice(0, 200) };
      logger.warn({ err, season, saved: seen.size }, "[shared-nfl] player season stats refresh failed");
    }
    return seen.size;
  })().finally(() => { running = null; });
  return running;
}

/** Start a pull if nothing is stored and none was tried in the last ten minutes. Never waits for it. */
export function refreshSeasonStatsIfEmpty(season: number): void {
  // Never from a test run, and never when the shared sync is switched off.
  if (process.env.SHARED_NFL_SYNC === "off" || process.env.NODE_TEST_CONTEXT) return;
  if (running || (lastRefresh && Date.now() - Date.parse(lastRefresh.at) < 10 * 60_000)) return;
  void refreshSeasonStats(season);
}

/** "Amon-Ra St. Brown" and "Amon Ra St Brown Jr." compare equal. */
export function nameKey(name: string): string {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[.'’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/ (jr|sr|ii|iii|iv|v)$/, "");
}

/** Fewer games than this is too little to judge a player's scoring on. */
export const MIN_GAMES = 4;

/**
 * Match stat lines to our players by name and position. A name that belongs to
 * two players at the same position on either side is left unmatched rather than guessed.
 */
export function matchStatLines(
  players: ReadonlyArray<{ id: string; name: string; position: string | null }>,
  stats: readonly PlayerSeasonStats[],
): Map<string, StatLine> {
  const key = (name: string, position: string | null) => `${position}|${nameKey(name)}`;
  const lines = new Map<string, StatLine | null>();
  for (const line of stats) {
    const k = key(line.displayName, line.position);
    lines.set(k, lines.has(k) ? null : line.stats);
  }
  const owners = new Map<string, string | null>();
  for (const player of players) {
    const k = key(player.name, player.position);
    owners.set(k, owners.has(k) ? null : player.id);
  }
  const matched = new Map<string, StatLine>();
  for (const [k, id] of owners) {
    const line = lines.get(k);
    if (id && line && line.games >= MIN_GAMES) matched.set(id, line);
  }
  return matched;
}

/** Stat lines from the newest stored season at or before `season`. Empty when nothing is stored. */
export async function loadSeasonStats(season: number, client: Pick<typeof pool, "query"> = pool): Promise<{ season: number | null; players: PlayerSeasonStats[] }> {
  try {
    const result = await client.query<{ season: number; provider_player_id: string; display_name: string; position: string; team: string | null; stats: StatLine }>(
      `SELECT season, provider_player_id, display_name, position, team, stats
         FROM nfl_player_season_stats
        WHERE season = (SELECT max(season) FROM nfl_player_season_stats WHERE season <= $1 AND season >= $1 - 1)`,
      [season],
    );
    const rows = result?.rows ?? [];
    const players = rows.filter((row) => isPosition(row.position) && row.stats && typeof row.stats.games === "number")
      .map((row) => ({ athleteId: row.provider_player_id, displayName: row.display_name, position: row.position as Position, team: row.team, stats: row.stats }));
    if (!players.length) refreshSeasonStatsIfEmpty(season);
    return { season: rows[0]?.season ?? null, players };
  } catch {
    // No table yet, or a database that cannot answer: values simply stay unadjusted.
    return { season: null, players: [] };
  }
}
