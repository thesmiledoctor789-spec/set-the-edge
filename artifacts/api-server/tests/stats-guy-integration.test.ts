import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import pg from "pg";
import {
  GetLeagueMarketValuesResponse,
  GetPowerRankingsResponse,
} from "@workspace/api-zod";
import type {
  ExternalMarketValue,
  MarketValueProviderResult,
} from "../src/lib/marketValueProvider";
import type { MarketValueContext } from "../src/lib/marketValueContext";

const hasDatabase = Boolean(process.env.DATABASE_URL);

type Database = Awaited<typeof import("@workspace/db")>;
type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as JsonObject;
}

function date(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  assert.equal(typeof value, "string");
  const result = new Date(value as string);
  assert.equal(Number.isNaN(result.valueOf()), false);
  return result;
}

function attempt(value: unknown): JsonObject | null {
  if (value === null) return null;
  const source = object(value);
  return { ...source, startedAt: date(source.startedAt), completedAt: date(source.completedAt) };
}

function parseMetadata(value: unknown) {
  const source = object(value);
  return GetLeagueMarketValuesResponse.parse({
    ...source,
    providerValueAsOf: date(source.providerValueAsOf),
    retrievedAt: date(source.retrievedAt),
    lastObservedAt: date(source.lastObservedAt),
    lastSuccessfulRetrieval: date(source.lastSuccessfulRetrieval),
    latestAttempt: attempt(source.latestAttempt),
    latestFailure: attempt(source.latestFailure),
  });
}

function parseRankings(value: unknown) {
  const source = object(value);
  const freshness = object(source.freshness);
  const marketValues = object(source.marketValues);
  return GetPowerRankingsResponse.parse({
    ...source,
    freshness: {
      ...freshness,
      lastSuccessfulSyncAt: date(freshness.lastSuccessfulSyncAt),
      latestFailedAttempt: attempt(freshness.latestFailedAttempt),
    },
    marketValues: {
      ...marketValues,
      providerValueAsOf: date(marketValues.providerValueAsOf),
      retrievedAt: date(marketValues.retrievedAt),
      lastObservedAt: date(marketValues.lastObservedAt),
      lastSuccessfulRetrieval: date(marketValues.lastSuccessfulRetrieval),
      latestAttempt: attempt(marketValues.latestAttempt),
      latestFailure: attempt(marketValues.latestFailure),
    },
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function player(
  id: string,
  name: string,
  sfDynasty: number,
): ExternalMarketValue {
  return {
    providerPlayerId: id, displayName: name, team: "TST", position: "QB",
    values: {
      sf_dynasty: sfDynasty,
      non_sf_dynasty: sfDynasty + 1,
      sf_redraft: sfDynasty + 2,
      non_sf_redraft: sfDynasty + 3,
    },
  };
}

function success(
  context: MarketValueContext,
  valuesAsOf: string,
  players: ExternalMarketValue[],
): MarketValueProviderResult {
  return {
    ok: true,
    dataset: {
      values: players,
      valuesAsOf: {
        sf_dynasty: valuesAsOf,
        non_sf_dynasty: valuesAsOf,
        sf_redraft: valuesAsOf,
        non_sf_redraft: valuesAsOf,
      },
    },
    metadata: {
      endpoint: "https://api.statsguyfantasy.com/api/v1/players",
      requestedAt: new Date().toISOString(),
      rowCount: players.length,
    },
    error: null,
  };
}

function failure(
  retryAfterSeconds?: number,
  message = "Stats Guy returned HTTP 503.",
): MarketValueProviderResult {
  return {
    ok: false,
    dataset: null,
    metadata: {
      endpoint: "https://api.statsguyfantasy.com/api/v1/players",
      requestedAt: new Date().toISOString(),
      rowCount: 0,
    },
    error: {
      code: retryAfterSeconds === undefined ? "HTTP_ERROR" : "RATE_LIMITED",
      message,
      endpoint: "https://api.statsguyfantasy.com/api/v1/players",
      retryable: true,
      ...(retryAfterSeconds === undefined ? {} : { httpStatus: 429, retryAfterSeconds }),
    },
  };
}

async function requireSchema(db: Database, t: { skip: (reason?: string) => void }): Promise<boolean> {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return false;
  }
  const required = [
    "users", "leagues", "league_settings_versions", "league_teams", "user_leagues",
    "league_sync_runs", "roster_snapshots", "roster_snapshot_players",
    "roster_snapshot_slots", "league_matchups", "league_standings",
    "canonical_players", "player_provider_ids", "player_aliases",
    "market_value_snapshots", "market_value_snapshot_players", "market_value_sync_runs",
  ];
  const result = await db.pool.query<{ table_name: string; present: string | null }>(
    `SELECT table_name, to_regclass('public.' || table_name) AS present
       FROM unnest($1::text[]) AS required(table_name)`,
    [required],
  );
  const missing = result.rows.filter((row) => !row.present).map((row) => row.table_name);
  if (missing.length) {
    t.skip(`Stats Guy integration schema has not been applied: ${missing.join(", ")}`);
    return false;
  }
  return true;
}

/**
 * The bulk guard and its advisory lock are provider-wide. Never run the
 * stateful test in the configured database: clone ONLY its public DDL into a
 * newly created empty database (not a schema/search_path in the shared DB).
 * PostgreSQL advisory locks are scoped to the database, too.
 */
async function isolatedMarketDatabase(t: { skip: (reason?: string) => void }) {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL is not configured");
    return null;
  }
  const sourceUrl = process.env.DATABASE_URL;
  const name = `statsguy_test_${randomUUID().replaceAll("-", "")}`;
  assert.match(name, /^statsguy_test_[a-f0-9]{32}$/);
  const target = new URL(sourceUrl);
  target.pathname = `/${name}`;
  const admin = new pg.Pool({ connectionString: sourceUrl, max: 1 });
  let created = false;
  let ready = false;
  try {
    // CREATE DATABASE is unavailable on some managed clusters; fail closed,
    // without ever falling back to the shared database.
    try {
      await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
      created = true;
    } catch (error) {
      if ((error as { code?: string }).code === "42501") {
        t.skip("CREATE DATABASE privilege required for isolated Stats Guy integration");
        return null;
      }
      throw error;
    }
    const ddl = execFileSync("pg_dump",
      ["--schema-only", "--schema=public", "--no-owner", "--no-privileges", sourceUrl],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    // pg_dump -n public can reference external relations or foreign servers.
    // Refuse to execute such a dump rather than accidentally linking to shared data.
    assert.doesNotMatch(ddl, /\b(?:CREATE FOREIGN TABLE|CREATE SERVER|CREATE USER MAPPING|CREATE SUBSCRIPTION)\b/i);
    // template0 creates a default public schema; the dump creates its own.
    const empty = new pg.Pool({ connectionString: target.href, max: 1 });
    try {
      await empty.query("DROP SCHEMA public CASCADE");
    } finally {
      await empty.end();
    }
    execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", target.href],
      { input: ddl, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
    const isolated = new pg.Pool({ connectionString: target.href, max: 2 });
    try {
      const state = await isolated.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM market_value_sync_runs`,
      );
      assert.equal(state.rows[0]?.n, "0", "clone must contain no real provider cooldown rows");
    } finally {
      await isolated.end();
    }
    process.env.DATABASE_URL = target.href;
    ready = true;
    return async () => {
      try {
        // db is imported only after switching DATABASE_URL; close its pool
        // before dropping the owned database, even if assertions throw.
        const db = await import("@workspace/db");
        await db.pool.end();
      } finally {
        process.env.DATABASE_URL = sourceUrl;
        await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
        await admin.end();
      }
    };
  } catch (error) {
    // No partial clone may ever be used as a fallback.
    process.env.DATABASE_URL = sourceUrl;
    throw error;
  } finally {
    if (!ready) {
      if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.end();
    }
    if (!created) assert.equal(process.env.DATABASE_URL, sourceUrl);
  }
}

/** Makes another controlled explicit sync eligible without waiting a day.
 * Both the success and the failed-attempt backoff clocks use completion time. */
async function ageBulkGuard(db: Database): Promise<void> {
  await db.pool.query(
    `UPDATE market_value_sync_runs
        SET started_at = NOW() - INTERVAL '26 hours',
            completed_at = CASE WHEN completed_at IS NOT NULL THEN NOW() - INTERVAL '26 hours' ELSE NULL END
      WHERE provider = 'statsguy' AND request_key = 'statsguy:players'`,
  );
}

async function counts(db: Database, contextKeys: string[]) {
  const result = await db.pool.query<{ snapshots: string; players: string }>(
    `SELECT
       (SELECT count(*) FROM market_value_snapshots
         WHERE provider = 'statsguy' AND context_key = ANY($1::text[])) AS snapshots,
       (SELECT count(*) FROM market_value_snapshot_players p
          JOIN market_value_snapshots s ON s.id = p.snapshot_id
         WHERE s.provider = 'statsguy' AND s.context_key = ANY($1::text[])) AS players`,
    [contextKeys],
  );
  return {
    snapshots: Number(result.rows[0]?.snapshots ?? 0),
    players: Number(result.rows[0]?.players ?? 0),
  };
}

test("Stats Guy bulk values persist safely, retain history, and power authorized read-only rankings", async (t) => {
  const closeIsolation = await isolatedMarketDatabase(t);
  if (!closeIsolation) return;
  let db: Database;
  let sleeperCanonicalId: typeof import("../src/lib/sleeperIdentity")["sleeperCanonicalId"];
  let schemaReady: boolean;
  try {
    db = await import("@workspace/db");
    ({ sleeperCanonicalId } = await import("../src/lib/sleeperIdentity"));
    // This worker's DB module is first loaded only after selecting the empty DB.
    // No stateful query below can touch the shared database.
    schemaReady = await requireSchema(db, t);
  } catch (error) {
    await closeIsolation();
    throw error;
  }
  if (!schemaReady) {
    await closeIsolation();
    return;
  }

  const suffix = randomUUID();
  const bootstrapRosterId = `bootstrap-roster-${suffix}`;
  const bootstrapTradeId = `bootstrap-trade-${suffix}`;
  const ownerId = `statsguy-owner-${suffix}`;
  const nonmemberId = `statsguy-nonmember-${suffix}`;
  const leagueA = `statsguy-league-a-${suffix}`;
  const leagueB = `statsguy-league-b-${suffix}`;
  const leagueRedraft = `statsguy-league-redraft-${suffix}`;
  const teamA = `${leagueA}-team-a`;
  const teamB = `${leagueA}-team-b`;
  const canonicalA = `${suffix}-canonical-a`;
  const canonicalB = `${suffix}-canonical-b`;
  const canonicalAliasA = `${suffix}-canonical-alias-a`;
  const canonicalAliasB = `${suffix}-canonical-alias-b`;
  const contextKeys = new Set<string>();
  const originalFetch = globalThis.fetch;
  let server: Server | undefined;
  let serverStarted = false;

  const knownA = "sleeper-known-a";
  const knownB = "sleeper-known-b";
  const duplicateA = "sleeper-duplicate-a";
  const duplicateB = "sleeper-duplicate-b";
  const allPlayers = () => [
    player(knownA, "Known Player A", 100),
    player(knownB, "Known Player B", 200),
    // Matching display names and aliases are never a substitute for the canonical
    // Sleeper ID supplied by Stats Guy.
    player("unknown-sleeper", "Known Player A", 999),
    player("ambiguous-no-id", "Shared Alias", 777),
  ];
  const now = Date.now();
  const asOfA = new Date(now - 60_000).toISOString();
  const asOfB = new Date(now - 30_000).toISOString();
  const asOfC = new Date(now - 10_000).toISOString();
  const asOfD = new Date(now).toISOString();
  const asOfE = new Date(now + 10_000).toISOString();
  const asOfF = new Date(now + 20_000).toISOString();
  const oldRedraftAsOf = new Date(now - 72 * 60 * 60 * 1_000).toISOString();

  try {
    await db.pool.query("INSERT INTO users (clerk_user_id) VALUES ($1), ($2)", [ownerId, nonmemberId]);
    for (const [id, type, name] of [
      [leagueA, 2, "Stats Guy Fixture A"],
      [leagueB, 2, "Stats Guy Fixture B"],
      [leagueRedraft, 0, "Stats Guy Redraft Fixture"],
    ] as const) {
      await db.pool.query(
        `INSERT INTO leagues (id, provider, provider_league_id, season, name, status)
         VALUES ($1, 'sleeper', $2, '2025', $3, 'SYNCED')`,
        [id, `provider-${id}`, name],
      );
      await db.pool.query(
        `INSERT INTO league_settings_versions
          (id, league_id, revision, scoring_format, ppr_value, team_count, qb_slots,
           rb_slots, wr_slots, te_slots, flex_slots, superflex, k_slots, def_slots,
           bench_spots, values, source)
         VALUES ($1, $2, 1, 'Half PPR', 0.5, 2, 1, 0, 0, 0, 0, FALSE, 0, 0, 1,
                 $3::jsonb, 'sleeper')`,
        [`${id}-settings`, id, JSON.stringify({
          type, rosterPositions: ["QB", "BN"], total_rosters: 2,
          scoringSettings: { rec: 0.5 },
        })],
      );
    }
    await db.pool.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES
        ($1, $3, '1', 'sleeper:1', 'Fixture A', 'Owner', 'sleeper'),
        ($2, $3, '2', 'sleeper:2', 'Fixture B', 'Owner', 'sleeper')`,
      [teamA, teamB, leagueA],
    );
    await db.pool.query(
      `INSERT INTO user_leagues (clerk_user_id, league_id, selected_team_id, role)
       VALUES ($1, $2, $3, 'owner'), ($1, $4, NULL, 'owner'), ($1, $5, NULL, 'owner')`,
      [ownerId, leagueA, teamA, leagueB, leagueRedraft],
    );
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, position, nfl_team, identity_source)
       VALUES ($1, 'Known Player A', 'QB', 'TST', 'statsguy-test'),
              ($2, 'Known Player B', 'QB', 'TST', 'statsguy-test'),
              ($3, 'Alias Candidate A', 'QB', 'TST', 'statsguy-test'),
              ($4, 'Alias Candidate B', 'QB', 'TST', 'statsguy-test')`,
      [canonicalA, canonicalB, canonicalAliasA, canonicalAliasB],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids (id, canonical_player_id, provider, provider_player_id)
       VALUES ($1, $2, 'sleeper', $3), ($4, $5, 'sleeper', $6),
              ($7, $8, 'sleeper', $9), ($10, $11, 'sleeper', $12)`,
      [
        `${suffix}-map-a`, canonicalA, knownA, `${suffix}-map-b`, canonicalB, knownB,
        `${suffix}-map-duplicate-a`, canonicalA, duplicateA,
        `${suffix}-map-duplicate-b`, canonicalA, duplicateB,
      ],
    );
    await db.pool.query(
      `INSERT INTO player_aliases (id, canonical_player_id, provider, alias, normalized_alias)
       VALUES ($1, $2, 'sleeper', 'Shared Alias', 'shared alias'),
              ($3, $4, 'sleeper', 'Shared Alias', 'shared alias')`,
      [`${suffix}-alias-a`, canonicalAliasA, `${suffix}-alias-b`, canonicalAliasB],
    );

    for (const [teamId, canonicalId, providerId, label] of [
      [teamA, canonicalA, knownA, "a"],
      [teamB, canonicalB, knownB, "b"],
    ] as const) {
      const rosterId = `${leagueA}-roster-${label}`;
      await db.pool.query(
        `INSERT INTO roster_snapshots
          (id, league_id, team_id, settings_revision, scoring_period, content_fingerprint, source, captured_at)
         VALUES ($1, $2, $3, 1, 1, $4, 'sleeper', '2025-01-01T00:00:00.000Z')`,
        [rosterId, leagueA, teamId, `${rosterId}-fingerprint`],
      );
      await db.pool.query(
        `INSERT INTO roster_snapshot_players
          (id, snapshot_id, league_id, team_id, canonical_player_id, provider_player_id,
           roster_status, lineup_status, resolution_status, raw_metadata)
         VALUES ($1, $2, $3, $4, $5, $6, 'STARTER', 'STARTER', 'RESOLVED', $7::jsonb)`,
        [`${rosterId}-player`, rosterId, leagueA, teamId, canonicalId, providerId,
          JSON.stringify({ providerPlayer: { full_name: label, position: "QB", fantasy_positions: ["QB"] } })],
      );
      await db.pool.query(
        `INSERT INTO roster_snapshot_slots
          (id, snapshot_id, league_id, team_id, slot_index, slot_name, provider_player_id, slot_status, raw_metadata)
         VALUES ($1, $2, $3, $4, 0, 'QB', $5, 'STARTER', '{}'::jsonb)`,
        [`${rosterId}-slot`, rosterId, leagueA, teamId, providerId],
      );
    }
    await db.pool.query(
      `INSERT INTO league_standings
        (id, league_id, season, week, team_id, provider_team_id, wins, losses, ties,
         points_for, points_against, content_fingerprint, raw_metadata)
       VALUES
        ($1, $3, '2025', 1, $4, '1', 1, 0, 0, 200, 100, $5, $6::jsonb),
        ($2, $3, '2025', 1, $7, '2', 0, 1, 0, 100, 200, $8, $9::jsonb)`,
      [`${leagueA}-standings-a`, `${leagueA}-standings-b`, leagueA, teamA,
        `${leagueA}-standings-a-fingerprint`,
        JSON.stringify({ settings: { fpts: 200, fpts_decimal: 0, fpts_against: 100, fpts_against_decimal: 0 } }),
        teamB, `${leagueA}-standings-b-fingerprint`,
        JSON.stringify({ settings: { fpts: 100, fpts_decimal: 0, fpts_against: 200, fpts_against_decimal: 0 } })],
    );
    await db.pool.query(
      `INSERT INTO league_matchups
        (id, league_id, season, week, matchup_id, team_id, provider_team_id, points,
         custom_points, completion_state, content_fingerprint, raw_metadata)
       VALUES
        ($1, $3, '2025', 1, '1', $4, '1', 110, NULL, 'COMPLETE', $5, '{}'::jsonb),
        ($2, $3, '2025', 1, '1', $6, '2', 90, NULL, 'COMPLETE', $7, '{}'::jsonb)`,
      [`${leagueA}-matchup-a`, `${leagueA}-matchup-b`, leagueA, teamA,
        `${leagueA}-matchup-a-fingerprint`, teamB, `${leagueA}-matchup-b-fingerprint`],
    );
    await db.pool.query(
      `INSERT INTO league_sync_runs
        (id, league_id, provider, season, week, status, started_at, completed_at, counts, warnings, error)
       VALUES ($1, $2, 'sleeper', '2025', 1, 'SUCCESS',
               '2025-01-01T00:00:00.000Z', '2025-01-01T00:01:00.000Z', '{}'::jsonb, '[]'::jsonb, NULL)`,
      [`${leagueA}-sync`, leagueA],
    );

    const { getMarketValueMetadata, marketBulkEligibility, syncMarketValues: refreshMarketValues } = await import("../src/lib/marketValues");
    const syncMarketValues: typeof refreshMarketValues = (user, league, options) =>
      refreshMarketValues(user, league, { fetchIdentityCatalog: async () => new Map(), ...options });
    const { getPowerRankings } = await import("../src/lib/powerRankings");
    let injectedCalls = 0;
    let selectedFormat: string | undefined;
    const sync = async (leagueId: string, asOf: string, rows = allPlayers()) => {
      const result = await syncMarketValues(ownerId, leagueId, {
        fetchPlayers: async (context) => {
          injectedCalls++;
          selectedFormat = context.format;
          return success(context, asOf, rows);
        },
      });
      if (result.context) contextKeys.add(result.context.contextKey);
      return result;
    };

    // One injected parameterless-bulk result is persisted against the selected
    // persisted format, not against any browser-provided format fields.
    const first = await sync(leagueA, asOfA);
    assert.equal(injectedCalls, 1, "one explicit refresh performs one bulk fetch");
    assert.equal(selectedFormat, "non_sf_dynasty");
    assert.equal(first.provider, "statsguy");
    assert.equal(first.context?.format, "non_sf_dynasty");
    assert.equal(first.providerValueAsOf, asOfA);
    assert.notEqual(first.retrievedAt, first.providerValueAsOf, "provider calculation time is not DraftIQu retrieval time");
    assert.equal(first.lastSuccessfulRetrieval, first.lastObservedAt);
    const successfulClock = first.lastSuccessfulRetrieval;
    assert.equal(first.coverage.valuedActiveCanonicalPlayers, 2);
    assert.equal(first.coverage.missingActiveCanonicalPlayers, 0);
    assert.equal(first.latestAttempt?.status, "PARTIAL", "unmapped source IDs remain explicit");
    assert.ok(first.snapshotId);
    const firstSnapshot = first.snapshotId!;
    await db.pool.query(
      `INSERT INTO market_value_sync_runs
        (id, league_id, provider, context_key, request_key, season, context, status)
       SELECT $1, league_id, provider, context_key, request_key, season, context, 'RUNNING'
         FROM market_value_sync_runs WHERE id = $2`,
      [`${suffix}-orphan`, first.latestAttempt!.id],
    );
    const marketStatus = await marketBulkEligibility();
    assert.equal(marketStatus.lastAttempt?.status, "FAILED", "an orphaned market worker must not report RUNNING after a crash");
    assert.equal(marketStatus.lastSuccessfulAt, first.lastSuccessfulRetrieval,
      "recovering an orphan must preserve the previous successful retrieval clock");
    const persisted = await db.pool.query<{
      provider_player_id: string; canonical_player_id: string | null;
      market_value: string; resolution_status: string;
    }>(
      `SELECT provider_player_id, canonical_player_id, market_value, resolution_status
         FROM market_value_snapshot_players WHERE snapshot_id = $1 ORDER BY provider_player_id`,
      [firstSnapshot],
    );
    const byProvider = new Map(persisted.rows.map((row) => [row.provider_player_id, row]));
    assert.equal(byProvider.get(knownA)?.canonical_player_id, canonicalA, "known Sleeper ID maps canonically");
    assert.equal(Number(byProvider.get(knownA)?.market_value), 101, "selected non-SF dynasty value is stored");
    assert.equal(byProvider.get("unknown-sleeper")?.canonical_player_id, null, "unknown IDs never merge by name");
    assert.equal(byProvider.get("unknown-sleeper")?.resolution_status, "UNRESOLVED");
    assert.equal(byProvider.get("ambiguous-no-id")?.canonical_player_id, null, "ambiguous aliases never merge");
    assert.equal(byProvider.get("ambiguous-no-id")?.resolution_status, "UNRESOLVED");
    assert.deepEqual(await counts(db, [...contextKeys]), { snapshots: 1, players: 4 });

    // The request guard is global: another league and another Stats Guy format
    // cannot convert a single bulk endpoint into per-league traffic.
    for (const leagueId of [leagueB, leagueRedraft]) {
      await assert.rejects(
        () => sync(leagueId, asOfA),
        (error: unknown) => Boolean(error && typeof error === "object" && (error as { status?: number }).status === 429),
      );
    }
    assert.equal(injectedCalls, 1, "guarded cross-league refreshes do not fetch");
    const guardedStatus = await marketBulkEligibility();
    assert.equal(guardedStatus.lastSuccessfulAt, successfulClock);
    assert.ok(guardedStatus.retryAt && Date.parse(guardedStatus.retryAt) > Date.now() + 23 * 60 * 60_000,
      "a successful bulk request enforces a provider-wide 24-hour cooldown");

    // Same provider calculation timestamp is an observation retry, while the
    // timestamp itself (not value hash) preserves an immutable A-B-A history.
    await ageBulkGuard(db);
    const sameA = await sync(leagueA, asOfA);
    assert.equal(sameA.snapshotId, firstSnapshot);
    assert.deepEqual(await counts(db, [...contextKeys]), { snapshots: 1, players: 4 });
    await ageBulkGuard(db);
    const b = await sync(leagueA, asOfB);
    assert.notEqual(b.snapshotId, firstSnapshot, "new valuesAsOf creates history even when numeric values match");
    assert.equal(b.providerValueAsOf, asOfB);
    await ageBulkGuard(db);
    const restoredA = await sync(leagueA, asOfA);
    assert.equal(restoredA.snapshotId, firstSnapshot, "A-B-A selects the original immutable A snapshot");
    assert.deepEqual(await counts(db, [...contextKeys]), { snapshots: 2, players: 8 });

    // Failed retrievals are recorded without replacing a last known-good value.
    await ageBulkGuard(db);
    const failed = await syncMarketValues(ownerId, leagueA, {
      fetchPlayers: async () => failure(undefined),
    });
    assert.equal(failed.snapshotId, firstSnapshot);
    assert.equal(failed.latestAttempt?.status, "FAILED");
    assert.equal(failed.latestFailure?.error, "Stats Guy returned HTTP 503.");
    assert.equal(failed.providerValueAsOf, asOfA);
    assert.equal(failed.lastSuccessfulRetrieval, restoredA.lastSuccessfulRetrieval,
      "a failure must not reset the last successful retrieval clock");
    assert.equal((await getMarketValueMetadata(ownerId, leagueA)).snapshotId, firstSnapshot);
    assert.deepEqual(await counts(db, [...contextKeys]), { snapshots: 2, players: 8 });

    await ageBulkGuard(db);
    const limited = await syncMarketValues(ownerId, leagueA, {
      fetchPlayers: async () => failure(90_000, "Stats Guy rate limit."),
    });
    assert.equal(limited.latestFailure?.retryAfterSeconds, 90_000);
    assert.equal(limited.lastSuccessfulRetrieval, restoredA.lastSuccessfulRetrieval);
    await assert.rejects(
      () => sync(leagueA, asOfA),
      (error: unknown) => Number((error as { details?: { retryAfterSeconds?: number } })?.details?.retryAfterSeconds) >= 89_990,
      "Retry-After longer than the daily guard remains honored",
    );

    // A compatible snapshot may omit an active player. The calculation layer
    // treats that selected-format absence as a valid zero/non-factor.
    await ageBulkGuard(db);
    const missing = await sync(leagueA, asOfC, [player(knownA, "Known Player A", 100)]);
    assert.equal(missing.coverage.missingActiveCanonicalPlayers, 0);
    const absentValueRankings = await getPowerRankings(ownerId, leagueA);
    assert.equal(absentValueRankings.status, "READY");
    assert.ok(absentValueRankings.rankings.every((row) => row.status === "READY"));
    await ageBulkGuard(db);
    const reverseDuplicate = await sync(leagueA, asOfD, [
      player(duplicateA, "Duplicate Mapping A", 300),
      player(duplicateB, "Duplicate Mapping B", 400),
      player(knownB, "Known Player B", 200),
    ]);
    assert.equal(reverseDuplicate.latestAttempt?.status, "PARTIAL");
    assert.equal(reverseDuplicate.coverage.ambiguousActivePlayers, 1);
    assert.deepEqual(reverseDuplicate.coverage.ambiguousActiveProviderPlayerIds, [knownA]);
    const duplicateRows = await db.pool.query<{
      provider_player_id: string; canonical_player_id: string | null;
      resolution_status: string; ambiguous_canonical_id: string | null;
    }>(
      `SELECT provider_player_id, canonical_player_id, resolution_status,
              resolution_metadata->>'ambiguousCanonicalPlayerId' AS ambiguous_canonical_id
         FROM market_value_snapshot_players
        WHERE snapshot_id = $1 AND provider_player_id IN ($2, $3)
        ORDER BY provider_player_id`,
      [reverseDuplicate.snapshotId, duplicateA, duplicateB],
    );
    assert.equal(duplicateRows.rowCount, 2);
    assert.ok(duplicateRows.rows.every((row) =>
      row.canonical_player_id === null &&
      row.resolution_status === "AMBIGUOUS" &&
      row.ambiguous_canonical_id === canonicalA,
    ));
    assert.notEqual((await getPowerRankings(ownerId, leagueA)).status, "READY");
    await ageBulkGuard(db);
    let complete = await sync(leagueA, asOfE);
    assert.equal(complete.coverage.missingActiveCanonicalPlayers, 0);
    const readyRankings = await getPowerRankings(ownerId, leagueA);
    assert.equal(readyRankings.status, "READY", JSON.stringify(readyRankings, null, 2));
    assert.ok(readyRankings.rankings.every((row) => row.status === "READY"));

    // Old redraft value calculations are stale observations, not failed
    // provider calls; redraft can legitimately freeze in the offseason.
    await ageBulkGuard(db);
    const redraft = await sync(leagueRedraft, oldRedraftAsOf, [
      player(knownA, "Known Player A", 100),
    ]);
    assert.equal(redraft.context?.format, "non_sf_redraft");
    assert.equal(redraft.status, "STALE");
    assert.equal(redraft.latestAttempt?.status, "SUCCESS");
    assert.equal(redraft.latestFailure, null);
    assert.match(redraft.staleReason ?? "", /redraft value timestamp/i);

    // Real Stats Guy responses may omit a format key. Missing selected-format
    // values stay missing (including for unknown external identities), never
    // become zero or an undefined SQL binding.
    const completeB = player(knownB, "Known Player B", 200);
    const { non_sf_dynasty: _omittedKnown, ...sparseKnownValues } = completeB.values;
    const sparseUnknown = player("unknown-sparse", "Unknown Sparse", 500);
    const { non_sf_dynasty: _omittedUnknown, ...sparseUnknownValues } = sparseUnknown.values;
    await ageBulkGuard(db);
    const sparse = await sync(leagueA, asOfF, [
      player(knownA, "Known Player A", 100),
      { ...completeB, values: sparseKnownValues },
      { ...sparseUnknown, values: sparseUnknownValues },
    ]);
    assert.equal(sparse.coverage.missingActiveCanonicalPlayers, 0);
    assert.ok((sparse.latestAttempt?.counts.missingValues ?? 0) >= 2);
    assert.ok((sparse.latestAttempt?.counts.unresolved ?? 0) >= 1);
    assert.equal((await getPowerRankings(ownerId, leagueA)).status, "READY");
    const sparseRows = await db.pool.query<{ provider_player_id: string; market_value: string | null }>(
      `SELECT provider_player_id, market_value FROM market_value_snapshot_players
        WHERE snapshot_id = $1 AND provider_player_id IN ($2, $3)`,
      [sparse.snapshotId, knownB, "unknown-sparse"],
    );
    assert.equal(sparseRows.rowCount, 2);
    assert.ok(sparseRows.rows.every((row) => row.market_value === null));

    await ageBulkGuard(db);
    complete = await sync(leagueA, asOfE);

    // Unsupported persisted settings fail before an injected provider can run.
    await db.pool.query(
      `UPDATE league_settings_versions
          SET values = $2::jsonb
        WHERE league_id = $1`,
      [leagueRedraft, JSON.stringify({
        type: 1, rosterPositions: ["QB", "QB", "BN"], total_rosters: 2,
        scoringSettings: { rec: 0.5 },
      })],
    );
    let unsupportedFetches = 0;
    const unsupported = await syncMarketValues(ownerId, leagueRedraft, {
      fetchPlayers: async (context) => {
        unsupportedFetches++;
        return success(context, asOfD, allPlayers());
      },
    });
    assert.equal(unsupported.status, "UNSUPPORTED");
    assert.equal(unsupportedFetches, 0);

    const beforeRead = await counts(db, [...contextKeys]);
    const read = await getMarketValueMetadata(ownerId, leagueA);
    assert.equal(read.snapshotId, complete.snapshotId);
    assert.equal(injectedCalls > 0, true);
    assert.deepEqual(await counts(db, [...contextKeys]), beforeRead, "stored metadata GET path does not fetch or mutate");

    const expressModule = await import("express");
    const { default: leaguesRouter } = await import("../src/routes/leagues.ts");
    const express = expressModule.default;
    const app = express();
    app.use((req, _res, next) => {
      const userId = typeof req.headers["x-test-clerk-user"] === "string"
        ? req.headers["x-test-clerk-user"] : null;
      Object.defineProperty(req, "auth", {
        configurable: true,
        value: (_options?: unknown) => ({
          tokenType: "session_token",
          userId,
          sessionClaims: userId ? { sub: userId } : null,
          isAuthenticated: userId !== null,
          sessionId: userId ? `test-session-${userId}` : null,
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
    app.use(express.urlencoded({ extended: true }));
    app.use("/api/leagues", leaguesRouter);
    server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(0, "127.0.0.1", resolve);
    });
    serverStarted = true;
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const request = async (userId: string | null, method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = userId ? { "x-test-clerk-user": userId } : {};
      if (body !== undefined) headers["content-type"] = "application/json";
      const response = await originalFetch(`${base}${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    };

    let apiProviderCalls = 0;
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://api.statsguyfantasy.com/api/v1/players") {
        apiProviderCalls++;
        return new Response(JSON.stringify({
          players: allPlayers(),
          valuesAsOf: {
            sf_dynasty: asOfE, non_sf_dynasty: asOfE,
            sf_redraft: asOfE, non_sf_redraft: asOfE,
          },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    const endpoint = `/api/leagues/${leagueA}/market-values`;
    assert.equal((await request(null, "GET", endpoint)).status, 401);
    assert.equal((await request(nonmemberId, "GET", endpoint)).status, 403);
    assert.equal((await request(null, "POST", `${endpoint}/sync`, {})).status, 401);
    assert.equal((await request(nonmemberId, "POST", `${endpoint}/sync`, {})).status, 403);
    const stored = await request(ownerId, "GET", endpoint);
    assert.equal(stored.status, 200, JSON.stringify(stored.body));
    const parsedStored = parseMetadata(stored.body);
    assert.equal(parsedStored.snapshotId, complete.snapshotId);
    assert.equal(apiProviderCalls, 0, "actual GET remains stored-only");
    assert.deepEqual(await counts(db, [...contextKeys]), beforeRead);
    assert.equal((await request(ownerId, "POST", `${endpoint}/sync`)).status, 400);
    assert.equal((await request(ownerId, "POST", `${endpoint}/sync`, { unexpected: true })).status, 400);
    assert.equal(apiProviderCalls, 0, "invalid POST bodies do not reach Stats Guy");

    await ageBulkGuard(db);
    const post = await request(ownerId, "POST", `${endpoint}/sync`, {});
    assert.equal(post.status, 200, JSON.stringify(post.body));
    parseMetadata(post.body);
    assert.equal(apiProviderCalls, 1, "the actual route makes exactly one controlled bulk request");
    const rankings = await request(ownerId, "GET", `/api/leagues/${leagueA}/power-rankings`);
    assert.equal(rankings.status, 200, JSON.stringify(rankings.body));
    assert.equal(parseRankings(rankings.body).status, "READY");
    assert.equal(apiProviderCalls, 1, "Power Rankings GET also remains stored-only");

    // Hold the global advisory lock across one injected request and prove a
    // concurrent explicit refresh fails closed rather than issuing a second fetch.
    await ageBulkGuard(db);
    let begin!: () => void;
    let release!: (value: MarketValueProviderResult) => void;
    const started = new Promise<void>((resolve) => { begin = resolve; });
    const held = new Promise<MarketValueProviderResult>((resolve) => { release = resolve; });
    const beforeConcurrent = await marketBulkEligibility();
    const beforeConcurrentSnapshot = await getMarketValueMetadata(ownerId, leagueA);
    let rejectedFetches = 0;
    const firstConcurrent = syncMarketValues(ownerId, leagueA, {
      fetchPlayers: async (context) => {
        begin();
        return held;
      },
    });
    await started;
    await assert.rejects(
      () => syncMarketValues(ownerId, leagueB, { fetchPlayers: async (context) => {
        rejectedFetches++;
        return success(context, asOfD, allPlayers());
      } }),
      (error: unknown) => Boolean(error && typeof error === "object" && (error as { status?: number }).status === 409),
    );
    assert.equal(rejectedFetches, 0, "a concurrent pull must not reach the provider");
    assert.equal((await marketBulkEligibility()).lastSuccessfulAt, beforeConcurrent.lastSuccessfulAt,
      "a rejected concurrent pull must not reset the successful cooldown clock");
    const afterRejectedPull = await getMarketValueMetadata(ownerId, leagueA);
    assert.equal(afterRejectedPull.retrievedAt, beforeConcurrentSnapshot.retrievedAt);
    assert.equal(afterRejectedPull.lastObservedAt, beforeConcurrentSnapshot.lastObservedAt);
    release(success((await getMarketValueMetadata(ownerId, leagueA)).context!, asOfE, allPlayers()));
    await firstConcurrent;
    // Production regression: no authoritative identity was ever populated for
    // an accepted roster or a transaction-only player. Refresh fixes both in
    // its acceptance transaction, without recapturing transaction history.
    await db.pool.query(
      `INSERT INTO roster_snapshot_players
        (id, snapshot_id, league_id, team_id, provider_player_id, roster_status, lineup_status, resolution_status)
       VALUES ($1, $2, $3, $4, $5, 'BENCH', 'BENCH', 'UNRESOLVED')`,
      [`${leagueA}-bootstrap`, `${leagueA}-roster-a`, leagueA, teamA, bootstrapRosterId],
    );
    const retainedTransactions = { version: 2, transactions: [{
      week: 1, transactionId: `${leagueA}-retained-trade`,
      transaction: { type: "trade", status: "complete", created: 1700000000000,
        roster_ids: [1, 2], adds: { [bootstrapTradeId]: 1 }, drops: { [bootstrapTradeId]: 2 } },
    }, {
      week: 1, transactionId: `${leagueA}-retained-waiver`,
      transaction: { type: "waiver", status: "complete", created: 1700000000000,
        settings: { waiver_bid: 0 }, adds: { [bootstrapTradeId]: 1 }, drops: null },
    }] };
    await db.pool.query(
      `INSERT INTO league_trade_snapshots (id, league_id, trades) VALUES ($1,$2,$3::jsonb)`,
      [`${leagueA}-transactions`, leagueA, JSON.stringify(retainedTransactions)],
    );
    const beforeTransactions = await db.pool.query("SELECT trades,captured_at FROM league_trade_snapshots WHERE league_id=$1", [leagueA]);
    await ageBulkGuard(db);
    let catalogCalls = 0;
    const bootstrapped = await syncMarketValues(ownerId, leagueA, {
      fetchIdentityCatalog: async () => {
        catalogCalls++;
        return new Map([
          [bootstrapRosterId, { player_id: bootstrapRosterId, full_name: "Bootstrap Roster", position: "QB" }],
          [bootstrapTradeId, { player_id: bootstrapTradeId, full_name: "Bootstrap Transaction", position: "QB" }],
          ["not-in-league", { full_name: "Unrelated Catalog Player", position: "QB" }],
        ]);
      },
      fetchPlayers: async (context) => success(context, "2026-01-20T12:00:00.000Z", [
        ...allPlayers(), player(bootstrapRosterId, "Bootstrap Roster", 0),
        player(bootstrapTradeId, "Bootstrap Transaction", 30),
      ]),
    });
    assert.equal(catalogCalls, 1);
    const identities = await db.pool.query("SELECT canonical_player_id FROM roster_snapshot_players WHERE id=$1", [`${leagueA}-bootstrap`]);
    assert.equal(identities.rows[0].canonical_player_id, sleeperCanonicalId(bootstrapRosterId));
    const { getLeagueOverview } = await import("../src/lib/leagueOverview");
    const refreshedOverview = await getLeagueOverview(ownerId, leagueA);
    const traded = refreshedOverview.tradeHistory.trades[0].teams.flatMap(team => [...team.sent, ...team.received]);
    assert.ok(traded.some(asset => asset.kind === "PLAYER" && asset.displayName === "Bootstrap Transaction" && asset.marketValue === 31));
    assert.equal(refreshedOverview.waiverHistory.transactions[0].teams[0].added[0].displayName, "Bootstrap Transaction");
    assert.deepEqual((await db.pool.query("SELECT trades,captured_at FROM league_trade_snapshots WHERE league_id=$1", [leagueA])).rows, beforeTransactions.rows);
    assert.equal((await db.pool.query("SELECT id FROM player_provider_ids WHERE provider_player_id='not-in-league'")).rowCount, 0);
    // An immutable value run captured before identity bootstrap must become
    // readable on refresh without changing its numeric evidence or timestamps.
    await db.pool.query(
      `UPDATE market_value_snapshot_players SET canonical_player_id=NULL, resolution_status='UNRESOLVED'
        WHERE snapshot_id=$1 AND provider_player_id=$2`,
      [bootstrapped.snapshotId, bootstrapTradeId],
    );
    await ageBulkGuard(db);
    const observedAgain = await syncMarketValues(ownerId, leagueA, {
      fetchPlayers: async (context) => success(context, "2026-01-20T12:00:00.000Z", [
        ...allPlayers(), player(bootstrapRosterId, "Bootstrap Roster", 0),
        player(bootstrapTradeId, "Bootstrap Transaction", 999),
      ]),
    });
    assert.equal(observedAgain.snapshotId, bootstrapped.snapshotId);
    assert.equal(observedAgain.retrievedAt, bootstrapped.retrievedAt);
    assert.equal(observedAgain.providerValueAsOf, bootstrapped.providerValueAsOf);
    const retainedValue = await db.pool.query(
      "SELECT canonical_player_id,market_value FROM market_value_snapshot_players WHERE snapshot_id=$1 AND provider_player_id=$2",
      [bootstrapped.snapshotId, bootstrapTradeId],
    );
    assert.equal(retainedValue.rows[0].canonical_player_id, sleeperCanonicalId(bootstrapTradeId));
    assert.equal(Number(retainedValue.rows[0].market_value), 31);

    // A real owned trade must read the accepted snapshot even while the
    // provider-wide successful-pull gate forbids another network request.
    const tradeInput = {
      teamAId: teamA, teamBId: teamB,
      teamAGives: [canonicalA], teamBGives: [canonicalB],
    };
    const tradeEndpoint = `/api/leagues/${leagueA}/trade-evaluation`;
    const evidence = async () => (await db.pool.query(
      `SELECT s.id, s.context, s.retrieved_at, s.last_observed_at,
              p.provider_player_id, p.canonical_player_id, p.market_value,
              p.resolution_status, p.raw_metadata
         FROM market_value_snapshots s
         JOIN market_value_snapshot_players p ON p.snapshot_id = s.id
        WHERE s.id = $1 ORDER BY p.provider_player_id`,
      [bootstrapped.snapshotId],
    )).rows;
    const lastGoodEvidence = await evidence();
    const providerCallsBeforeTrades = apiProviderCalls;
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("https://api.statsguyfantasy.com/"))
        throw new Error("Trade evaluation must not request Stats Guy");
      return originalFetch(input, init);
    }) as typeof fetch;
    const guarded = await marketBulkEligibility();
    assert.ok(guarded.retryAt && Date.parse(guarded.retryAt) > Date.now() + 23 * 60 * 60_000);
    let forbiddenPulls = 0;
    await assert.rejects(
      () => syncMarketValues(ownerId, leagueA, { fetchPlayers: async (context) => {
        forbiddenPulls++;
        return success(context, asOfF, allPlayers());
      } }),
      (error: unknown) => (error as { status?: number })?.status === 429,
    );
    assert.equal(forbiddenPulls, 0);
    const evaluateStoredTrade = async () => {
      const response = await request(ownerId, "POST", tradeEndpoint, tradeInput);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return object(response.body);
    };
    const verifyTrade = (trade: JsonObject) => {
      const sideA = object(trade.teamA);
      const sideB = object(trade.teamB);
      assert.equal(object(trade.source).snapshotId, bootstrapped.snapshotId);
      assert.equal(object(trade.source).providerValueAsOf, bootstrapped.providerValueAsOf);
      assert.equal(object(trade.source).provider, "Stats Guy Fantasy");
      assert.deepEqual(trade.weights, { raw: 0.75, fit: 0.25 });
      assert.equal(sideA.valueSent, 101);
      assert.equal(sideA.valueReceived, 201);
      assert.equal(sideA.raw, 100);
      assert.equal(sideB.raw, -100);
      for (const side of [sideA, sideB]) {
        assert.equal(typeof side.rosterFit, "number", JSON.stringify(trade));
        assert.equal(typeof side.overall, "number", JSON.stringify(trade));
        assert.equal(typeof side.starterDelta, "number");
        assert.ok(Array.isArray(side.explanations) && side.explanations.some(
          (reason: unknown) => typeof reason === "string" && reason.includes("replacement value"),
        ));
      }
      assert.ok(Array.isArray(trade.warnings) && trade.warnings.some(
        (warning: unknown) => typeof warning === "string" && warning.includes("exact free-agent availability is not known"),
      ));
    };
    const duringCooldown = await evaluateStoredTrade();
    verifyTrade(duringCooldown);
    assert.equal(apiProviderCalls, providerCallsBeforeTrades);
    assert.deepEqual(await evidence(), lastGoodEvidence, "a trade read cannot modify provider evidence");

    // After an actual failed refresh, neither a retry nor a trade evaluation
    // may replace the last good quotes or the snapshot's original provenance.
    await ageBulkGuard(db);
    const failedAfterTrade = await syncMarketValues(ownerId, leagueA, {
      fetchPlayers: async () => failure(undefined),
    });
    assert.equal(failedAfterTrade.latestAttempt?.status, "FAILED");
    assert.equal(failedAfterTrade.snapshotId, bootstrapped.snapshotId);
    assert.deepEqual(await evidence(), lastGoodEvidence);
    const afterFailure = await evaluateStoredTrade();
    verifyTrade(afterFailure);
    assert.deepEqual(object(afterFailure.teamA), object(duringCooldown.teamA));
    assert.deepEqual(object(afterFailure.teamB), object(duringCooldown.teamB));
    assert.deepEqual(await evidence(), lastGoodEvidence);
    assert.equal(apiProviderCalls, providerCallsBeforeTrades);
  } finally {
    try {
      globalThis.fetch = originalFetch;
      if (server && serverStarted) await closeServer(server);
    } finally {
      // The entire fixture is owned by the disposable database. Never issue
      // fixture cleanup against the original shared database.
      await closeIsolation();
    }
  }
});

test("isolated market-value coverage preserves zero, interprets absent as zero, and excludes K/DEF", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const { calculateMarketValueCoverage, normalizeMarketValue } = await import("../src/lib/marketValues");
  assert.equal(normalizeMarketValue(0), 0);
  assert.equal(normalizeMarketValue(12_345), 12_345);
  assert.equal(normalizeMarketValue(null), null);
  assert.equal(normalizeMarketValue(undefined), null);
  assert.equal(normalizeMarketValue("0"), null);

  const coverage = calculateMarketValueCoverage(
    [
      { canonicalPlayerId: "zero-player", providerPlayerId: "zero-provider", rosterStatus: "STARTER", position: "RB", eligiblePositions: ["RB"] },
      { canonicalPlayerId: "positive-player", providerPlayerId: "positive-provider", rosterStatus: "STARTER", position: "WR", eligiblePositions: ["WR"] },
      { canonicalPlayerId: "missing-player", providerPlayerId: "missing-provider", rosterStatus: "STARTER", position: "TE", eligiblePositions: ["TE"] },
      { canonicalPlayerId: "ambiguous-player", providerPlayerId: "ambiguous-provider", rosterStatus: "STARTER", position: "QB", eligiblePositions: ["QB"] },
      { canonicalPlayerId: null, providerPlayerId: "unmapped-provider", rosterStatus: "STARTER", position: "RB", eligiblePositions: ["RB"] },
      { canonicalPlayerId: null, providerPlayerId: "def-provider", rosterStatus: "STARTER", position: "DEF", eligiblePositions: ["DEF"] },
    ],
    new Map([
      ["zero-player", 0],
      ["positive-player", 12_345],
    ]),
    new Set(["ambiguous-player"]),
  );

  assert.equal(coverage.activeRosterPlayers, 5);
  assert.equal(coverage.activeCanonicalPlayers, 4);
  assert.equal(coverage.valuedActiveCanonicalPlayers, 3);
  assert.equal(coverage.missingActiveCanonicalPlayers, 0);
  assert.deepEqual(coverage.missingCanonicalPlayerIds, []);
  assert.equal(coverage.unresolvedActivePlayers, 1, "excluded DEF is not an unresolved market-value player");
  assert.deepEqual(coverage.unresolvedActiveProviderPlayerIds, ["unmapped-provider"]);
  assert.equal(coverage.ambiguousActivePlayers, 1);
  assert.deepEqual(coverage.ambiguousActiveProviderPlayerIds, ["ambiguous-provider"]);
});