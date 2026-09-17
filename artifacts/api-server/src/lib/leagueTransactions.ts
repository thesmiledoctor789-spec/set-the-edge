import type { LeagueTradeAsset, TradePlayerResolution } from "./leagueTrades";

export type LeagueWaiverTransactionType =
  | "WAIVER"
  | "FREE_AGENT"
  | "ADD"
  | "DROP"
  | "UNKNOWN";

export type LeagueWaiverTeam = {
  teamId: string | null;
  providerTeamId: string;
  teamName: string | null;
  added: LeagueTradeAsset[];
  dropped: LeagueTradeAsset[];
};

export type LeagueWaiverTransaction = {
  id: string;
  occurredAt: string | null;
  week: number | null;
  status: string | null;
  type: LeagueWaiverTransactionType;
  providerType: string | null;
  waiverBid: number | null;
  teams: LeagueWaiverTeam[];
  warnings: string[];
};

export type LeagueWaiverHistory = {
  availability: "AVAILABLE" | "UNAVAILABLE";
  capturedAt: string | null;
  transactions: LeagueWaiverTransaction[];
  marketValueSnapshotFreshness?: {
    providerValueAsOf: string | null;
    retrievedAt: string;
    lastObservedAt: string;
  };
};

export type TransactionRecord = Record<string, unknown>;

export type TransactionSnapshotEntry = {
  week: number | null;
  transactionId: string;
  transaction: TransactionRecord;
};

export type TransactionSnapshotEnvelope = {
  version: 2;
  transactions: TransactionSnapshotEntry[];
};

function record(value: unknown): TransactionRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as TransactionRecord
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function providerId(value: unknown): string | null {
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  return text(value);
}

function integer(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value);
  return null;
}

function finiteNonNegative(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function dateValue(...values: unknown[]): string | null {
  for (const value of values) {
    const date =
      typeof value === "number" && Number.isFinite(value)
        ? new Date(value)
        : typeof value === "string" && value.trim() !== ""
          ? new Date(/^\d+$/.test(value.trim()) ? Number(value) : value)
          : null;
    if (date && Number.isFinite(date.getTime())) return date.toISOString();
  }
  return null;
}

function objectEntries(value: unknown): Array<[string, unknown]> {
  const source = record(value);
  return source ? Object.entries(source) : [];
}

function appendTeam(
  teams: Map<string, LeagueWaiverTeam>,
  providerTeamId: string,
  teamMap: ReadonlyMap<string, { teamId: string; teamName: string | null }>,
): LeagueWaiverTeam {
  const existing = teams.get(providerTeamId);
  if (existing) return existing;
  const mapped = teamMap.get(providerTeamId);
  const team: LeagueWaiverTeam = {
    teamId: mapped?.teamId ?? null,
    providerTeamId,
    teamName: mapped?.teamName ?? null,
    added: [],
    dropped: [],
  };
  teams.set(providerTeamId, team);
  return team;
}

function playerAsset(
  playerId: string,
  providerResolutions: ReadonlyMap<string, TradePlayerResolution>,
): LeagueTradeAsset {
  const resolution = providerResolutions.get(playerId);
  return {
    kind: "PLAYER",
    providerPlayerId: playerId,
    canonicalPlayerId: resolution?.canonicalPlayerId ?? null,
    displayName: resolution?.displayName ?? null,
    position: resolution?.position ?? null,
  };
}

export function transactionType(value: unknown): LeagueWaiverTransactionType {
  switch (text(value)?.toLowerCase()) {
    case "waiver":
      return "WAIVER";
    case "free_agent":
      return "FREE_AGENT";
    case "add":
      return "ADD";
    case "drop":
      return "DROP";
    default:
      return "UNKNOWN";
  }
}

export function transactionId(
  entry: Record<string, unknown>,
  transaction: Record<string, unknown>,
): string | null {
  return (
    providerId(entry.transactionId) ??
    providerId(entry.transactionID) ??
    providerId(transaction.transaction_id) ??
    providerId(transaction.transactionID) ??
    providerId(transaction.id)
  );
}

export function transactionPlayerIds(entryValue: unknown): string[] {
  const entry = record(entryValue);
  const transaction = record(entry?.transaction) ?? entry;
  if (!transaction) return [];
  const ids = new Set<string>();
  for (const key of ["adds", "drops"]) {
    for (const [rawPlayerId] of objectEntries(transaction[key])) {
      const playerId = providerId(rawPlayerId);
      if (playerId) ids.add(playerId);
    }
  }
  return [...ids];
}

/**
 * Projects every non-trade transaction without inferring type from movement.
 * In particular, an absent or unfamiliar provider type remains UNKNOWN.
 */
export function projectLeagueWaiverTransactions(
  entries: readonly unknown[],
  teamMap: ReadonlyMap<string, { teamId: string; teamName: string | null }>,
  providerResolutions: ReadonlyMap<string, TradePlayerResolution> = new Map(),
): LeagueWaiverTransaction[] {
  const seen = new Set<string>();
  const projected: LeagueWaiverTransaction[] = [];
  for (const entryValue of entries) {
    const entry = record(entryValue);
    if (!entry) continue;
    const transaction = record(entry.transaction) ?? entry;
    if (!transaction) continue;
    const id = transactionId(entry, transaction);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const providerType = text(transaction.type);
    if (providerType?.toLowerCase() === "trade") continue;
    const type = transactionType(providerType);
    const warnings: string[] = [];
    const teams = new Map<string, LeagueWaiverTeam>();

    const adds = transaction.adds;
    const drops = transaction.drops;
    if (adds !== null && adds !== undefined && !record(adds)) {
      warnings.push("Added-player movement information was malformed");
    }
    if (drops !== null && drops !== undefined && !record(drops)) {
      warnings.push("Dropped-player movement information was malformed");
    }
    for (const [rawPlayerId, rawRosterId] of objectEntries(adds)) {
      const playerId = providerId(rawPlayerId);
      const rosterId = providerId(rawRosterId);
      if (!playerId || !rosterId) {
        warnings.push(`Added player ${playerId ?? "unknown"} had incomplete team information`);
        continue;
      }
      appendTeam(teams, rosterId, teamMap).added.push(playerAsset(playerId, providerResolutions));
    }
    for (const [rawPlayerId, rawRosterId] of objectEntries(drops)) {
      const playerId = providerId(rawPlayerId);
      const rosterId = providerId(rawRosterId);
      if (!playerId || !rosterId) {
        warnings.push(`Dropped player ${playerId ?? "unknown"} had incomplete team information`);
        continue;
      }
      appendTeam(teams, rosterId, teamMap).dropped.push(playerAsset(playerId, providerResolutions));
    }

    const listedTeams = Array.isArray(transaction.roster_ids)
      ? transaction.roster_ids.map(providerId).filter((id): id is string => id !== null)
      : [];
    for (const id of new Set(listedTeams)) appendTeam(teams, id, teamMap);
    if (teams.size > 1) {
      warnings.push("This transaction has multiple teams; waiver bid attribution is ambiguous");
    }
    if (teams.size === 0 && (adds !== null || drops !== null)) {
      warnings.push("This transaction had no usable team movement");
    }
    const settings = record(transaction.settings);
    const waiverBid =
      type === "WAIVER" ? finiteNonNegative(settings?.waiver_bid) : null;
    if (
      type === "WAIVER" &&
      settings &&
      settings.waiver_bid !== undefined &&
      waiverBid === null
    ) {
      warnings.push("The provider waiver bid was not a finite non-negative value");
    }
    if (text(transaction.status)?.toLowerCase() === "pending") {
      warnings.push("This transaction is pending; completion was not inferred");
    }

    projected.push({
      id,
      occurredAt: dateValue(
        transaction.created,
        transaction.status_updated,
        transaction.timestamp,
        transaction.updated_at,
      ),
      week: integer(entry.week) ?? integer(transaction.week),
      status: text(transaction.status),
      type,
      providerType,
      waiverBid,
      teams: [...teams.values()],
      warnings: [...new Set(warnings)],
    });
  }
  return projected.sort((left, right) => {
    const leftTime = left.occurredAt ? Date.parse(left.occurredAt) : -Infinity;
    const rightTime = right.occurredAt ? Date.parse(right.occurredAt) : -Infinity;
    if (leftTime !== rightTime) return rightTime - leftTime;
    const leftWeek = left.week ?? -Infinity;
    const rightWeek = right.week ?? -Infinity;
    if (leftWeek !== rightWeek) return rightWeek - leftWeek;
    return left.id.localeCompare(right.id);
  });
}