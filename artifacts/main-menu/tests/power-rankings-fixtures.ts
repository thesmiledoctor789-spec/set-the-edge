import type {
  MarketValueAttempt,
  MarketValueMetadata,
  PowerRankingComponent,
  PowerRankingReadiness,
  PowerRankingTeam,
  PowerRankingsResponse,
} from "@workspace/api-client-react";

const weights = {
  startingRosterValue: 0.35,
  record: 0.2,
  pointsFor: 0.15,
  strengthOfSchedule: 0.15,
  pointsAgainst: 0.1,
  benchValue: 0.05,
} as const;

const componentDefaults = {
  cohortCompleteness: "COMPLETE" as const,
  availableTeamCount: 3,
  cohortTeamCount: 3,
  normalization: "MIN_MAX" as const,
  direction: "HIGHER_IS_BETTER" as const,
};

export function makePowerRankingComponent(
  overrides: Partial<PowerRankingComponent> = {},
): PowerRankingComponent {
  return {
    raw: 100,
    normalized: 75,
    status: "READY",
    reasons: [],
    derivedMetadata: { ...componentDefaults },
    ...overrides,
  };
}

export function makePowerRankingTeam(
  overrides: Partial<PowerRankingTeam> = {},
): PowerRankingTeam {
  const components = {
    startingRosterValue: makePowerRankingComponent({ raw: 100, normalized: 80 }),
    record: makePowerRankingComponent({ raw: 0.75, normalized: 75 }),
    pointsFor: makePowerRankingComponent({ raw: 450, normalized: 70 }),
    strengthOfSchedule: makePowerRankingComponent({ raw: 420, normalized: 65 }),
    pointsAgainst: makePowerRankingComponent({
      raw: 380,
      normalized: 60,
      derivedMetadata: {
        ...componentDefaults,
        direction: "LOWER_IS_BETTER",
      },
    }),
    benchValue: makePowerRankingComponent({ raw: 40, normalized: 55 }),
  };

  const mergedComponents = overrides.components
    ? {
        ...components,
        ...overrides.components,
      }
    : components;

  return {
    rank: 1,
    teamId: "team-alpha",
    teamName: "Alpha Aces",
    powerScore: 72.25,
    status: "READY",
    reasons: [],
    missingComponents: [],
    startingRosterValue: 100,
    startingRosterValueScore: 80,
    benchValue: 40,
    benchValueScore: 55,
    record: { wins: 3, losses: 1, ties: 0, games: 4, winPercentage: 0.75 },
    recordScore: 75,
    pointsFor: 450,
    pointsForScore: 70,
    pointsAgainst: 380,
    pointsAgainstScore: 60,
    strengthOfSchedule: 420,
    strengthOfScheduleScore: 65,
    optimizer: {
      status: "READY",
      startingValue: 100,
      benchValue: 40,
      starters: [
        {
          slotIndex: 0,
          slotName: "RB",
          canonicalPlayerId: "player-alpha",
          marketValue: 100,
        },
      ],
      benchPlayerIds: ["player-alpha-bench"],
      excludedPlayerIds: [],
      missingPlayerIds: [],
      reasons: [],
    },
    ...overrides,
    components: mergedComponents,
  };
}

export function makeMarketValueAttempt(
  overrides: Partial<MarketValueAttempt> = {},
): MarketValueAttempt {
  return {
    id: "market-attempt-1",
    status: "SUCCESS",
    startedAt: "2025-09-01T01:00:00.000Z",
    completedAt: "2025-09-01T01:01:00.000Z",
    recordsFetched: 3,
    recordsAccepted: 3,
    counts: { active: 3, mapped: 3, missing: 0 },
    warnings: [],
    error: null,
    retryAfterSeconds: null,
    ...overrides,
  };
}

export function makeMarketValuesMetadata(
  overrides: Partial<MarketValueMetadata> = {},
): MarketValueMetadata {
  const metadata: MarketValueMetadata = {
    provider: "statsguy",
    context: {
      season: 2025,
      isDynasty: false,
      format: "non_sf_redraft",
      numQbs: 1,
      numTeams: 10,
      ppr: 0.5,
      tep: 0,
      contextKey: "2025:redraft:10:1:0.5:0",
      version: "1",
    },
    snapshotId: "market-snapshot-1",
    snapshotVersion: "1",
    retrievedAt: "2025-09-01T01:01:00.000Z",
    lastObservedAt: "2025-09-01T01:01:00.000Z",
    providerValueAsOf: "2025-09-01T00:00:00.000Z",
    lastSuccessfulRetrieval: "2025-09-01T01:01:00.000Z",
    latestAttempt: makeMarketValueAttempt(),
    latestFailure: null,
    status: "AVAILABLE",
    isStale: false,
    staleReason: null,
    coverage: {
      activeRosterPlayers: 30,
      activeCanonicalPlayers: 30,
      valuedActiveCanonicalPlayers: 30,
      missingActiveCanonicalPlayers: 0,
      unresolvedActivePlayers: 0,
      ambiguousActivePlayers: 0,
      excludedInactivePlayers: 0,
      excludedPickRows: 0,
      missingCanonicalPlayerIds: [],
      unresolvedActiveProviderPlayerIds: [],
      ambiguousActiveProviderPlayerIds: [],
    },
    warnings: [],
    ...overrides,
  };
  return metadata;
}

export function makePowerRankingsResponse(
  overrides: Partial<PowerRankingsResponse> = {},
): PowerRankingsResponse {
  const rankings = [
    makePowerRankingTeam(),
    makePowerRankingTeam({
      rank: 2,
      teamId: "team-beta",
      teamName: "Beta Bench",
      powerScore: 64.5,
      startingRosterValue: 90,
      startingRosterValueScore: 70,
      benchValue: 35,
      benchValueScore: 48,
      record: { wins: 2, losses: 2, ties: 0, games: 4, winPercentage: 0.5 },
      recordScore: 50,
      pointsFor: 410,
      pointsForScore: 55,
      pointsAgainst: 400,
      pointsAgainstScore: 45,
      strengthOfSchedule: 405,
      strengthOfScheduleScore: 50,
      components: {
        startingRosterValue: makePowerRankingComponent({ raw: 90, normalized: 70 }),
        record: makePowerRankingComponent({ raw: 0.5, normalized: 50 }),
        pointsFor: makePowerRankingComponent({ raw: 410, normalized: 55 }),
        strengthOfSchedule: makePowerRankingComponent({ raw: 405, normalized: 50 }),
        pointsAgainst: makePowerRankingComponent({
          raw: 400,
          normalized: 45,
          derivedMetadata: {
            ...componentDefaults,
            direction: "LOWER_IS_BETTER",
          },
        }),
        benchValue: makePowerRankingComponent({ raw: 35, normalized: 48 }),
      },
    }),
    makePowerRankingTeam({
      rank: 3,
      teamId: "team-gamma",
      teamName: "Gamma Grinders",
      powerScore: 51.25,
      startingRosterValue: 70,
      startingRosterValueScore: 45,
      benchValue: 25,
      benchValueScore: 35,
      record: { wins: 1, losses: 3, ties: 0, games: 4, winPercentage: 0.25 },
      recordScore: 25,
      pointsFor: 350,
      pointsForScore: 35,
      pointsAgainst: 440,
      pointsAgainstScore: 20,
      strengthOfSchedule: 390,
      strengthOfScheduleScore: 40,
      components: {
        startingRosterValue: makePowerRankingComponent({ raw: 70, normalized: 45 }),
        record: makePowerRankingComponent({ raw: 0.25, normalized: 25 }),
        pointsFor: makePowerRankingComponent({ raw: 350, normalized: 35 }),
        strengthOfSchedule: makePowerRankingComponent({ raw: 390, normalized: 40 }),
        pointsAgainst: makePowerRankingComponent({
          raw: 440,
          normalized: 20,
          derivedMetadata: {
            ...componentDefaults,
            direction: "LOWER_IS_BETTER",
          },
        }),
        benchValue: makePowerRankingComponent({ raw: 25, normalized: 35 }),
      },
    }),
  ];

  return {
    version: "1.0",
    calculationVersion: "1.0",
    status: "READY",
    reasons: [],
    freshness: {
      lastSuccessfulSyncAt: "2025-09-01T00:01:00.000Z",
      isStale: false,
      staleReason: null,
      latestFailedAttempt: null,
    },
    configuration: {
      version: "1.0",
      weights,
      normalization: {
        method: "MIN_MAX",
        scaleMin: 0,
        scaleMax: 100,
        neutralValue: 50,
      },
      tieBreakers: [
        "powerScore",
        "startingRosterValueScore",
        "recordScore",
        "pointsForScore",
        "teamId",
      ],
      sosDefinition: "Average opponent Points For across completed persisted matchups.",
    },
    cohortCompleteness: "COMPLETE",
    marketValues: makeMarketValuesMetadata(),
    rankings,
    ...overrides,
  };
}

export function makeReadinessResponse(
  status: Extract<PowerRankingReadiness, "NOT_READY" | "PARTIAL">,
  overrides: Partial<PowerRankingsResponse> = {},
): PowerRankingsResponse {
  const base = makePowerRankingsResponse();
  return {
    ...base,
    status,
    reasons:
      status === "NOT_READY"
        ? ["Stats Guy Fantasy market values haven't been loaded for this league yet."]
        : [
            "Power Rankings cannot be fully calculated because market values are missing for some roster players.",
          ],
    cohortCompleteness: "INCOMPLETE",
    rankings: base.rankings.map((team) => ({
      ...team,
      rank: null,
      powerScore: null,
      status,
      missingComponents: ["startingRosterValue", "benchValue"],
      startingRosterValue: null,
      startingRosterValueScore: null,
      benchValue: null,
      benchValueScore: null,
      recordScore: null,
      pointsForScore: null,
      pointsAgainstScore: null,
      strengthOfScheduleScore: null,
      components: {
        ...team.components,
        startingRosterValue: makePowerRankingComponent({
          raw: null,
          normalized: null,
          status: "UNAVAILABLE",
          reasons: ["Market value is unavailable."],
          derivedMetadata: {
            ...componentDefaults,
            cohortCompleteness: "INCOMPLETE",
          },
        }),
        benchValue: makePowerRankingComponent({
          raw: null,
          normalized: null,
          status: "UNAVAILABLE",
          reasons: ["Market value is unavailable."],
          derivedMetadata: {
            ...componentDefaults,
            cohortCompleteness: "INCOMPLETE",
          },
        }),
      },
      optimizer: null,
    })),
    marketValues: makeMarketValuesMetadata({
      status: "UNAVAILABLE",
      snapshotId: null,
      snapshotVersion: null,
      retrievedAt: null,
      lastObservedAt: null,
      providerValueAsOf: null,
      lastSuccessfulRetrieval: null,
      latestAttempt: null,
      coverage: {
        activeRosterPlayers: 30,
        activeCanonicalPlayers: 30,
        valuedActiveCanonicalPlayers: 0,
        missingActiveCanonicalPlayers: 6,
        unresolvedActivePlayers: 0,
        ambiguousActivePlayers: 0,
        excludedInactivePlayers: 0,
        excludedPickRows: 0,
        missingCanonicalPlayerIds: ["canonical-missing-1"],
        unresolvedActiveProviderPlayerIds: [],
        ambiguousActiveProviderPlayerIds: [],
      },
    }),
    ...overrides,
  };
}
