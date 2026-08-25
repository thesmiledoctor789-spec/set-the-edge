// Saved Leagues v2 — persistent league library with COMPLETE snapshots.
//
// Users can keep multiple leagues; each saved league owns its own Draft
// Profile (see draftProfileStore, keyed by league id). The "active" league
// is the one currently being set up / drafted / profile-edited.
//
// v2 upgrades a saved league from "just the League form settings" to a full
// snapshot so a league can be re-opened exactly where the user left off:
//   - league settings (as before)
//   - draft setup (draft order / team names / user slot / keepers)
//   - imported team / member info from a linked platform
//   - the linked platform + identifiers needed to re-link (link metadata)
//   - the league-scoped market source selection, when the user pinned one
//   - the in-progress Draft state, serialized (see draft/serialization.ts)
//
// Migration: v1 records (which only had `league`) load forward with all the
// new snapshot fields simply absent (undefined). Nothing the user set up is
// lost; the extra fields are optional everywhere.
import { useSyncExternalStore } from "react";
import { leagueFormSchema, type League } from "@/lib/league";
import { createLocalStore } from "@/lib/storage/localStore";
import {
  deserializeDraft,
  serializeDraft,
  type SerializedDraft,
} from "@/lib/draft/serialization";
import type { MarketSelection } from "@/lib/market/marketModels";
import {
  FLOCK_DRAFT,
  FLOCK_IMPORT_TIMESTAMP,
  FLOCK_LEAGUE,
  FLOCK_LEAGUE_ID,
  FLOCK_TEAM_NAMES,
} from "@/lib/historical/flockLeague";

// Bump to v2. The old v1 key stays readable via one-time migration.
const LEAGUES_KEY = "draftiqu.leagues.v2";
const LEGACY_LEAGUES_KEY = "draftiqu.leagues.v1";
const ACTIVE_LEAGUE_KEY = "draftiqu.activeLeague.v1";

// ── Snapshot sub-types (all JSON-safe) ──────────────────────────────────────────

/** A keeper row exactly as the setup panel models it. Kept structurally in
 *  sync with DraftSetupPanel's KeeperRow (plain data, no imports to avoid a
 *  component ⇄ store dependency cycle). */
export interface SavedKeeperRow {
  slot: number;
  playerId: string | null;
  round: number;
}

/** A traded draft pick row. Mirrors DraftSetupPanel's TradedPickRow.
 *  `toSlot` may be null while the receiving team is still undecided. */
export interface SavedTradedPickRow {
  round: number;
  fromSlot: number;
  toSlot: number | null;
}

/** The draft setup (order / names / user slot / keepers / traded picks).
 *  Mirrors DraftSetup. */
export interface SavedDraftSetup {
  teamNames: string[];
  userSlot: number;
  keepers: SavedKeeperRow[];
  tradedPicks?: SavedTradedPickRow[];
}

/** Team / member info imported from a linked platform, enough to redisplay
 *  and re-align members without re-fetching. */
export interface SavedImportedInfo {
  /** Team display names by draft slot (1-based order). */
  teamNames: string[];
  /** Manager display names aligned with teamNames. */
  managerNames: (string | null)[];
  userDraftSlot: number | null;
}

/** Identifiers needed to re-link to the source platform draft. The live
 *  provider itself is a runtime object (needs re-auth) and is NOT persisted;
 *  these ids let the UI show the linkage and re-connect on demand. */
export interface SavedLinkMeta {
  provider: "sleeper" | "espn";
  leagueId: string;
  draftId: string;
}

export interface SavedLeague {
  id: string;
  league: League;
  createdAt: string;
  updatedAt: string;
  /** Draft setup the user last configured (order/names/user slot/keepers). */
  draftSetup?: SavedDraftSetup;
  /** Imported team/member info from a linked platform. */
  imported?: SavedImportedInfo;
  /** Linked platform + re-link identifiers. */
  link?: SavedLinkMeta;
  /** League-scoped market source selection, when the user pinned one. */
  marketSelection?: MarketSelection;
  /** Serialized in-progress Draft, present only while a draft is underway. */
  draft?: SerializedDraft;
}

interface LeagueLibrary {
  version: 2;
  leagues: SavedLeague[];
}

function newId(): string {
  return `lg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// ── Sanitizing / migration ───────────────────────────────────────────────────────

function sanitizeDraftSetup(v: unknown): SavedDraftSetup | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.teamNames)) return undefined;
  const teamNames = o.teamNames.filter((n): n is string => typeof n === "string");
  const userSlot = typeof o.userSlot === "number" ? o.userSlot : 1;
  const keepers: SavedKeeperRow[] = Array.isArray(o.keepers)
    ? o.keepers.flatMap((k) => {
        if (!k || typeof k !== "object") return [];
        const kr = k as Record<string, unknown>;
        if (typeof kr.slot !== "number" || typeof kr.round !== "number")
          return [];
        return [
          {
            slot: kr.slot,
            round: kr.round,
            playerId: typeof kr.playerId === "string" ? kr.playerId : null,
          },
        ];
      })
    : [];
  const tradedPicks: SavedTradedPickRow[] = Array.isArray(o.tradedPicks)
    ? o.tradedPicks.flatMap((t) => {
        if (!t || typeof t !== "object") return [];
        const tr = t as Record<string, unknown>;
        if (typeof tr.round !== "number" || typeof tr.fromSlot !== "number")
          return [];
        return [
          {
            round: tr.round,
            fromSlot: tr.fromSlot,
            toSlot: typeof tr.toSlot === "number" ? tr.toSlot : null,
          },
        ];
      })
    : [];
  return { teamNames, userSlot, keepers, tradedPicks };
}

function sanitizeImported(v: unknown): SavedImportedInfo | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const teamNames = Array.isArray(o.teamNames)
    ? o.teamNames.filter((n): n is string => typeof n === "string")
    : [];
  const managerNames = Array.isArray(o.managerNames)
    ? o.managerNames.map((n) => (typeof n === "string" ? n : null))
    : [];
  const userDraftSlot =
    typeof o.userDraftSlot === "number" ? o.userDraftSlot : null;
  return { teamNames, managerNames, userDraftSlot };
}

function sanitizeLink(v: unknown): SavedLinkMeta | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (
    (o.provider === "sleeper" || o.provider === "espn") &&
    typeof o.leagueId === "string" &&
    typeof o.draftId === "string"
  ) {
    return { provider: o.provider, leagueId: o.leagueId, draftId: o.draftId };
  }
  return undefined;
}

function sanitizeMarketSelection(v: unknown): MarketSelection | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  return {
    adpProviderId: (o.adpProviderId as MarketSelection["adpProviderId"]) ?? null,
    projectionProviderId:
      (o.projectionProviderId as MarketSelection["projectionProviderId"]) ??
      null,
    format: (o.format as MarketSelection["format"]) ?? null,
  };
}

/** Coerce one raw stored item into a SavedLeague, or null if unusable. */
function sanitizeSavedLeague(item: unknown): SavedLeague | null {
  if (!item || typeof item !== "object") return null;
  const o = item as Record<string, unknown>;
  const parsed = leagueFormSchema.safeParse(o.league);
  if (!parsed.success || typeof o.id !== "string") return null;
  const draft = o.draft ? deserializeDraft(o.draft) ?? undefined : undefined;
  return {
    id: o.id,
    league: parsed.data,
    createdAt:
      typeof o.createdAt === "string" ? o.createdAt : new Date(0).toISOString(),
    updatedAt:
      typeof o.updatedAt === "string" ? o.updatedAt : new Date(0).toISOString(),
    draftSetup: sanitizeDraftSetup(o.draftSetup),
    imported: sanitizeImported(o.imported),
    link: sanitizeLink(o.link),
    marketSelection: sanitizeMarketSelection(o.marketSelection),
    draft,
  };
}

/** One-time forward migration from the v1 library (settings-only records). */
function migrateLegacyLeagues(): SavedLeague[] {
  try {
    const raw = localStorage.getItem(LEGACY_LEAGUES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { leagues?: unknown };
    if (!Array.isArray(parsed.leagues)) return [];
    return parsed.leagues
      .map(sanitizeSavedLeague)
      .filter((l): l is SavedLeague => l !== null);
  } catch {
    return [];
  }
}

function initialLibrary(): LeagueLibrary {
  return { version: 2, leagues: migrateLegacyLeagues() };
}

const leaguesStore = createLocalStore<LeagueLibrary>(
  LEAGUES_KEY,
  initialLibrary,
  (loaded) => {
    const leagues: SavedLeague[] = [];
    if (Array.isArray(loaded.leagues)) {
      for (const item of loaded.leagues) {
        const clean = sanitizeSavedLeague(item);
        if (clean) leagues.push(clean);
      }
    }
    return { version: 2, leagues };
  },
);

const activeLeagueStore = createLocalStore<{ id: string | null }>(
  ACTIVE_LEAGUE_KEY,
  () => ({ id: null }),
  (loaded) => ({ id: typeof loaded.id === "string" ? loaded.id : null }),
);

const BUILT_IN_FLOCK_LEAGUE: SavedLeague = {
  id: FLOCK_LEAGUE_ID,
  league: FLOCK_LEAGUE,
  createdAt: FLOCK_IMPORT_TIMESTAMP,
  updatedAt: FLOCK_IMPORT_TIMESTAMP,
  draftSetup: {
    teamNames: Array.from(
      { length: FLOCK_LEAGUE.size },
      (_, index) => FLOCK_TEAM_NAMES[index + 1],
    ),
    userSlot: 5,
    keepers: [],
    tradedPicks: [],
  },
  draft: serializeDraft(FLOCK_DRAFT),
};

let cachedLibraryState: LeagueLibrary | null = null;
let cachedLeaguesWithBuiltIn: SavedLeague[] = [];
let cachedVisibleSource: SavedLeague[] | null = null;
let cachedVisibleLeagues: SavedLeague[] = [];

function leaguesWithBuiltIn(): SavedLeague[] {
  const state = leaguesStore.read();
  if (state === cachedLibraryState) return cachedLeaguesWithBuiltIn;
  cachedLibraryState = state;
  cachedLeaguesWithBuiltIn = [
    BUILT_IN_FLOCK_LEAGUE,
    ...state.leagues.filter((saved) => saved.id !== FLOCK_LEAGUE_ID),
  ];
  return cachedLeaguesWithBuiltIn;
}

function leaguesVisibleInLibrary(): SavedLeague[] {
  const all = leaguesWithBuiltIn();
  if (all === cachedVisibleSource) return cachedVisibleLeagues;
  cachedVisibleSource = all;
  cachedVisibleLeagues = all.filter(
    (saved) => saved.draft?.source?.kind !== "historical-fixed",
  );
  return cachedVisibleLeagues;
}

export function listSavedLeagues(): SavedLeague[] {
  return leaguesStore.read().leagues;
}

export function getSavedLeague(id: string): SavedLeague | null {
  return leaguesWithBuiltIn().find((l) => l.id === id) ?? null;
}

/** Save a new league and make it active. Returns its id. Optional snapshot
 *  fields may be provided at creation time (e.g. from a platform import). */
export function saveLeague(
  league: League,
  snapshot?: Partial<
    Pick<SavedLeague, "draftSetup" | "imported" | "link" | "marketSelection" | "draft">
  >,
): string {
  const id = newId();
  const now = new Date().toISOString();
  const lib = leaguesStore.read();
  leaguesStore.write({
    ...lib,
    leagues: [
      ...lib.leagues,
      { id, league, createdAt: now, updatedAt: now, ...snapshot },
    ],
  });
  setActiveLeagueId(id);
  return id;
}

/** Save one internally-managed league under a deterministic id without making
 *  it the normal app's active league. Existing ids are returned unchanged. */
export function saveLeagueWithId(
  id: string,
  league: League,
  snapshot?: Partial<
    Pick<SavedLeague, "draftSetup" | "imported" | "link" | "marketSelection" | "draft">
  >,
): string {
  if (!id || id === FLOCK_LEAGUE_ID) {
    throw new Error("A distinct saved-league id is required.");
  }
  if (getSavedLeague(id)) return id;
  const now = new Date().toISOString();
  const lib = leaguesStore.read();
  leaguesStore.write({
    ...lib,
    leagues: [
      ...lib.leagues,
      { id, league, createdAt: now, updatedAt: now, ...snapshot },
    ],
  });
  return id;
}

export function updateSavedLeague(id: string, league: League): void {
  if (id === FLOCK_LEAGUE_ID) return;
  const lib = leaguesStore.read();
  leaguesStore.write({
    ...lib,
    leagues: lib.leagues.map((l) =>
      l.id === id ? { ...l, league, updatedAt: new Date().toISOString() } : l,
    ),
  });
}

/** Patch any part of a saved league's snapshot (setup / draft / link / etc).
 *  No-op when the id is unknown. Bumps updatedAt. */
export function patchSavedLeague(
  id: string,
  patch: Partial<
    Pick<
      SavedLeague,
      "league" | "draftSetup" | "imported" | "link" | "marketSelection" | "draft"
    >
  >,
): void {
  if (id === FLOCK_LEAGUE_ID) return;
  const lib = leaguesStore.read();
  if (!lib.leagues.some((l) => l.id === id)) return;
  leaguesStore.write({
    ...lib,
    leagues: lib.leagues.map((l) =>
      l.id === id
        ? { ...l, ...patch, updatedAt: new Date().toISOString() }
        : l,
    ),
  });
}

export function deleteSavedLeague(id: string): void {
  if (id === FLOCK_LEAGUE_ID) return;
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
  return useSyncExternalStore(leaguesStore.subscribe, leaguesVisibleInLibrary);
}

export function useSavedLeague(id: string): SavedLeague | null {
  return useSyncExternalStore(leaguesStore.subscribe, () => getSavedLeague(id));
}

export function useActiveLeagueId(): string | null {
  return useSyncExternalStore(subscribeActiveLeague, getActiveLeagueId);
}
