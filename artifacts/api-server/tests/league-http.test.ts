import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import type { Pool } from "pg";

type HttpResult = {
  status: number;
  body: unknown;
};

type JsonObject = Record<string, unknown>;

function objectBody(result: HttpResult): JsonObject {
  assert.ok(
    result.body !== null && typeof result.body === "object",
    `expected a JSON object, got ${String(result.body)}`,
  );
  return result.body as JsonObject;
}

function expectStatus(result: HttpResult, status: number): JsonObject {
  assert.equal(result.status, status, JSON.stringify(result.body));
  return objectBody(result);
}

function expectError(
  result: HttpResult,
  status: number,
  code: string,
): JsonObject {
  const body = expectStatus(result, status);
  assert.equal(body.code, code, JSON.stringify(body));
  return body;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function localTeamKey(userId: string, snapshotId: string, index: number): string {
  const namespace = `session_${createHash("sha256")
    .update(`${userId}\u0000${snapshotId}`)
    .digest("hex")
    .slice(0, 32)}`;
  return `${namespace}:local:${index}`;
}

test("league HTTP authorization and imports use real routes and the dev database", async () => {
  const fixtureSuffix = randomUUID();
  const userA = `league-http-a-${fixtureSuffix}`;
  const userB = `league-http-b-${fixtureSuffix}`;
  const fixtureUsers = [userA, userB];
  const localSnapshot = {
    id: `local-http-snapshot-${fixtureSuffix}`,
    league: {
      name: `Private HTTP League ${fixtureSuffix}`,
      season: "2025",
      size: 2,
      scoring: "Half PPR",
      qbSlots: 1,
      rbSlots: 2,
      wrSlots: 2,
      teSlots: 1,
      flexSlots: 1,
      superflex: false,
      benchSpots: 4,
    },
    imported: {
      teamNames: [`Local A ${fixtureSuffix}`, `Local B ${fixtureSuffix}`],
      managerNames: [`Manager A ${fixtureSuffix}`, `Manager B ${fixtureSuffix}`],
    },
    browserMarker: "same-private-snapshot-for-both-users",
  };
  const localIdempotencyKey = `same-local-key-${fixtureSuffix}`;
  const sleeperProviderLeagueId = `9${Date.now()}${fixtureSuffix
    .replace(/\D/g, "")
    .slice(0, 10)}`;
  const sleeperSeason = "2025";
  const sleeperFixture = {
    league: {
      league_id: sleeperProviderLeagueId,
      name: `Authoritative Sleeper League ${fixtureSuffix}`,
      season: sleeperSeason,
      total_rosters: 2,
      roster_positions: [
        "QB",
        "RB",
        "RB",
        "WR",
        "WR",
        "TE",
        "FLEX",
        "BN",
        "BN",
      ],
      scoring_settings: { rec: 0.5 },
    },
    users: [
      {
        user_id: "sleeper-user-a",
        display_name: `Sleeper Manager A ${fixtureSuffix}`,
        metadata: { team_name: `Sleeper Team A ${fixtureSuffix}` },
      },
      {
        user_id: "sleeper-user-b",
        display_name: `Sleeper Manager B ${fixtureSuffix}`,
        metadata: { team_name: `Sleeper Team B ${fixtureSuffix}` },
      },
    ],
    rosters: [
      { roster_id: 1, owner_id: "sleeper-user-a" },
      { roster_id: 2, owner_id: "sleeper-user-b" },
    ],
  };
  const sleeperTeamKey = "sleeper-roster:1";
  const createdLeagueIds = new Set<string>();
  const originalFetch = globalThis.fetch.bind(globalThis);
  let dbPool: Pool | undefined;
  let server: Server | undefined;
  let serverStarted = false;
  let schemaReady = false;

  try {
    if (!process.env.DATABASE_URL) {
      throw new Error(
        "league HTTP integration tests require DATABASE_URL; refusing to run without the dev database",
      );
    }

    const db = await import("@workspace/db");
    dbPool = db.pool;
    const schema = await dbPool.query<{ table_name: string; present: string | null }>(
      `SELECT table_name, to_regclass('public.' || table_name) AS present
         FROM unnest(ARRAY[
           'users',
           'leagues',
           'league_settings_versions',
           'league_teams',
           'user_leagues',
           'league_imports'
         ]) AS required(table_name)`,
    );
    const missingTables = schema.rows
      .filter((row) => !row.present)
      .map((row) => row.table_name);
    assert.deepEqual(
      missingTables,
      [],
      `league integration schema is not applied; missing tables: ${missingTables.join(", ")}`,
    );
    schemaReady = true;

    const existingSleeperIdentity = await dbPool.query(
      `SELECT id
         FROM leagues
        WHERE provider = 'sleeper'
          AND provider_league_id = $1
          AND season = $2`,
      [sleeperProviderLeagueId, sleeperSeason],
    );
    assert.equal(
      existingSleeperIdentity.rowCount,
      0,
      "the generated Sleeper fixture identity unexpectedly already exists",
    );

    const expressModule = await import("express");
    const { default: leaguesRouter } = await import("../src/routes/leagues.ts");
    const express = expressModule.default;
    const app = express();

    /*
     * This is a test-only Clerk middleware fixture. Clerk 2.1's getAuth()
     * contract calls req.auth(options), so the fixture deliberately installs
     * a callable auth property rather than bypassing production auth code.
     */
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

    const httpServer = createServer(app);
    server = httpServer;
    await new Promise<void>((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    serverStarted = true;
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("HTTP integration test server did not expose a TCP address");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const request = async (
      userId: string | null,
      method: string,
      path: string,
      body?: unknown,
    ): Promise<HttpResult> => {
      const headers: Record<string, string> = {};
      if (body !== undefined) headers["content-type"] = "application/json";
      if (userId !== null) headers["x-test-clerk-user"] = userId;
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed: unknown = null;
      if (text.length > 0) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      return { status: response.status, body: parsed };
    };

    /*
     * Sleeper responses are authoritative provider fixtures. HTTP requests to
     * this test server still use the original fetch implementation; only the
     * service's external Sleeper URLs are intercepted.
     */
    globalThis.fetch = (async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (!url.startsWith("https://api.sleeper.app/v1/")) {
        return originalFetch(input, init);
      }
      const path = new URL(url).pathname;
      const expectedPrefix = `/v1/league/${sleeperProviderLeagueId}`;
      if (!path.startsWith(expectedPrefix)) {
        return new Response(JSON.stringify({ error: "unexpected Sleeper path" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      const suffix = path.slice(expectedPrefix.length);
      const payload =
        suffix === ""
          ? sleeperFixture.league
          : suffix === "/users"
            ? sleeperFixture.users
            : suffix === "/rosters"
              ? sleeperFixture.rosters
              : { error: "unexpected Sleeper path" };
      return new Response(JSON.stringify(payload), {
        status: suffix === "" || suffix === "/users" || suffix === "/rosters" ? 200 : 500,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    expectError(await request(null, "GET", "/api/leagues"), 401, "UNAUTHORIZED");
    expectError(
      await request(null, "POST", "/api/leagues/preview", {
        provider: "local",
        idempotencyKey: `unauthenticated-preview-${fixtureSuffix}`,
        snapshot: localSnapshot,
      }),
      401,
      "UNAUTHORIZED",
    );
    expectError(
      await request(null, "POST", "/api/leagues/import", {
        provider: "local",
        idempotencyKey: `unauthenticated-${fixtureSuffix}`,
        snapshot: localSnapshot,
      }),
      401,
      "UNAUTHORIZED",
    );
    expectError(
      await request(userA, "POST", "/api/leagues/import", {
        provider: "local",
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await request(userA, "POST", "/api/leagues/import", {
        provider: "local",
        idempotencyKey: `invalid-snapshot-${fixtureSuffix}`,
        snapshot: {
          id: `invalid-${fixtureSuffix}`,
          league: {
            name: "Invalid",
            season: "2025",
            size: 2,
            scoring: "Not A Scoring Format",
            qbSlots: 1,
            rbSlots: 1,
            wrSlots: 1,
            teSlots: 1,
            flexSlots: 0,
            superflex: false,
            benchSpots: 1,
          },
        },
      }),
      422,
      "UNSUPPORTED_SCORING_FORMAT",
    );

    const localImportBodyA = {
      provider: "local",
      idempotencyKey: localIdempotencyKey,
      selectedTeamKey: localTeamKey(userA, localSnapshot.id, 1),
      snapshot: localSnapshot,
    };
    const localImportA = expectStatus(
      await request(userA, "POST", "/api/leagues/import", localImportBodyA),
      201,
    );
    const localLeagueA = localImportA.league as JsonObject;
    const localLeagueAId = String(localLeagueA.id);
    createdLeagueIds.add(localLeagueAId);
    assert.equal(localImportA.idempotent, false);

    const localRetryA = expectStatus(
      await request(userA, "POST", "/api/leagues/import", localImportBodyA),
      201,
    );
    assert.equal(localRetryA.idempotent, true);
    assert.equal(
      (localRetryA.league as JsonObject).id,
      localLeagueAId,
      "a duplicate import must return the original local league",
    );

    /*
     * The same local SavedLeague id and idempotency key are intentionally
     * imported by another user. User-scoped local namespaces must produce a
     * different canonical league and private import row.
     */
    const localImportB = expectStatus(
      await request(userB, "POST", "/api/leagues/import", {
        ...localImportBodyA,
        selectedTeamKey: localTeamKey(userB, localSnapshot.id, 1),
      }),
      201,
    );
    const localLeagueB = localImportB.league as JsonObject;
    const localLeagueBId = String(localLeagueB.id);
    createdLeagueIds.add(localLeagueBId);
    assert.notEqual(
      localLeagueBId,
      localLeagueAId,
      "the same local key must not share a canonical league across users",
    );

    const localDetailA = expectStatus(
      await request(userA, "GET", `/api/leagues/${localLeagueAId}`),
      200,
    );
    assert.equal(localDetailA.name, localSnapshot.league.name);
    assert.equal(localDetailA.access && (localDetailA.access as JsonObject).role, "owner");
    const localTeamsA = expectStatus(
      await request(userA, "GET", `/api/leagues/${localLeagueAId}/teams`),
      200,
    );
    const teamsA = localTeamsA.teams as Array<JsonObject>;
    assert.equal(teamsA.length, 2);
    assert.equal(teamsA[0]?.source, "local");
    const localSettingsA = expectStatus(
      await request(userA, "GET", `/api/leagues/${localLeagueAId}/settings`),
      200,
    );
    assert.equal(localSettingsA.scoringFormat, "Half PPR");
    const localAccessA = expectStatus(
      await request(userA, "GET", `/api/leagues/${localLeagueAId}/access`),
      200,
    );
    assert.equal(localAccessA.role, "owner");
    assert.equal(
      (localAccessA.selectedTeam as JsonObject).id,
      (teamsA[0] as JsonObject).id,
    );

    const secondLocalTeamId = String((teamsA[1] as JsonObject).id);
    expectError(
      await request(userA, "PUT", `/api/leagues/${localLeagueAId}/team-selection`, {
        teamId: `invalid-team-${fixtureSuffix}`,
      }),
      422,
      "TEAM_LEAGUE_MISMATCH",
    );
    const teamUpdateA = expectStatus(
      await request(
        userA,
        "PUT",
        `/api/leagues/${localLeagueAId}/team-selection`,
        { teamId: secondLocalTeamId },
      ),
      200,
    );
    assert.equal(teamUpdateA.selectedTeamId, secondLocalTeamId);

    const listA = expectStatus(await request(userA, "GET", "/api/leagues"), 200);
    const listedIdsA = (listA.leagues as Array<JsonObject>).map((league) =>
      String(league.id),
    );
    assert.ok(listedIdsA.includes(localLeagueAId));
    assert.ok(!listedIdsA.includes(localLeagueBId));
    const listedLocalA = (listA.leagues as Array<JsonObject>).find(
      (league) => String(league.id) === localLeagueAId,
    );
    assert.ok(listedLocalA);
    assert.equal("sync" in listedLocalA, false, "local leagues omit provider sync state");

    const privateLeaguePairs = [
      { attacker: userA, targetLeagueId: localLeagueBId },
      { attacker: userB, targetLeagueId: localLeagueAId },
    ];
    const privateReadSuffixes = [
      "",
      "/teams",
      "/settings",
      "/access",
      "/overview",
      "/power-rankings",
      "/market-values",
    ];
    for (const { attacker, targetLeagueId } of privateLeaguePairs) {
      for (const suffix of privateReadSuffixes) {
        expectError(
          await request(attacker, "GET", `/api/leagues/${targetLeagueId}${suffix}`),
          403,
          "LEAGUE_ACCESS_DENIED",
        );
      }
      expectError(
        await request(attacker, "POST", `/api/leagues/${targetLeagueId}/sync`, {}),
        403,
        "LEAGUE_ACCESS_DENIED",
      );
      expectError(
        await request(
          attacker,
          "POST",
          `/api/leagues/${targetLeagueId}/market-values/sync`,
          {},
        ),
        403,
        "LEAGUE_ACCESS_DENIED",
      );
    }
    expectError(
      await request(userB, "PUT", `/api/leagues/${localLeagueAId}/team-selection`, {
        teamId: secondLocalTeamId,
      }),
      403,
      "LEAGUE_ACCESS_DENIED",
    );
    expectError(
      await request(userA, "PUT", `/api/leagues/${localLeagueBId}/team-selection`, {
        teamId: secondLocalTeamId,
      }),
      403,
      "LEAGUE_ACCESS_DENIED",
    );
    expectError(
      await request(userA, "GET", `/api/leagues/not-a-real-league-${fixtureSuffix}`),
      404,
      "LEAGUE_NOT_FOUND",
    );
    expectError(
      await request(null, "GET", `/api/leagues/${localLeagueAId}`),
      401,
      "UNAUTHORIZED",
    );
    for (const suffix of privateReadSuffixes) {
      expectError(
        await request(null, "GET", `/api/leagues/${localLeagueAId}${suffix}`),
        401,
        "UNAUTHORIZED",
      );
    }
    expectError(
      await request(null, "POST", `/api/leagues/${localLeagueAId}/sync`, {}),
      401,
      "UNAUTHORIZED",
    );
    expectError(
      await request(
        null,
        "POST",
        `/api/leagues/${localLeagueAId}/market-values/sync`,
        {},
      ),
      401,
      "UNAUTHORIZED",
    );
    expectError(
      await request(
        null,
        "PUT",
        `/api/leagues/${localLeagueAId}/team-selection`,
        { teamId: secondLocalTeamId },
      ),
      401,
      "UNAUTHORIZED",
    );

    const localDetailB = expectStatus(
      await request(userB, "GET", `/api/leagues/${localLeagueBId}`),
      200,
    );
    assert.equal(localDetailB.access && (localDetailB.access as JsonObject).role, "owner");
    const localTeamsB = expectStatus(
      await request(userB, "GET", `/api/leagues/${localLeagueBId}/teams`),
      200,
    );
    const teamsB = localTeamsB.teams as Array<JsonObject>;
    assert.equal(teamsB.length, 2);
    expectError(
      await request(userA, "PUT", `/api/leagues/${localLeagueAId}/team-selection`, {
        teamId: String(teamsB[0]?.id),
      }),
      422,
      "TEAM_LEAGUE_MISMATCH",
    );

    const previewSleeper = expectStatus(
      await request(userA, "POST", "/api/leagues/preview", {
        provider: "sleeper",
        providerLeagueId: sleeperProviderLeagueId,
        season: sleeperSeason,
        idempotencyKey: `sleeper-preview-${fixtureSuffix}`,
        selectedTeamKey: sleeperTeamKey,
      }),
      200,
    );
    assert.equal(previewSleeper.name, sleeperFixture.league.name);
    assert.equal(
      (previewSleeper.teams as Array<JsonObject>)[0]?.providerTeamId,
      "1",
      "Sleeper teams must use authoritative roster_id values",
    );

    const sleeperBodyA = {
      provider: "sleeper",
      providerLeagueId: sleeperProviderLeagueId,
      season: sleeperSeason,
      idempotencyKey: `sleeper-import-a-${fixtureSuffix}`,
      selectedTeamKey: sleeperTeamKey,
      snapshot: {
        browserMarker: "sleeper-private-browser-snapshot-a",
        league: { name: "browser supplied forgery A" },
      },
    };
    const sleeperImportA = expectStatus(
      await request(userA, "POST", "/api/leagues/import", sleeperBodyA),
      201,
    );
    const sleeperLeagueId = String((sleeperImportA.league as JsonObject).id);
    createdLeagueIds.add(sleeperLeagueId);
    assert.equal((sleeperImportA.league as JsonObject).name, sleeperFixture.league.name);

    const sleeperRetryA = expectStatus(
      await request(userA, "POST", "/api/leagues/import", sleeperBodyA),
      201,
    );
    assert.equal(sleeperRetryA.idempotent, true);
    assert.equal((sleeperRetryA.league as JsonObject).id, sleeperLeagueId);

    const sleeperBodyB = {
      ...sleeperBodyA,
      idempotencyKey: `sleeper-import-b-${fixtureSuffix}`,
      selectedTeamKey: "sleeper-roster:2",
      snapshot: {
        browserMarker: "sleeper-private-browser-snapshot-b",
        league: { name: "browser supplied forgery B" },
      },
    };
    const sleeperImportB = expectStatus(
      await request(userB, "POST", "/api/leagues/import", sleeperBodyB),
      201,
    );
    assert.equal((sleeperImportB.league as JsonObject).id, sleeperLeagueId);

    const sleeperTeams = expectStatus(
      await request(userB, "GET", `/api/leagues/${sleeperLeagueId}/teams`),
      200,
    );
    assert.deepEqual(
      (sleeperTeams.teams as Array<JsonObject>).map((team) => team.providerTeamId),
      ["1", "2"],
      "duplicate Sleeper imports must retain stable canonical roster identities",
    );

    const localImports = await dbPool.query<{
      clerk_user_id: string;
      league_id: string;
      idempotency_key: string;
      local_identity_namespace: string | null;
    }>(
      `SELECT clerk_user_id, league_id, idempotency_key, local_identity_namespace
         FROM league_imports
        WHERE clerk_user_id = ANY($1::text[])
          AND provider = 'local'
        ORDER BY clerk_user_id`,
      [fixtureUsers],
    );
    assert.equal(localImports.rowCount, 2, "duplicate local retry must not add an import row");
    assert.notEqual(
      localImports.rows[0]?.local_identity_namespace,
      localImports.rows[1]?.local_identity_namespace,
    );
    assert.deepEqual(
      new Set(localImports.rows.map((row) => row.league_id)),
      new Set([localLeagueAId, localLeagueBId]),
    );

    const sleeperImports = await dbPool.query<{
      clerk_user_id: string;
      league_id: string;
      raw_snapshot: JsonObject | null;
    }>(
      `SELECT clerk_user_id, league_id, raw_snapshot
         FROM league_imports
        WHERE clerk_user_id = ANY($1::text[])
          AND provider = 'sleeper'
        ORDER BY clerk_user_id`,
      [fixtureUsers],
    );
    assert.equal(sleeperImports.rowCount, 2);
    assert.deepEqual(
      new Set(sleeperImports.rows.map((row) => row.league_id)),
      new Set([sleeperLeagueId]),
    );
    assert.deepEqual(
      sleeperImports.rows.map((row) => row.raw_snapshot?.browserMarker),
      [
        "sleeper-private-browser-snapshot-a",
        "sleeper-private-browser-snapshot-b",
      ],
    );

    const membershipRows = await dbPool.query<{
      clerk_user_id: string;
      league_id: string;
      role: string;
      selected_team_id: string | null;
    }>(
      `SELECT clerk_user_id, league_id, role, selected_team_id
         FROM user_leagues
        WHERE clerk_user_id = ANY($1::text[])
        ORDER BY league_id, clerk_user_id`,
      [fixtureUsers],
    );
    const localMemberships = membershipRows.rows.filter((row) =>
      [localLeagueAId, localLeagueBId].includes(row.league_id),
    );
    assert.equal(localMemberships.length, 2);
    assert.deepEqual(
      new Set(localMemberships.map((row) => row.clerk_user_id)),
      new Set(fixtureUsers),
    );
    assert.ok(localMemberships.every((row) => row.role === "owner"));
    assert.ok(localMemberships.every((row) => row.selected_team_id !== null));

    const sleeperMemberships = membershipRows.rows.filter(
      (row) => row.league_id === sleeperLeagueId,
    );
    assert.equal(
      sleeperMemberships.length,
      2,
      "canonical Sleeper league must have explicit membership for both importers",
    );
    assert.ok(sleeperMemberships.every((row) => row.role === "member"));
    assert.ok(sleeperMemberships.every((row) => row.selected_team_id !== null));
    assert.equal(
      new Set(sleeperMemberships.map((row) => row.selected_team_id)).size,
      2,
      "selected team membership must remain user-specific on a shared canonical league",
    );

    const { getLeagueSyncState } = await import("../src/lib/leagueSync.ts");
    const expectedSleeperSync = await getLeagueSyncState(dbPool, sleeperLeagueId);
    const sleeperListA = expectStatus(await request(userA, "GET", "/api/leagues"), 200);
    const listedSleeperA = (sleeperListA.leagues as Array<JsonObject>).find(
      (league) => String(league.id) === sleeperLeagueId,
    );
    assert.ok(listedSleeperA, "authorized Sleeper membership must remain in the list");
    assert.deepEqual(listedSleeperA.sync, expectedSleeperSync);
    const sleeperListB = expectStatus(await request(userB, "GET", "/api/leagues"), 200);
    assert.ok(
      (sleeperListB.leagues as Array<JsonObject>).some(
        (league) => String(league.id) === sleeperLeagueId,
      ),
      "shared Sleeper membership must remain visible to the second authorized user",
    );
    assert.ok(
      !(sleeperListB.leagues as Array<JsonObject>).some(
        (league) => String(league.id) === localLeagueAId,
      ),
      "unauthorized local league must not appear in another user's list",
    );
  } finally {
    globalThis.fetch = originalFetch;
    try {
      if (server && serverStarted) await closeServer(server);
    } finally {
      if (dbPool) {
        try {
          if (schemaReady && fixtureUsers.length > 0) {
            const importedFixtures = await dbPool.query<{ league_id: string }>(
              `SELECT DISTINCT league_id
                 FROM league_imports
                WHERE clerk_user_id = ANY($1::text[])`,
              [fixtureUsers],
            );
            for (const row of importedFixtures.rows) createdLeagueIds.add(row.league_id);
            if (createdLeagueIds.size > 0) {
              await dbPool.query(
                "DELETE FROM leagues WHERE id = ANY($1::text[])",
                [Array.from(createdLeagueIds)],
              );
            }
            await dbPool.query(
              "DELETE FROM users WHERE clerk_user_id = ANY($1::text[])",
              [fixtureUsers],
            );
          }
        } finally {
          await dbPool.end();
        }
      }
    }
  }
});