// User Draft Profiles v2 — persistence + React binding.
//
// Every saved league owns its OWN Draft Profile (keyed by league id; the
// "default" slot backs the no-league context). Users can also save named
// profile templates ("TE premium", "PPR", ...) and import a template or
// another league's profile into the active league.
//
// The market selection store lives here too — same pattern, own key.
import { useSyncExternalStore } from "react";
import {
  PREFERENCE_STRENGTHS,
  emptyDraftProfile,
  isEmptyPreference,
  type PlayerPreference,
  type PreferenceStrength,
  type UserDraftProfile,
} from "./draftProfileModels";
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
const SELECTION_KEY = "draftiqu.marketSelection.v1";

/** Library slot used when no saved league is active. */
export const DEFAULT_PROFILE_SLOT = "default";

export interface SavedProfileTemplate {
  id: string;
  name: string;
  savedAt: string;
  profile: UserDraftProfile;
}

interface ProfileLibrary {
  version: 2;
  /** Per-league profiles, keyed by league id (or DEFAULT_PROFILE_SLOT). */
  byLeague: Record<string, UserDraftProfile>;
  /** Named reusable templates. */
  saved: Record<string, SavedProfileTemplate>;
}

// ── Sanitizing ─────────────────────────────────────────────────────────────────

const VALID_STRENGTHS: readonly string[] = PREFERENCE_STRENGTHS;

/** Coerce any stored value into a structurally valid profile — malformed
 *  or partial records must never crash callers. */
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
      if (!isEmptyPreference(clean)) players[id] = clean;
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
  };
}

function sanitizeLibrary(loaded: ProfileLibrary): ProfileLibrary {
  const byLeague: Record<string, UserDraftProfile> = {};
  if (loaded.byLeague && typeof loaded.byLeague === "object") {
    for (const [key, profile] of Object.entries(loaded.byLeague)) {
      byLeague[key] = sanitizeProfile(profile);
    }
  }
  const saved: Record<string, SavedProfileTemplate> = {};
  if (loaded.saved && typeof loaded.saved === "object") {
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
  return { version: 2, byLeague, saved };
}

function initialLibrary(): ProfileLibrary {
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
  };
}

const libraryStore = createLocalStore<ProfileLibrary>(
  LIBRARY_KEY,
  initialLibrary,
  sanitizeLibrary,
);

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

export function updateDraftProfile(
  mutate: (profile: UserDraftProfile) => UserDraftProfile,
): void {
  const lib = libraryStore.read();
  const slot = activeSlot();
  const next = mutate(lib.byLeague[slot] ?? emptyDraftProfile());
  libraryStore.write({
    ...lib,
    byLeague: {
      ...lib.byLeague,
      [slot]: { ...next, updatedAt: new Date().toISOString() },
    },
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

/** Replace all rank overrides at once (drag-and-drop reorder commits). */
export function setRankOverrides(ranks: ReadonlyMap<string, number>): void {
  updateDraftProfile((profile) => {
    const players = { ...profile.players };
    const touched = new Set<string>();
    for (const [playerId, rank] of ranks) {
      touched.add(playerId);
      players[playerId] = { ...players[playerId], rankOverride: rank };
    }
    // Any previous override not in the new map is cleared.
    for (const [playerId, pref] of Object.entries(players)) {
      if (pref.rankOverride !== undefined && !touched.has(playerId)) {
        const { rankOverride: _drop, ...rest } = pref;
        if (isEmptyPreference(rest)) delete players[playerId];
        else players[playerId] = rest;
      }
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
  libraryStore.write({ ...lib, byLeague });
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
  });
}

export function deleteProfileTemplate(id: string): void {
  const lib = libraryStore.read();
  if (!(id in lib.saved)) return;
  const saved = { ...lib.saved };
  delete saved[id];
  libraryStore.write({ ...lib, saved });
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
