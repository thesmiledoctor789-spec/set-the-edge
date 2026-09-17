-- PHASE 13 PRODUCTION ADDITIVE REVIEW REFERENCE ONLY — DO NOT EXECUTE BLINDLY.
-- Captured from the actual cached development-to-production schema diff reviewed
-- September 17, 2026. It is evidence for release review, not an idempotent or
-- ordered migration runner. The 94 statements below intentionally preserve the
-- exact reviewed shape: 20 CREATE TABLE, 42 ADD CONSTRAINT, and 32 CREATE INDEX.
--
-- Prerequisites: the target must be the separately authorized managed production
-- database; public.users must already exist with clerk_user_id as its primary key;
-- all 20 listed League/identity/market-value tables must still be absent; and a new
-- managed Publish diff must be checked for drift, naming conflicts, and data-loss
-- warnings immediately before release. Apply through managed Publish only. Do not
-- replay this file manually, do not add idempotency guards, and do not treat a
-- partially applied target as safe. Any changed prerequisite requires fresh review.

CREATE TABLE "league_settings_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"revision" integer NOT NULL,
	"scoring_format" text NOT NULL,
	"ppr_value" numeric,
	"team_count" integer NOT NULL,
	"qb_slots" integer NOT NULL,
	"rb_slots" integer NOT NULL,
	"wr_slots" integer NOT NULL,
	"te_slots" integer NOT NULL,
	"flex_slots" integer NOT NULL,
	"superflex" boolean NOT NULL,
	"k_slots" integer NOT NULL,
	"def_slots" integer NOT NULL,
	"bench_spots" integer NOT NULL,
	"values" jsonb NOT NULL,
	"source" text NOT NULL,
	"effective_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"material_fingerprint" text,
	CONSTRAINT "league_settings_versions_league_revision_key" UNIQUE("league_id","revision")
);

CREATE TABLE "league_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"clerk_user_id" text NOT NULL,
	"league_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"provider" text NOT NULL,
	"raw_snapshot" jsonb,
	"local_identity_namespace" text,
	"request_fingerprint" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_imports_user_idempotency_key" UNIQUE("clerk_user_id","idempotency_key")
);

CREATE TABLE "user_leagues" (
	"clerk_user_id" text NOT NULL,
	"league_id" text NOT NULL,
	"selected_team_id" text,
	"role" text DEFAULT 'owner' NOT NULL,
	"ownership_verified" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_leagues_user_league_key" UNIQUE("clerk_user_id","league_id"),
	CONSTRAINT "user_leagues_user_league_team_key" UNIQUE("clerk_user_id","league_id","selected_team_id")
);

CREATE TABLE "player_aliases" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_player_id" text NOT NULL,
	"provider" text,
	"alias" text NOT NULL,
	"normalized_alias" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "roster_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"team_id" text NOT NULL,
	"settings_revision" integer,
	"scoring_period" integer,
	"source" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"content_fingerprint" text,
	CONSTRAINT "roster_snapshots_id_league_key" UNIQUE("id","league_id"),
	CONSTRAINT "roster_snapshots_id_league_team_key" UNIQUE("id","league_id","team_id"),
	CONSTRAINT "roster_snapshots_league_team_period_key" UNIQUE("league_id","team_id","scoring_period","captured_at")
);

CREATE TABLE "canonical_players" (
	"id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"position" text,
	"nfl_team" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"identity_source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "league_members" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_user_id" text NOT NULL,
	"clerk_user_id" text,
	"team_id" text,
	"display_name" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_members_provider_identity_key" UNIQUE("league_id","provider","provider_user_id")
);

CREATE TABLE "league_teams" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"provider_team_id" text,
	"team_key" text NOT NULL,
	"name" text NOT NULL,
	"manager_name" text,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_teams_league_id_id_key" UNIQUE("league_id","id"),
	CONSTRAINT "league_teams_league_team_key" UNIQUE("league_id","team_key")
);

CREATE TABLE "league_trade_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"trades" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "roster_snapshot_players" (
	"id" text PRIMARY KEY NOT NULL,
	"snapshot_id" text NOT NULL,
	"league_id" text NOT NULL,
	"team_id" text NOT NULL,
	"canonical_player_id" text,
	"roster_status" text NOT NULL,
	"lineup_status" text,
	"provider_player_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolution_status" text DEFAULT 'UNRESOLVED' NOT NULL,
	"resolution_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"raw_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "roster_snapshot_players_snapshot_player_key" UNIQUE("snapshot_id","canonical_player_id")
);

CREATE TABLE "player_legacy_ids" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_player_id" text NOT NULL,
	"source" text NOT NULL,
	"legacy_player_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_legacy_ids_source_identity_key" UNIQUE("source","legacy_player_id")
);

CREATE TABLE "league_sync_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"provider" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"status" text NOT NULL,
	"records_fetched" integer,
	"records_accepted" integer,
	"error" text,
	"snapshot_id" text,
	"settings_revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"season" text NOT NULL,
	"week" integer,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL
);

CREATE TABLE "roster_snapshot_slots" (
	"id" text PRIMARY KEY NOT NULL,
	"snapshot_id" text NOT NULL,
	"league_id" text NOT NULL,
	"team_id" text NOT NULL,
	"slot_index" integer NOT NULL,
	"provider_player_id" text,
	"slot_status" text DEFAULT 'STARTER' NOT NULL,
	"raw_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"slot_name" text,
	CONSTRAINT "roster_snapshot_slots_snapshot_index_key" UNIQUE("snapshot_id","slot_index")
);

CREATE TABLE "player_provider_ids" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_player_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_player_id" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_provider_ids_provider_identity_key" UNIQUE("provider","provider_player_id")
);

CREATE TABLE "leagues" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"provider_league_id" text NOT NULL,
	"season" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'IMPORTED' NOT NULL,
	"last_successful_import_at" timestamp with time zone,
	"sync_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "league_matchups" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"season" text NOT NULL,
	"week" integer NOT NULL,
	"matchup_id" text NOT NULL,
	"team_id" text,
	"provider_team_id" text,
	"points" numeric,
	"custom_points" numeric,
	"completion_state" text DEFAULT 'UNKNOWN' NOT NULL,
	"content_fingerprint" text NOT NULL,
	"raw_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_matchups_content_key" UNIQUE("league_id","season","week","matchup_id","provider_team_id","content_fingerprint"),
	CONSTRAINT "league_matchups_participant_identity_key" UNIQUE("league_id","season","week","matchup_id","provider_team_id")
);

CREATE TABLE "market_value_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"context_key" text NOT NULL,
	"season" integer NOT NULL,
	"provider_version" text NOT NULL,
	"context" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_value_snapshots_provider_context_content_key" UNIQUE("provider","context_key","content_hash")
);

CREATE TABLE "league_standings" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"season" text NOT NULL,
	"week" integer,
	"team_id" text,
	"provider_team_id" text NOT NULL,
	"wins" integer,
	"losses" integer,
	"ties" integer,
	"points_for" numeric,
	"points_against" numeric,
	"content_fingerprint" text NOT NULL,
	"raw_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_standings_team_identity_key" UNIQUE("league_id","season","week","provider_team_id")
);

CREATE TABLE "market_value_snapshot_players" (
	"id" text PRIMARY KEY NOT NULL,
	"snapshot_id" text NOT NULL,
	"canonical_player_id" text,
	"provider_player_id" text NOT NULL,
	"market_value" numeric,
	"resolution_status" text NOT NULL,
	"resolution_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"raw_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_value_snapshot_players_snapshot_provider_key" UNIQUE("snapshot_id","provider_player_id"),
	CONSTRAINT "market_value_snapshot_players_value_safe_check" CHECK ((market_value IS NULL) OR ((market_value >= (0)::numeric) AND (market_value <= ('9007199254740991'::bigint)::numeric)))
);

CREATE TABLE "market_value_sync_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"provider" text NOT NULL,
	"context_key" text NOT NULL,
	"request_key" text NOT NULL,
	"season" integer,
	"context" jsonb,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"snapshot_id" text,
	"records_fetched" integer,
	"records_accepted" integer,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"retry_after_seconds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "league_settings_versions" ADD CONSTRAINT "league_settings_versions_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_imports" ADD CONSTRAINT "league_imports_clerk_user_id_users_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."users"("clerk_user_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_imports" ADD CONSTRAINT "league_imports_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_leagues" ADD CONSTRAINT "user_leagues_clerk_user_id_users_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."users"("clerk_user_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_leagues" ADD CONSTRAINT "user_leagues_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_leagues" ADD CONSTRAINT "user_leagues_selected_team_same_league_fk" FOREIGN KEY ("league_id","selected_team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "player_aliases" ADD CONSTRAINT "player_aliases_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_settings_revision_fk" FOREIGN KEY ("league_id","settings_revision") REFERENCES "public"."league_settings_versions"("league_id","revision") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "league_members" ADD CONSTRAINT "league_members_clerk_user_id_fkey" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."users"("clerk_user_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "league_members" ADD CONSTRAINT "league_members_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_members" ADD CONSTRAINT "league_members_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "league_teams" ADD CONSTRAINT "league_teams_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_trade_snapshots" ADD CONSTRAINT "league_trade_snapshots_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_canonical_player_id_canonical_players_i" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_snapshot_id_roster_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."roster_snapshots"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_snapshot_team_same_league_fk" FOREIGN KEY ("snapshot_id","league_id","team_id") REFERENCES "public"."roster_snapshots"("id","league_id","team_id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "player_legacy_ids" ADD CONSTRAINT "player_legacy_ids_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_sync_runs" ADD CONSTRAINT "league_sync_runs_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_sync_runs" ADD CONSTRAINT "league_sync_runs_settings_revision_fk" FOREIGN KEY ("league_id","settings_revision") REFERENCES "public"."league_settings_versions"("league_id","revision") ON DELETE no action ON UPDATE no action;
ALTER TABLE "league_sync_runs" ADD CONSTRAINT "league_sync_runs_snapshot_same_league_fk" FOREIGN KEY ("snapshot_id","league_id") REFERENCES "public"."roster_snapshots"("id","league_id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshot_slots" ADD CONSTRAINT "roster_snapshot_slots_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_slots" ADD CONSTRAINT "roster_snapshot_slots_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "public"."roster_snapshots"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_slots" ADD CONSTRAINT "roster_snapshot_slots_snapshot_team_same_league_fk" FOREIGN KEY ("snapshot_id","league_id","team_id") REFERENCES "public"."roster_snapshots"("id","league_id","team_id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshot_slots" ADD CONSTRAINT "roster_snapshot_slots_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_slots" ADD CONSTRAINT "roster_snapshot_slots_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "player_provider_ids" ADD CONSTRAINT "player_provider_ids_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_matchups" ADD CONSTRAINT "league_matchups_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_matchups" ADD CONSTRAINT "league_matchups_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "league_matchups" ADD CONSTRAINT "league_matchups_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "league_standings" ADD CONSTRAINT "league_standings_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_standings" ADD CONSTRAINT "league_standings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "league_standings" ADD CONSTRAINT "league_standings_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "market_value_snapshot_players" ADD CONSTRAINT "market_value_snapshot_players_canonical_player_id_fkey" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "market_value_snapshot_players" ADD CONSTRAINT "market_value_snapshot_players_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "public"."market_value_snapshots"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "market_value_sync_runs" ADD CONSTRAINT "market_value_sync_runs_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "market_value_sync_runs" ADD CONSTRAINT "market_value_sync_runs_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "public"."market_value_snapshots"("id") ON DELETE restrict ON UPDATE no action;

CREATE INDEX "league_settings_versions_league_idx" ON "league_settings_versions" USING btree ("league_id","revision" DESC NULLS LAST);
CREATE INDEX "league_imports_league_idx" ON "league_imports" USING btree ("league_id");
CREATE INDEX "league_imports_user_idx" ON "league_imports" USING btree ("clerk_user_id");
CREATE INDEX "user_leagues_league_idx" ON "user_leagues" USING btree ("league_id");
CREATE INDEX "user_leagues_user_idx" ON "user_leagues" USING btree ("clerk_user_id");
CREATE INDEX "player_aliases_normalized_idx" ON "player_aliases" USING btree ("normalized_alias");
CREATE UNIQUE INDEX "player_aliases_provider_normalized_key" ON "player_aliases" USING btree (COALESCE(provider, '__global__'::text),"normalized_alias","canonical_player_id");
CREATE INDEX "roster_snapshots_league_period_idx" ON "roster_snapshots" USING btree ("league_id","scoring_period");
CREATE UNIQUE INDEX "roster_snapshots_league_team_period_content_key" ON "roster_snapshots" USING btree ("league_id","team_id","scoring_period","content_fingerprint");
CREATE INDEX "canonical_players_name_idx" ON "canonical_players" USING btree ("display_name");
CREATE INDEX "canonical_players_position_team_idx" ON "canonical_players" USING btree ("position","nfl_team");
CREATE INDEX "league_members_clerk_idx" ON "league_members" USING btree ("clerk_user_id");
CREATE INDEX "league_members_league_idx" ON "league_members" USING btree ("league_id");
CREATE INDEX "league_teams_league_idx" ON "league_teams" USING btree ("league_id");
CREATE UNIQUE INDEX "league_teams_provider_id_idx" ON "league_teams" USING btree ("league_id","provider_team_id");
CREATE UNIQUE INDEX "league_trade_snapshots_league_idx" ON "league_trade_snapshots" USING btree ("league_id");
CREATE INDEX "roster_snapshot_players_league_idx" ON "roster_snapshot_players" USING btree ("league_id");
CREATE UNIQUE INDEX "roster_snapshot_players_snapshot_provider_key" ON "roster_snapshot_players" USING btree ("snapshot_id","provider_player_id");
CREATE INDEX "player_legacy_ids_player_idx" ON "player_legacy_ids" USING btree ("canonical_player_id");
CREATE INDEX "league_sync_runs_league_started_idx" ON "league_sync_runs" USING btree ("league_id","started_at" DESC NULLS LAST);
CREATE INDEX "roster_snapshot_slots_league_idx" ON "roster_snapshot_slots" USING btree ("league_id");
CREATE INDEX "player_provider_ids_player_idx" ON "player_provider_ids" USING btree ("canonical_player_id");
CREATE UNIQUE INDEX "leagues_provider_identity_idx" ON "leagues" USING btree ("provider","provider_league_id","season");
CREATE INDEX "leagues_provider_idx" ON "leagues" USING btree ("provider");
CREATE INDEX "leagues_season_idx" ON "leagues" USING btree ("season");
CREATE INDEX "league_matchups_league_week_idx" ON "league_matchups" USING btree ("league_id","season","week");
CREATE INDEX "market_value_snapshots_context_observed_idx" ON "market_value_snapshots" USING btree ("provider","context_key","last_observed_at" DESC NULLS FIRST);
CREATE INDEX "league_standings_league_week_idx" ON "league_standings" USING btree ("league_id","season","week");
CREATE INDEX "market_value_snapshot_players_snapshot_canonical_idx" ON "market_value_snapshot_players" USING btree ("snapshot_id","canonical_player_id");
CREATE INDEX "market_value_sync_runs_context_started_idx" ON "market_value_sync_runs" USING btree ("provider","request_key","started_at" DESC NULLS FIRST);
CREATE INDEX "market_value_sync_runs_league_started_idx" ON "market_value_sync_runs" USING btree ("league_id","started_at" DESC NULLS FIRST);
CREATE INDEX "market_value_sync_runs_request_started_idx" ON "market_value_sync_runs" USING btree ("provider","request_key","started_at" DESC NULLS FIRST);