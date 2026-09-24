import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import type { Pool } from "pg";
import { GetPowerRankingsResponse } from "@workspace/api-zod";

type HttpResult = {
  status: number;
  body: unknown;
};

type JsonObject = Record<string, any>;

function objectBody(result: HttpResult): JsonObject {
  assert.ok(
    result.body !== null && typeof result.body === "object",
    `expected a JSON object, got ${String(result.body)}`,
  );
  return result.body as JsonObject;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function dateForResponse(value: unknown): Date | null {
  return typeof value === "string" ? new Date(value) : null;
}

function validateGeneratedResponse(body: JsonObject) {
  const freshness = body.freshness as JsonObject;
  const latestFailedAttempt = freshness.latestFailedAttempt as JsonObject | null;
  return GetPowerRankingsResponse.parse({
    ...body,
    freshness: {
      ...freshness,
      lastSuccessfulSyncAt: dateForResponse(freshness.lastSuccessfulSyncAt),
      latestFailedAttempt: latestFailedAttempt
        ? {
            ...latestFailedAttempt,
            startedAt: dateForResponse(latestFailedAttempt.startedAt),
            completedAt: dateForResponse(latestFailedAttempt.completedAt),
          }
        : null,
    },
  });
}

after(async () => {
  if (process.env.DATABASE_URL) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

test("power rankings is an authorized persisted read with no provider dependency", async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "power rankings API integration tests require DATABASE_URL; refusing to run without the dev database",
    );
  }

  const db = await import("@workspace/db");
  const pool: Pool = db.pool;
  const suffix = randomUUID();
  const ownerId = `power-rankings-owner-${suffix}`;
  const nonmemberId = `power-rankings-nonmember-${suffix}`;
  const leagueId = `power-rankings-league-${suffix}`;
  const settingsId = `${leagueId}-settings`;
  const teamA = `${leagueId}-team-a`;
  const teamB = `${leagueId}-team-b`;
  const snapshotA = `${leagueId}-snapshot-a`;
  const snapshotB = `${leagueId}-snapshot-b`;
  const playerA = `${leagueId}-player-a`;
  const playerB = `${leagueId}-player-b`;
  const canonicalA = `${leagueId}-canonical-a`;
  const canonicalB = `${leagueId}-canonical-b`;
  const server: Server = createServer();
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  let serverStarted = false;

  try {
    const schema = await pool.query<{ table_name: string; present: string | null }>(
      `SELECT table_name, to_regclass('public.' || table_name) AS present
         FROM unnest(ARRAY[
           'users',
           'leagues',
           'league_settings_versions',
           'league_teams',
           'user_leagues',
           'league_sync_runs',
           'roster_snapshots',
           'roster_snapshot_players',
           'roster_snapshot_slots',
           'league_matchups',
           'league_standings',
           'canonical_players'
         ]) AS required(table_name)`,
    );
    const missingTables = schema.rows
      .filter((row) => !row.present)
      .map((row) => row.table_name);
    assert.deepEqual(
      missingTables,
      [],
      `power rankings integration schema is not applied; missing tables: ${missingTables.join(", ")}`,
    );

    await pool.query(
      `INSERT INTO users (clerk_user_id) VALUES ($1), ($2)`,
      [ownerId, nonmemberId],
    );
    await pool.query(
      `INSERT INTO leagues
        (id, provider, provider_league_id, season, name, status,
         last_successful_import_at)
       VALUES ($1, 'sleeper', $2, '2025', 'Power Rankings API Fixture',
               'SYNCED', '2025-01-10T00:00:00.000Z')`,
      [leagueId, `power-rankings-provider-${suffix}`],
    );
    await pool.query(
      `INSERT INTO league_settings_versions
        (id, league_id, revision, scoring_format, ppr_value, team_count,
         qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
         k_slots, def_slots, bench_spots, values, source)
       VALUES ($1, $2, 1, 'Half PPR', 0.5, 2, 0, 1, 0, 0, 0, FALSE,
               0, 0, 1, $3::jsonb, 'sleeper')`,
      [
        settingsId,
        leagueId,
        JSON.stringify({ rosterPositions: ["RB", "BN"] }),
      ],
    );
    await pool.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES
         ($1, $3, 'provider-team-a', 'sleeper:1', 'Power Team A', 'Manager A', 'sleeper'),
         ($2, $3, 'provider-team-b', 'sleeper:2', 'Power Team B', 'Manager B', 'sleeper')`,
      [teamA, teamB, leagueId],
    );
    await pool.query(
      `INSERT INTO user_leagues
        (clerk_user_id, league_id, selected_team_id, role)
       VALUES ($1, $2, $3, 'owner')`,
      [ownerId, leagueId, teamA],
    );
    await pool.query(
      `INSERT INTO canonical_players
        (id, display_name, first_name, last_name, position, nfl_team, identity_source)
       VALUES
         ($1, 'Dual Eligible Player', 'Dual', 'Eligible', 'RB', 'TST', 'sleeper'),
         ($2, 'Second Player', 'Second', 'Player', 'RB', 'TST', 'sleeper')`,
      [canonicalA, canonicalB],
    );
    await pool.query(
      `INSERT INTO roster_snapshots
        (id, league_id, team_id, settings_revision, scoring_period,
         content_fingerprint, source, captured_at)
       VALUES
         ($1, $3, $4, 1, 1, $5, 'sleeper', '2025-01-09T00:00:00.000Z'),
         ($2, $3, $6, 1, 1, $7, 'sleeper', '2025-01-09T00:00:00.000Z')`,
      [
        snapshotA,
        snapshotB,
        leagueId,
        teamA,
        `${snapshotA}-fingerprint`,
        teamB,
        `${snapshotB}-fingerprint`,
      ],
    );
    await pool.query(
      `INSERT INTO roster_snapshot_players
        (id, snapshot_id, league_id, team_id, canonical_player_id,
         provider_player_id, roster_status, lineup_status, resolution_status,
         raw_metadata)
       VALUES
         ($1, $3, $4, $5, $6, 'provider-player-a', 'ACTIVE', 'STARTER',
          'RESOLVED', $7::jsonb),
         ($2, $8, $4, $9, $10, 'provider-player-b', 'ACTIVE', 'STARTER',
          'RESOLVED', '{}'::jsonb)`,
      [
        playerA,
        playerB,
        snapshotA,
        leagueId,
        teamA,
        canonicalA,
        JSON.stringify({
          providerPlayer: {
            full_name: "Dual Eligible Player",
            position: "RB",
            fantasy_positions: ["RB", "WR"],
          },
        }),
        snapshotB,
        teamB,
        canonicalB,
      ],
    );
    await pool.query(
      `INSERT INTO league_standings
        (id, league_id, season, week, team_id, provider_team_id,
         wins, losses, ties, points_for, points_against,
         content_fingerprint, raw_metadata)
       VALUES
         ($1, $3, '2025', 1, $4, 'provider-team-a', 1, 0, 0, 200, 100, $5, $6::jsonb),
         ($2, $3, '2025', 1, $7, 'provider-team-b', 0, 1, 0, 100, 200, $8, '{}'::jsonb)`,
      [
        `${leagueId}-standing-a`,
        `${leagueId}-standing-b`,
        leagueId,
        teamA,
        `${leagueId}-standing-a-fingerprint`,
        JSON.stringify({ settings: { fpts: 200, fpts_decimal: 0, fpts_against: 100, fpts_against_decimal: 0 } }),
        teamB,
        `${leagueId}-standing-b-fingerprint`,
      ],
    );
    await pool.query(
      `INSERT INTO league_matchups
        (id, league_id, season, week, matchup_id, team_id, provider_team_id,
         points, custom_points, completion_state, content_fingerprint, raw_metadata)
       VALUES
         ($1, $3, '2025', 1, '1', $4, 'provider-team-a', 110, NULL, 'COMPLETE', $5, '{}'::jsonb),
         ($2, $3, '2025', 1, '1', $6, 'provider-team-b', 90, NULL, 'COMPLETE', $7, '{}'::jsonb)`,
      [
        `${leagueId}-matchup-a`,
        `${leagueId}-matchup-b`,
        leagueId,
        teamA,
        `${leagueId}-matchup-a-fingerprint`,
        teamB,
        `${leagueId}-matchup-b-fingerprint`,
      ],
    );
    await pool.query(
      `INSERT INTO league_sync_runs
        (id, league_id, provider, season, week, status, started_at,
         completed_at, counts, warnings, error)
       VALUES
         ($1, $3, 'sleeper', '2025', 1, 'SUCCESS',
          '2025-01-10T00:00:00.000Z', '2025-01-10T00:01:00.000Z',
          '{"standings":2}'::jsonb, '[]'::jsonb, NULL),
         ($2, $3, 'sleeper', '2025', 1, 'FAILED',
          '2025-01-11T00:00:00.000Z', '2025-01-11T00:01:00.000Z',
          '{}'::jsonb, '[]'::jsonb, 'provider unavailable')`,
      [`${leagueId}-sync-success`, `${leagueId}-sync-failed`, leagueId],
    );

    const readState = async () => ({
      league: (
        await pool.query(
          `SELECT id, status, last_successful_import_at, sync_metadata, updated_at
             FROM leagues WHERE id = $1`,
          [leagueId],
        )
      ).rows,
      settings: (
        await pool.query(
          `SELECT id, revision, values, updated_at
             FROM league_settings_versions WHERE league_id = $1`,
          [leagueId],
        )
      ).rows,
      teams: (
        await pool.query(
          `SELECT id, name, manager_name, updated_at
             FROM league_teams WHERE league_id = $1 ORDER BY id`,
          [leagueId],
        )
      ).rows,
      snapshots: (
        await pool.query(
          `SELECT id, team_id, scoring_period, captured_at, updated_at
             FROM roster_snapshots WHERE league_id = $1 ORDER BY id`,
          [leagueId],
        )
      ).rows,
      players: (
        await pool.query(
          `SELECT id, snapshot_id, canonical_player_id, raw_metadata, updated_at
             FROM roster_snapshot_players WHERE league_id = $1 ORDER BY id`,
          [leagueId],
        )
      ).rows,
      standings: (
        await pool.query(
          `SELECT id, points_for, points_against, raw_metadata, updated_at
             FROM league_standings WHERE league_id = $1 ORDER BY id`,
          [leagueId],
        )
      ).rows,
      matchups: (
        await pool.query(
          `SELECT id, points, completion_state, raw_metadata, updated_at
             FROM league_matchups WHERE league_id = $1 ORDER BY id`,
          [leagueId],
        )
      ).rows,
      syncRuns: (
        await pool.query(
          `SELECT id, status, completed_at, counts, warnings, error, updated_at
             FROM league_sync_runs WHERE league_id = $1 ORDER BY id`,
          [leagueId],
        )
      ).rows,
    });
    const before = await readState();

    const expressModule = await import("express");
    const { default: leaguesRouter } = await import("../src/routes/leagues.ts");
    const express = expressModule.default;
    const app = express();
    app.use((req, _res, next) => {
      const header = req.headers["x-test-clerk-user"];
      const requestedUser =
        typeof header === "string" && header.trim().length > 0 ? header : null;
      Object.defineProperty(req, "auth", {
        configurable: true,
        value: (_options?: unknown) => ({
          tokenType: "session_token",
          isAuthenticated: requestedUser !== null,
          userId: requestedUser,
          sessionClaims: requestedUser
            ? { sub: requestedUser, userId: requestedUser }
            : null,
          sessionId: requestedUser ? `test-session-${requestedUser}` : null,
          sessionStatus: null,
          actor: null,
          orgId: null,
          orgRole: null,
          orgSlug: null,
          orgPermissions: null,
          factorVerificationAge: null,
          getToken: async () => null,
          has: () => false,
          debug: () => ({}),
        }),
      });
      next();
    });
    app.use(express.json({ limit: "5mb" }));
    app.use("/api/leagues", leaguesRouter);

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.on("request", app);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    serverStarted = true;
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("power rankings test server did not expose a TCP address");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const request = async (
      userId: string | null,
      path: string,
    ): Promise<HttpResult> => {
      const response = await originalFetch(`${baseUrl}${path}`, {
        headers: userId ? { "x-test-clerk-user": userId } : undefined,
      });
      const text = await response.text();
      return {
        status: response.status,
        body: text.length > 0 ? JSON.parse(text) : null,
      };
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (/sleeper\.app|api\.sleeper/i.test(url)) {
        providerCalls += 1;
        throw new Error(`provider call forbidden in power rankings GET: ${url}`);
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const unauthorized = await request(null, `/api/leagues/${leagueId}/power-rankings`);
    assert.equal(unauthorized.status, 401);
    assert.equal((unauthorized.body as JsonObject).code, "UNAUTHORIZED");

    const forbidden = await request(nonmemberId, `/api/leagues/${leagueId}/power-rankings`);
    assert.equal(forbidden.status, 403);
    assert.equal((forbidden.body as JsonObject).code, "LEAGUE_ACCESS_DENIED");

    const owner = await request(
      ownerId,
      `/api/leagues/${leagueId}/power-rankings?userId=${encodeURIComponent(nonmemberId)}`,
    );
    assert.equal(owner.status, 200, JSON.stringify(owner.body));
    const body = objectBody(owner);
    const parsed = validateGeneratedResponse(body);
    assert.equal(parsed.version, "1.1");
    assert.equal(parsed.calculationVersion, "1.1");
    assert.deepEqual(parsed.configuration.weights, {
      startingRosterValue: 0.15,
      record: 0.3,
      pointsFor: 0.2,
      strengthOfSchedule: 0.2,
      pointsAgainst: 0.1,
      benchValue: 0.05,
    });
    assert.equal(parsed.status, "NOT_READY");
    assert.equal(parsed.rankings.every((row) => row.powerScore === null && row.rank === null), true);
    assert.equal(parsed.freshness.isStale, true);
    assert.equal(parsed.freshness.lastSuccessfulSyncAt?.toISOString(), "2025-01-10T00:01:00.000Z");
    assert.equal(parsed.freshness.latestFailedAttempt?.id, `${leagueId}-sync-failed`);
    assert.equal(parsed.rankings[0]?.startingRosterValue, null);
    assert.equal(parsed.rankings[0]?.startingRosterValueScore, null);

    const persistedOverview = await request(ownerId, `/api/leagues/${leagueId}/overview`);
    assert.equal(persistedOverview.status, 200, JSON.stringify(persistedOverview.body));
    const overviewBody = objectBody(persistedOverview);
    const dualPlayer = overviewBody.rosters
      .flatMap((roster: JsonObject) => roster.players)
      .find((player: JsonObject) => player.canonicalPlayerId === canonicalA);
    assert.deepEqual(dualPlayer?.eligiblePositions, ["RB", "WR"]);
    assert.equal(dualPlayer?.position, "RB");

    const dualEligible = parsed.rankings
      .flatMap((row) => row.optimizer?.starters ?? [])
      .find((starter) => starter.canonicalPlayerId === canonicalA);
    // Market values are deliberately absent, so optimization exposes a
    // missing-value explanation rather than inventing a lineup value. The
    // dual-position evidence is asserted via the persisted overview below.
    assert.equal(dualEligible, undefined);
    assert.equal(providerCalls, 0, "power rankings GET must not call Sleeper");

    const overview = await db.pool.query<{
      eligible_positions: unknown;
      raw_metadata: unknown;
    }>(
      `SELECT rsp.raw_metadata,
              cp.position,
              rsp.canonical_player_id,
              rsp.raw_metadata->'providerPlayer'->'fantasy_positions' AS eligible_positions
         FROM roster_snapshot_players rsp
         JOIN canonical_players cp ON cp.id = rsp.canonical_player_id
        WHERE rsp.id = $1`,
      [playerA],
    );
    assert.deepEqual(overview.rows[0]?.eligible_positions, ["RB", "WR"]);
    assert.equal(overview.rows[0]?.canonical_player_id, canonicalA);

    assert.deepEqual(
      await readState(),
      before,
      "power rankings and overview GETs must not mutate persisted data",
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (serverStarted) await closeServer(server);
    await pool.query("DELETE FROM leagues WHERE id = $1", [leagueId]);
    await pool.query("DELETE FROM canonical_players WHERE id IN ($1, $2)", [
      canonicalA,
      canonicalB,
    ]);
    const leakedCanonicals = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM canonical_players WHERE id IN ($1, $2)",
      [canonicalA, canonicalB],
    );
    assert.equal(leakedCanonicals.rows[0]?.count, 0, "test-owned canonical fixtures must not leak");
    await pool.query("DELETE FROM users WHERE clerk_user_id IN ($1, $2)", [
      ownerId,
      nonmemberId,
    ]);
  }
});