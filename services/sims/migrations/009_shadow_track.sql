-- Private append-only evidence. No backfill, no public grants or views.
CREATE TABLE IF NOT EXISTS ledger_shadow_control (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton IS TRUE),
    enabled_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ledger_shadow_control(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS ledger_shadow_runs (
    id bigserial PRIMARY KEY,
    workflow_job_id bigint NOT NULL UNIQUE REFERENCES ledger_workflow_jobs(id),
    game_id text NOT NULL,
    season int NOT NULL,
    week int NOT NULL,
    kind text NOT NULL CHECK(kind IN ('final','news')),
    kickoff_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_shadow_period ON ledger_shadow_runs(season,week,game_id);
CREATE TABLE IF NOT EXISTS ledger_shadow_props (
    id bigserial PRIMARY KEY,
    run_id bigint NOT NULL REFERENCES ledger_shadow_runs(id),
    game_id text NOT NULL,
    kickoff_at timestamptz NOT NULL,
    entered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    entry_key text NOT NULL UNIQUE,
    payload jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_shadow_actuals (
    season int NOT NULL,
    week int NOT NULL,
    player_id text NOT NULL,
    payload jsonb NOT NULL,
    source text NOT NULL DEFAULT 'nflverse',
    refreshed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(season,week,player_id)
);
CREATE OR REPLACE FUNCTION ledger_shadow_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE parent ledger_shadow_runs%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Shadow evidence is immutable; create a separate News record';
    END IF;
    IF clock_timestamp() >= NEW.kickoff_at THEN
        RAISE EXCEPTION 'Shadow evidence cannot be recorded after kickoff';
    END IF;
    IF TG_TABLE_NAME = 'ledger_shadow_runs' THEN
        IF NOT EXISTS (
            SELECT 1 FROM ledger_workflow_jobs j, ledger_shadow_control c
            WHERE j.id=NEW.workflow_job_id AND j.kind=NEW.kind
            AND j.game_id=NEW.game_id AND j.season=NEW.season AND j.week=NEW.week
            AND j.status='running' AND j.started_at >= c.enabled_at
        ) THEN
            RAISE EXCEPTION 'Shadow track starts with new Final/News jobs only; no backfill';
        END IF;
        IF NEW.kind='news' AND NOT EXISTS(
            SELECT 1 FROM ledger_shadow_runs WHERE game_id=NEW.game_id AND kind='final'
        ) THEN
            RAISE EXCEPTION 'Start with the next Final stage, not historical News';
        END IF;
        NEW.recorded_at := clock_timestamp();
    ELSE
        SELECT * INTO parent FROM ledger_shadow_runs WHERE id=NEW.run_id;
        IF parent.id IS NULL OR parent.game_id<>NEW.game_id OR parent.kickoff_at<>NEW.kickoff_at THEN
            RAISE EXCEPTION 'Prop must reference its own shadow game and kickoff';
        END IF;
        NEW.entered_at := clock_timestamp();
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ledger_shadow_runs_guard ON ledger_shadow_runs;
CREATE TRIGGER ledger_shadow_runs_guard BEFORE INSERT OR UPDATE OR DELETE ON ledger_shadow_runs
FOR EACH ROW EXECUTE FUNCTION ledger_shadow_guard();
DROP TRIGGER IF EXISTS ledger_shadow_props_guard ON ledger_shadow_props;
CREATE TRIGGER ledger_shadow_props_guard BEFORE INSERT OR UPDATE OR DELETE ON ledger_shadow_props
FOR EACH ROW EXECUTE FUNCTION ledger_shadow_guard();
REVOKE ALL ON ledger_shadow_control,ledger_shadow_runs,ledger_shadow_props,ledger_shadow_actuals FROM PUBLIC;
REVOKE ALL ON SEQUENCE ledger_shadow_runs_id_seq,ledger_shadow_props_id_seq FROM PUBLIC;
DO $$ BEGIN
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ledger_public_reader') THEN
        REVOKE ALL ON ledger_shadow_control,ledger_shadow_runs,ledger_shadow_props,ledger_shadow_actuals
            FROM ledger_public_reader;
        REVOKE ALL ON SEQUENCE ledger_shadow_runs_id_seq,ledger_shadow_props_id_seq FROM ledger_public_reader;
    END IF;
END $$;
