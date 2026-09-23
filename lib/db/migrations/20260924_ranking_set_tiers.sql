-- Scoped additive development migration. No data rewrites or initialization.
-- Production schema changes are managed by Replit Publish, not app startup.
ALTER TABLE ranking_sets ADD COLUMN IF NOT EXISTS tiers jsonb;