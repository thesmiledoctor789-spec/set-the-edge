import { pool } from "@workspace/db";
import { getPlayerHeadshotIdentityRows, resolveEspnIdentitiesWithCatalog } from "./headshots";
import { logger } from "./logger";

export type ScoringFormat = "PPR" | "HALF_PPR" | "STANDARD";
export type GameStatus = "COMPLETED" | "UPCOMING" | "IN_PROGRESS" | "POSTPONED" | "CANCELLED";

export interface RawFantasyStats {
  completions: number | null;
  passingAttempts: number | null;
  passingYards: number | null;
  passingTouchdowns: number | null;
  interceptions: number | null;
  rushingAttempts: number | null;
  rushingYards: number | null;
  rushingTouchdowns: number | null;
  receptions: number | null;
  receivingTargets: number | null;
  receivingYards: number | null;
  receivingTouchdowns: number | null;
  fumbles: number | null;
  fumblesLost: number | null;
}

export interface HistoricalGame {
  eventId: string;
  season: number;
  week: number;
  date: string;
  opponent: string;
  homeAway: "HOME" | "AWAY" | "NEUTRAL";
  status: GameStatus;
  statusDetail: string;
  result: string | null;
  stats: RawFantasyStats | null;
  fantasyPoints: number | null;
}

export interface HistoricalSeason {
  season: number;
  team: string | null;
  gamesPlayed: number | null;
  stats: RawFantasyStats;
  fantasyPoints: number | null;
}

export interface HistoricalStatsResult {
  canonicalPlayerId: string;
  season: number;
  scoringFormat: ScoringFormat;
  source: "ESPN";
  sourceStatus: "FRESH" | "STALE";
  fetchedAt: string;
  warning: string | null;
  games: HistoricalGame[];
  career: HistoricalSeason[];
}

export interface HistoricalStatsProvider {
  getPlayerHistory(input: {
    espnPlayerId: string;
    canonicalPlayerId: string;
    position: string;
    team: string;
    season: number;
    scoringFormat: ScoringFormat;
  }): Promise<Omit<HistoricalStatsResult, "sourceStatus">>;
}

const EMPTY_STATS: RawFantasyStats = {
  completions: null, passingAttempts: null,
  passingYards: null, passingTouchdowns: null, interceptions: null,
  rushingAttempts: null, rushingYards: null, rushingTouchdowns: null,
  receptions: null, receivingTargets: null, receivingYards: null,
  receivingTouchdowns: null, fumbles: null, fumblesLost: null,
};

/** DraftIQu scoring: 0.04/pass yd, 4/pass TD, -2/INT, 0.1/rush or
 * receiving yd, 6/rush or receiving TD, -2/fumble lost, plus 1/0.5/0
 * per reception for PPR/Half-PPR/Standard. Missing required components
 * return null rather than inventing zeroes. */
export function calculateFantasyPoints(
  stats: RawFantasyStats,
  format: ScoringFormat,
  position: string,
): number | null {
  const keys: Array<keyof RawFantasyStats> = position === "QB"
    ? ["passingYards", "passingTouchdowns", "interceptions", "rushingYards", "rushingTouchdowns", "fumblesLost"]
    : ["rushingYards", "rushingTouchdowns", "receptions", "receivingYards", "receivingTouchdowns", "fumblesLost"];
  if (keys.some((key) => stats[key] === null || !Number.isFinite(stats[key]))) return null;
  const receptionValue = format === "PPR" ? 1 : format === "HALF_PPR" ? 0.5 : 0;
  const value =
    (stats.passingYards ?? 0) * 0.04 +
    (stats.passingTouchdowns ?? 0) * 4 -
    (stats.interceptions ?? 0) * 2 +
    (stats.rushingYards ?? 0) * 0.1 +
    (stats.rushingTouchdowns ?? 0) * 6 +
    (stats.receptions ?? 0) * receptionValue +
    (stats.receivingYards ?? 0) * 0.1 +
    (stats.receivingTouchdowns ?? 0) * 6 -
    (stats.fumblesLost ?? 0) * 2;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validDate(value: string | null): value is string {
  return value !== null && Number.isFinite(Date.parse(value));
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function string(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function number(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim() || value === "--") return null;
  const parsed = Number(value.replaceAll(",", ""));
  return Number.isFinite(parsed) ? parsed : null;
}
function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function statsFrom(names: unknown, values: unknown): RawFantasyStats {
  const result = { ...EMPTY_STATS };
  const map = new Map(array(names).map((name, index) => [string(name), array(values)[index]]));
  const assign = (key: keyof RawFantasyStats, name: string) => { result[key] = number(map.get(name)); };
  assign("passingYards", "passingYards");
  assign("completions", "completions");
  assign("passingAttempts", "passingAttempts");
  assign("passingTouchdowns", "passingTouchdowns");
  assign("interceptions", "interceptions");
  assign("rushingAttempts", "rushingAttempts");
  assign("rushingYards", "rushingYards");
  assign("rushingTouchdowns", "rushingTouchdowns");
  assign("receptions", "receptions");
  assign("receivingTargets", "receivingTargets");
  assign("receivingYards", "receivingYards");
  assign("receivingTouchdowns", "receivingTouchdowns");
  assign("fumbles", "fumbles");
  assign("fumblesLost", "fumblesLost");
  return result;
}

function scheduleStatus(type: Record<string, unknown> | null): GameStatus {
  const name = string(type?.name)?.toUpperCase() ?? "";
  const state = string(type?.state)?.toLowerCase();
  if (name.includes("CANCEL")) return "CANCELLED";
  if (name.includes("POSTPON")) return "POSTPONED";
  if (type?.completed === true || state === "post") return "COMPLETED";
  if (state === "in") return "IN_PROGRESS";
  return "UPCOMING";
}

export function normalizeEspnGameLog(
  payload: unknown,
  season: number,
  scoringFormat: ScoringFormat,
  position: string,
): { games: HistoricalGame[]; totals: RawFantasyStats | null; team: string | null; availableSeasons: number[] } {
  const root = record(payload);
  const seasonFilter = array(root?.filters).map(record).find((filter) => filter?.name === "season");
  const validSeasonFilter = seasonFilter?.value === String(season) && Array.isArray(seasonFilter.options);
  // ESPN returns only the league/season filters for a valid season without
  // appearances (e.g. Gibbs before his rookie year). This is not a parse error.
  const sparseEmpty = root && Object.keys(root).length === 1
    && Object.hasOwn(root, "filters") && Array.isArray(root.filters) && validSeasonFilter;
  if (!sparseEmpty && (!root || !Array.isArray(root.names) || !Array.isArray(root.seasonTypes)
    || !record(root.events))) throw new HistoricalStatsError(502, "ESPN returned statistics in an unexpected format.");
  const names = root?.names;
  const events = record(root?.events) ?? {};
  const seasonTypes = array(root?.seasonTypes);
  const regular = seasonTypes
    .flatMap((value) => array(record(value)?.categories))
    .map(record)
    .find((category) => category?.type === "event" && String(category?.splitType) === "2");
  const gameRows = array(regular?.events);
  const games = gameRows.flatMap((rowValue): HistoricalGame[] => {
    const row = record(rowValue);
    const eventId = string(row?.eventId);
    const event = eventId ? record(events[eventId]) : null;
    const week = number(event?.week);
    const date = string(event?.gameDate);
    const opponent = string(record(event?.opponent)?.abbreviation);
    if (!eventId || !event || week === null || !validDate(date) || !opponent) return [];
    const stats = statsFrom(names, row?.stats);
    const atVs = string(event.atVs);
    const completed = Boolean(string(event.gameResult) && string(event.score));
    return [{
      eventId, season, week, date, opponent,
      homeAway: atVs === "@" ? "AWAY" : atVs === "vs" ? "HOME" : "NEUTRAL",
      status: completed ? "COMPLETED" : "IN_PROGRESS",
      statusDetail: completed ? "Final" : "In progress",
      result: completed ? [string(event.gameResult), string(event.score)].join(" ") : null,
      stats: completed ? stats : null,
      fantasyPoints: completed ? calculateFantasyPoints(stats, scoringFormat, position) : null,
    }];
  });
  const totalsValues = regular?.totals
    ?? array(record(record(seasonTypes[0])?.summary)?.stats).map(record).find((item) => item?.type === "total")?.stats;
  const totals = totalsValues ? statsFrom(names, totalsValues) : null;
  const team = seasonTypes.map(record).map((value) => string(value?.displayTeam)).find(Boolean) ?? null;
  const availableSeasons = array(seasonFilter?.options)
    .map(record).map((option) => Number(option?.value)).filter(Number.isSafeInteger);
  return { games, totals, team, availableSeasons };
}

export function normalizeEspnSchedule(payload: unknown, team: string, season: number): HistoricalGame[] {
  const root = record(payload);
  if (!root || !Array.isArray(root.events)) throw new HistoricalStatsError(502, "ESPN returned a schedule in an unexpected format.");
  return root.events.flatMap((eventValue): HistoricalGame[] => {
    const event = record(eventValue);
    const competition = record(array(event?.competitions)[0]);
    const competitors = array(competition?.competitors).map(record).filter(Boolean) as Record<string, unknown>[];
    const own = competitors.find((item) => string(record(item.team)?.abbreviation)?.toUpperCase() === team.toUpperCase());
    const opponent = competitors.find((item) => item !== own);
    const week = number(record(event?.week)?.number);
    const eventId = string(event?.id);
    const date = string(event?.date);
    const opponentAbbr = string(record(opponent?.team)?.abbreviation);
    if (!own || !eventId || !validDate(date) || week === null || !opponentAbbr) return [];
    const statusType = record(record(competition?.status)?.type);
    const status = scheduleStatus(statusType);
    const detail = string(statusType?.shortDetail) ?? string(statusType?.description) ?? "Scheduled";
    return [{
      eventId, season, week, date, opponent: opponentAbbr,
      homeAway: own.homeAway === "home" ? "HOME" : own.homeAway === "away" ? "AWAY" : "NEUTRAL",
      status, statusDetail: detail, result: null, stats: null, fantasyPoints: null,
    }];
  });
}

export function normalizeEspnBoxscoreAthleteStats(
  payload: unknown,
  espnPlayerId: string,
  verifiedCompletedParticipant = false,
  verifiedTeam: string | null = null,
): RawFantasyStats {
  const result = { ...EMPTY_STATS };
  const root = record(payload);
  const teams = array(record(root?.boxscore)?.players).map(record);
  const headerCompetition = record(array(record(root?.header)?.competitions)[0]);
  const isFinal = record(record(headerCompetition?.status)?.type)?.completed === true;
  const matchingTeams = teams.filter((team) => (
    array(team?.statistics).map(record).some((category) => (
      ["passing", "rushing", "receiving", "fumbles"].includes(string(category?.name) ?? "")
      && array(category?.athletes).map(record).some(
        (item) => string(record(item?.athlete)?.id) === espnPlayerId,
      )
    ))
  ));
  // A completed game-log appearance plus an authoritative team schedule can
  // identify the correct box-score team even if the athlete did not take a snap.
  // Without either unique evidence, do not borrow opponent-category zeroes.
  const scheduledTeams = matchingTeams.length === 0 && verifiedCompletedParticipant && verifiedTeam
    ? teams.filter((candidate) => string(record(candidate?.team)?.abbreviation)?.toUpperCase() === verifiedTeam.toUpperCase())
    : [];
  const selectedTeams = matchingTeams.length ? matchingTeams : scheduledTeams;
  if (selectedTeams.length !== 1) return result;
  const team = selectedTeams[0];
  const verifiedParticipant = array(team?.statistics).map(record).some((category) => (
    ["passing", "rushing", "receiving"].includes(string(category?.name) ?? "")
    && array(category?.athletes).map(record).some(
      (item) => string(record(item?.athlete)?.id) === espnPlayerId,
    )
  ));
  const verifiedZero = isFinal && (verifiedParticipant || verifiedCompletedParticipant);
  for (const category of array(team?.statistics).map(record)) {
      const categoryName = string(category?.name);
      if (!categoryName || !["passing", "rushing", "receiving", "fumbles"].includes(categoryName)) continue;
      const labels = array(category?.labels).map(string);
      const athlete = array(category?.athletes).map(record).find(
        (item) => string(record(item?.athlete)?.id) === espnPlayerId,
      );
      const values = athlete ? array(athlete.stats) : [];
      const at = (label: string) => {
        const index = labels.indexOf(label);
        return index >= 0 ? number(values[index]) : null;
      };
      const value = (label: string) => (
        at(label) ?? (!athlete && verifiedZero
          && Array.isArray(category?.athletes) && labels.includes(label) ? 0 : null)
      );
      const assign = (key: keyof RawFantasyStats, candidate: number | null) => {
        if (result[key] === null) result[key] = candidate;
      };
      if (categoryName === "passing") {
        const completionAttempt = string(values[labels.indexOf("C/ATT")])?.split("/");
        assign("completions", completionAttempt?.length === 2 ? number(completionAttempt[0]) : null);
        assign("passingAttempts", completionAttempt?.length === 2 ? number(completionAttempt[1]) : null);
        assign("passingYards", at("YDS"));
        assign("passingTouchdowns", at("TD"));
        assign("interceptions", at("INT"));
      } else if (categoryName === "rushing") {
        assign("rushingAttempts", value("CAR"));
        assign("rushingYards", value("YDS"));
        assign("rushingTouchdowns", value("TD"));
      } else if (categoryName === "receiving") {
        assign("receptions", value("REC"));
        assign("receivingTargets", value("TGTS"));
        assign("receivingYards", value("YDS"));
        assign("receivingTouchdowns", value("TD"));
      } else if (categoryName === "fumbles") {
        assign("fumbles", value("FUM"));
        assign("fumblesLost", value("LOST"));
      }
  }
  return result;
}

export function normalizeEspnCoreSeasonStats(payload: unknown): Partial<RawFantasyStats> {
  if (!Array.isArray(record(record(payload)?.splits)?.categories)) {
    throw new HistoricalStatsError(502, "ESPN returned season totals in an unexpected format.");
  }
  const categories = array(record(record(payload)?.splits)?.categories).map(record);
  const byName = new Map<string, number | null>();
  for (const category of categories) {
    for (const stat of array(category?.stats).map(record)) {
      const name = string(stat?.name);
      if (name) byName.set(name, number(stat?.value));
    }
  }
  const result: Partial<RawFantasyStats> = {};
  for (const key of Object.keys(EMPTY_STATS) as Array<keyof RawFantasyStats>) {
    if (byName.has(key)) result[key] = byName.get(key) ?? null;
  }
  return result;
}

function normalizeEspnCoreGamesPlayed(payload: unknown): number | null {
  const categories = array(record(record(payload)?.splits)?.categories).map(record);
  for (const category of categories) {
    for (const stat of array(category?.stats).map(record)) {
      if (string(stat?.name) === "gamesPlayed") return number(stat?.value);
    }
  }
  return null;
}

function mergeMissingStats(base: RawFantasyStats, supplement: Partial<RawFantasyStats>): RawFantasyStats {
  const merged = { ...base };
  for (const key of Object.keys(merged) as Array<keyof RawFantasyStats>) {
    if (merged[key] === null && supplement[key] !== undefined) {
      merged[key] = supplement[key] ?? null;
    }
  }
  return merged;
}

type FetchJson = (url: string) => Promise<unknown>;
const ESPN_GAMELOG = "https://site.api.espn.com/apis/common/v3/sports/football/nfl/athletes";
const ESPN_SCHEDULE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams";
const ESPN_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary";
const ESPN_CORE = "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl";

const boxscoreCache = new Map<string, { payload: unknown; freshUntil: number }>();
const boxscoreInFlight = new Map<string, Promise<unknown>>();

async function mapConcurrent<T, R>(
  values: readonly T[],
  concurrency: number,
  map: (value: T) => Promise<R>,
): Promise<R[]> {
  const output = new Array<R>(values.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor++;
      output[index] = await map(values[index]);
    }
  }));
  return output;
}

export class ESPNHistoricalStatsProvider implements HistoricalStatsProvider {
  constructor(private readonly fetchJson: FetchJson = async (url) => {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "DraftIQu historical statistics" },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new HistoricalStatsError(503, "Unable to reach ESPN right now.", { cause: error });
    }
    if (!response.ok) {
      const temporary = response.status === 429 || response.status >= 500;
      throw new HistoricalStatsError(temporary ? 503 : 502,
        temporary ? "ESPN is temporarily unavailable. Please retry." : "ESPN statistics request failed.",
        { cause: new Error(`ESPN HTTP ${response.status}`) });
    }
    try {
      return await response.json();
    } catch (error) {
      throw new HistoricalStatsError(502, "ESPN returned statistics in an unexpected format.", { cause: error });
    }
  }) {}

  private async getBoxscore(eventId: string): Promise<unknown> {
    const cached = boxscoreCache.get(eventId);
    if (cached && cached.freshUntil > Date.now()) return cached.payload;
    let request = boxscoreInFlight.get(eventId);
    if (!request) {
      request = this.fetchJson(`${ESPN_SUMMARY}?event=${encodeURIComponent(eventId)}`)
        .then((payload) => {
          boxscoreCache.set(eventId, { payload, freshUntil: Date.now() + 4 * 60_000 });
          if (boxscoreCache.size > 1_000) boxscoreCache.delete(boxscoreCache.keys().next().value!);
          return payload;
        })
        .finally(() => boxscoreInFlight.delete(eventId));
      boxscoreInFlight.set(eventId, request);
    }
    return request;
  }

  async getPlayerHistory(input: Parameters<HistoricalStatsProvider["getPlayerHistory"]>[0]) {
    const warnings = new Set<string>();
    const gamelogUrl = (season: number) =>
      `${ESPN_GAMELOG}/${encodeURIComponent(input.espnPlayerId)}/gamelog?season=${season}`;
    const currentPayload = await this.fetchJson(gamelogUrl(input.season));
    const current = normalizeEspnGameLog(currentPayload, input.season, input.scoringFormat, input.position);
    let schedule: HistoricalGame[] = [];
    try {
      const schedulePayload = await this.fetchJson(
        `${ESPN_SCHEDULE}/${encodeURIComponent(input.team.toLowerCase())}/schedule?season=${input.season}`,
      );
      schedule = normalizeEspnSchedule(schedulePayload, input.team, input.season);
    } catch (error) {
      logger.warn({ err: error, season: input.season, espnPlayerId: input.espnPlayerId }, "ESPN schedule unavailable");
      warnings.add(error instanceof HistoricalStatsError && error.status === 502
        ? "The ESPN schedule could not be parsed; showing available game-log data."
        : "The ESPN schedule is temporarily unavailable; showing available game-log data.");
    }
    const scheduleByEvent = new Map(schedule.map((game) => [game.eventId, game]));
    const finalizedCurrentGames = await mapConcurrent(current.games, 4, async (game) => {
      const scheduled = scheduleByEvent.get(game.eventId);
      if (scheduled && scheduled.status !== "COMPLETED") return game;
      if (game.fantasyPoints !== null || !game.stats) return game;
      try {
         const boxscorePayload = await this.getBoxscore(game.eventId);
         if (!Array.isArray(record(record(boxscorePayload)?.boxscore)?.players)) {
           throw new HistoricalStatsError(502, "ESPN returned a box score in an unexpected format.");
         }
        const supplement = normalizeEspnBoxscoreAthleteStats(
           boxscorePayload,
          input.espnPlayerId,
          scheduled?.status === "COMPLETED" && game.status === "COMPLETED",
          scheduled?.status === "COMPLETED" ? input.team : null,
        );
        const stats = mergeMissingStats(game.stats, supplement);
        const fantasyPoints = calculateFantasyPoints(stats, input.scoringFormat, input.position);
        if (fantasyPoints === null) {
          boxscoreCache.delete(game.eventId);
          warnings.add("Some ESPN box scores are not yet complete; affected fantasy points remain blank.");
        }
        return { ...game, stats, fantasyPoints };
      } catch (error) {
        logger.warn({ err: error, eventId: game.eventId, espnPlayerId: input.espnPlayerId }, "ESPN box score unavailable");
         warnings.add(error instanceof HistoricalStatsError && error.status === 502
           ? "Some ESPN box scores could not be parsed; affected fantasy points remain blank."
           : "Some ESPN box scores are temporarily unavailable; affected fantasy points remain blank.");
        return game;
      }
    });
    const completed = new Map(
      finalizedCurrentGames
        .filter((game) => game.status === "COMPLETED")
        .map((game) => [game.eventId, game]),
    );
    const games = schedule.map((game) => (
      game.status === "COMPLETED" ? completed.get(game.eventId) ?? game : game
    ));
    for (const game of finalizedCurrentGames) {
      if (!games.some((item) => item.eventId === game.eventId)) games.push(game);
    }
    games.sort((a, b) => a.week - b.week || a.date.localeCompare(b.date));

    const now = new Date();
    const afterTypicalSeasonCompletion = now.getUTCMonth() > 1
      || (now.getUTCMonth() === 1 && now.getUTCDate() >= 15);
    const currentNflSeason = afterTypicalSeasonCompletion
      ? now.getUTCFullYear()
      : now.getUTCFullYear() - 1;
    const completedBefore = Math.min(input.season, currentNflSeason);
    const careerSeasons = current.availableSeasons
      .filter((year) => year < completedBefore)
      .sort((a, b) => b - a)
      .slice(0, 15);
    const career = (await mapConcurrent(careerSeasons, 4, async (season) => {
      try {
        const parsed = normalizeEspnGameLog(
          await this.fetchJson(gamelogUrl(season)), season, input.scoringFormat, input.position,
        );
        if (!parsed.totals) return null;
        let stats = parsed.totals;
        let gamesPlayed: number | null = null;
        try {
          const core = await this.fetchJson(
            `${ESPN_CORE}/seasons/${season}/types/2/athletes/${encodeURIComponent(input.espnPlayerId)}/statistics?lang=en&region=us`,
          );
          stats = mergeMissingStats(stats, normalizeEspnCoreSeasonStats(core));
          gamesPlayed = normalizeEspnCoreGamesPlayed(core);
        } catch (error) {
          logger.warn({ err: error, season, espnPlayerId: input.espnPlayerId }, "ESPN Core season statistics unavailable");
          warnings.add(error instanceof HistoricalStatsError && error.status === 502
            ? `Some ESPN ${season} season totals could not be parsed.`
            : `Some ESPN ${season} season totals are temporarily unavailable.`);
        }
        return {
          season,
          team: parsed.team,
          gamesPlayed: gamesPlayed
            ?? (parsed.games.filter((game) => game.status === "COMPLETED").length || null),
          stats,
          fantasyPoints: calculateFantasyPoints(stats, input.scoringFormat, input.position),
        };
      } catch (error) {
        logger.warn({ err: error, season, espnPlayerId: input.espnPlayerId }, "ESPN career game log unavailable");
        warnings.add(error instanceof HistoricalStatsError && error.status === 502
          ? `ESPN ${season} career statistics could not be parsed.`
          : `ESPN ${season} career statistics are temporarily unavailable.`);
        return null;
      }
    })).filter((value): value is HistoricalSeason => value !== null);
    // A rookie's upcoming schedule is useful even without past logs or career
    // seasons. A valid empty response is also a no-data state, not an outage.
    return {
      canonicalPlayerId: input.canonicalPlayerId,
      season: input.season,
      scoringFormat: input.scoringFormat,
      source: "ESPN" as const,
      fetchedAt: new Date().toISOString(),
      warning: warnings.size ? [...warnings].join(" ") : null,
      games,
      career,
    };
  }
}

interface CacheValue {
  result: Omit<HistoricalStatsResult, "sourceStatus">;
  freshUntil: number;
  staleUntil: number;
  accessedAt: number;
}
const cache = new Map<string, CacheValue>();
const inFlight = new Map<string, Promise<Omit<HistoricalStatsResult, "sourceStatus">>>();
const MAX_CACHE_ENTRIES = 500;

function trimCache() {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  const oldest = [...cache.entries()].sort((a, b) => a[1].accessedAt - b[1].accessedAt);
  for (const [key] of oldest.slice(0, cache.size - MAX_CACHE_ENTRIES)) cache.delete(key);
}

export async function loadHistoricalStatsCached(
  key: string,
  loader: () => Promise<Omit<HistoricalStatsResult, "sourceStatus">>,
  options: {
    freshTtlMs: number;
    staleTtlMs: number;
    now?: number;
  },
): Promise<HistoricalStatsResult> {
  const now = options.now ?? Date.now();
  const cached = cache.get(key);
  if (cached && cached.freshUntil > now) {
    cached.accessedAt = now;
    return { ...cached.result, sourceStatus: "FRESH" };
  }
  try {
    let request = inFlight.get(key);
    if (!request) {
      request = loader().finally(() => inFlight.delete(key));
      inFlight.set(key, request);
    }
    const fresh = await request;
    const freshTtlMs = fresh.warning
      ? Math.min(options.freshTtlMs, 60_000)
      : options.freshTtlMs;
    cache.set(key, {
      result: fresh,
      freshUntil: now + freshTtlMs,
      staleUntil: now + options.staleTtlMs,
      accessedAt: now,
    });
    trimCache();
    return { ...fresh, sourceStatus: "FRESH" };
  } catch (error) {
    if (cached && cached.staleUntil > now) {
      cached.accessedAt = now;
      return {
        ...cached.result,
        sourceStatus: "STALE",
        warning: [
          cached.result.warning,
          "ESPN is temporarily unavailable. Showing recently cached statistics.",
        ].filter(Boolean).join(" "),
      };
    }
    throw error;
  }
}

export async function getPlayerHistoricalStats(
  owner: string,
  rankingSetId: string,
  canonicalPlayerId: string,
  provider: HistoricalStatsProvider = new ESPNHistoricalStatsProvider(),
): Promise<HistoricalStatsResult> {
  const result = await pool.query<{
    season: number; scoring_format: ScoringFormat; position: string; nfl_team: string;
    espn_player_id: string | null;
  }>(
    `SELECT r.season, r.scoring_format, p.position, p.nfl_team,
            provider.provider_player_id AS espn_player_id
       FROM ranking_sets r
       JOIN ranking_set_entries e ON e.ranking_set_id = r.id
       JOIN canonical_players p ON p.id = e.canonical_player_id
        LEFT JOIN player_provider_ids provider
         ON provider.canonical_player_id = p.id
         AND provider.provider = 'espn'
      WHERE r.id = $1 AND r.owner_user_id = $2 AND p.id = $3`,
    [rankingSetId, owner, canonicalPlayerId],
  );
  if (!result.rowCount) throw new HistoricalStatsError(404, "Player is not in this ranking set.");
  if (result.rowCount !== 1) {
    throw new HistoricalStatsError(409, "Player statistics identity is ambiguous.");
  }
  return historicalStatsForPlayer(result.rows[0], canonicalPlayerId, provider);
}

type StatsIdentityRow = { season: number; scoring_format: ScoringFormat; position: string; nfl_team: string; espn_player_id: string | null };

/** The same ESPN game log, for a player looked up outside a ranking set (the league pages). */
export async function getPlayerHistoricalStatsById(
  canonicalPlayerId: string, season: number, scoringFormat: ScoringFormat,
  provider: HistoricalStatsProvider = new ESPNHistoricalStatsProvider(),
): Promise<HistoricalStatsResult> {
  const result = await pool.query<StatsIdentityRow>(
    `SELECT $2::integer AS season, $3::text AS scoring_format, p.position, p.nfl_team,
            (SELECT provider.provider_player_id FROM player_provider_ids provider
              WHERE provider.canonical_player_id = p.id AND provider.provider = 'espn' LIMIT 1) AS espn_player_id
       FROM canonical_players p WHERE p.id = $1`,
    [canonicalPlayerId, season, scoringFormat],
  );
  if (!result.rowCount) throw new HistoricalStatsError(404, "Player not found.");
  return historicalStatsForPlayer(result.rows[0], canonicalPlayerId, provider);
}

async function historicalStatsForPlayer(row: StatsIdentityRow, canonicalPlayerId: string, provider: HistoricalStatsProvider): Promise<HistoricalStatsResult> {
  if (!row.nfl_team || !row.position) {
    throw new HistoricalStatsError(404, "No ESPN player ID is available for this player.");
  }
  // The shared photo identity catalog is safe for statistics only through the
  // same global ambiguity/tombstone checks. Never infer an ESPN ID from a
  // canonical ID, a name alone, or a fuzzy match.
  const identities = await getPlayerHeadshotIdentityRows();
  const matches = resolveEspnIdentitiesWithCatalog(identities)
    .filter((identity) => identity.canonicalPlayerId === canonicalPlayerId);
  if (matches.length !== 1 || (row.espn_player_id && row.espn_player_id !== matches[0].providerPlayerId)) {
    throw new HistoricalStatsError(404, "No trusted ESPN player ID is available for this player.");
  }
  const espnPlayerId = matches[0].providerPlayerId;
  const key = [
    canonicalPlayerId,
    espnPlayerId,
    row.position,
    row.season,
    row.scoring_format,
    row.nfl_team,
  ].join(":");
  const currentSeason = row.season >= new Date().getUTCFullYear() - 1;
  return loadHistoricalStatsCached(
    key,
    () => provider.getPlayerHistory({
         espnPlayerId,
        canonicalPlayerId,
        position: row.position,
        team: row.nfl_team,
        season: row.season,
        scoringFormat: row.scoring_format,
      }),
    {
      freshTtlMs: currentSeason ? 5 * 60_000 : 24 * 60 * 60_000,
      staleTtlMs: currentSeason ? 6 * 60 * 60_000 : 7 * 24 * 60 * 60_000,
    },
  );
}

export class HistoricalStatsError extends Error {
  constructor(readonly status: number, message: string, options?: ErrorOptions) { super(message, options); }
}

export function clearHistoricalStatsCacheForTests(): void {
  cache.clear();
  inFlight.clear();
  boxscoreCache.clear();
  boxscoreInFlight.clear();
}