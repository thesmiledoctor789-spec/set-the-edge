// Saved Leagues v1 — persistent league library.
//
// Users can keep multiple leagues; each saved league owns its own Draft
// Profile (see draftProfileStore, keyed by league id). The "active" league
// is the one currently being set up / drafted / profile-edited.
import { useSyncExternalStore } from "react";
import { leagueFormSchema, type League } from "@/lib/league";
import { createLocalStore } from "@/lib/storage/localStore";

const LEAGUES_KEY = "draftiqu.leagues.v1";
const ACTIVE_LEAGUE_KEY = "draftiqu.activeLeague.v1";

export interface SavedLeague {
  id: string;
  league: League;
  createdAt: string;
  updatedAt: string;
}

interface LeagueLibrary {
  version: 1;
  leagues: SavedLeague[];
}

function newId(): string {
  return `lg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const leaguesStore = createLocalStore<LeagueLibrary>(
  LEAGUES_KEY,
  () => ({ version: 1, leagues: [] }),
  (loaded) => {
    const leagues: SavedLeague[] = [];
    if (Array.isArray(loaded.leagues)) {
      for (const item of loaded.leagues) {
        if (!item || typeof item !== "object") continue;
        const parsed = leagueFormSchema.safeParse(item.league);
        if (!parsed.success || typeof item.id !== "string") continue;
        leagues.push({
          id: item.id,
          league: parsed.data,
          createdAt:
            typeof item.createdAt === "string"
              ? item.createdAt
              : new Date(0).toISOString(),
          updatedAt:
            typeof item.updatedAt === "string"
              ? item.updatedAt
              : new Date(0).toISOString(),
        });
      }
    }
    return { version: 1, leagues };
  },
);

const activeLeagueStore = createLocalStore<{ id: string | null }>(
  ACTIVE_LEAGUE_KEY,
  () => ({ id: null }),
  (loaded) => ({ id: typeof loaded.id === "string" ? loaded.id : null }),
);

export function listSavedLeagues(): SavedLeague[] {
  return leaguesStore.read().leagues;
}

export function getSavedLeague(id: string): SavedLeague | null {
  return leaguesStore.read().leagues.find((l) => l.id === id) ?? null;
}

/** Save a new league and make it active. Returns its id. */
export function saveLeague(league: League): string {
  const id = newId();
  const now = new Date().toISOString();
  const lib = leaguesStore.read();
  leaguesStore.write({
    ...lib,
    leagues: [...lib.leagues, { id, league, createdAt: now, updatedAt: now }],
  });
  setActiveLeagueId(id);
  return id;
}

export function updateSavedLeague(id: string, league: League): void {
  const lib = leaguesStore.read();
  leaguesStore.write({
    ...lib,
    leagues: lib.leagues.map((l) =>
      l.id === id ? { ...l, league, updatedAt: new Date().toISOString() } : l,
    ),
  });
}

export function deleteSavedLeague(id: string): void {
  const lib = leaguesStore.read();
  leaguesStore.write({
    ...lib,
    leagues: lib.leagues.filter((l) => l.id !== id),
  });
  if (activeLeagueStore.read().id === id) setActiveLeagueId(null);
}

export function getActiveLeagueId(): string | null {
  const id = activeLeagueStore.read().id;
  // Guard against a dangling reference to a deleted league.
  return id && getSavedLeague(id) ? id : null;
}

export function setActiveLeagueId(id: string | null): void {
  activeLeagueStore.write({ id });
}

/** Subscribe to anything that can change which league is active. */
export function subscribeActiveLeague(listener: () => void): () => void {
  const a = activeLeagueStore.subscribe(listener);
  const b = leaguesStore.subscribe(listener);
  return () => {
    a();
    b();
  };
}

export function useSavedLeagues(): SavedLeague[] {
  return useSyncExternalStore(
    leaguesStore.subscribe,
    () => leaguesStore.read().leagues,
  );
}

export function useActiveLeagueId(): string | null {
  return useSyncExternalStore(subscribeActiveLeague, getActiveLeagueId);
}
