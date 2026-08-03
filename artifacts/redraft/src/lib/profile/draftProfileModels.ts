// User Draft Profile v1.0 — shared model types.
//
// A reusable, persistent profile of the USER's own player preferences,
// consumed by every DraftIQu tool. It influences the Decision Engine's
// User Preference component only — it must NEVER affect CPU drafting,
// simulations, or forecasts.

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
  /** User's overall rank override (1 = their favorite overall). */
  rankOverride?: number;
  /** User tier (1 = best). */
  tier?: number;
  favorite?: boolean;
  fade?: boolean;
  note?: string;
}

export interface UserDraftProfile {
  version: 1;
  updatedAt: string;
  preferenceStrength: PreferenceStrength;
  /** Keyed by playerId. */
  players: Record<string, PlayerPreference>;
  // Future: projection overrides, notes, draft strategy.
}

export function emptyDraftProfile(): UserDraftProfile {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    preferenceStrength: "balanced",
    players: {},
  };
}

/** True when the preference carries no information and can be dropped. */
export function isEmptyPreference(pref: PlayerPreference): boolean {
  return (
    pref.rankOverride === undefined &&
    pref.tier === undefined &&
    !pref.favorite &&
    !pref.fade &&
    !pref.note?.trim()
  );
}
