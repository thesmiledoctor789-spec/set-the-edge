import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

const hasDatabase = Boolean(process.env.DATABASE_URL);

test("team display uses persisted owners only for absent or generic names", async () => {
  const { leagueTeamDisplayName } = await import("../src/lib/leagueFoundation");
  assert.equal(leagueTeamDisplayName("Roster 7", "Known Owner", "7"), "Known Owner");
  assert.equal(leagueTeamDisplayName("Custom Team", "Known Owner", "7"), "Custom Team");
  assert.equal(leagueTeamDisplayName(null, "Known Owner", "7"), "Known Owner");
  assert.equal(leagueTeamDisplayName("Roster 7", null, "7"), "Roster 7");
  assert.equal(leagueTeamDisplayName(null, null, "7"), "Roster 7");
});

after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

type TestDatabase = Awaited<typeof import("@workspace/db")>;

async function databaseOrSkip(t: { skip: (reason?: string) => void }) {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return null;
  }
  const db = await import("@workspace/db");
  const result = await db.pool.query<{ table_name: string; present: string | null }>(
    `SELECT table_name, to_regclass('public.' || table_name) AS present
       FROM unnest($1::text[]) AS required(table_name)`,
    [[
      "users",
      "leagues",
      "league_settings_versions",
      "league_teams",
      "user_leagues",
      "league_sync_runs",
      "roster_snapshots",
      "roster_snapshot_players",
      "roster_snapshot_slots",
      "league_matchups",
      "league_standings",
      "canonical_players",
    ]],
  );
  if (result.rows.some((row) => !row.present)) {
    t.skip("league overview schema has not been applied yet");
    return null;
  }
  return db;
}

test("league overview is an authorized coherent read projection", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;

  const suffix = randomUUID();
  const leagueId = `overview-league-${suffix}`;
  const ownerId = `overview-owner-${suffix}`;
  const otherUserId = `overview-other-${suffix}`;
  const teamA = `overview-team-a-${suffix}`;
  const teamB = `overview-team-b-${suffix}`;
  const snapshotA = `overview-snapshot-a-${suffix}`;
  const snapshotAIntermediate = `overview-snapshot-a-intermediate-${suffix}`;
  const snapshotB = `overview-snapshot-b-${suffix}`;
  const playerRow = `overview-player-row-${suffix}`;
  const matchupA = `overview-matchup-a-${suffix}`;
  const matchupB = `overview-matchup-b-${suffix}`;
  const matchupC = `overview-matchup-c-${suffix}`;
  const transactionCanonical = `overview-transaction-canonical-${suffix}`;
  const transactionProvider = `provider-waiver-player-${suffix}`;
  const transactionProviderCollision = `provider-waiver-collision-${suffix}`;

  try {
    await db.pool.query(
      `INSERT INTO users (clerk_user_id) VALUES ($1), ($2)`,
      [ownerId, otherUserId],
    );
    await db.pool.query(
      `INSERT INTO leagues
        (id, provider, provider_league_id, season, name, status)
       VALUES ($1, 'local', $2, '2025', 'Overview Fixture', 'IMPORTED')`,
      [leagueId, `local-provider-${suffix}`],
    );
    await db.pool.query(
      `INSERT INTO league_settings_versions
        (id, league_id, revision, scoring_format, ppr_value, team_count,
         qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
         k_slots, def_slots, bench_spots, values, source)
       VALUES ($1, $2, 1, 'Half PPR', 0.5, 2, 1, 1, 1, 1, 1, FALSE,
               0, 0, 3, '{}'::jsonb, 'local')`,
      [`${leagueId}-settings`, leagueId],
    );
    await db.pool.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES
        ($1, $3, 'provider-a', 'local:1', 'Roster 1', 'Manager A', 'local'),
        ($2, $3, 'provider-b', 'local:2', 'Team B', NULL, 'local')`,
      [teamA, teamB, leagueId],
    );
    await db.pool.query(
      `INSERT INTO user_leagues
        (clerk_user_id, league_id, selected_team_id, role)
       VALUES ($1, $2, $3, 'owner')`,
      [ownerId, leagueId, teamA],
    );

    await db.pool.query(
      `INSERT INTO roster_snapshots
        (id, league_id, team_id, settings_revision, scoring_period,
         content_fingerprint, source, captured_at, updated_at)
       VALUES
        ($1, $4, $5, 1, 3, $6, 'local', $9, $10),
        ($2, $4, $5, 1, 3, $7, 'local', $11, $12),
        ($3, $4, $8, 1, 3, $13, 'local', $14, $15)`,
      [
        snapshotA,
        snapshotAIntermediate,
        snapshotB,
        leagueId,
        teamA,
        `fp-a-${suffix}`,
        `fp-a-intermediate-${suffix}`,
        teamB,
        "2025-01-01T00:00:00.000Z",
        "2025-01-05T00:00:00.000Z",
        "2025-01-04T00:00:00.000Z",
        "2025-01-04T00:00:00.000Z",
        `fp-b-${suffix}`,
        "2025-01-02T00:00:00.000Z",
        "2025-01-03T00:00:00.000Z",
      ],
    );
    await db.pool.query(
      `INSERT INTO roster_snapshot_players
        (id, snapshot_id, league_id, team_id, provider_player_id,
         roster_status, lineup_status, resolution_status, raw_metadata)
       VALUES ($1, $2, $3, $4, 'unresolved-provider-player',
               'BENCH', 'BENCH', 'UNRESOLVED',
               $5::jsonb)`,
      [
        playerRow,
        snapshotA,
        leagueId,
        teamA,
        JSON.stringify({
          providerPlayer: {
            full_name: "Fallback Player",
            position: "WR",
            team: "TST",
          },
        }),
      ],
    );
    await db.pool.query(
      `INSERT INTO roster_snapshot_slots
        (id, snapshot_id, league_id, team_id, slot_index, slot_name,
         provider_player_id, slot_status, raw_metadata)
       VALUES
        ($1, $2, $3, $4, 0, 'WR', 'unresolved-provider-player', 'STARTER', '{}'::jsonb),
        ($5, $2, $3, $4, 1, 'RB', NULL, 'EMPTY', '{"sentinel":"0"}'::jsonb)`,
      [`${snapshotA}-slot-0`, snapshotA, leagueId, teamA, `${snapshotA}-slot-1`],
    );
    await db.pool.query(
      `INSERT INTO league_standings
        (id, league_id, season, week, team_id, provider_team_id,
         wins, losses, ties, points_for, points_against, content_fingerprint, raw_metadata)
       VALUES
        ($1, $3, '2025', 3, $4, 'provider-a', 2, 1, 0, 100.25, 90.5, $5, '{}'::jsonb),
        ($2, $3, '2025', 3, $6, 'provider-b', 1, 2, 0, 90, 100.25, $7, '{}'::jsonb)`,
      [matchupA, matchupB, leagueId, teamA, `standing-a-${suffix}`, teamB, `standing-b-${suffix}`],
    );
    await db.pool.query(
      `INSERT INTO league_matchups
        (id, league_id, season, week, matchup_id, team_id, provider_team_id,
         points, custom_points, completion_state, content_fingerprint, raw_metadata)
       VALUES
        ($1, $3, '2025', 3, 'matchup-1', $4, 'provider-a',
         12.5, 0, 'UNKNOWN', $5,
         '{"source":{"players":["unresolved-provider-player"],"starters":["unresolved-provider-player"],"players_points":{"unresolved-provider-player":0}}}'::jsonb),
        ($2, $3, '2025', 3, 'matchup-1', $6, 'provider-b',
         8.5, NULL, 'UNKNOWN', $7, '{}'::jsonb),
        ($8, $3, '2025', 2, 'matchup-2', $4, 'provider-a',
         99, NULL, 'UNKNOWN', $9,
         '{"source":{"players":["unresolved-provider-player"],"starters":["unresolved-provider-player"],"players_points":{"unresolved-provider-player":99}}}'::jsonb)`,
      [
        matchupA,
        matchupB,
        leagueId,
        teamA,
        `matchup-a-${suffix}`,
        teamB,
        `matchup-b-${suffix}`,
        matchupC,
        `matchup-c-${suffix}`,
      ],
    );
    await db.pool.query(
      `INSERT INTO league_sync_runs
        (id, league_id, provider, season, week, status, counts, warnings)
       VALUES
        ($1, $3, 'local', '2025', 3, 'SUCCESS', '{}'::jsonb, '[]'::jsonb),
        ($2, $3, 'local', '2025', 5, 'FAILED', '{}'::jsonb, '[]'::jsonb)`,
      [`${leagueId}-accepted-run`, `${leagueId}-failed-run`, leagueId],
    );
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, position, identity_source)
       VALUES ($1, 'Unsafe Shared Transaction Identity', 'WR', 'manual')`,
      [transactionCanonical],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id)
       VALUES
        ($1, $2, 'sleeper', $3),
        ($4, $2, 'sleeper', $5)`,
      [
        `${transactionProvider}-mapping`,
        transactionCanonical,
        transactionProvider,
        `${transactionProviderCollision}-mapping`,
        transactionProviderCollision,
      ],
    );

    const { getLeagueOverview } = await import("../src/lib/leagueOverview");
    const unavailable = await getLeagueOverview(ownerId, leagueId);
    assert.equal(unavailable.tradeHistory.availability, "UNAVAILABLE");
    assert.equal(unavailable.tradeHistory.capturedAt, null);
    assert.equal(unavailable.waiverHistory.availability, "UNAVAILABLE");
    assert.equal(unavailable.waiverHistory.capturedAt, null);
    await db.pool.query(
      `INSERT INTO league_trade_snapshots (id, league_id, trades)
       VALUES ($1, $2, '[]'::jsonb)`,
      [`${leagueId}-trade-snapshot`, leagueId],
    );
    const overview = await getLeagueOverview(ownerId, leagueId);
    assert.equal(overview.tradeHistory.availability, "AVAILABLE");
    assert.deepEqual(overview.tradeHistory.trades, []);
    assert.equal(overview.waiverHistory.availability, "UNAVAILABLE");
    assert.equal(overview.waiverHistory.capturedAt, null);
    await db.pool.query(
      `UPDATE league_trade_snapshots
          SET trades = $1::jsonb
        WHERE league_id = $2`,
      [
        JSON.stringify({
          version: 2,
          transactions: [
            {
              week: 0,
              transactionId: "overview-waiver",
              transaction: {
                type: "waiver",
                status: "complete",
                created: 1700000000000,
                settings: { waiver_bid: 0 },
                adds: { [transactionProvider]: "provider-a" },
                drops: null,
              },
            },
          ],
        }),
        leagueId,
      ],
    );
    const allTypes = await getLeagueOverview(ownerId, leagueId);
    assert.equal(allTypes.waiverHistory.availability, "AVAILABLE");
    assert.equal(allTypes.waiverHistory.capturedAt !== null, true);
    assert.equal(allTypes.waiverHistory.transactions.length, 1);
    assert.equal(allTypes.waiverHistory.transactions[0]?.type, "WAIVER");
    assert.equal(allTypes.waiverHistory.transactions[0]?.waiverBid, 0);
    assert.equal(
      allTypes.waiverHistory.transactions[0]?.teams[0]?.added[0]?.canonicalPlayerId,
      null,
      "multiple active Sleeper IDs for one canonical remain unresolved in transactions",
    );
    assert.equal(allTypes.tradeHistory.trades.length, 0);
    assert.equal(overview.league.id, leagueId);
    assert.equal(overview.league.access.selectedTeamId, teamA);
    assert.equal(overview.teams.length, 2);
    assert.equal(overview.teams.find(team => team.id === teamA)?.name, "Manager A");
    assert.equal(overview.league.access.selectedTeam?.name, "Manager A");
    assert.equal(overview.standings.rows.find(team => team.teamId === teamA)?.teamName, "Manager A");
    assert.ok(overview.matchups.flatMap(matchup => matchup.participants).filter(team => team.teamId === teamA).every(team => team.teamName === "Manager A"));
    assert.equal(overview.observedWeek, 3, "failed coverage must not advance observedWeek");
    assert.equal(overview.standings.rankSource, "UNAVAILABLE");
    assert.equal(overview.standings.rows[1]?.managerName, null);
    assert.equal(overview.standings.rows[0]?.pointsFor, 100.25);
    assert.equal(overview.standings.rows[0]?.pointsAgainst, 90.5);
    assert.equal(overview.matchups.length, 2);
    const weekThreeMatchup = overview.matchups.find((matchup) => matchup.week === 3);
    assert.equal(weekThreeMatchup?.participants[0]?.score, 0);
    assert.equal(weekThreeMatchup?.rawCompletionState, "UNKNOWN");
    assert.equal(weekThreeMatchup?.participants[0]?.result, "UNDECIDED");
    assert.equal(weekThreeMatchup?.participants[1]?.result, "UNDECIDED");
    assert.equal(
      weekThreeMatchup?.effectiveFinalization.structurallyValid,
      false,
      "non-provider matchup identifiers remain visibly unfinalizable",
    );
    assert.equal(overview.rosters.length, 2);
    assert.equal(
      overview.rosters[0]?.snapshotId,
      snapshotA,
      "latest roster uses updated_at before captured_at for a reused snapshot",
    );
    assert.equal(
      overview.rosters[0]?.capturedAt,
      "2025-01-01T00:00:00.000Z",
      "reused snapshot keeps its original first-capture timestamp",
    );
    assert.equal(overview.rosters[0]?.players[0]?.displayName, "Fallback Player");
    assert.equal(
      overview.rosters[0]?.players[0]?.points,
      0,
      "current roster keeps exact-week zero points",
    );
    assert.deepEqual(
      overview.rosters[0]?.slots.map((slot) => [slot.slotName, slot.slotStatus, slot.providerPlayerId]),
      [
        ["WR", "STARTER", "unresolved-provider-player"],
        ["RB", "EMPTY", null],
      ],
    );

    await db.pool.query(
      "UPDATE user_leagues SET selected_team_id = NULL WHERE clerk_user_id = $1 AND league_id = $2",
      [ownerId, leagueId],
    );
    const noSelection = await getLeagueOverview(ownerId, leagueId);
    assert.equal(noSelection.league.access.selectedTeamId, null);
    assert.ok(noSelection.teams.every((team) => team.isSelected === false));

    await assert.rejects(
      () => getLeagueOverview(otherUserId, leagueId),
      (error: unknown) =>
        Boolean(
          error &&
            typeof error === "object" &&
            "code" in error &&
            (error as { code?: string }).code === "LEAGUE_ACCESS_DENIED",
        ),
    );
  } finally {
    await db.pool.query("DELETE FROM leagues WHERE id = $1", [leagueId]);
    await db.pool.query("DELETE FROM canonical_players WHERE id = $1", [transactionCanonical]);
    await db.pool.query(
      "DELETE FROM users WHERE clerk_user_id = ANY($1::text[])",
      [[ownerId, otherUserId]],
    );
  }
});

test("league overview repairs legacy Sleeper standing points from raw settings without writing", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;

  const suffix = randomUUID();
  const leagueId = `overview-sleeper-points-${suffix}`;
  const userId = `overview-sleeper-owner-${suffix}`;
  const teamId = `overview-sleeper-team-${suffix}`;
  const unknownTeamId = `overview-sleeper-team-unknown-${suffix}`;
  const standingId = `overview-sleeper-standing-${suffix}`;
  const unknownStandingId = `overview-sleeper-standing-unknown-${suffix}`;

  try {
    await db.pool.query("INSERT INTO users (clerk_user_id) VALUES ($1)", [userId]);
    await db.pool.query(
      `INSERT INTO leagues
        (id, provider, provider_league_id, season, name, status)
       VALUES ($1, 'sleeper', $2, '2025', 'Sleeper Points Fixture', 'SYNCED')`,
      [leagueId, `sleeper-provider-${suffix}`],
    );
    await db.pool.query(
      `INSERT INTO league_settings_versions
        (id, league_id, revision, scoring_format, ppr_value, team_count,
         qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
         k_slots, def_slots, bench_spots, values, source)
       VALUES ($1, $2, 1, 'Half PPR', 0.5, 2, 1, 1, 1, 1, 1, FALSE,
               0, 0, 3, '{}'::jsonb, 'sleeper')`,
      [`${leagueId}-settings`, leagueId],
    );
    await db.pool.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES
         ($1, $3, 'provider-sleeper', 'sleeper:1', 'Sleeper Team', NULL, 'sleeper'),
         ($2, $3, 'provider-sleeper-unknown', 'sleeper:2', 'Unknown Sleeper Team', NULL, 'sleeper')`,
      [teamId, unknownTeamId, leagueId],
    );
    await db.pool.query(
      `INSERT INTO user_leagues
        (clerk_user_id, league_id, selected_team_id, role)
       VALUES ($1, $2, $3, 'owner')`,
      [userId, leagueId, teamId],
    );
    await db.pool.query(
      `INSERT INTO league_standings
        (id, league_id, season, week, team_id, provider_team_id,
         wins, losses, ties, points_for, points_against, content_fingerprint, raw_metadata)
       VALUES ($1, $2, '2025', 3, $3, 'provider-sleeper',
               2, 1, 0, 100.125, 90.875, $4, $5::jsonb)`,
      [
        standingId,
        leagueId,
        teamId,
        `${standingId}-fingerprint`,
        JSON.stringify({
          settings: {
            fpts: 1617,
            fpts_decimal: 78,
            fpts_against: 1670,
            fpts_against_decimal: 32,
            ppts: 9999,
            ppts_decimal: 99,
          },
        }),
      ],
    );
    await db.pool.query(
      `INSERT INTO league_standings
        (id, league_id, season, week, team_id, provider_team_id,
         wins, losses, ties, points_for, points_against, content_fingerprint, raw_metadata)
       VALUES ($1, $2, '2025', 3, $3, 'provider-sleeper-unknown',
               1, 2, 0, 777, 888, $4, '{}'::jsonb)`,
      [unknownStandingId, leagueId, unknownTeamId, `${unknownStandingId}-fingerprint`],
    );

    const before = await db.pool.query(
      `SELECT points_for, points_against, updated_at
         FROM league_standings
        WHERE id = $1`,
      [standingId],
    );
    const { getLeagueOverview } = await import("../src/lib/leagueOverview");
    const overview = await getLeagueOverview(userId, leagueId);
    const repaired = overview.standings.rows.find(
      (row) => row.providerTeamId === "provider-sleeper",
    );
    const unknown = overview.standings.rows.find(
      (row) => row.providerTeamId === "provider-sleeper-unknown",
    );
    assert.equal(repaired?.pointsFor, 1617.78);
    assert.equal(repaired?.pointsAgainst, 1670.32);
    assert.equal(unknown?.pointsFor, null);
    assert.equal(unknown?.pointsAgainst, null);

    const after = await db.pool.query(
      `SELECT points_for, points_against, updated_at
         FROM league_standings
        WHERE id = $1`,
      [standingId],
    );
    assert.deepEqual(
      after.rows[0],
      before.rows[0],
      "read-time point repair must not write normalized standing columns",
    );
  } finally {
    await db.pool.query("DELETE FROM leagues WHERE id = $1", [leagueId]);
    await db.pool.query("DELETE FROM users WHERE clerk_user_id = $1", [userId]);
  }
});