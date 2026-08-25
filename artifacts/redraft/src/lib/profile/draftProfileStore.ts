// User Draft Profiles v2 — persistence + React binding.
//
// Every saved league owns its OWN Draft Profile (keyed by league id; the
// "default" slot backs the no-league context). Users can also save named
// profile templates ("TE premium", "PPR", ...) and import a template or
// another league's profile into the active league.
//
// The market selection store lives here too — same pattern, own key.
import { useMemo, useSyncExternalStore } from "react";
import {
  PREFERENCE_STRENGTHS,
  emptyDraftProfile,
  isEmptyPreference,
  type PlayerPreference,
  type PreferenceStrength,
  type UserDraftProfile,
} from "./draftProfileModels";
import {
  completeRanking,
  completeRankMap,
  consensusRanks,
  deriveRankOverrides,
  type RankablePlayer,
} from "./rankings";
import {
  LEAGUE_FORMATS,
  MARKET_PROVIDER_IDS,
  defaultMarketSelection,
  type MarketSelection,
} from "@/lib/market/marketModels";
import { createLocalStore } from "@/lib/storage/localStore";
import {
  getActiveLeagueId,
  subscribeActiveLeague,
} from "@/lib/league/leagueStore";

const LEGACY_PROFILE_KEY = "draftiqu.draftProfile.v1";
const LIBRARY_KEY = "draftiqu.draftProfiles.v2";
const ACCOUNT_LIBRARY_KEY_PREFIX = `${LIBRARY_KEY}.account.`;
const SELECTION_KEY = "draftiqu.marketSelection.v1";

/** Library slot used when no saved league is active. */
export const DEFAULT_PROFILE_SLOT = "default";

export interface SavedProfileTemplate {
  id: string;
  name: string;
  savedAt: string;
  profile: UserDraftProfile;
}

export interface ProfileLibrary {
  version: 2;
  /** Per-league profiles, keyed by league id (or DEFAULT_PROFILE_SLOT). */
  byLeague: Record<string, UserDraftProfile>;
  /** Named reusable templates. */
  saved: Record<string, SavedProfileTemplate>;
  /** Deletion timestamps make cross-device merges deletion-safe. */
  deletedByLeague: Record<string, string>;
  deletedSaved: Record<string, string>;
}

// ── Sanitizing ─────────────────────────────────────────────────────────────────

const VALID_STRENGTHS: readonly string[] = PREFERENCE_STRENGTHS;

/** Coerce any stored value into a structurally valid profile — malformed
 *  or partial records must never crash callers. Forward-migrates v1 profiles
 *  (no `rankings` field) transparently: the complete ranking is rebuilt lazily
 *  from consensus + any stored rankOverrides the first time it is read. */
function sanitizeProfile(loaded: UserDraftProfile): UserDraftProfile {
  const base = emptyDraftProfile();
  const players: Record<string, PlayerPreference> = {};
  if (loaded?.players && typeof loaded.players === "object") {
    for (const [id, pref] of Object.entries(loaded.players)) {
      if (!pref || typeof pref !== "object") continue;
      const clean: PlayerPreference = {};
      if (typeof pref.rankOverride === "number" && pref.rankOverride >= 1)
        clean.rankOverride = Math.round(pref.rankOverride);
      if (typeof pref.tier === "number" && pref.tier >= 1)
        clean.tier = Math.round(pref.tier);
      if (pref.favorite === true) clean.favorite = true;
      if (pref.fade === true) clean.fade = true;
      if (typeof pref.note === "string" && pref.note.trim())
        clean.note = pref.note;
      if (
        typeof pref.projectionPoints === "number" &&
        Number.isFinite(pref.projectionPoints) &&
        pref.projectionPoints >= 0
      )
        clean.projectionPoints = Math.round(pref.projectionPoints * 10) / 10;
      if (!isEmptyPreference(clean)) players[id] = clean;
    }
  }
  // Complete ranking: keep only unique, string ids. It is intentionally NOT
  // reconciled against the live pool here (the store has no pool reference);
  // callers reconcile via completeRanking() on read.
  const rankings: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(loaded?.rankings)) {
    for (const id of loaded.rankings) {
      if (typeof id === "string" && id && !seen.has(id)) {
        seen.add(id);
        rankings.push(id);
      }
    }
  } else if (Object.keys(players).length > 0) {
    // v1 → v2 forward migration seed: order the players that carry a
    // rankOverride by that override so the historical ordering survives the
    // first reconcile. Un-ranked players get merged by the reader.
    const withRank = Object.entries(players)
      .filter(([, p]) => typeof p.rankOverride === "number")
      .sort((a, b) => a[1].rankOverride! - b[1].rankOverride!);
    for (const [id] of withRank) {
      if (!seen.has(id)) {
        seen.add(id);
        rankings.push(id);
      }
    }
  }
  return {
    version: base.version,
    updatedAt:
      typeof loaded?.updatedAt === "string" ? loaded.updatedAt : base.updatedAt,
    preferenceStrength: VALID_STRENGTHS.includes(loaded?.preferenceStrength)
      ? loaded.preferenceStrength
      : base.preferenceStrength,
    players,
    rankings,
  };
}

function sanitizeDeletionMap(loaded: unknown): Record<string, string> {
  if (!loaded || typeof loaded !== "object") return {};
  const clean: Record<string, string> = {};
  for (const [id, timestamp] of Object.entries(loaded)) {
    if (typeof timestamp === "string" && !Number.isNaN(Date.parse(timestamp))) {
      clean[id] = timestamp;
    }
  }
  return clean;
}

export function sanitizeProfileLibrary(loaded: ProfileLibrary): ProfileLibrary {
  const byLeague: Record<string, UserDraftProfile> = {};
  if (loaded?.byLeague && typeof loaded.byLeague === "object") {
    for (const [key, profile] of Object.entries(loaded.byLeague)) {
      byLeague[key] = sanitizeProfile(profile);
    }
  }
  const saved: Record<string, SavedProfileTemplate> = {};
  if (loaded?.saved && typeof loaded.saved === "object") {
    for (const [id, tpl] of Object.entries(loaded.saved)) {
      if (!tpl || typeof tpl !== "object" || typeof tpl.name !== "string")
        continue;
      saved[id] = {
        id,
        name: tpl.name,
        savedAt:
          typeof tpl.savedAt === "string"
            ? tpl.savedAt
            : new Date(0).toISOString(),
        profile: sanitizeProfile(tpl.profile),
      };
    }
  }
  return {
    version: 2,
    byLeague,
    saved,
    deletedByLeague: sanitizeDeletionMap(loaded?.deletedByLeague),
    deletedSaved: sanitizeDeletionMap(loaded?.deletedSaved),
  };
}

function emptyLibrary(): ProfileLibrary {
  return {
    version: 2,
    byLeague: {},
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
  };
}

function initialGuestLibrary(): ProfileLibrary {
  // One-time migration: the pre-league single profile becomes the default
  // slot so nothing the user set up is lost.
  let legacy: UserDraftProfile | null = null;
  try {
    const raw = localStorage.getItem(LEGACY_PROFILE_KEY);
    if (raw) legacy = sanitizeProfile(JSON.parse(raw) as UserDraftProfile);
  } catch {
    legacy = null;
  }
  return {
    version: 2,
    byLeague: legacy ? { [DEFAULT_PROFILE_SLOT]: legacy } : {},
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
  };
}

type ProfileLibraryScope = { kind: "guest" } | { kind: "account"; userId: string };

let libraryScope: ProfileLibraryScope = { kind: "guest" };
const libraryCache = new Map<string, ProfileLibrary>();
const libraryListeners = new Set<() => void>();

function scopeKey(scope: ProfileLibraryScope): string {
  return scope.kind === "guest"
    ? LIBRARY_KEY
    : `${ACCOUNT_LIBRARY_KEY_PREFIX}${scope.userId}`;
}

function readLibraryScope(scope: ProfileLibraryScope): ProfileLibrary {
  const key = scopeKey(scope);
  const cached = libraryCache.get(key);
  if (cached) return cached;
  let loaded: ProfileLibrary;
  try {
    const raw = localStorage.getItem(key);
    loaded = raw
      ? sanitizeProfileLibrary(JSON.parse(raw) as ProfileLibrary)
      : scope.kind === "guest"
        ? initialGuestLibrary()
        : emptyLibrary();
  } catch {
    loaded = scope.kind === "guest" ? initialGuestLibrary() : emptyLibrary();
  }
  libraryCache.set(key, loaded);
  return loaded;
}

function writeLibraryScope(
  scope: ProfileLibraryScope,
  next: ProfileLibrary,
  notify: boolean,
): void {
  const key = scopeKey(scope);
  const clean = sanitizeProfileLibrary(next);
  libraryCache.set(key, clean);
  try {
    localStorage.setItem(key, JSON.stringify(clean));
  } catch {
    // Storage full/unavailable — retain the in-memory account-scoped copy.
  }
  if (notify) libraryListeners.forEach((listener) => listener());
}

const libraryStore = {
  read: (): ProfileLibrary => readLibraryScope(libraryScope),
  write: (next: ProfileLibrary): void =>
    writeLibraryScope(libraryScope, next, true),
  subscribe: (listener: () => void): (() => void) => {
    libraryListeners.add(listener);
    return () => libraryListeners.delete(listener);
  },
};

export function setProfileLibraryAccount(userId: string | null): void {
  const next: ProfileLibraryScope = userId
    ? { kind: "account", userId }
    : { kind: "guest" };
  if (scopeKey(next) === scopeKey(libraryScope)) return;
  libraryScope = next;
  libraryListeners.forEach((listener) => listener());
}

export function getProfileLibrary(): ProfileLibrary {
  return libraryStore.read();
}

export function replaceProfileLibrary(library: ProfileLibrary): void {
  libraryStore.write(sanitizeProfileLibrary(library));
}

export function subscribeProfileLibrary(listener: () => void): () => void {
  return libraryStore.subscribe(listener);
}

export function getGuestProfileLibrary(): ProfileLibrary {
  return readLibraryScope({ kind: "guest" });
}

export function clearGuestProfileLibrary(): void {
  const guest: ProfileLibraryScope = { kind: "guest" };
  const clean = emptyLibrary();
  libraryCache.set(scopeKey(guest), clean);
  try {
    localStorage.removeItem(LIBRARY_KEY);
    localStorage.removeItem(LEGACY_PROFILE_KEY);
  } catch {
    // localStorage unavailable — the in-memory guest copy is still cleared.
  }
  if (libraryScope.kind === "guest") {
    libraryListeners.forEach((listener) => listener());
  }
}

export function isProfileLibraryEmpty(library: ProfileLibrary): boolean {
  return (
    Object.keys(library.byLeague).length === 0 &&
    Object.keys(library.saved).length === 0 &&
    Object.keys(library.deletedByLeague).length === 0 &&
    Object.keys(library.deletedSaved).length === 0
  );
}

function timestampValue(timestamp: string | undefined): number {
  if (!timestamp) return -Infinity;
  const value = Date.parse(timestamp);
  return Number.isNaN(value) ? -Infinity : value;
}

type MergeEvent<T> =
  | { kind: "value"; timestamp: string; value: T }
  | { kind: "deleted"; timestamp: string }
  | null;

function newestEvent<T>(
  value: T | undefined,
  valueTimestamp: string | undefined,
  deletedAt: string | undefined,
): MergeEvent<T> {
  if (
    value &&
    timestampValue(valueTimestamp) >= timestampValue(deletedAt)
  ) {
    return { kind: "value", timestamp: valueTimestamp!, value };
  }
  return deletedAt ? { kind: "deleted", timestamp: deletedAt } : null;
}

function mergeRecord<T>(
  localValues: Record<string, T>,
  localDeleted: Record<string, string>,
  serverValues: Record<string, T>,
  serverDeleted: Record<string, string>,
  valueTimestamp: (value: T) => string,
): { values: Record<string, T>; deleted: Record<string, string> } {
  const values: Record<string, T> = {};
  const deleted: Record<string, string> = {};
  const ids = new Set([
    ...Object.keys(localValues),
    ...Object.keys(localDeleted),
    ...Object.keys(serverValues),
    ...Object.keys(serverDeleted),
  ]);
  for (const id of [...ids].sort()) {
    const local = newestEvent(
      localValues[id],
      localValues[id] ? valueTimestamp(localValues[id]) : undefined,
      localDeleted[id],
    );
    const server = newestEvent(
      serverValues[id],
      serverValues[id] ? valueTimestamp(serverValues[id]) : undefined,
      serverDeleted[id],
    );
    // The server wins exact timestamp ties so every device converges.
    const winner =
      timestampValue(local?.timestamp) > timestampValue(server?.timestamp)
        ? local
        : server ?? local;
    if (!winner) continue;
    if (winner.kind === "value") values[id] = winner.value;
    else deleted[id] = winner.timestamp;
  }
  return { values, deleted };
}

/** Merge a local library with a server library; newer entry/tombstone wins. */
export function mergeProfileLibraries(
  localLibrary: ProfileLibrary,
  serverLibrary: ProfileLibrary,
): ProfileLibrary {
  const local = sanitizeProfileLibrary(localLibrary);
  const server = sanitizeProfileLibrary(serverLibrary);
  const profiles = mergeRecord(
    local.byLeague,
    local.deletedByLeague,
    server.byLeague,
    server.deletedByLeague,
    (profile) => profile.updatedAt,
  );
  const templates = mergeRecord(
    local.saved,
    local.deletedSaved,
    server.saved,
    server.deletedSaved,
    (template) => template.savedAt,
  );
  return {
    version: 2,
    byLeague: profiles.values,
    saved: templates.values,
    deletedByLeague: profiles.deleted,
    deletedSaved: templates.deleted,
  };
}

// ── Active profile (per league) ────────────────────────────────────────────────

function activeSlot(): string {
  return getActiveLeagueId() ?? DEFAULT_PROFILE_SLOT;
}

// Stable fallback snapshot — useSyncExternalStore needs referential
// stability when the slot has no profile yet.
const EMPTY_PROFILE: UserDraftProfile = emptyDraftProfile();

export function getDraftProfile(): UserDraftProfile {
  return libraryStore.read().byLeague[activeSlot()] ?? EMPTY_PROFILE;
}

/**
 * Active-profile projection overrides, keyed by playerId (points). Read by the
 * player value service at the resolution seam. Returns an empty map when no
 * overrides exist so callers never special-case null.
 */
export function getProjectionOverrides(): Map<string, number> {
  const profile = getDraftProfile();
  const out = new Map<string, number>();
  for (const [id, pref] of Object.entries(profile.players)) {
    if (pref.projectionPoints !== undefined) out.set(id, pref.projectionPoints);
  }
  return out;
}

/**
 * COMPLETE user-rank map (playerId → 1-based rank) reconciled against `pool`.
 * Every pool player has exactly one rank. Draft-room consumers display/sort by
 * THIS instead of reading `rankOverride` (which, by design, only marks
 * consensus deviations for the Decision Engine).
 */
export function getCompleteRankMap(
  pool: readonly RankablePlayer[],
): Map<string, number> {
  return completeRankMap(getDraftProfile().rankings, pool);
}

export function useCompleteRankMap(
  pool: readonly RankablePlayer[],
): Map<string, number> {
  const profile = useDraftProfile();
  return useMemo(
    () => completeRankMap(profile.rankings, pool),
    [profile.rankings, pool],
  );
}

export function updateDraftProfile(
  mutate: (profile: UserDraftProfile) => UserDraftProfile,
): void {
  const lib = libraryStore.read();
  const slot = activeSlot();
  const next = mutate(lib.byLeague[slot] ?? emptyDraftProfile());
  const deletedByLeague = { ...lib.deletedByLeague };
  delete deletedByLeague[slot];
  libraryStore.write({
    ...lib,
    byLeague: {
      ...lib.byLeague,
      [slot]: { ...next, updatedAt: new Date().toISOString() },
    },
    deletedByLeague,
  });
}

export function setPlayerPreference(
  playerId: string,
  patch: Partial<PlayerPreference>,
): void {
  updateDraftProfile((profile) => {
    const players = { ...profile.players };
    const merged: PlayerPreference = { ...players[playerId], ...patch };
    // Drop undefined keys so cleared prefs actually clear.
    for (const key of Object.keys(merged) as (keyof PlayerPreference)[]) {
      if (merged[key] === undefined) delete merged[key];
    }
    if (isEmptyPreference(merged)) delete players[playerId];
    else players[playerId] = merged;
    return { ...profile, players };
  });
}

export function setPreferenceStrength(strength: PreferenceStrength): void {
  updateDraftProfile((profile) => ({
    ...profile,
    preferenceStrength: strength,
  }));
}

/**
 * Commit a COMPLETE ordered ranking (Bug 2). `fullOrder` must already be a
 * complete, deduped list of playerIds (build it with completeRanking + a
 * move helper). We persist the full order AND re-derive the per-player
 * `rankOverride` signal (only deviations from consensus), so the Decision
 * Engine keeps working unchanged.
 */
export function setRanking(
  fullOrder: readonly string[],
  pool: readonly RankablePlayer[],
): void {
  const consensus = consensusRanks(pool);
  const overrides = deriveRankOverrides(fullOrder, consensus);
  updateDraftProfile((profile) => {
    const players = { ...profile.players };
    // Re-derive rankOverride for every player: set for deviations, clear
    // otherwise (so a player dragged back to consensus goes neutral again).
    const ids = new Set([...fullOrder, ...Object.keys(players)]);
    for (const id of ids) {
      const rank = overrides.get(id);
      const existing = players[id];
      if (rank !== undefined) {
        players[id] = { ...existing, rankOverride: rank };
      } else if (existing?.rankOverride !== undefined) {
        const { rankOverride: _drop, ...rest } = existing;
        if (isEmptyPreference(rest)) delete players[id];
        else players[id] = rest;
      }
    }
    return { ...profile, players, rankings: [...fullOrder] };
  });
}

/**
 * Reconcile the stored ranking against the live pool and return the COMPLETE
 * ordered list. If reconciliation changed anything (new/removed players), the
 * reconciled order (and derived overrides) is persisted so it never drifts.
 */
export function resolveRanking(pool: readonly RankablePlayer[]): string[] {
  const profile = getDraftProfile();
  const complete = completeRanking(profile.rankings, pool);
  const changed =
    complete.length !== profile.rankings.length ||
    complete.some((id, i) => id !== profile.rankings[i]);
  if (changed) setRanking(complete, pool);
  return complete;
}

/**
 * Reset Order (Bug 1): restore the DEFAULT consensus (ADP) ranking for the
 * WHOLE pool. We clear the stored `rankings` list (empty array) so
 * completeRanking rebuilds the pristine ADP order on the next read, and we
 * clear every derived `rankOverride` in `profile.players` — while PRESERVING
 * tiers, favorites, fades, notes, and projection overrides. No player can
 * disappear: an empty rankings list means completeRanking appends the entire
 * pool by ADP. Distinct from "Reset all", which only clears `players`.
 */
export function resetRankingOrder(): void {
  updateDraftProfile((profile) => {
    const players: Record<string, PlayerPreference> = {};
    for (const [id, pref] of Object.entries(profile.players)) {
      if (pref.rankOverride === undefined) {
        players[id] = pref;
        continue;
      }
      // Strip the derived rankOverride, keep everything else.
      const { rankOverride: _drop, ...rest } = pref;
      if (!isEmptyPreference(rest)) players[id] = rest;
    }
    // Empty rankings ⇒ completeRanking rebuilds pristine ADP order for the
    // full pool (unique, contiguous 1..N ranks via completeRankMap).
    return { ...profile, players, rankings: [] };
  });
}

/** Set (or clear with undefined) a per-player projection points override. */
export function setProjectionOverride(
  playerId: string,
  points: number | undefined,
): void {
  setPlayerPreference(playerId, { projectionPoints: points });
}

/** Clear every projection override in the active profile. */
export function clearAllProjectionOverrides(): void {
  updateDraftProfile((profile) => {
    const players: Record<string, PlayerPreference> = {};
    for (const [id, pref] of Object.entries(profile.players)) {
      if (pref.projectionPoints === undefined) {
        players[id] = pref;
        continue;
      }
      const { projectionPoints: _drop, ...rest } = pref;
      if (!isEmptyPreference(rest)) players[id] = rest;
    }
    return { ...profile, players };
  });
}

function subscribeProfile(listener: () => void): () => void {
  // The active profile changes when the library OR the active league does.
  const a = libraryStore.subscribe(listener);
  const b = subscribeActiveLeague(listener);
  return () => {
    a();
    b();
  };
}

export function useDraftProfile(): UserDraftProfile {
  return useSyncExternalStore(subscribeProfile, getDraftProfile);
}

// ── Profiles of other leagues (for import) ─────────────────────────────────────

export function getProfileForLeague(leagueId: string): UserDraftProfile | null {
  return libraryStore.read().byLeague[leagueId] ?? null;
}

/** Stable profile binding for a specific league without changing app-wide active state. */
export function useDraftProfileForLeague(leagueId: string): UserDraftProfile {
  return useSyncExternalStore(
    libraryStore.subscribe,
    () => libraryStore.read().byLeague[leagueId] ?? EMPTY_PROFILE,
  );
}

/** Leagues (by id) that actually have a non-empty profile to import. */
export function leaguesWithProfiles(): string[] {
  return Object.entries(libraryStore.read().byLeague)
    .filter(
      ([id, p]) =>
        id !== activeSlot() && Object.keys(p.players).length > 0,
    )
    .map(([id]) => id);
}

export function deleteProfileForLeague(leagueId: string): void {
  const lib = libraryStore.read();
  if (!(leagueId in lib.byLeague)) return;
  const byLeague = { ...lib.byLeague };
  delete byLeague[leagueId];
  libraryStore.write({
    ...lib,
    byLeague,
    deletedByLeague: {
      ...lib.deletedByLeague,
      [leagueId]: new Date().toISOString(),
    },
  });
}

/** Replace the ACTIVE league's profile with a copy of another profile. */
export function importProfile(source: UserDraftProfile): void {
  updateDraftProfile(() => ({
    ...sanitizeProfile(source),
    updatedAt: new Date().toISOString(),
  }));
}

// ── Saved profile templates ────────────────────────────────────────────────────

export function listProfileTemplates(): SavedProfileTemplate[] {
  return Object.values(libraryStore.read().saved).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

/** Save a snapshot of the active profile as a named template. */
export function saveProfileTemplate(name: string): void {
  const id = `pt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const lib = libraryStore.read();
  const deletedSaved = { ...lib.deletedSaved };
  delete deletedSaved[id];
  libraryStore.write({
    ...lib,
    saved: {
      ...lib.saved,
      [id]: {
        id,
        name: name.trim(),
        savedAt: new Date().toISOString(),
        profile: getDraftProfile(),
      },
    },
    deletedSaved,
  });
}

export function deleteProfileTemplate(id: string): void {
  const lib = libraryStore.read();
  if (!(id in lib.saved)) return;
  const saved = { ...lib.saved };
  delete saved[id];
  libraryStore.write({
    ...lib,
    saved,
    deletedSaved: {
      ...lib.deletedSaved,
      [id]: new Date().toISOString(),
    },
  });
}

export function useProfileTemplates(): SavedProfileTemplate[] {
  return useSyncExternalStore(libraryStore.subscribe, () => {
    // Stable reference for React: recompute only when the store changes.
    return cachedTemplates();
  });
}

let templatesCache: { lib: ProfileLibrary; list: SavedProfileTemplate[] } | null =
  null;
function cachedTemplates(): SavedProfileTemplate[] {
  const lib = libraryStore.read();
  if (!templatesCache || templatesCache.lib !== lib) {
    templatesCache = { lib, list: listProfileTemplates() };
  }
  return templatesCache.list;
}

// ── Market selection ───────────────────────────────────────────────────────────

const VALID_PROVIDERS: readonly string[] = MARKET_PROVIDER_IDS;
const VALID_FORMATS: readonly string[] = LEAGUE_FORMATS;

const selectionStore = createLocalStore<MarketSelection>(
  SELECTION_KEY,
  () => ({ ...defaultMarketSelection }),
  (loaded) => ({
    adpProviderId: VALID_PROVIDERS.includes(loaded.adpProviderId as string)
      ? loaded.adpProviderId
      : null,
    projectionProviderId: VALID_PROVIDERS.includes(
      loaded.projectionProviderId as string,
    )
      ? loaded.projectionProviderId
      : null,
    format: VALID_FORMATS.includes(loaded.format as string)
      ? loaded.format
      : null,
  }),
);

export function getMarketSelection(): MarketSelection {
  return selectionStore.read();
}

export function setMarketSelection(patch: Partial<MarketSelection>): void {
  selectionStore.write({ ...selectionStore.read(), ...patch });
}

export function useMarketSelection(): MarketSelection {
  return useSyncExternalStore(selectionStore.subscribe, selectionStore.read);
}
