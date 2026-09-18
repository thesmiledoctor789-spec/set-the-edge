export type FeatureTier = "FREE" | "PREMIUM" | "COMING_SOON";

export type FeatureDefinition =
  | {
      label: string;
      tier: Exclude<FeatureTier, "COMING_SOON">;
      plannedTier?: never;
    }
  | {
      label: string;
      tier: "COMING_SOON";
      plannedTier: "PREMIUM";
    };

export const FEATURES = {
  myLeagues: { label: "My Leagues", tier: "FREE" },
  leagueImport: { label: "League Import", tier: "FREE" },
  leagueOverview: { label: "League Overview", tier: "FREE" },
  powerRankings: { label: "Power Rankings", tier: "FREE" },
  matchups: { label: "Matchups", tier: "FREE" },
  rosters: { label: "Rosters", tier: "FREE" },
  trades: { label: "Trades", tier: "FREE" },
  waivers: { label: "Waivers", tier: "FREE" },
  leagueSync: { label: "League Sync", tier: "FREE" },
  bestBall: { label: "Best Ball Draft Assistant", tier: "FREE" },
  redraft: { label: "Redraft Draft Assistant", tier: "FREE" },
  recordPredictor: { label: "Season Record Predictor", tier: "FREE" },
  vegasValue: { label: "Vegas Value", tier: "PREMIUM" },
  liveDraftSync: { label: "Live Draft Sync", tier: "PREMIUM" },
  projectionEditing: { label: "Projection Editing", tier: "PREMIUM" },
  playerCompare: { label: "Player Compare", tier: "PREMIUM" },
  pdfExport: { label: "PDF Export", tier: "PREMIUM" },
  advancedTradeAnalysis: {
    label: "Advanced Trade Analysis",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  advancedPowerRankings: {
    label: "Advanced Power Rankings",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  historicalAnalytics: {
    label: "Historical Analytics",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  advancedWaiverAnalysis: {
    label: "Advanced Waiver Analysis",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  customRankings: {
    label: "Custom Rankings",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  leagueExports: {
    label: "League Exports",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  shareableGraphics: {
    label: "Shareable Graphics",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
  expandedLeagueAnalytics: {
    label: "Expanded League Analytics",
    tier: "COMING_SOON",
    plannedTier: "PREMIUM",
  },
} as const satisfies Record<string, FeatureDefinition>;

export type FeatureId = keyof typeof FEATURES;
export type FeatureAccessMap = Record<FeatureId, boolean>;
/** Member-facing contracts exclude dormant products without changing access rules. */
export type PublicFeatureAccessMap = Omit<FeatureAccessMap, "vegasValue">;

export function isFeatureId(feature: string): feature is FeatureId {
  return Object.prototype.hasOwnProperty.call(FEATURES, feature);
}

export function canAccessFeature(
  feature: string,
  isPremium: boolean,
): boolean {
  if (!isFeatureId(feature)) return false;
  const tier = FEATURES[feature].tier;
  return tier === "FREE" || (tier === "PREMIUM" && isPremium);
}

export function resolveFeatureAccess(
  isPremium: boolean,
): FeatureAccessMap {
  return Object.fromEntries(
    Object.keys(FEATURES).map((feature) => [
      feature,
      canAccessFeature(feature, isPremium),
    ]),
  ) as FeatureAccessMap;
}