import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";

const hasDatabase = Boolean(process.env.DATABASE_URL);

after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

test("Sleeper season sync persists repeatable history, safe resolutions, decimals, and failed-attempt state", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const db = await import("@workspace/db");
  const { LeagueDomainError } = await import("../src/lib/leagueErrors");
  const { synchronizeLeague, getLeagueSyncState } = await import("../src/lib/leagueSync");
  const { getBackgroundLeagueStatus } = await import("../src/lib/backgroundLeagueSync");
  const suffix = randomUUID().replace(/-/g, "");
  const userId = `phase4-sync-user-${suffix}`;
  const otherUserId = `phase4-sync-other-${suffix}`;
  const leagueId = `phase4-league-${suffix}`;
  const providerLeagueId = `9${suffix.replace(/\D/g, "").slice(0, 16) || "123456"}`;
  const canonicalId = `phase4-canonical-${suffix}`;
  const ambiguousA = `phase4-ambiguous-a-${suffix}`;
  const ambiguousB = `phase4-ambiguous-b-${suffix}`;
  const { sleeperCanonicalId } = await import("../src/lib/sleeperIdentity");
  let failedCore = false;
  let failedTrade = false;
  let emptyMatchups = false;
  let scoring = 0.5;
  let teamPointsFor = 100;
  let teamPointsForDecimal = 12.5;
  let teamWins = 2;
  let teamStarters = ["p-known", "0"];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    const path = new URL(url).pathname;
    const expected = `/v1/league/${providerLeagueId}`;
    if (!path.startsWith(expected)) {
      if (path.endsWith("/state/nfl")) {
        return new Response(JSON.stringify({ season: "2025", week: 1 }), { status: 200 });
      }
      if (path.endsWith("/players/nfl")) {
        return new Response(
          JSON.stringify({
            "p-known": { full_name: "Known Player", position: "WR", team: "TST" },
            "p-unresolved": { full_name: "Missing Player", position: "RB", team: "TST" },
            "p-ambiguous": { full_name: "Twin Player", position: "WR", team: "TST" },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }
    const suffixPath = path.slice(expected.length);
    if (suffixPath === "/rosters" && failedCore) {
      return new Response("provider unavailable", { status: 503 });
    }
    if (suffixPath.startsWith("/transactions/")) {
      if (failedTrade && suffixPath === "/transactions/7") {
        return new Response("provider unavailable", { status: 503 });
      }
      return new Response(
        JSON.stringify([
          {
            transaction_id: "missing-type",
            status: "pending",
            created: 1700000000000,
            adds: null,
            drops: null,
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const payload =
      suffixPath === ""
        ? {
            league_id: providerLeagueId,
            name: "Phase 4 Test League",
            season: "2025",
            total_rosters: 2,
            roster_positions: ["QB", "RB", "WR", "TE", "BN", "BN"],
            scoring_settings: { rec: scoring },
          }
        : suffixPath === "/users"
          ? [
              {
                user_id: "provider-a",
                display_name: "Provider A",
                metadata: { team_name: "Team A" },
              },
            ]
          : suffixPath === "/rosters"
            ? [
                {
                  roster_id: 1,
                  owner_id: "provider-a",
                  players: ["p-known", "p-unresolved", "p-ambiguous"],
                   starters: teamStarters,
                  reserve: ["p-unresolved"],
                  taxi: ["p-ambiguous"],
                  settings: {
                    wins: teamWins,
                    losses: 1,
                    ties: 0,
                    fpts: teamPointsFor,
                    fpts_decimal: teamPointsForDecimal,
                    fpts_against: 90,
                    fpts_against_decimal: 87.5,
                  },
                },
                {
                  roster_id: 2,
                  owner_id: null,
                  players: [],
                  starters: [],
                   settings: { wins: 1, losses: 2, fpts: 80, fpts_decimal: 50 },
                },
              ]
            : suffixPath === "/matchups/1"
              ? emptyMatchups
                ? []
                : [
                    {
                      roster_id: 1,
                      matchup_id: 10,
                      points: "3.10",
                      custom_points: "4.25",
                    },
                    { roster_id: 2, matchup_id: 10, points: "2.00" },
                  ]
              : null;
    if (payload === null) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    await db.pool.query(
      `INSERT INTO users (clerk_user_id) VALUES ($1), ($2)`,
      [userId, otherUserId],
    );
    await db.pool.query(
      `INSERT INTO leagues (id, provider, provider_league_id, season, name)
       VALUES ($1, 'sleeper', $2, '2025', 'Initial League')`,
      [leagueId, providerLeagueId],
    );
    await db.pool.query(
      `INSERT INTO user_leagues (clerk_user_id, league_id) VALUES ($1, $2)`,
      [userId, leagueId],
    );
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, position, nfl_team)
       VALUES ($1, 'Known Player', 'WR', 'TST'),
              ($2, 'Twin Player A', 'WR', 'TST'),
              ($3, 'Twin Player B', 'WR', 'TST')`,
      [canonicalId, ambiguousA, ambiguousB],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id)
       VALUES ($1, $2, 'sleeper', 'p-known')`,
      [`${canonicalId}-provider`, canonicalId],
    );
    await db.pool.query(
      `INSERT INTO player_aliases
        (id, canonical_player_id, provider, alias, normalized_alias)
       VALUES ($1, $2, 'sleeper', 'Twin Player', 'twin player'),
              ($3, $4, 'sleeper', 'Twin Player', 'twin player')`,
      [`${ambiguousA}-alias`, ambiguousA, `${ambiguousB}-alias`, ambiguousB],
    );

    const first = await synchronizeLeague(userId, leagueId);
    assert.equal(first.run.status, "SUCCESS");
    assert.equal(first.run.counts.identityMappingsCreated, 2,
      "new roster IDs are mapped in the acceptance transaction, not on the next market refresh");
    assert.equal(first.run.season, "2025");
    assert.equal(first.run.week, 1);
    assert.equal(first.sync.isStale, false);
    assert.equal(first.sync.lastSuccessfulSyncAt !== null, true);
    assert.equal(await synchronizeLeague(userId, leagueId, { ifStale: true }), null,
      "admission inside the lock must not start a second provider request after manual success");
    const holder = await db.pool.connect();
    try {
      assert.equal((await holder.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [leagueId],
      )).rows[0]?.locked, true);
      await assert.rejects(() => synchronizeLeague(userId, leagueId, { ifStale: true }),
        (error: unknown) => error instanceof LeagueDomainError && error.code === "SYNC_IN_PROGRESS");
    } finally {
      await holder.query("SELECT pg_advisory_unlock(hashtext($1))", [leagueId]);
      holder.release();
    }
    const orphanId = `orphan-${suffix}`;
    await db.pool.query(
      `INSERT INTO league_sync_runs (id, league_id, provider, season, status, counts, warnings)
       VALUES ($1, $2, 'sleeper', '2025', 'RUNNING', '{}'::jsonb, '[]'::jsonb)`,
      [orphanId, leagueId],
    );
    const recoveredStatus = await getBackgroundLeagueStatus(userId);
    assert.equal(recoveredStatus.leagues.find((league) => league.leagueId === leagueId)?.sleeper.lastAttempt?.status, "FAILED",
      "an orphaned worker must not leave a false RUNNING status");
    assert.equal(recoveredStatus.leagues.find((league) => league.leagueId === leagueId)?.sleeper.lastSuccessfulAt, first.sync.lastSuccessfulSyncAt);

    const firstCounts = await db.pool.query<{
      teams: string;
      settings: string;
      snapshots: string;
      players: string;
      matchups: string;
      standings: string;
    }>(
      `SELECT
        (SELECT count(*) FROM league_teams WHERE league_id = $1) AS teams,
        (SELECT count(*) FROM league_settings_versions WHERE league_id = $1) AS settings,
        (SELECT count(*) FROM roster_snapshots WHERE league_id = $1) AS snapshots,
        (SELECT count(*) FROM roster_snapshot_players WHERE league_id = $1) AS players,
        (SELECT count(*) FROM league_matchups WHERE league_id = $1) AS matchups,
        (SELECT count(*) FROM league_standings WHERE league_id = $1) AS standings`,
      [leagueId],
    );
    assert.deepEqual(firstCounts.rows[0], {
      teams: "2",
      settings: "1",
      snapshots: "2",
      players: "3",
      matchups: "2",
      standings: "2",
    });
    const acceptedTradeSnapshot = await db.pool.query(
      `SELECT trades, captured_at FROM league_trade_snapshots WHERE league_id = $1`,
      [leagueId],
    );
    assert.equal(acceptedTradeSnapshot.rows[0]?.trades?.version, 2);
    assert.equal(acceptedTradeSnapshot.rows[0]?.trades?.transactions?.length, 1);
    assert.equal(
      acceptedTradeSnapshot.rows[0]?.trades?.transactions?.[0]?.transaction?.transaction_id,
      "missing-type",
    );
    failedTrade = true;
    const failedTradeRun = await synchronizeLeague(userId, leagueId);
    assert.equal(failedTradeRun.run.status, "FAILED");
    const retainedTradeSnapshot = await db.pool.query(
      `SELECT trades, captured_at FROM league_trade_snapshots WHERE league_id = $1`,
      [leagueId],
    );
    assert.deepEqual(retainedTradeSnapshot.rows, acceptedTradeSnapshot.rows);
    failedTrade = false;
    const unresolved = await db.pool.query(
      `SELECT provider_player_id, resolution_status, canonical_player_id
         FROM roster_snapshot_players
        WHERE league_id = $1
        ORDER BY provider_player_id`,
      [leagueId],
    );
    assert.deepEqual(
      unresolved.rows.map((row) => [row.provider_player_id, row.resolution_status]),
      [
        ["p-ambiguous", "RESOLVED"],
        ["p-known", "RESOLVED"],
        ["p-unresolved", "RESOLVED"],
      ],
    );
    assert.equal(unresolved.rows.find((row) => row.provider_player_id === "p-unresolved")?.canonical_player_id,
      sleeperCanonicalId("p-unresolved"));
    const points = await db.pool.query(
      `SELECT points, custom_points FROM league_matchups
        WHERE league_id = $1 AND provider_team_id = '1'`,
      [leagueId],
    );
    assert.equal(points.rows[0]?.points, "4.25");
    assert.equal(points.rows[0]?.custom_points, "4.25");
    const decimalStanding = await db.pool.query(
      `SELECT points_for, points_against FROM league_standings
        WHERE league_id = $1 AND provider_team_id = '1'`,
      [leagueId],
    );
    assert.equal(decimalStanding.rows[0]?.points_for, "100.125");
    assert.equal(decimalStanding.rows[0]?.points_against, "90.875");
    const slots = await db.pool.query(
      `SELECT slot_index, slot_name, provider_player_id, raw_metadata
         FROM roster_snapshot_slots
        WHERE league_id = $1
        ORDER BY slot_index`,
      [leagueId],
    );
    assert.equal(slots.rows[0]?.slot_name, "QB");
    assert.equal(slots.rows[1]?.provider_player_id, null);
    assert.equal(slots.rows[1]?.raw_metadata?.sentinel, "0");

    teamPointsFor = 105;
    teamPointsForDecimal = 37.5;
    teamWins = 3;
    const repeat = await synchronizeLeague(userId, leagueId);
    assert.equal(repeat.run.status, "SUCCESS");
    const repeatCounts = await db.pool.query(
      `SELECT
        (SELECT count(*) FROM league_teams WHERE league_id = $1) AS teams,
        (SELECT count(*) FROM league_settings_versions WHERE league_id = $1) AS settings,
        (SELECT count(*) FROM roster_snapshots WHERE league_id = $1) AS snapshots,
        (SELECT count(*) FROM league_matchups WHERE league_id = $1) AS matchups`,
      [leagueId],
    );
    assert.deepEqual(repeatCounts.rows[0], {
      teams: "2",
      settings: "1",
      snapshots: "2",
      matchups: "2",
    });
    const refreshedStanding = await db.pool.query(
      `SELECT wins, points_for FROM league_standings
        WHERE league_id = $1 AND provider_team_id = '1'`,
      [leagueId],
    );
    assert.equal(refreshedStanding.rows[0]?.wins, 3);
    assert.equal(refreshedStanding.rows[0]?.points_for, "105.375");

    // Returning to an earlier lineup must reactivate that snapshot without
    // replacing its history or creating another copy.
    teamStarters = ["0", "p-known"];
    assert.equal((await synchronizeLeague(userId, leagueId)).run.status, "SUCCESS");
    teamStarters = ["p-known", "0"];
    assert.equal((await synchronizeLeague(userId, leagueId)).run.status, "SUCCESS");
    const latestLineup = await db.pool.query(
      `SELECT slots.provider_player_id
         FROM roster_snapshot_slots slots
        WHERE slots.snapshot_id = (
          SELECT snapshots.id FROM roster_snapshots snapshots
          JOIN league_teams teams ON teams.id = snapshots.team_id
          WHERE snapshots.league_id = $1 AND teams.provider_team_id = '1'
          ORDER BY snapshots.updated_at DESC, snapshots.captured_at DESC, snapshots.id DESC
          LIMIT 1
        ) AND slots.slot_index = 0`,
      [leagueId],
    );
    assert.equal(latestLineup.rows[0]?.provider_player_id, "p-known");
    const historyCount = await db.pool.query(
      `SELECT count(*) AS count FROM roster_snapshots WHERE league_id = $1`,
      [leagueId],
    );
    assert.equal(historyCount.rows[0]?.count, "3");

    scoring = 1;
    const changed = await synchronizeLeague(userId, leagueId);
    assert.equal(changed.run.status, "SUCCESS");
    const revisions = await db.pool.query(
      `SELECT revision FROM league_settings_versions
        WHERE league_id = $1 ORDER BY revision`,
      [leagueId],
    );
    assert.deepEqual(revisions.rows.map((row) => row.revision), [1, 2]);

    emptyMatchups = true;
    const partial = await synchronizeLeague(userId, leagueId);
    assert.equal(partial.run.status, "PARTIAL");
    assert.equal(partial.sync.isStale, true);
    assert.ok(partial.run.warnings.some((warning) => warning.includes("no matchup participants")));
    const preservedMatchups = await db.pool.query(
      `SELECT count(*) AS count FROM league_matchups WHERE league_id = $1`,
      [leagueId],
    );
    assert.equal(preservedMatchups.rows[0]?.count, "2");

    const beforeFailure = await db.pool.query(
      `SELECT id, snapshot_id, canonical_player_id, provider_player_id, resolution_status
         FROM roster_snapshot_players WHERE league_id = $1 ORDER BY id`,
      [leagueId],
    );
    failedCore = true;
    const failed = await synchronizeLeague(userId, leagueId);
    assert.equal(failed.run.status, "FAILED");
    assert.equal(failed.sync.isStale, true);
    assert.equal(failed.sync.lastAttempt?.status, "FAILED");
    const preserved = await db.pool.query(
      `SELECT id, snapshot_id, canonical_player_id, provider_player_id, resolution_status
         FROM roster_snapshot_players WHERE league_id = $1 ORDER BY id`,
      [leagueId],
    );
    assert.deepEqual(preserved.rows, beforeFailure.rows);

    await assert.rejects(
      synchronizeLeague(otherUserId, leagueId),
      (error: unknown) =>
        error instanceof LeagueDomainError &&
        error.status === 403 &&
        error.code === "LEAGUE_ACCESS_DENIED",
    );
    const state = await db.pool.connect();
    try {
      const loaded = await getLeagueSyncState(state, leagueId);
      assert.equal(loaded.lastAttempt?.status, "FAILED");
    } finally {
      state.release();
    }
  } finally {
    globalThis.fetch = originalFetch;
    await db.pool.query("DELETE FROM leagues WHERE id = $1", [leagueId]);
    await db.pool.query("DELETE FROM player_provider_ids WHERE provider = 'sleeper' AND provider_player_id = ANY($1::text[])",
      [["p-ambiguous", "p-unresolved"]]);
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id = ANY($1::text[])",
      [[canonicalId, ambiguousA, ambiguousB, sleeperCanonicalId("p-ambiguous"), sleeperCanonicalId("p-unresolved")]],
    );
    await db.pool.query(
      "DELETE FROM users WHERE clerk_user_id = ANY($1::text[])",
      [[userId, otherUserId]],
    );
  }
});

test("sync HTTP contract requires authentication and rejects browser sync fields", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const expressModule = await import("express");
  const { default: leaguesRouter } = await import("../src/routes/leagues");
  const express = expressModule.default;
  const app = express();
  app.use((req, _res, next) => {
    const value = req.headers["x-test-clerk-user"];
    const userId = typeof value === "string" && value.length > 0 ? value : null;
    Object.defineProperty(req, "auth", {
      configurable: true,
      value: () => ({
        tokenType: "session_token",
        isAuthenticated: userId !== null,
        userId,
        sessionClaims: userId ? { sub: userId, userId } : null,
      }),
    });
    next();
  });
  app.use(express.json());
  app.use("/api/leagues", leaguesRouter);
  const server: Server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const request = (userId: string | null, body?: unknown) =>
      fetch(`${base}/api/leagues/not-a-league/sync`, {
        method: "POST",
        headers: {
          ...(userId ? { "x-test-clerk-user": userId } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    assert.equal((await request(null)).status, 401);
    const browserFields = await request("phase4-http-user", {
      userId: "forged-user",
      providerLeagueId: "forged-league",
    });
    assert.equal(browserFields.status, 400);
    assert.equal((await request("phase4-http-user", {})).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
