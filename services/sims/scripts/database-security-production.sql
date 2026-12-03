-- MANUAL database-admin setup in Database -> Production -> SQL console.
-- Publish copies tables, but not these trigger/function/role/grant objects.
-- Run this entire DO statement as ONE selection. It is atomic and safe twice.
-- No picks, shadow evidence, activation timestamps, or passwords are changed.
-- Never run automatically during startup, a build, or an HTTP request.
-- Required tables must already have been created by normal Publish.
DO $security_setup$
DECLARE required_table text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '30s', true);
  PERFORM set_config('search_path', 'public,pg_catalog', true);
  FOREACH required_table IN ARRAY ARRAY[
    'ledger_picks', 'ledger_market_pulls', 'ledger_market_quotes',
    'ledger_market_milestones', 'ledger_prop_quotes', 'ledger_public_versions',
    'ledger_shadow_control', 'ledger_shadow_runs', 'ledger_shadow_props',
    'ledger_shadow_actuals', 'ledger_workflow_jobs'
  ] LOOP
    IF to_regclass('public.' || required_table) IS NULL THEN
      RAISE EXCEPTION 'Missing table %. Publish the normal table schema first.', required_table;
    END IF;
  END LOOP;

  -- Bodies and trigger events match the development migrations exactly.
  EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.ledger_reject_pick_mutation() RETURNS trigger
LANGUAGE plpgsql AS $function$
BEGIN
    RAISE EXCEPTION 'Official picks are append-only: update, delete and truncate are forbidden';
END;
$function$;
  $ddl$;
  EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.ledger_reject_market_mutation() RETURNS trigger
LANGUAGE plpgsql AS $function$
BEGIN
    RAISE EXCEPTION 'Market evidence is append-only';
END;
$function$;
  $ddl$;
  EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.ledger_public_immutable() RETURNS trigger
LANGUAGE plpgsql AS $function$
BEGIN RAISE EXCEPTION 'Published versions are immutable'; END
$function$;
  $ddl$;
  EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.ledger_shadow_guard() RETURNS trigger
LANGUAGE plpgsql AS $function$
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
END
$function$;
  $ddl$;

  -- Transactional replacement: an error rolls back every replacement.
  DROP TRIGGER IF EXISTS ledger_picks_immutable ON public.ledger_picks;
  CREATE TRIGGER ledger_picks_immutable BEFORE UPDATE OR DELETE ON public.ledger_picks
    FOR EACH ROW EXECUTE FUNCTION public.ledger_reject_pick_mutation();
  DROP TRIGGER IF EXISTS ledger_picks_no_truncate ON public.ledger_picks;
  CREATE TRIGGER ledger_picks_no_truncate BEFORE TRUNCATE ON public.ledger_picks
    FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_pick_mutation();
  DROP TRIGGER IF EXISTS ledger_market_pulls_immutable ON public.ledger_market_pulls;
  CREATE TRIGGER ledger_market_pulls_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.ledger_market_pulls
    FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_market_mutation();
  DROP TRIGGER IF EXISTS ledger_market_quotes_immutable ON public.ledger_market_quotes;
  CREATE TRIGGER ledger_market_quotes_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.ledger_market_quotes
    FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_market_mutation();
  DROP TRIGGER IF EXISTS ledger_market_milestones_immutable ON public.ledger_market_milestones;
  CREATE TRIGGER ledger_market_milestones_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.ledger_market_milestones
    FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_market_mutation();
  DROP TRIGGER IF EXISTS ledger_prop_quotes_immutable ON public.ledger_prop_quotes;
  CREATE TRIGGER ledger_prop_quotes_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.ledger_prop_quotes
    FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_market_mutation();
  DROP TRIGGER IF EXISTS ledger_public_no_update ON public.ledger_public_versions;
  CREATE TRIGGER ledger_public_no_update BEFORE UPDATE OR DELETE ON public.ledger_public_versions
    FOR EACH ROW EXECUTE FUNCTION public.ledger_public_immutable();
  DROP TRIGGER IF EXISTS ledger_shadow_runs_guard ON public.ledger_shadow_runs;
  CREATE TRIGGER ledger_shadow_runs_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ledger_shadow_runs
    FOR EACH ROW EXECUTE FUNCTION public.ledger_shadow_guard();
  DROP TRIGGER IF EXISTS ledger_shadow_props_guard ON public.ledger_shadow_props;
  CREATE TRIGGER ledger_shadow_props_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ledger_shadow_props
    FOR EACH ROW EXECUTE FUNCTION public.ledger_shadow_guard();

  -- Same restricted-reader policy as public-role-production.sql.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ledger_public_reader') THEN
    CREATE ROLE ledger_public_reader LOGIN NOINHERIT NOSUPERUSER
      NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname='ledger_public_reader'
    AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit
         OR rolreplication OR rolbypassrls OR NOT rolcanlogin)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member=(SELECT oid FROM pg_roles WHERE rolname='ledger_public_reader')
  ) THEN
    RAISE EXCEPTION 'Reader role has unexpected attributes/memberships; nothing applied. Review its permissions.';
  END IF;
  ALTER ROLE ledger_public_reader SET default_transaction_read_only = on;
  ALTER ROLE ledger_public_reader SET statement_timeout = '1500ms';
  GRANT USAGE ON SCHEMA public TO ledger_public_reader;
  GRANT SELECT ON public.ledger_public_versions TO ledger_public_reader;
  REVOKE ALL ON public.ledger_shadow_control, public.ledger_shadow_runs,
    public.ledger_shadow_props, public.ledger_shadow_actuals FROM PUBLIC;
  REVOKE ALL ON public.ledger_shadow_control, public.ledger_shadow_runs,
    public.ledger_shadow_props, public.ledger_shadow_actuals FROM ledger_public_reader;
  REVOKE ALL ON SEQUENCE public.ledger_shadow_runs_id_seq, public.ledger_shadow_props_id_seq FROM PUBLIC;
  REVOKE ALL ON SEQUENCE public.ledger_shadow_runs_id_seq, public.ledger_shadow_props_id_seq FROM ledger_public_reader;
  IF has_schema_privilege('ledger_public_reader','public','CREATE')
    OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
      AND (
        (c.relname<>'ledger_public_versions'
         AND (has_table_privilege('ledger_public_reader',c.oid,'SELECT')
              OR has_any_column_privilege('ledger_public_reader',c.oid,'SELECT')))
        OR has_table_privilege('ledger_public_reader',c.oid,
                              'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        OR has_any_column_privilege('ledger_public_reader',c.oid,'INSERT,UPDATE,REFERENCES')
      )
    ) THEN
    RAISE EXCEPTION 'Reader has unexpected effective privileges; nothing applied. Review its permissions.';
  END IF;
END
$security_setup$;
