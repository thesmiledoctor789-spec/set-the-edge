# Admin cutover — repair build, not completed cutover

## Production findings (2026-11-08 UTC)

- Verified production origin: https://sundayledger.net.
- `/admin/` HTML is `no-store`. Its hashed CSS/JS assets return 200 with
  correct CSS/JavaScript MIME types and one-year immutable caching.
- No CSP header was present on the inspected admin HTML; no registered service
  worker was found by the production browser.
- Production's bootstrap loads the admin JavaScript but omits the admin
  stylesheet from the conditional import's preload dependencies. The resulting
  button computed style is block/transparent, not the intended styled flex
  button. Development CSS injection did not reproduce this.
- The runtime investigation found `review_flags` iterating unit-summary keys as
  if they were player records (`str` has no `.get`). This causes state-handler
  errors. It does not prove the exact 30-second audit timeout was that exception.
- Production's `ledger_workflow_jobs_kind_check` excludes `admin`; development's
  includes it. However, `explainSchemaDiff()` returned `hasDiff: false` and no
  migration statements. Do not claim that the queue migration will run until
  this discrepancy is resolved through Publish. No production DDL was run.

## Workspace repairs

- Scoped admin styles are loaded by the hashed HTML entry CSS, independently of
  dynamic-import preloading. No private API code/data is added to the public UI.
- Diagnostics has browser-side checks for loaded CSS and executed hashed
  JavaScript; these are not database lock guards.
- Player-level availability snapshots and unit summaries are distinguished.
  Unknown comparisons are flagged for review, not interpreted as no absences.
- Today displays failed latest Final QB validation fixes, including
  “Set SEA starting QB, then run Final again”; these games are not advertised as
  ready to lock. Dismissing a job does not erase the blocker. Existing fresh
  lock-review guards are unchanged.

## Verification and gates

- Python: 608 passed, one existing Starlette deprecation warning.
- TypeScript: passed.
- `scripts/check_admin_build.mjs` loads the actual Vite production output at
  both `/admin/` and `/admin-next/`, verifies hashed CSS/JS and applied button
  styles. It does not connect to a database or accept command writes.
- Production evidence in `generated-artifacts/admin-production-before/` is
  **before-fix** evidence. The corrected build has not been published by Agent.
- Full production acceptance screenshots/timings and control checks remain
  pending. The authenticated audit logged in but stopped at the state timeout.
- No production dry-run insert was attempted; no test pick row was inserted.
- Lock authority was not switched. Streamlit and `/admin-legacy` remain.

The owner must click Publish for the repair build. After publishing, verify the
live assets, state API and queue constraint before proceeding with the requested
rollback-only lock test or authority change. If any gate fails, retain legacy.
