-- Apply to DEVELOPMENT only. Replit Publish owns production schema changes.
CREATE TABLE IF NOT EXISTS ledger_picks (
    game_id text PRIMARY KEY,
    payload jsonb NOT NULL,
    inputs jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (payload->>'game_id' = game_id),
    CHECK (payload ? 'model_version' AND payload ? 'locked_at')
);
CREATE OR REPLACE FUNCTION ledger_reject_pick_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Official picks are append-only: update, delete and truncate are forbidden';
END;
$$;
DROP TRIGGER IF EXISTS ledger_picks_immutable ON ledger_picks;
CREATE TRIGGER ledger_picks_immutable BEFORE UPDATE OR DELETE ON ledger_picks
FOR EACH ROW EXECUTE FUNCTION ledger_reject_pick_mutation();
DROP TRIGGER IF EXISTS ledger_picks_no_truncate ON ledger_picks;
CREATE TRIGGER ledger_picks_no_truncate BEFORE TRUNCATE ON ledger_picks
FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_pick_mutation();
CREATE TABLE IF NOT EXISTS ledger_overrides (
    kind text NOT NULL CHECK (kind IN ('qb','player','weather')),
    season integer NOT NULL,
    week integer NOT NULL CHECK (week BETWEEN 1 AND 22),
    team text NOT NULL,
    subject text NOT NULL DEFAULT '',
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, season, week, team, subject)
);
CREATE TABLE IF NOT EXISTS ledger_scenarios (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    game_id text NOT NULL,
    bundle_id text NOT NULL,
    inputs jsonb NOT NULL,
    results jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ledger_simulations (
    game_id text PRIMARY KEY,
    bundle_id text NOT NULL,
    inputs jsonb NOT NULL,
    baseline jsonb NOT NULL,
    results jsonb NOT NULL,
    simmed_at timestamptz NOT NULL DEFAULT now()
);
-- A real app-setting row makes the development database nonempty for the
-- publish flow even when the official record has no picks yet.
CREATE TABLE IF NOT EXISTS ledger_settings (
    name text PRIMARY KEY,
    payload jsonb NOT NULL
);
INSERT INTO ledger_settings (name, payload) VALUES ('simlab_schema', '{"version":2}'::jsonb)
ON CONFLICT (name) DO NOTHING;
