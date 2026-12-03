-- Apply in DEVELOPMENT; production schema is managed by Publish.
-- Separate append-only observations from the current editable simulation view.
CREATE TABLE IF NOT EXISTS ledger_simulation_history (
    id bigserial PRIMARY KEY,
    run_key text NOT NULL UNIQUE,
    game_id text NOT NULL,
    season integer NOT NULL,
    week integer NOT NULL,
    tier text NOT NULL CHECK (tier IN ('Unlocked','Retro')),
    model_version text NOT NULL,
    bundle_id text NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT now(),
    as_of timestamptz NOT NULL,
    inputs jsonb NOT NULL,
    results jsonb NOT NULL,
    market jsonb NOT NULL,
    provenance jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS ledger_sim_history_period ON ledger_simulation_history(season,week,game_id,saved_at DESC);
CREATE TABLE IF NOT EXISTS ledger_retro_gaps (
    game_id text PRIMARY KEY,
    season integer NOT NULL,
    week integer NOT NULL,
    reason text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
-- Existing observations are not invented/re-timestamped. Missing market
-- provenance stays missing and is excluded from grades until reconstructable.
INSERT INTO ledger_simulation_history
    (run_key,game_id,season,week,tier,model_version,bundle_id,saved_at,as_of,inputs,results,market,provenance)
SELECT 'legacy:'||game_id||':'||simmed_at::text, game_id,
       (results->'summary'->>'season')::integer,
       (results->'summary'->>'week')::integer, 'Unlocked',
       results->>'model_version', bundle_id, simmed_at, simmed_at,
       inputs,results,coalesce(results->'market',jsonb_build_object(
         'spread',CASE WHEN inputs->>'manual_spread' IS NULL THEN results->'summary'->'consensus_spread' ELSE NULL END,
         'total',CASE WHEN inputs->>'manual_total' IS NULL THEN results->'summary'->'consensus_total' ELSE NULL END,
         'spread_source',CASE WHEN inputs->>'manual_spread' IS NULL THEN 'Original sim consensus' ELSE 'Missing original consensus (manual comparison used)' END,
         'total_source',CASE WHEN inputs->>'manual_total' IS NULL THEN 'Original sim consensus' ELSE 'Missing original consensus (manual comparison used)' END)),
       '{"source":"existing saved simulation; original server time"}'::jsonb
FROM ledger_simulations
ON CONFLICT (run_key) DO NOTHING;
