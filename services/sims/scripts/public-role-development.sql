-- DEVELOPMENT ONLY role setup. Roles/grants are not copied by schema publishing.
-- Production provisioning is an explicit database-admin step, never startup DDL.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ledger_public_reader') THEN
  CREATE ROLE ledger_public_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
END $$;
ALTER ROLE ledger_public_reader SET default_transaction_read_only = on;
ALTER ROLE ledger_public_reader SET statement_timeout = '1500ms';
GRANT USAGE ON SCHEMA public TO ledger_public_reader;
GRANT SELECT ON ledger_public_versions TO ledger_public_reader;
