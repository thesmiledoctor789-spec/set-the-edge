import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import pg from "pg";
import {
  CopyRankingSetBody, CreateRankingSetBody, GetRankingSetResponse, ListRankingSetsResponse,
  RemoveRankingSetQueryParams, SaveRankingSetOrderBody, SaveRankingSetOrderResponse,
  UpdateRankingSetBody, UpdateRankingSetResponse,
} from "@workspace/api-zod";
import { RankingSetError, RankingSetsService } from "../src/lib/rankingSets";
import { createRankingSetsRouter } from "../src/routes/rankingSets";
import { getRankingsBaseline } from "../src/lib/rankings";

const context = { name: "My draft", season: 2026, mode: "DRAFT", scoringFormat: "PPR" };
const isStatus = (status: number) => (error: unknown) => error instanceof RankingSetError && error.status === status;

test("isolated real PostgreSQL ranking persistence, constraints, authorization and concurrency", { skip: !process.env.DATABASE_URL }, async t => {
  const schema = `ranking_sets_test_${randomUUID().replaceAll("-", "")}`;
  assert.match(schema, /^ranking_sets_test_[a-f0-9]{32}$/);
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  // The injected Pool fixes search_path for EVERY connection, including concurrent ones.
  // No public fallback and no application Pool writes, fixture inserts or DDL.
  const database = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 5 });
  const service = new RankingSetsService(database);
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await database.query(`
      CREATE TABLE users(clerk_user_id text PRIMARY KEY);
      CREATE TABLE canonical_players(id text PRIMARY KEY,display_name text NOT NULL,position text,nfl_team text,is_active boolean NOT NULL);
      CREATE TABLE player_provider_ids(id text PRIMARY KEY,provider text,provider_player_id text,canonical_player_id text REFERENCES canonical_players(id),is_active boolean);
      CREATE TABLE market_value_snapshots(id text PRIMARY KEY,provider text,provider_version text,season integer,context jsonb,retrieved_at timestamptz,last_observed_at timestamptz);
      CREATE TABLE market_value_snapshot_players(id text PRIMARY KEY,snapshot_id text REFERENCES market_value_snapshots(id),canonical_player_id text REFERENCES canonical_players(id),provider_player_id text,market_value numeric,resolution_status text,resolution_metadata jsonb,raw_metadata jsonb);
      CREATE TABLE global_market_snapshots(id text PRIMARY KEY,values_as_of jsonb,retrieved_at timestamptz);
      CREATE TABLE global_market_state(key text PRIMARY KEY,snapshot_id text);
      CREATE TABLE global_market_players(snapshot_id text,provider_player_id text,values jsonb,raw_metadata jsonb);
      CREATE TABLE power_rankings_fixture(id text PRIMARY KEY,payload jsonb);
      INSERT INTO users VALUES('owner-a'),('owner-b');
      INSERT INTO canonical_players VALUES
        ('a','Alpha','RB','BUF',true),('b','Beta','WR','KC',true),('c','Gamma','QB',null,true),
        ('d','Delta','TE','NYJ',true),('k','Kicker','K','KC',true),('def','Defense','DEF',null,true),
        ('inactive','Inactive','RB',null,false);
      INSERT INTO player_provider_ids SELECT id,'sleeper',id,id,true FROM canonical_players;
      INSERT INTO market_value_snapshots VALUES('baseline-1','statsguy','market-value-context-v2',2026,
        '{"version":"market-value-context-v2","season":2026,"format":"non_sf_redraft","isDynasty":false,"providerValueAsOf":"2026-09-01T12:00:00Z"}',now(),now());
      INSERT INTO market_value_snapshot_players SELECT id,'baseline-1',id,id,
        CASE id WHEN 'a' THEN 40 WHEN 'b' THEN 50 ELSE NULL END,'RESOLVED','{}','{}' FROM canonical_players;
      INSERT INTO power_rankings_fixture VALUES('sentinel','{"unchanged":true}');
    `);
    const migration = await readFile(new URL("../../../lib/db/migrations/20260923_ranking_sets.sql", import.meta.url), "utf8");
    await database.query(migration);
    await database.query(await readFile(new URL("../../../lib/db/migrations/20260924_ranking_set_tiers.sql", import.meta.url), "utf8"));
    await database.query(await readFile(new URL("../../../lib/db/migrations/20260925_ranking_set_history.sql", import.meta.url), "utf8"));
    await database.query(await readFile(new URL("../../../lib/db/migrations/20260926_ranking_publications.sql", import.meta.url), "utf8"));
    const digest = async () => (await database.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM market_value_snapshots s) AS snapshots,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM market_value_snapshot_players p) AS players,
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM canonical_players c) AS canonical,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM power_rankings_fixture p) AS power`)).rows[0];
    let original: Awaited<ReturnType<typeof service.create>>;
    const before = await digest();
    await t.test("on-demand full baseline seed; stable source, canonical IDs, no position/scoring pools", async () => {
      assert.deepEqual(await service.list("owner-a"), { sets: [] });
      const baseline = await getRankingsBaseline({ ...context, mode: "DRAFT", scoringFormat: "PPR", week: null }, database);
      original = await service.create("owner-a", context);
      assert.deepEqual(original.entries.map(e => e.canonicalPlayerId), baseline.players.map(e => e.canonicalPlayerId));
      assert.deepEqual(original.entries.map(e => e.canonicalPlayerId), ["b", "a", "c", "d"]);
      assert.deepEqual(original.entries.map(e => e.rank), [1, 2, 3, 4]);
      assert.equal(original.set.baselineSnapshotId, "baseline-1");
      assert.equal(original.set.sourceAsOf, "2026-09-01T12:00:00.000Z");
      assert.equal(original.set.revision, 1);
      assert.equal("ownerUserId" in original.set, false);
      assert.deepEqual(original.set.tiers?.map(tier => tier.name), ["S", "A", "B", "C", "D"]);
      assert.equal(new Set(original.set.tiers?.map(tier => tier.id)).size, 5);
      for (const e of original.entries) {
        assert.equal(e.tierId, null); assert.equal(e.note, null);
      }
      assert.deepEqual(original.entries.map(e => [e.canonicalPlayerId, e.rank, e.marketRank, e.marketValue, e.valueStatus]), [
        ["b", 1, 1, 50, "PROVIDER_VALUE"],
        ["a", 2, 2, 40, "PROVIDER_VALUE"],
        ["c", 3, 3, null, "MISSING_AS_ZERO"],
        ["d", 4, 4, null, "MISSING_AS_ZERO"],
      ]);
      assert.deepEqual(await digest(), before);
    });
    await t.test("first-time authenticated owner is provisioned atomically, without a body identity", async () => {
      assert.equal((await database.query("SELECT 1 FROM users WHERE clerk_user_id='first-time-owner'")).rowCount, 0);
      await assert.rejects(service.create("first-time-owner", { ...context, season: 2024 }), isStatus(409));
      assert.equal((await database.query("SELECT 1 FROM users WHERE clerk_user_id='first-time-owner'")).rowCount, 0);
      const created = await service.create("first-time-owner", context);
      assert.equal((await database.query("SELECT 1 FROM users WHERE clerk_user_id='first-time-owner'")).rowCount, 1);
      assert.equal((await service.list("first-time-owner")).sets.length, 1);
      await assert.rejects(service.get("owner-a", created.set.id), isStatus(404));
      await service.delete("first-time-owner", created.set.id, 1);
    });
    await t.test("identity INSERT commits before the eligibility snapshot, not invisibly after a row-lock read", async () => {
      // Remove the active mapping, then insert its replacement in an uncommitted
      // importer transaction. The service must wait for that INSERT and subsequently
      // see it, rather than establish an older repeatable-read snapshot first.
      await database.query("DELETE FROM player_provider_ids WHERE id='a'");
      const importer = await database.connect();
      let pending: ReturnType<typeof service.create> | undefined;
      try {
        await importer.query("BEGIN");
        await importer.query("INSERT INTO player_provider_ids VALUES('a-imported','sleeper','a','a',true)");
        pending = service.create("owner-a", { ...context, name: "Concurrent import" });
        // Attach rejection handling immediately while still asserting the outcome below.
        void pending.catch(() => undefined);
        let blocked = false;
        for (let attempt = 0; attempt < 200; attempt++) {
          const locks = await database.query(`SELECT 1 FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
            JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname=$1 AND c.relname='player_provider_ids' AND l.mode='ShareLock' AND NOT l.granted`, [schema]);
          if (locks.rowCount) { blocked = true; break; }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(blocked, true, "service must take a table SHARE lock before reading its baseline");
        await importer.query("COMMIT");
        const created = await pending;
        assert.ok(created.entries.some(entry => entry.canonicalPlayerId === "a"), "snapshot must include the committed identity insertion");
        await service.delete("owner-a", created.set.id, 1);
      } finally {
        await importer.query("ROLLBACK");
        importer.release();
        if (pending) await pending.catch(() => undefined);
        await database.query("DELETE FROM player_provider_ids WHERE id='a-imported'");
        await database.query("INSERT INTO player_provider_ids VALUES('a','sleeper','a','a',true)");
      }
    });
    await t.test("every operation is private; nonowners see 404 and lists exclude other users", async () => {
      const id = original.set.id;
      assert.deepEqual(await service.list("owner-b"), { sets: [] });
      for (const run of [
        () => service.get("owner-b", id),
        () => service.update("owner-b", id, { expectedRevision: 1, name: "attack" }),
        () => service.copy("owner-b", id, { expectedRevision: 1, name: "attack" }),
        () => service.order("owner-b", id, { expectedRevision: 1, canonicalPlayerIds: ["b", "a", "c", "d"] }),
        () => service.delete("owner-b", id, 1),
        () => service.get("owner-a", "missing"),
      ]) await assert.rejects(run, isStatus(404));
    });
    await t.test("database FK, uniqueness, rank, name, mode, season, revision and week constraints", async () => {
      const id = original.set.id;
      for (const [sql, values, code] of [
        ["INSERT INTO ranking_set_entries VALUES($1,'a',5,null,null)", [id], "23505"],
        ["INSERT INTO ranking_set_entries VALUES($1,'k',1,null,null)", [id], "23505"],
        ["INSERT INTO ranking_set_entries VALUES($1,'missing',5,null,null)", [id], "23503"],
        ["INSERT INTO ranking_set_entries VALUES($1,'k',0,null,null)", [id], "23514"],
        ["UPDATE ranking_sets SET owner_user_id='missing' WHERE id=$1", [id], "23503"],
        ["UPDATE ranking_sets SET baseline_snapshot_id='missing' WHERE id=$1", [id], "23503"],
        ["DELETE FROM market_value_snapshots WHERE id='baseline-1'", [], "23503"],
        ["DELETE FROM canonical_players WHERE id='a'", [], "23503"],
        ...["name=' '", "season=1999", "revision=0", "mode='NOPE'", "scoring_format='NOPE'", "week=3", "mode='WEEKLY',week=null", "mode='WEEKLY',week=19"].map(set => [`UPDATE ranking_sets SET ${set} WHERE id=$1`, [id], "23514"]),
      ] as [string, unknown[], string][]) {
        await assert.rejects(database.query(sql, values), (error: unknown) => (error as { code: string }).code === code);
      }
    });
    await t.test("copy/order preserve reserved tiers and private notes, independent metadata/context, revision races", async () => {
      // Simulate a pre-tier-configuration set: existing null configuration and
      // assignments must be copied and reordered without implicit migration.
      await database.query("UPDATE ranking_sets SET tiers=NULL WHERE id=$1", [original.set.id]);
      await database.query("UPDATE ranking_set_entries SET tier_id='tier-1',note='private' WHERE ranking_set_id=$1 AND canonical_player_id='a'", [original.set.id]);
      const copy = await service.copy("owner-a", original.set.id, { expectedRevision: 1, name: "Weekly copy", mode: "WEEKLY", week: 3, scoringFormat: "HALF_PPR" });
      assert.notEqual(copy.set.id, original.set.id);
      assert.equal(copy.set.revision, 1);
      assert.equal(copy.set.week, 3);
      assert.equal(copy.set.scoringFormat, "HALF_PPR");
      assert.equal(copy.entries.find(e => e.canonicalPlayerId === "a")?.note, "private");
      const ids = copy.entries.map(e => e.canonicalPlayerId).reverse();
      const races = await Promise.allSettled([
        service.order("owner-a", copy.set.id, { expectedRevision: 1, canonicalPlayerIds: ids }),
        service.update("owner-a", copy.set.id, { expectedRevision: 1, name: "racer" }),
      ]);
      assert.equal(races.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(races.filter(r => r.status === "rejected" && isStatus(409)(r.reason)).length, 1);
      let current = await service.get("owner-a", copy.set.id);
      current = await service.order("owner-a", copy.set.id, { expectedRevision: current.set.revision, canonicalPlayerIds: ids });
      assert.deepEqual(current.entries.map(e => e.canonicalPlayerId), ids);
      assert.deepEqual(
        Object.fromEntries(current.entries.map(e => [e.canonicalPlayerId, [e.marketValue, e.valueStatus]])),
        { a: [40, "PROVIDER_VALUE"], b: [50, "PROVIDER_VALUE"], c: [null, "MISSING_AS_ZERO"], d: [null, "MISSING_AS_ZERO"] },
      );
      assert.equal(current.entries.find(e => e.canonicalPlayerId === "a")?.tierId, "tier-1");
      assert.equal(current.entries.find(e => e.canonicalPlayerId === "a")?.note, "private");
      assert.deepEqual((await service.get("owner-a", original.set.id)).entries.map(e => e.canonicalPlayerId), ["b", "a", "c", "d"]);
      const ros = await service.update("owner-a", copy.set.id, { expectedRevision: current.set.revision, mode: "REST_OF_SEASON", scoringFormat: "STANDARD", season: 2027 });
      assert.equal(ros.set.week, null); assert.equal(ros.set.season, 2027); assert.equal(ros.set.scoringFormat, "STANDARD");
      assert.equal(ros.set.baselineSnapshotId, "baseline-1");
      await assert.rejects(service.delete("owner-a", copy.set.id, 1), isStatus(409));
      await service.delete("owner-a", copy.set.id, ros.set.revision);
      assert.equal((await database.query("SELECT * FROM ranking_set_entries WHERE ranking_set_id=$1", [copy.set.id])).rowCount, 0);
      await assert.rejects(service.get("owner-a", copy.set.id), isStatus(404));
      assert.deepEqual(await digest(), before);
    });
    await t.test("invalid permutations fail, while changed provider eligibility never discards saved rows or blocks draft edits", async () => {
      for (const ids of [["a"], ["a", "a", "c", "d"], ["b", "a", "c", "k"], ["b", "a", "c", "def"], ["b", "a", "c", "invalid"]]) {
        await assert.rejects(service.order("owner-a", original.set.id, { expectedRevision: 1, canonicalPlayerIds: ids }), isStatus(400));
      }
      await assert.rejects(service.create("owner-a", { ...context, season: 2025 }), isStatus(409));
      for (const change of ["is_active=false", "position='K'", "position=NULL"]) {
        await database.query(`UPDATE canonical_players SET ${change} WHERE id='a'`);
        const stale = await service.get("owner-a", original.set.id);
        assert.equal(stale.entries.length, 4);
        assert.deepEqual(
          [stale.entries.find(e => e.canonicalPlayerId === "a")?.marketRank, stale.entries.find(e => e.canonicalPlayerId === "a")?.marketValue, stale.entries.find(e => e.canonicalPlayerId === "a")?.valueStatus],
          [null, null, "UNAVAILABLE"],
        );
        if (change === "position=NULL") assert.equal(stale.entries.find(e => e.canonicalPlayerId === "a")?.position, null);
        const copied = await service.copy("owner-a", original.set.id, { expectedRevision: 1, name: "Retained stale rows" });
        assert.equal(copied.entries.length, 4);
        await service.order("owner-a", copied.set.id, { expectedRevision: 1, canonicalPlayerIds: ["b", "a", "c", "d"] });
        const renamed = await service.update("owner-a", copied.set.id, { expectedRevision: 2, name: "Saved despite unavailable market" });
        assert.equal(renamed.entries.length, 4);
        await service.delete("owner-a", copied.set.id, 3);
        assert.equal((await service.get("owner-a", original.set.id)).set.revision, 1);
        await database.query("UPDATE canonical_players SET is_active=true,position='RB' WHERE id='a'");
      }
      await database.query("UPDATE player_provider_ids SET is_active=false WHERE id='a'");
      const unmappedCopy = await service.copy("owner-a", original.set.id, { expectedRevision: 1, name: "Retained unmapped" });
      assert.equal(unmappedCopy.entries.length, 4);
      await service.delete("owner-a", unmappedCopy.set.id, 1);
      await database.query("UPDATE player_provider_ids SET is_active=true WHERE id='a'");
      await database.query("UPDATE market_value_snapshot_players SET market_value=-1 WHERE id='a'");
      const invalidValueCopy = await service.copy("owner-a", original.set.id, { expectedRevision: 1, name: "Retained invalid-value evidence" });
      assert.equal(invalidValueCopy.entries.length, 4);
      await service.delete("owner-a", invalidValueCopy.set.id, 1);
      await database.query("UPDATE market_value_snapshot_players SET market_value=40 WHERE id='a'");
      await database.query("UPDATE player_provider_ids SET canonical_player_id='b' WHERE id='a'");
      const ambiguousCopy = await service.copy("owner-a", original.set.id, { expectedRevision: 1, name: "Retained ambiguous" });
      const ambiguousSaved = await service.order("owner-a", ambiguousCopy.set.id, { expectedRevision: 1, canonicalPlayerIds: ["b", "a", "c", "d"] });
      assert.equal(ambiguousSaved.entries.length, 4);
      await service.delete("owner-a", ambiguousCopy.set.id, 2);
      await database.query("UPDATE player_provider_ids SET canonical_player_id='a' WHERE id='a'");
      assert.deepEqual(await digest(), before);
    });
    await t.test("atomic tier persistence, legacy boundary slots, copy isolation, conflicts and rollback", async () => {
      let current = await service.create("owner-a", { ...context, name: "Tier fixture" });
      const id = current.set.id;
      assert.deepEqual(current.set.tiers?.map(tier => tier.name), ["S", "A", "B", "C", "D"]);
      assert.ok(current.entries.every(entry => entry.tierId === null));
      assert.deepEqual((await service.get("owner-a", id)).set.tiers, current.set.tiers);
      const canonicalPlayerIds = ["b", "a", "c", "d"];
      const tiers = [{ id: "s", name: " Elite " }, { id: "a", name: "Flex" }, { id: "empty", name: "Empty" }];
      const tierAssignments = canonicalPlayerIds.map((canonicalPlayerId, i) => ({ canonicalPlayerId, tierId: i < 2 ? "s" : i === 2 ? "a" : null }));
      const full = { expectedRevision: 1, canonicalPlayerIds, tiers, tierAssignments };
      for (const body of [
        { expectedRevision: 1, canonicalPlayerIds, tiers },
        { expectedRevision: 1, canonicalPlayerIds, tierAssignments },
        { ...full, tiers: null },
        { ...full, tiers: [tiers[0], tiers[0]] },
        { ...full, tiers: [{ id: "s", name: " " }] },
        { ...full, tierAssignments: tierAssignments.slice(1) },
        { ...full, tierAssignments: tierAssignments.map(e => ({ ...e, tierId: "missing" })) },
        { ...full, canonicalPlayerIds: ["b", "c", "a", "d"] },
        { ...full, canonicalPlayerIds: ["b", "a", "d", "c"] },
      ]) {
        await assert.rejects(service.order("owner-a", id, body), isStatus(400));
        assert.deepEqual(await service.get("owner-a", id), current);
      }
      await assert.rejects(service.order("owner-b", id, full), isStatus(404));
      current = await service.order("owner-a", id, full);
      assert.deepEqual(current.set.tiers, [{ id: "s", name: "Elite" }, tiers[1], tiers[2]]);
      assert.deepEqual(current.entries.map(e => e.tierId), ["s", "s", "a", null]);
      assert.equal(SaveRankingSetOrderBody.safeParse(full).success, true);
      assert.deepEqual(await service.get("owner-a", id), current);
      assert.deepEqual((await service.list("owner-a")).sets.find(s => s.id === id)?.tiers, current.set.tiers);
      await assert.rejects(service.order("owner-a", id, full), isStatus(409));
      assert.deepEqual(await service.get("owner-a", id), current);
      const copy = await service.copy("owner-a", id, { expectedRevision: 2, name: "Independent tiers" });
      assert.deepEqual(copy.set.tiers, current.set.tiers);
      assert.deepEqual(copy.entries, current.entries);
      current = await service.order("owner-a", id, { expectedRevision: 2, canonicalPlayerIds: ["d", "b", "a", "c"] });
      assert.deepEqual(current.entries.map(e => [e.canonicalPlayerId, e.rank, e.tierId]), [
        ["d", 1, "s"], ["b", 2, "s"], ["a", 3, "a"], ["c", 4, null],
      ]);
      const patched = await service.update("owner-a", id, { expectedRevision: 3, name: "Rename only" });
      assert.deepEqual(patched.set.tiers, current.set.tiers);
      assert.deepEqual(patched.entries, current.entries);
      current = patched;
      // Force a database error AFTER entry updates, proving the entire tier save rolls back.
      await database.query(`CREATE FUNCTION reject_tier_save() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.name = 'Rename only' THEN RAISE EXCEPTION 'intentional rollback'; END IF; RETURN NEW; END $$`);
      await database.query("CREATE TRIGGER reject_tier_save BEFORE UPDATE ON ranking_sets FOR EACH ROW EXECUTE FUNCTION reject_tier_save()");
      try {
        await assert.rejects(service.order("owner-a", id, { ...full, expectedRevision: 4, tiers: [{ id: "s", name: "Changed" }, tiers[1]] }), /intentional rollback/);
        assert.deepEqual(await service.get("owner-a", id), current);
      } finally {
        await database.query("DROP TRIGGER reject_tier_save ON ranking_sets");
        await database.query("DROP FUNCTION reject_tier_save()");
      }
      // Empty initialized configuration must survive GET/copy and never revert to null.
      current = await service.order("owner-a", id, { ...full, expectedRevision: 4, tiers: [], tierAssignments: tierAssignments.map(e => ({ ...e, tierId: null })) });
      assert.deepEqual(current.set.tiers, []);
      assert.deepEqual((await service.get("owner-a", id)).set.tiers, []);
      assert.deepEqual((await service.get("owner-a", copy.set.id)).set.tiers, copy.set.tiers);
      assert.deepEqual((await service.get("owner-a", copy.set.id)).entries, copy.entries);
      const reordered = await service.order("owner-a", copy.set.id, {
        expectedRevision: 1,
        canonicalPlayerIds: ["c", "a", "b", "d"],
        tiers: [{ id: "a", name: "First now" }, { id: "s", name: "Second now" }],
        tierAssignments: [{ canonicalPlayerId: "c", tierId: "a" }, { canonicalPlayerId: "a", tierId: "a" },
          { canonicalPlayerId: "b", tierId: "s" }, { canonicalPlayerId: "d", tierId: null }],
      });
      assert.deepEqual(reordered.entries.map(e => [e.canonicalPlayerId, e.rank, e.tierId]), [
        ["c", 1, "a"], ["a", 2, "a"], ["b", 3, "s"], ["d", 4, null],
      ]);
      assert.deepEqual(await service.get("owner-a", copy.set.id), reordered);
      assert.deepEqual(await service.get("owner-a", id), current);
      assert.deepEqual(await digest(), before);
      await service.delete("owner-a", id, current.set.revision);
      await service.delete("owner-a", copy.set.id, reordered.set.revision);
    });
    await t.test("new market snapshots never overwrite saved ordering or baseline reference", async () => {
      await database.query(`INSERT INTO market_value_snapshots SELECT 'baseline-2',provider,provider_version,season,
        jsonb_set(context,'{providerValueAsOf}','"2026-09-02T12:00:00Z"'),now(),now() FROM market_value_snapshots WHERE id='baseline-1'`);
      await database.query(`INSERT INTO market_value_snapshot_players SELECT id||'-new','baseline-2',canonical_player_id,provider_player_id,
        CASE canonical_player_id WHEN 'a' THEN 100 ELSE 1 END,resolution_status,resolution_metadata,raw_metadata FROM market_value_snapshot_players WHERE snapshot_id='baseline-1'`);
      const fresh = await service.create("owner-a", { ...context, name: "Fresh" });
      assert.equal(fresh.set.baselineSnapshotId, "baseline-2");
      assert.equal(fresh.entries[0].canonicalPlayerId, "a");
      assert.equal(fresh.entries[0].marketValue, 100);
      const saved = await service.get("owner-a", original.set.id);
      assert.equal(saved.set.baselineSnapshotId, "baseline-1");
      assert.equal(saved.entries[0].canonicalPlayerId, "b");
      assert.equal(saved.set.sourceAsOf, original.set.sourceAsOf);
      assert.deepEqual(saved.entries.map(entry => [entry.canonicalPlayerId, entry.marketValue]), [
        ["b", 1], ["a", 100], ["c", 1], ["d", 1],
      ]);
    });
    await t.test("real API auth, CRUD, errors, safe responses and owner identity", async () => {
      const app = express();
      app.use(express.json());
      app.use("/api/rankings/sets", createRankingSetsRouter({
        service,
        // Test-only auth injection; production router uses existing Clerk getAuth.
        getAuthenticatedUserId: req => req.headers["x-test-owner"] as string | undefined,
        requireCustomRankings: (_req, _res, next) => next(),
      }));
      const server = createServer(app);
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      try {
        const address = server.address();
        assert.ok(address && typeof address !== "string");
        const base = `http://127.0.0.1:${address.port}/api/rankings/sets`;
        const request = (method: string, path: string, body?: unknown, owner = "owner-a") =>
          fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...(owner ? { "x-test-owner": owner } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
        for (const [method, path] of [["GET", ""], ["POST", ""], ["GET", "/any"], ["PATCH", "/any"], ["PUT", "/any/order"], ["POST", "/any/copy"], ["DELETE", "/any?expectedRevision=1"]]) {
          assert.equal((await request(method, path, undefined, "")).status, 401);
        }
        assert.equal((await request("POST", "", { ...context, ownerUserId: "spoof" })).status, 400);
        assert.equal((await request("POST", "", { ...context, mode: "WEEKLY" })).status, 400);
        assert.equal((await request("POST", "", { ...context, season: 2024 })).status, 409);
        const createBody = { ...context, mode: "WEEKLY", week: 18, scoringFormat: "STANDARD" };
        assert.equal(CreateRankingSetBody.safeParse(createBody).success, true);
        const createdResponse = await request("POST", "", createBody, "owner-b");
        assert.equal(createdResponse.status, 201);
        const created = await createdResponse.json();
        // Orval's generated date-time response fields are native Date schemas.
        // Explicit transport hydration verifies that generated convention while
        // retaining raw ISO strings in every actual API response.
        const hydratedDetail = (detail: typeof created) => ({
          ...detail, set: { ...detail.set, createdAt: new Date(detail.set.createdAt), updatedAt: new Date(detail.set.updatedAt) },
        });
        assert.equal(GetRankingSetResponse.safeParse(hydratedDetail(created)).success, true);
        assert.equal(created.set.week, 18);
        assert.equal("ownerUserId" in created.set, false);
        const path = `/${created.set.id}`;
        for (const [method, suffix, body] of [
          ["GET", "", undefined], ["PATCH", "", { expectedRevision: 1, name: "bad" }],
          ["POST", "/copy", { expectedRevision: 1, name: "bad" }],
          ["PUT", "/order", { expectedRevision: 1, canonicalPlayerIds: ["a", "b", "c", "d"] }],
          ["DELETE", "?expectedRevision=1", undefined],
        ] as [string, string, unknown][]) assert.equal((await request(method, path + suffix, body)).status, 404);
        assert.equal((await request("GET", path, undefined, "owner-b")).status, 200);
        const patchBody = { expectedRevision: 1, name: "Renamed" };
        assert.equal(UpdateRankingSetBody.safeParse(patchBody).success, true);
        const patched = await request("PATCH", path, patchBody, "owner-b");
        assert.equal(patched.status, 200);
        assert.equal(UpdateRankingSetResponse.safeParse(hydratedDetail(await patched.json())).success, true);
        assert.equal((await request("PATCH", path, { expectedRevision: 1, name: "Stale" }, "owner-b")).status, 409);
        const orderBody = { expectedRevision: 2, canonicalPlayerIds: ["d", "c", "b", "a"] };
        assert.equal(SaveRankingSetOrderBody.safeParse(orderBody).success, true);
        const reordered = await request("PUT", path + "/order", orderBody, "owner-b");
        assert.equal(reordered.status, 200);
        assert.equal(SaveRankingSetOrderResponse.safeParse(hydratedDetail(await reordered.json())).success, true);
        const copyBody = { expectedRevision: 3, name: "Copy" };
        assert.equal(CopyRankingSetBody.safeParse(copyBody).success, true);
        const copied = await request("POST", path + "/copy", copyBody, "owner-b");
        assert.equal(copied.status, 201);
        const copyResponse = await copied.json();
        assert.equal(GetRankingSetResponse.safeParse(hydratedDetail(copyResponse)).success, true);
        assert.equal(copyResponse.set.mode, "WEEKLY");
        assert.equal(copyResponse.set.week, 18);
        assert.equal((await request("DELETE", path, undefined, "owner-b")).status, 400);
        assert.equal((await request("DELETE", path + "?expectedRevision=1", undefined, "owner-b")).status, 409);
        assert.equal(RemoveRankingSetQueryParams.safeParse({ expectedRevision: 3 }).success, true);
        assert.equal((await request("DELETE", path + "?expectedRevision=3", undefined, "owner-b")).status, 204);
        assert.equal((await request("GET", path, undefined, "owner-b")).status, 404);
        const listed = await request("GET", "", undefined, "owner-b");
        assert.equal(listed.status, 200);
        const listResponse = await listed.json();
        assert.equal(ListRankingSetsResponse.safeParse({
          sets: listResponse.sets.map((set: typeof created.set) => hydratedDetail({ set }).set),
        }).success, true);
      } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
    });
  } finally {
    await database.end();
    // Only this test's UUID schema can ever be dropped.
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});