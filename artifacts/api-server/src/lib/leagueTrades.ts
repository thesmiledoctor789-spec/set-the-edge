export type LeagueTradeAsset = {
  kind: "PLAYER" | "DRAFT_PICK";
  providerPlayerId?: string;
  canonicalPlayerId?: string | null;
  displayName?: string | null;
  position?: string | null;
  marketValueStatus?: string;
  providerMarketValue?: number | null;
  marketValue?: number | null;
  draftIquMarketValue?: number | null;
  marketValueValuesAsOf?: string;
  season?: string;
  round?: number;
  originalProviderTeamId?: string;
  originalTeamName?: string | null;
};

export type LeagueTradeTeam = {
  teamId: string | null;
  providerTeamId: string;
  teamName: string | null;
  sent: LeagueTradeAsset[];
  received: LeagueTradeAsset[];
  /** Waiver budget (FAAB) dollars that changed hands in the trade. */
  faabSent?: number;
  faabReceived?: number;
};

export type LeagueTrade = {
  id: string;
  occurredAt: string | null;
  week: number | null;
  status: string | null;
  teams: LeagueTradeTeam[];
  warnings: string[];
};

export type LeagueTradeHistory = {
  availability: "AVAILABLE" | "UNAVAILABLE";
  capturedAt: string | null;
  trades: LeagueTrade[];
  marketValueSnapshotFreshness?: {
    providerValueAsOf: string | null;
    retrievedAt: string;
    lastObservedAt: string;
  };
};

type RecordValue = Record<string, unknown>;

export type TradePlayerResolution = {
  canonicalPlayerId: string | null;
  displayName: string | null;
  position: string | null;
};

export type TradeSnapshotEntry = {
  week: number | null;
  transactionId: string;
  transaction: RecordValue;
};

function record(value: unknown): RecordValue | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as RecordValue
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

function dateValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const source = text(value);
  if (!source) return null;
  if (/^\d+$/.test(source)) {
    const date = new Date(Number(source));
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const date = new Date(source);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function objectEntries(value: unknown): Array<[string, unknown]> {
  const source = record(value);
  return source ? Object.entries(source) : [];
}

function appendTeam(
  teams: Map<string, LeagueTradeTeam>,
  providerTeamId: string,
  teamMap: ReadonlyMap<string, { teamId: string; teamName: string | null }>,
): LeagueTradeTeam {
  const existing = teams.get(providerTeamId);
  if (existing) return existing;
  const mapped = teamMap.get(providerTeamId);
  const team: LeagueTradeTeam = {
    teamId: mapped?.teamId ?? null,
    providerTeamId,
    teamName: mapped?.teamName ?? null,
    sent: [],
    received: [],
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

function pickAsset(
  pick: RecordValue,
  teamMap: ReadonlyMap<string, { teamId: string; teamName: string | null }>,
): LeagueTradeAsset {
  const originalProviderTeamId = providerId(pick.roster_id);
  const rawSeason = pick.season;
  return {
    kind: "DRAFT_PICK",
    season:
      text(rawSeason) ??
      (typeof rawSeason === "number" && Number.isFinite(rawSeason)
        ? String(rawSeason)
        : undefined),
    round: integer(pick.round) ?? undefined,
    ...(originalProviderTeamId
      ? {
          originalProviderTeamId,
          originalTeamName: teamMap.get(originalProviderTeamId)?.teamName ?? null,
        }
      : {}),
  };
}

/**
 * Projects the lossless Sleeper transaction snapshot into the additive
 * overview contract. The transaction must already have been explicitly
 * classified by the provider as type=trade; this function never infers a
 * trade from roster changes.
 */
export function projectLeagueTrades(
  entries: readonly unknown[],
  teamMap: ReadonlyMap<string, { teamId: string; teamName: string | null }>,
  providerResolutions: ReadonlyMap<string, TradePlayerResolution> = new Map(),
): LeagueTrade[] {
  const seen = new Set<string>();
  const projected: LeagueTrade[] = [];
  for (const entryValue of entries) {
    const entry = record(entryValue);
    if (!entry) continue;
    const transaction = record(entry.transaction) ?? entry;
    const type = text(transaction.type)?.toLowerCase();
    if (type !== "trade") continue;
    const id =
      text(entry.transactionId) ??
      text(entry.transactionID) ??
      text(transaction.transaction_id) ??
      text(transaction.transactionID) ??
      text(transaction.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const warnings: string[] = [];
    const teams = new Map<string, LeagueTradeTeam>();
    for (const roster of Array.isArray(transaction.roster_ids) ? transaction.roster_ids : []) {
      const rosterId = providerId(roster);
      if (rosterId) appendTeam(teams, rosterId, teamMap);
    }

    for (const [rawPlayerId, rawRosterId] of objectEntries(transaction.adds)) {
      const playerId = providerId(rawPlayerId);
      const receiver = providerId(rawRosterId);
      if (!playerId || !receiver) {
        warnings.push("A player received in this trade had incomplete team information");
        continue;
      }
      appendTeam(teams, receiver, teamMap).received.push(
        playerAsset(playerId, providerResolutions),
      );
    }
    for (const [rawPlayerId, rawRosterId] of objectEntries(transaction.drops)) {
      const playerId = providerId(rawPlayerId);
      const sender = providerId(rawRosterId);
      if (!playerId || !sender) {
        warnings.push("A player sent in this trade had incomplete team information");
        continue;
      }
      appendTeam(teams, sender, teamMap).sent.push(
        playerAsset(playerId, providerResolutions),
      );
    }

    const rawPicks = Array.isArray(transaction.draft_picks) ? transaction.draft_picks : [];
    for (const rawPick of rawPicks) {
      const pick = record(rawPick);
      if (!pick) {
        warnings.push("A draft pick transfer was not a usable object");
        continue;
      }
      const sender = providerId(pick.previous_owner_id);
      const receiver = providerId(pick.owner_id);
      const asset = pickAsset(pick, teamMap);
      if (sender) appendTeam(teams, sender, teamMap).sent.push(asset);
      if (receiver) appendTeam(teams, receiver, teamMap).received.push(asset);
      if (!sender || !receiver) {
        warnings.push("A draft pick transfer had incomplete sender or receiver information");
      }
    }
    if (teams.size === 0) warnings.push("This trade had no usable participating teams");
    for (const raw of Array.isArray(transaction.waiver_budget) ? transaction.waiver_budget : []) {
      const transfer = record(raw);
      const [sender, receiver, amount] = [providerId(transfer?.sender), providerId(transfer?.receiver), Number(transfer?.amount)];
      if (!sender || !receiver || !Number.isFinite(amount) || amount <= 0) continue;
      const from = appendTeam(teams, sender, teamMap);
      const to = appendTeam(teams, receiver, teamMap);
      from.faabSent = (from.faabSent ?? 0) + amount;
      to.faabReceived = (to.faabReceived ?? 0) + amount;
    }
    if (
      Object.keys(record(transaction.adds) ?? {}).length === 0 &&
      Object.keys(record(transaction.drops) ?? {}).length === 0 &&
      rawPicks.length === 0
    ) {
      warnings.push("This trade had no usable transferred assets");
    }
    const status = text(transaction.status);
    if (status?.toLowerCase() === "pending") {
      warnings.push("This transaction is pending; completion was not inferred");
    }

    const week = integer(entry.week) ?? integer(transaction.week);
    projected.push({
      id,
      occurredAt: dateValue(transaction.created ?? transaction.status_updated),
      week,
      status,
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