// Live Draft Mode v1 — shared models.
//
// The live layer synchronizes an external platform draft (Sleeper v1) with
// the existing Draft Engine. It NEVER contains recommendation logic; it only
// produces provider events that the Live Draft Engine folds into `Draft`.

export const LIVE_DRAFT_VERSION = "1.0.0";

export type LiveProviderId = "sleeper" | "espn" | "mock-sleeper";

export type SyncStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

/** A pick observed on the provider. Player identity arrives as metadata —
 *  mapping to a local pool player happens in the Live Draft Engine. */
export interface LivePick {
  /** 1-based overall pick number on the provider draft. */
  overallPick: number;
  round: number;
  /** Provider's draft slot (1-based) that made the pick. */
  draftSlot: number;
  playerName: string;
  position: string;
  nflTeam: string;
  /** Provider-native player id (Sleeper player_id). */
  providerPlayerId: string;
  isKeeper: boolean;
  /** Display name of the manager who picked, when known. */
  pickedBy?: string;
}

export type LiveDraftEvent =
  | { type: "picks"; picks: LivePick[] }
  | { type: "status"; status: SyncStatus; detail?: string }
  | { type: "error"; message: string };

/** A league available for import after connecting an account. */
export interface LiveLeagueSummary {
  leagueId: string;
  name: string;
  season: string;
  totalRosters: number;
  draftId: string | null;
  /** Provider draft status, e.g. pre_draft | drafting | complete. */
  draftStatus: string | null;
  avatarUrl?: string;
}

/** Everything imported from the provider league needed to build a local
 *  league + draft setup. */
export interface LiveLeagueImport {
  leagueId: string;
  draftId: string;
  name: string;
  size: number;
  scoring: "Standard" | "Half PPR" | "Full PPR";
  rosterSlots: {
    qbSlots: number;
    rbSlots: number;
    wrSlots: number;
    teSlots: number;
    flexSlots: number;
    superflex: boolean;
    kSlots: number;
    defSlots: number;
    benchSpots: number;
  };
  scoringSettings: {
    passingTds: number;
    passingYards: number;
    rushYards: number;
    receivingYards: number;
    receptionPoints: number;
    rushingTds: number;
    receivingTds: number;
    interceptions: number;
    fumblesLost: number;
    tePremium: boolean;
    tePremiumBonus: number;
  };
  /** Team display names indexed by draft slot (1-based order). */
  teamNames: string[];
  /** Manager display names aligned with teamNames. */
  managerNames: (string | null)[];
  /** Draft slot (1-based) of the connected user, if determinable. */
  userDraftSlot: number | null;
  /** Keepers already locked on the provider draft. */
  keepers: LivePick[];
  /** Total rounds on the provider draft. */
  rounds: number;
}

export interface LiveDraftProvider {
  readonly id: LiveProviderId;
  readonly label: string;
  /** Resolve an account (e.g. Sleeper username) and cache its identity. */
  connect(account: string): Promise<void>;
  disconnect(): void;
  /** Leagues (current season) for the connected account. */
  fetchLeagues(): Promise<LiveLeagueSummary[]>;
  /** Full import payload for one league. */
  fetchLeague(leagueId: string): Promise<LiveLeagueImport>;
  /** Current full pick list for a draft (idempotent snapshot). */
  fetchDraft(draftId: string): Promise<LivePick[]>;
  /** Start push/poll updates for a draft. Returns unsubscribe. Events may
   *  arrive late, duplicated, or out of order — consumers must dedupe. */
  subscribe(draftId: string, onEvent: (event: LiveDraftEvent) => void): () => void;
}

export interface LiveConflict {
  overallPick: number;
  localPlayerName: string;
  providerPlayerName: string;
}
