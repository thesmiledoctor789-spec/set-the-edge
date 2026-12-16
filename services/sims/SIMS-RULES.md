# Sunday Ledger

NFL game simulations, published picks, props and recap graphics at
sundayledger.net. A React admin (`/admin`) and public site, with a Python API,
worker and model.

**Read `docs/core.md` first.** It is the current operating model.

## Rules for any change

- Keep it simple. The owner wants a small, reliable core, not more workflow.
- Do not bring back a review step, a lock step, a shadow track, cutover tools or
  a diagnostics page. They were removed on purpose.
- A finished sim publishes in the same job, under the change rules in
  `docs/core.md`. Do not add approvals in front of that.
- Do not change model math, fitted parameters or grading rules unless the owner
  asks for that specifically.
- Published picks and grades are append-only. Never edit or delete them.
- Never load whole job rows for a list or a poll. Use `workflow_store.jobs_brief`,
  `slot_rows`, `slots` or a SQL projection (job results are 0.4 to 4 MB each).
- The website process must stay light: it serves pages and queues jobs. Long or
  heavy work belongs in a job.
- Error messages are for the owner: say what happened and what to do, in plain words.

## Run and operate

- Production entry point: `python -m src.simlab_server` (admin API plus a
  supervised worker process). The public site is `python -m src.public_site_server`.
- Python deps: `UV_PROJECT_ENVIRONMENT="$PWD/.pythonlibs" uv sync --frozen`.
- Frontend: `pnpm install --frozen-lockfile`, then
  `pnpm --filter @workspace/sunday-ledger-public run build`.
- Tests: `python -m pytest tests` and `pnpm run typecheck`.
- Models are bundled in App Storage; picks, jobs and settings are in PostgreSQL.
- Do not run scaffold database-push commands against the existing database.
- Never provision production roles, grants or passwords from startup, builds or migrations.

## Layout

- `src/` Python: model, sims, queue and worker, admin API, publication, grading.
- `artifacts/sunday-ledger-public/` React app: the public site and the admin (`src/admin`).
- `scripts/` render scripts (replay video, recaps, game card) and `scripts/dev` for local runs.
- `migrations/` SQL schema. `docs/` design notes; `docs/core.md` is current.
