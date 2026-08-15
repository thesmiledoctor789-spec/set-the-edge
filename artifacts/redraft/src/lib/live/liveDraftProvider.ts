// Live draft providers — Sleeper v1 plus a scripted mock for testing.
//
// The provider interface (see liveDraftModels) is platform-agnostic so ESPN
// and Yahoo can be added later without touching the rest of the app.
import type {
  LiveDraftEvent,
  LiveDraftProvider,
  LiveLeagueImport,
  LiveLeagueSummary,
  LivePick,
} from "./liveDraftModels";
import { PollScheduler, runPollingSubscription } from "./pollScheduler";

// ── Sleeper (public REST API, CORS-enabled, no auth) ───────────────────────────

const SLEEPER_API = "https://api.sleeper.app/v1";

async function sleeperGet<T>(path: string): Promise<T> {
  const res = await fetch(`${SLEEPER_API}${path}`);
  if (!res.ok) throw new Error(`Sleeper API ${res.status} on ${path}`);
  return (await res.json()) as T;
}

interface SleeperPickRaw {
  pick_no: number;
  round: number;
  draft_slot: number;
  player_id: string;
  is_keeper: boolean | null;
  picked_by: string;
  metadata?: {
    first_name?: string;
    last_name?: string;
    position?: string;
    team?: string;
  };
}

function mapSleeperPick(
  raw: SleeperPickRaw,
  managerNamesById: Map<string, string>,
): LivePick {
  return {
    overallPick: raw.pick_no,
    round: raw.round,
    draftSlot: raw.draft_slot,
    playerName: `${raw.metadata?.first_name ?? ""} ${raw.metadata?.last_name ?? ""}`.trim(),
    position: raw.metadata?.position ?? "",
    nflTeam: raw.metadata?.team ?? "",
    providerPlayerId: raw.player_id,
    isKeeper: raw.is_keeper === true,
    pickedBy: managerNamesById.get(raw.picked_by),
  };
}

function scoringFromSettings(rec: number): LiveLeagueImport["scoring"] {
  if (rec >= 0.75) return "Full PPR";
  if (rec >= 0.25) return "Half PPR";
  return "Standard";
}

/** Closest legal league size for our schema (8/10/12/14/16). */
function nearestLeagueSize(n: number): number {
  const sizes = [8, 10, 12, 14, 16];
  return sizes.reduce((best, s) =>
    Math.abs(s - n) < Math.abs(best - n) ? s : best,
  );
}

export class SleeperProvider implements LiveDraftProvider {
  readonly id = "sleeper" as const;
  readonly label = "Sleeper";
  private userId: string | null = null;
  private managerNames = new Map<string, string>();
  /** Total picks a completed draft will have (teams × rounds). Captured from
   *  the league import so polling can stop once the board is full — Sleeper
   *  keeps returning the same full snapshot forever otherwise. */
  protected expectedTotalPicks: number | null = null;

  /** True once the draft board is full (or Sleeper reports it complete). Used
   *  by the polling loop to stop cleanly at completion. */
  protected isDraftComplete(picks: LivePick[]): boolean {
    return (
      this.expectedTotalPicks !== null &&
      this.expectedTotalPicks > 0 &&
      picks.length >= this.expectedTotalPicks
    );
  }

  async connect(account: string): Promise<void> {
    const user = await sleeperGet<{ user_id: string } | null>(
      `/user/${encodeURIComponent(account.trim())}`,
    );
    if (!user?.user_id) throw new Error(`Sleeper user "${account}" not found`);
    this.userId = user.user_id;
  }

  disconnect(): void {
    this.userId = null;
    this.managerNames.clear();
  }

  async fetchLeagues(): Promise<LiveLeagueSummary[]> {
    if (!this.userId) throw new Error("Not connected to Sleeper");
    const season = new Date().getFullYear().toString();
    const leagues = await sleeperGet<
      { league_id: string; name: string; season: string; total_rosters: number; draft_id: string | null; status: string }[]
    >(`/user/${this.userId}/leagues/nfl/${season}`);
    const summaries = await Promise.all(
      (leagues ?? []).map(async (l) => {
        let draftStatus: string | null = null;
        if (l.draft_id) {
          try {
            const draft = await sleeperGet<{ status: string }>(
              `/draft/${l.draft_id}`,
            );
            draftStatus = draft.status;
          } catch {
            draftStatus = null;
          }
        }
        return {
          leagueId: l.league_id,
          name: l.name,
          season: l.season,
          totalRosters: l.total_rosters,
          draftId: l.draft_id,
          draftStatus,
        };
      }),
    );
    return summaries;
  }

  async fetchLeague(leagueId: string): Promise<LiveLeagueImport> {
    if (!this.userId) throw new Error("Not connected to Sleeper");
    const [league, users, drafts] = await Promise.all([
      sleeperGet<{
        name: string;
        total_rosters: number;
        roster_positions: string[];
        scoring_settings: Record<string, number>;
      }>(`/league/${leagueId}`),
      sleeperGet<
        { user_id: string; display_name: string; metadata?: { team_name?: string } }[]
      >(`/league/${leagueId}/users`),
      sleeperGet<
        {
          draft_id: string;
          status: string;
          draft_order: Record<string, number> | null;
          settings?: { rounds?: number };
        }[]
      >(`/league/${leagueId}/drafts`),
    ]);
    const draft = drafts?.[0];
    if (!draft) throw new Error("This league has no draft yet");

    for (const u of users ?? []) this.managerNames.set(u.user_id, u.display_name);

    const positions = league.roster_positions ?? [];
    const count = (p: string) => positions.filter((x) => x === p).length;
    const s = league.scoring_settings ?? {};
    const size = nearestLeagueSize(league.total_rosters);

    // Team names by draft slot; fall back to generic when order unknown.
    const teamNames: string[] = [];
    const managerNames: (string | null)[] = [];
    let userDraftSlot: number | null = null;
    const orderEntries = Object.entries(draft.draft_order ?? {});
    for (let slot = 1; slot <= size; slot++) {
      const entry = orderEntries.find(([, sl]) => sl === slot);
      const user = entry ? (users ?? []).find((u) => u.user_id === entry[0]) : undefined;
      teamNames.push(user?.metadata?.team_name || user?.display_name || `Team ${slot}`);
      managerNames.push(user?.display_name ?? null);
      if (entry && entry[0] === this.userId) userDraftSlot = slot;
    }

    const keepers = (await this.fetchDraft(draft.draft_id)).filter((p) => p.isKeeper);

    const rounds = draft.settings?.rounds ?? 15;
    // Remember the full-board size so polling can stop at completion.
    this.expectedTotalPicks = size * rounds;

    return {
      leagueId,
      draftId: draft.draft_id,
      name: league.name,
      size,
      scoring: scoringFromSettings(s.rec ?? 0),
      rosterSlots: {
        qbSlots: count("QB"),
        rbSlots: count("RB"),
        wrSlots: count("WR"),
        teSlots: count("TE"),
        flexSlots: count("FLEX") + count("WRRB_FLEX") + count("REC_FLEX"),
        superflex: count("SUPER_FLEX") > 0,
        // Sleeper uses "K" for kicker and "DEF" for team defense.
        kSlots: count("K"),
        defSlots: count("DEF"),
        benchSpots: count("BN"),
      },
      scoringSettings: {
        passingTds: s.pass_td ?? 4,
        // Explicit 0 = category disabled (our scorer treats 0 yards-per-point
        // as "scores nothing"); only a missing setting uses the fallback.
        passingYards:
          s.pass_yd === undefined ? 25 : s.pass_yd > 0 ? Math.round(1 / s.pass_yd) : 0,
        rushYards:
          s.rush_yd === undefined ? 10 : s.rush_yd > 0 ? Math.round(1 / s.rush_yd) : 0,
        receivingYards:
          s.rec_yd === undefined ? 10 : s.rec_yd > 0 ? Math.round(1 / s.rec_yd) : 0,
        receptionPoints: s.rec ?? 0,
        rushingTds: s.rush_td ?? 6,
        receivingTds: s.rec_td ?? 6,
        interceptions: s.pass_int ?? -2,
        fumblesLost: s.fum_lost ?? -2,
        tePremium: (s.bonus_rec_te ?? 0) > 0,
        tePremiumBonus: s.bonus_rec_te ?? 0,
      },
      teamNames,
      managerNames,
      userDraftSlot,
      keepers,
      rounds,
    };
  }

  async fetchDraft(draftId: string): Promise<LivePick[]> {
    const picks = await sleeperGet<SleeperPickRaw[]>(`/draft/${draftId}/picks`);
    return (picks ?? [])
      .map((p) => mapSleeperPick(p, this.managerNames))
      .sort((a, b) => a.overallPick - b.overallPick);
  }

  subscribe(draftId: string, onEvent: (event: LiveDraftEvent) => void): () => void {
    // Adaptive polling: fast (3s) while picks flow, easing to ~10s when idle,
    // linear error backoff to 15s (harder on 429), stop once the draft ends.
    return runPollingSubscription({
      onEvent,
      scheduler: new PollScheduler(),
      fetchPicks: () => this.fetchDraft(draftId),
      // Sleeper returns the same full snapshot forever after a draft ends;
      // stop once the board is full so we don't poll a finished draft.
      isComplete: (picks) => this.isDraftComplete(picks),
    });
  }
}

// ── Mock Sleeper (deterministic, for testing without a live draft) ─────────────
//
// Simulates real-world messiness: staggered picks, a dropped connection with
// reconnect, late (out-of-order) events, and duplicate events.

export interface MockScriptOptions {
  /** Full pick script in true order. */
  picks: LivePick[];
  league: LiveLeagueImport;
  /** ms between emitted picks. */
  intervalMs?: number;
  /** Zero-based indices after which the connection "drops" for a beat. */
  dropAfter?: number[];
  /** Zero-based pick indices delivered one event late (out of order). */
  lateIndices?: number[];
  /** Zero-based pick indices delivered twice. */
  duplicateIndices?: number[];
}

export class MockSleeperProvider implements LiveDraftProvider {
  readonly id = "mock-sleeper" as const;
  readonly label = "Sleeper (demo)";
  private script: MockScriptOptions;
  private emitted = 0;

  constructor(script: MockScriptOptions) {
    this.script = script;
  }

  async connect(): Promise<void> {
    /* demo account always connects */
  }

  disconnect(): void {
    this.emitted = 0;
  }

  async fetchLeagues(): Promise<LiveLeagueSummary[]> {
    const l = this.script.league;
    return [
      {
        leagueId: l.leagueId,
        name: l.name,
        season: new Date().getFullYear().toString(),
        totalRosters: l.size,
        draftId: l.draftId,
        draftStatus: "drafting",
      },
    ];
  }

  async fetchLeague(): Promise<LiveLeagueImport> {
    return this.script.league;
  }

  async fetchDraft(): Promise<LivePick[]> {
    return this.script.picks.slice(0, this.emitted);
  }

  subscribe(_draftId: string, onEvent: (event: LiveDraftEvent) => void): () => void {
    const {
      picks,
      intervalMs = 2500,
      dropAfter = [],
      lateIndices = [],
      duplicateIndices = [],
    } = this.script;
    let stopped = false;
    let index = this.emitted;
    let held: LivePick | null = null; // late-delivery buffer
    const timers: number[] = [];
    onEvent({ type: "status", status: "connecting" });
    const after = (ms: number, fn: () => void) => {
      timers.push(window.setTimeout(() => !stopped && fn(), ms));
    };
    after(400, () => onEvent({ type: "status", status: "connected" }));

    const step = () => {
      if (stopped || index >= picks.length) return;
      const i = index;
      const pick = picks[i];
      index += 1;
      this.emitted = index;

      const batch: LivePick[] = [];
      if (lateIndices.includes(i)) {
        held = pick; // deliver with the NEXT event instead
      } else {
        batch.push(pick);
        if (held) {
          batch.push(held); // late arrival, out of order
          held = null;
        }
        if (duplicateIndices.includes(i)) batch.push({ ...pick }); // duplicate
      }
      if (batch.length > 0) onEvent({ type: "picks", picks: batch });

      if (dropAfter.includes(i)) {
        onEvent({ type: "status", status: "reconnecting", detail: "Connection lost (demo)" });
        after(intervalMs * 1.6, () => {
          onEvent({ type: "status", status: "connected", detail: "Reconnected (demo)" });
          // On reconnect, re-send the full snapshot (dupes on purpose).
          onEvent({ type: "picks", picks: picks.slice(0, index) });
          after(intervalMs, step);
        });
      } else {
        after(intervalMs, step);
      }
    };
    after(intervalMs, step);
    return () => {
      stopped = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }
}

// ── Sleeper mock drafts (link a mock lobby directly by draft id) ───────────────

/** Extract a Sleeper draft id from a pasted link or bare id, else null.
 *  Accepts https://sleeper.com/draft/nfl/<id> (also sleeper.app) or a raw
 *  numeric id. */
export function parseSleeperDraftInput(input: string): string | null {
  const t = input.trim();
  const urlMatch = t.match(/sleeper\.(?:com|app)\/draft\/[a-z]+\/(\d+)/i);
  if (urlMatch) return urlMatch[1];
  if (/^\d{10,}$/.test(t)) return t;
  return null;
}

/** True when the pasted text looks like an ESPN link — ESPN mock drafts are
 *  not linkable (ESPN exposes no public mock-draft API). */
export function looksLikeEspnInput(input: string): boolean {
  return /espn\.com/i.test(input);
}

interface SleeperDraftRaw {
  draft_id: string;
  league_id: string | null;
  sport?: string;
  type?: string;
  status?: string;
  season?: string;
  settings?: {
    teams?: number;
    rounds?: number;
    slots_qb?: number;
    slots_rb?: number;
    slots_wr?: number;
    slots_te?: number;
    slots_flex?: number;
    slots_super_flex?: number;
    slots_bn?: number;
    slots_k?: number;
    slots_def?: number;
  };
  metadata?: { scoring_type?: string; name?: string };
}

function scoringFromMockType(t: string | undefined): LiveLeagueImport["scoring"] {
  const s = (t ?? "").toLowerCase();
  if (s.includes("half")) return "Half PPR";
  if (s.includes("ppr") || s.includes("2qb")) return "Full PPR";
  return "Standard";
}

/** Summary of a connected mock draft, for display before importing. */
export interface SleeperMockDraftInfo {
  draftId: string;
  name: string;
  status: string;
  teams: number;
  rounds: number;
  /** K/DST roster slots on the lobby — those picks can't sync into our
   *  QB/RB/WR/TE pool, so sync pauses when one is on the clock. */
  kDefSlots: number;
}

/** Sleeper mock-draft provider: connects straight to a draft id (no
 *  username/league required — mock lobbies have no league). Pick polling and
 *  subscription behavior are inherited from SleeperProvider. */
export class SleeperMockDraftProvider extends SleeperProvider {
  private draftRaw: SleeperDraftRaw | null = null;

  override async connect(draftLinkOrId: string): Promise<void> {
    const draftId = parseSleeperDraftInput(draftLinkOrId);
    if (!draftId)
      throw new Error(
        "That doesn't look like a Sleeper draft link. Paste a link like sleeper.com/draft/nfl/123…",
      );
    const raw = await sleeperGet<SleeperDraftRaw | null>(`/draft/${draftId}`);
    if (!raw?.draft_id) throw new Error("No Sleeper draft found for that link.");
    if (raw.sport && raw.sport !== "nfl")
      throw new Error("Only NFL drafts are supported.");
    this.draftRaw = raw;
  }

  override disconnect(): void {
    this.draftRaw = null;
    super.disconnect();
  }

  info(): SleeperMockDraftInfo | null {
    const raw = this.draftRaw;
    if (!raw) return null;
    const st = raw.settings ?? {};
    return {
      draftId: raw.draft_id,
      name: raw.metadata?.name?.trim() || "Sleeper Mock Draft",
      status: raw.status ?? "unknown",
      teams: st.teams ?? 12,
      rounds: st.rounds ?? 15,
      kDefSlots: (st.slots_k ?? 0) + (st.slots_def ?? 0),
    };
  }

  override async fetchLeagues(): Promise<LiveLeagueSummary[]> {
    const info = this.info();
    if (!info || !this.draftRaw) throw new Error("Not connected to a Sleeper draft");
    return [
      {
        leagueId: this.draftRaw.league_id ?? `mock:${info.draftId}`,
        name: info.name,
        season: this.draftRaw.season ?? new Date().getFullYear().toString(),
        totalRosters: info.teams,
        draftId: info.draftId,
        draftStatus: info.status,
      },
    ];
  }

  override async fetchLeague(_leagueId: string): Promise<LiveLeagueImport> {
    const raw = this.draftRaw;
    if (!raw) throw new Error("Not connected to a Sleeper draft");
    const st = raw.settings ?? {};
    const size = nearestLeagueSize(st.teams ?? 12);
    const scoring = scoringFromMockType(raw.metadata?.scoring_type);
    const receptionPoints =
      scoring === "Full PPR" ? 1 : scoring === "Half PPR" ? 0.5 : 0;
    const rounds = st.rounds ?? 15;
    // Full-board size so polling stops when the mock draft finishes.
    this.expectedTotalPicks = size * rounds;
    return {
      leagueId: raw.league_id ?? `mock:${raw.draft_id}`,
      draftId: raw.draft_id,
      name: raw.metadata?.name?.trim() || "Sleeper Mock Draft",
      size,
      scoring,
      rosterSlots: {
        qbSlots: st.slots_qb ?? 1,
        rbSlots: st.slots_rb ?? 2,
        wrSlots: st.slots_wr ?? 2,
        teSlots: st.slots_te ?? 1,
        flexSlots: st.slots_flex ?? 1,
        superflex: (st.slots_super_flex ?? 0) > 0,
        kSlots: st.slots_k ?? 0,
        defSlots: st.slots_def ?? 0,
        benchSpots: st.slots_bn ?? 6,
      },
      // Mock lobbies expose no scoring detail beyond the type — use our
      // standard defaults with the reception value the type implies.
      scoringSettings: {
        passingTds: 4,
        passingYards: 25,
        rushYards: 10,
        receivingYards: 10,
        receptionPoints,
        rushingTds: 6,
        receivingTds: 6,
        interceptions: -2,
        fumblesLost: -2,
        tePremium: false,
        tePremiumBonus: 0,
      },
      // Mock lobbies have anonymous/rotating participants — generic names.
      teamNames: Array.from({ length: size }, (_, i) => `Team ${i + 1}`),
      managerNames: Array.from({ length: size }, () => null),
      userDraftSlot: null,
      keepers: [],
      rounds,
    };
  }
}
