-- Development only. Replit Publish applies the production schema diff.
-- Widen the source vocabulary; preserve every existing score and constraint.
ALTER TABLE ledger_score_finals DROP CONSTRAINT ledger_score_finals_source_check;
ALTER TABLE ledger_score_finals ADD CONSTRAINT ledger_score_finals_source_check
    CHECK (source IN ('nflverse', 'manual', 'odds_api'));
