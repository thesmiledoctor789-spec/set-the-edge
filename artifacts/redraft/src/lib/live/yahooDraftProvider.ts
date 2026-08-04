// Yahoo live draft provider — via the api-server OAuth proxy (the user
// signs in with Yahoo, so public AND private leagues work).
//
// Same contract as Sleeper/ESPN: no recommendation logic; picks are folded
// into the Draft Engine by the Live Draft Engine.
import type {
  LiveDraftEvent,
  LiveDraftProvider,
  LiveLeagueImport,
  LiveLeagueSummary,
  LivePick,
} from "./liveDraftModels";
import {
  yahooFetch,
  yahooStatus,
  yCol,
  yEnt,
  yList,
  yNum,
  yStr,
} from "./yahooApi";

const POLL_INTERVAL_MS = 3000;

/** Yahoo stat_id → meaning (points-per-unit modifiers). */
const STAT = {
  passYds: 4,
  passTds: 5,
  interceptions: 6,
  rushYds: 9,
  rushTds: 10,
  receptions: 11,
  recYds: 12,
  recTds: 13,
  fumblesLost: 18,
} as const;

interface YahooPlayerLite {
  name: string;
  position: string;
  nflTeam: string;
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

interface DraftResultRaw {
  pick: number;
  round: number;
  teamKey: string;
  playerKey: string;
}

function parseDraftResults(data: unknown): DraftResultRaw[] {
  const league = (yEnt(data) as { fantasy_content?: unknown }).fantasy_content
    ? (yEnt((data as Record<string, unknown>).fantasy_content) as {
        league?: unknown;
      }).league
    : undefined;
  const merged = yEnt(league);
  return yCol(merged.draft_results, "draft_result")
    .map((raw) => {
      const r = yEnt(raw);
      return {
        pick: yNum(r.pick),
        round: yNum(r.round),
        teamKey: yStr(r.team_key),
        playerKey: yStr(r.player_key),
      };
    })
    .filter((r) => r.pick > 0 && r.playerKey !== "")
    .sort((a, b) => a.pick - b.pick);
}

export class YahooProvider implements LiveDraftProvider {
  readonly id = "yahoo" as const;
  readonly label = "Yahoo";
  private playerCache = new Map<string, YahooPlayerLite>();
  /** team_key → draft slot (1-based), learned from round-1 draft results. */
  private slotByTeamKey = new Map<string, number>();
  private teamNameByKey = new Map<string, string>();
  private leagueSize = 0;

  /** `account` is unused — identity comes from the Yahoo OAuth session. */
  async connect(_account: string): Promise<void> {
    const status = await yahooStatus();
    if (!status.configured) {
      throw new Error("Yahoo integration is not configured on this server.");
    }
    if (!status.authorized) {
      throw new Error("Sign in with Yahoo first.");
    }
  }

  disconnect(): void {
    this.playerCache.clear();
    this.slotByTeamKey.clear();
    this.teamNameByKey.clear();
  }

  async fetchLeagues(): Promise<LiveLeagueSummary[]> {
    const data = yEnt(
      await yahooFetch("users;use_login=1/games;game_keys=nfl/leagues"),
    );
    const users = (yEnt(data.fantasy_content) as { users?: unknown }).users;
    const summaries: LiveLeagueSummary[] = [];
    for (const user of yCol(users, "user")) {
      const games = yEnt(user).games;
      for (const game of yCol(games, "game")) {
        const leagues = yEnt(game).leagues;
        for (const raw of yCol(leagues, "league")) {
          const l = yEnt(raw);
          summaries.push({
            leagueId: yStr(l.league_key),
            name: yStr(l.name) || `Yahoo League ${yStr(l.league_key)}`,
            season: yStr(l.season),
            totalRosters: yNum(l.num_teams),
            draftId: yStr(l.league_key),
            draftStatus: yStr(l.draft_status) || null,
          });
        }
      }
    }
    return summaries;
  }

  async fetchLeague(leagueId: string): Promise<LiveLeagueImport> {
    const [settingsData, teamsData] = await Promise.all([
      yahooFetch(`league/${leagueId}/settings`),
      yahooFetch(`league/${leagueId}/teams`),
    ]);
    const leagueMeta = yEnt(
      (yEnt((settingsData as Record<string, unknown>).fantasy_content) as {
        league?: unknown;
      }).league,
    );
    const settings = yEnt(leagueMeta.settings);

    // Roster positions (array OR numeric-keyed collection — yList handles both).
    const positions = yList(settings.roster_positions, "roster_position").map(
      (rp) => {
        const p = yEnt(rp);
        return { position: yStr(p.position), count: yNum(p.count) };
      },
    );
    if (positions.length === 0) {
      throw new Error(
        "Couldn't read this Yahoo league's roster settings — please try again or use manual setup.",
      );
    }
    const count = (pos: string) =>
      positions.find((p) => p.position === pos)?.count ?? 0;

    // The draft pool models QB/RB/WR/TE only — refuse K/DEF drafting leagues
    // so live pick sequencing can't fall out of step.
    if (count("K") > 0 || count("DEF") > 0 || count("D") > 0) {
      throw new Error(
        "This Yahoo league drafts K or DEF slots, which DraftIQu doesn't support yet — live sync would fall out of step. Use manual setup for now.",
      );
    }

    // Scoring modifiers: value = points per unit (e.g. 0.04 per pass yard).
    const modifiers = new Map<number, number>();
    const statMods = yEnt(settings.stat_modifiers);
    for (const raw of yList(statMods.stats, "stat")) {
      const s = yEnt(raw);
      modifiers.set(yNum(s.stat_id), yNum(s.value));
    }
    const pts = (id: number, fallback: number) => modifiers.get(id) ?? fallback;
    /** Yards-per-point from points-per-yard; explicit 0 = category disabled. */
    const perYard = (id: number, fallback: number) => {
      const v = modifiers.get(id);
      if (v === undefined) return fallback;
      return v > 0 ? Math.round(1 / v) : 0;
    };

    // Teams — Yahoo team entities carry is_owned_by_current_login.
    const teamsMerged = yEnt(
      (yEnt((teamsData as Record<string, unknown>).fantasy_content) as {
        league?: unknown;
      }).league,
    );
    const teams = yCol(teamsMerged.teams, "team").map((raw) => {
      const t = yEnt(raw);
      return {
        key: yStr(t.team_key),
        id: yNum(t.team_id),
        name: yStr(t.name) || `Team ${yStr(t.team_id)}`,
        isUser: yNum(t.is_owned_by_current_login) === 1,
      };
    });
    const size = nearestLeagueSize(yNum(leagueMeta.num_teams) || teams.length);
    this.leagueSize = size;
    this.teamNameByKey = new Map(teams.map((t) => [t.key, t.name]));

    // Draft order: round-1 draft results give team_key per slot. Yahoo does
    // NOT expose the order before the draft starts, so pre-draft we list
    // teams in Yahoo's team-id order and leave userDraftSlot null — the user
    // confirms their slot in draft setup (same as ESPN). Guessing a slot
    // here would bake a wrong order into the local draft.
    await this.fetchDraft(leagueId); // learns slotByTeamKey from round 1
    const orderKnown = this.slotByTeamKey.size > 0;
    const teamKeyBySlot = new Map<number, string>();
    if (orderKnown) {
      for (const [key, slot] of this.slotByTeamKey) teamKeyBySlot.set(slot, key);
    } else {
      [...teams]
        .sort((a, b) => a.id - b.id)
        .forEach((t, i) => teamKeyBySlot.set(i + 1, t.key));
    }
    const teamNames: string[] = [];
    const managerNames: (string | null)[] = [];
    let userDraftSlot: number | null = null;
    for (let slot = 1; slot <= size; slot++) {
      const key = teamKeyBySlot.get(slot);
      const team = teams.find((t) => t.key === key);
      teamNames.push(team?.name ?? `Team ${slot}`);
      managerNames.push(null);
      if (orderKnown && team?.isUser) userDraftSlot = slot;
    }

    const receptionPoints = pts(STAT.receptions, 0);
    // Every non-IR roster spot is drafted on Yahoo.
    const rounds = positions.reduce(
      (sum, p) => (p.position === "IR" ? sum : sum + p.count),
      0,
    );

    return {
      leagueId,
      draftId: leagueId,
      name: yStr(leagueMeta.name) || `Yahoo League ${leagueId}`,
      size,
      scoring: scoringFromReceptions(receptionPoints),
      rosterSlots: {
        qbSlots: count("QB"),
        rbSlots: count("RB"),
        wrSlots: count("WR"),
        teSlots: count("TE"),
        flexSlots: count("W/R/T") + count("W/R") + count("W/T") + count("R/T"),
        superflex: count("Q/W/R/T") > 0,
        benchSpots: count("BN"),
      },
      scoringSettings: {
        passingTds: pts(STAT.passTds, 4),
        passingYards: perYard(STAT.passYds, 25),
        rushYards: perYard(STAT.rushYds, 10),
        receivingYards: perYard(STAT.recYds, 10),
        receptionPoints,
        rushingTds: pts(STAT.rushTds, 6),
        receivingTds: pts(STAT.recTds, 6),
        interceptions: pts(STAT.interceptions, -1),
        fumblesLost: pts(STAT.fumblesLost, -2),
        tePremium: false,
        tePremiumBonus: 0,
      },
      teamNames,
      managerNames,
      userDraftSlot,
      // Yahoo draft results carry no keeper flag — keepers import as normal
      // picks once the draft syncs.
      keepers: [],
      rounds: rounds > 0 ? rounds : 15,
    };
  }

  /** Resolve player identities for unseen player_keys (batches of 25). */
  private async resolvePlayers(leagueId: string, keys: string[]): Promise<void> {
    const missing = [...new Set(keys)].filter((k) => !this.playerCache.has(k));
    for (let i = 0; i < missing.length; i += 25) {
      const batch = missing.slice(i, i + 25);
      const data = await yahooFetch(
        `league/${leagueId}/players;player_keys=${batch.join(",")}`,
      );
      const merged = yEnt(
        (yEnt((data as Record<string, unknown>).fantasy_content) as {
          league?: unknown;
        }).league,
      );
      for (const raw of yCol(merged.players, "player")) {
        const p = yEnt(raw);
        const key = yStr(p.player_key);
        if (!key) continue;
        this.playerCache.set(key, {
          name: yStr(yEnt(p.name).full),
          position: yStr(p.display_position).split(",")[0] ?? "",
          nflTeam: yStr(p.editorial_team_abbr).toUpperCase(),
        });
      }
    }
  }

  async fetchDraft(draftId: string): Promise<LivePick[]> {
    const results = parseDraftResults(
      await yahooFetch(`league/${draftId}/draftresults`),
    );

    // Learn the true draft order from round 1.
    for (const r of results) {
      if (r.round === 1) {
        const size = Math.max(this.leagueSize, 1);
        this.slotByTeamKey.set(r.teamKey, ((r.pick - 1) % size) + 1);
      }
    }

    await this.resolvePlayers(draftId, results.map((r) => r.playerKey));

    return results.map((r) => {
      const player = this.playerCache.get(r.playerKey);
      const size = Math.max(this.leagueSize, 1);
      let draftSlot = this.slotByTeamKey.get(r.teamKey);
      if (!draftSlot) {
        // Snake fallback (reversed in even rounds).
        const idx = (r.pick - 1) % size;
        draftSlot = r.round % 2 === 0 ? size - idx : idx + 1;
      }
      return {
        overallPick: r.pick,
        round: r.round,
        draftSlot,
        playerName: player?.name ?? `Yahoo player ${r.playerKey}`,
        position: player?.position ?? "",
        nflTeam: player?.nflTeam ?? "",
        providerPlayerId: r.playerKey,
        isKeeper: false,
        pickedBy: this.teamNameByKey.get(r.teamKey),
      };
    });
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
