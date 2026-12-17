/**
 * "Who won that trade?" for completed trades in a synced league.
 *
 * Uses only what the league sync already stores: each week's lineups, who
 * started, and what each player scored at the league's own scoring. No
 * provider is called. The grading rule lives in engine.ts.
 */
import { pool } from "@workspace/db";
import { getLeagueOverview } from "../leagueOverview";
import { logger } from "../logger";
import { gradeCompletedTrade, isPosition, type CompletedTradeGrade, type LeagueShape, type Position, type WeekLineup } from "./engine";

type Overview = Awaited<ReturnType<typeof getLeagueOverview>>;

export interface TradeReviewPlayer {
  providerPlayerId: string; displayName: string | null; position: string | null;
  weeksRostered: number; weeksStarted: number; startedPoints: number; overReplacement: number;
}
export interface TradeReviewTeam {
  teamId: string; teamName: string | null;
  startedPoints: number; overReplacement: number; players: TradeReviewPlayer[];
  /** Draft picks in the deal. They are listed, not graded. */
  picksReceived: number;
}
export interface TradeReview {
  tradeId: string; occurredAt: string | null; week: number | null;
  /** First week counted, or null when the trade could not be placed on the calendar. */
  fromWeek: number | null;
  weeksCounted: number;
  status: "GRADED" | "TOO_EARLY" | "NOT_GRADED";
  /** teamId of the side ahead, or null when even, too early or not graded. */
  winnerTeamId: string | null;
  /** Points over replacement separating the two sides. */
  margin: number;
  teams: TradeReviewTeam[];
  replacementPpg: Record<Position, number> | null;
  note: string | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function shapeFromSettings(settings: Overview["league"]["settings"]): LeagueShape {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    teams: Math.max(2, n(settings.teamCount)), qb: n(settings.qbSlots), rb: n(settings.rbSlots), wr: n(settings.wrSlots), te: n(settings.teSlots),
    // The settings record stores superflex as a yes/no alongside the flex count.
    flex: n(settings.flexSlots), superflex: settings.superflex ? 1 : 0, bench: n(settings.benchSpots),
  };
}

/** Completed weeks as lineups, plus each player's position and name as the league saw them. */
export function weeklyLineups(matchups: Overview["matchups"]): { weeks: WeekLineup[]; positions: Map<string, Position>; names: Map<string, string> } {
  const byWeek = new Map<number, WeekLineup["teams"][number][]>();
  const positions = new Map<string, Position>();
  const names = new Map<string, string>();
  for (const matchup of matchups) {
    // The sync's judgement of the week, not the raw provider state, decides whether a week counts.
    const effective = (matchup as { effectiveFinalization?: { completionState?: string; structurallyValid?: boolean; sameSeason?: boolean } }).effectiveFinalization;
    const final = effective ? effective.completionState === "COMPLETE" && effective.structurallyValid !== false && effective.sameSeason !== false : matchup.completionState === "COMPLETE";
    if (!final) continue;
    for (const participant of matchup.participants) {
      if (!participant.teamId || !participant.lineup?.length) continue;
      const points: Record<string, number> = {};
      const starters: string[] = [];
      for (const player of participant.lineup) {
        points[player.providerPlayerId] = typeof player.points === "number" && Number.isFinite(player.points) ? player.points : 0;
        if (player.lineupStatus === "STARTER") starters.push(player.providerPlayerId);
        if (isPosition(player.position)) positions.set(player.providerPlayerId, player.position);
        if (player.displayName) names.set(player.providerPlayerId, player.displayName);
      }
      byWeek.set(matchup.week, [...(byWeek.get(matchup.week) ?? []), { teamId: participant.teamId, points, starters }]);
    }
  }
  return { weeks: [...byWeek.entries()].sort((a, b) => a[0] - b[0]).map(([week, teams]) => ({ week, teams })), positions, names };
}

/**
 * The first week whose games came after the trade. A trade made before that
 * week's first kickoff counts that week; one made after it starts the next.
 * Without a kickoff time on file, the trade's own week is used.
 */
export function firstWeekAfter(trade: { week: number | null; occurredAt: string | null }, firstKickoff: ReadonlyMap<number, Date>): number | null {
  if (trade.week === null) return null;
  const kickoff = firstKickoff.get(trade.week);
  const at = trade.occurredAt ? Date.parse(trade.occurredAt) : NaN;
  if (!kickoff || Number.isNaN(at)) return trade.week;
  return at < kickoff.getTime() ? trade.week : trade.week + 1;
}

export function reviewTrades(overview: Pick<Overview, "league" | "matchups" | "tradeHistory">, firstKickoff: ReadonlyMap<number, Date> = new Map()): TradeReview[] {
  const { weeks, positions, names } = weeklyLineups(overview.matchups);
  const shape = shapeFromSettings(overview.league.settings);
  return overview.tradeHistory.trades.map((trade): TradeReview => {
    const teams = trade.teams.filter((t): t is typeof t & { teamId: string } => Boolean(t.teamId));
    const playersOf = (team: (typeof teams)[number]) => team.received.filter((a) => a.kind === "PLAYER" && a.providerPlayerId).map((a) => a.providerPlayerId as string);
    const fromWeek = firstWeekAfter(trade, firstKickoff);
    const base = { tradeId: trade.id, occurredAt: trade.occurredAt, week: trade.week, fromWeek };
    const blank = (note: string, status: TradeReview["status"] = "NOT_GRADED"): TradeReview => ({
      ...base, weeksCounted: 0, status, winnerTeamId: null, margin: 0, replacementPpg: null, note,
      teams: teams.map((t) => ({ teamId: t.teamId, teamName: t.teamName, startedPoints: 0, overReplacement: 0, picksReceived: t.received.filter((a) => a.kind === "DRAFT_PICK").length,
        players: playersOf(t).map((id) => ({ providerPlayerId: id, displayName: names.get(id) ?? t.received.find((a) => a.providerPlayerId === id)?.displayName ?? null, position: positions.get(id) ?? null, weeksRostered: 0, weeksStarted: 0, startedPoints: 0, overReplacement: 0 })) })),
    });
    if (teams.length !== 2 || trade.teams.length !== 2) return blank("Only two-team trades are graded.");
    if (fromWeek === null) return blank("This trade has no week on record.");
    if (!weeks.length) return blank("No completed weeks with lineups are on record for this league yet.", "TOO_EARLY");
    const [a, b] = teams;
    const assetPosition = new Map<string, Position>();
    for (const t of teams) for (const asset of t.received) if (asset.providerPlayerId && isPosition(asset.position)) assetPosition.set(asset.providerPlayerId, asset.position);
    const grade: CompletedTradeGrade = gradeCompletedTrade({
      fromWeek, weeks, shape,
      a: { teamId: a.teamId, received: playersOf(a) }, b: { teamId: b.teamId, received: playersOf(b) },
      positionOf: (id) => positions.get(id) ?? assetPosition.get(id) ?? null,
    });
    const side = (team: (typeof teams)[number], result: CompletedTradeGrade["a"]): TradeReviewTeam => ({
      teamId: team.teamId, teamName: team.teamName, startedPoints: round1(result.startedPoints), overReplacement: round1(result.overReplacement),
      picksReceived: team.received.filter((x) => x.kind === "DRAFT_PICK").length,
      players: result.players.map((p) => ({
        providerPlayerId: p.playerId, displayName: names.get(p.playerId) ?? team.received.find((x) => x.providerPlayerId === p.playerId)?.displayName ?? null,
        position: p.position, weeksRostered: p.weeksRostered, weeksStarted: p.weeksStarted, startedPoints: round1(p.startedPoints), overReplacement: round1(p.overReplacement),
      })),
    });
    const picks = teams.some((t) => t.received.some((x) => x.kind === "DRAFT_PICK"));
    return {
      ...base, weeksCounted: grade.weeksCounted,
      status: grade.verdict === "TOO_EARLY" ? "TOO_EARLY" : "GRADED",
      winnerTeamId: grade.verdict === "FAVORS_A" ? a.teamId : grade.verdict === "FAVORS_B" ? b.teamId : null,
      margin: round1(Math.abs(grade.margin)),
      teams: [side(a, grade.a), side(b, grade.b)],
      replacementPpg: Object.fromEntries(Object.entries(grade.replacementPpg).map(([k, v]) => [k, round1(v)])) as Record<Position, number>,
      note: picks ? "Draft picks in this trade are not graded." : null,
    };
  });
}

/** First kickoff of each regular-season week, from the shared schedule. Empty when it is not available. */
async function firstKickoffs(season: number): Promise<Map<number, Date>> {
  try {
    const result = await pool.query<{ week: number; kickoff: Date }>(
      "SELECT week, min(kickoff) AS kickoff FROM nfl_games WHERE season = $1 AND season_type = 'regular' AND kickoff IS NOT NULL GROUP BY week", [season]);
    return new Map(result.rows.map((r) => [Number(r.week), new Date(r.kickoff)]));
  } catch (err) {
    logger.warn({ err }, "[trade-review] shared schedule unavailable; using each trade's own week");
    return new Map();
  }
}

export async function getLeagueTradeReviews(userId: string, leagueId: string): Promise<{ leagueId: string; reviews: TradeReview[] }> {
  // getLeagueOverview authorizes the user for this league before anything is read.
  const overview = await getLeagueOverview(userId, leagueId);
  const season = Number(overview.league.season);
  const kickoffs = Number.isInteger(season) ? await firstKickoffs(season) : new Map<number, Date>();
  return { leagueId, reviews: reviewTrades(overview, kickoffs) };
}
