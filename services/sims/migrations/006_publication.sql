-- Additive display storage only. Apply in development; Publish handles production tables.
CREATE TABLE IF NOT EXISTS ledger_public_versions (
    id bigserial PRIMARY KEY,
    game_id text NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    payload jsonb NOT NULL,
    CHECK (payload->>'game_id' = game_id)
);
CREATE INDEX IF NOT EXISTS ledger_public_latest ON ledger_public_versions(game_id,id DESC);
CREATE TABLE IF NOT EXISTS ledger_public_views (
    day date NOT NULL,
    path text NOT NULL,
    views bigint NOT NULL CHECK (views >= 0),
    PRIMARY KEY(day,path)
);
-- Private recovery evidence; public reader has NO privileges here.
CREATE TABLE IF NOT EXISTS ledger_public_lock_outbox (
    game_id text PRIMARY KEY,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    error text
);
-- Version rows are immutable just like their reviewed evidence, but do not
-- replace or change the official pick schema.
CREATE OR REPLACE FUNCTION ledger_public_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Published versions are immutable'; END $$;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='ledger_public_no_update') THEN
  CREATE TRIGGER ledger_public_no_update BEFORE UPDATE OR DELETE ON ledger_public_versions
  FOR EACH ROW EXECUTE FUNCTION ledger_public_immutable();
 END IF;
END $$;
