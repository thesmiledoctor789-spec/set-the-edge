import type { League } from "@/lib/league";
import type { ProjectionSource } from "@/lib/projections/types";

// ── Player ─────────────────────────────────────────────────────────────────────

export const positions = ["QB", "RB", "WR", "TE"] as const;
export type Position = (typeof positions)[number];

/** Raw seed row used by the mock player database. */
export interface PlayerSeed {
  playerId: string;
  name: string;
  position: string;
  nflTeam: string;
  adp: number;
  byeWeek: number;
  /** Projection from the default provider (raw stats, not fantasy points). */
  defaultProjection: ProjectionSource;
}

export interface Player extends PlayerSeed {
  /** Team that drafted this player, or null while available. */
  draftedByTeamId: string | null;
  /** User-edited projection override, if any (future editing UI). */
  customProjection: ProjectionSource | null;
  /** The projection in effect — custom when present, otherwise default.
   *  Keep in sync via the projection resolver (withCustomProjection). */
  activeProjection: ProjectionSource;
}

export interface DraftMarketDatasetSnapshot {
  providerId: string;
  providerLabel: string;
  format: string;
  lastUpdated: string;
}

/** Immutable source labels captured when a draft is created. */
export interface DraftMarketContext {
  resolverVersion: string;
  adp: DraftMarketDatasetSnapshot;
  projections: DraftMarketDatasetSnapshot;
}

export interface HistoricalImportSourceMetadata {
  kind: "historical-import";
  provider: "yahoo";
  label: string;
}

export interface HistoricalFixedSourceMetadata {
  kind: "historical-fixed";
  provider: "yahoo";
  label: string;
  parentLeagueId: string;
  editableTeamId: string;
  editablePickOveralls: number[];
}

export type DraftSourceMetadata =
  | HistoricalImportSourceMetadata
  | HistoricalFixedSourceMetadata;

/**
 * Decision-engine evidence captured when the user makes a pick. It lets the
 * completed report distinguish market timing from an advisor-backed choice
 * without rerunning the engine against a different, post-draft roster.
 */
export interface PickDecisionSnapshot {
  recommendationRank: number;
  overallScore: number;
  positiveFactors: string[];
  lineupRole?: string;
  marginalValue?: number;
}

// ── Team ───────────────────────────────────────────────────────────────────────

export interface Team {
  id: string;
  name: string;
  /** 1-based snake draft slot. */
  draftSlot: number;
  roster: Player[];
  isUserTeam: boolean;
}

// ── Draft ──────────────────────────────────────────────────────────────────────

export type DraftDirection = "forward" | "reverse";

export interface DraftPick {
  overallPick: number;
  round: number;
  /** Pick number within the round (1-based). */
  pickInRound: number;
  /** Team that actually made the selection (owner of the pick). */
  teamId: string;
  /** When this pick was traded, the team whose ORIGINAL draft slot the pick
   *  occupies (chronological slot owner). Absent for untraded picks. */
  originalTeamId?: string;
  player: Player;
  /** Exact ADP shown to every engine when this pick was made. */
  marketAdp?: number;
  /** Present for user picks made while the advisor evaluation was available. */
  decisionSnapshot?: PickDecisionSnapshot;
  /** True when this pick was a pre-assigned keeper (auto-applied). */
  isKeeper: boolean;
}

/** A keeper waiting to be auto-applied at its scheduled overall pick. */
export interface PendingKeeper {
  teamId: string;
  player: Player;
}

export interface Draft {
  leagueSettings: League;
  /** Resolved sources pinned when the draft began (absent on legacy drafts). */
  marketContext?: DraftMarketContext;
  /** Optional provenance for a checked-in historical draft snapshot. */
  source?: DraftSourceMetadata;
  /** 1-based current round. */
  currentRound: number;
  /** 1-based pick within the current round. */
  currentPick: number;
  /** 1-based overall pick number. */
  currentOverallPick: number;
  /** Team id currently on the clock (null once the draft is complete). */
  currentTeamOnClock: string | null;
  draftDirection: DraftDirection;
  draftComplete: boolean;
  teams: Team[];
  /** Sorted by ADP ascending. */
  availablePlayers: Player[];
  draftedPlayers: Player[];
  draftHistory: DraftPick[];
  /** Keepers not yet applied, keyed by their scheduled overall pick. */
  pendingKeepers: Record<number, PendingKeeper>;
  /** Traded-pick ownership: overall pick → teamId that actually owns/makes
   *  that selection. A trade changes ownership, never the chronological
   *  slot. Empty for leagues without traded picks. */
  pickOwnerOverrides: Record<number, string>;
}

/** Total roster spots each team drafts (starters + bench). */
export function rosterSpotsPerTeam(league: League): number {
  return (
    league.qbSlots +
    league.rbSlots +
    league.wrSlots +
    league.teSlots +
    league.flexSlots +
    league.kSlots +
    league.defSlots +
    (league.superflex ? 1 : 0) +
    league.benchSpots
  );
}

/** Total number of picks in the draft. */
export function totalPicks(league: League): number {
  return rosterSpotsPerTeam(league) * league.size;
}
