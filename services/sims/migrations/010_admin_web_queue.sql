-- Development schema source. Managed production changes go through Publish.
-- No trigger/role provisioning and no cutover occurs here.
ALTER TABLE ledger_workflow_jobs DROP CONSTRAINT IF EXISTS ledger_workflow_jobs_kind_check;
ALTER TABLE ledger_workflow_jobs ADD CONSTRAINT ledger_workflow_jobs_kind_check
CHECK (kind IN ('weekly','injuries','initial','final','game_day','news','kit','admin'));
