// ESPN live draft provider — public leagues via ESPN's fantasy v3 API.
//
// ESPN's read API is CORS-enabled, so public leagues work straight from the
// browser with a league ID (no account/auth). Private leagues require the
// espn_s2/SWID cookies, which a third-party web app cannot send — connect
// surfaces a clear error in that case.
//
// Same contract as SleeperProvider: no recommendation logic, events are
// folded into the Draft Engine by the Live Draft Engine.
import type {
  LiveDraftEvent,
  LiveDraftProvider,
  LiveLeagueImport,
  LiveLeagueSummary,
  LivePick,
} from "./liveDraftModels";

const ESPN_API =
  "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";
const POLL_INTERVAL_MS = 3000;

export const ESPN_POSITION_BY_ID: Record<number, string> = {
  1: "QB",
  2: "RB",
  3: "WR",
  4: "TE",
  5: "K",
  16: "D/ST",
};

/** ESPN proTeamId → NFL abbreviation (0 = free agent). */
const PRO_TEAMS: Record<number, string> = {
  1: "ATL", 2: "BUF", 3: "CHI", 4: "CIN", 5: "CLE", 6: "DAL", 7: "DEN",
  8: "DET", 9: "GB", 10: "TEN", 11: "IND", 12: "KC", 13: "LV", 14: "LAR",
  15: "MIA", 16: "MIN", 17: "NE", 18: "NO", 19: "NYG", 20: "NYJ",
  21: "PHI", 22: "ARI", 23: "PIT", 24: "LAC", 25: "SF", 26: "SEA",
  27: "TB", 28: "WSH", 29: "CAR", 30: "JAX", 33: "BAL", 34: "HOU",
};

/** Accept a raw league ID or any ESPN league URL containing leagueId=. */
export function parseEspnLeagueId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/leagueId=(\d+)/i);
  return match ? match[1] : null;
}

interface EspnScoringItem {
  statId: number;
  points: number;
}

interface EspnLeagueResponse {
  id: number;
  seasonId: number;
  settings?: {
    name?: string;
    size?: number;
    draftSettings?: { pickOrder?: number[] };
    rosterSettings?: { lineupSlotCounts?: Record<string, number> };
    scoringSettings?: { scoringItems?: EspnScoringItem[] };
  };
  teams?: { id: number; name?: string; location?: string; nickname?: string }[];
  draftDetail?: {
    drafted?: boolean;
    inProgress?: boolean;
    picks?: {
      overallPickNumber: number;
      roundId: number;
      playerId: number;
      teamId: number;
      keeper?: boolean;
      reservedForKeeper?: boolean;
    }[];
  };
}

interface EspnPlayerLite {
  id: number;
  fullName?: string;
  defaultPositionId?: number;
  proTeamId?: number;
}

function nearestLeagueSize(n: number): number {
  const sizes = [8, 10, 12, 14, 16];
  return sizes.reduce((best, s) =>
    Math.abs(s - n) < Math.abs(best - n) ? s : best,
  );
}

function scoringFromReceptions(rec: number): LiveLeagueImport["scoring"] {
  if (rec >= 0.75) return "Full PPR";
  if (rec >= 0.25) return "Half PPR";
  return "Standard";
}

async function espnGet<T>(
  path: string,
  headers?: Record<string, string>,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${ESPN_API}${path}`, headers ? { headers } : undefined);
  } catch {
    // Network/CORS failure (ESPN drops CORS headers on some error paths).
    throw new Error(
      "Couldn't reach ESPN for that league ID. Double-check the ID from your league URL and try again.",
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      "This ESPN league is private. Only public leagues can be linked. " +
        "Ask your league manager to set viewability to Public, or use manual setup.",
    );
  }
  if (res.status === 404) throw new Error("ESPN league not found");
  if (!res.ok) throw new Error(`ESPN API ${res.status} on ${path}`);
  return (await res.json()) as T;
}

export class EspnProvider implements LiveDraftProvider {
  readonly id = "espn" as const;
  readonly label = "ESPN";
  private season = new Date().getFullYear().toString();
  private leagueId: string | null = null;
  private league: EspnLeagueResponse | null = null;
  private playersById: Map<number, EspnPlayerLite> | null = null;

  /** `account` is the ESPN league ID (or league URL). */
  async connect(account: string): Promise<void> {
    const leagueId = parseEspnLeagueId(account);
    if (!leagueId) {
      throw new Error(
        "Enter your ESPN league ID (the number in your league URL after leagueId=).",
      );
    }
    this.league = await espnGet<EspnLeagueResponse>(
      `/seasons/${this.season}/segments/0/leagues/${leagueId}?view=mSettings&view=mTeam&view=mDraftDetail`,
    );
    this.leagueId = leagueId;
  }

  disconnect(): void {
    this.leagueId = null;
    this.league = null;
    this.playersById = null;
  }

  async fetchLeagues(): Promise<LiveLeagueSummary[]> {
    if (!this.league || !this.leagueId) throw new Error("Not connected to ESPN");
    const d = this.league.draftDetail;
    return [
      {
        leagueId: this.leagueId,
        name: this.league.settings?.name ?? `ESPN League ${this.leagueId}`,
        season: this.season,
        totalRosters: this.league.settings?.size ?? 0,
        draftId: this.leagueId,
        draftStatus: d?.drafted
          ? "complete"
          : d?.inProgress
            ? "drafting"
            : "pre_draft",
      },
    ];
  }

  /** Player id → identity map, loaded once (ESPN picks carry only ids). */
  private async playerMap(): Promise<Map<number, EspnPlayerLite>> {
    if (this.playersById) return this.playersById;
    // The filter header is required — without it ESPN returns only a
    // 50-player teaser list.
    const players = await espnGet<EspnPlayerLite[]>(
      `/seasons/${this.season}/players?scoringPeriodId=0&view=players_wl`,
      { "x-fantasy-filter": JSON.stringify({ filterActive: { value: true } }) },
    );
    this.playersById = new Map(players.map((p) => [p.id, p]));
    return this.playersById;
  }

  private pickOrder(): number[] {
    return this.league?.settings?.draftSettings?.pickOrder ?? [];
  }

  async fetchLeague(leagueId: string): Promise<LiveLeagueImport> {
    if (!this.league || this.leagueId !== leagueId) {
      await this.connect(leagueId);
    }
    const league = this.league!;
    const settings = league.settings ?? {};
    const slots = settings.rosterSettings?.lineupSlotCounts ?? {};
    const count = (id: number) => slots[String(id)] ?? 0;
    const items = settings.scoringSettings?.scoringItems ?? [];
    const pts = (statId: number, fallback: number) =>
      items.find((i) => i.statId === statId)?.points ?? fallback;
    /** Yards-per-point from points-per-yard. An EXPLICIT zero (category
     *  disabled) maps to 0 (our scorer treats 0 as "scores nothing");
     *  only a missing item uses the standard fallback. */
    const perYard = (statId: number, fallback: number) => {
      const item = items.find((i) => i.statId === statId);
      if (!item) return fallback;
      return item.points > 0 ? Math.round(1 / item.points) : 0;
    };

    const size = nearestLeagueSize(settings.size ?? 12);
    const order = this.pickOrder();
    const teamNames: string[] = [];
    for (let slot = 1; slot <= size; slot++) {
      const teamId = order[slot - 1];
      const team = (league.teams ?? []).find((t) => t.id === teamId);
      const name =
        team?.name ??
        [team?.location, team?.nickname].filter(Boolean).join(" ").trim();
      teamNames.push(name || `Team ${slot}`);
    }

    // The draft pool models QB/RB/WR/TE only. A league drafting K or D/ST
    // would desync live pick sequencing (their picks can't be applied), so
    // refuse the import up front rather than half-working.
    if (count(17) > 0 || count(16) > 0) {
      throw new Error(
        "This ESPN league drafts K or D/ST slots, which DraftIQu doesn't support yet, so live sync would fall out of step. Use manual setup for now.",
      );
    }

    const receptionPoints = pts(53, 0);
    const allPicks = await this.fetchDraft(leagueId);

    return {
      leagueId,
      draftId: leagueId,
      name: settings.name ?? `ESPN League ${leagueId}`,
      size,
      scoring: scoringFromReceptions(receptionPoints),
      rosterSlots: {
        qbSlots: count(0),
        rbSlots: count(2),
        wrSlots: count(4),
        teSlots: count(6),
        // FLEX (RB/WR/TE) + RB/WR + WR/TE combo slots.
        flexSlots: count(23) + count(3) + count(5),
        superflex: count(7) > 0, // OP slot
        benchSpots: count(20),
      },
      scoringSettings: {
        passingTds: pts(4, 4),
        passingYards: perYard(3, 25),
        rushYards: perYard(24, 10),
        receivingYards: perYard(42, 10),
        receptionPoints,
        rushingTds: pts(25, 6),
        receivingTds: pts(43, 6),
        interceptions: pts(20, -2),
        fumblesLost: pts(72, -2),
        tePremium: false,
        tePremiumBonus: 0,
      },
      teamNames,
      managerNames: teamNames.map(() => null),
      // ESPN's public read API carries no viewer identity — the user picks
      // their slot in draft setup.
      userDraftSlot: null,
      keepers: allPicks.filter((p) => p.isKeeper),
      rounds: Object.entries(slots).reduce(
        (sum, [id, n]) => (id === "21" ? sum : sum + n), // exclude IR
        0,
      ),
    };
  }

  async fetchDraft(draftId: string): Promise<LivePick[]> {
    const [league, players] = await Promise.all([
      espnGet<EspnLeagueResponse>(
        `/seasons/${this.season}/segments/0/leagues/${draftId}?view=mDraftDetail&view=mSettings`,
      ),
      this.playerMap(),
    ]);
    // Keep pick order fresh for slot mapping.
    if (this.leagueId === draftId && league.settings?.draftSettings) {
      this.league = { ...this.league, ...league } as EspnLeagueResponse;
    }
    const order =
      league.settings?.draftSettings?.pickOrder ?? this.pickOrder();
    const size = league.settings?.size ?? order.length ?? 0;

    return (league.draftDetail?.picks ?? [])
      .filter((p) => p.playerId > 0)
      .map((p) => {
        const player = players.get(p.playerId);
        const orderIdx = order.indexOf(p.teamId);
        let draftSlot: number;
        if (orderIdx >= 0) {
          draftSlot = orderIdx + 1;
        } else {
          // Fallback: derive slot from snake position (reversed in even rounds).
          const n = Math.max(size, 1);
          const round =
            p.roundId > 0 ? p.roundId : Math.ceil(p.overallPickNumber / n);
          const idx = (p.overallPickNumber - 1) % n;
          draftSlot = round % 2 === 0 ? n - idx : idx + 1;
        }
        return {
          overallPick: p.overallPickNumber,
          round: p.roundId,
          draftSlot,
          playerName: player?.fullName ?? `ESPN player ${p.playerId}`,
          position:
            ESPN_POSITION_BY_ID[player?.defaultPositionId ?? 0] ?? "",
          nflTeam: PRO_TEAMS[player?.proTeamId ?? 0] ?? "",
          providerPlayerId: String(p.playerId),
          isKeeper: p.keeper === true || p.reservedForKeeper === true,
        };
      })
      .sort((a, b) => a.overallPick - b.overallPick);
  }

  subscribe(
    draftId: string,
    onEvent: (event: LiveDraftEvent) => void,
  ): () => void {
    let stopped = false;
    let failures = 0;
    onEvent({ type: "status", status: "connecting" });

    const tick = async () => {
      if (stopped) return;
      try {
        const picks = await this.fetchDraft(draftId);
        if (stopped) return;
        failures = 0;
        onEvent({ type: "status", status: "connected" });
        onEvent({ type: "picks", picks });
      } catch (err) {
        if (stopped) return;
        failures += 1;
        onEvent({
          type: "status",
          status: failures >= 3 ? "disconnected" : "reconnecting",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      if (!stopped) {
        const delay = Math.min(POLL_INTERVAL_MS * Math.max(1, failures), 15000);
        timer = window.setTimeout(tick, delay);
      }
    };
    let timer = window.setTimeout(tick, 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }
}
