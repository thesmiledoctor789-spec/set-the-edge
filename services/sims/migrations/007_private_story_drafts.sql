-- Private admin-only inputs. Never selected by publication/read-only routes.
CREATE TABLE IF NOT EXISTS ledger_story_drafts (
    game_id text PRIMARY KEY,
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
