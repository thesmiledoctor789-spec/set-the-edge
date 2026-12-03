CREATE TABLE IF NOT EXISTS ledger_market_state (
    singleton integer PRIMARY KEY CHECK(singleton=1),
    last_attempt_at timestamptz,
    last_pulled_at timestamptz,
    quota_checked_at timestamptz,
    remaining integer,
    last_error text
);
CREATE TABLE IF NOT EXISTS ledger_market_pulls (
    id text PRIMARY KEY,
    pulled_at timestamptz NOT NULL,
    reason text NOT NULL,
    status text NOT NULL,
    remaining integer,
    credits_used integer,
    payload jsonb NOT NULL,
    error text
);
CREATE TABLE IF NOT EXISTS ledger_market_quotes (
    id bigserial PRIMARY KEY,
    pull_id text NOT NULL REFERENCES ledger_market_pulls(id),
    pulled_at timestamptz NOT NULL,
    game_id text NOT NULL,
    event_id text NOT NULL,
    book text NOT NULL,
    market text NOT NULL CHECK(market IN ('spreads','totals','h2h')),
    side text NOT NULL CHECK(side IN ('home','away','over','under')),
    number double precision,
    price double precision NOT NULL,
    source_updated_at timestamptz,
    UNIQUE(pull_id,game_id,book,market,side)
);
CREATE INDEX IF NOT EXISTS ledger_market_quotes_game_time ON ledger_market_quotes(game_id,pulled_at);
CREATE TABLE IF NOT EXISTS ledger_market_milestones (
    id bigserial PRIMARY KEY,
    game_id text NOT NULL,
    kind text NOT NULL CHECK(kind IN ('open','first_sim','lock','close')),
    anchor text NOT NULL,
    at timestamptz NOT NULL,
    payload jsonb NOT NULL,
    UNIQUE(game_id,kind,anchor)
);
CREATE TABLE IF NOT EXISTS ledger_market_jobs (
    slot text PRIMARY KEY,
    planned_at timestamptz NOT NULL,
    status text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    message text
);
ALTER TABLE ledger_market_jobs ADD COLUMN IF NOT EXISTS started_at timestamptz NOT NULL DEFAULT now();
CREATE OR REPLACE FUNCTION ledger_reject_market_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Market evidence is append-only';
END;
$$;
DROP TRIGGER IF EXISTS ledger_market_pulls_immutable ON ledger_market_pulls;
CREATE TRIGGER ledger_market_pulls_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_market_pulls
FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_market_mutation();
DROP TRIGGER IF EXISTS ledger_market_quotes_immutable ON ledger_market_quotes;
CREATE TRIGGER ledger_market_quotes_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_market_quotes
FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_market_mutation();
DROP TRIGGER IF EXISTS ledger_market_milestones_immutable ON ledger_market_milestones;
CREATE TRIGGER ledger_market_milestones_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_market_milestones
FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_market_mutation();
