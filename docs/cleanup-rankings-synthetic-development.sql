-- COMPLETED DEVELOPMENT CLEANUP RECORD.
--
-- The user approved all nine affected Ranking Sets, including
-- 3cb1784b-92cc-4a8c-a615-55480f8cee9a. The main agent executed this artifact
-- successfully through executeSql({ environment: "development" }) against
-- heliumdb. PostgreSQL returned COMMIT after every pre/postflight assertion.
--
-- This file is retained as the exact reviewed operation and audit record.
-- Do not rerun it and never send it to production.

BEGIN ISOLATION LEVEL SERIALIZABLE;

LOCK TABLE canonical_players, player_provider_ids, ranking_sets, ranking_set_entries
  IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
  IF current_database() <> 'heliumdb' THEN
    RAISE EXCEPTION 'Wrong database: this reviewed cleanup is restricted to heliumdb development';
  END IF;
END
$guard$;

CREATE TEMP TABLE cleanup_synthetic_ids (
  id text PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO cleanup_synthetic_ids (id) VALUES
  ('power-rankings-league-66751d77-3ffc-405b-8ed3-c3474c5e3db9-canonical-a'),
  ('power-rankings-league-66751d77-3ffc-405b-8ed3-c3474c5e3db9-canonical-b'),
  ('power-rankings-league-9aef7656-a710-41d1-ba6a-593ef2ffedc9-canonical-a'),
  ('power-rankings-league-9aef7656-a710-41d1-ba6a-593ef2ffedc9-canonical-b'),
  ('power-rankings-league-43d135a7-3aa1-441a-8a6a-5df7c9f7ee47-canonical-a'),
  ('power-rankings-league-43d135a7-3aa1-441a-8a6a-5df7c9f7ee47-canonical-b'),
  ('power-rankings-league-40f53987-a3fe-4ca1-9c61-64d15d386806-canonical-a'),
  ('power-rankings-league-40f53987-a3fe-4ca1-9c61-64d15d386806-canonical-b'),
  ('power-rankings-league-0dfc0574-7c48-4bb2-8e2c-d99fadc3d9be-canonical-a'),
  ('power-rankings-league-0dfc0574-7c48-4bb2-8e2c-d99fadc3d9be-canonical-b'),
  ('power-rankings-league-3bd15233-1a2b-4717-9a3c-bd7dacf021a1-canonical-a'),
  ('power-rankings-league-3bd15233-1a2b-4717-9a3c-bd7dacf021a1-canonical-b'),
  ('power-rankings-league-cf7819c6-6b62-498b-831b-eebcadac2474-canonical-a'),
  ('power-rankings-league-cf7819c6-6b62-498b-831b-eebcadac2474-canonical-b'),
  ('power-rankings-league-c815de44-b07d-46f9-9581-15c4705adb1d-canonical-a'),
  ('power-rankings-league-c815de44-b07d-46f9-9581-15c4705adb1d-canonical-b'),
  ('power-rankings-league-add15737-04f0-4c18-81cf-1c9fa8c81fd2-canonical-a'),
  ('power-rankings-league-add15737-04f0-4c18-81cf-1c9fa8c81fd2-canonical-b'),
  ('power-rankings-league-390d537a-a867-40a2-bf9e-425e9f049cd8-canonical-a'),
  ('power-rankings-league-390d537a-a867-40a2-bf9e-425e9f049cd8-canonical-b'),
  ('power-rankings-league-5ae9156e-c51e-46ef-ba62-ad2687779c18-canonical-a'),
  ('power-rankings-league-5ae9156e-c51e-46ef-ba62-ad2687779c18-canonical-b'),
  ('power-rankings-league-20400c0b-a5fd-46be-adea-e6bd496cc513-canonical-a'),
  ('power-rankings-league-20400c0b-a5fd-46be-adea-e6bd496cc513-canonical-b'),
  ('power-rankings-league-413fc9d9-fcba-4add-b6dd-e275ee96d5a6-canonical-a'),
  ('power-rankings-league-413fc9d9-fcba-4add-b6dd-e275ee96d5a6-canonical-b'),
  ('power-rankings-league-0df51d8c-709f-43d7-ba6a-36df613edadd-canonical-a'),
  ('power-rankings-league-0df51d8c-709f-43d7-ba6a-36df613edadd-canonical-b'),
  ('power-rankings-league-e1fcce6e-486e-47e5-a3ce-a5b96ca35a3c-canonical-a'),
  ('power-rankings-league-e1fcce6e-486e-47e5-a3ce-a5b96ca35a3c-canonical-b'),
  ('power-rankings-league-5d31f70e-5979-40c8-9bc7-54ed783f8142-canonical-a'),
  ('power-rankings-league-5d31f70e-5979-40c8-9bc7-54ed783f8142-canonical-b'),
  ('power-rankings-league-d4fb9cfa-cd47-41cc-8356-a49788b5f319-canonical-a'),
  ('power-rankings-league-d4fb9cfa-cd47-41cc-8356-a49788b5f319-canonical-b'),
  ('power-rankings-league-2872cc8c-12e9-4983-a06e-aa7930b7e14e-canonical-a'),
  ('power-rankings-league-2872cc8c-12e9-4983-a06e-aa7930b7e14e-canonical-b'),
  ('power-rankings-league-df8a18e5-310f-4920-8417-531ffd16241c-canonical-a'),
  ('power-rankings-league-df8a18e5-310f-4920-8417-531ffd16241c-canonical-b'),
  ('power-rankings-league-18b6671d-9dd2-45cf-ae7b-6e47c2164ac0-canonical-a'),
  ('power-rankings-league-18b6671d-9dd2-45cf-ae7b-6e47c2164ac0-canonical-b'),
  ('power-rankings-league-07365e89-165f-4eb0-a67b-76e7e0fb0463-canonical-a'),
  ('power-rankings-league-07365e89-165f-4eb0-a67b-76e7e0fb0463-canonical-b'),
  ('power-rankings-league-2d2fec51-8295-4796-95cf-00be7e313be3-canonical-a'),
  ('power-rankings-league-2d2fec51-8295-4796-95cf-00be7e313be3-canonical-b');

CREATE TEMP TABLE cleanup_expected_sets (
  id text PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO cleanup_expected_sets (id) VALUES
  ('155b5910-4f64-4200-9bdd-3d3494a776f1'),
  ('17ef9e68-c265-4128-aceb-9bf6be3b3d9b'),
  ('3cb1784b-92cc-4a8c-a615-55480f8cee9a'),
  ('760474e6-f9a4-4c78-8763-9ff98aad9e66'),
  ('7a5ea603-e84a-4f24-ba06-dd3810a73afb'),
  ('90a3bd4b-2dda-4c38-8d0d-aa9eb22a8b0e'),
  ('a5aa888c-b72c-4fe9-ae12-8c417fa646b3'),
  ('ec71a248-eabc-463f-9281-fbe7b6c14029'),
  ('f18560c1-c3c9-478d-929d-71f0150cf310');

CREATE TEMP TABLE cleanup_sets_before ON COMMIT DROP AS
SELECT sets.id,
       sets.revision,
       sets.tiers,
       sets.baseline_snapshot_id,
       count(entries.*)::int AS total_entries,
       count(*) FILTER (
         WHERE entries.canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids)
       )::int AS invalid_entries
  FROM ranking_sets sets
  JOIN ranking_set_entries entries ON entries.ranking_set_id = sets.id
 GROUP BY sets.id
HAVING count(*) FILTER (
         WHERE entries.canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids)
       ) > 0;

DO $preflight$
DECLARE
  canonical_count integer;
  entry_count integer;
  set_count integer;
  unexpected_dependencies integer;
BEGIN
  SELECT count(*)::int INTO canonical_count
    FROM canonical_players
   WHERE id IN (SELECT id FROM cleanup_synthetic_ids);
  SELECT count(*)::int INTO entry_count
    FROM ranking_set_entries
   WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids);
  SELECT count(*)::int INTO set_count FROM cleanup_sets_before;

  IF (SELECT count(*) FROM cleanup_synthetic_ids) <> 44
     OR canonical_count <> 44
     OR entry_count <> 396
     OR set_count <> 9 THEN
    RAISE EXCEPTION
      'Cleanup impact drift: expected 44 IDs/canonicals, 396 entries, and 9 sets';
  END IF;

  IF EXISTS (
    (SELECT id FROM cleanup_sets_before EXCEPT SELECT id FROM cleanup_expected_sets)
    UNION ALL
    (SELECT id FROM cleanup_expected_sets EXCEPT SELECT id FROM cleanup_sets_before)
  ) THEN
    RAISE EXCEPTION 'Affected Ranking Set IDs differ from the reviewed nine-set allowlist';
  END IF;

  IF EXISTS (
    SELECT 1 FROM cleanup_sets_before
     WHERE invalid_entries <> 44 OR total_entries <> 260
  ) THEN
    RAISE EXCEPTION 'Per-set impact drift: expected 44 invalid of 260 entries in every set';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM canonical_players players
      JOIN cleanup_synthetic_ids ids ON ids.id = players.id
     WHERE players.position <> 'RB'
        OR players.nfl_team <> 'TST'
        OR players.identity_source <> 'sleeper'
        OR players.is_active IS NOT TRUE
        OR (
          (right(players.id, 1) = 'a' AND players.display_name <> 'Dual Eligible Player')
          OR
          (right(players.id, 1) = 'b' AND players.display_name <> 'Second Player')
        )
  ) THEN
    RAISE EXCEPTION 'An allowlisted canonical no longer matches its reviewed fixture provenance';
  END IF;

  SELECT
      (SELECT count(*) FROM market_value_snapshot_players
        WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids))
    + (SELECT count(*) FROM roster_snapshot_players
        WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids))
    + (SELECT count(*) FROM player_provider_ids
        WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids))
    + (SELECT count(*) FROM player_aliases
        WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids))
    + (SELECT count(*) FROM player_legacy_ids
        WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids))
    INTO unexpected_dependencies;
  IF unexpected_dependencies <> 0 THEN
    RAISE EXCEPTION 'Unexpected non-ranking dependency found; cleanup aborted';
  END IF;
END
$preflight$;

CREATE TEMP TABLE cleanup_protected_before ON COMMIT DROP AS
SELECT
  (SELECT count(*)::int FROM market_value_snapshots) AS snapshot_count,
  (SELECT md5(coalesce(string_agg(
      id || chr(31) || provider || chr(31) || context_key || chr(31)
      || season::text || chr(31) || provider_version || chr(31)
      || context::text || chr(31) || content_hash,
      chr(30) ORDER BY id
    ), '')) FROM market_value_snapshots) AS snapshot_hash,
  (SELECT count(*)::int FROM market_value_snapshot_players) AS snapshot_player_count,
  (SELECT md5(coalesce(string_agg(
      id || chr(31) || snapshot_id || chr(31)
      || coalesce(canonical_player_id, 'NULL') || chr(31)
      || provider_player_id || chr(31) || coalesce(market_value::text, 'NULL')
      || chr(31) || resolution_status || chr(31)
      || resolution_metadata::text || chr(31) || raw_metadata::text,
      chr(30) ORDER BY id
    ), '')) FROM market_value_snapshot_players) AS snapshot_player_hash,
  (SELECT count(*)::int FROM player_provider_ids) AS provider_mapping_count,
  (SELECT md5(coalesce(string_agg(
      id || chr(31) || canonical_player_id || chr(31) || provider || chr(31)
      || provider_player_id || chr(31) || is_active::text,
      chr(30) ORDER BY id
    ), '')) FROM player_provider_ids) AS provider_mapping_hash;

CREATE TEMP TABLE cleanup_legitimate_plan ON COMMIT DROP AS
SELECT entries.ranking_set_id,
       entries.canonical_player_id,
       entries.rank AS old_rank,
       row_number() OVER (
         PARTITION BY entries.ranking_set_id ORDER BY entries.rank
       )::int AS new_rank,
       entries.tier_id,
       entries.note
  FROM ranking_set_entries entries
  JOIN cleanup_sets_before sets ON sets.id = entries.ranking_set_id
 WHERE entries.canonical_player_id NOT IN (SELECT id FROM cleanup_synthetic_ids);

DO $plan$
BEGIN
  IF (SELECT count(*) FROM cleanup_legitimate_plan) <> 1944 THEN
    RAISE EXCEPTION 'Expected 216 legitimate entries in each of nine sets';
  END IF;
  IF EXISTS (
    SELECT ranking_set_id
      FROM cleanup_legitimate_plan
     GROUP BY ranking_set_id
    HAVING count(*) <> 216 OR min(new_rank) <> 1 OR max(new_rank) <> 216
  ) THEN
    RAISE EXCEPTION 'Legitimate rank plan is not contiguous 1 through 216';
  END IF;
END
$plan$;

CREATE TEMP TABLE cleanup_deleted_entries ON COMMIT DROP AS
WITH deleted AS (
  DELETE FROM ranking_set_entries
   WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids)
  RETURNING *
)
SELECT * FROM deleted;

DO $deleted_entries$
BEGIN
  IF (SELECT count(*) FROM cleanup_deleted_entries) <> 396 THEN
    RAISE EXCEPTION 'Expected exactly 396 deleted Ranking Set entries';
  END IF;
END
$deleted_entries$;

-- Move rows outside the current rank range before compacting. This avoids
-- immediate UNIQUE(ranking_set_id, rank) conflicts.
UPDATE ranking_set_entries entries
   SET rank = entries.rank + 1000000
  FROM cleanup_legitimate_plan plan
 WHERE entries.ranking_set_id = plan.ranking_set_id
   AND entries.canonical_player_id = plan.canonical_player_id;

UPDATE ranking_set_entries entries
   SET rank = plan.new_rank
  FROM cleanup_legitimate_plan plan
 WHERE entries.ranking_set_id = plan.ranking_set_id
   AND entries.canonical_player_id = plan.canonical_player_id;

UPDATE ranking_sets sets
   SET revision = sets.revision + 1,
       updated_at = clock_timestamp()
  FROM cleanup_sets_before before
 WHERE sets.id = before.id;

CREATE TEMP TABLE cleanup_deleted_canonicals ON COMMIT DROP AS
WITH deleted AS (
  DELETE FROM canonical_players
   WHERE id IN (SELECT id FROM cleanup_synthetic_ids)
  RETURNING *
)
SELECT * FROM deleted;

DO $postflight$
DECLARE
  protected_changed boolean;
BEGIN
  IF (SELECT count(*) FROM cleanup_deleted_canonicals) <> 44 THEN
    RAISE EXCEPTION 'Expected exactly 44 deleted canonical fixtures';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM cleanup_legitimate_plan plan
      LEFT JOIN ranking_set_entries entries
        ON entries.ranking_set_id = plan.ranking_set_id
       AND entries.canonical_player_id = plan.canonical_player_id
     WHERE entries.rank IS DISTINCT FROM plan.new_rank
        OR entries.tier_id IS DISTINCT FROM plan.tier_id
        OR entries.note IS DISTINCT FROM plan.note
  ) THEN
    RAISE EXCEPTION 'Legitimate rank, tier, note, or identity preservation failed';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM cleanup_sets_before before
      JOIN ranking_sets sets ON sets.id = before.id
     WHERE sets.revision <> before.revision + 1
        OR sets.tiers IS DISTINCT FROM before.tiers
        OR sets.baseline_snapshot_id IS DISTINCT FROM before.baseline_snapshot_id
  ) THEN
    RAISE EXCEPTION 'Revision, tier configuration, or baseline snapshot verification failed';
  END IF;

  IF EXISTS (
    SELECT ranking_set_id
      FROM ranking_set_entries
     WHERE ranking_set_id IN (SELECT id FROM cleanup_sets_before)
     GROUP BY ranking_set_id
    HAVING count(*) <> 216
       OR min(rank) <> 1
       OR max(rank) <> 216
       OR count(DISTINCT rank) <> 216
  ) THEN
    RAISE EXCEPTION 'Affected Ranking Sets are not exactly 216 contiguous legitimate entries';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM cleanup_sets_before sets
     WHERE (
       SELECT md5(string_agg(
         canonical_player_id || chr(31) || coalesce(tier_id, 'NULL')
         || chr(31) || coalesce(note, 'NULL'),
         chr(30) ORDER BY old_rank
       ))
       FROM cleanup_legitimate_plan
       WHERE ranking_set_id = sets.id
     ) IS DISTINCT FROM (
       SELECT md5(string_agg(
         canonical_player_id || chr(31) || coalesce(tier_id, 'NULL')
         || chr(31) || coalesce(note, 'NULL'),
         chr(30) ORDER BY rank
       ))
       FROM ranking_set_entries
       WHERE ranking_set_id = sets.id
     )
  ) THEN
    RAISE EXCEPTION 'Legitimate ID order/tier/note hash changed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM canonical_players
     WHERE id IN (SELECT id FROM cleanup_synthetic_ids)
  ) OR EXISTS (
    SELECT 1 FROM ranking_set_entries
     WHERE canonical_player_id IN (SELECT id FROM cleanup_synthetic_ids)
  ) THEN
    RAISE EXCEPTION 'Synthetic canonical or Ranking Set references remain';
  END IF;

  SELECT before.snapshot_count IS DISTINCT FROM after.snapshot_count
      OR before.snapshot_hash IS DISTINCT FROM after.snapshot_hash
      OR before.snapshot_player_count IS DISTINCT FROM after.snapshot_player_count
      OR before.snapshot_player_hash IS DISTINCT FROM after.snapshot_player_hash
      OR before.provider_mapping_count IS DISTINCT FROM after.provider_mapping_count
      OR before.provider_mapping_hash IS DISTINCT FROM after.provider_mapping_hash
    INTO protected_changed
    FROM cleanup_protected_before before
    CROSS JOIN (
      SELECT
        (SELECT count(*)::int FROM market_value_snapshots) AS snapshot_count,
        (SELECT md5(coalesce(string_agg(
            id || chr(31) || provider || chr(31) || context_key || chr(31)
            || season::text || chr(31) || provider_version || chr(31)
            || context::text || chr(31) || content_hash,
            chr(30) ORDER BY id
          ), '')) FROM market_value_snapshots) AS snapshot_hash,
        (SELECT count(*)::int FROM market_value_snapshot_players) AS snapshot_player_count,
        (SELECT md5(coalesce(string_agg(
            id || chr(31) || snapshot_id || chr(31)
            || coalesce(canonical_player_id, 'NULL') || chr(31)
            || provider_player_id || chr(31) || coalesce(market_value::text, 'NULL')
            || chr(31) || resolution_status || chr(31)
            || resolution_metadata::text || chr(31) || raw_metadata::text,
            chr(30) ORDER BY id
          ), '')) FROM market_value_snapshot_players) AS snapshot_player_hash,
        (SELECT count(*)::int FROM player_provider_ids) AS provider_mapping_count,
        (SELECT md5(coalesce(string_agg(
            id || chr(31) || canonical_player_id || chr(31) || provider || chr(31)
            || provider_player_id || chr(31) || is_active::text,
            chr(30) ORDER BY id
          ), '')) FROM player_provider_ids) AS provider_mapping_hash
    ) after;

  IF protected_changed THEN
    RAISE EXCEPTION 'Provider mapping or Stats Guy snapshot state changed';
  END IF;

  IF EXISTS (
    SELECT provider, provider_player_id
      FROM player_provider_ids
     WHERE is_active = TRUE
     GROUP BY provider, provider_player_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate active provider IDs detected';
  END IF;

  IF EXISTS (
    SELECT lower(display_name), position, nfl_team
      FROM canonical_players
     WHERE is_active = TRUE
     GROUP BY lower(display_name), position, nfl_team
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate active canonical name/position/team groups remain';
  END IF;

  IF (
    SELECT count(*)
      FROM canonical_players players
     WHERE players.is_active = TRUE
       AND players.position IN ('QB', 'RB', 'WR', 'TE')
  ) <> 216 OR EXISTS (
    SELECT 1
      FROM canonical_players players
     WHERE players.is_active = TRUE
       AND players.position IN ('QB', 'RB', 'WR', 'TE')
       AND (
         SELECT count(*)
           FROM player_provider_ids mappings
          WHERE mappings.canonical_player_id = players.id
            AND mappings.provider = 'sleeper'
            AND mappings.is_active = TRUE
       ) <> 1
  ) THEN
    RAISE EXCEPTION 'Post-cleanup eligible canonical/Sleeper identity invariant failed';
  END IF;

  IF EXISTS (
    WITH actual AS (
      SELECT position, count(*)::int AS count
        FROM canonical_players
       WHERE is_active = TRUE
         AND position IN ('QB', 'RB', 'WR', 'TE')
       GROUP BY position
    ),
    expected(position, count) AS (
      VALUES ('QB', 22), ('RB', 80), ('WR', 86), ('TE', 28)
    )
    SELECT position, count FROM actual
    EXCEPT
    SELECT position, count FROM expected
  ) OR EXISTS (
    WITH actual AS (
      SELECT position, count(*)::int AS count
        FROM canonical_players
       WHERE is_active = TRUE
         AND position IN ('QB', 'RB', 'WR', 'TE')
       GROUP BY position
    ),
    expected(position, count) AS (
      VALUES ('QB', 22), ('RB', 80), ('WR', 86), ('TE', 28)
    )
    SELECT position, count FROM expected
    EXCEPT
    SELECT position, count FROM actual
  ) THEN
    RAISE EXCEPTION 'Post-cleanup QB/RB/WR/TE eligibility counts differ from 22/80/86/28';
  END IF;
END
$postflight$;

COMMIT;