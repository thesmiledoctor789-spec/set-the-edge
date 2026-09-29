import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

const hasDatabase = Boolean(process.env.DATABASE_URL);

after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

type TestDatabase = Awaited<typeof import("@workspace/db")>;
type TestContext = { skip: (reason?: string) => void };

async function databaseOrSkip(t: TestContext): Promise<TestDatabase | null> {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return null;
  }

  const db = await import("@workspace/db");
  const client = await db.pool.connect();
  try {
    const requiredTables = [
      "leagues",
      "users",
      "user_leagues",
      "league_settings_versions",
      "league_sync_runs",
      "league_teams",
      "roster_snapshots",
      "roster_snapshot_players",
      "roster_snapshot_slots",
      "league_members",
      "league_matchups",
      "league_standings",
    ];
    const requiredColumns = [
      ["league_settings_versions", "material_fingerprint"],
      ["league_sync_runs", "season"],
      ["league_sync_runs", "week"],
      ["league_sync_runs", "counts"],
      ["league_sync_runs", "warnings"],
      ["roster_snapshots", "content_fingerprint"],
      ["roster_snapshot_players", "resolution_status"],
      ["roster_snapshot_players", "raw_metadata"],
      ["roster_snapshot_slots", "slot_status"],
      ["roster_snapshot_slots", "slot_name"],
    ];
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [requiredTables],
    );
    const presentTables = new Set(tables.rows.map((row) => row.table_name));
    const columns = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (table_name, column_name) IN (
            SELECT x.table_name, x.column_name
              FROM jsonb_to_recordset($1::jsonb) AS x(table_name text, column_name text)
          )`,
      [JSON.stringify(requiredColumns.map(([table_name, column_name]) => ({ table_name, column_name })))],
    );
    const presentColumns = new Set(
      columns.rows.map((row) => `${row.table_name}.${row.column_name}`),
    );
    if (
      requiredTables.some((table) => !presentTables.has(table)) ||
      requiredColumns.some(([table, column]) => !presentColumns.has(`${table}.${column}`))
    ) {
      t.skip("league Phase 4 schema has not been applied yet");
      return null;
    }
  } finally {
    client.release();
  }
  return db;
}

function providerLeagueId(suffix: string): string {
  return `9${suffix.replace(/\D/g, "") || Date.now().toString()}`;
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function pathname(input: Parameters<typeof fetch>[0]): string {
  return new URL(String(input)).pathname;
}

async function seedUserLeague(
  db: TestDatabase,
  userId: string,
  leagueId: string,
  provider: string,
  providerId: string,
  season: string,
  name: string,
): Promise<void> {
  await db.pool.query("INSERT INTO users (clerk_user_id) VALUES ($1)", [userId]);
  await db.pool.query(
    `INSERT INTO leagues (id, provider, provider_league_id, season, name)
     VALUES ($1, $2, $3, $4, $5)`,
    [leagueId, provider, providerId, season, name],
  );
  await db.pool.query(
    "INSERT INTO user_leagues (clerk_user_id, league_id) VALUES ($1, $2)",
    [userId, leagueId],
  );
}

async function seedCanonicalProviderIds(
  db: TestDatabase,
  suffix: string,
  providerIds: string[],
): Promise<string[]> {
  const canonicalIds = providerIds.map(
    (_providerId, index) => `phase4-canonical-${suffix}-${index}`,
  );
  const canonicalValues = canonicalIds
    .map((_id, index) => `($${index * 2 + 1}, $${index * 2 + 2}, 'WR', 'TST')`)
    .join(", ");
  const canonicalParams = canonicalIds.flatMap((id, index) => [
    id,
    `Phase 4 Provider Player ${index}`,
  ]);
  await db.pool.query(
    `INSERT INTO canonical_players (id, display_name, position, nfl_team)
     VALUES ${canonicalValues}`,
    canonicalParams,
  );

  const providerValues = canonicalIds
    .map((_id, index) => `($${index * 3 + 1}, $${index * 3 + 2}, 'sleeper', $${index * 3 + 3})`)
    .join(", ");
  const providerParams = canonicalIds.flatMap((id, index) => [
    `${id}-provider`,
    id,
    providerIds[index],
  ]);
  await db.pool.query(
    `INSERT INTO player_provider_ids (id, canonical_player_id, provider, provider_player_id)
     VALUES ${providerValues}`,
    providerParams,
  );
  return canonicalIds;
}

async function cleanupFixture(
  db: TestDatabase,
  leagueId: string,
  userIds: string[],
  canonicalIds: string[] = [],
): Promise<void> {
  await db.pool.query("DELETE FROM leagues WHERE id = $1", [leagueId]);
  if (canonicalIds.length > 0) {
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id = ANY($1::text[])",
      [canonicalIds],
    );
  }
  await db.pool.query(
    "DELETE FROM users WHERE clerk_user_id = ANY($1::text[])",
    [userIds],
  );
}

async function readDataCounts(
  db: TestDatabase,
  leagueId: string,
): Promise<Record<string, string>> {
  const result = await db.pool.query<Record<string, string>>(
    `SELECT
       (SELECT count(*) FROM league_settings_versions WHERE league_id = $1) AS settings,
       (SELECT count(*) FROM league_teams WHERE league_id = $1) AS teams,
       (SELECT count(*) FROM league_members WHERE league_id = $1) AS members,
       (SELECT count(*) FROM roster_snapshots WHERE league_id = $1) AS snapshots,
       (SELECT count(*) FROM roster_snapshot_players WHERE league_id = $1) AS roster_players,
       (SELECT count(*) FROM roster_snapshot_slots WHERE league_id = $1) AS slots,
       (SELECT count(*) FROM league_matchups WHERE league_id = $1) AS matchups,
       (SELECT count(*) FROM league_standings WHERE league_id = $1) AS standings`,
    [leagueId],
  );
  return result.rows[0];
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

async function installTerminalSuccessFailureTrigger(
  db: TestDatabase,
  suffix: string,
  leagueId: string,
): Promise<() => Promise<void>> {
  const functionName = `phase4_sync_fail_${suffix.replaceAll("-", "")}`;
  const triggerName = `phase4_sync_fail_trigger_${suffix.replaceAll("-", "")}`;
  const qualifiedFunction = `public.${quoteIdentifier(functionName)}`;
  const qualifiedTrigger = quoteIdentifier(triggerName);
  await db.pool.query(`
    CREATE FUNCTION ${qualifiedFunction}() RETURNS trigger
    LANGUAGE plpgsql AS $phase4_trigger$
    BEGIN
      IF NEW.league_id = TG_ARGV[0] AND NEW.status = 'SUCCESS' THEN
        RAISE EXCEPTION 'phase4 test finalization failure';
      END IF;
      RETURN NEW;
    END;
    $phase4_trigger$;
  `);
  await db.pool.query(
    `CREATE TRIGGER ${qualifiedTrigger}
       BEFORE UPDATE OF status ON public.league_sync_runs
       FOR EACH ROW
       EXECUTE FUNCTION ${qualifiedFunction}(${quoteLiteral(leagueId)})`,
  );
  return async () => {
    await db.pool
      .query(`DROP TRIGGER IF EXISTS ${qualifiedTrigger} ON public.league_sync_runs`)
      .catch(() => undefined);
    await db.pool
      .query(`DROP FUNCTION IF EXISTS ${qualifiedFunction}()`)
      .catch(() => undefined);
  };
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), 2_000);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

test("season sync covers week one through current and preserves provider-only IDs", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;
  const suffix = randomUUID();
  const userId = `phase4-invariants-user-${suffix}`;
  const leagueId = `phase4-invariants-league-${suffix}`;
  const providerId = providerLeagueId(suffix);
  const importedTeamId = `phase4-imported-team-${suffix}`;
  const starterId = `phase4-starter-${suffix}`;
  const reserveId = `phase4-reserve-${suffix}`;
  const taxiId = `phase4-taxi-${suffix}`;
  const matchupOnlyTeamId = `phase4-matchup-only-team-${suffix}`;
  const canonicalIds: string[] = [];
  const originalFetch = globalThis.fetch;
  const expectedPath = `/v1/league/${providerId}`;

  try {
    await seedUserLeague(
      db,
      userId,
      leagueId,
      "sleeper",
      providerId,
      "2025",
      "Imported Phase 4 League",
    );
    canonicalIds.push(
      ...(await seedCanonicalProviderIds(db, suffix, [starterId, reserveId, taxiId])),
    );
    await db.pool.query(
      `INSERT INTO league_teams
       (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES ($1, $2, '1', 'sleeper-roster:1', 'Imported Team', 'Manager One', 'phase3')`,
      [importedTeamId, leagueId],
    );

    globalThis.fetch = (async (input) => {
      const path = pathname(input);
      if (path === "/v1/state/nfl") {
        return jsonResponse({ season: "2025", week: 3 });
      }
      if (path === "/v1/players/nfl") {
        return jsonResponse({
          [starterId]: { full_name: "Starter Only", position: "WR", team: "TST" },
          [reserveId]: { full_name: "Reserve Only", position: "WR", team: "TST" },
          [taxiId]: { full_name: "Taxi Only", position: "WR", team: "TST" },
        });
      }
      if (path === expectedPath) {
        return jsonResponse({
          league_id: providerId,
          name: "Authoritative Phase 4 League",
          season: "2025",
          total_rosters: 2,
          roster_positions: ["QB", "BN"],
          scoring_settings: { rec: 0.5, taxi_slots: 2, legchange: "initial" },
        });
      }
      if (path === `${expectedPath}/users`) {
        return jsonResponse([
          {
            user_id: "provider-user-one",
            display_name: "Manager One",
            metadata: { team_name: "Imported Team" },
          },
          {
            user_id: "provider-user-two",
            display_name: "Manager Two",
            metadata: { team_name: "Team Two" },
          },
        ]);
      }
      if (path === `${expectedPath}/rosters`) {
        return jsonResponse([
          {
            roster_id: 1,
            owner_id: "provider-user-one",
            players: [],
            starters: [starterId, "0"],
            reserve: [reserveId],
            taxi: [taxiId],
            settings: {
              wins: 2,
              losses: 0,
              ties: 0,
              fpts: 1617,
              fpts_decimal: 78,
              fpts_against: 1670,
              fpts_against_decimal: 32,
            },
          },
          {
            roster_id: 2,
            owner_id: "provider-user-two",
            players: [],
            starters: [],
            reserve: [],
            taxi: [],
            settings: { wins: 1, losses: 1, ties: 0, fpts: 0, fpts_decimal: 0 },
          },
        ]);
      }
      if (path.startsWith(`${expectedPath}/transactions/`)) {
        return jsonResponse([]);
      }
      const matchupPrefix = `${expectedPath}/matchups/`;
      if (path.startsWith(matchupPrefix)) {
        const week = Number(path.slice(matchupPrefix.length));
        const rows: Array<{ roster_id: number | string; matchup_id: number; points: string }> = [
          { roster_id: 1, matchup_id: 10, points: String(week) },
          { roster_id: 2, matchup_id: 10, points: String(week + 1) },
        ];
        if (week === 3) {
          rows.push({
            roster_id: matchupOnlyTeamId,
            matchup_id: 11,
            points: "7.5",
          });
        }
        return jsonResponse(rows);
      }
      return jsonResponse({ error: "unexpected test URL" }, 404);
    }) as typeof fetch;

    const result = await import("../src/lib/leagueSync").then(({ synchronizeLeague }) =>
      synchronizeLeague(userId, leagueId),
    );
    assert.equal(result.run.status, "SUCCESS");
    assert.equal(result.run.week, 3);
    assert.equal(result.sync.isStale, false);
    assert.equal(result.run.counts.matchupParticipants, 7);

    const matchupWeeks = await db.pool.query<{ week: number }>(
      `SELECT DISTINCT week
         FROM league_matchups
        WHERE league_id = $1
        ORDER BY week`,
      [leagueId],
    );
    assert.deepEqual(
      matchupWeeks.rows.map((row) => Number(row.week)),
      [1, 2, 3],
      "a current-week sync must include all observed weeks from week one",
    );

    const importedTeam = await db.pool.query<{ id: string }>(
      `SELECT id
         FROM league_teams
        WHERE league_id = $1 AND provider_team_id = '1'`,
      [leagueId],
    );
    assert.equal(importedTeam.rows[0]?.id, importedTeamId);

    const rosterPlayers = await db.pool.query<{
      provider_player_id: string;
      roster_status: string;
      resolution_status: string;
    }>(
      `SELECT provider_player_id, roster_status, resolution_status
         FROM roster_snapshot_players
        WHERE league_id = $1
        ORDER BY provider_player_id`,
      [leagueId],
    );
    assert.deepEqual(
      rosterPlayers.rows.map((row) => [
        row.provider_player_id,
        row.roster_status,
        row.resolution_status,
      ]),
      [
        [reserveId, "IR", "RESOLVED"],
        [starterId, "STARTER", "RESOLVED"],
        [taxiId, "TAXI", "RESOLVED"],
      ],
    );

    const slots = await db.pool.query<{
      slot_index: number;
      provider_player_id: string | null;
      slot_status: string;
      raw_metadata: Record<string, unknown>;
    }>(
      `SELECT slot_index, provider_player_id, slot_status, raw_metadata
         FROM roster_snapshot_slots
        WHERE league_id = $1
        ORDER BY slot_index`,
      [leagueId],
    );
    assert.deepEqual(
      slots.rows.map((row) => [
        Number(row.slot_index),
        row.provider_player_id,
        row.slot_status,
        row.raw_metadata?.sentinel ?? null,
      ]),
      [
        [0, starterId, "STARTER", null],
        [1, null, "EMPTY", "0"],
      ],
    );

    const standings = await db.pool.query<{
      provider_team_id: string;
      points_for: string | null;
      points_against: string | null;
    }>(
      `SELECT provider_team_id, points_for, points_against
         FROM league_standings
        WHERE league_id = $1
        ORDER BY provider_team_id`,
      [leagueId],
    );
    assert.deepEqual(
      standings.rows.map((row) => [
        row.provider_team_id,
        row.points_for,
        row.points_against,
      ]),
      [
        ["1", "1617.78", "1670.32"],
        ["2", "0", null],
      ],
    );

    const historicalOnlyMatchup = await db.pool.query<{
      provider_team_id: string;
      team_id: string | null;
    }>(
      `SELECT provider_team_id, team_id
         FROM league_matchups
        WHERE league_id = $1 AND provider_team_id = $2`,
      [leagueId, matchupOnlyTeamId],
    );
    assert.deepEqual(historicalOnlyMatchup.rows[0], {
      provider_team_id: matchupOnlyTeamId,
      team_id: null,
    });
  } finally {
    globalThis.fetch = originalFetch;
    await cleanupFixture(db, leagueId, [userId], canonicalIds);
  }
});

test("historical sync ignores trailing empty weeks while retaining observed coverage", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;
  const suffix = randomUUID();
  const userId = `phase4-historical-user-${suffix}`;
  const leagueId = `phase4-historical-league-${suffix}`;
  const providerId = providerLeagueId(suffix);
  const historicalPlayerId = `phase4-historical-player-${suffix}`;
  const canonicalIds: string[] = [];
  const originalFetch = globalThis.fetch;
  const expectedPath = `/v1/league/${providerId}`;

  try {
    await seedUserLeague(
      db,
      userId,
      leagueId,
      "sleeper",
      providerId,
      "2024",
      "Historical Phase 4 League",
    );
    // This fixture tests matchup coverage, not identity catalog cache state.
    // Give its synthetic player an established authoritative provider ID.
    canonicalIds.push(...await seedCanonicalProviderIds(db, suffix, [historicalPlayerId]));
    globalThis.fetch = (async (input) => {
      const path = pathname(input);
      if (path === "/v1/state/nfl") {
        return jsonResponse({ season: "2025", week: 5 });
      }
      if (path === "/v1/players/nfl") {
        return jsonResponse({
          [historicalPlayerId]: {
            full_name: "Historical Player",
            position: "WR",
            team: "TST",
          },
        });
      }
      if (path === expectedPath) {
        return jsonResponse({
          league_id: providerId,
          name: "Historical Phase 4 League",
          season: "2024",
          total_rosters: 1,
          roster_positions: ["WR"],
          scoring_settings: { rec: 1 },
        });
      }
      if (path === `${expectedPath}/users`) {
        return jsonResponse([
          {
            user_id: "historical-provider-user",
            display_name: "Historical Manager",
            metadata: { team_name: "Historical Team" },
          },
        ]);
      }
      if (path === `${expectedPath}/rosters`) {
        return jsonResponse([
          {
            roster_id: 1,
            owner_id: "historical-provider-user",
            players: [historicalPlayerId],
            starters: [historicalPlayerId],
            reserve: [],
            taxi: [],
            settings: { wins: 4, losses: 2, ties: 0 },
          },
        ]);
      }
      if (path.startsWith(`${expectedPath}/transactions/`)) {
        return jsonResponse([]);
      }
      const matchupPrefix = `${expectedPath}/matchups/`;
      if (path.startsWith(matchupPrefix)) {
        const week = Number(path.slice(matchupPrefix.length));
        if (week <= 2) {
          return jsonResponse([{ roster_id: 1, matchup_id: week, points: String(week) }]);
        }
        return jsonResponse([]);
      }
      return jsonResponse({ error: "unexpected test URL" }, 404);
    }) as typeof fetch;

    const { synchronizeLeague } = await import("../src/lib/leagueSync");
    const result = await synchronizeLeague(userId, leagueId);
    assert.equal(result.run.status, "SUCCESS");
    assert.equal(
      result.run.week,
      2,
      "historical coverage should report the latest observed week, not the current NFL state week",
    );
    assert.equal(result.run.counts.matchupParticipants, 2);
    assert.deepEqual(result.run.warnings, []);
    assert.ok(
      result.run.counts.matchupParticipants > 0,
      "historical imports must report nonzero observed coverage",
    );

    const matchupWeeks = await db.pool.query<{ week: number }>(
      `SELECT DISTINCT week
         FROM league_matchups
        WHERE league_id = $1
        ORDER BY week`,
      [leagueId],
    );
    assert.deepEqual(matchupWeeks.rows.map((row) => Number(row.week)), [1, 2]);

    const snapshotCoverage = await db.pool.query<{
      snapshots: string;
      first_period: number | null;
      last_period: number | null;
    }>(
      `SELECT count(*) AS snapshots,
              min(scoring_period)::integer AS first_period,
              max(scoring_period)::integer AS last_period
         FROM roster_snapshots
        WHERE league_id = $1`,
      [leagueId],
    );
    assert.deepEqual(snapshotCoverage.rows[0], {
      snapshots: "1",
      first_period: 2,
      last_period: 2,
    });
  } finally {
    globalThis.fetch = originalFetch;
    await cleanupFixture(db, leagueId, [userId], canonicalIds);
  }
});

test("sync settings revisions and finalization are atomic across Phase 3 data", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;
  const suffix = randomUUID();
  const userId = `phase4-settings-user-${suffix}`;
  const leagueId = `phase4-settings-league-${suffix}`;
  const providerId = providerLeagueId(suffix);
  const importedTeamId = `phase4-settings-team-${suffix}`;
  const playerId = `phase4-settings-player-${suffix}`;
  const canonicalIds: string[] = [];
  const originalFetch = globalThis.fetch;
  const expectedPath = `/v1/league/${providerId}`;
  let leagueName = "Imported Phase 3 League";
  let taxiSlots = 2;
  let legChange = "initial";
  let includeSecondRoster = false;
  let dropFinalizationTrigger: (() => Promise<void>) | null = null;

  try {
    await seedUserLeague(
      db,
      userId,
      leagueId,
      "sleeper",
      providerId,
      "2025",
      leagueName,
    );
    canonicalIds.push(...(await seedCanonicalProviderIds(db, suffix, [playerId])));
    await db.pool.query(
      `INSERT INTO league_teams
       (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES ($1, $2, '1', 'sleeper-roster:1', 'Phase 3 Team', 'Phase 3 Manager', 'phase3')`,
      [importedTeamId, leagueId],
    );
    const rosterPositions = ["WR", "BN"];
    const scoringSettings = { rec: 0.5 };
    const rawLeagueSettings = { taxi_slots: taxiSlots, leg: legChange };
    const { buildSleeperFactsFromCore } = await import(
      "../src/lib/leagueProviderNormalization"
    );
    const phase3Facts = buildSleeperFactsFromCore(
      {
        provider: "sleeper",
        providerLeagueId: providerId,
        season: "2025",
        idempotencyKey: `phase4-phase3-${suffix}`,
      },
      {
        league: {
          league_id: providerId,
          name: leagueName,
          season: "2025",
          total_rosters: 1,
          roster_positions: rosterPositions,
          scoring_settings: scoringSettings,
          settings: rawLeagueSettings,
        },
        users: [
          {
            user_id: "settings-provider-user",
            display_name: "Phase 3 Manager",
            metadata: { team_name: "Phase 3 Team" },
          },
        ],
        rosters: [
          {
            roster_id: 1,
            owner_id: "settings-provider-user",
            players: [playerId],
            starters: [playerId],
            reserve: [],
            taxi: [],
            settings: { wins: 1, losses: 0, ties: 0 },
          },
        ],
      },
    );
    await db.pool.query(
      `INSERT INTO league_settings_versions
       (id, league_id, revision, scoring_format, ppr_value, team_count,
        qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
        k_slots, def_slots, bench_spots, values, source)
       VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
               $13, $14, $15, 'sleeper')`,
      [
        `${leagueId}_phase3_settings`,
        leagueId,
        phase3Facts.settings.scoringFormat,
        phase3Facts.settings.pprValue,
        phase3Facts.settings.teamCount,
        phase3Facts.settings.qbSlots,
        phase3Facts.settings.rbSlots,
        phase3Facts.settings.wrSlots,
        phase3Facts.settings.teSlots,
        phase3Facts.settings.flexSlots,
        phase3Facts.settings.superflex,
        phase3Facts.settings.kSlots,
        phase3Facts.settings.defSlots,
        phase3Facts.settings.benchSpots,
        phase3Facts.settings.values,
      ],
    );

    globalThis.fetch = (async (input) => {
      const path = pathname(input);
      if (path === "/v1/state/nfl") {
        return jsonResponse({ season: "2025", week: 1 });
      }
      if (path === "/v1/players/nfl") {
        return jsonResponse({
          [playerId]: { full_name: "Phase 4 Player", position: "WR", team: "TST" },
        });
      }
      if (path === expectedPath) {
        return jsonResponse({
          league_id: providerId,
          name: leagueName,
          season: "2025",
          total_rosters: includeSecondRoster ? 2 : 1,
          roster_positions: rosterPositions,
          scoring_settings: { rec: 0.5 },
          settings: { taxi_slots: taxiSlots, leg: legChange },
        });
      }
      if (path === `${expectedPath}/users`) {
        return jsonResponse(
          [
            {
              user_id: "settings-provider-user",
              display_name: "Phase 3 Manager",
              metadata: { team_name: "Phase 3 Team" },
            },
            ...(includeSecondRoster
              ? [
                  {
                    user_id: "settings-provider-user-two",
                    display_name: "New Manager",
                    metadata: { team_name: "New Team" },
                  },
                ]
              : []),
          ],
        );
      }
      if (path === `${expectedPath}/rosters`) {
        return jsonResponse([
          {
            roster_id: 1,
            owner_id: "settings-provider-user",
            players: [playerId],
            starters: [playerId],
            reserve: [],
            taxi: [],
            settings: { wins: 1, losses: 0, ties: 0 },
          },
          ...(includeSecondRoster
            ? [
                {
                  roster_id: 2,
                  owner_id: "settings-provider-user-two",
                  players: [],
                  starters: [],
                  reserve: [],
                  taxi: [],
                  settings: { wins: 0, losses: 1, ties: 0 },
                },
              ]
            : []),
        ]);
      }
      if (path.startsWith(`${expectedPath}/transactions/`)) {
        return jsonResponse([]);
      }
      if (path === `${expectedPath}/matchups/1`) {
        return jsonResponse([
          { roster_id: 1, matchup_id: 1, points: "5" },
          ...(includeSecondRoster ? [{ roster_id: 2, matchup_id: 1, points: "2" }] : []),
        ]);
      }
      return jsonResponse({ error: "unexpected test URL" }, 404);
    }) as typeof fetch;

    const { synchronizeLeague } = await import("../src/lib/leagueSync");
    const first = await synchronizeLeague(userId, leagueId);
    assert.equal(first.run.status, "SUCCESS");
    const firstRunId = first.run.id;

    let revisions = await db.pool.query<{ revision: number }>(
      `SELECT revision
         FROM league_settings_versions
        WHERE league_id = $1
        ORDER BY revision`,
      [leagueId],
    );
    assert.deepEqual(revisions.rows.map((row) => Number(row.revision)), [1]);

    leagueName = "Cosmetic League Rename";
    const renamed = await synchronizeLeague(userId, leagueId);
    assert.equal(renamed.run.status, "SUCCESS");
    revisions = await db.pool.query<{ revision: number }>(
      `SELECT revision FROM league_settings_versions WHERE league_id = $1 ORDER BY revision`,
      [leagueId],
    );
    assert.deepEqual(
      revisions.rows.map((row) => Number(row.revision)),
      [1],
      "a provider league-name change must not create a settings revision",
    );

    legChange = "changed-but-nonmaterial";
    const nonMaterialRawChange = await synchronizeLeague(userId, leagueId);
    assert.equal(nonMaterialRawChange.run.status, "SUCCESS");
    revisions = await db.pool.query<{ revision: number }>(
      `SELECT revision FROM league_settings_versions WHERE league_id = $1 ORDER BY revision`,
      [leagueId],
    );
    assert.deepEqual(
      revisions.rows.map((row) => Number(row.revision)),
      [1],
      "a transient raw league setting must not create a settings revision",
    );

    taxiSlots = 3;
    const materialChange = await synchronizeLeague(userId, leagueId);
    assert.equal(materialChange.run.status, "SUCCESS");
    revisions = await db.pool.query<{ revision: number }>(
      `SELECT revision FROM league_settings_versions WHERE league_id = $1 ORDER BY revision`,
      [leagueId],
    );
    assert.deepEqual(revisions.rows.map((row) => Number(row.revision)), [1, 2]);

    const acceptedBeforeFailure = await readDataCounts(db, leagueId);
    const successfulAtBeforeFailure = await db.pool.query<{
      last_successful_import_at: Date | null;
      name: string;
    }>(
      `SELECT last_successful_import_at, name FROM leagues WHERE id = $1`,
      [leagueId],
    );
    const nameBeforeFailure = successfulAtBeforeFailure.rows[0]?.name;
    const timestampBeforeFailure =
      successfulAtBeforeFailure.rows[0]?.last_successful_import_at?.toISOString() ?? null;

    dropFinalizationTrigger = await installTerminalSuccessFailureTrigger(
      db,
      suffix,
      leagueId,
    );
    includeSecondRoster = true;
    leagueName = "Should Roll Back Atomic Finalization";
    taxiSlots = 4;
    const failedFinalization = await synchronizeLeague(userId, leagueId);
    assert.equal(failedFinalization.run.status, "FAILED");
    assert.equal(failedFinalization.sync.isStale, true);

    assert.deepEqual(
      await readDataCounts(db, leagueId),
      acceptedBeforeFailure,
      "a terminal SUCCESS failure must roll back every newly accepted row",
    );
    revisions = await db.pool.query<{ revision: number }>(
      `SELECT revision FROM league_settings_versions WHERE league_id = $1 ORDER BY revision`,
      [leagueId],
    );
    assert.deepEqual(revisions.rows.map((row) => Number(row.revision)), [1, 2]);
    const leagueAfterFailure = await db.pool.query<{
      last_successful_import_at: Date | null;
      name: string;
    }>(
      `SELECT last_successful_import_at, name FROM leagues WHERE id = $1`,
      [leagueId],
    );
    assert.equal(leagueAfterFailure.rows[0]?.name, nameBeforeFailure);
    assert.equal(
      leagueAfterFailure.rows[0]?.last_successful_import_at?.toISOString() ?? null,
      timestampBeforeFailure,
    );
    const terminalRuns = await db.pool.query<{ id: string; status: string }>(
      `SELECT id, status
         FROM league_sync_runs
        WHERE league_id = $1
        ORDER BY started_at, id`,
      [leagueId],
    );
    assert.equal(
      terminalRuns.rows.find((row) => row.id === firstRunId)?.status,
      "SUCCESS",
      "a later failed finalization must not overwrite an earlier terminal run",
    );
    assert.equal(
      terminalRuns.rows.filter((row) => row.status === "FAILED").length,
      1,
    );
    assert.equal(
      terminalRuns.rows.at(-1)?.id,
      failedFinalization.run.id,
    );

    await dropFinalizationTrigger();
    dropFinalizationTrigger = null;
    const staleRunId = `phase4-stale-run-${suffix}`;
    await db.pool.query(
      `INSERT INTO league_sync_runs
       (id, league_id, provider, season, started_at, status, counts, warnings)
       VALUES ($1, $2, 'sleeper', '2025', NOW() - INTERVAL '20 minutes',
               'RUNNING', '{}'::jsonb, '[]'::jsonb)`,
      [staleRunId, leagueId],
    );
    const recovered = await synchronizeLeague(userId, leagueId);
    assert.equal(recovered.run.status, "SUCCESS");
    const staleRow = await db.pool.query<{ status: string; warnings: unknown }>(
      `SELECT status, warnings FROM league_sync_runs WHERE id = $1`,
      [staleRunId],
    );
    assert.equal(staleRow.rows[0]?.status, "FAILED");
    assert.match(JSON.stringify(staleRow.rows[0]?.warnings), /Recovered stale RUNNING/);
  } finally {
    if (dropFinalizationTrigger) await dropFinalizationTrigger();
    globalThis.fetch = originalFetch;
    await cleanupFixture(db, leagueId, [userId], canonicalIds);
  }
});

test("terminal finalization failure rolls back to the stable last-good sync", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;
  const suffix = randomUUID();
  const userId = `phase4-atomic-user-${suffix}`;
  const leagueId = `phase4-atomic-league-${suffix}`;
  const providerId = providerLeagueId(suffix);
  const importedTeamId = `phase4-atomic-team-${suffix}`;
  const playerId = `phase4-atomic-player-${suffix}`;
  const canonicalIds: string[] = [];
  const originalFetch = globalThis.fetch;
  const expectedPath = `/v1/league/${providerId}`;
  let leagueName = "Atomic Phase 4 League";
  let taxiSlots = 2;
  let includeSecondRoster = false;
  let dropFinalizationTrigger: (() => Promise<void>) | null = null;

  try {
    await seedUserLeague(
      db,
      userId,
      leagueId,
      "sleeper",
      providerId,
      "2025",
      leagueName,
    );
    canonicalIds.push(...(await seedCanonicalProviderIds(db, suffix, [playerId])));
    await db.pool.query(
      `INSERT INTO league_teams
       (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES ($1, $2, '1', 'sleeper-roster:1', 'Stable Imported Team', 'Stable Manager', 'phase3')`,
      [importedTeamId, leagueId],
    );
    const rosterPositions = ["WR", "BN"];
    const { buildSleeperFactsFromCore } = await import(
      "../src/lib/leagueProviderNormalization"
    );
    const phase3Facts = buildSleeperFactsFromCore(
      {
        provider: "sleeper",
        providerLeagueId: providerId,
        season: "2025",
        idempotencyKey: `phase4-atomic-phase3-${suffix}`,
      },
      {
        league: {
          league_id: providerId,
          name: leagueName,
          season: "2025",
          total_rosters: 1,
          roster_positions: rosterPositions,
          scoring_settings: { rec: 0.5 },
          settings: { taxi_slots: taxiSlots, leg: "initial" },
        },
        users: [
          {
            user_id: "atomic-provider-user",
            display_name: "Stable Manager",
            metadata: { team_name: "Stable Imported Team" },
          },
        ],
        rosters: [
          {
            roster_id: 1,
            owner_id: "atomic-provider-user",
            players: [playerId],
            starters: [playerId],
            reserve: [],
            taxi: [],
            settings: { wins: 1, losses: 0, ties: 0 },
          },
        ],
      },
    );
    await db.pool.query(
      `INSERT INTO league_settings_versions
       (id, league_id, revision, scoring_format, ppr_value, team_count,
        qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
        k_slots, def_slots, bench_spots, values, source)
       VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
               $13, $14, $15, 'sleeper')`,
      [
        `${leagueId}_phase3_settings`,
        leagueId,
        phase3Facts.settings.scoringFormat,
        phase3Facts.settings.pprValue,
        phase3Facts.settings.teamCount,
        phase3Facts.settings.qbSlots,
        phase3Facts.settings.rbSlots,
        phase3Facts.settings.wrSlots,
        phase3Facts.settings.teSlots,
        phase3Facts.settings.flexSlots,
        phase3Facts.settings.superflex,
        phase3Facts.settings.kSlots,
        phase3Facts.settings.defSlots,
        phase3Facts.settings.benchSpots,
        phase3Facts.settings.values,
      ],
    );

    globalThis.fetch = (async (input) => {
      const path = pathname(input);
      if (path === "/v1/state/nfl") {
        return jsonResponse({ season: "2025", week: 1 });
      }
      if (path === "/v1/players/nfl") {
        return jsonResponse({
          [playerId]: { full_name: "Atomic Player", position: "WR", team: "TST" },
        });
      }
      if (path === expectedPath) {
        return jsonResponse({
          league_id: providerId,
          name: leagueName,
          season: "2025",
          total_rosters: includeSecondRoster ? 2 : 1,
          roster_positions: rosterPositions,
          scoring_settings: { rec: 0.5 },
          settings: { taxi_slots: taxiSlots, leg: "initial" },
        });
      }
      if (path === `${expectedPath}/users`) {
        return jsonResponse([
          {
            user_id: "atomic-provider-user",
            display_name: "Stable Manager",
            metadata: { team_name: "Stable Imported Team" },
          },
          ...(includeSecondRoster
            ? [
                {
                  user_id: "atomic-provider-user-two",
                  display_name: "New Manager",
                  metadata: { team_name: "New Atomic Team" },
                },
              ]
            : []),
        ]);
      }
      if (path === `${expectedPath}/rosters`) {
        return jsonResponse([
          {
            roster_id: 1,
            owner_id: "atomic-provider-user",
            players: [playerId],
            starters: [playerId],
            reserve: [],
            taxi: [],
            settings: { wins: 1, losses: 0, ties: 0 },
          },
          ...(includeSecondRoster
            ? [
                {
                  roster_id: 2,
                  owner_id: "atomic-provider-user-two",
                  players: [],
                  starters: [],
                  reserve: [],
                  taxi: [],
                  settings: { wins: 0, losses: 1, ties: 0 },
                },
              ]
            : []),
        ]);
      }
      if (path.startsWith(`${expectedPath}/transactions/`)) {
        return jsonResponse([]);
      }
      if (path === `${expectedPath}/matchups/1`) {
        return jsonResponse([
          { roster_id: 1, matchup_id: 1, points: "5" },
          ...(includeSecondRoster ? [{ roster_id: 2, matchup_id: 1, points: "2" }] : []),
        ]);
      }
      return jsonResponse({ error: "unexpected test URL" }, 404);
    }) as typeof fetch;

    const { synchronizeLeague } = await import("../src/lib/leagueSync");
    const lastGood = await synchronizeLeague(userId, leagueId);
    assert.equal(lastGood.run.status, "SUCCESS");
    const lastGoodRunId = lastGood.run.id;
    const acceptedBeforeFailure = await readDataCounts(db, leagueId);
    const stableTeamBeforeFailure = await db.pool.query<{ id: string }>(
      `SELECT id
         FROM league_teams
        WHERE league_id = $1 AND provider_team_id = '1'`,
      [leagueId],
    );
    assert.equal(stableTeamBeforeFailure.rows[0]?.id, importedTeamId);
    const successfulAtBeforeFailure = await db.pool.query<{
      last_successful_import_at: Date | null;
      name: string;
    }>(
      `SELECT last_successful_import_at, name FROM leagues WHERE id = $1`,
      [leagueId],
    );
    const nameBeforeFailure = successfulAtBeforeFailure.rows[0]?.name;
    const timestampBeforeFailure =
      successfulAtBeforeFailure.rows[0]?.last_successful_import_at?.toISOString() ?? null;

    dropFinalizationTrigger = await installTerminalSuccessFailureTrigger(
      db,
      suffix,
      leagueId,
    );
    includeSecondRoster = true;
    leagueName = "Should Not Be Accepted";
    taxiSlots = 4;
    const failedFinalization = await synchronizeLeague(userId, leagueId);
    assert.equal(failedFinalization.run.status, "FAILED");
    assert.equal(failedFinalization.sync.isStale, true);
    assert.deepEqual(
      await readDataCounts(db, leagueId),
      acceptedBeforeFailure,
      "terminal SUCCESS failure must roll back all new accepted rows",
    );
    const stableTeamAfterFailure = await db.pool.query<{ id: string }>(
      `SELECT id
         FROM league_teams
        WHERE league_id = $1 AND provider_team_id = '1'`,
      [leagueId],
    );
    assert.equal(
      stableTeamAfterFailure.rows[0]?.id,
      importedTeamId,
      "rollback must retain the imported Phase 3 team identity",
    );
    const leagueAfterFailure = await db.pool.query<{
      last_successful_import_at: Date | null;
      name: string;
    }>(
      `SELECT last_successful_import_at, name FROM leagues WHERE id = $1`,
      [leagueId],
    );
    assert.equal(leagueAfterFailure.rows[0]?.name, nameBeforeFailure);
    assert.equal(
      leagueAfterFailure.rows[0]?.last_successful_import_at?.toISOString() ?? null,
      timestampBeforeFailure,
    );
    const terminalRuns = await db.pool.query<{ id: string; status: string }>(
      `SELECT id, status
         FROM league_sync_runs
        WHERE league_id = $1
        ORDER BY started_at, id`,
      [leagueId],
    );
    assert.equal(
      terminalRuns.rows.find((row) => row.id === lastGoodRunId)?.status,
      "SUCCESS",
    );
    assert.equal(
      terminalRuns.rows.filter((row) => row.status === "FAILED").length,
      1,
    );
    assert.equal(terminalRuns.rows.at(-1)?.id, failedFinalization.run.id);

    await dropFinalizationTrigger();
    dropFinalizationTrigger = null;
    const staleRunId = `phase4-atomic-stale-${suffix}`;
    await db.pool.query(
      `INSERT INTO league_sync_runs
       (id, league_id, provider, season, started_at, status, counts, warnings)
       VALUES ($1, $2, 'sleeper', '2025', NOW() - INTERVAL '20 minutes',
               'RUNNING', '{}'::jsonb, '[]'::jsonb)`,
      [staleRunId, leagueId],
    );
    const recovered = await synchronizeLeague(userId, leagueId);
    assert.equal(recovered.run.status, "SUCCESS");
    const staleRow = await db.pool.query<{ status: string; warnings: unknown }>(
      `SELECT status, warnings FROM league_sync_runs WHERE id = $1`,
      [staleRunId],
    );
    assert.equal(staleRow.rows[0]?.status, "FAILED");
    assert.match(JSON.stringify(staleRow.rows[0]?.warnings), /Recovered stale RUNNING/);
  } finally {
    if (dropFinalizationTrigger) await dropFinalizationTrigger();
    globalThis.fetch = originalFetch;
    await cleanupFixture(db, leagueId, [userId], canonicalIds);
  }
});

test("non-Sleeper leagues are rejected before creating a synchronization run", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;
  const suffix = randomUUID();
  const userId = `phase4-provider-user-${suffix}`;
  const leagueId = `phase4-provider-league-${suffix}`;

  try {
    await seedUserLeague(
      db,
      userId,
      leagueId,
      "espn",
      `espn-${suffix}`,
      "2025",
      "Unsupported Provider League",
    );
    const { LeagueDomainError } = await import("../src/lib/leagueErrors");
    const { synchronizeLeague } = await import("../src/lib/leagueSync");
    await assert.rejects(
      synchronizeLeague(userId, leagueId),
      (error: unknown) =>
        error instanceof LeagueDomainError &&
        error.status === 422 &&
        error.code === "UNSUPPORTED_SYNC_PROVIDER",
    );
    const runs = await db.pool.query(
      "SELECT 1 FROM league_sync_runs WHERE league_id = $1",
      [leagueId],
    );
    assert.equal(runs.rowCount, 0);
  } finally {
    await cleanupFixture(db, leagueId, [userId]);
  }
});

test("a concurrent sync is rejected while the first provider request is gated", async (t) => {
  const db = await databaseOrSkip(t);
  if (!db) return;
  const suffix = randomUUID();
  const userId = `phase4-concurrency-user-${suffix}`;
  const leagueId = `phase4-concurrency-league-${suffix}`;
  const providerId = providerLeagueId(suffix);
  const originalFetch = globalThis.fetch;
  const expectedPath = `/v1/league/${providerId}`;
  let coreRequests = 0;
  let releaseFirstRequest = () => {};
  let resolveFirstRequestStarted = () => {};
  const firstRequestStarted = new Promise<void>((resolve) => {
    resolveFirstRequestStarted = () => resolve();
  });
  const firstRequestGate = new Promise<void>((resolve) => {
    releaseFirstRequest = () => resolve();
  });
  let firstRequest: Promise<{
    leagueId: string;
    run: { status: string };
    sync: { isStale: boolean };
  }> | null = null;

  try {
    await seedUserLeague(
      db,
      userId,
      leagueId,
      "sleeper",
      providerId,
      "2025",
      "Concurrency Phase 4 League",
    );
    globalThis.fetch = (async (input) => {
      const path = pathname(input);
      if (path === expectedPath) {
        coreRequests += 1;
        if (coreRequests === 1) {
          resolveFirstRequestStarted();
          await firstRequestGate;
        }
        return jsonResponse({
          league_id: providerId,
          name: "Concurrency Phase 4 League",
          season: "2025",
          total_rosters: 1,
          roster_positions: ["WR"],
          scoring_settings: { rec: 0.5 },
        });
      }
      if (path === "/v1/state/nfl") {
        return jsonResponse({ season: "2025", week: 1 });
      }
      if (path === "/v1/players/nfl") return jsonResponse({});
      if (path === `${expectedPath}/users`) {
        return jsonResponse([
          {
            user_id: "concurrency-provider-user",
            display_name: "Concurrency Manager",
            metadata: { team_name: "Concurrency Team" },
          },
        ]);
      }
      if (path === `${expectedPath}/rosters`) {
        return jsonResponse([
          {
            roster_id: 1,
            owner_id: "concurrency-provider-user",
            players: [],
            starters: [],
            reserve: [],
            taxi: [],
            settings: { wins: 0, losses: 0, ties: 0 },
          },
        ]);
      }
      if (path.startsWith(`${expectedPath}/transactions/`)) {
        return jsonResponse([]);
      }
      if (path === `${expectedPath}/matchups/1`) {
        return jsonResponse([{ roster_id: 1, matchup_id: 1, points: "0" }]);
      }
      return jsonResponse({ error: "unexpected test URL" }, 404);
    }) as typeof fetch;

    const { LeagueDomainError } = await import("../src/lib/leagueErrors");
    const { synchronizeLeague } = await import("../src/lib/leagueSync");
    firstRequest = synchronizeLeague(userId, leagueId);
    await withTimeout(
      firstRequestStarted,
      "the first synchronization did not reach the gated provider request",
    );

    await withTimeout(
      assert.rejects(
        synchronizeLeague(userId, leagueId),
        (error: unknown) =>
          error instanceof LeagueDomainError &&
          error.status === 409 &&
          error.code === "SYNC_IN_PROGRESS",
      ),
      "the concurrent synchronization did not reject while the first was running",
    );
    releaseFirstRequest();
    const firstResult = await firstRequest;
    assert.equal(firstResult.run.status, "SUCCESS");
    assert.equal(firstResult.sync.isStale, false);
    assert.equal(coreRequests, 1);

    const counts = await db.pool.query(
      `SELECT
         (SELECT count(*) FROM league_teams WHERE league_id = $1) AS teams,
         (SELECT count(*) FROM roster_snapshots WHERE league_id = $1) AS snapshots,
         (SELECT count(*) FROM league_matchups WHERE league_id = $1) AS matchups,
         (SELECT count(*) FROM league_sync_runs WHERE league_id = $1) AS runs`,
      [leagueId],
    );
    assert.deepEqual(counts.rows[0], {
      teams: "1",
      snapshots: "1",
      matchups: "1",
      runs: "1",
    });
  } finally {
    releaseFirstRequest();
    if (firstRequest) await firstRequest.catch(() => undefined);
    globalThis.fetch = originalFetch;
    await cleanupFixture(db, leagueId, [userId]);
  }
});