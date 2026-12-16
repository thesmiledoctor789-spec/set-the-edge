// Read-only views over sibling Set the Edge apps' localStorage (same origin).
//
// These readers are intentionally defensive: they parse the *persisted*
// shapes owned by the redraft and record-predictor artifacts and must never
// throw — any malformed record is simply skipped. Keep them in sync with:
//   - artifacts/redraft/src/lib/league/leagueStore.ts      (draftiqu.leagues.v2)
//   - artifacts/redraft/src/lib/profile/draftProfileStore.ts (draftiqu.draftProfiles.v2)
//   - artifacts/record-predictor/src/hooks/use-picks.tsx   (draftiqu_season_picks)

// ── Redraft: saved leagues ──────────────────────────────────────────────────────

export interface RedraftLeagueSummary {
  id: string;
  name: string;
  size: number | null;
  scoring: string | null;
  updatedAt: string | null;
  /** Linked platform, if the league was imported. */
  linkedProvider: "sleeper" | "espn" | null;
  /** True when a serialized in-progress draft snapshot exists. */
  draftInProgress: boolean;
}

export function readRedraftLeagues(): RedraftLeagueSummary[] {
  try {
    const raw = localStorage.getItem("draftiqu.leagues.v2");
    if (!raw) return [];
    const lib = JSON.parse(raw) as { leagues?: unknown[] };
    if (!Array.isArray(lib.leagues)) return [];
    const out: RedraftLeagueSummary[] = [];
    for (const item of lib.leagues) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, any>;
      if (typeof o.id !== "string") continue;
      const league = (o.league ?? {}) as Record<string, any>;
      out.push({
        id: o.id,
        name: typeof league.name === "string" && league.name ? league.name : "(unnamed league)",
        size: typeof league.size === "number" ? league.size : null,
        scoring: typeof league.scoring === "string" ? league.scoring : null,
        updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : null,
        linkedProvider: o.link?.provider === "sleeper" || o.link?.provider === "espn" ? o.link.provider : null,
        draftInProgress: o.draft != null,
      });
    }
    return out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  } catch {
    return [];
  }
}

// ── Redraft: draft profiles ─────────────────────────────────────────────────────

export interface RedraftProfileSummary {
  /** League id (or "default") this profile belongs to. */
  leagueId: string;
  playersWithPrefs: number;
  favorites: number;
  fades: number;
  projectionOverrides: number;
  hasCustomRankings: boolean;
}

export interface RedraftTemplateSummary {
  id: string;
  name: string;
  savedAt: string | null;
}

export function readRedraftProfiles(): {
  profiles: RedraftProfileSummary[];
  templates: RedraftTemplateSummary[];
} {
  try {
    const raw = localStorage.getItem("draftiqu.draftProfiles.v2");
    if (!raw) return { profiles: [], templates: [] };
    const lib = JSON.parse(raw) as { byLeague?: Record<string, any>; saved?: Record<string, any> };

    const profiles: RedraftProfileSummary[] = [];
    for (const [leagueId, profile] of Object.entries(lib.byLeague ?? {})) {
      if (!profile || typeof profile !== "object") continue;
      const players = (profile.players ?? {}) as Record<string, any>;
      const prefs = Object.values(players).filter((p) => p && typeof p === "object");
      const summary: RedraftProfileSummary = {
        leagueId,
        playersWithPrefs: prefs.length,
        favorites: prefs.filter((p) => p.favorite === true).length,
        fades: prefs.filter((p) => p.fade === true).length,
        projectionOverrides: prefs.filter((p) => typeof p.projectionPoints === "number").length,
        hasCustomRankings: Array.isArray(profile.rankings) && profile.rankings.length > 0,
      };
      if (
        summary.playersWithPrefs > 0 ||
        summary.hasCustomRankings
      ) {
        profiles.push(summary);
      }
    }

    const templates: RedraftTemplateSummary[] = [];
    for (const t of Object.values(lib.saved ?? {})) {
      if (!t || typeof t !== "object" || typeof t.id !== "string") continue;
      templates.push({
        id: t.id,
        name: typeof t.name === "string" && t.name ? t.name : "(unnamed template)",
        savedAt: typeof t.savedAt === "string" ? t.savedAt : null,
      });
    }
    templates.sort((a, b) => (b.savedAt ?? "").localeCompare(a.savedAt ?? ""));

    return { profiles, templates };
  } catch {
    return { profiles: [], templates: [] };
  }
}

// ── Redraft: archived drafts ────────────────────────────────────────────────────
// Keep in sync with artifacts/redraft/src/lib/archive/draftArchiveStore.ts
// (draftiqu.draftArchive.v1).

export interface RedraftArchivedDraftSummary {
  id: string;
  name: string;
  source: "sleeper-mock" | "mock" | "league";
  createdAt: string | null;
  size: number | null;
  scoring: string | null;
  pickCount: number | null;
  totalPicks: number | null;
  complete: boolean;
}

export function readRedraftArchivedDrafts(): RedraftArchivedDraftSummary[] {
  try {
    const raw = localStorage.getItem("draftiqu.draftArchive.v1");
    if (!raw) return [];
    const lib = JSON.parse(raw) as { drafts?: unknown[] };
    if (!Array.isArray(lib.drafts)) return [];
    const out: RedraftArchivedDraftSummary[] = [];
    for (const item of lib.drafts) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, any>;
      if (typeof o.id !== "string") continue;
      out.push({
        id: o.id,
        name: typeof o.name === "string" && o.name ? o.name : "Archived Draft",
        source:
          o.source === "sleeper-mock" || o.source === "mock" ? o.source : "league",
        createdAt: typeof o.createdAt === "string" ? o.createdAt : null,
        size: typeof o.size === "number" ? o.size : null,
        scoring: typeof o.scoring === "string" ? o.scoring : null,
        pickCount: typeof o.pickCount === "number" ? o.pickCount : null,
        totalPicks: typeof o.totalPicks === "number" ? o.totalPicks : null,
        complete: o.complete === true,
      });
    }
    return out.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  } catch {
    return [];
  }
}

// ── Record predictor: season & playoff picks ────────────────────────────────────

export interface SeasonPredictionSummary {
  totalPicks: number;
  playoffPicks: number;
  /** Teams by number of games picked to win, descending. */
  predictedWins: Array<{ team: string; wins: number }>;
  /** Predicted Super Bowl winner if the final playoff pick is made. */
  championPick: string | null;
}

export function readSeasonPredictions(): SeasonPredictionSummary {
  const empty: SeasonPredictionSummary = {
    totalPicks: 0,
    playoffPicks: 0,
    predictedWins: [],
    championPick: null,
  };
  try {
    const picksRaw = localStorage.getItem("draftiqu_season_picks");
    const playoffRaw = localStorage.getItem("draftiqu_playoff_picks");
    const picks = picksRaw ? (JSON.parse(picksRaw) as Record<string, string>) : {};
    const playoff = playoffRaw ? (JSON.parse(playoffRaw) as Record<string, string>) : {};

    const winCounts = new Map<string, number>();
    let totalPicks = 0;
    for (const winner of Object.values(picks)) {
      if (typeof winner !== "string" || !winner) continue;
      totalPicks++;
      winCounts.set(winner, (winCounts.get(winner) ?? 0) + 1);
    }

    // Super Bowl matchup id convention in record-predictor is the final pick;
    // detect it by key containing "sb" (fallback: null).
    let championPick: string | null = null;
    for (const [id, winner] of Object.entries(playoff)) {
      if (/sb|super/i.test(id) && typeof winner === "string" && winner) {
        championPick = winner;
      }
    }

    return {
      totalPicks,
      playoffPicks: Object.values(playoff).filter((v) => typeof v === "string" && v).length,
      predictedWins: [...winCounts.entries()]
        .map(([team, wins]) => ({ team, wins }))
        .sort((a, b) => b.wins - a.wins),
      championPick,
    };
  } catch {
    return empty;
  }
}
