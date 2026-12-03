-- Apply in development only. Publish manages the production schema.
CREATE TABLE IF NOT EXISTS ledger_score_finals (
    id bigserial PRIMARY KEY,
    game_id text NOT NULL,
    season integer NOT NULL,
    home_score integer NOT NULL CHECK (home_score BETWEEN 0 AND 200),
    away_score integer NOT NULL CHECK (away_score BETWEEN 0 AND 200),
    source text NOT NULL CHECK (source IN ('nflverse', 'manual')),
    fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_score_final_game ON ledger_score_finals(game_id,id);
CREATE TABLE IF NOT EXISTS ledger_score_current (
    game_id text PRIMARY KEY,
    final_id bigint NOT NULL REFERENCES ledger_score_finals(id),
    pending_id bigint REFERENCES ledger_score_finals(id),
    confirmed_at timestamptz
);
CREATE TABLE IF NOT EXISTS ledger_score_refresh (
    season integer PRIMARY KEY,
    last_attempt_at timestamptz,
    last_refreshed_at timestamptz,
    last_error text,
    summary jsonb
);
