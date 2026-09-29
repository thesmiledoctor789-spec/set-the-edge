import type { PoolClient } from "pg";
import { optimizeStartingLineup } from "./powerRankingsOptimizer";
import { isMarketValueExcludedPosition } from "./marketValuePositions";
import { resolveMarketValueContext } from "./marketValueContext";
import {
  adaptPersistedMarketValueRows,
  projectMarketSnapshotIdentities,
  type PersistedMarketValueAdaptation,
} from "./marketValues";
import type { LeagueTrade, LeagueTradeHistory } from "./leagueTrades";
import type { LeagueWaiverHistory } from "./leagueTransactions";

type Player = Record<string, unknown>;
type Roster = {
  teamId: string;
  snapshotId: string;
  capturedAt: string;
  scoringPeriod: number | null;
  source: string;
  players: Player[];
  slots: Array<Record<string, unknown>>;
  historicalLineups?: Array<Record<string, unknown>>;
};
type Matchup = {
  participants: Array<Record<string, unknown>>;
  [key: string]: unknown;
};

export type SnapshotPlayerRow = {
  canonical_player_id: string | null;
  market_value: string | number | null;
  resolution_status: string;
  resolution_metadata: unknown;
  raw_metadata?: unknown;
};

type SnapshotRow = {
  id: string;
  context: unknown;
  retrieved_at: string | Date;
  last_observed_at: string | Date;
};

type MarketValueStatus =
  | "VALUE"
  | "NON_FACTOR"
  | "EXCLUDED_POSITION"
  | "UNAVAILABLE"
  | "UNRESOLVED"
  | "AMBIGUOUS"
  | "INVALID";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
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

function providerValueAsOf(context: unknown): string | null {
  const value = text(record(context)?.providerValueAsOf);
  return value !== null && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
}

function marketValueStatus(
  player: Player,
  canonicalId: string | null,
  hasSnapshot: boolean,
  adapted: PersistedMarketValueAdaptation,
): MarketValueStatus {
  if (
    isMarketValueExcludedPosition({
      position: text(player.position),
      eligiblePositions: Array.isArray(player.eligiblePositions)
        ? player.eligiblePositions.filter(
            (position): position is string => typeof position === "string",
          )
        : [],
    })
  ) {
    return "EXCLUDED_POSITION";
  }
  if (!hasSnapshot) return "UNAVAILABLE";
  if (canonicalId === null) return "UNRESOLVED";
  if (adapted.ambiguousCanonicalIds.has(canonicalId)) return "AMBIGUOUS";
  if (adapted.invalidCanonicalIds.has(canonicalId)) return "INVALID";
  return adapted.values.has(canonicalId) ? "VALUE" : "NON_FACTOR";
}

function decoratePlayer(
  player: Player,
  adapted: PersistedMarketValueAdaptation,
  hasSnapshot: boolean,
  valuesAsOf: string | null,
): Player {
  const canonicalId = text(player.canonicalPlayerId);
  const status = marketValueStatus(player, canonicalId, hasSnapshot, adapted);
  const providerValue =
    status === "VALUE" && canonicalId !== null
      ? adapted.providerValues.get(canonicalId) ?? null
      : null;
  const leagueValue = status === "NON_FACTOR" ? 0
    : status === "VALUE" && canonicalId !== null ? adapted.values.get(canonicalId) ?? null : null;
  return {
    ...player,
    marketValue: leagueValue,
    marketValueStatus: status,
    // Keep provider omission distinct from DraftIQu's calculation-layer zero.
    providerMarketValue: providerValue,
    draftIquMarketValue: leagueValue,
    ...(valuesAsOf === null
      ? {}
      : { marketValueValuesAsOf: valuesAsOf }),
  };
}

export function decorateRosterPlayerForMarketValue(
  player: Player,
  rows: readonly SnapshotPlayerRow[],
  snapshotAvailable: boolean,
  valuesAsOf: string | null = null,
): Player {
  return decoratePlayer(
    player,
    adaptPersistedMarketValueRows(rows),
    snapshotAvailable,
    valuesAsOf,
  );
}

/**
 * Adds the narrow, read-only roster market-value projection to the existing
 * overview. The selected Stats Guy snapshot is immutable and is never
 * refreshed here. Lineup totals are produced by the locked optimizer so they
 * cannot drift from Power Rankings methodology.
 */
export async function addLeagueRosterMarketValues(
  client: Pick<PoolClient, "query">,
  league: { season: string | number; settings: Record<string, unknown> },
  rosters: Roster[],
  matchups: Matchup[],
  tradeHistory?: LeagueTradeHistory,
  waiverHistory?: LeagueWaiverHistory,
): Promise<{
  rosters: Array<Roster & {
    startingMarketValue: number | null;
    benchMarketValue: number | null;
    totalMarketValue: number | null;
    marketValueCalculationStatus: "READY" | "PARTIAL" | "NOT_READY" | "UNAVAILABLE";
    marketValueSnapshotAvailable: boolean;
    marketValueAttribution: {
      provider: "STATS_GUY";
      description: string;
    };
  }>;
  matchups: Matchup[];
  tradeHistory?: LeagueTradeHistory;
  waiverHistory?: LeagueWaiverHistory;
}> {
  const overviewLike = { league };
  const resolved = resolveMarketValueContext(overviewLike);
  let snapshot: SnapshotRow | null = null;
  let playerRows: SnapshotPlayerRow[] = [];
  if (resolved.context) {
    const snapshots = await client.query<SnapshotRow>(
      `SELECT id, context, retrieved_at, last_observed_at
         FROM market_value_snapshots
        WHERE provider = 'statsguy'
          AND context_key = $1
        ORDER BY last_observed_at DESC, id DESC
        LIMIT 1`,
      [resolved.context.contextKey],
    );
    snapshot = snapshots.rows[0] ?? null;
    if (snapshot) {
      const players = await client.query<SnapshotPlayerRow>(
        `SELECT canonical_player_id, provider_player_id, market_value,
                resolution_status, resolution_metadata, raw_metadata
           FROM market_value_snapshot_players
          WHERE snapshot_id = $1`,
        [snapshot.id],
      );
      playerRows = await projectMarketSnapshotIdentities(client, players.rows);
    }
  }

  const adapted = adaptPersistedMarketValueRows(playerRows, resolved.context);
  const valuesAsOf = providerValueAsOf(snapshot?.context);
  const hasSnapshot = snapshot !== null;
  const marketValueSnapshotFreshness = snapshot
    ? {
        providerValueAsOf: valuesAsOf,
        retrievedAt: new Date(snapshot.retrieved_at).toISOString(),
        lastObservedAt: new Date(snapshot.last_observed_at).toISOString(),
      }
    : null;

  const enrichedRosters = rosters.map((roster) => {
    const decoratedPlayers = roster.players.map((player) =>
      decoratePlayer(
        player,
        adapted,
        hasSnapshot,
        valuesAsOf,
      ),
    );
    const decoratedRoster = {
      ...roster,
      players: decoratedPlayers,
      historicalLineups: Array.isArray(roster.historicalLineups)
        ? roster.historicalLineups.map((lineup) => ({
            ...lineup,
            players: Array.isArray(lineup.players)
              ? lineup.players.map((player) =>
                  decoratePlayer(player, adapted, hasSnapshot, valuesAsOf),
                )
              : lineup.players,
          }))
        : roster.historicalLineups,
    };
    const optimization = hasSnapshot
      ? optimizeStartingLineup(
          league.settings as Parameters<typeof optimizeStartingLineup>[0],
          decoratedRoster as Parameters<typeof optimizeStartingLineup>[1],
          adapted.values,
        )
      : null;
    return {
      ...decoratedRoster,
      ...(optimization
        ? {
            startingMarketValue: optimization.startingValue,
            benchMarketValue: optimization.benchValue,
            totalMarketValue:
              optimization.startingValue === null ||
              optimization.benchValue === null
                ? null
                : optimization.startingValue + optimization.benchValue,
            marketValueCalculationStatus: optimization.status,
          }
        : {
            startingMarketValue: null,
            benchMarketValue: null,
            totalMarketValue: null,
            marketValueCalculationStatus: "UNAVAILABLE" as const,
          }),
      marketValueAttribution: {
        provider: "STATS_GUY" as const,
        description: "External player market values derived from trade data.",
      },
      marketValueSnapshotAvailable: hasSnapshot,
      ...(marketValueSnapshotFreshness ? { marketValueSnapshotFreshness } : {}),
    };
  });
  const enrichedMatchups = matchups.map((matchup) => ({
    ...matchup,
    participants: matchup.participants.map((participant) => ({
      ...participant,
      lineup: Array.isArray(participant.lineup)
        ? participant.lineup.map((player) =>
            decoratePlayer(player, adapted, hasSnapshot, valuesAsOf),
          )
        : participant.lineup,
    })),
  }));
  const enrichedTrades = tradeHistory?.trades.map((trade: LeagueTrade) => ({
    ...trade,
    teams: trade.teams.map((team) => ({
      ...team,
      sent: team.sent.map((asset) =>
        asset.kind === "PLAYER"
          ? decoratePlayer(asset, adapted, hasSnapshot, valuesAsOf) as LeagueTrade["teams"][number]["sent"][number]
          : asset,
      ),
      received: team.received.map((asset) =>
        asset.kind === "PLAYER"
          ? decoratePlayer(asset, adapted, hasSnapshot, valuesAsOf) as LeagueTrade["teams"][number]["received"][number]
          : asset,
      ),
    })),
  }));
  const enrichedTradeHistory = tradeHistory
    ? {
        ...tradeHistory,
        ...(enrichedTrades ? { trades: enrichedTrades } : {}),
        ...(marketValueSnapshotFreshness ? { marketValueSnapshotFreshness } : {}),
      }
    : undefined;
  const enrichedWaiverHistory = waiverHistory
    ? {
        ...waiverHistory,
        transactions: waiverHistory.transactions.map((transaction) => ({
          ...transaction,
          teams: transaction.teams.map((team) => ({
            ...team,
            added: team.added.map((asset) =>
              decoratePlayer(asset, adapted, hasSnapshot, valuesAsOf) as typeof asset,
            ),
            dropped: team.dropped.map((asset) =>
              decoratePlayer(asset, adapted, hasSnapshot, valuesAsOf) as typeof asset,
            ),
          })),
        })),
        ...(marketValueSnapshotFreshness ? { marketValueSnapshotFreshness } : {}),
      }
    : undefined;
  return {
    rosters: enrichedRosters,
    matchups: enrichedMatchups,
    ...(enrichedTradeHistory ? { tradeHistory: enrichedTradeHistory } : {}),
    ...(enrichedWaiverHistory ? { waiverHistory: enrichedWaiverHistory } : {}),
  };
}