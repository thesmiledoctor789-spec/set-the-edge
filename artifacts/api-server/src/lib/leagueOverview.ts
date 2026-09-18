import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@workspace/db";
import {
  loadLeagueDetail,
  teamResponse,
  authorizeLeague,
  leagueTeamDisplayName,
} from "./leagueFoundation";
import { projectSleeperStandingPoints } from "./sleeperStandingPoints";
import {
  evaluateMatchupFinalization,
  type MatchupFinalizationEvaluation,
} from "./powerRankingsFinalization";
import { addLeagueRosterMarketValues } from "./leagueRosterDetails";
import {
  projectLeagueTrades,
  type LeagueTradeHistory,
} from "./leagueTrades";
import {
  projectLeagueWaiverTransactions,
  type LeagueWaiverHistory,
  type TransactionSnapshotEntry,
} from "./leagueTransactions";

type OverviewRow = QueryResultRow & Record<string, unknown>;

type MatchupRow = OverviewRow & {
  id: string;
  season: string;
  week: number;
  matchup_id: string | null;
  team_id: string | null;
  persisted_team_id: string | null;
  provider_team_id: string | null;
  points: string | number | null;
  custom_points: string | number | null;
  completion_state: string;
  team_name: string | null;
  raw_metadata: unknown;
};

type MatchupParticipant = {
  teamId: string | null;
  providerTeamId: string | null;
  teamName: string;
  points: number | null;
  customPoints: number | null;
  score: number | null;
  result?: "WIN" | "LOSS" | "TIE" | "UNDECIDED";
  lineup?: MatchupLineupPlayer[];
  lineupSource?: "PERSISTED_MATCHUP";
};

type MatchupLineupPlayer = {
  providerPlayerId: string;
  canonicalPlayerId: string | null;
  displayName: string | null;
  position: string | null;
  lineupStatus: "STARTER" | "BENCH" | "UNKNOWN";
  points: number | null;
};

type PlayerIdentity = Omit<MatchupLineupPlayer, "providerPlayerId" | "lineupStatus" | "points">;

type HistoricalLineupPlayer = {
  providerPlayerId: string;
  points: number | null;
  lineupStatus: "STARTER" | "BENCH" | "UNKNOWN";
};

type HistoricalLineup = {
  week: number;
  players: HistoricalLineupPlayer[];
};

export function persistedLineupPlayers(
  source: Record<string, unknown> | null,
  identities: ReadonlyMap<string, PlayerIdentity>,
): MatchupLineupPlayer[] {
  const playerPoints = record(source?.players_points);
  const playerIds = Array.isArray(source?.players)
    ? source.players.map((playerId) => text(playerId))
        .filter((playerId): playerId is string => playerId !== null)
    : Object.keys(playerPoints ?? {});
  if (playerIds.length === 0) return [];
  const hasStarterSignal = Array.isArray(source?.starters);
  const starters = new Set(
    (hasStarterSignal ? source.starters as unknown[] : [])
      .map((playerId) => text(playerId))
      .filter((playerId): playerId is string => playerId !== null),
  );
  return playerIds.map((providerPlayerId) => ({
    providerPlayerId,
    ...(identities.get(providerPlayerId) ?? {
      canonicalPlayerId: null,
      displayName: null,
      position: null,
    }),
    lineupStatus: !hasStarterSignal
      ? "UNKNOWN"
      : starters.has(providerPlayerId)
        ? "STARTER"
        : "BENCH",
    points: numberValue(playerPoints?.[providerPlayerId]),
  }));
}

export function matchupHistoryByTeam(rows: MatchupRow[]): Map<string, HistoricalLineup[]> {
  const byTeam = new Map<string, Map<number, HistoricalLineupPlayer[]>>();
  for (const row of rows) {
    const metadata = record(row.raw_metadata);
    const source = record(metadata?.source);
    const teamId = text(row.persisted_team_id) ?? text(row.team_id);
    const points = record(source?.players_points);
    const playerIds = Array.isArray(source?.players)
      ? source.players.map((playerId) => text(playerId))
          .filter((playerId): playerId is string => playerId !== null)
      : Object.keys(points ?? {});
    if (!teamId || playerIds.length === 0) continue;
    const hasStarterSignal = Array.isArray(source?.starters);
    const starters = new Set(
      (hasStarterSignal ? source.starters as unknown[] : [])
        .map((playerId) => text(playerId))
        .filter((playerId): playerId is string => playerId !== null),
    );
    const byWeek = byTeam.get(teamId) ?? new Map();
    byWeek.set(row.week, playerIds.map((providerPlayerId) => ({
      providerPlayerId,
      points: numberValue(points?.[providerPlayerId]),
      lineupStatus: !hasStarterSignal
        ? "UNKNOWN"
        : starters.has(providerPlayerId) ? "STARTER" : "BENCH",
    })));
    byTeam.set(teamId, byWeek);
  }
  return new Map(
    [...byTeam.entries()].map(([teamId, weeks]) => [
      teamId,
      [...weeks.entries()]
        .sort(([left], [right]) => left - right)
        .map(([week, players]) => ({ week, players })),
    ]),
  );
}

async function loadPlayerIdentities(
  client: PoolClient,
  leagueId: string,
): Promise<ReadonlyMap<string, PlayerIdentity>> {
  const result = await client.query(
    `SELECT rsp.provider_player_id,
            rsp.canonical_player_id,
            COALESCE(p.display_name, NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'full_name', '')) AS display_name,
            COALESCE(p.position, NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'position', '')) AS position
       FROM roster_snapshot_players rsp
       LEFT JOIN canonical_players p ON p.id = rsp.canonical_player_id
      WHERE rsp.league_id = $1
        AND rsp.provider_player_id IS NOT NULL
      ORDER BY rsp.provider_player_id, rsp.id`,
    [leagueId],
  );
  const identities = new Map<string, PlayerIdentity>();
  const ambiguous = new Set<string>();
  for (const row of result.rows) {
    const providerId = text(row.provider_player_id);
    if (!providerId) continue;
    const identity: PlayerIdentity = {
      canonicalPlayerId: text(row.canonical_player_id),
      displayName: text(row.display_name),
      position: text(row.position),
    };
    const previous = identities.get(providerId);
    if (
      previous &&
      previous.canonicalPlayerId !== identity.canonicalPlayerId
    ) {
      ambiguous.add(providerId);
    } else if (!previous) {
      identities.set(providerId, identity);
    }
  }
  for (const providerId of ambiguous) identities.delete(providerId);
  return identities;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function integerValue(value: unknown): number | null {
  const parsed = numberValue(value);
  return parsed !== null && Number.isInteger(parsed) ? parsed : null;
}

function isoDate(value: unknown): string {
  return new Date(value as string | number | Date).toISOString();
}

function teamName(
  providerTeamId: string | null,
  persistedName: string | null,
  managerName: string | null = null,
): string {
  // A provider roster can be retained before its team identity is known. Keep
  // that provider identity visible instead of inventing a team name.
  return leagueTeamDisplayName(persistedName, managerName, providerTeamId);
}

function matchupParticipant(
  row: MatchupRow,
  result: MatchupParticipant["result"],
  identities: ReadonlyMap<string, PlayerIdentity>,
): MatchupParticipant {
  const points = numberValue(row.points);
  const customPoints = numberValue(row.custom_points);
  const metadata = record(row.raw_metadata);
  const source = record(metadata?.source);
  const lineup = persistedLineupPlayers(source, identities);
  const lineupFields = lineup.length > 0
    ? { lineup, lineupSource: "PERSISTED_MATCHUP" as const }
    : {};
  return {
    teamId: text(row.persisted_team_id) ?? text(row.team_id),
    providerTeamId: text(row.provider_team_id),
    teamName: teamName(text(row.provider_team_id), text(row.team_name), text(row.manager_name)),
    points,
    customPoints,
    // Deliberately use nullish coalescing: a provider custom score of zero
    // is an authoritative score, not a missing value.
    score: customPoints ?? points,
    ...(result === undefined ? {} : { result }),
    ...lineupFields,
  };
}

export function deriveMatchupResults(
  evaluation: Pick<MatchupFinalizationEvaluation, "completionState" | "structurallyValid">,
  scores: readonly [number | null, number | null],
): ["WIN" | "LOSS" | "TIE" | "UNDECIDED", "WIN" | "LOSS" | "TIE" | "UNDECIDED"] {
  const [firstScore, secondScore] = scores;
  if (
    evaluation.completionState !== "COMPLETE" ||
    !evaluation.structurallyValid ||
    firstScore === null ||
    secondScore === null
  ) {
    return ["UNDECIDED", "UNDECIDED"];
  }
  if (firstScore === secondScore) return ["TIE", "TIE"];
  return firstScore > secondScore ? ["WIN", "LOSS"] : ["LOSS", "WIN"];
}

function projectMatchups(
  rows: MatchupRow[],
  teams: Array<{ teamId: string; providerTeamId: string | null }>,
  leagueSeason: string | number,
  now: Date,
  identities: ReadonlyMap<string, PlayerIdentity>,
) {
  const groups = new Map<
    string,
    {
      id: string;
      season: number;
      week: number;
      matchupId: string | null;
      completionState: string;
      participants: MatchupParticipant[];
    }
  >();

  for (const row of rows) {
    const matchupId = text(row.matchup_id);
    // A null matchup id is not a grouping key. Each such participant remains
    // an independent incomplete matchup rather than being paired arbitrarily.
    const key =
      matchupId === null
        ? `null:${row.id}`
        : `${row.season}\u0000${row.week}\u0000${matchupId}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        id: row.id,
        season: Number(row.season),
        week: Number(row.week),
        matchupId,
        completionState: row.completion_state,
        participants: [matchupParticipant(row, undefined, identities)],
      });
      continue;
    }
    if (existing.completionState !== row.completion_state) {
      // Conflicting participant lifecycle values do not justify deriving a
      // stronger group-level state.
      existing.completionState = "UNKNOWN";
    }
    existing.participants.push(matchupParticipant(row, undefined, identities));
  }

  return [...groups.values()].map((matchup) => {
    const effectiveFinalization: MatchupFinalizationEvaluation =
      evaluateMatchupFinalization(
        {
          season: matchup.season,
          week: matchup.week,
          matchupId: matchup.matchupId,
          completionState: matchup.completionState,
          participants: matchup.participants,
        },
        teams,
        leagueSeason,
        now,
      );
    const [first, second] = matchup.participants;
    const firstScore = first?.score ?? null;
    const secondScore = second?.score ?? null;
    const result = matchup.participants.length !== 2
      ? (["UNDECIDED", "UNDECIDED"] as const)
      : deriveMatchupResults(effectiveFinalization, [firstScore, secondScore]);
    return {
      ...matchup,
      rawCompletionState: matchup.completionState,
      effectiveFinalization,
      participants: matchup.participants.map((participant, index) => ({
        ...participant,
        result: result[index]!,
      })),
    };
  });
}

async function loadTeams(client: PoolClient, leagueId: string, selectedTeamId: string | null) {
  const result = await client.query(
    `SELECT id, provider_team_id, team_key, name, manager_name, source
       FROM league_teams
      WHERE league_id = $1
      ORDER BY team_key, id`,
    [leagueId],
  );
  return result.rows.map((row) => teamResponse(row, selectedTeamId));
}

async function loadTransactionHistories(
  client: PoolClient,
  leagueId: string,
  teams: Array<{ id: string; providerTeamId: string | null; name: string }>,
): Promise<{ tradeHistory: LeagueTradeHistory; waiverHistory: LeagueWaiverHistory }> {
  const teamMap = new Map(
    teams
      .filter((team): team is typeof team & { providerTeamId: string } => team.providerTeamId !== null)
      .map((team) => [
        team.providerTeamId,
        { teamId: team.id, teamName: team.name },
      ]),
  );
  const snapshot = await client.query(
    `SELECT trades, captured_at
       FROM league_trade_snapshots
      WHERE league_id = $1
      LIMIT 1`,
    [leagueId],
  );
  const row = snapshot.rows[0];
  if (!row) {
    return {
      tradeHistory: { availability: "UNAVAILABLE", capturedAt: null, trades: [] },
      waiverHistory: { availability: "UNAVAILABLE", capturedAt: null, transactions: [] },
    };
  }
  const legacyEntries = Array.isArray(row.trades) ? row.trades : null;
  const envelope = record(row.trades);
  const envelopeEntries =
    envelope?.version === 2 && Array.isArray(envelope.transactions)
      ? envelope.transactions
      : null;
  const entries = envelopeEntries ?? legacyEntries ?? [];
  const allEntries = entries as unknown as TransactionSnapshotEntry[];
  const playerIds = new Set<string>();
  for (const rawEntry of entries) {
    const entry = record(rawEntry);
    const transaction = record(entry?.transaction) ?? entry;
    for (const key of ["adds", "drops"]) {
      const source = record(transaction?.[key]);
      for (const providerPlayerId of Object.keys(source ?? {})) playerIds.add(providerPlayerId);
    }
  }
  const providerResolutions = new Map<
    string,
    { canonicalPlayerId: string | null; displayName: string | null; position: string | null }
  >();
  if (playerIds.size > 0) {
    const mappings = await client.query(
      `SELECT pp.provider_player_id,
              pp.canonical_player_id,
              p.display_name,
              p.position
         FROM (
           SELECT provider_player_id,
                  canonical_player_id,
                  COUNT(*) OVER (PARTITION BY canonical_player_id) AS provider_mapping_count
             FROM player_provider_ids
            WHERE provider = 'sleeper'
              AND is_active = TRUE
         ) pp
         JOIN canonical_players p ON p.id = pp.canonical_player_id
        WHERE pp.provider_mapping_count = 1
          AND pp.provider_player_id = ANY($1::text[])`,
      [[...playerIds]],
    );
    for (const mapping of mappings.rows) {
      providerResolutions.set(String(mapping.provider_player_id), {
        canonicalPlayerId: text(mapping.canonical_player_id),
        displayName: text(mapping.display_name),
        position: text(mapping.position),
      });
    }
  }
  const capturedAt = new Date(row.captured_at).toISOString();
  return {
    tradeHistory: {
      availability: "AVAILABLE",
      capturedAt,
      trades: projectLeagueTrades(entries, teamMap, providerResolutions),
    },
    waiverHistory: {
      availability: envelopeEntries ? "AVAILABLE" : "UNAVAILABLE",
      capturedAt: envelopeEntries ? capturedAt : null,
      transactions: envelopeEntries
        ? projectLeagueWaiverTransactions(allEntries, teamMap, providerResolutions)
        : [],
    },
  };
}

async function loadObservedWeek(client: PoolClient, leagueId: string): Promise<number | null> {
  const result = await client.query<{ observed_week: number | string | null }>(
    `SELECT MAX(week) AS observed_week
       FROM league_sync_runs
      WHERE league_id = $1
        AND status IN ('SUCCESS', 'PARTIAL')
        AND week IS NOT NULL`,
    [leagueId],
  );
  return integerValue(result.rows[0]?.observed_week);
}

async function loadStandings(client: PoolClient, leagueId: string) {
  const result = await client.query(
    `WITH latest AS (
       SELECT s.*,
              ROW_NUMBER() OVER (
                PARTITION BY s.provider_team_id
                ORDER BY s.week DESC NULLS LAST, s.created_at DESC, s.id DESC
              ) AS row_number
         FROM league_standings s
        WHERE s.league_id = $1
     )
     SELECT latest.id,
            latest.team_id,
            latest.provider_team_id,
            latest.wins,
            latest.losses,
            latest.ties,
            latest.points_for,
            latest.points_against,
            COALESCE(
              latest.raw_metadata ->> 'rank',
              latest.raw_metadata ->> 'providerRank',
              latest.raw_metadata -> 'settings' ->> 'rank'
            ) AS provider_rank,
             l.provider AS league_provider,
             latest.raw_metadata,
            t.id AS persisted_team_id,
            t.name AS team_name,
            t.manager_name
       FROM latest
        JOIN leagues l
          ON l.id = latest.league_id
       LEFT JOIN league_teams t
         ON t.league_id = latest.league_id
        AND (
          t.id = latest.team_id
          OR (
            latest.team_id IS NULL
            AND t.provider_team_id = latest.provider_team_id
          )
        )
      WHERE latest.row_number = 1
      ORDER BY
        CASE
          WHEN COALESCE(
            latest.raw_metadata ->> 'rank',
            latest.raw_metadata ->> 'providerRank',
            latest.raw_metadata -> 'settings' ->> 'rank'
          ) IS NULL THEN 1
          ELSE 0
        END,
        CASE
          WHEN COALESCE(
            latest.raw_metadata ->> 'rank',
            latest.raw_metadata ->> 'providerRank',
            latest.raw_metadata -> 'settings' ->> 'rank'
          ) ~ '^[0-9]+$'
          THEN COALESCE(
            latest.raw_metadata ->> 'rank',
            latest.raw_metadata ->> 'providerRank',
            latest.raw_metadata -> 'settings' ->> 'rank'
          )::integer
          ELSE NULL
        END,
        t.team_key NULLS LAST,
        latest.provider_team_id`,
    [leagueId],
  );

  const rows = result.rows.map((row) => {
    const persistedPointsFor = numberValue(row.points_for);
    const persistedPointsAgainst = numberValue(row.points_against);
    const rawMetadata =
      typeof row.raw_metadata === "object" &&
      row.raw_metadata !== null &&
      !Array.isArray(row.raw_metadata)
        ? (row.raw_metadata as Record<string, unknown>)
        : null;
    const rawSettings =
      typeof rawMetadata?.settings === "object" &&
      rawMetadata.settings !== null &&
      !Array.isArray(rawMetadata.settings)
        ? rawMetadata.settings
        : null;
    const isSleeper = text(row.league_provider) === "sleeper";
    const projected = isSleeper && rawSettings !== null
      ? projectSleeperStandingPoints(rawSettings)
      : null;

    return {
      id: String(row.id),
      teamId: text(row.persisted_team_id) ?? text(row.team_id),
      providerTeamId: String(row.provider_team_id),
      teamName: teamName(
        text(row.provider_team_id),
        text(row.team_name),
        text(row.manager_name),
      ),
      managerName: text(row.manager_name),
      rank: integerValue(row.provider_rank),
      wins: integerValue(row.wins),
      losses: integerValue(row.losses),
      ties: integerValue(row.ties),
      // A Sleeper row with retained settings is projected from the raw
      // provider fields. If that provenance is absent or unusable, null is
      // intentional: the historical normalized columns may use the old
      // fpts/ppts interpretation and cannot safely be repaired by inference.
      pointsFor: isSleeper
        ? projected === null
          ? null
          : numberValue(projected.pointsFor)
        : persistedPointsFor,
      pointsAgainst: isSleeper
        ? projected === null
          ? null
          : numberValue(projected.pointsAgainst)
        : persistedPointsAgainst,
    };
  });

  return {
    // A rank is provider data only when it was actually persisted by the
    // provider layer. Never sort or rank rows from records/points here.
    rankSource: rows.some((row) => row.rank !== null) ? "PROVIDER" : "UNAVAILABLE",
    rows,
  };
}

async function loadMatchups(client: PoolClient, leagueId: string) {
  const result = await client.query<MatchupRow>(
    `SELECT m.id,
            m.season,
            m.week,
            m.matchup_id,
            m.team_id,
            t.id AS persisted_team_id,
            m.provider_team_id,
            m.points,
            m.custom_points,
            m.completion_state,
             m.raw_metadata,
            t.name AS team_name,
            t.manager_name
       FROM league_matchups m
       LEFT JOIN league_teams t
         ON t.league_id = m.league_id
        AND (
          t.id = m.team_id
          OR (
            m.team_id IS NULL
            AND t.provider_team_id = m.provider_team_id
          )
        )
      WHERE m.league_id = $1
      ORDER BY m.week DESC, m.id`,
    [leagueId],
  );
  return result.rows;
}

async function loadRosters(
  client: PoolClient,
  leagueId: string,
  historyByTeam: ReadonlyMap<string, HistoricalLineup[]>,
) {
  const snapshots = await client.query(
    `WITH ranked AS (
       SELECT rs.*,
              ROW_NUMBER() OVER (
                PARTITION BY rs.team_id
                ORDER BY rs.updated_at DESC, rs.captured_at DESC, rs.id DESC
              ) AS row_number
         FROM roster_snapshots rs
        WHERE rs.league_id = $1
     )
     SELECT id, team_id, captured_at, scoring_period, source
       FROM ranked
      WHERE row_number = 1
      ORDER BY team_id, id`,
    [leagueId],
  );
  if (snapshots.rowCount === 0) return [];

  const snapshotIds = snapshots.rows.map((row) => String(row.id));
  const players = await client.query(
    `SELECT rsp.id,
            rsp.snapshot_id,
            rsp.canonical_player_id,
            rsp.provider_player_id,
            rsp.roster_status,
            rsp.lineup_status,
            rsp.resolution_status,
             rsp.raw_metadata -> 'providerPlayer' -> 'fantasy_positions' AS eligible_positions,
            p.display_name AS canonical_display_name,
            p.position AS canonical_position,
            p.nfl_team AS canonical_nfl_team,
            COALESCE(
              p.display_name,
              NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'full_name', ''),
              NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'fullName', ''),
              NULLIF(
                CONCAT_WS(
                  ' ',
                  NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'first_name', ''),
                  NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'last_name', '')
                ),
                ''
              )
            ) AS display_name,
            COALESCE(
              p.position,
              NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'position', '')
            ) AS position,
            COALESCE(
              p.nfl_team,
              NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'team', ''),
              NULLIF(rsp.raw_metadata -> 'providerPlayer' ->> 'nflTeam', '')
            ) AS nfl_team
       FROM roster_snapshot_players rsp
       LEFT JOIN canonical_players p
         ON p.id = rsp.canonical_player_id
      WHERE rsp.snapshot_id = ANY($1::text[])
      ORDER BY rsp.snapshot_id, rsp.id`,
    [snapshotIds],
  );
  const slots = await client.query(
    `SELECT rss.snapshot_id,
            rss.slot_index,
            rss.slot_name,
            rss.slot_status,
            rss.provider_player_id,
            rsp.id AS player_id
       FROM roster_snapshot_slots rss
       LEFT JOIN roster_snapshot_players rsp
         ON rsp.snapshot_id = rss.snapshot_id
        AND rsp.provider_player_id = rss.provider_player_id
      WHERE rss.snapshot_id = ANY($1::text[])
      ORDER BY rss.snapshot_id, rss.slot_index`,
    [snapshotIds],
  );

  const playersBySnapshot = new Map<string, Array<Record<string, unknown>>>();
  for (const row of players.rows) {
    const snapshotId = String(row.snapshot_id);
    const list = playersBySnapshot.get(snapshotId) ?? [];
    list.push({
      id: String(row.id),
      canonicalPlayerId: text(row.canonical_player_id),
      providerPlayerId: text(row.provider_player_id),
      displayName: text(row.display_name),
      position: text(row.position),
      // Preserve provider eligibility independently of canonical primary position.
      // An explicit empty list remains empty rather than inventing eligibility.
      eligiblePositions: Array.isArray(row.eligible_positions)
        ? [...new Set(row.eligible_positions
            .filter((position: unknown): position is string => typeof position === "string" && position.trim().length > 0)
            .map((position: string) => position.trim().toUpperCase()))].sort()
        : text(row.position) ? [text(row.position)!.toUpperCase()] : [],
      nflTeam: text(row.nfl_team),
      rosterStatus: String(row.roster_status),
      lineupStatus: text(row.lineup_status),
      resolutionStatus: String(row.resolution_status),
    });
    playersBySnapshot.set(snapshotId, list);
  }

  const slotsBySnapshot = new Map<string, Array<Record<string, unknown>>>();
  for (const row of slots.rows) {
    const snapshotId = String(row.snapshot_id);
    const list = slotsBySnapshot.get(snapshotId) ?? [];
    list.push({
      slotIndex: Number(row.slot_index),
      slotName: text(row.slot_name),
      slotStatus: String(row.slot_status),
      providerPlayerId: text(row.provider_player_id),
      playerId: text(row.player_id),
    });
    slotsBySnapshot.set(snapshotId, list);
  }

  return snapshots.rows.map((row) => {
    const snapshotId = String(row.id);
    const history = historyByTeam.get(String(row.team_id)) ?? [];
    const scoringPeriod = integerValue(row.scoring_period);
    const exactWeekLineups =
      scoringPeriod === null
        ? []
        : history.filter((lineup) => lineup.week === scoringPeriod);
    const exactWeekPoints =
      exactWeekLineups.length === 1
        ? new Map(
            exactWeekLineups[0]!.players.map((player) => [
              player.providerPlayerId,
              player.points,
            ]),
          )
        : new Map<string, number | null>();
    const latestPlayers: Array<Record<string, unknown>> =
      (playersBySnapshot.get(snapshotId) ?? []).map((player) => ({
        ...player,
        // Match only the roster snapshot's exact scoring period. A zero is
        // authoritative; absent weeks/players remain null without fallback.
        points: exactWeekPoints.get(text(player.providerPlayerId) ?? "") ?? null,
      }));
    const latestByProvider = new Map<string, Record<string, unknown>>();
    for (const player of latestPlayers) {
      const providerPlayerId = text(player.providerPlayerId);
      if (providerPlayerId !== null) latestByProvider.set(providerPlayerId, player);
    }
    return {
      teamId: String(row.team_id),
      snapshotId,
      capturedAt: isoDate(row.captured_at),
      scoringPeriod,
      source: String(row.source),
      players: latestPlayers,
      slots: slotsBySnapshot.get(snapshotId) ?? [],
      historicalLineups: history.map((lineup) => ({
        week: lineup.week,
        players: lineup.players.map((player) => {
          const latest = latestByProvider.get(player.providerPlayerId);
          return {
            ...player,
            canonicalPlayerId: latest?.canonicalPlayerId ?? null,
            displayName: latest?.displayName ?? null,
            position: latest?.position ?? null,
          };
        }),
      })),
    };
  });
}

export async function getLeagueOverview(userId: string, leagueId: string) {
  const client = await pool.connect();
  try {
    // All overview sections are a single read projection. In particular, a
    // sync cannot make the header come from one committed state and rosters
    // from another state.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await authorizeLeague(client, userId, leagueId);
    const league = await loadLeagueDetail(client, userId, leagueId);
    const selectedTeamId = league.access.selectedTeamId;
    const teams = await loadTeams(client, leagueId, selectedTeamId);
    const histories = await loadTransactionHistories(client, leagueId, teams);
    const tradeHistory = histories.tradeHistory;
    const waiverHistory = histories.waiverHistory;
    const observedWeek = await loadObservedWeek(client, leagueId);
    const standings = await loadStandings(client, leagueId);
    const matchupRows = await loadMatchups(client, leagueId);
    const playerIdentities = await loadPlayerIdentities(client, leagueId);
    const now = new Date();
    const matchups = projectMatchups(
      matchupRows,
      teams.map((team) => ({
        teamId: team.id,
        providerTeamId: team.providerTeamId,
      })),
      league.season,
      now,
      playerIdentities,
    );
    const rosters = await loadRosters(
      client,
      leagueId,
      matchupHistoryByTeam(matchupRows),
    );
    const enriched = await addLeagueRosterMarketValues(
      client,
      league,
      rosters,
      matchups,
      tradeHistory,
      waiverHistory,
    );
    await client.query("COMMIT");
    return {
      league,
      teams,
      observedWeek,
      standings,
      matchups: enriched.matchups as typeof matchups,
      rosters: enriched.rosters as unknown as typeof rosters,
      tradeHistory: enriched.tradeHistory ?? tradeHistory,
      waiverHistory: enriched.waiverHistory ?? waiverHistory,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}