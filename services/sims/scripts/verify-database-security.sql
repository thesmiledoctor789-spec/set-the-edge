-- READ ONLY. Run after the setup statement, and after each Publish.
-- Must return NINE rows, all PASS. Missing triggers remain visible as FAIL.
WITH required(table_name,trigger_name,function_name,event_bits) AS (VALUES
  ('ledger_picks','ledger_picks_immutable','ledger_reject_pick_mutation',27),
  ('ledger_picks','ledger_picks_no_truncate','ledger_reject_pick_mutation',34),
  ('ledger_market_pulls','ledger_market_pulls_immutable','ledger_reject_market_mutation',58),
  ('ledger_market_quotes','ledger_market_quotes_immutable','ledger_reject_market_mutation',58),
  ('ledger_market_milestones','ledger_market_milestones_immutable','ledger_reject_market_mutation',58),
  ('ledger_prop_quotes','ledger_prop_quotes_immutable','ledger_reject_market_mutation',58),
  ('ledger_public_versions','ledger_public_no_update','ledger_public_immutable',27),
  ('ledger_shadow_runs','ledger_shadow_runs_guard','ledger_shadow_guard',31),
  ('ledger_shadow_props','ledger_shadow_props_guard','ledger_shadow_guard',31)
)
SELECT r.table_name, r.trigger_name, p.proname AS actual_function,
       t.tgenabled AS enabled_mode,
       CASE WHEN t.tgenabled IN ('O','A') AND t.tgtype=r.event_bits
            AND p.proname=r.function_name AND pn.nspname='public'
            AND t.tgqual IS NULL AND t.tgnargs=0 AND t.tgattr::text=''
            AND NOT t.tgisinternal
            THEN 'PASS' ELSE 'FAIL' END AS status,
       pg_get_triggerdef(t.oid) AS definition
FROM required r
LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass('public.'||r.table_name)
                       AND t.tgname=r.trigger_name
LEFT JOIN pg_proc p ON p.oid=t.tgfoid
LEFT JOIN pg_namespace pn ON pn.oid=p.pronamespace
ORDER BY r.table_name,r.trigger_name;
