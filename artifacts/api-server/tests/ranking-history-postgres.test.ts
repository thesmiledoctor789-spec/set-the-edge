import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { RankingSetError } from "../src/lib/rankingSets";
import { createRankingHistoryService } from "../src/lib/rankingHistory";

const is404 = (error: unknown) => error instanceof RankingSetError && error.status === 404;

test("isolated PostgreSQL published ranking history invariants", { skip: !process.env.DATABASE_URL }, async t => {
  const schema = `ranking_history_test_${randomUUID().replaceAll("-", "")}`;
  assert.match(schema, /^ranking_history_test_[a-f0-9]{32}$/);
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const database = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: `-c search_path=${schema}`,
    max: 8,
  });
  let now = new Date("2026-09-24T09:00:00.000Z");
  let nextId = 0;
  const service = createRankingHistoryService({
    database,
    now: () => new Date(now),
    createId: () => `history-${++nextId}`,
  });
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await database.query(`
      CREATE TABLE users(clerk_user_id text PRIMARY KEY);
      CREATE TABLE canonical_players(
        id text PRIMARY KEY,display_name text NOT NULL,position text,nfl_team text,is_active boolean NOT NULL
      );
      CREATE TABLE ranking_sets(
        id text PRIMARY KEY,
        owner_user_id text NOT NULL REFERENCES users(clerk_user_id) ON DELETE CASCADE,
        revision integer NOT NULL DEFAULT 1,
        tiers jsonb
      );
      CREATE TABLE ranking_set_entries(
        ranking_set_id text NOT NULL REFERENCES ranking_sets(id) ON DELETE CASCADE,
        canonical_player_id text NOT NULL REFERENCES canonical_players(id) ON DELETE RESTRICT,
        rank integer NOT NULL,
        tier_id text,
        note text,
        PRIMARY KEY(ranking_set_id,canonical_player_id),
        UNIQUE(ranking_set_id,rank)
      );
      CREATE TABLE market_values_fixture(id text PRIMARY KEY,value numeric);
      INSERT INTO users VALUES('owner-a'),('owner-b');
      INSERT INTO canonical_players VALUES
        ('a','Alpha','RB','BUF',true),('b','Beta','WR','KC',true),
        ('c','Gamma','RB','NYJ',true),('d','Delta','WR','SEA',true);
      INSERT INTO ranking_sets VALUES
        ('set-a','owner-a',1,'[{"id":"s","name":"S"},{"id":"b","name":"B"}]'),
        ('set-a2','owner-a',1,'[{"id":"s","name":"S"}]'),
        ('set-b','owner-b',1,'[{"id":"s","name":"S"}]');
      INSERT INTO ranking_set_entries VALUES
        ('set-a','a',1,'s',null),('set-a','b',2,null,null),('set-a','c',3,'b',null),
        ('set-a2','a',1,'s',null),('set-a2','d',2,null,null),
        ('set-b','a',1,'s',null),('set-b','b',2,null,null);
      INSERT INTO market_values_fixture VALUES('a',50);
    `);
    const migration = await readFile(new URL("../../../lib/db/migrations/20260925_ranking_set_history.sql", import.meta.url), "utf8");
    await database.query(migration);

    const count = async (setId?: string) => Number((await database.query(
      `SELECT count(*) AS count FROM ranking_set_history${setId ? " WHERE ranking_set_id=$1" : ""}`,
      setId ? [setId] : [],
    )).rows[0].count);

    await t.test("publication status starts owner-scoped with no snapshot and allows publishing", async () => {
      assert.deepEqual(await service.getRankingPublicationStatus("owner-a", "set-a"), {
        rankingSetId: "set-a",
        currentRevision: 1,
        publicationDate: null,
        publishedAt: null,
        sourceRevision: null,
        status: "NO_PUBLICATION",
        canPublish: true,
        timezone: "UTC",
      });
      await assert.rejects(
        service.getRankingPublicationStatus("owner-b", "set-a"),
        is404,
      );
    });

    await t.test("working edits, tier edits and Stats Guy/market changes never create or mutate history", async () => {
      assert.equal(await count(), 0, "existing sets receive no fabricated history");
      await database.query("UPDATE ranking_set_entries SET rank=rank+10 WHERE ranking_set_id='set-a'");
      await database.query(`UPDATE ranking_set_entries SET rank=CASE canonical_player_id
        WHEN 'b' THEN 1 WHEN 'a' THEN 2 ELSE 3 END WHERE ranking_set_id='set-a'`);
      await database.query("UPDATE ranking_set_entries SET rank=rank+10 WHERE ranking_set_id='set-a'");
      await database.query(`UPDATE ranking_set_entries SET rank=CASE canonical_player_id
        WHEN 'a' THEN 1 WHEN 'b' THEN 2 ELSE 3 END WHERE ranking_set_id='set-a'`);
      await database.query("UPDATE ranking_set_entries SET tier_id='b' WHERE ranking_set_id='set-a' AND canonical_player_id='a'");
      await database.query("UPDATE ranking_sets SET tiers='[{\"id\":\"s\",\"name\":\"S\"},{\"id\":\"b\",\"name\":\"B\"}]',revision=revision+1 WHERE id='set-a'");
      await database.query("UPDATE market_values_fixture SET value=99 WHERE id='a'");
      assert.equal(await count(), 0, "drag/order, tier save, autosave and market writes do not publish");
      await database.query("UPDATE ranking_set_entries SET tier_id='s' WHERE ranking_set_id='set-a' AND canonical_player_id='a'");
    });

    let firstSnapshotId = "";
    await t.test("explicit publish creates only canonical snapshot data and records final S after S-B-S", async () => {
      const publication = await service.publishRankingSet("owner-a", "set-a");
      firstSnapshotId = publication.snapshotId;
      assert.deepEqual(publication, {
        snapshotId: "history-1", publicationDate: "2026-09-24",
        publishedAt: "2026-09-24T09:00:00.000Z", sourceRevision: 2, status: "created",
      });
      assert.deepEqual(await service.getRankingPublicationStatus("owner-a", "set-a"), {
        rankingSetId: "set-a",
        currentRevision: 2,
        publicationDate: "2026-09-24",
        publishedAt: "2026-09-24T09:00:00.000Z",
        sourceRevision: 2,
        status: "PUBLISHED_TODAY",
        canPublish: false,
        timezone: "UTC",
      });
      assert.equal(await count("set-a"), 1);
      const columns = (await database.query(`SELECT column_name FROM information_schema.columns
        WHERE table_schema=$1 AND table_name='ranking_set_history_entries' ORDER BY column_name`, [schema])).rows.map(row => row.column_name);
      for (const forbidden of ["display_name", "position", "team", "nfl_team", "market_value", "note"]) {
        assert.equal(columns.includes(forbidden), false);
      }
      const a = (await database.query(`SELECT overall_rank,positional_rank,tier_id,tier_name,tier_color
        FROM ranking_set_history_entries WHERE history_snapshot_id=$1 AND canonical_player_id='a'`, [firstSnapshotId])).rows[0];
      assert.deepEqual(a, { overall_rank: 1, positional_rank: 1, tier_id: "s", tier_name: "S", tier_color: "#ef4444" });
    });

    await t.test("identical same-day publish is a content no-op even after source revision changes", async () => {
      await database.query("UPDATE ranking_sets SET revision=revision+1 WHERE id='set-a'");
      await assert.rejects(
        service.publishRankingSet("owner-a", "set-a", 2),
        (error: unknown) => error instanceof RankingSetError && error.status === 409,
      );
      now = new Date("2026-09-24T10:00:00.000Z");
      const publication = await service.publishRankingSet("owner-a", "set-a");
      assert.equal(publication.status, "unchanged");
      assert.equal(publication.snapshotId, firstSnapshotId);
      assert.equal(publication.sourceRevision, 2);
      assert.equal(publication.publishedAt, "2026-09-24T09:00:00.000Z");
      assert.equal(await count("set-a"), 1);
      assert.equal((await service.getRankingPublicationStatus("owner-a", "set-a")).status, "PUBLISHED_TODAY");
    });

    await t.test("changed same-day publish atomically replaces entries with stable snapshot id", async () => {
      await database.query("UPDATE ranking_set_entries SET rank=rank+10 WHERE ranking_set_id='set-a'");
      await database.query(`UPDATE ranking_set_entries SET rank=CASE canonical_player_id WHEN 'c' THEN 1 WHEN 'a' THEN 2 ELSE 3 END
        WHERE ranking_set_id='set-a'`);
      await database.query("UPDATE ranking_sets SET revision=revision+1 WHERE id='set-a'");
      assert.deepEqual(
        Object.assign({}, await service.getRankingPublicationStatus("owner-a", "set-a"), {
          publishedAt: null,
        }),
        {
          rankingSetId: "set-a",
          currentRevision: 4,
          publicationDate: "2026-09-24",
          publishedAt: null,
          sourceRevision: 2,
          status: "UNPUBLISHED_CHANGES",
          canPublish: true,
          timezone: "UTC",
        },
      );
      now = new Date("2026-09-24T17:00:00.000Z");
      const replaced = await service.publishRankingSet("owner-a", "set-a");
      assert.equal(replaced.status, "replaced");
      assert.equal(replaced.snapshotId, firstSnapshotId);
      assert.equal(await count("set-a"), 1);
      assert.deepEqual((await database.query(`SELECT canonical_player_id,overall_rank,positional_rank
        FROM ranking_set_history_entries WHERE history_snapshot_id=$1 ORDER BY overall_rank`, [firstSnapshotId])).rows, [
        { canonical_player_id: "c", overall_rank: 1, positional_rank: 1 },
        { canonical_player_id: "a", overall_rank: 2, positional_rank: 2 },
        { canonical_player_id: "b", overall_rank: 3, positional_rank: 1 },
      ]);
    });

    await t.test("failed replacement rolls back metadata and entries", async () => {
      const before = (await database.query("SELECT to_jsonb(h) value FROM ranking_set_history h WHERE id=$1", [firstSnapshotId])).rows[0].value;
      const entriesBefore = (await database.query("SELECT to_jsonb(e) value FROM ranking_set_history_entries e WHERE history_snapshot_id=$1 ORDER BY overall_rank", [firstSnapshotId])).rows;
      await database.query(`CREATE FUNCTION reject_history_entry() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'intentional history rollback'; END $$`);
      await database.query("CREATE TRIGGER reject_history_entry BEFORE INSERT ON ranking_set_history_entries FOR EACH ROW EXECUTE FUNCTION reject_history_entry()");
      try {
        await database.query("UPDATE ranking_set_entries SET tier_id=NULL WHERE ranking_set_id='set-a' AND canonical_player_id='a'");
        await assert.rejects(service.publishRankingSet("owner-a", "set-a"), /intentional history rollback/);
      } finally {
        await database.query("DROP TRIGGER reject_history_entry ON ranking_set_history_entries");
        await database.query("DROP FUNCTION reject_history_entry()");
      }
      assert.deepEqual((await database.query("SELECT to_jsonb(h) value FROM ranking_set_history h WHERE id=$1", [firstSnapshotId])).rows[0].value, before);
      assert.deepEqual((await database.query("SELECT to_jsonb(e) value FROM ranking_set_history_entries e WHERE history_snapshot_id=$1 ORDER BY overall_rank", [firstSnapshotId])).rows, entriesBefore);
      await database.query("UPDATE ranking_set_entries SET tier_id='s' WHERE ranking_set_id='set-a' AND canonical_player_id='a'");
    });

    await t.test("next UTC day creates immutable prior day and player movement uses published snapshots", async () => {
      const dayOneBefore = (await database.query("SELECT to_jsonb(h) value FROM ranking_set_history h WHERE id=$1", [firstSnapshotId])).rows[0].value;
      await database.query("UPDATE ranking_set_entries SET rank=rank+10 WHERE ranking_set_id='set-a'");
      await database.query(`UPDATE ranking_set_entries SET rank=CASE canonical_player_id WHEN 'a' THEN 1 WHEN 'b' THEN 2 ELSE 3 END
        WHERE ranking_set_id='set-a'`);
      await database.query("UPDATE ranking_sets SET revision=revision+1 WHERE id='set-a'");
      now = new Date("2026-09-25T00:01:00.000Z");
      const beforeNextDayPublish = await service.getRankingPublicationStatus("owner-a", "set-a");
      assert.equal(beforeNextDayPublish.status, "UNPUBLISHED_CHANGES");
      const next = await service.publishRankingSet("owner-a", "set-a");
      assert.equal(next.status, "created");
      assert.equal(await count("set-a"), 2);
      assert.deepEqual((await database.query("SELECT to_jsonb(h) value FROM ranking_set_history h WHERE id=$1", [firstSnapshotId])).rows[0].value, dayOneBefore);
      const history = await service.getRankingPlayerHistory("owner-a", "set-a", "a");
      assert.equal(history.timezone, "UTC");
      assert.deepEqual(history.history.map(point => [
        point.publicationDate, point.overallRank, point.positionalRank, point.overallMovement, point.positionalMovement,
      ]), [
        ["2026-09-24", 2, 2, null, null],
        ["2026-09-25", 1, 1, 1, 1],
      ]);
      await database.query("UPDATE ranking_set_entries SET tier_id=NULL WHERE ranking_set_id='set-a'");
      assert.deepEqual(await service.getRankingPlayerHistory("owner-a", "set-a", "a"), history);
      await database.query(`UPDATE ranking_set_entries SET tier_id=CASE canonical_player_id
        WHEN 'a' THEN 's' WHEN 'c' THEN 'b' ELSE NULL END WHERE ranking_set_id='set-a'`);
    });

    await t.test("identical content from an older UTC day is publishable", async () => {
      now = new Date("2026-09-26T00:01:00.000Z");
      const status = await service.getRankingPublicationStatus("owner-a", "set-a");
      assert.equal(status.status, "PUBLISHED_OTHER_DAY");
      assert.equal(status.canPublish, true);
      assert.equal(status.publicationDate, "2026-09-25");
      const next = await service.publishRankingSet("owner-a", "set-a", status.currentRevision);
      assert.equal(next.status, "created");
      assert.equal(next.publicationDate, "2026-09-26");
    });

    await t.test("owners and sets are isolated and nonowners receive 404", async () => {
      now = new Date("2026-09-25T12:00:00.000Z");
      await service.publishRankingSet("owner-a", "set-a2");
      await service.publishRankingSet("owner-b", "set-b");
      assert.equal(await count("set-a2"), 1);
      assert.equal(await count("set-b"), 1);
      assert.equal((await service.getRankingPlayerHistory("owner-a", "set-a2", "a")).history.length, 1);
      assert.equal((await service.getRankingPlayerHistory("owner-b", "set-b", "a")).history.length, 1);
      for (const operation of [
        () => service.publishRankingSet("owner-b", "set-a"),
        () => service.getRankingPlayerHistory("owner-b", "set-a", "a"),
        () => service.getRankingPlayerHistory("owner-a", "missing", "a"),
      ]) await assert.rejects(operation, is404);
    });

    await t.test("concurrent publishes serialize on the set and cannot duplicate a day", async () => {
      await database.query("UPDATE ranking_set_entries SET tier_id='s' WHERE ranking_set_id='set-a2' AND canonical_player_id='a'");
      await database.query("UPDATE ranking_sets SET revision=revision+1 WHERE id='set-a2'");
      now = new Date("2026-09-26T10:00:00.000Z");
      const results = await Promise.all([
        service.publishRankingSet("owner-a", "set-a2"),
        service.publishRankingSet("owner-a", "set-a2"),
        service.publishRankingSet("owner-a", "set-a2"),
      ]);
      assert.deepEqual(results.map(result => result.status).sort(), ["created", "unchanged", "unchanged"]);
      assert.equal(new Set(results.map(result => result.snapshotId)).size, 1);
      assert.equal((await database.query(`SELECT count(*)::int count FROM ranking_set_history
        WHERE ranking_set_id='set-a2' AND publication_date='2026-09-26'`)).rows[0].count, 1);
    });
  } finally {
    await database.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});