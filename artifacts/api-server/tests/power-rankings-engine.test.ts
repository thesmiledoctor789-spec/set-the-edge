import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  calculatePowerRankings,
  type PowerRankingsOverview,
} from "../src/lib/powerRankingsEngine";

function overview(): PowerRankingsOverview {
  const player = (teamId: string, id: string, status: "STARTER" | "BENCH") => ({
    id: `${teamId}-${id}`,
    canonicalPlayerId: id,
    providerPlayerId: `${id}-provider`,
    displayName: id,
    position: "RB",
    eligiblePositions: ["RB"],
    nflTeam: "TST",
    rosterStatus: status,
    lineupStatus: status,
    resolutionStatus: "RESOLVED",
  });
  const roster = (teamId: string, start: string, bench: string) => ({
    teamId,
    snapshotId: `${teamId}-snapshot`,
    capturedAt: "2025-01-01T00:00:00.000Z",
    scoringPeriod: 1,
    source: "local",
    players: [player(teamId, start, "STARTER"), player(teamId, bench, "BENCH")],
    slots: [],
  });
  return {
    league: {
      id: "league",
      name: "Power Test",
      provider: "local",
      providerLeagueId: "local",
      season: "2025",
      status: "SYNCED",
      teamCount: 2,
      settings: {
        id: "settings",
        revision: 1,
        scoringFormat: "Half PPR",
        pprValue: 0.5,
        teamCount: 2,
        qbSlots: 0,
        rbSlots: 1,
        wrSlots: 0,
        teSlots: 0,
        flexSlots: 0,
        superflex: false,
        kSlots: 0,
        defSlots: 0,
        benchSpots: 1,
        values: { rosterPositions: ["RB", "BN"] },
        source: "local",
      },
      access: {
        role: "owner",
        selectedTeamId: null,
        selectedTeam: null,
        ownershipVerified: false,
      },
      lastSuccessfulImport: null,
    },
    teams: [
      {
        id: "team-a",
        providerTeamId: "a",
        teamKey: "a",
        name: "A",
        managerName: null,
        source: "local",
        isSelected: false,
        ownershipVerified: false,
      },
      {
        id: "team-b",
        providerTeamId: "b",
        teamKey: "b",
        name: "B",
        managerName: null,
        source: "local",
        isSelected: false,
        ownershipVerified: false,
      },
    ],
    observedWeek: 1,
    standings: {
      rankSource: "UNAVAILABLE",
      rows: [
        {
          id: "standing-a",
          teamId: "team-a",
          providerTeamId: "a",
          teamName: "A",
          managerName: null,
          rank: null,
          wins: 1,
          losses: 0,
          ties: 0,
          pointsFor: 200,
          pointsAgainst: 100,
        },
        {
          id: "standing-b",
          teamId: "team-b",
          providerTeamId: "b",
          teamName: "B",
          managerName: null,
          rank: null,
          wins: 0,
          losses: 1,
          ties: 0,
          pointsFor: 100,
          pointsAgainst: 200,
        },
      ],
    },
    matchups: [
      {
        id: "matchup-1",
        season: 2025,
        week: 1,
        matchupId: "1",
        completionState: "COMPLETE",
        participants: [
          {
            teamId: "team-a",
            providerTeamId: "a",
            teamName: "A",
            points: 100,
            customPoints: null,
            score: 100,
          },
          {
            teamId: "team-b",
            providerTeamId: "b",
            teamName: "B",
            points: 90,
            customPoints: null,
            score: 90,
          },
        ],
      },
    ],
    rosters: [roster("team-a", "a-start", "a-bench"), roster("team-b", "b-start", "b-bench")],
  } as PowerRankingsOverview;
}

test("calculates exact weighted scores without intermediate rounding", () => {
  const result = calculatePowerRankings(
    overview(),
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.rankings[0]?.teamId, "team-a");
  assert.equal(result.rankings[0]?.powerScore, 85);
  assert.equal(result.rankings[0]?.rank, 1);
  assert.equal(result.rankings[1]?.powerScore, 15);
  assert.equal(result.rankings[0]?.components.pointsAgainst.normalized, 100);
  assert.equal(result.rankings[1]?.components.pointsAgainst.normalized, 0);
});

test("derives a valid historical UNKNOWN matchup after the DraftIQu cutoff", () => {
  const fixture = overview();
  fixture.league.season = "2026";
  fixture.matchups[0]!.season = 2026;
  fixture.matchups[0]!.completionState = "UNKNOWN";
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
    { now: new Date("2026-09-16T00:00:00.000Z") },
  );
  assert.equal(result.status, "READY");
  assert.equal(result.rankings.every((team) => team.strengthOfSchedule !== null), true);
  assert.equal(result.rankings.every((team) => team.powerScore !== null), true);
  assert.equal(result.configuration.version, "1.0");
  assert.deepEqual(result.configuration.weights, {
    startingRosterValue: 0.35,
    record: 0.2,
    pointsFor: 0.15,
    strengthOfSchedule: 0.15,
    pointsAgainst: 0.1,
    benchValue: 0.05,
  });
});

test("keeps a current-week UNKNOWN matchup out before its cutoff", () => {
  const fixture = overview();
  fixture.league.season = "2026";
  fixture.matchups[0]!.season = 2026;
  fixture.matchups[0]!.week = 2;
  fixture.matchups[0]!.completionState = "UNKNOWN";
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
    { now: new Date("2026-09-21T23:00:00.000Z") },
  );
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rankings.every((team) => team.strengthOfSchedule === null), true);
  assert.equal(result.rankings.every((team) => team.powerScore === null), true);
});

test("does not apply NFL regular-season cutoffs to explicit postseason or other sports", () => {
  for (const values of [
    { sport: "nfl", season_type: "post" },
    { sport: "nba", season_type: "regular" },
  ]) {
    const fixture = overview();
    fixture.league.season = "2026";
    fixture.league.settings.values = { ...fixture.league.settings.values, ...values };
    fixture.matchups[0]!.season = 2026;
    fixture.matchups[0]!.completionState = "UNKNOWN";
    const result = calculatePowerRankings(
      fixture,
      new Map([["a-start", 100], ["a-bench", 50], ["b-start", 50], ["b-bench", 20]]),
      { now: new Date("2026-09-16T00:00:00Z") },
    );
    assert.equal(result.rankings.every((team) => team.strengthOfSchedule === null), true);
    assert.equal(result.rankings.every((team) => team.powerScore === null), true);
  }
});

test("invalidates SOS rather than shrinking the sample for malformed finalized matchups", () => {
  const fixture = overview();
  fixture.league.season = "2026";
  fixture.matchups[0]!.season = 2026;
  fixture.matchups[0]!.completionState = "UNKNOWN";
  fixture.matchups[0]!.participants[1]!.teamId = "team-a";
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
    { now: new Date("2026-09-16T00:00:00.000Z") },
  );
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rankings.every((team) => team.strengthOfSchedule === null), true);
  assert.equal(
    result.rankings.some((team) =>
      team.components.strengthOfSchedule.reasons.some((reason) =>
        reason.includes("malformed"),
      ),
    ),
    true,
  );
});

test("counts repeated completed opponents per game and uses season PF, not matchup points", () => {
  const fixture = overview();
  fixture.league.season = "2026";
  fixture.matchups[0]!.season = 2026;
  fixture.matchups[0]!.completionState = "UNKNOWN";
  fixture.matchups.push({
    ...fixture.matchups[0]!,
    id: "matchup-2",
    matchupId: "2",
    week: 2,
    participants: fixture.matchups[0]!.participants.map((participant) => ({
      ...participant,
      points: (participant.points ?? 0) + 999,
      score: (participant.score ?? 0) + 999,
    })),
  });
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
    { now: new Date("2026-09-23T00:00:00.000Z") },
  );
  const teamA = result.rankings.find((team) => team.teamId === "team-a")!;
  const teamB = result.rankings.find((team) => team.teamId === "team-b")!;
  assert.equal(teamA.strengthOfSchedule, 100);
  assert.equal(teamB.strengthOfSchedule, 200);
  assert.equal(result.status, "READY");
});

test("keeps non-market components visible while HTTP-style calculation is not ready", () => {
  const result = calculatePowerRankings(overview());
  assert.equal(result.status, "NOT_READY");
  assert.equal(result.rankings[0]?.powerScore, null);
  assert.equal(result.rankings[0]?.rank, null);
  assert.equal(result.rankings[0]?.components.pointsFor.normalized, 100);
  assert.equal(result.rankings[0]?.components.startingRosterValue.raw, null);
  assert.equal(result.rankings[0]?.components.startingRosterValue.normalized, null);
});

test("does not let excluded K/DEF values mask UNKNOWN SOS", () => {
  const fixture = overview();
  fixture.league.settings.values = {
    rosterPositions: ["RB", "K", "DEF", "BN"],
  };
  for (const roster of fixture.rosters) {
    const prefix = roster.teamId === "team-a" ? "a" : "b";
    roster.players.push(
      {
        id: `${prefix}-k-row`,
        canonicalPlayerId: `${prefix}-k`,
        providerPlayerId: `${prefix}-k-provider`,
        displayName: `${prefix}-k`,
        position: "PK",
        eligiblePositions: ["K"],
        nflTeam: "TST",
        rosterStatus: "BENCH",
        lineupStatus: "BENCH",
        resolutionStatus: "RESOLVED",
      },
      {
        id: `${prefix}-def-row`,
        canonicalPlayerId: `${prefix}-def`,
        providerPlayerId: `${prefix}-def-provider`,
        displayName: `${prefix}-def`,
        position: "D/ST",
        eligiblePositions: ["DEF"],
        nflTeam: "TST",
        rosterStatus: "BENCH",
        lineupStatus: "BENCH",
        resolutionStatus: "RESOLVED",
      },
    );
  }
  fixture.matchups[0]!.completionState = "UNKNOWN";

  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 0],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
      // Deliberately omit K/DEF values.
    ]),
  );

  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rankings.every((row) => row.powerScore === null), true);
  assert.equal(result.rankings.every((row) => row.optimizer?.status === "READY"), true);
  for (const row of result.rankings) {
    assert.deepEqual(
      row.optimizer?.starters
        .filter((starter) => starter.canonicalPlayerId.endsWith("-k") || starter.canonicalPlayerId.endsWith("-def"))
        .map((starter) => starter.marketValue),
      [null, null],
    );
    assert.deepEqual(
      row.optimizer?.excludedPlayerIds.filter((id) => id.endsWith("-k") || id.endsWith("-def")).sort(),
      [`${row.teamId === "team-a" ? "a" : "b"}-def`, `${row.teamId === "team-a" ? "a" : "b"}-k`],
    );
  }
});

test("absent selected-format players permit full market normalization without redistributing UNKNOWN SOS", () => {
  const fixture = overview();
  fixture.matchups[0]!.completionState = "UNKNOWN";
  // Both players on team A are absent; team B has one positive and one explicit zero.
  const result = calculatePowerRankings(
    fixture,
    new Map([["b-start", 50], ["b-bench", 0]]),
  );
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.version, "1.0");
  assert.equal(result.calculationVersion, "1.0");
  assert.deepEqual(result.configuration.weights, {
    startingRosterValue: 0.35,
    record: 0.2,
    pointsFor: 0.15,
    strengthOfSchedule: 0.15,
    pointsAgainst: 0.1,
    benchValue: 0.05,
  });
  for (const team of result.rankings) {
    assert.equal(team.optimizer?.status, "READY");
    assert.deepEqual(team.optimizer?.missingPlayerIds, []);
    assert.equal(team.components.startingRosterValue.status, "READY");
    assert.equal(team.components.benchValue.status, "READY");
    assert.equal(team.components.benchValue.raw, 0);
    assert.equal(team.components.benchValue.normalized, 50);
    assert.equal(team.strengthOfSchedule, null);
    assert.equal(team.components.strengthOfSchedule.normalized, null);
    assert.equal(team.powerScore, null);
    assert.equal(team.rank, null);
    assert.deepEqual(team.missingComponents, ["strengthOfSchedule"]);
  }
  const a = result.rankings.find((team) => team.teamId === "team-a")!;
  const b = result.rankings.find((team) => team.teamId === "team-b")!;
  assert.equal(a.startingRosterValue, 0);
  assert.equal(a.startingRosterValueScore, 0);
  assert.equal(b.startingRosterValue, 50);
  assert.equal(b.startingRosterValueScore, 100);
});

test("equal component values receive neutral 50 and stable lexical ties", () => {
  const fixture = overview();
  fixture.standings.rows.forEach((row) => {
    row.wins = 1;
    row.losses = 1;
    row.pointsFor = 100;
    row.pointsAgainst = 100;
  });
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 10],
      ["a-bench", 10],
      ["b-start", 10],
      ["b-bench", 10],
    ]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.rankings[0]?.teamId, "team-a");
  assert.equal(result.rankings[0]?.components.record.normalized, 50);
  assert.equal(result.rankings[1]?.components.pointsAgainst.normalized, 50);
});

test("invalidates SOS when any completed opponent Points For is missing", () => {
  const fixture = overview();
  fixture.standings.rows[1]!.pointsFor = null;
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rankings[0]?.components.strengthOfSchedule.raw, null);
  assert.equal(result.rankings[0]?.powerScore, null);
  assert.ok(
    result.rankings[0]?.components.strengthOfSchedule.reasons.some((reason) =>
      reason.toLowerCase().includes("opponent points for"),
    ),
    JSON.stringify(result.rankings[0]?.components.strengthOfSchedule.reasons),
  );
});

test("labels an incomplete normalization cohort and blocks all normal ranks", () => {
  const fixture = overview();
  fixture.standings.rows[1]!.pointsAgainst = null;
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.cohortCompleteness, "INCOMPLETE");
  assert.equal(result.rankings.every((row) => row.rank === null), true);
  assert.equal(
    result.rankings[0]?.components.pointsAgainst.derivedMetadata
      .cohortCompleteness,
    "INCOMPLETE",
  );
});

test("marks failed latest synchronization stale without refreshing a provider", () => {
  const fixture = overview();
  fixture.league.sync = {
    lastSuccessfulSyncAt: "2025-01-01T00:00:00.000Z",
    lastAttempt: {
      id: "failed-run",
      status: "FAILED",
      startedAt: "2025-01-02T00:00:00.000Z",
      completedAt: "2025-01-02T00:01:00.000Z",
      season: "2025",
      week: 2,
      counts: {},
      warnings: [],
      error: "provider unavailable",
    },
    isStale: false,
    staleReason: null,
  };
  const result = calculatePowerRankings(fixture);
  assert.equal(result.freshness.isStale, true);
  assert.equal(result.freshness.latestFailedAttempt?.id, "failed-run");
});

test("downgrades a team to PARTIAL when Points Against is missing", () => {
  const fixture = overview();
  fixture.standings.rows[0]!.pointsAgainst = null;
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  const teamA = result.rankings.find((row) => row.teamId === "team-a")!;
  assert.equal(result.status, "PARTIAL");
  assert.equal(teamA.status, "PARTIAL");
  assert.equal(teamA.powerScore, null);
  assert.equal(teamA.rank, null);
  assert.ok(teamA.missingComponents.includes("pointsAgainst"));
});

test("invalidates SOS after a later completed game has missing opponent Points For", () => {
  const fixture = overview();
  fixture.league.teamCount = 3;
  fixture.league.settings.teamCount = 3;
  fixture.teams.push({
    id: "team-c",
    providerTeamId: "c",
    teamKey: "c",
    name: "C",
    managerName: null,
    source: "local",
    isSelected: false,
    ownershipVerified: false,
  });
  fixture.rosters.push({
    teamId: "team-c",
    snapshotId: "team-c-snapshot",
    capturedAt: "2025-01-01T00:00:00.000Z",
    scoringPeriod: 1,
    source: "local",
    players: [
      {
        id: "c-start-row",
        canonicalPlayerId: "c-start",
        providerPlayerId: "c-start-provider",
        displayName: "c-start",
        position: "RB",
        eligiblePositions: ["RB"],
        nflTeam: "TST",
        rosterStatus: "STARTER",
        lineupStatus: "STARTER",
        resolutionStatus: "RESOLVED",
      },
      {
        id: "c-bench-row",
        canonicalPlayerId: "c-bench",
        providerPlayerId: "c-bench-provider",
        displayName: "c-bench",
        position: "RB",
        eligiblePositions: ["RB"],
        nflTeam: "TST",
        rosterStatus: "BENCH",
        lineupStatus: "BENCH",
        resolutionStatus: "RESOLVED",
      },
    ],
    slots: [],
  });
  fixture.standings.rows.push({
    id: "standing-c",
    teamId: "team-c",
    providerTeamId: "c",
    teamName: "C",
    managerName: null,
    rank: null,
    wins: 0,
    losses: 2,
    ties: 0,
    pointsFor: null,
    pointsAgainst: 300,
  });
  fixture.matchups.push({
    id: "matchup-a-c",
    season: 2025,
    week: 2,
    matchupId: "2",
    completionState: "COMPLETE",
    participants: [
      {
        teamId: "team-a",
        providerTeamId: "a",
        teamName: "A",
        points: 80,
        customPoints: null,
        score: 80,
      },
      {
        teamId: "team-c",
        providerTeamId: "c",
        teamName: "C",
        points: 70,
        customPoints: null,
        score: 70,
      },
    ],
  });
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
      ["c-start", 40],
      ["c-bench", 10],
    ]),
  );
  const teamA = result.rankings.find((row) => row.teamId === "team-a")!;
  assert.equal(teamA.strengthOfSchedule, null);
  assert.equal(teamA.components.strengthOfSchedule.raw, null);
  assert.ok(
    teamA.components.strengthOfSchedule.reasons.some((reason) =>
      reason.toLowerCase().includes("opponent points for"),
    ),
  );
});

test("uses persisted expected team counts and unique stable IDs for cohort readiness", () => {
  const fixture = overview();
  fixture.league.teamCount = 3;
  fixture.league.settings.teamCount = 3;
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.equal(result.cohortCompleteness, "INCOMPLETE");
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rankings.every((row) => row.rank === null && row.powerScore === null), true);
  assert.equal(result.rankings.every((row) => row.status === "NOT_READY"), true);
  assert.equal(
    result.rankings[0]?.components.pointsFor.derivedMetadata.cohortTeamCount,
    3,
  );
  assert.ok(result.reasons.some((reason) => reason.includes("Observed unique stable team IDs")));

  const duplicate = overview();
  duplicate.teams.push({ ...duplicate.teams[0]!, providerTeamId: "conflicting-provider" });
  duplicate.league.teamCount = 2;
  duplicate.league.settings.teamCount = 2;
  const duplicateResult = calculatePowerRankings(
    duplicate,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.equal(duplicateResult.cohortCompleteness, "INCOMPLETE");
  assert.ok(duplicateResult.reasons.some((reason) => reason.includes("duplicated")));

  const conflictingCounts = overview();
  conflictingCounts.league.settings.teamCount = 3;
  const conflictingResult = calculatePowerRankings(
    conflictingCounts,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.ok(conflictingResult.reasons.some((reason) => reason.includes("Conflicting expected team counts")));
  assert.equal(conflictingResult.rankings.every((row) => row.rank === null), true);
});

test("invalidates every malformed COMPLETE game involving a team", () => {
  for (const malformedParticipants of [
    [
      { teamId: "team-a", providerTeamId: "a" },
      { teamId: "team-b", providerTeamId: "b" },
      { teamId: "unknown", providerTeamId: "unknown" },
    ],
    [
      { teamId: "team-a", providerTeamId: "a" },
      { teamId: "team-a", providerTeamId: "a" },
    ],
    [
      { teamId: "team-a", providerTeamId: "a" },
      { teamId: "unknown", providerTeamId: "unknown" },
    ],
  ]) {
    const fixture = overview();
    fixture.matchups.push({
      id: `malformed-${malformedParticipants.length}`,
      season: 2025,
      week: 2,
      matchupId: `malformed-${malformedParticipants.length}`,
      completionState: "COMPLETE",
      participants: malformedParticipants.map((participant) => ({
        ...participant,
        teamName: participant.teamId,
        points: 10,
        customPoints: null,
        score: 10,
      })),
    });
    const result = calculatePowerRankings(
      fixture,
      new Map([
        ["a-start", 100],
        ["a-bench", 50],
        ["b-start", 50],
        ["b-bench", 20],
      ]),
    );
    assert.equal(result.rankings.find((row) => row.teamId === "team-a")?.strengthOfSchedule, null);
    assert.ok(
      result.rankings
        .find((row) => row.teamId === "team-a")
        ?.components.strengthOfSchedule.reasons.some((reason) =>
          reason.includes("malformed"),
        ),
    );
  }
});

test("fails closed on stable/provider identity conflicts and negative WLT", () => {
  const identityConflict = overview();
  identityConflict.standings.rows[0]!.providerTeamId = "wrong-provider";
  const identityResult = calculatePowerRankings(
    identityConflict,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.equal(identityResult.rankings.find((row) => row.teamId === "team-a")?.recordScore, null);

  const negativeRecord = overview();
  negativeRecord.standings.rows[0]!.wins = -1;
  const negativeResult = calculatePowerRankings(
    negativeRecord,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  const negativeTeam = negativeResult.rankings.find((row) => row.teamId === "team-a")!;
  assert.equal(negativeTeam.record.winPercentage, null);
  assert.equal(negativeTeam.recordScore, null);
  assert.ok(negativeTeam.components.record.reasons.some((reason) => reason.includes("cannot be negative")));
});

test("returns ranked rows by score rather than original team input order", () => {
  const fixture = overview();
  fixture.teams.reverse();
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", 100],
      ["a-bench", 50],
      ["b-start", 50],
      ["b-bench", 20],
    ]),
  );
  assert.deepEqual(
    result.rankings.map((row) => [row.teamId, row.rank]),
    [
      ["team-a", 1],
      ["team-b", 2],
    ],
  );
});

test("guards non-finite optimizer aggregates instead of exposing false READY data", () => {
  const fixture = overview();
  fixture.league.settings.rbSlots = 2;
  fixture.league.settings.benchSpots = 1;
  fixture.league.settings.values = { rosterPositions: ["RB", "RB", "BN"] };
  for (const roster of fixture.rosters) {
    const teamPrefix = roster.teamId === "team-a" ? "a" : "b";
    roster.players.push({
      id: `${teamPrefix}-extra-row`,
      canonicalPlayerId: `${teamPrefix}-extra`,
      providerPlayerId: `${teamPrefix}-extra-provider`,
      displayName: `${teamPrefix}-extra`,
      position: "RB",
      eligiblePositions: ["RB"],
      nflTeam: "TST",
      rosterStatus: "BENCH",
      lineupStatus: "BENCH",
      resolutionStatus: "RESOLVED",
    });
  }
  const maxValue = Number.MAX_VALUE;
  const result = calculatePowerRankings(
    fixture,
    new Map([
      ["a-start", maxValue],
      ["a-bench", maxValue],
      ["a-extra", maxValue],
      ["b-start", maxValue],
      ["b-bench", maxValue],
      ["b-extra", maxValue],
    ]),
  );
  assert.equal(result.status, "NOT_READY");
  assert.equal(result.rankings.every((row) => row.powerScore === null), true);
  for (const row of result.rankings) {
    assert.equal(row.optimizer?.status, "NOT_READY");
    assert.equal(row.optimizer?.startingValue, null);
    assert.equal(row.optimizer?.benchValue, null);
  }
  assert.equal(
    result.rankings.every(
      (row) =>
        row.components.startingRosterValue.raw === null &&
        row.components.startingRosterValue.status !== "READY",
    ),
    true,
  );
});