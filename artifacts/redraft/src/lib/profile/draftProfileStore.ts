// User Draft Profile v1.0 — persistence + React binding.
//
// localStorage-backed store with a subscription so every tool sees profile
// edits immediately (useSyncExternalStore). The market selection store
// lives here too — same pattern, independent key.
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

const PROFILE_KEY = "draftiqu.draftProfile.v1";
const SELECTION_KEY = "draftiqu.marketSelection.v1";

// ── Generic tiny store ─────────────────────────────────────────────────────────

function createStore<T>(
  storageKey: string,
  fallback: () => T,
  sanitize?: (loaded: T) => T,
) {
  let cache: T | null = null;
  const listeners = new Set<() => void>();

  const read = (): T => {
    if (cache !== null) return cache;
    try {
      const raw = localStorage.getItem(storageKey);
      const merged = raw
        ? { ...fallback(), ...(JSON.parse(raw) as T) }
        : fallback();
      cache = sanitize ? sanitize(merged) : merged;
    } catch {
      cache = fallback();
    }
    return cache;
  };

  const write = (next: T): void => {
    cache = next;
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Storage full/unavailable — keep the in-memory copy.
    }
    listeners.forEach((l) => l());
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return { read, write, subscribe };
}

// ── Draft profile ──────────────────────────────────────────────────────────────

const VALID_STRENGTHS: readonly string[] = PREFERENCE_STRENGTHS;

/** Coerce any stored value into a structurally valid profile — malformed
 *  or partial records must never crash callers. */
function sanitizeProfile(loaded: UserDraftProfile): UserDraftProfile {
  const base = emptyDraftProfile();
  const players: Record<string, PlayerPreference> = {};
  if (loaded.players && typeof loaded.players === "object") {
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
    updatedAt: typeof loaded.updatedAt === "string" ? loaded.updatedAt : base.updatedAt,
    preferenceStrength: VALID_STRENGTHS.includes(loaded.preferenceStrength)
      ? loaded.preferenceStrength
      : base.preferenceStrength,
    players,
  };
}

const profileStore = createStore<UserDraftProfile>(
  PROFILE_KEY,
  emptyDraftProfile,
  sanitizeProfile,
);

export function getDraftProfile(): UserDraftProfile {
  return profileStore.read();
}

export function updateDraftProfile(
  mutate: (profile: UserDraftProfile) => UserDraftProfile,
): void {
  const next = mutate(profileStore.read());
  profileStore.write({ ...next, updatedAt: new Date().toISOString() });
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

export function useDraftProfile(): UserDraftProfile {
  return useSyncExternalStore(profileStore.subscribe, profileStore.read);
}

// ── Market selection ───────────────────────────────────────────────────────────

const VALID_PROVIDERS: readonly string[] = MARKET_PROVIDER_IDS;
const VALID_FORMATS: readonly string[] = LEAGUE_FORMATS;

const selectionStore = createStore<MarketSelection>(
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
