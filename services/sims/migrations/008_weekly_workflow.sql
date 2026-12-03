-- Additive private operations state. Never alter official picks or grade tables.
CREATE TABLE IF NOT EXISTS ledger_workflow_jobs (
    id bigserial PRIMARY KEY,
    slot text NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('weekly','injuries','initial','final','game_day','news','kit')),
    game_id text,
    season int NOT NULL,
    week int NOT NULL,
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','running','done','needs_review','failed')),
    planned_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    heartbeat_at timestamptz,
    progress real NOT NULL DEFAULT 0,
    message text NOT NULL DEFAULT '',
    error text,
    logs jsonb NOT NULL DEFAULT '[]',
    payload jsonb NOT NULL DEFAULT '{}',
    result jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS ledger_workflow_queue ON ledger_workflow_jobs(status,planned_at);
CREATE INDEX IF NOT EXISTS ledger_workflow_game ON ledger_workflow_jobs(game_id,kind,id DESC);
CREATE TABLE IF NOT EXISTS ledger_workflow_posted (
    game_id text PRIMARY KEY,
    kit_id bigint NOT NULL REFERENCES ledger_workflow_jobs(id),
    posted_at timestamptz NOT NULL DEFAULT now()
);
-- This is an explicit approval of media, not automatic publication of private drafts.
CREATE TABLE IF NOT EXISTS ledger_workflow_media_approval (
    game_id text PRIMARY KEY,
    official_job_id bigint NOT NULL REFERENCES ledger_workflow_jobs(id),
    approved_at timestamptz NOT NULL DEFAULT now()
);
