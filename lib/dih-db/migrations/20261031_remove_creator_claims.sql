-- Development migration, applied only after full bets-table backups and counts.
-- Production is migrated by Replit Publish's development/production schema diff.
-- Do not add this migration to a deploy build command or application startup.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE bets
  DROP COLUMN IF EXISTS claimed_odds,
  DROP COLUMN IF EXISTS claimed_units;
UPDATE bets
SET matching_flags = ARRAY(
  SELECT flag FROM unnest(matching_flags) AS flag
  WHERE lower(flag) NOT IN (
    'claimed odds better than market',
    'line differs from claim',
    'price discrepancy',
    'claim discrepancy'
  )
)
WHERE matching_flags && ARRAY[
  'claimed odds better than market', 'line differs from claim',
  'price discrepancy', 'claim discrepancy'
];
COMMIT;
