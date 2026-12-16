// User Draft Profile v2.0 — shared model types.
//
// A reusable, persistent profile of the USER's own player preferences,
// consumed by every Set the Edge tool. It influences the Decision Engine's
// User Preference component and the resolved projection seam only — it must
// NEVER affect CPU drafting, simulations, or forecasts.
//
// v2 adds two things over v1:
//  1. `rankings` — the COMPLETE ordered list of playerIds (the user's cheat
//     sheet). Every known player appears exactly once. `players[id].rankOverride`
//     is kept in sync as a DERIVED signal (populated only for players whose
//     ranking position deviates from consensus ADP) so the Decision Engine's
//     existing rankOverride semantics keep working untouched.
//  2. `projectionPoints` (per player) — a user-set fantasy-point projection
//     that short-circuits the stat-based calculation at the value-engine seam.

export const PREFERENCE_STRENGTHS = [
  "off",
  "light",
  "balanced",
  "strong",
  "absolute",
] as const;
export type PreferenceStrength = (typeof PREFERENCE_STRENGTHS)[number];

export const PREFERENCE_STRENGTH_LABELS: Record<PreferenceStrength, string> = {
  off: "Off",
  light: "Light",
  balanced: "Balanced",
  strong: "Strong",
  absolute: "Absolute",
};

export const PREFERENCE_STRENGTH_DESCRIPTIONS: Record<
  PreferenceStrength,
  string
> = {
  off: "Ignore my preferences.",
  light: "Break close decisions my way.",
  balanced: "Noticeably influence recommendations.",
  strong: "Usually follow my preferences.",
  absolute: "Behave as my personalized cheat sheet.",
};

/** Per-player preferences. All optional — absence means "no opinion". */
export interface PlayerPreference {
  /** User's overall rank override (1 = their favorite overall).
   *  DERIVED from `rankings`: populated only when the player's position in
   *  the full ranking differs from consensus ADP order, so the Decision
   *  Engine keeps treating consensus-position players as neutral. */
  rankOverride?: number;
  /** User tier (1 = best). */
  tier?: number;
  favorite?: boolean;
  fade?: boolean;
  note?: string;
  /** User-set fantasy-point projection override (season points). When set,
   *  the value engine uses this number instead of calculating points from
   *  the provider's projected stats. */
  projectionPoints?: number;
}

export interface UserDraftProfile {
  version: 2;
  updatedAt: string;
  preferenceStrength: PreferenceStrength;
  /** Keyed by playerId. */
  players: Record<string, PlayerPreference>;
  /** The COMPLETE ordered cheat sheet: every ranked playerId, no duplicates.
   *  Source of truth for ranking display/sorting. Players discovered in the
   *  pool but absent here are merged deterministically by consensus ADP. */
  rankings: string[];
}

export function emptyDraftProfile(): UserDraftProfile {
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    preferenceStrength: "balanced",
    players: {},
    rankings: [],
  };
}

/** True when the preference carries no information and can be dropped. */
export function isEmptyPreference(pref: PlayerPreference): boolean {
  return (
    pref.rankOverride === undefined &&
    pref.tier === undefined &&
    !pref.favorite &&
    !pref.fade &&
    !pref.note?.trim() &&
    pref.projectionPoints === undefined
  );
}
