import { Pool } from "pg";
import { logger } from "./logger";

/**
 * Legacy development-only application bootstrap for accounts/founders/billing.
 * Production public-schema changes belong to the reviewed Publish schema diff,
 * never an application startup. Stripe-owned schema setup is handled separately.
 */
export async function initAppDb(): Promise<void> {
  if (process.env.NODE_ENV === "production") return;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        clerk_user_id TEXT PRIMARY KEY,
        email TEXT,
        first_name TEXT,
        last_name TEXT,
        first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE users ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_founder BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS founder_granted_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS comp_premium BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE INDEX IF NOT EXISTS idx_users_stripe_customer_id ON users (stripe_customer_id);

      CREATE TABLE IF NOT EXISTS analytics_events (
        id BIGSERIAL PRIMARY KEY,
        event TEXT NOT NULL,
        clerk_user_id TEXT,
        props JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- Anonymous visitor analytics / attribution columns. No PII: the
      -- anonymous_visitor_id is a random client UUID, not a fingerprint.
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS anonymous_visitor_id TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS session_id TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS source TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS medium TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS campaign TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS content TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS term TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS landing_page TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS tool TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS account_state TEXT;
      ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS referrer_host TEXT;

      CREATE INDEX IF NOT EXISTS idx_analytics_events_event_created
        ON analytics_events (event, created_at);
      CREATE INDEX IF NOT EXISTS idx_analytics_events_created
        ON analytics_events (created_at);
      CREATE INDEX IF NOT EXISTS idx_analytics_events_event
        ON analytics_events (event);
      CREATE INDEX IF NOT EXISTS idx_analytics_events_visitor
        ON analytics_events (anonymous_visitor_id);
      CREATE INDEX IF NOT EXISTS idx_analytics_events_source
        ON analytics_events (source);

      CREATE TABLE IF NOT EXISTS feedback (
        id SERIAL PRIMARY KEY,
        clerk_user_id TEXT,
        email TEXT,
        message TEXT NOT NULL,
        submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS rating SMALLINT;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS category TEXT;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS page TEXT;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS browser TEXT;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS app_version TEXT;
      ALTER TABLE feedback ALTER COLUMN clerk_user_id DROP NOT NULL;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS screenshot_url TEXT;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS reviewed BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS reply_message TEXT;
      ALTER TABLE feedback ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS email_campaigns (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        subject TEXT NOT NULL,
        body_html TEXT NOT NULL,
        audience TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        recipient_count INT NOT NULL DEFAULT 0,
        sent_count INT NOT NULL DEFAULT 0,
        error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sent_at TIMESTAMPTZ
      );

      -- Season-long NFL player-prop lines (Vegas Value tool). One row per
      -- (season, scope, player_key, market, sportsbook); upserted by the
      -- refresh pipeline / seed / admin CSV upload.
      CREATE TABLE IF NOT EXISTS player_prop_lines (
        id SERIAL PRIMARY KEY,
        season INT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'season',
        week INT,
        event_id TEXT,
        player_raw_name TEXT NOT NULL,
        player_key TEXT NOT NULL,
        display_name TEXT NOT NULL,
        position TEXT,
        nfl_team TEXT,
        market TEXT NOT NULL,
        sportsbook TEXT NOT NULL,
        line DOUBLE PRECISION NOT NULL,
        over_odds INT,
        under_odds INT,
        source TEXT NOT NULL,
        last_updated TIMESTAMPTZ NOT NULL,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- Provider's own player id (e.g. SportsGameOdds playerID). Nullable.
      ALTER TABLE player_prop_lines ADD COLUMN IF NOT EXISTS provider_player_id TEXT;

      -- Uniqueness MUST include source so different source tiers (e.g.
      -- SportsGameOdds vs BettingPros) can coexist for the same
      -- (season, scope, player_key, market, sportsbook) and selectSourceTier
      -- can pick the highest-precedence one. The pre-source index would have
      -- let a BettingPros upsert overwrite an SGO row (and vice versa),
      -- destroying tier data. Drop the old index and create the source-scoped
      -- one. Idempotent + safe: existing rows are single-source per key, so the
      -- new unique index cannot collide; guarded with IF (NOT) EXISTS.
      DROP INDEX IF EXISTS player_prop_lines_unique_idx;
      CREATE UNIQUE INDEX IF NOT EXISTS player_prop_lines_unique_idx
        ON player_prop_lines (season, scope, player_key, market, sportsbook, source);

      -- Provider/upload rows that couldn't be matched to a canonical player.
      -- Recorded so unmatched data is never silently discarded.
      CREATE TABLE IF NOT EXISTS player_prop_unmatched (
        id SERIAL PRIMARY KEY,
        raw_name TEXT NOT NULL,
        sportsbook TEXT NOT NULL,
        market TEXT NOT NULL,
        season INT NOT NULL,
        reason TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- WEEKLY NFL betting odds (Milestone 2 - the weekly board). A SEPARATE,
      -- properly-scoped store from player_prop_lines: weekly rows carry
      -- scope='weekly' and NEVER enter any season-long projection/consensus.
      -- One row per (provider event id, market key, side, player id, book) so a
      -- future parlay builder can reference any event/market/selection/book/odds
      -- without a rebuild. Upserted in place by the weekly refresh pipeline.
      CREATE TABLE IF NOT EXISTS weekly_odds_lines (
        id SERIAL PRIMARY KEY,
        provider_event_id TEXT NOT NULL,
        league TEXT NOT NULL DEFAULT 'NFL',
        season INT NOT NULL,
        week INT,
        week_type TEXT NOT NULL DEFAULT 'regular',
        event_start TIMESTAMPTZ,
        home_team TEXT NOT NULL,
        away_team TEXT NOT NULL,
        market_key TEXT NOT NULL,
        market_scope TEXT NOT NULL DEFAULT 'weekly',
        market_class TEXT NOT NULL,
        side TEXT NOT NULL,
        player_name TEXT,
        provider_player_id TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'game',
        sportsbook TEXT NOT NULL,
        line DOUBLE PRECISION,
        odds INT NOT NULL,
        available BOOLEAN NOT NULL DEFAULT TRUE,
        last_updated TIMESTAMPTZ NOT NULL,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS weekly_odds_lines_unique_idx
        ON weekly_odds_lines (provider_event_id, market_key, side, provider_player_id, sportsbook);
      CREATE INDEX IF NOT EXISTS weekly_odds_lines_week_idx
        ON weekly_odds_lines (season, week, week_type);
      CREATE INDEX IF NOT EXISTS weekly_odds_lines_event_idx
        ON weekly_odds_lines (provider_event_id);

      CREATE TABLE IF NOT EXISTS weekly_odds_budget (
        month_key TEXT PRIMARY KEY,
        estimated_entities INT NOT NULL DEFAULT 0,
        run_count INT NOT NULL DEFAULT 0,
        last_usage_observed INT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- Authenticated cross-device Draft Profile sync. One row per Clerk user,
      -- keyed by clerk_user_id. The library column holds the serialized profile
      -- library; the revision column drives optimistic-concurrency (a PUT only
      -- applies when the stored revision matches the client's expected one).
      CREATE TABLE IF NOT EXISTS user_draft_profiles (
        clerk_user_id TEXT PRIMARY KEY,
        library JSONB NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    logger.info("App schema migration complete");
  } finally {
    await pool.end();
  }
}
