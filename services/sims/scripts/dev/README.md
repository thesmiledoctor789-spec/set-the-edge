# Local development harness

Runs the real admin (model, database, job queue, worker, API and built frontend)
outside Replit. Only two things are faked: Replit Object Storage (a local
folder) and The Odds API (lines come from the nflverse schedule file, so no
credits are spent).

Nothing here runs in a deployment: the fakes require `LEDGER_DEV_FAKES=1` and
refuse to load when `REPLIT_DEPLOYMENT=1`.

## One-time setup

1. A local PostgreSQL with the schema: apply `migrations/*.sql` in order.
2. Build this week's model data and save it to the local store:

   ```
   export LEDGER_DEV_FAKES=1 PYTHONPATH=scripts/dev:. SIMLAB_DATABASE=true SIMLAB_ENABLED=true DATABASE_URL=postgresql://...
   python -m src.workflow_refresh_phase sources 2026 <week>
   python -m src.workflow_refresh_phase pipeline 2026 <week>
   python -m src.workflow_refresh_phase players 2026 <week>
   python -m src.workflow_refresh_phase bundle 2026 <week>
   ```

   A team whose default quarterback cannot be resolved needs a QB override row
   first (the error names the team).

3. Build the frontend: `pnpm --filter @workspace/sunday-ledger-public run build`.

## Run

```
export LEDGER_DEV_FAKES=1 PYTHONPATH=scripts/dev:. SIMLAB_DATABASE=true SIMLAB_ENABLED=true \
       DATABASE_URL=postgresql://... APP_PASSWORD=dev ADMIN_TEST_MODE=true NODE_ENV=production-local \
       WORKFLOW_ENABLED=true ODDS_API_KEY=dev PORT=5055
python -m src.simlab_server
```

Then open http://localhost:5055/admin/ and sign in with the password `dev`.
