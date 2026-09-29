import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";

/**
 * Provider cooldown and advisory locks are database-wide. Never execute this
 * fixture against the configured database, including a schema/search_path in it.
 * Clone public DDL into an empty, separately owned database before importing db.
 */
async function isolatedDatabase(t: { skip(reason?: string): void }) {
  if (!process.env.DATABASE_URL) { t.skip("DATABASE_URL is not configured"); return null; }
  const source = process.env.DATABASE_URL;
  const name = `statsguy_test_${randomUUID().replaceAll("-", "")}`;
  const target = new URL(source);
  target.pathname = `/${name}`;
  const admin = new pg.Pool({ connectionString: source, max: 1 });
  let created = false;
  let ready = false;
  try {
    try {
      await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
      created = true;
    } catch (error) {
      if ((error as { code?: string }).code === "42501") {
        t.skip("CREATE DATABASE privilege required for isolated integration");
        return null;
      }
      throw error;
    }
    const ddl = execFileSync("pg_dump", ["--schema-only", "--schema=public", "--no-owner", "--no-privileges", source],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    assert.doesNotMatch(ddl, /\b(?:CREATE FOREIGN TABLE|CREATE SERVER|CREATE USER MAPPING|CREATE SUBSCRIPTION)\b/i);
    const empty = new pg.Pool({ connectionString: target.href, max: 1 });
    try { await empty.query("DROP SCHEMA public CASCADE"); } finally { await empty.end(); }
    execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", target.href],
      { input: ddl, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
    process.env.DATABASE_URL = target.href;
    ready = true;
    return async () => {
      try {
        const { pool } = await import("@workspace/db");
        await pool.end();
      } finally {
        process.env.DATABASE_URL = source;
        await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
        await admin.end();
      }
    };
  } catch (error) {
    process.env.DATABASE_URL = source;
    throw error;
  } finally {
    if (!ready) {
      if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.end();
    }
  }
}

test("global StatsGuy: one request for 100 callers, read-time contexts, history, failure and retry", async t => {
  const close = await isolatedDatabase(t);
  if (!close) return;
  try {
    const { pool } = await import("@workspace/db");
    const market = await import("../src/lib/marketValues");
    const { getRankingsBaseline } = await import("../src/lib/rankings");
    const { getLeagueOverview } = await import("../src/lib/leagueOverview");
    const { calculateTrade } = await import("../src/lib/tradeCalculator");
    const { decideGlobalMarketSync } = await import("../src/lib/backgroundLeagueSync");
    const required = ["global_market_snapshots", "global_market_players", "global_market_state", "global_market_runs"];
    for (const name of required) assert.equal(
      (await pool.query<{ present: string | null }>("SELECT to_regclass($1) AS present", [`public.${name}`])).rows[0]?.present,
      name, `${name} must be applied before this test runs`);

    const owner = `global-owner-${randomUUID()}`;
    const outsider = `global-outsider-${randomUUID()}`;
    const leagues = [randomUUID(), randomUUID()];
    const teams = leagues.map(() => [randomUUID(), randomUUID()]);
    const ids = [randomUUID(), randomUUID()];
    const providerIds = ids.map(() => `sg-${randomUUID()}`);
    const year = new Date().getUTCFullYear();
    const query = { mode: "DRAFT" as const, scoringFormat: "PPR" as const, season: year, week: null };
    const asOf = new Date().toISOString();
    const outcome = (left: number, right: number) => ({
      ok: true as const, error: null,
      metadata: { endpoint: "isolated fixture", requestedAt: asOf, rowCount: 3 },
      dataset: {
        valuesAsOf: Object.fromEntries(["sf_dynasty", "non_sf_dynasty", "sf_redraft", "non_sf_redraft"]
          .map(format => [format, asOf])),
        values: [...providerIds.map((id, index) => ({
          providerPlayerId: id, displayName: `QB ${index}`, team: "TST", position: "QB",
          values: index === 0
            ? { sf_dynasty: left, non_sf_dynasty: right, sf_redraft: left, non_sf_redraft: right }
            : { sf_dynasty: 0, non_sf_dynasty: 0, sf_redraft: 0, non_sf_redraft: 0 },
        })), { providerPlayerId: "unknown-id", displayName: "QB 0", team: "TST", position: "QB",
          values: { sf_dynasty: 9 } }],
      },
    });
    assert.equal((await market.marketBulkEligibility()).snapshotId, null);
    assert.equal(decideGlobalMarketSync(await market.marketBulkEligibility()), "SYNC_ELIGIBLE",
      "zero imported leagues do not prevent a global request");

    await pool.query("INSERT INTO users(clerk_user_id) VALUES($1),($2)", [owner, outsider]);
    for (const [index, id] of ids.entries()) {
      await pool.query(`INSERT INTO canonical_players(id,display_name,position,nfl_team,identity_source)
        VALUES($1,$2,'QB','TST','statsguy-test')`, [id, `QB ${index}`]);
      await pool.query(`INSERT INTO player_provider_ids(id,canonical_player_id,provider,provider_player_id)
        VALUES($1,$2,'sleeper',$3)`, [randomUUID(), id, providerIds[index]]);
    }
    for (const [index, league] of leagues.entries()) {
      await pool.query(`INSERT INTO leagues(id,provider,provider_league_id,season,name,status)
        VALUES($1,'sleeper',$2,$3,$4,'SYNCED')`, [league, league, String(year), `Global fixture ${index}`]);
      const sf = index === 1;
      await pool.query(`INSERT INTO league_settings_versions
        (id,league_id,revision,scoring_format,ppr_value,team_count,qb_slots,rb_slots,wr_slots,
         te_slots,flex_slots,superflex,k_slots,def_slots,bench_spots,values,source)
        VALUES($1,$2,1,'Half PPR',0.5,2,1,0,0,0,0,$3,0,0,1,$4::jsonb,'sleeper')`,
        [randomUUID(), league, sf, JSON.stringify({
          type: sf ? 2 : 0, rosterPositions: sf ? ["QB", "SUPER_FLEX"] : ["QB", "BN"],
          total_rosters: 2, scoringSettings: { rec: 0.5 },
        })]);
      await pool.query("INSERT INTO user_leagues(clerk_user_id,league_id,role) VALUES($1,$2,'owner')", [owner, league]);
      for (const [teamIndex, team] of teams[index]!.entries()) {
        await pool.query(`INSERT INTO league_teams
          (id,league_id,provider_team_id,team_key,name,manager_name,source)
          VALUES($1,$2,$3,$4,$5,'Owner','sleeper')`,
          [team, league, String(teamIndex + 1), `sleeper:${teamIndex + 1}`, `Team ${teamIndex}`]);
        const roster = randomUUID();
        await pool.query(`INSERT INTO roster_snapshots
          (id,league_id,team_id,settings_revision,scoring_period,content_fingerprint,source,captured_at)
          VALUES($1,$2,$3,1,1,$4,'sleeper',NOW())`, [roster, league, team, roster]);
        await pool.query(`INSERT INTO roster_snapshot_players
          (id,snapshot_id,league_id,team_id,canonical_player_id,provider_player_id,
           roster_status,lineup_status,resolution_status,raw_metadata)
          VALUES($1,$2,$3,$4,$5,$6,'STARTER','STARTER','RESOLVED',$7::jsonb)`,
          [randomUUID(), roster, league, team, ids[teamIndex], providerIds[teamIndex],
            JSON.stringify({ providerPlayer: { full_name: `QB ${teamIndex}`, position: "QB", fantasy_positions: ["QB"] } })]);
        await pool.query(`INSERT INTO roster_snapshot_slots
          (id,snapshot_id,league_id,team_id,slot_index,slot_name,provider_player_id,slot_status,raw_metadata)
          VALUES($1,$2,$3,$4,0,'QB',$5,'STARTER','{}'::jsonb)`,
          [randomUUID(), roster, league, team, providerIds[teamIndex]]);
      }
    }
    // Compatible legacy snapshots remain the only source until global acceptance.
    const legacyIds: string[] = [];
    for (const league of leagues) {
      const context = (await market.getMarketValueMetadata(owner, league)).context!;
      const id = `legacy_${randomUUID().replaceAll("-", "")}`;
      legacyIds.push(id);
      await pool.query(`INSERT INTO market_value_snapshots
        (id,provider,context_key,season,provider_version,context,content_hash)
        VALUES($1,'statsguy',$2,$3,$4,$5::jsonb,$1)`,
        [id, context.contextKey, year, context.version, JSON.stringify({ ...context, providerValueAsOf: asOf })]);
      for (const [index, player] of ids.entries()) {
        await pool.query(`INSERT INTO market_value_snapshot_players
          (id,snapshot_id,canonical_player_id,provider_player_id,market_value,
           resolution_status,resolution_metadata,raw_metadata)
          VALUES($1,$2,$3,$4,$5,'RESOLVED','{}'::jsonb,$6::jsonb)`,
          [randomUUID(), id, player, providerIds[index], index ? 0 : 50,
            JSON.stringify({ player: { position: "QB" } })]);
      }
      assert.equal((await market.getMarketValueMetadata(owner, league)).snapshotId, id);
    }
    assert.equal((await getRankingsBaseline(query)).players.find(p => p.canonicalPlayerId === ids[0])?.marketValue, 50);
    const legacyRun = `mvr_${randomUUID().replaceAll("-", "")}`;
    const legacyContext = (await market.getMarketValueMetadata(owner, leagues[0]!)).context!;
    await pool.query(`INSERT INTO market_value_sync_runs
      (id,league_id,provider,context_key,request_key,season,context,status,completed_at,snapshot_id)
      VALUES($1,$2,'statsguy',$3,'statsguy:players',$4,$5::jsonb,'SUCCESS',clock_timestamp(),$6)`,
      [legacyRun, leagues[0], legacyContext.contextKey, year, JSON.stringify(legacyContext), legacyIds[0]]);
    const capped = await market.marketBulkEligibility();
    assert.equal(capped.snapshotId, null, "legacy success is not a fabricated global snapshot");
    assert.equal(capped.retryAt?.slice(0, 10),
      new Date(Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z") + 86400000).toISOString().slice(0, 10),
      "legacy success today gates the first global pull until next UTC midnight");
    let calls = 0;
    const fetchPlayers = async () => { calls++; return outcome(200, 100); };
    await market.syncMarketValues(owner, leagues[1]!, { fetchPlayers });
    assert.equal(calls, 0);
    assert.equal((await market.getMarketValueMetadata(owner, leagues[1]!)).snapshotId, legacyIds[1]);
    await pool.query(`UPDATE market_value_sync_runs SET completed_at=clock_timestamp()-interval '1 day',
      started_at=clock_timestamp()-interval '1 day' WHERE id=$1`, [legacyRun]);
    const admissions = await Promise.allSettled(Array.from({ length: 100 }, () =>
      market.syncGlobalMarketValues({ fetchPlayers })));
    assert.ok(admissions.some(result => result.status === "fulfilled"));
    assert.equal(calls, 1, "100 simultaneous callers admit exactly one provider request");
    const firstState = await market.marketBulkEligibility();
    const first = firstState.snapshotId!;
    assert.ok(first && first !== legacyIds[0] && first !== legacyIds[1]);
    assert.equal(firstState.syncDate, new Date().toISOString().slice(0, 10));
    assert.equal(firstState.valuesAsOf?.sf_dynasty, asOf);
    assert.equal((await market.readMarketPlayers(pool, first, "sf_dynasty"))
      .find(row => row.provider_player_id === "unknown-id")?.resolution_status, "UNRESOLVED",
      "matching display names never resolve an unknown Sleeper ID");
    assert.equal(decideGlobalMarketSync(firstState), "SYNC_NOT_NEEDED");
    assert.equal((await market.getMarketValueMetadata(owner, leagues[0]!)).snapshotId, first);
    assert.equal((await market.getMarketValueMetadata(owner, leagues[1]!)).snapshotId, first);
    assert.equal((await market.getMarketValueMetadata(owner, leagues[0]!)).providerValueAsOf, asOf);
    assert.equal((await market.getMarketValueMetadata(owner, leagues[1]!)).providerValueAsOf, asOf);
    assert.equal((await getRankingsBaseline(query)).baseline?.snapshotId, first);
    const overviewA = await getLeagueOverview(owner, leagues[0]!);
    const overviewB = await getLeagueOverview(owner, leagues[1]!);
    assert.equal(overviewA.rosters.flatMap(r => r.players).find(p => p.canonicalPlayerId === ids[0])?.marketValue, 100);
    assert.equal(overviewB.rosters.flatMap(r => r.players).find(p => p.canonicalPlayerId === ids[0])?.marketValue, 200);
    const tradeA = await market.getPersistedMarketValuesForPowerRankings(owner, leagues[0]!, overviewA);
    const tradeB = await market.getPersistedMarketValuesForPowerRankings(owner, leagues[1]!, overviewB);
    assert.equal(tradeA.metadata.snapshotId, tradeB.metadata.snapshotId);
    assert.equal(tradeA.values?.get(ids[0]!), 100);
    assert.equal(tradeB.values?.get(ids[0]!), 200);
    const inputA = { teamAId: teams[0]![0]!, teamBId: teams[0]![1]!, teamAGives: [ids[0]!], teamBGives: [ids[1]!] };
    assert.equal(calculateTrade(overviewA, tradeA.values, inputA, undefined, tradeA.positions).teamA.gives[0]?.value, 100);
    await assert.rejects(() => market.syncMarketValues(outsider, leagues[0]!, { fetchPlayers }), /not|access|league|found/i);
    await market.syncMarketValues(owner, leagues[1]!, { fetchPlayers });
    assert.equal(calls, 1, "authorized manual check respects the same daily gate");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM league_sync_runs")).rows[0]?.n, 0);

    // All time travel happens in the empty clone. Failure never advances success
    // or destroys a good revision; backoff is separate from UTC-day freshness.
    await pool.query(`UPDATE global_market_state SET last_successful_at=clock_timestamp()-interval '1 day',
      sync_date=((clock_timestamp()-interval '1 day') AT TIME ZONE 'UTC')::date::text WHERE key='statsguy'`);
    await market.syncGlobalMarketValues({ fetchPlayers: async () => ({
      ok: false as const, dataset: null, metadata: { endpoint: "fixture", requestedAt: asOf, rowCount: 0 as const },
      error: { code: "HTTP_ERROR", message: "fixture failure", endpoint: "fixture", retryable: true },
    }) });
    const failed = await market.marketBulkEligibility();
    assert.equal(failed.snapshotId, first);
    assert.equal(failed.lastError, "fixture failure");
    assert.equal(decideGlobalMarketSync(failed), "SYNC_FAILED");
    await pool.query("UPDATE global_market_runs SET completed_at=clock_timestamp()-interval '6 minutes' WHERE status='FAILED'");
    await market.syncGlobalMarketValues({ fetchPlayers: async () => { calls++; return outcome(300, 150); } });
    const second = (await market.marketBulkEligibility()).snapshotId!;
    assert.notEqual(second, first, "identical valuesAsOf still generates a new accepted version");
    assert.equal((await market.getMarketValueMetadata(owner, leagues[0]!)).snapshotId, second);
    assert.equal((await market.getMarketValueMetadata(owner, leagues[1]!)).snapshotId, second);
    assert.equal((await getRankingsBaseline(query)).baseline?.snapshotId, second);
    assert.equal((await getRankingsBaseline(query, pool, first)).baseline?.snapshotId, first);
    assert.equal((await market.readMarketPlayers(pool, first, "non_sf_redraft"))
      .find(row => row.provider_player_id === providerIds[0])?.market_value, "100");
    assert.equal((await market.readMarketPlayers(pool, second, "non_sf_redraft"))
      .find(row => row.provider_player_id === providerIds[0])?.market_value, "150");
    const updatedA = await getLeagueOverview(owner, leagues[0]!);
    assert.equal(updatedA.rosters.flatMap(r => r.players).find(p => p.canonicalPlayerId === ids[0])?.marketValue, 150);
    assert.equal(calculateTrade(updatedA, (await market.getPersistedMarketValuesForPowerRankings(owner, leagues[0]!, updatedA)).values,
      inputA).teamA.gives[0]?.value, 150);

    // Invalid provider evidence and empty-format-only payloads do not replace
    // the accepted raw state. Sparse valid format keys remain null, not invented.
    await pool.query("UPDATE global_market_state SET last_successful_at=clock_timestamp()-interval '1 day' WHERE key='statsguy'");
    await assert.rejects(() => market.syncGlobalMarketValues({ fetchPlayers: async () => ({
      ...outcome(4, 4), dataset: { ...outcome(4, 4).dataset,
        values: [{ ...outcome(4, 4).dataset.values[0]!, values: { sf_dynasty: -1 } }] },
    }) }), /no numeric values|invalid market value/);
    assert.equal((await market.marketBulkEligibility()).snapshotId, second);
    await pool.query("UPDATE global_market_runs SET completed_at=clock_timestamp()-interval '6 minutes' WHERE status='FAILED'");
    await market.syncGlobalMarketValues({ fetchPlayers: async () => ({
      ...outcome(4, 4), dataset: { ...outcome(4, 4).dataset,
        values: [{ ...outcome(4, 4).dataset.values[0]!, values: { sf_dynasty: 4 } }] },
    }) });
    const sparse = (await market.marketBulkEligibility()).snapshotId!;
    assert.equal((await market.readMarketPlayers(pool, sparse, "non_sf_redraft"))[0]?.market_value, null);
    assert.equal((await market.readMarketPlayers(pool, sparse, "sf_dynasty"))[0]?.market_value, "4");
  } finally { await close(); }
});

test("bulk validation retains sparse and zero values but rejects duplicate identities and malformed format timestamps", async () => {
  const { validateGlobalDataset } = await import("../src/lib/marketValues");
  const dates = Object.fromEntries(["sf_dynasty", "non_sf_dynasty", "sf_redraft", "non_sf_redraft"]
    .map(format => [format, "2026-01-01T00:00:00Z"]));
  const player = { providerPlayerId: "sleeper-1", displayName: "QB",
    position: "QB", team: null, values: { sf_dynasty: 0 } };
  assert.doesNotThrow(() => validateGlobalDataset({ values: [player], valuesAsOf: dates }),
    "an omitted format remains missing; explicit zero is valid");
  assert.throws(() => validateGlobalDataset({ values: [player, player], valuesAsOf: dates }), /unique/);
  assert.throws(() => validateGlobalDataset({ values: [player], valuesAsOf: { ...dates, sf_redraft: "bad" } }), /valuesAsOf/);
  assert.throws(() => validateGlobalDataset({ values: [{ ...player, values: { sf_dynasty: Number.NaN } }], valuesAsOf: dates }),
    /no numeric values|invalid market value/);
});