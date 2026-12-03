-- Read-only. Run against Production to inspect queue compatibility.
-- Expected: all eight rows have accepted = true.
WITH required(kind) AS (
  VALUES ('weekly'), ('injuries'), ('initial'), ('final'),
         ('game_day'), ('news'), ('kit'), ('admin')
), predicates AS (
  SELECT c.conname, pg_get_constraintdef(c.oid) AS definition,
         pg_get_expr(c.conbin, c.conrelid) AS expression
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'kind'
  WHERE c.conrelid = 'public.ledger_workflow_jobs'::regclass
    AND c.contype = 'c' AND a.attnum = ANY(c.conkey)
)
SELECT r.kind,
       COALESCE(bool_and(
         (xpath('/table/row/accepted/text()', query_to_xml(
           format('SELECT (%s) IS NOT FALSE AS accepted FROM (SELECT %L::text AS kind) candidate',
                  p.expression, r.kind), false, false, '')))[1]::text::boolean
       ), false) AS accepted,
       string_agg(p.conname || ': ' || p.definition, '; ') AS constraints
FROM required r LEFT JOIN predicates p ON true
GROUP BY r.kind
ORDER BY r.kind;
