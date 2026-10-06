import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { RankingSetError, RankingSetsService } from "../src/lib/rankingSets";
import { createRankingHistoryService } from "../src/lib/rankingHistory";
import { buildRankingsBaseline } from "../src/lib/rankingsBaseline";

const isStatus = (status: number) => (error: unknown) => error instanceof RankingSetError && error.status === status;

test("isolated PostgreSQL immutable publications, append-only drafts and revision-safe restore", { skip: !process.env.DATABASE_URL }, async t => {
  const schema = `ranking_history_test_${randomUUID().replaceAll("-", "")}`;
  assert.match(schema, /^ranking_history_test_[a-f0-9]{32}$/);
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const database = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 8 });
  let now = new Date("2026-09-24T09:00:00Z");
  const history = createRankingHistoryService({ database, now: () => new Date(now) });
  const query = { name: "My rankings", season: 2026, mode: "DRAFT" as const, scoringFormat: "PPR" as const, week: null };
  const makeBaseline = (ids: string[]) => buildRankingsBaseline({
    query,
    snapshot: {
      id: "market-1", provider: "statsguy", provider_version: "market-value-context-v2", season: 2026,
      context: { version: "market-value-context-v2", season: 2026, format: "non_sf_redraft", isDynasty: false, providerValueAsOf: now.toISOString() },
      retrieved_at: now, last_observed_at: now,
    },
    canonicalPlayers: ids.map(id => ({ id, display_name: id.toUpperCase(), position: "RB", nfl_team: "BUF", is_active: true })),
    identities: ids.map(id => ({ canonical_player_id: id, provider_player_id: id })),
    rows: ids.map(id => ({ canonical_player_id: id, provider_player_id: id, market_value: 50, resolution_status: "RESOLVED", resolution_metadata: {}, raw_metadata: {} })),
  });
  let baseline = makeBaseline(["a", "b"]);
  const service = new RankingSetsService(database, { baseline: async () => baseline, bootstrap: async () => [] });
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await database.query(`
      CREATE TABLE users(clerk_user_id text PRIMARY KEY);
      CREATE TABLE canonical_players(id text PRIMARY KEY,display_name text NOT NULL,position text,nfl_team text,is_active boolean NOT NULL);
      CREATE TABLE player_provider_ids(id text PRIMARY KEY,provider text,provider_player_id text,canonical_player_id text REFERENCES canonical_players(id),is_active boolean);
      CREATE TABLE market_value_snapshots(id text PRIMARY KEY,season integer,context jsonb);
      INSERT INTO users VALUES('owner'),('other');
      INSERT INTO canonical_players VALUES
        ('a','Alpha','RB','BUF',true),('b','Beta','RB','BUF',true),
        ('c','New market player','RB','BUF',true),('d','Manual player','WR','KC',true),
        ('ambiguous','Ambiguous player','WR','KC',true),('unresolved','No provider','WR','KC',true);
      INSERT INTO player_provider_ids VALUES
        ('a','sleeper','a','a',true),('b','sleeper','b','b',true),
        ('c','sleeper','c','c',true),('d','sleeper','d','d',true),
        ('amb1','sleeper','amb1','ambiguous',true),('amb2','sleeper','amb2','ambiguous',true);
      INSERT INTO market_value_snapshots VALUES('market-1',2026,'{"providerValueAsOf":"2026-09-24T09:00:00Z"}');
    `);
    for (const file of ["20260923_ranking_sets.sql", "20260924_ranking_set_tiers.sql", "20260925_ranking_set_history.sql", "20260926_ranking_publications.sql"]) {
      await database.query(await readFile(new URL(`../../../lib/db/migrations/${file}`, import.meta.url), "utf8"));
    }
    const created = await service.create("owner", query);
    const id = created.set.id;
    const count = async () => (await database.query("SELECT count(*)::int count FROM ranking_publications WHERE ranking_set_id=$1", [id])).rows[0].count;
    let first = "";
    await t.test("create/list/detail, no implicit history, explicit publication freezes notes and unused tiers", async () => {
      assert.equal(created.set.revision, 1);
      assert.deepEqual(created.entries.map(e => e.canonicalPlayerId), ["a", "b"]);
      assert.equal((await service.list("owner")).sets.length, 1);
      assert.deepEqual(await service.list("other"), { sets: [] });
      assert.deepEqual((await history.listPublications("owner", id)).publications, []);
      assert.equal((await history.getRankingPublicationStatus("owner", id)).status, "NO_PUBLICATION");
      await database.query("UPDATE ranking_set_entries SET note='saved thought' WHERE ranking_set_id=$1 AND canonical_player_id='a'", [id]);
      const publication = await history.publishRankingSet("owner", id, 1);
      first = publication.snapshotId;
      assert.equal(publication.status, "created");
      assert.equal(await count(), 1);
      const detail = await history.getPublication("owner", id, first);
      assert.deepEqual(detail.tiers, created.set.tiers, "unused tiers are frozen too");
      assert.equal(detail.entries[0].note, "saved thought");
      assert.equal(detail.publication.playerCount, 2);
      assert.equal((await history.getRankingPublicationStatus("owner", id)).status, "PUBLISHED_TODAY");
      await assert.rejects(service.delete("owner", id, 1), isStatus(409));
    });
    await t.test("same-day changed content creates a distinct immutable snapshot; retries deduplicate concurrently", async () => {
      const before = await history.getPublication("owner", id, first);
      await service.order("owner", id, { expectedRevision: 1, canonicalPlayerIds: ["b", "a"] });
      now = new Date("2026-09-24T10:00:00Z");
      const publications = await Promise.all([
        history.publishRankingSet("owner", id, 2), history.publishRankingSet("owner", id, 2), history.publishRankingSet("owner", id, 2),
      ]);
      assert.deepEqual(publications.map(p => p.status).sort(), ["created", "unchanged", "unchanged"]);
      assert.equal(new Set(publications.map(p => p.snapshotId)).size, 1);
      assert.notEqual(publications[0].snapshotId, first);
      assert.equal(await count(), 2);
      assert.deepEqual(await history.getPublication("owner", id, first), before);
      await assert.rejects(service.delete("owner", id, 2), isStatus(409));
      assert.deepEqual(await history.getPublication("owner", id, first), before,
        "application deletion attempts cannot erase or mutate a publication");
      const listed = await history.listPublications("owner", id);
      assert.equal(listed.publications.length, 2);
      const movement = await history.getRankingPlayerHistory("owner", id, "a");
      assert.deepEqual(movement.history.map(p => [p.overallRank, p.overallMovement]), [[1, null], [2, -1]]);
    });
    await t.test("manual add requires canonical confirmation, unique Sleeper identity and live revision", async () => {
      await assert.rejects(service.addPlayer("owner", id, { expectedRevision: 2, name: "Manual player", position: "WR" }), isStatus(400));
      await assert.rejects(service.addPlayer("owner", id, { expectedRevision: 2, canonicalPlayerId: "ambiguous" }), isStatus(409));
      await assert.rejects(service.addPlayer("owner", id, { expectedRevision: 2, canonicalPlayerId: "unresolved" }), isStatus(409));
      await assert.rejects(service.addPlayer("owner", id, { expectedRevision: 2, canonicalPlayerId: "missing" }), isStatus(404));
      const added = await service.addPlayer("owner", id, { expectedRevision: 2, canonicalPlayerId: "d" });
      assert.equal(added.set.revision, 3);
      assert.deepEqual(added.entries.map(e => e.canonicalPlayerId), ["b", "a", "d"]);
      await assert.rejects(service.addPlayer("owner", id, { expectedRevision: 3, canonicalPlayerId: "d" }), isStatus(409));
      await database.query("UPDATE ranking_set_entries SET note='manual note' WHERE ranking_set_id=$1 AND canonical_player_id='d'", [id]);
    });
    await t.test("market append retains all order/notes/tiers; repeat reads are idempotent", async () => {
      const before = await service.get("owner", id);
      baseline = makeBaseline(["a", "b", "c"]);
      const refreshed = await service.get("owner", id);
      assert.equal(refreshed.set.revision, before.set.revision + 1);
      assert.deepEqual(refreshed.entries.slice(0, 3).map(e => [e.canonicalPlayerId, e.rank, e.tierId, e.note]),
        before.entries.map(e => [e.canonicalPlayerId, e.rank, e.tierId, e.note]));
      assert.equal(refreshed.entries.at(-1)?.canonicalPlayerId, "c");
      assert.equal(refreshed.entries.at(-1)?.tierId, null);
      assert.deepEqual(refreshed.set.tiers, before.set.tiers);
      assert.deepEqual(await service.get("owner", id), refreshed);
      assert.equal(await count(), 2, "append is not publication");
    });
    await t.test("restore historical rows first, retain current-only notes at tail, never publish or delete", async () => {
      const restored = await service.restore("owner", id, first, { expectedRevision: 4 });
      assert.equal(restored.set.revision, 5);
      assert.deepEqual(restored.entries.map(e => [e.canonicalPlayerId, e.rank, e.note]), [
        ["a", 1, "saved thought"], ["b", 2, null], ["d", 3, "manual note"], ["c", 4, null],
      ]);
      assert.deepEqual(restored.set.tiers, created.set.tiers);
      assert.equal(await count(), 2);
      await assert.rejects(service.restore("owner", id, first, { expectedRevision: 4 }), isStatus(409));
      await assert.rejects(service.restore("owner", id, "missing", { expectedRevision: 5 }), isStatus(404));
      await assert.rejects(service.restore("owner", id, first, { expectedRevision: 5, ownerUserId: "spoof" }), isStatus(400));
      const results = await Promise.allSettled([
        service.restore("owner", id, first, { expectedRevision: 5 }),
        service.order("owner", id, { expectedRevision: 5, canonicalPlayerIds: ["c", "d", "b", "a"] }),
      ]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      const rejected = results.find(r => r.status === "rejected");
      assert.ok(rejected?.status === "rejected" && isStatus(409)(rejected.reason));
      assert.equal((await service.get("owner", id)).set.revision, 6);
    });
    await t.test("restore rolls back all working rows and revision on failure", async () => {
      const before = await service.get("owner", id);
      await database.query(`CREATE FUNCTION reject_restore() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'intentional restore rollback'; END $$;
        CREATE TRIGGER reject_restore BEFORE INSERT ON ranking_set_entries FOR EACH ROW EXECUTE FUNCTION reject_restore()`);
      try { await assert.rejects(service.restore("owner", id, first, { expectedRevision: 6 }), /intentional restore rollback/); }
      finally { await database.query("DROP TRIGGER reject_restore ON ranking_set_entries; DROP FUNCTION reject_restore()"); }
      assert.deepEqual(await service.get("owner", id), before);
      assert.equal(await count(), 2);
    });
    await t.test("unavailable provider or loss of market eligibility never removes saved players or blocks saves", async () => {
      const before = await service.get("owner", id);
      baseline = buildRankingsBaseline({ query, snapshot: null, canonicalPlayers: [], rows: [] });
      const unavailable = await service.get("owner", id);
      assert.equal(unavailable.set.revision, before.set.revision);
      assert.deepEqual(unavailable.entries.map(e => [e.canonicalPlayerId, e.rank, e.tierId, e.note]),
        before.entries.map(e => [e.canonicalPlayerId, e.rank, e.tierId, e.note]));
      assert.ok(unavailable.entries.every(e => e.valueStatus === "UNAVAILABLE"));
      const saved = await service.order("owner", id, { expectedRevision: 6, canonicalPlayerIds: unavailable.entries.map(e => e.canonicalPlayerId) });
      assert.equal(saved.set.revision, 7);
      baseline = makeBaseline(["a"]);
      assert.equal((await service.get("owner", id)).entries.length, 4);
    });
    await t.test("legacy publications remain readable/restorable without fabricating absent notes or unused tiers", async () => {
      await database.query(`INSERT INTO ranking_set_history(id,ranking_set_id,publication_date,published_at,source_revision,content_hash)
        VALUES('legacy',$1,'2026-09-23','2026-09-23T09:00:00Z',1,repeat('a',64));
      `, [id]);
      await database.query(`INSERT INTO ranking_set_history_entries(history_snapshot_id,canonical_player_id,overall_rank,positional_rank,tier_id,tier_name,tier_color,tier_order)
        VALUES('legacy','b',1,1,'old-tier','Historical name','#ef4444',0)`);
      assert.equal((await history.listPublications("owner", id)).publications.length, 3);
      const legacy = await history.getPublication("owner", id, "legacy");
      assert.deepEqual(legacy.tiers, [{ id: "old-tier", name: "Historical name" }]);
      const beforeLegacy = await history.getPublication("owner", id, "legacy");
      await assert.rejects(service.delete("owner", id, 7), isStatus(409));
      assert.deepEqual(await history.getPublication("owner", id, "legacy"), beforeLegacy);
      const restored = await service.restore("owner", id, "legacy", { expectedRevision: 7 });
      assert.equal(restored.entries[0].canonicalPlayerId, "b");
      assert.equal(restored.entries.length, 4);
      assert.equal((await database.query("SELECT count(*)::int count FROM ranking_set_history")).rows[0].count, 1);
    });
    await t.test("all publication/read/restore/add operations are owner-scoped and missing snapshots are 404", async () => {
      for (const operation of [
        () => history.publishRankingSet("other", id),
        () => history.listPublications("other", id),
        () => history.getPublication("other", id, first),
        () => history.getRankingPlayerHistory("other", id, "a"),
        () => service.restore("other", id, first, { expectedRevision: 8 }),
        () => service.addPlayer("other", id, { expectedRevision: 8, canonicalPlayerId: "d" }),
        () => service.candidates("other", id, { name: "Manual player", position: "WR" }),
        () => history.getPublication("owner", id, "missing"),
      ]) await assert.rejects(operation, isStatus(404));
      await assert.rejects(history.publishRankingSet("owner", id, 1), isStatus(409));
    });
  } finally {
    await database.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
