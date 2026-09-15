import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import type { PoolClient } from "pg";

const hasDatabase = Boolean(process.env.DATABASE_URL);

after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

async function databaseOrSkip(t: { skip: (reason?: string) => void }) {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return null;
  }
  const db = await import("@workspace/db");
  const client = await db.pool.connect();
  try {
    const result = await client.query<{ present: string | null }>(
      "SELECT to_regclass('public.leagues') AS present",
    );
    if (!result.rows[0]?.present) {
      t.skip("league foundation schema has not been applied yet");
      client.release();
      return null;
    }
  } catch (error) {
    client.release();
    throw error;
  }
  return { db, client };
}

async function expectRejectedInSavepoint(
  client: PoolClient,
  operation: () => Promise<unknown>,
  predicate?: (error: unknown) => boolean,
) {
  await client.query("SAVEPOINT expected_failure");
  try {
    await assert.rejects(operation(), predicate);
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT expected_failure");
    await client.query("RELEASE SAVEPOINT expected_failure");
  }
}

test("league persistence rolls back all rows on a failed import", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  const { client } = context;
  const id = `test_${randomUUID()}`;
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO users (clerk_user_id) VALUES ($1) ON CONFLICT DO NOTHING",
      [id],
    );
    await client.query(
      `INSERT INTO leagues (id, provider, provider_league_id, season, name)
       VALUES ($1, 'local', $2, 'test', 'rollback')`,
      [id, id],
    );
    await client.query(
      "INSERT INTO user_leagues (clerk_user_id, league_id) VALUES ($1, $2)",
      [id, id],
    );
    await client.query(
      `INSERT INTO league_imports
       (id, clerk_user_id, league_id, idempotency_key, provider, request_fingerprint)
       VALUES ($1, $2, $3, 'same', 'local', 'fingerprint')`,
      [`${id}_import`, id, id],
    );
    await client.query("ROLLBACK");
  } finally {
    // If setup itself fails, rollback and let that failure fail the test. Do
    // not catch every error as if it were the intentional rollback.
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
  const check = await context.db.pool.query(
    "SELECT 1 FROM leagues WHERE id = $1",
    [id],
  );
  assert.equal(check.rowCount, 0);
});

test("database constraints protect provider identity and membership uniqueness", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  const { client, db } = context;
  const id = `test_${randomUUID()}`;
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO users (clerk_user_id) VALUES ($1) ON CONFLICT DO NOTHING",
      [id],
    );
    await client.query(
      `INSERT INTO leagues (id, provider, provider_league_id, season, name)
       VALUES ($1, 'local', $2, 'test', 'unique')`,
      [id, `${id}_provider`],
    );
    await expectRejectedInSavepoint(
      client,
      () => client.query(
        `INSERT INTO leagues (id, provider, provider_league_id, season, name)
         VALUES ($1, 'local', $2, 'test', 'duplicate')`,
        [`${id}_second`, `${id}_provider`],
      ),
      (error: unknown) =>
        Boolean(error && typeof error === "object" && "code" in error &&
          (error as { code?: string }).code === "23505"),
    );
    await client.query(
      "INSERT INTO user_leagues (clerk_user_id, league_id) VALUES ($1, $2)",
      [id, id],
    );
    await expectRejectedInSavepoint(
      client,
      () => client.query(
        "INSERT INTO user_leagues (clerk_user_id, league_id) VALUES ($1, $2)",
        [id, id],
      ),
      (error: unknown) =>
        Boolean(error && typeof error === "object" && "code" in error &&
          (error as { code?: string }).code === "23505"),
    );
    await client.query("ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  await db.pool.query("DELETE FROM users WHERE clerk_user_id = $1", [id]);
});

test("selected team foreign key cannot cross leagues", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  const { client } = context;
  const id = `test_${randomUUID()}`;
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO users (clerk_user_id) VALUES ($1) ON CONFLICT DO NOTHING",
      [id],
    );
    await client.query(
      `INSERT INTO leagues (id, provider, provider_league_id, season, name)
       VALUES ($1, 'local', $2, 'test', 'a'), ($3, 'local', $4, 'test', 'b')`,
      [id, `${id}_a`, `${id}_b`, `${id}_b_provider`],
    );
    await client.query(
      `INSERT INTO league_teams
       (id, league_id, team_key, name, source)
       VALUES ($1, $2, 'a:1', 'A', 'local'), ($3, $4, 'b:1', 'B', 'local')`,
      [`${id}_team_a`, id, `${id}_team_b`, `${id}_b`],
    );
    await expectRejectedInSavepoint(
      client,
      () => client.query(
        `INSERT INTO user_leagues
         (clerk_user_id, league_id, selected_team_id)
         VALUES ($1, $2, $3)`,
        [id, id, `${id}_team_b`],
      ),
    );
    await client.query("ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
});

test("player resolution prefers exact provider IDs and reports ambiguity", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  const { client, db } = context;
  const ready = await client.query<{ players: string | null }>(
    "SELECT to_regclass('public.canonical_players') AS players",
  );
  if (!ready.rows[0]?.players) {
    client.release();
    t.skip("player identity schema has not been applied yet");
    return;
  }
  const { resolveCanonicalPlayer } = await import("../src/lib/playerIdentity");
  const id = `test_player_${randomUUID()}`;
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO canonical_players (id, display_name, position, nfl_team)
       VALUES ($1, 'Test Player', 'RB', 'TST')`,
      [id],
    );
    await client.query(
      `INSERT INTO player_provider_ids
       (id, canonical_player_id, provider, provider_player_id)
       VALUES ($1, $2, 'sleeper', 'native-test-id')`,
      [`${id}_provider`, id],
    );
    await client.query("COMMIT");
    const exact = await resolveCanonicalPlayer({
      provider: "sleeper",
      providerPlayerId: "native-test-id",
      displayName: "Completely Different",
    });
    assert.deepEqual(exact, {
      status: "RESOLVED",
      canonicalPlayerId: id,
      matchedBy: "provider_id",
    });
    const unresolved = await resolveCanonicalPlayer({
      provider: "sleeper",
      providerPlayerId: "missing-native-id",
      displayName: "No Such Player",
    });
    assert.equal(unresolved.status, "UNRESOLVED");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  await db.pool.query("DELETE FROM canonical_players WHERE id = $1", [id]);
});

test("player aliases honor provider scope and retain legitimate ambiguity", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  const { client, db } = context;
  const ready = await client.query<{ aliases: string | null }>(
    "SELECT to_regclass('public.player_aliases') AS aliases",
  );
  if (!ready.rows[0]?.aliases) {
    client.release();
    t.skip("player identity schema has not been applied yet");
    return;
  }
  const { resolveCanonicalPlayer } = await import("../src/lib/playerIdentity");
  const firstId = `test_alias_${randomUUID()}`;
  const secondId = `test_alias_${randomUUID()}`;
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO canonical_players (id, display_name)
       VALUES ($1, 'Scoped Person'), ($2, 'Canonical Name')`,
      [firstId, secondId],
    );
    await client.query(
      `INSERT INTO player_aliases
       (id, canonical_player_id, provider, alias, normalized_alias)
       VALUES ($1, $2, 'sleeper', 'Scoped Alias', 'scoped alias'),
              ($3, $2, NULL, 'Global Alias', 'global alias'),
              ($4, $5, NULL, 'Global Alias', 'global alias'),
              ($6, $5, 'sleeper', 'Canonical Name', 'canonical name')`,
      [
        `${firstId}_sleeper`,
        firstId,
        `${firstId}_global`,
        `${secondId}_global`,
        secondId,
        `${secondId}_sleeper`,
      ],
    );
    await expectRejectedInSavepoint(
      client,
      () =>
        client.query(
          `INSERT INTO player_aliases
           (id, canonical_player_id, provider, alias, normalized_alias)
           VALUES ($1, $2, NULL, 'Global Alias', 'global alias')`,
          [`${firstId}_global_duplicate`, firstId],
        ),
      (error: unknown) =>
        Boolean(
          error &&
            typeof error === "object" &&
            "code" in error &&
            (error as { code?: string }).code === "23505",
        ),
    );
    await client.query("COMMIT");

    const providerMismatch = await resolveCanonicalPlayer({
      provider: "yahoo",
      providerPlayerId: "missing",
      displayName: "Scoped Alias",
    });
    assert.equal(providerMismatch.status, "UNRESOLVED");

    const global = await resolveCanonicalPlayer({
      provider: "yahoo",
      providerPlayerId: "missing-global",
      displayName: "Global Alias",
    });
    assert.equal(global.status, "AMBIGUOUS");
    if (global.status === "AMBIGUOUS") {
      assert.deepEqual(
        global.candidates.map((candidate) => candidate.canonicalPlayerId).sort(),
        [firstId, secondId].sort(),
      );
    }

    const ambiguous = await resolveCanonicalPlayer({
      provider: "yahoo",
      providerPlayerId: "missing-twin",
      displayName: "Canonical Name",
    });
    assert.equal(ambiguous.status, "RESOLVED");
    if (ambiguous.status === "RESOLVED") {
      assert.equal(ambiguous.canonicalPlayerId, secondId);
    }
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id IN ($1, $2)",
      [firstId, secondId],
    );
  }
});

test("idempotency keys reject a different local snapshot", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  context.client.release();
  const { db } = context;
  const userId = `test_import_${randomUUID()}`;
  const { importLeague, LeagueDomainError } = await import(
    "../src/lib/leagueFoundation"
  );
  const snapshot = {
    id: `snapshot_${randomUUID()}`,
    league: {
      name: "Idempotency Test",
      season: "2025",
      size: 1,
      scoring: "Standard",
      qbSlots: 1,
      rbSlots: 1,
      wrSlots: 1,
      teSlots: 1,
      flexSlots: 0,
      superflex: false,
      benchSpots: 1,
    },
    imported: { teamNames: ["One"], managerNames: ["Manager"] },
  };
  try {
    await importLeague(userId, {
      provider: "local",
      idempotencyKey: "same-key",
      snapshot,
    });
    await assert.rejects(
      importLeague(userId, {
        provider: "local",
        idempotencyKey: "same-key",
        snapshot: { ...snapshot, league: { ...snapshot.league, name: "Changed" } },
      }),
      (error: unknown) =>
        error instanceof LeagueDomainError &&
        error.status === 409 &&
        error.code === "IDEMPOTENCY_KEY_CONFLICT",
    );
  } finally {
    await db.pool.query("DELETE FROM users WHERE clerk_user_id = $1", [userId]);
  }
});

test("linked local Sleeper snapshots reuse the authoritative canonical league", async (t) => {
  const context = await databaseOrSkip(t);
  if (!context) return;
  context.client.release();
  const { db } = context;
  const directUserId = `test_direct_${randomUUID()}`;
  const linkedUserId = `test_linked_${randomUUID()}`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    const path = String(url);
    if (path.endsWith("/league/123")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          league_id: "123",
          name: "Authoritative Sleeper League",
          season: "2025",
          total_rosters: 1,
          roster_positions: ["QB", "RB", "WR", "BN"],
          scoring_settings: { rec: 0.5 },
        }),
      } as Response;
    }
    if (path.endsWith("/league/123/users")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { user_id: "owner", display_name: "Owner", metadata: { team_name: "Team" } },
        ],
      } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => [{ roster_id: 1, owner_id: "owner" }],
    } as Response;
  }) as typeof fetch;

  let directLeagueId: string | null = null;
  try {
    const direct = await (await import("../src/lib/leagueFoundation")).importLeague(
      directUserId,
      {
        provider: "sleeper",
        providerLeagueId: "123",
        idempotencyKey: "direct-key",
      },
    );
    directLeagueId = direct.league.id;
    const linkedInput = {
      provider: "local" as const,
      idempotencyKey: "linked-key",
      snapshot: {
        id: `saved_${randomUUID()}`,
        link: { provider: "sleeper", leagueId: "123", draftId: "draft-1" },
        // Deliberately conflicting browser fields must not become canonical.
        league: {
          name: "Untrusted Browser Name",
          season: "1900",
          size: 99,
        },
      },
    };
    const preview = await (
      await import("../src/lib/leagueFoundation")
    ).previewLeagueImport(linkedUserId, linkedInput);
    assert.equal(preview.provider, "sleeper");
    assert.equal(preview.name, "Authoritative Sleeper League");
    const linked = await (
      await import("../src/lib/leagueFoundation")
    ).importLeague(linkedUserId, linkedInput);
    assert.equal(linked.league.id, direct.league.id);
    assert.equal(linked.league.provider, "sleeper");
  } finally {
    globalThis.fetch = originalFetch;
    await db.pool.query("DELETE FROM users WHERE clerk_user_id IN ($1, $2)", [
      directUserId,
      linkedUserId,
    ]);
    if (directLeagueId) {
      await db.pool.query("DELETE FROM leagues WHERE id = $1", [directLeagueId]);
    }
  }
});