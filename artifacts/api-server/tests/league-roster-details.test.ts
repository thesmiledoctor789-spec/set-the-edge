import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  adaptPersistedMarketValueRows,
  type PersistedMarketValueRow,
} from "../src/lib/marketValues";
import {
  decorateRosterPlayerForMarketValue,
  addLeagueRosterMarketValues,
} from "../src/lib/leagueRosterDetails";
import {
  deriveMatchupResults,
  matchupHistoryByTeam,
  persistedLineupPlayers,
} from "../src/lib/leagueOverview";
import { optimizeStartingLineup } from "../src/lib/powerRankingsOptimizer";

test("TE premium propagates once through roster totals, trades and waiver assets with raw provider values intact", async () => {
  const rows = ["QB", "TE", "K", "DEF"].map((position) => ({
    ...valueRow(position, 100), raw_metadata: { player: { position } },
  }));
  const client = { query: async (sql: string) => ({
    rows: sql.includes("FROM market_value_snapshot_players") ? rows
      : sql.includes("FROM global_market_players") || sql.includes("FROM global_market_snapshots") ? [] : [{
      id: "snapshot", context: {}, retrieved_at: "2025-09-01", last_observed_at: "2025-09-01",
    }],
  }) } as unknown as Parameters<typeof addLeagueRosterMarketValues>[0];
  const settings = {
    id: "settings", revision: 1, scoringFormat: "Custom", pprValue: 0,
    teamCount: 12, qbSlots: 1, rbSlots: 0, wrSlots: 0, teSlots: 1,
    flexSlots: 0, superflex: false, kSlots: 1, defSlots: 1, benchSpots: 1,
    source: "local",
    values: { type: 0, rosterPositions: ["QB", "TE", "K", "DEF", "BN"], scoringSettings: { rec: 0, bonus_rec_te: 0.5 } },
  };
  const asset = { kind: "PLAYER" as const, ...rosterPlayer("TE", "TE") };
  const result = await addLeagueRosterMarketValues(client, { season: 2025, settings }, [{
    teamId: "team", snapshotId: "roster", capturedAt: "2025-09-01", scoringPeriod: 1, source: "local",
    players: [...["QB", "TE", "K", "DEF"].map((p) => rosterPlayer(p, p)), rosterPlayer("missing", "TE")], slots: [],
  }], [], {
    availability: "AVAILABLE", capturedAt: null, trades: [{
      id: "trade", occurredAt: null, week: 1, status: null, warnings: [],
      teams: [{ teamId: "team", providerTeamId: "1", teamName: null, sent: [asset], received: [asset] }],
    }],
  }, {
    availability: "AVAILABLE", capturedAt: null, transactions: [{
      id: "waiver", teams: [{ added: [asset], dropped: [asset] }],
    }],
  } as unknown as Parameters<typeof addLeagueRosterMarketValues>[5]);
  const roster = result.rosters[0]!;
  assert.equal(roster.startingMarketValue, 214.9);
  assert.equal(roster.benchMarketValue, 0);
  for (const p of [roster.players[1]!, result.tradeHistory!.trades[0]!.teams[0]!.sent[0]!,
    result.tradeHistory!.trades[0]!.teams[0]!.received[0]!,
    result.waiverHistory!.transactions[0]!.teams[0]!.added[0]!,
    result.waiverHistory!.transactions[0]!.teams[0]!.dropped[0]!]) {
    assert.equal(p.marketValue, 114.9);
    assert.equal(p.draftIquMarketValue, 114.9);
    assert.equal(p.providerMarketValue, 100);
  }
  for (const p of roster.players.slice(2, 4)) {
    assert.equal(p.marketValueStatus, "EXCLUDED_POSITION");
    assert.equal(p.marketValue, null);
  }
  assert.equal(roster.players[4]!.marketValue, 0);
  assert.ok(rows.every((row) => row.market_value === 100));
});

function valueRow(
  canonicalPlayerId: string | null,
  marketValue: string | number | null,
  resolutionStatus = "RESOLVED",
): PersistedMarketValueRow {
  return {
    canonical_player_id: canonicalPlayerId,
    market_value: marketValue,
    resolution_status: resolutionStatus,
    resolution_metadata:
      resolutionStatus === "AMBIGUOUS"
        ? { ambiguousCanonicalPlayerId: canonicalPlayerId }
        : {},
  };
}

function rosterPlayer(
  canonicalPlayerId: string | null,
  position: string,
): Record<string, unknown> {
  return {
    canonicalPlayerId,
    providerPlayerId: `${canonicalPlayerId ?? "unresolved"}-provider`,
    position,
    eligiblePositions: [position],
    rosterStatus: "BENCH",
  };
}

test("roster decoration distinguishes unavailable, non-factor, explicit zero, and K/DEF", () => {
  const unavailable = decorateRosterPlayerForMarketValue(
    rosterPlayer("missing-snapshot", "WR"),
    [],
    false,
  );
  assert.equal(unavailable.marketValueStatus, "UNAVAILABLE");
  assert.equal(unavailable.marketValue, null);

  const absent = decorateRosterPlayerForMarketValue(
    rosterPlayer("valid-but-absent", "WR"),
    [valueRow("another-player", 12)],
    true,
  );
  assert.equal(absent.marketValueStatus, "NON_FACTOR");
  assert.equal(absent.providerMarketValue, null);
  assert.equal(absent.marketValue, 0);

  const explicitZero = decorateRosterPlayerForMarketValue(
    rosterPlayer("explicit-zero", "RB"),
    [valueRow("explicit-zero", 0)],
    true,
  );
  assert.equal(explicitZero.marketValueStatus, "VALUE");
  assert.equal(explicitZero.providerMarketValue, 0);

  const defense = decorateRosterPlayerForMarketValue(
    rosterPlayer("defense", "DEF"),
    [valueRow("defense", 900)],
    true,
  );
  assert.equal(defense.marketValueStatus, "EXCLUDED_POSITION");
  assert.equal(defense.marketValue, null);
  assert.equal(defense.providerMarketValue, null);
});

test("duplicate, ambiguous, and malformed values invalidate optimizer totals", () => {
  const cases = [
    ["duplicate", [valueRow("duplicate", 10), valueRow("duplicate", null)]],
    ["ambiguous", [valueRow("ambiguous", 10, "AMBIGUOUS")]],
    ["negative", [valueRow("negative", -1)]],
  ];
  for (const [canonical, rows] of cases) {
    const adapted = adaptPersistedMarketValueRows(rows);
    const decorated = decorateRosterPlayerForMarketValue(
      rosterPlayer(canonical as string, "RB"),
      rows as PersistedMarketValueRow[],
      true,
    );
    const decoratedCanonical = decorated.canonicalPlayerId as string;
    const result = optimizeStartingLineup(
      {
        id: "settings",
        revision: 1,
        scoringFormat: "Custom",
        pprValue: 1,
        teamCount: 1,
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
      } as Parameters<typeof optimizeStartingLineup>[0],
      {
        teamId: "team",
        snapshotId: "snapshot",
        capturedAt: new Date(),
        scoringPeriod: 1,
        source: "local",
        players: [decorated],
        slots: [],
      } as Parameters<typeof optimizeStartingLineup>[1],
      adapted.values,
    );
    assert.equal(result.status, "NOT_READY");
    assert.equal(result.startingValue, null);
    assert.equal(canonical, decoratedCanonical);
  }
});

test("missing matchup starters remain UNKNOWN rather than becoming bench", () => {
  const players = persistedLineupPlayers(
    { players: ["p1", "p2"], players_points: { p1: 1, p2: 2 } },
    new Map(),
  );
  assert.deepEqual(players.map((player) => player.lineupStatus), ["UNKNOWN", "UNKNOWN"]);
});

test("historical matchup points remain keyed to their exact week", () => {
  const rows = [
    {
      id: "m1",
      week: 1,
      persisted_team_id: "team",
      team_id: "team",
      raw_metadata: {
        source: {
          players: ["p1"],
          starters: ["p1"],
          players_points: { p1: 10 },
        },
      },
    },
    {
      id: "m2",
      week: 2,
      persisted_team_id: "team",
      team_id: "team",
      raw_metadata: {
        source: {
          players: ["p1"],
          starters: ["p1"],
          players_points: { p1: 20 },
        },
      },
    },
  ] as any;
  const history = matchupHistoryByTeam(rows);
  assert.deepEqual(
    history.get("team")?.map((week) => [week.week, week.players[0]?.points]),
    [[1, 10], [2, 20]],
  );
});

test("malformed future matchups cannot expose a final result", () => {
  const malformed = {
    completionState: "UNKNOWN",
    structurallyValid: false,
  } as const;
  assert.deepEqual(deriveMatchupResults(malformed, [100, 1]), [
    "UNDECIDED",
    "UNDECIDED",
  ]);
});