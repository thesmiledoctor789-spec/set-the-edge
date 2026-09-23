export type HeadshotProvider = "espn" | "nfl";

export interface HeadshotProviderConfig {
  enabled: boolean;
  allowedHost: string;
}

/**
 * Source-level kill switches keep externally owned imagery replaceable without
 * changing ranking or UI code. ESPN is intentionally enabled for Phase 7.
 */
export const HEADSHOT_PROVIDER_CONFIG: Readonly<Record<HeadshotProvider, HeadshotProviderConfig>> = {
  espn: {
    enabled: true,
    allowedHost: "a.espncdn.com",
  },
  nfl: {
    enabled: true,
    allowedHost: "static.www.nfl.com",
  },
};
