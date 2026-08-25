// Draft (de)serialization helpers.
//
// The Draft object (see models.ts) is composed entirely of plain objects,
// arrays, and Records of primitives — no Maps, Sets, or class instances — so
// it round-trips cleanly through JSON. These helpers exist so callers have a
// single, explicit place to serialize/restore a Draft, and so restore can
// defensively validate the shape of persisted state (localStorage can be
// stale, hand-edited, or written by an older app version).
//
// No draft LOGIC lives here — this file only converts between a live Draft
// and its JSON-safe representation and guards against malformed input.
import type {
  Draft,
  DraftDirection,
  DraftMarketContext,
  DraftSourceMetadata,
  DraftPick,
  PendingKeeper,
  PickDecisionSnapshot,
  Player,
  Team,
} from "./models";
import { leagueFormSchema } from "@/lib/league";

/** JSON-safe representation of a Draft. Structurally identical to Draft —
 *  Draft is already plain data — but named separately so intent is clear. */
export type SerializedDraft = Draft;

/** Serialize a live Draft into a JSON-safe snapshot. A structured clone keeps
 *  the snapshot independent of the live object (so later mutations to the live
 *  draft never leak into an already-saved snapshot). */
export function serializeDraft(draft: Draft): SerializedDraft {
  // JSON round-trip is the simplest correct deep clone for plain data and
  // also asserts the object is genuinely JSON-serializable.
  return JSON.parse(JSON.stringify(draft)) as SerializedDraft;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isPlayer(v: unknown): v is Player {
  if (!isRecord(v)) return false;
  return (
    typeof v.playerId === "string" &&
    typeof v.name === "string" &&
    typeof v.position === "string"
  );
}

function isTeam(v: unknown): v is Team {
  return (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.draftSlot === "number" &&
    Array.isArray(v.roster) &&
    v.roster.every(isPlayer)
  );
}

function isPick(v: unknown): v is DraftPick {
  return (
    isRecord(v) &&
    typeof v.overallPick === "number" &&
    typeof v.teamId === "string" &&
    isPlayer(v.player)
  );
}

function isMarketDatasetSnapshot(
  value: unknown,
): value is DraftMarketContext["adp"] {
  return (
    isRecord(value) &&
    typeof value.providerId === "string" &&
    typeof value.providerLabel === "string" &&
    typeof value.format === "string" &&
    typeof value.lastUpdated === "string"
  );
}

function isMarketContext(value: unknown): value is DraftMarketContext {
  return (
    isRecord(value) &&
    typeof value.resolverVersion === "string" &&
    isMarketDatasetSnapshot(value.adp) &&
    isMarketDatasetSnapshot(value.projections)
  );
}

function isDraftSource(value: unknown): value is DraftSourceMetadata {
  if (
    !isRecord(value) ||
    value.provider !== "yahoo" ||
    typeof value.label !== "string" ||
    value.label.length === 0
  ) {
    return false;
  }
  if (value.kind === "historical-import") return true;
  return (
    value.kind === "historical-fixed" &&
    typeof value.parentLeagueId === "string" &&
    value.parentLeagueId.length > 0 &&
    typeof value.editableTeamId === "string" &&
    value.editableTeamId.length > 0 &&
    Array.isArray(value.editablePickOveralls) &&
    value.editablePickOveralls.every(
      (overall) => Number.isInteger(overall) && (overall as number) >= 1,
    )
  );
}

function isDecisionSnapshot(value: unknown): value is PickDecisionSnapshot {
  return (
    isRecord(value) &&
    Number.isInteger(value.recommendationRank) &&
    (value.recommendationRank as number) >= 1 &&
    typeof value.overallScore === "number" &&
    Number.isFinite(value.overallScore) &&
    Array.isArray(value.positiveFactors) &&
    value.positiveFactors.every((factor) => typeof factor === "string") &&
    (value.lineupRole === undefined || typeof value.lineupRole === "string") &&
    (value.marginalValue === undefined ||
      (typeof value.marginalValue === "number" &&
        Number.isFinite(value.marginalValue)))
  );
}

/**
 * Restore a Draft from an unknown persisted value. Returns null when the value
 * is missing or structurally invalid so callers can gracefully fall back to
 * "no draft in progress" rather than crashing on stale/corrupt storage.
 */
export function deserializeDraft(value: unknown): Draft | null {
  if (!isRecord(value)) return null;

  const league = leagueFormSchema.safeParse(value.leagueSettings);
  if (!league.success) return null;

  if (!Array.isArray(value.teams) || !value.teams.every(isTeam)) return null;
  if (
    !Array.isArray(value.availablePlayers) ||
    !value.availablePlayers.every(isPlayer)
  )
    return null;
  if (
    !Array.isArray(value.draftedPlayers) ||
    !value.draftedPlayers.every(isPlayer)
  )
    return null;
  if (!Array.isArray(value.draftHistory) || !value.draftHistory.every(isPick))
    return null;
  const draftHistory = value.draftHistory.map((rawPick) => {
    const { marketAdp: _marketAdp, decisionSnapshot: _decision, ...base } =
      rawPick;
    return {
      ...base,
      ...(typeof rawPick.marketAdp === "number" &&
      Number.isFinite(rawPick.marketAdp)
        ? { marketAdp: rawPick.marketAdp }
        : {}),
      ...(isDecisionSnapshot(rawPick.decisionSnapshot)
        ? { decisionSnapshot: rawPick.decisionSnapshot }
        : {}),
    };
  });

  const pendingKeepers: Record<number, PendingKeeper> = {};
  if (isRecord(value.pendingKeepers)) {
    for (const [k, pk] of Object.entries(value.pendingKeepers)) {
      if (isRecord(pk) && typeof pk.teamId === "string" && isPlayer(pk.player)) {
        pendingKeepers[Number(k)] = {
          teamId: pk.teamId,
          player: pk.player as Player,
        };
      }
    }
  }

  const direction: DraftDirection =
    value.draftDirection === "reverse" ? "reverse" : "forward";

  // Traded-pick ownership overrides (absent in pre-trade snapshots → empty).
  const pickOwnerOverrides: Record<number, string> = {};
  if (isRecord(value.pickOwnerOverrides)) {
    for (const [k, teamId] of Object.entries(value.pickOwnerOverrides)) {
      const overall = Number(k);
      if (Number.isInteger(overall) && overall >= 1 && typeof teamId === "string") {
        pickOwnerOverrides[overall] = teamId;
      }
    }
  }

  const draft: Draft = {
    leagueSettings: league.data,
    ...(isMarketContext(value.marketContext)
      ? { marketContext: value.marketContext }
      : {}),
    ...(isDraftSource(value.source) ? { source: value.source } : {}),
    currentRound:
      typeof value.currentRound === "number" ? value.currentRound : 1,
    currentPick: typeof value.currentPick === "number" ? value.currentPick : 1,
    currentOverallPick:
      typeof value.currentOverallPick === "number"
        ? value.currentOverallPick
        : 1,
    currentTeamOnClock:
      typeof value.currentTeamOnClock === "string"
        ? value.currentTeamOnClock
        : null,
    draftDirection: direction,
    draftComplete: value.draftComplete === true,
    teams: value.teams as Team[],
    availablePlayers: value.availablePlayers as Player[],
    draftedPlayers: value.draftedPlayers as Player[],
    draftHistory,
    pendingKeepers,
    pickOwnerOverrides,
  };

  return draft;
}
