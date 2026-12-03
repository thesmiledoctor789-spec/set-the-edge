-- Derived grades may be recomputed; original forecasts and Locked picks stay immutable.
CREATE TABLE IF NOT EXISTS ledger_graded_games (
    game_id text PRIMARY KEY,
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ledger_prop_quotes (
    id bigserial PRIMARY KEY,
    game_id text NOT NULL,
    captured_at timestamptz NOT NULL DEFAULT now(),
    source text NOT NULL CHECK(source IN ('manual','odds_api')),
    payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_prop_game_time ON ledger_prop_quotes(game_id,captured_at);
CREATE TABLE IF NOT EXISTS ledger_lean_grades (
    game_id text NOT NULL,
    market text NOT NULL,
    subject text NOT NULL DEFAULT '',
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(game_id,market,subject)
);
CREATE TABLE IF NOT EXISTS ledger_prop_finals (
    season integer NOT NULL,
    week integer NOT NULL,
    player_id text NOT NULL,
    payload jsonb NOT NULL,
    refreshed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(season,week,player_id)
);
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='ledger_prop_quotes_immutable') THEN
        CREATE TRIGGER ledger_prop_quotes_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_prop_quotes
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_market_mutation();
    END IF;
END $$;
