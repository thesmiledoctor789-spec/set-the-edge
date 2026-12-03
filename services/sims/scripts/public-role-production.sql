-- MANUAL database-admin operation in Replit's PRODUCTION SQL console.
-- Never invoke from startup, deployment builds, migrations, or public requests.
-- No tables, model data, picks, or published records are changed.
-- Read docs/public-reader-production.md before executing.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.ledger_public_versions') IS NULL THEN
    RAISE EXCEPTION 'Publication table missing: publish the schema first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ledger_public_reader') THEN
    CREATE ROLE ledger_public_reader LOGIN NOINHERIT NOSUPERUSER
      NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  -- Do not silently repurpose an existing privileged role.
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname='ledger_public_reader'
    AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit
         OR rolreplication OR rolbypassrls OR NOT rolcanlogin)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member=(SELECT oid FROM pg_roles WHERE rolname='ledger_public_reader')
  ) THEN
    RAISE EXCEPTION 'Existing reader role is not restricted; stop and review';
  END IF;
END $$;
ALTER ROLE ledger_public_reader SET default_transaction_read_only = on;
ALTER ROLE ledger_public_reader SET statement_timeout = '1500ms';
GRANT USAGE ON SCHEMA public TO ledger_public_reader;
GRANT SELECT ON public.ledger_public_versions TO ledger_public_reader;
DO $$
BEGIN
  IF has_schema_privilege('ledger_public_reader','public','CREATE')
    OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
      AND (
        (c.relname<>'ledger_public_versions'
         AND has_table_privilege('ledger_public_reader',c.oid,'SELECT'))
        OR has_table_privilege('ledger_public_reader',c.oid,
                              'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      )
    ) THEN
    RAISE EXCEPTION 'Reader has unexpected effective privileges; transaction rolled back';
  END IF;
END $$;
COMMIT;
-- Set the password separately in the production SQL console as documented.
-- Never commit a filled-in password statement to this file.
