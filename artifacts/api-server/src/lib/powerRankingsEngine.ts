import type { getLeagueOverview } from "./leagueOverview";
import { optimizeStartingLineup } from "./powerRankingsOptimizer";
import { FINALIZATION_RULE_DESCRIPTION } from "./fantasyWeekFinalization";
import {
  evaluateMatchupFinalization,
  type FinalizationMatchup,
} from "./powerRankingsFinalization";

/**
 * Power rankings deliberately has no data access of its own.  The overview is
 * the coherent, authorized read projection and is the only input the engine
 * needs.  Keeping this type tied to that function also means additions to the
 * persisted roster projection (for example dual-position eligibility) flow
 * through to the optimizer without a second copy of the read model.
 */
export type PowerRankingsOverview = Awaited<ReturnType<typeof getLeagueOverview>>;
export type MarketValues = ReadonlyMap<string, number>;

export const POWER_RANKINGS_VERSION = "1.0" as const;

export const POWER_RANKING_WEIGHTS = {
  startingRosterValue: 0.35,
  record: 0.2,
  pointsFor: 0.15,
  strengthOfSchedule: 0.15,
  pointsAgainst: 0.1,
  benchValue: 0.05,
} as const;

// Named exports make the fixed methodology easy to audit and prevent callers
// from having to duplicate a literal weight when asserting a calculation.
export const STARTING_ROSTER_VALUE_WEIGHT =
  POWER_RANKING_WEIGHTS.startingRosterValue;
export const RECORD_WEIGHT = POWER_RANKING_WEIGHTS.record;
export const POINTS_FOR_WEIGHT = POWER_RANKING_WEIGHTS.pointsFor;
export const STRENGTH_OF_SCHEDULE_WEIGHT =
  POWER_RANKING_WEIGHTS.strengthOfSchedule;
export const POINTS_AGAINST_WEIGHT = POWER_RANKING_WEIGHTS.pointsAgainst;
export const BENCH_VALUE_WEIGHT = POWER_RANKING_WEIGHTS.benchValue;

export const POWER_RANKINGS_NORMALIZATION = {
  method: "MIN_MAX",
  scaleMin: 0,
  scaleMax: 100,
  neutralValue: 50,
  direction: "HIGHER_IS_BETTER",
} as const;

export type PowerRankingReadiness = "READY" | "PARTIAL" | "NOT_READY";
export type PowerRankingComponentStatus =
  | "READY"
  | "UNAVAILABLE"
  | "INCOMPLETE"
  | "DERIVED";
export type CohortCompleteness = "COMPLETE" | "INCOMPLETE";

export interface PowerRankingComponent {
  raw: number | null;
  normalized: number | null;
  status: PowerRankingComponentStatus;
  reasons: string[];
  derivedMetadata: {
    cohortCompleteness: CohortCompleteness;
    availableTeamCount: number;
    cohortTeamCount: number;
    normalization: "MIN_MAX" | null;
    direction: "HIGHER_IS_BETTER" | "LOWER_IS_BETTER";
  };
}

export interface PowerRankingRecord {
  wins: number | null;
  losses: number | null;
  ties: number | null;
  games: number;
  winPercentage: number | null;
}

export interface PowerRankingFreshness {
  lastSuccessfulSyncAt: string | null;
  isStale: boolean;
  staleReason: string | null;
  latestFailedAttempt: unknown | null;
}

export interface PowerRankingConfiguration {
  version: typeof POWER_RANKINGS_VERSION;
  weights: typeof POWER_RANKING_WEIGHTS;
  normalization: {
    method: "MIN_MAX";
    scaleMin: 0;
    scaleMax: 100;
    neutralValue: 50;
  };
  tieBreakers: string[];
  sosDefinition: string;
}

type StartingLineupResult = ReturnType<typeof optimizeStartingLineup>;

export interface PowerRankingTeam {
  rank: number | null;
  teamId: string;
  teamName: string;
  powerScore: number | null;
  status: PowerRankingReadiness;
  reasons: string[];
  missingComponents: string[];
  startingRosterValue: number | null;
  startingRosterValueScore: number | null;
  benchValue: number | null;
  benchValueScore: number | null;
  record: PowerRankingRecord;
  recordScore: number | null;
  pointsFor: number | null;
  pointsForScore: number | null;
  pointsAgainst: number | null;
  pointsAgainstScore: number | null;
  strengthOfSchedule: number | null;
  strengthOfScheduleScore: number | null;
  components: {
    startingRosterValue: PowerRankingComponent;
    record: PowerRankingComponent;
    pointsFor: PowerRankingComponent;
    strengthOfSchedule: PowerRankingComponent;
    pointsAgainst: PowerRankingComponent;
    benchValue: PowerRankingComponent;
  };
  optimizer: StartingLineupResult | null;
}

export interface PowerRankingsResult {
  version: typeof POWER_RANKINGS_VERSION;
  calculationVersion: typeof POWER_RANKINGS_VERSION;
  status: PowerRankingReadiness;
  reasons: string[];
  freshness: PowerRankingFreshness;
  configuration: PowerRankingConfiguration;
  cohortCompleteness: CohortCompleteness;
  rankings: PowerRankingTeam[];
}

type AnyRecord = Record<string, unknown>;

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function integer(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed !== null && Number.isInteger(parsed) ? parsed : null;
}

function object(value: unknown): AnyRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as AnyRecord)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function sameIdentity(
  row: { teamId?: unknown; providerTeamId?: unknown },
  teamId: string | null,
  providerTeamId: string | null,
): boolean {
  const rowTeamId = text(row.teamId);
  const rowProviderTeamId = text(row.providerTeamId);

  /*
   * A persisted team ID is authoritative.  Provider IDs are only a fallback
   * for rows that have no stable local identity; otherwise a stale/wrong
   * provider ID must not make two different teams appear identical.
   */
  if (rowTeamId !== null) {
    if (teamId === null || rowTeamId !== teamId) return false;
    return (
      providerTeamId === null ||
      rowProviderTeamId === null ||
      rowProviderTeamId === providerTeamId
    );
  }
  return (
    teamId !== null &&
    providerTeamId !== null &&
    rowProviderTeamId === providerTeamId
  );
}

function referencesIdentity(
  row: { teamId?: unknown; providerTeamId?: unknown },
  teamId: string,
  providerTeamId: string | null,
): boolean {
  const rowTeamId = text(row.teamId);
  if (rowTeamId !== null) return rowTeamId === teamId;
  return providerTeamId !== null && text(row.providerTeamId) === providerTeamId;
}

function normalize(
  values: Array<number | null>,
  statuses: PowerRankingComponentStatus[],
  reasons: string[][],
  direction: "HIGHER_IS_BETTER" | "LOWER_IS_BETTER",
  cohort?: {
    complete: boolean;
    expectedTeamCount: number;
    reasons: string[];
  },
): PowerRankingComponent[] {
  const available = values.filter((value, index) =>
    value !== null &&
    Number.isFinite(value) &&
    statuses[index] !== "UNAVAILABLE" &&
    statuses[index] !== "INCOMPLETE",
  ) as number[];
  const cohortTeamCount = values.length;
  const componentCohortCompleteness: CohortCompleteness =
    available.length === cohortTeamCount && cohortTeamCount > 0
      ? "COMPLETE"
      : "INCOMPLETE";
  const cohortCompleteness: CohortCompleteness =
    componentCohortCompleteness === "COMPLETE" &&
    (cohort?.complete ?? true)
      ? "COMPLETE"
      : "INCOMPLETE";
  const metadataCohortTeamCount = cohort?.expectedTeamCount ?? cohortTeamCount;
  const min = available.length > 0 ? Math.min(...available) : null;
  const max = available.length > 0 ? Math.max(...available) : null;
  const same = min !== null && max !== null && min === max;

  return values.map((raw, index) => {
    const hasValue =
      raw !== null &&
      Number.isFinite(raw) &&
      statuses[index] !== "UNAVAILABLE" &&
      statuses[index] !== "INCOMPLETE";
    let normalized: number | null = null;
    if (hasValue && min !== null && max !== null) {
      // A neutral component is intentional when the available cohort is
      // constant.  Do not round here; only the eventual presentation layer
      // may choose to round the final weighted score.
      normalized = same ? POWER_RANKINGS_NORMALIZATION.neutralValue : ((raw! - min) / (max - min)) * 100;
      if (direction === "LOWER_IS_BETTER") normalized = 100 - normalized;
    }
    return {
      raw,
      normalized,
      status: statuses[index] ?? "UNAVAILABLE",
      reasons: [
        ...reasons[index],
        ...(componentCohortCompleteness === "INCOMPLETE"
          ? [
              `Normalization cohort is incomplete (${available.length}/${cohortTeamCount} teams have this component)`,
            ]
          : []),
        ...(cohort?.complete === false ? cohort.reasons : []),
      ],
      derivedMetadata: {
        cohortCompleteness,
        availableTeamCount: available.length,
        cohortTeamCount: metadataCohortTeamCount,
        normalization: hasValue && min !== null ? "MIN_MAX" : null,
        direction,
      },
    };
  });
}

function unavailableOptimizer(reason: string): StartingLineupResult {
  return {
    status: "NOT_READY",
    startingValue: null,
    benchValue: null,
    starters: [],
    benchPlayerIds: [],
    excludedPlayerIds: [],
    missingPlayerIds: [],
    reasons: [reason],
  } as StartingLineupResult;
}

function standingsRow(
  overview: PowerRankingsOverview,
  teamId: string,
  providerTeamId: string | null,
): AnyRecord | null {
  const matches = overview.standings.rows.filter((candidate) =>
    sameIdentity(candidate, teamId, providerTeamId),
  );
  return matches.length === 1 ? (matches[0] as AnyRecord) : null;
}

function rosterFor(
  overview: PowerRankingsOverview,
  teamId: string,
): PowerRankingsOverview["rosters"][number] | null {
  return overview.rosters.find((roster) => roster.teamId === teamId) ?? null;
}

function sosValues(
  overview: PowerRankingsOverview,
  teamIds: Array<{ teamId: string; providerTeamId: string | null }>,
  now?: Date,
): Array<{ value: number | null; reason: string }> {
  const values = new Map<string, { value: number | null; reason: string }>();
  const pfForTeam = (
    teamId: string | null,
    providerTeamId: string | null,
  ): number | null => {
    if (!teamId && !providerTeamId) return null;
    const matchingRows = overview.standings.rows.filter((candidate) =>
      sameIdentity(candidate, teamId, providerTeamId),
    );
    if (matchingRows.length !== 1) return null;
    return finiteNumber(matchingRows[0]?.pointsFor);
  };

  for (const team of teamIds) {
    /*
     * First identify every COMPLETE game that references the team.  Only then
     * validate its participant shape; filtering malformed games before this
     * point silently biases SOS toward the remaining games.
     */
    const evaluations = overview.matchups
      .filter(
        (matchup) =>
          Array.isArray(matchup.participants) &&
          matchup.participants.some((participant) =>
            referencesIdentity(participant, team.teamId, team.providerTeamId),
          ),
      )
      .map((matchup) => ({
        matchup,
        evaluation: evaluateMatchupFinalization(
          matchup as FinalizationMatchup,
          teamIds,
          overview.league.season,
          now,
        ),
      }));
    const relevant = evaluations.filter(
      ({ evaluation }) => evaluation.completionState === "COMPLETE",
    );
    const malformedRelevant = evaluations.some(
      ({ evaluation }) =>
        evaluation.invalidatesSos,
    );
    if (relevant.length === 0 && !malformedRelevant) {
      values.set(team.teamId, {
        value: null,
        reason: "No completed, unambiguous two-participant matchup is available",
      });
      continue;
    }

    const opponentPoints: number[] = [];
    let invalid = false;
    for (const { matchup } of relevant) {
      if (!Array.isArray(matchup.participants) || matchup.participants.length !== 2) {
        invalid = true;
        break;
      }
      const targetParticipants = matchup.participants.filter((participant) =>
        referencesIdentity(participant, team.teamId, team.providerTeamId),
      );
      if (
        targetParticipants.length !== 1 ||
        !sameIdentity(targetParticipants[0]!, team.teamId, team.providerTeamId)
      ) {
        invalid = true;
        break;
      }
      const opponent = matchup.participants.find(
        (participant) => participant !== targetParticipants[0],
      );
      if (!opponent) {
        invalid = true;
        break;
      }
      const opponentMatches = teamIds.filter((candidate) =>
        sameIdentity(opponent, candidate.teamId, candidate.providerTeamId),
      );
      if (opponentMatches.length !== 1 || opponentMatches[0]!.teamId === team.teamId) {
        invalid = true;
        break;
      }
      const opponentIdentity = opponentMatches[0]!;
      const opponentPf = pfForTeam(
        opponentIdentity.teamId,
        opponentIdentity.providerTeamId,
      );
      // A missing opponent PF invalidates the entire sample for this team.
      // It is not silently dropped, since doing so biases repeat opponents.
      if (opponentPf === null) {
        invalid = true;
        break;
      }
      opponentPoints.push(opponentPf);
    }
    values.set(
      team.teamId,
      invalid || malformedRelevant || opponentPoints.length === 0
        ? {
            value: null,
            reason: invalid
              || malformedRelevant
              ? "A completed matchup is malformed, has conflicting/unknown participants, or lacks opponent Points For"
              : "Opponent Points For is missing for a completed matchup",
          }
        : {
            value: opponentPoints.reduce((sum, point) => sum + point, 0) / opponentPoints.length,
            reason: "",
          },
    );
  }
  return teamIds.map((team) => values.get(team.teamId)!);
}

function freshness(overview: PowerRankingsOverview): PowerRankingFreshness {
  const sync = overview.league.sync;
  const latestAttempt = sync?.lastAttempt ?? null;
  const latestFailedAttempt =
    latestAttempt?.status === "FAILED" ? latestAttempt : null;
  const failedOrPartial =
    latestAttempt?.status === "FAILED" || latestAttempt?.status === "PARTIAL";
  return {
    lastSuccessfulSyncAt: sync?.lastSuccessfulSyncAt ?? null,
    // The overview is authoritative, but keep this invariant at the
    // analytics boundary too: a terminal failed/partial latest attempt means
    // the accepted data is stale even if an older projection omitted the
    // derived boolean.
    isStale: Boolean(sync?.isStale || failedOrPartial),
    staleReason:
      sync?.staleReason ??
      (latestAttempt?.status === "FAILED"
        ? "The latest synchronization failed; showing the last successful data"
        : latestAttempt?.status === "PARTIAL"
          ? "The latest synchronization was partial; some provider sections are incomplete"
          : null),
    latestFailedAttempt,
  };
}

function directScores(
  component: PowerRankingComponent,
): number | null {
  return component.normalized;
}

interface CohortDiagnostics {
  complete: boolean;
  expectedTeamCount: number;
  observedTeamCount: number;
  reasons: string[];
}

function cohortDiagnostics(
  overview: PowerRankingsOverview,
  rawTeamIds: string[],
): CohortDiagnostics {
  const nonEmptyIds = rawTeamIds.filter((teamId) => teamId.length > 0);
  const uniqueTeamIds = [...new Set(nonEmptyIds)];
  const reasons: string[] = [];
  const leagueTeamCount = integer(overview.league.teamCount);
  const settingsTeamCount = integer(overview.league.settings.teamCount);
  const expectedCounts = [
    ["league.teamCount", leagueTeamCount],
    ["settings.teamCount", settingsTeamCount],
  ] as const;
  const presentExpectedCounts = expectedCounts.filter(
    (entry) => entry[1] !== null,
  ) as Array<[string, number]>;

  if (nonEmptyIds.length !== rawTeamIds.length) {
    reasons.push("One or more persisted teams is missing a stable team ID");
  }
  if (uniqueTeamIds.length !== nonEmptyIds.length) {
    reasons.push(
      "Persisted team IDs are duplicated; duplicate stable IDs are excluded from ranking",
    );
  }
  if (presentExpectedCounts.length === 0) {
    reasons.push(
      "Expected league team count is unavailable from both league and settings projections",
    );
  }
  for (const [source, count] of expectedCounts) {
    if (count === null) {
      reasons.push(`Expected team count ${source} is unavailable`);
    }
  }
  const distinctExpectedCounts = [
    ...new Set(presentExpectedCounts.map(([, count]) => count)),
  ];
  if (distinctExpectedCounts.length > 1) {
    reasons.push(
      `Conflicting expected team counts: ${presentExpectedCounts
        .map(([source, count]) => `${source}=${count}`)
        .join(", ")}`,
    );
  }
  const expectedTeamCount =
    distinctExpectedCounts.length > 0
      ? Math.max(...distinctExpectedCounts)
      : uniqueTeamIds.length;
  if (expectedTeamCount <= 0) {
    reasons.push("Expected league team count must be greater than zero");
  }
  if (uniqueTeamIds.length !== expectedTeamCount) {
    reasons.push(
      `Observed unique stable team IDs (${uniqueTeamIds.length}) do not match expected league cohort (${expectedTeamCount})`,
    );
  }

  return {
    complete: reasons.length === 0,
    expectedTeamCount,
    observedTeamCount: uniqueTeamIds.length,
    reasons,
  };
}

/**
 * Calculate deterministic league-relative rankings from one already-authorized
 * overview.  `marketValues` is intentionally an explicit dependency for unit
 * tests and the future valuation provider; the HTTP service never accepts it.
 */
export function calculatePowerRankings(
  overview: PowerRankingsOverview,
  marketValues?: MarketValues,
  options: { now?: Date } = {},
): PowerRankingsResult {
  const rawOverviewTeams = overview.teams.map((team) => ({
    teamId: text(team.id),
    teamName: team.name,
    providerTeamId: text(team.providerTeamId),
  }));
  const cohort = cohortDiagnostics(
    overview,
    rawOverviewTeams.map((team) => team.teamId ?? ""),
  );
  const seenTeamIds = new Set<string>();
  const overviewTeams = rawOverviewTeams.filter((team) => {
    if (team.teamId === null || seenTeamIds.has(team.teamId)) return false;
    seenTeamIds.add(team.teamId);
    return true;
  }) as Array<{
    teamId: string;
    teamName: string;
    providerTeamId: string | null;
  }>;
  const teamIds = overviewTeams.map(({ teamId, providerTeamId }) => ({
    teamId,
    providerTeamId,
  }));

  const leagueValues = object(overview.league.settings?.values);
  // This schedule models NFL regular-season weeks only. An explicitly different
  // season/sport must not acquire completion from an unrelated calendar.
  const regularSeasonClock =
    (leagueValues.season_type != null && leagueValues.season_type !== "regular") ||
    (leagueValues.sport != null && leagueValues.sport !== "nfl")
      ? undefined
      : options.now;
  const sos = sosValues(overview, teamIds, regularSeasonClock);
  const optimizerResults = overviewTeams.map((team) => {
    const roster = rosterFor(overview, team.teamId);
    if (!roster) return unavailableOptimizer("No current roster snapshot is available");
    return optimizeStartingLineup(
      overview.league.settings,
      roster,
      marketValues,
    );
  });

  const rawRecords = overviewTeams.map((team) => {
    const row = standingsRow(overview, team.teamId, team.providerTeamId);
    const wins = integer(row?.wins);
    const losses = integer(row?.losses);
    const ties = integer(row?.ties);
    const hasNegativeRecordValue = [wins, losses, ties].some(
      (value) => value !== null && value < 0,
    );
    const games =
      !hasNegativeRecordValue &&
      wins !== null &&
      losses !== null &&
      ties !== null
        ? wins + losses + ties
        : 0;
    const winPercentage =
      !hasNegativeRecordValue && games > 0
        ? (wins! + 0.5 * ties!) / games
        : null;
    return {
      wins,
      losses,
      ties,
      games,
      winPercentage,
      hasNegativeRecordValue,
      pointsFor: finiteNumber(row?.pointsFor),
      pointsAgainst: finiteNumber(row?.pointsAgainst),
    };
  });

  const marketStarting = optimizerResults.map((result) =>
    result.status === "READY" ? finiteNumber(result.startingValue) : null,
  );
  const marketBench = optimizerResults.map((result) =>
    result.status === "READY" ? finiteNumber(result.benchValue) : null,
  );
  const marketReasons = optimizerResults.map((result, index) => [
    ...(result.reasons ?? []),
    ...(result.status === "READY" && marketStarting[index] === null
      ? ["Optimizer produced a non-finite starting aggregate"]
      : []),
    ...(result.status === "READY" && marketBench[index] === null
      ? ["Optimizer produced a non-finite bench aggregate"]
      : []),
  ]);
  const marketStatuses = optimizerResults.map<PowerRankingComponentStatus>(
    (result, index) =>
      result.status !== "READY"
        ? result.status === "PARTIAL"
          ? "INCOMPLETE"
          : "UNAVAILABLE"
        : marketStarting[index] === null
          ? "UNAVAILABLE"
          : "READY",
  );
  const benchMarketStatuses = optimizerResults.map<PowerRankingComponentStatus>(
    (result, index) =>
      result.status !== "READY"
        ? result.status === "PARTIAL"
          ? "INCOMPLETE"
          : "UNAVAILABLE"
        : marketBench[index] === null
          ? "UNAVAILABLE"
          : "READY",
  );
  const recordStatuses = rawRecords.map<PowerRankingComponentStatus>((record) =>
    record.winPercentage === null ? "UNAVAILABLE" : "DERIVED",
  );
  const pfStatuses = rawRecords.map<PowerRankingComponentStatus>((record) =>
    record.pointsFor === null ? "UNAVAILABLE" : "READY",
  );
  const paStatuses = rawRecords.map<PowerRankingComponentStatus>((record) =>
    record.pointsAgainst === null ? "UNAVAILABLE" : "READY",
  );
  const sosStatuses = sos.map<PowerRankingComponentStatus>((entry) =>
    entry.value === null ? "UNAVAILABLE" : "DERIVED",
  );

  const componentsByName = {
    startingRosterValue: normalize(
      marketStarting,
      marketStatuses,
      marketReasons,
      "HIGHER_IS_BETTER",
      cohort,
    ),
    record: normalize(
      rawRecords.map((record) => record.winPercentage),
      recordStatuses,
      rawRecords.map((record) =>
        record.winPercentage === null
          ? [
              record.hasNegativeRecordValue
                ? "Wins, losses, and ties cannot be negative"
                : "No games have been completed for this team",
            ]
          : [],
      ),
      "HIGHER_IS_BETTER",
      cohort,
    ),
    pointsFor: normalize(
      rawRecords.map((record) => record.pointsFor),
      pfStatuses,
      rawRecords.map((record) =>
        record.pointsFor === null ? ["Persisted Points For is unavailable"] : [],
      ),
      "HIGHER_IS_BETTER",
      cohort,
    ),
    strengthOfSchedule: normalize(
      sos.map((entry) => entry.value),
      sosStatuses,
      sos.map((entry) => (entry.reason ? [entry.reason] : [])),
      "HIGHER_IS_BETTER",
      cohort,
    ),
    pointsAgainst: normalize(
      rawRecords.map((record) => record.pointsAgainst),
      paStatuses,
      rawRecords.map((record) =>
        record.pointsAgainst === null
          ? ["Persisted Points Against is unavailable"]
          : [],
      ),
      "LOWER_IS_BETTER",
      cohort,
    ),
    benchValue: normalize(
      marketBench,
      benchMarketStatuses,
      marketReasons,
      "HIGHER_IS_BETTER",
      cohort,
    ),
  };

  const componentNames = [
    "startingRosterValue",
    "record",
    "pointsFor",
    "strengthOfSchedule",
    "pointsAgainst",
    "benchValue",
  ] as const;
  const cohortCompleteness: CohortCompleteness = componentNames.every((name) =>
    componentsByName[name].every(
      (component) => component.derivedMetadata.cohortCompleteness === "COMPLETE",
    ),
  )
    ? "COMPLETE"
    : "INCOMPLETE";

  const teamRows: PowerRankingTeam[] = overviewTeams.map((team, index) => {
    const components = {
      startingRosterValue: componentsByName.startingRosterValue[index]!,
      record: componentsByName.record[index]!,
      pointsFor: componentsByName.pointsFor[index]!,
      strengthOfSchedule: componentsByName.strengthOfSchedule[index]!,
      pointsAgainst: componentsByName.pointsAgainst[index]!,
      benchValue: componentsByName.benchValue[index]!,
    };
    const missingComponents = componentNames.filter(
      (name) =>
        components[name].raw === null ||
        components[name].normalized === null ||
        components[name].derivedMetadata.cohortCompleteness !== "COMPLETE" ||
        components[name].status === "INCOMPLETE" ||
        components[name].status === "UNAVAILABLE",
    );
    const allComponentsReady = missingComponents.length === 0;
    const rowReasons = componentNames.flatMap((name) => components[name].reasons);
    const explicitlyMissingMarketValues = marketValues === undefined;
    const teamStatus: PowerRankingReadiness =
      allComponentsReady && cohort.complete
        ? "READY"
        : explicitlyMissingMarketValues ||
            missingComponents.length === componentNames.length
          ? "NOT_READY"
          : "PARTIAL";
    if (allComponentsReady && !cohort.complete) {
      rowReasons.push(
        "Team inputs are locally complete, but the persisted league cohort is incomplete; rank and score are blocked",
      );
    }
    const startingValue =
      optimizerResults[index]?.status === "READY"
        ? finiteNumber(optimizerResults[index]?.startingValue)
        : null;
    const benchValue =
      optimizerResults[index]?.status === "READY"
        ? finiteNumber(optimizerResults[index]?.benchValue)
        : null;
    return {
      rank: null,
      teamId: team.teamId,
      teamName: team.teamName,
      powerScore: null,
      status: teamStatus,
      reasons: [...new Set(rowReasons)],
      missingComponents,
      startingRosterValue: startingValue,
      startingRosterValueScore: directScores(components.startingRosterValue),
      benchValue,
      benchValueScore: directScores(components.benchValue),
      record: {
        wins: rawRecords[index]!.wins,
        losses: rawRecords[index]!.losses,
        ties: rawRecords[index]!.ties,
        games: rawRecords[index]!.games,
        winPercentage: rawRecords[index]!.winPercentage,
      },
      recordScore: directScores(components.record),
      pointsFor: rawRecords[index]!.pointsFor,
      pointsForScore: directScores(components.pointsFor),
      pointsAgainst: rawRecords[index]!.pointsAgainst,
      pointsAgainstScore: directScores(components.pointsAgainst),
      strengthOfSchedule: sos[index]!.value,
      strengthOfScheduleScore: directScores(components.strengthOfSchedule),
      components,
      optimizer: optimizerResults[index] ?? null,
    };
  });

  const rankingBlockReasons: string[] = [];
  if (!cohort.complete) {
    rankingBlockReasons.push(...cohort.reasons);
  }
  if (cohortCompleteness !== "COMPLETE") {
    rankingBlockReasons.push(
      "Normal ranking is blocked until every team has a complete component cohort",
    );
  }
  if (marketValues === undefined) {
    rankingBlockReasons.push(
      "Player market values are not available; no Power Score or rank is fabricated",
    );
  }
  const allTeamsReady =
    cohort.complete &&
    cohortCompleteness === "COMPLETE" &&
    teamRows.length > 0 &&
    teamRows.every((team) => team.status === "READY");
  let rankingsReady = allTeamsReady;
  if (allTeamsReady) {
    for (const team of teamRows) {
      const weighted = [
        [team.components.startingRosterValue.normalized, POWER_RANKING_WEIGHTS.startingRosterValue],
        [team.components.record.normalized, POWER_RANKING_WEIGHTS.record],
        [team.components.pointsFor.normalized, POWER_RANKING_WEIGHTS.pointsFor],
        [team.components.strengthOfSchedule.normalized, POWER_RANKING_WEIGHTS.strengthOfSchedule],
        [team.components.pointsAgainst.normalized, POWER_RANKING_WEIGHTS.pointsAgainst],
        [team.components.benchValue.normalized, POWER_RANKING_WEIGHTS.benchValue],
      ] as const;
      const score = weighted.reduce(
        (sum, [value, weight]) => sum + value! * weight,
        0,
      );
      if (!Number.isFinite(score)) {
        rankingsReady = false;
        team.powerScore = null;
        team.status = marketValues === undefined ? "NOT_READY" : "PARTIAL";
        team.reasons.push("Weighted Power Score was non-finite");
      } else {
        team.powerScore = score;
      }
    }
    if (rankingsReady) {
      const ordered = [...teamRows].sort((left, right) => {
      const score = (right.powerScore ?? -Infinity) - (left.powerScore ?? -Infinity);
      if (score !== 0) return score;
      const start =
        (right.startingRosterValueScore ?? -Infinity) -
        (left.startingRosterValueScore ?? -Infinity);
      if (start !== 0) return start;
      const record =
        (right.recordScore ?? -Infinity) - (left.recordScore ?? -Infinity);
      if (record !== 0) return record;
      const pf =
        (right.pointsForScore ?? -Infinity) -
        (left.pointsForScore ?? -Infinity);
      if (pf !== 0) return pf;
      return left.teamId.localeCompare(right.teamId);
      });
      ordered.forEach((team, index) => {
        team.rank = index + 1;
      });
    }
  }

  const allMarketMissing = teamRows.every(
    (team) =>
      team.components.startingRosterValue.raw === null &&
      team.components.benchValue.raw === null,
  );
  const status: PowerRankingReadiness = rankingsReady
    ? "READY"
    : marketValues === undefined || allMarketMissing
      ? "NOT_READY"
      : "PARTIAL";

  if (status === "PARTIAL") {
    rankingBlockReasons.push(
      "Some team inputs are available, but incomplete teams receive no fabricated score or rank",
    );
  }

  const orderedRankings = [...teamRows].sort((left, right) => {
    const leftScore = finiteNumber(left.powerScore);
    const rightScore = finiteNumber(right.powerScore);
    if (leftScore !== null && rightScore !== null && leftScore !== rightScore) {
      return rightScore - leftScore;
    }
    if (leftScore !== null && rightScore === null) return -1;
    if (leftScore === null && rightScore !== null) return 1;
    if (left.rank !== null && right.rank !== null && left.rank !== right.rank) {
      return left.rank - right.rank;
    }
    if (left.rank !== null && right.rank === null) return -1;
    if (left.rank === null && right.rank !== null) return 1;
    return left.teamId.localeCompare(right.teamId);
  });

  return {
    version: POWER_RANKINGS_VERSION,
    calculationVersion: POWER_RANKINGS_VERSION,
    status,
    reasons: [...new Set(rankingBlockReasons)],
    freshness: freshness(overview),
    configuration: {
      version: POWER_RANKINGS_VERSION,
      weights: POWER_RANKING_WEIGHTS,
      normalization: {
        method: POWER_RANKINGS_NORMALIZATION.method,
        scaleMin: POWER_RANKINGS_NORMALIZATION.scaleMin,
        scaleMax: POWER_RANKINGS_NORMALIZATION.scaleMax,
        neutralValue: POWER_RANKINGS_NORMALIZATION.neutralValue,
      },
      tieBreakers: [
        "powerScore descending",
        "startingRosterValueScore descending",
        "recordScore descending",
        "pointsForScore descending",
        "teamId lexical ascending",
      ],
      sosDefinition:
        "Average persisted opponent season Points For for each completed unambiguous two-participant matchup; repeat opponents count per game. " +
        FINALIZATION_RULE_DESCRIPTION,
    },
    cohortCompleteness,
    rankings: orderedRankings,
  };
}

/** Alias retained for callers that use the domain noun rather than calculate. */
export const calculatePowerRanking = calculatePowerRankings;
