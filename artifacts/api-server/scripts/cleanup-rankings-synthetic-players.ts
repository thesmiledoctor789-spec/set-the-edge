import { pool } from "@workspace/db";
import type { PoolClient } from "pg";

const RUN_IDS = [
  "66751d77-3ffc-405b-8ed3-c3474c5e3db9",
  "9aef7656-a710-41d1-ba6a-593ef2ffedc9",
  "43d135a7-3aa1-441a-8a6a-5df7c9f7ee47",
  "40f53987-a3fe-4ca1-9c61-64d15d386806",
  "0dfc0574-7c48-4bb2-8e2c-d99fadc3d9be",
  "3bd15233-1a2b-4717-9a3c-bd7dacf021a1",
  "cf7819c6-6b62-498b-831b-eebcadac2474",
  "c815de44-b07d-46f9-9581-15c4705adb1d",
  "add15737-04f0-4c18-81cf-1c9fa8c81fd2",
  "390d537a-a867-40a2-bf9e-425e9f049cd8",
  "5ae9156e-c51e-46ef-ba62-ad2687779c18",
  "20400c0b-a5fd-46be-adea-e6bd496cc513",
  "413fc9d9-fcba-4add-b6dd-e275ee96d5a6",
  "0df51d8c-709f-43d7-ba6a-36df613edadd",
  "e1fcce6e-486e-47e5-a3ce-a5b96ca35a3c",
  "5d31f70e-5979-40c8-9bc7-54ed783f8142",
  "d4fb9cfa-cd47-41cc-8356-a49788b5f319",
  "2872cc8c-12e9-4983-a06e-aa7930b7e14e",
  "df8a18e5-310f-4920-8417-531ffd16241c",
  "18b6671d-9dd2-45cf-ae7b-6e47c2164ac0",
  "07365e89-165f-4eb0-a67b-76e7e0fb0463",
  "2d2fec51-8295-4796-95cf-00be7e313be3",
] as const;

const SYNTHETIC_CANONICAL_IDS = RUN_IDS.flatMap((runId) => [
  `power-rankings-league-${runId}-canonical-a`,
  `power-rankings-league-${runId}-canonical-b`,
]);
const EXPECTED_CANONICALS = 44;
const EXPECTED_SETS = 8;
const EXPECTED_ENTRIES = 352;

type Queryable = Pick<PoolClient, "query">;

async function audit(database: Queryable) {
  const canonicals = await database.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM canonical_players
      WHERE id = ANY($1::text[])`,
    [SYNTHETIC_CANONICAL_IDS],
  );
  const affectedSets = await database.query<{
    id: string;
    name: string;
    revision: number;
    invalid_entries: number;
    total_entries: number;
    first_invalid_rank: number;
    last_invalid_rank: number;
  }>(
    `SELECT sets.id, sets.name, sets.revision,
            count(*) FILTER (WHERE entries.canonical_player_id = ANY($1::text[]))::int AS invalid_entries,
            count(*)::int AS total_entries,
            min(entries.rank) FILTER (WHERE entries.canonical_player_id = ANY($1::text[]))::int AS first_invalid_rank,
            max(entries.rank) FILTER (WHERE entries.canonical_player_id = ANY($1::text[]))::int AS last_invalid_rank
       FROM ranking_sets sets
       JOIN ranking_set_entries entries ON entries.ranking_set_id = sets.id
      GROUP BY sets.id
     HAVING count(*) FILTER (WHERE entries.canonical_player_id = ANY($1::text[])) > 0
      ORDER BY sets.id`,
    [SYNTHETIC_CANONICAL_IDS],
  );
  const dependencies = await database.query<{ relation: string; count: number }>(
    `SELECT 'ranking_set_entries' AS relation, count(*)::int AS count
       FROM ranking_set_entries WHERE canonical_player_id = ANY($1::text[])
     UNION ALL
     SELECT 'market_value_snapshot_players', count(*)::int
       FROM market_value_snapshot_players WHERE canonical_player_id = ANY($1::text[])
     UNION ALL
     SELECT 'roster_snapshot_players', count(*)::int
       FROM roster_snapshot_players WHERE canonical_player_id = ANY($1::text[])
     UNION ALL
     SELECT 'player_provider_ids', count(*)::int
       FROM player_provider_ids WHERE canonical_player_id = ANY($1::text[])
     UNION ALL
     SELECT 'player_aliases', count(*)::int
       FROM player_aliases WHERE canonical_player_id = ANY($1::text[])
     UNION ALL
     SELECT 'player_legacy_ids', count(*)::int
       FROM player_legacy_ids WHERE canonical_player_id = ANY($1::text[])`,
    [SYNTHETIC_CANONICAL_IDS],
  );
  return {
    canonicalPlayers: canonicals.rows[0]?.count ?? 0,
    affectedSets: affectedSets.rows,
    contaminatedEntries: affectedSets.rows.reduce((sum, row) => sum + row.invalid_entries, 0),
    dependencies: Object.fromEntries(dependencies.rows.map((row) => [row.relation, row.count])),
  };
}

function assertExpectedImpact(result: Awaited<ReturnType<typeof audit>>) {
  if (
    result.canonicalPlayers !== EXPECTED_CANONICALS
    || result.affectedSets.length !== EXPECTED_SETS
    || result.contaminatedEntries !== EXPECTED_ENTRIES
  ) {
    throw new Error(
      `Cleanup target drifted: expected ${EXPECTED_CANONICALS} canonical players, `
      + `${EXPECTED_SETS} sets, and ${EXPECTED_ENTRIES} entries; found `
      + `${result.canonicalPlayers}, ${result.affectedSets.length}, and ${result.contaminatedEntries}.`,
    );
  }
  for (const [relation, count] of Object.entries(result.dependencies)) {
    if (relation !== "ranking_set_entries" && count !== 0) {
      throw new Error(`Unexpected ${relation} dependency count ${count}; refusing cleanup.`);
    }
  }
}

async function applyCleanup(client: PoolClient) {
  await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    // Block concurrent identity/ranking-set writers for the short cleanup.
    // The table order matches ranking-set eligibility locking.
    await client.query(
      `LOCK TABLE canonical_players, player_provider_ids, ranking_sets, ranking_set_entries
         IN SHARE ROW EXCLUSIVE MODE`,
    );
    const before = await audit(client);
    assertExpectedImpact(before);

    const protectedCounts = (await client.query<{
      snapshots: number;
      snapshot_players: number;
      provider_mappings: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM market_value_snapshots) AS snapshots,
         (SELECT count(*)::int FROM market_value_snapshot_players) AS snapshot_players,
         (SELECT count(*)::int FROM player_provider_ids) AS provider_mappings`,
    )).rows[0];

    await client.query(
      `CREATE TEMP TABLE rankings_player_cleanup_sets ON COMMIT DROP AS
       SELECT sets.id, sets.revision
         FROM ranking_sets sets
        WHERE EXISTS (
          SELECT 1 FROM ranking_set_entries entries
           WHERE entries.ranking_set_id = sets.id
             AND entries.canonical_player_id = ANY($1::text[])
        )`,
      [SYNTHETIC_CANONICAL_IDS],
    );
    await client.query(
      `CREATE TEMP TABLE rankings_player_cleanup_plan ON COMMIT DROP AS
       SELECT entries.ranking_set_id, entries.canonical_player_id,
              entries.rank AS old_rank,
              row_number() OVER (
                PARTITION BY entries.ranking_set_id ORDER BY entries.rank
              )::int AS new_rank,
              entries.tier_id, entries.note
         FROM ranking_set_entries entries
         JOIN rankings_player_cleanup_sets sets ON sets.id = entries.ranking_set_id
        WHERE NOT (entries.canonical_player_id = ANY($1::text[]))`,
      [SYNTHETIC_CANONICAL_IDS],
    );

    const removedEntries = await client.query(
      `DELETE FROM ranking_set_entries
        WHERE canonical_player_id = ANY($1::text[])`,
      [SYNTHETIC_CANONICAL_IDS],
    );
    if (removedEntries.rowCount !== EXPECTED_ENTRIES) {
      throw new Error(`Expected to delete ${EXPECTED_ENTRIES} entries, deleted ${removedEntries.rowCount}.`);
    }

    // Move remaining rows out of the positive rank range before assigning
    // compact ranks, avoiding immediate UNIQUE(ranking_set_id, rank) conflicts.
    await client.query(
      `UPDATE ranking_set_entries entries
          SET rank = entries.rank + 1000000
         FROM rankings_player_cleanup_plan plan
        WHERE entries.ranking_set_id = plan.ranking_set_id
          AND entries.canonical_player_id = plan.canonical_player_id`,
    );
    await client.query(
      `UPDATE ranking_set_entries entries
          SET rank = plan.new_rank
         FROM rankings_player_cleanup_plan plan
        WHERE entries.ranking_set_id = plan.ranking_set_id
          AND entries.canonical_player_id = plan.canonical_player_id`,
    );
    await client.query(
      `UPDATE ranking_sets sets
          SET revision = sets.revision + 1,
              updated_at = clock_timestamp()
         FROM rankings_player_cleanup_sets cleanup
        WHERE sets.id = cleanup.id`,
    );

    const removedCanonicals = await client.query(
      `DELETE FROM canonical_players
        WHERE id = ANY($1::text[])`,
      [SYNTHETIC_CANONICAL_IDS],
    );
    if (removedCanonicals.rowCount !== EXPECTED_CANONICALS) {
      throw new Error(`Expected to delete ${EXPECTED_CANONICALS} canonical players, deleted ${removedCanonicals.rowCount}.`);
    }

    const invariantFailures = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM rankings_player_cleanup_plan plan
         LEFT JOIN ranking_set_entries entries
           ON entries.ranking_set_id = plan.ranking_set_id
          AND entries.canonical_player_id = plan.canonical_player_id
        WHERE entries.rank IS DISTINCT FROM plan.new_rank
           OR entries.tier_id IS DISTINCT FROM plan.tier_id
           OR entries.note IS DISTINCT FROM plan.note`,
    );
    if (invariantFailures.rows[0]?.count !== 0) {
      throw new Error("Legitimate rank, tier, or note preservation verification failed.");
    }
    const setFailures = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM rankings_player_cleanup_sets cleanup
         JOIN ranking_sets sets ON sets.id = cleanup.id
        WHERE sets.revision <> cleanup.revision + 1
           OR EXISTS (
             SELECT 1
               FROM (
                 SELECT entries.rank,
                        row_number() OVER (ORDER BY entries.rank)::int AS expected_rank
                   FROM ranking_set_entries entries
                  WHERE entries.ranking_set_id = sets.id
               ) ranked
              WHERE ranked.rank <> ranked.expected_rank
           )`,
    );
    if (setFailures.rows[0]?.count !== 0) {
      throw new Error("Ranking-set revision or contiguous-rank verification failed.");
    }
    const protectedCountsAfter = (await client.query<{
      snapshots: number;
      snapshot_players: number;
      provider_mappings: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM market_value_snapshots) AS snapshots,
         (SELECT count(*)::int FROM market_value_snapshot_players) AS snapshot_players,
         (SELECT count(*)::int FROM player_provider_ids) AS provider_mappings`,
    )).rows[0];
    if (JSON.stringify(protectedCountsAfter) !== JSON.stringify(protectedCounts)) {
      throw new Error("Protected snapshot/provider row counts changed; rolling back.");
    }
    const after = await audit(client);
    if (
      after.canonicalPlayers !== 0
      || after.affectedSets.length !== 0
      || Object.values(after.dependencies).some((count) => count !== 0)
    ) {
      throw new Error("Synthetic-reference post-cleanup verification failed.");
    }

    await client.query("COMMIT");
    return before;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const allowedArgs = new Set(["--apply", "--confirm-development"]);
if (args.some((arg) => !allowedArgs.has(arg)) || new Set(args).size !== args.length) {
  throw new Error(
    "Usage: node --import tsx scripts/cleanup-rankings-synthetic-players.ts "
    + "[--apply --confirm-development]",
  );
}
const apply = args.includes("--apply");
if (args.includes("--confirm-development") !== apply) {
  throw new Error("--confirm-development is required with --apply and is invalid for a dry run.");
}

try {
  if (!apply) {
    const result = await audit(pool);
    console.log(JSON.stringify({ mode: "dry-run", ...result }, null, 2));
  } else {
    if (
      process.env.REPLIT_DEPLOYMENT === "1"
      || process.env.REPLIT_ENVIRONMENT === "production"
      || process.env.NODE_ENV === "production"
    ) {
      throw new Error("Cleanup is development-only and is disabled in a deployment/production environment.");
    }
    const expectedDatabase = process.env.RANKINGS_CLEANUP_TARGET_DATABASE;
    if (!expectedDatabase?.trim()) {
      throw new Error(
        "Apply requires RANKINGS_CLEANUP_TARGET_DATABASE to explicitly name the development database.",
      );
    }
    const target = await pool.query<{ database_name: string }>(
      "SELECT current_database() AS database_name",
    );
    if (target.rows[0]?.database_name !== expectedDatabase) {
      throw new Error("Explicit development database confirmation did not match the connected database.");
    }
    const client = await pool.connect();
    try {
      const result = await applyCleanup(client);
      console.log(JSON.stringify({
        mode: "applied",
        canonicalPlayersRemoved: result.canonicalPlayers,
        affectedSets: result.affectedSets.length,
        contaminatedEntriesRemoved: result.contaminatedEntries,
      }, null, 2));
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}