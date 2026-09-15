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
	CONSTRAINT "league_settings_versions_league_revision_key" UNIQUE("league_id","revision")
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
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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
	CONSTRAINT "league_teams_league_team_key" UNIQUE("league_id","team_key"),
	CONSTRAINT "league_teams_league_id_id_key" UNIQUE("league_id","id")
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

CREATE TABLE "roster_snapshot_players" (
	"id" text PRIMARY KEY NOT NULL,
	"snapshot_id" text NOT NULL,
	"league_id" text NOT NULL,
	"team_id" text NOT NULL,
	"canonical_player_id" text NOT NULL,
	"roster_status" text NOT NULL,
	"lineup_status" text,
	"provider_player_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roster_snapshot_players_snapshot_player_key" UNIQUE("snapshot_id","canonical_player_id")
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
	CONSTRAINT "roster_snapshots_league_team_period_key" UNIQUE("league_id","team_id","scoring_period","captured_at"),
	CONSTRAINT "roster_snapshots_id_league_team_key" UNIQUE("id","league_id","team_id"),
	CONSTRAINT "roster_snapshots_id_league_key" UNIQUE("id","league_id")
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

CREATE TABLE "player_aliases" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_player_id" text NOT NULL,
	"provider" text,
	"alias" text NOT NULL,
	"normalized_alias" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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

ALTER TABLE "league_imports" ADD CONSTRAINT "league_imports_clerk_user_id_users_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."users"("clerk_user_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_imports" ADD CONSTRAINT "league_imports_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_settings_versions" ADD CONSTRAINT "league_settings_versions_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_sync_runs" ADD CONSTRAINT "league_sync_runs_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "league_sync_runs" ADD CONSTRAINT "league_sync_runs_snapshot_same_league_fk" FOREIGN KEY ("snapshot_id","league_id") REFERENCES "public"."roster_snapshots"("id","league_id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "league_sync_runs" ADD CONSTRAINT "league_sync_runs_settings_revision_fk" FOREIGN KEY ("league_id","settings_revision") REFERENCES "public"."league_settings_versions"("league_id","revision") ON DELETE no action ON UPDATE no action;
ALTER TABLE "league_teams" ADD CONSTRAINT "league_teams_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_snapshot_id_roster_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."roster_snapshots"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshot_players" ADD CONSTRAINT "roster_snapshot_players_snapshot_team_same_league_fk" FOREIGN KEY ("snapshot_id","league_id","team_id") REFERENCES "public"."roster_snapshots"("id","league_id","team_id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_settings_revision_fk" FOREIGN KEY ("league_id","settings_revision") REFERENCES "public"."league_settings_versions"("league_id","revision") ON DELETE no action ON UPDATE no action;
ALTER TABLE "roster_snapshots" ADD CONSTRAINT "roster_snapshots_team_same_league_fk" FOREIGN KEY ("league_id","team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "user_leagues" ADD CONSTRAINT "user_leagues_clerk_user_id_users_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."users"("clerk_user_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_leagues" ADD CONSTRAINT "user_leagues_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_leagues" ADD CONSTRAINT "user_leagues_selected_team_same_league_fk" FOREIGN KEY ("league_id","selected_team_id") REFERENCES "public"."league_teams"("league_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "player_aliases" ADD CONSTRAINT "player_aliases_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "player_legacy_ids" ADD CONSTRAINT "player_legacy_ids_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "player_provider_ids" ADD CONSTRAINT "player_provider_ids_canonical_player_id_canonical_players_id_fk" FOREIGN KEY ("canonical_player_id") REFERENCES "public"."canonical_players"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "league_imports_league_idx" ON "league_imports" USING btree ("league_id");
CREATE INDEX "league_imports_user_idx" ON "league_imports" USING btree ("clerk_user_id");
CREATE INDEX "league_settings_versions_league_idx" ON "league_settings_versions" USING btree ("league_id","revision" DESC NULLS LAST);
CREATE INDEX "league_sync_runs_league_started_idx" ON "league_sync_runs" USING btree ("league_id","started_at" DESC NULLS LAST);
CREATE UNIQUE INDEX "league_teams_provider_id_idx" ON "league_teams" USING btree ("league_id","provider_team_id");
CREATE INDEX "league_teams_league_idx" ON "league_teams" USING btree ("league_id");
CREATE UNIQUE INDEX "leagues_provider_identity_idx" ON "leagues" USING btree ("provider","provider_league_id","season");
CREATE INDEX "leagues_provider_idx" ON "leagues" USING btree ("provider");
CREATE INDEX "leagues_season_idx" ON "leagues" USING btree ("season");
CREATE INDEX "roster_snapshot_players_league_idx" ON "roster_snapshot_players" USING btree ("league_id");
CREATE INDEX "roster_snapshots_league_period_idx" ON "roster_snapshots" USING btree ("league_id","scoring_period");
CREATE INDEX "user_leagues_user_idx" ON "user_leagues" USING btree ("clerk_user_id");
CREATE INDEX "user_leagues_league_idx" ON "user_leagues" USING btree ("league_id");
CREATE INDEX "canonical_players_name_idx" ON "canonical_players" USING btree ("display_name");
CREATE INDEX "canonical_players_position_team_idx" ON "canonical_players" USING btree ("position","nfl_team");
CREATE UNIQUE INDEX "player_aliases_provider_normalized_key" ON "player_aliases" USING btree (coalesce("provider", '__global__'),"normalized_alias","canonical_player_id");
CREATE INDEX "player_aliases_normalized_idx" ON "player_aliases" USING btree ("normalized_alias");
CREATE INDEX "player_legacy_ids_player_idx" ON "player_legacy_ids" USING btree ("canonical_player_id");
CREATE INDEX "player_provider_ids_player_idx" ON "player_provider_ids" USING btree ("canonical_player_id");
