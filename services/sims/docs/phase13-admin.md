# Phase 13 — staged web admin

See [phase13b-verification.md](phase13b-verification.md) for the configurable
schedule, Today checklist, collapsed game sections, and current acceptance limits.

## Routing and cutover

- `/admin-next/`: new React admin in the existing public frontend build.
- `/api/admin/*`: private Python API, never the restricted public Node reader.
- `/admin/`: the same React admin, promoted at the owner's request.
- `/admin-legacy/`: retained Streamlit fallback.
- The live `admin_lock_owner` setting defaults to `legacy`. The existing advisory
  lock and immutable database guards still protect locks. Both lock entry points
  consult the same authority; only one can write.
- Do not switch until parity checks and the owner's approval. After approval,
  `python -m src.admin_cutover --surface web --approve-cutover` changes the
  authority under the existing advisory lock and checks database setup first.
  This changes locking authority, not UI routing; legacy lock calls then refuse to run.
- Keep legacy available for one clean week before considering removal.
- Production schema changes use the normal Publish flow, not startup DDL.
  The new queue kind is described by `migrations/010_admin_web_queue.sql`.
  No production schema, data, credentials, picks, or authority was changed during
  implementation.

## Runtime

`python -m src.admin_server` supervises the private API and legacy Streamlit.
Production keeps its existing scheduler/worker startup via `src.simlab_server`.
Model bundles, roster views and input defaults are cached by bundle identity;
the published pointer is polled, and changed bundles replace the cache atomically.
Page requests never refit, simulate, or make paid provider requests.

Long actions use `ledger_workflow_jobs`, including model simulations, week
simulations, markets, props, scores, model reload, locking and public publication.
Existing stages, weekly refreshes and kits retain their existing queue behavior.
Short input/manual-prop writes remain ordinary validated transactions.

Authentication uses APP_PASSWORD, a 12-hour httpOnly, SameSite Strict cookie
scoped to `/api/admin`, CSRF tokens, login limits and no-store responses.
Owner cookies and CSRF tokens are not forwarded to the public reader.
The password and validation body are never echoed in errors.

## Verification commands and scope

```
OPENBLAS_NUM_THREADS=1 python -m pytest -q
pnpm run typecheck
PORT=23229 BASE_PATH=/ pnpm --filter @workspace/sunday-ledger-public run build
node --test artifacts/api-server/src/public-service.test.mjs artifacts/api-server/src/public-media.test.mjs
OPENBLAS_NUM_THREADS=1 python -m scripts.phase13_read_probe
```

The read probe writes ignored JSON under `generated-artifacts/phase13`; its
timings are handler timings, not browser page-load measurements.

The browser test requires ADMIN_TEST_PASSWORD, separate from APP_PASSWORD.
`python -m scripts.admin_e2e_fixture` explicitly creates a uniquely named
development-only SQL namespace, clones tables and immutable guards, isolates
sequences and search_path, and runs the API/queue there. Missing fixture tables
cannot fall through to the real tables. The process refuses production.
Market/props, PBP and rendering use marked fixtures with zero provider credits;
normal team/player inference and SQL persistence remain real. Synthetic test
media is not an official kit. No test data is published.

While that process runs, a development-only private proxy at `/api/admin/test/*`
allows the browser runner to rewrite `/api/admin/*` traffic to the isolated
server. Normal owner traffic is unchanged. Production cannot enable this proxy.
The runner must stop the fixture process, verify its namespace is removed and
check `e2e-isolation.json` afterward. Do not Publish during isolated-schema tests.

## Verification checkpoint

This is the earlier implementation checkpoint. Current results and remaining
acceptance gaps are recorded in `docs/phase13-verification.md`.

- Python regression suite: 574 passed, including 56 API/dispatch/authority tests.
- Public reader/security tests: 6 passed.
- Workspace TypeScript: passed.
- Public/admin production frontend build: passed; shared entry chunk size warning.
- Real-data read probe: state, game, record, shadow, diagnostics and market read
  adapters passed. Database diagnostics: 391 requirements passed.
- Staged login screenshot: rendered without a runtime error.
- Isolated schema clone/cleanup: passed; real pick fingerprint unchanged.
- Browser parity, authenticated mobile behavior and page-load timings: pending
  the test-only secret. They are not reported as passed.
- Performance target is not yet accepted: an initial read probe measured first
  Record at 1.28 seconds and Shadow at 1.01 seconds; cached handler timings were
  1–260 ms. These are not final browser measurements.

## Remaining acceptance checklist

All of these must be browser-verified before recommending a lock-authority switch:

- Login/logout, expiration, CSRF and protected API behavior.
- Workflow stages, changes review, reminders, history, retry and dismissal.
- Season/week navigation and historical game read-only behavior.
- Week and game sims with persisted inputs and shared result/lean/lock identity.
- QB selection and confirmation; all unit players, tiers and share multipliers;
  weather, roof, carry splitting and manual lines.
- Results, player lines, availability indices/deltas and market-history charts.
- Manual/API props, quota confirmation and private shadow grading/calibration.
- Lock confirmation plus immutable-trigger refusal on attempts to modify a lock
  in the isolated namespace; no real pick may be locked by tests.
- Kit status, text counts/copy, image/video downloads and posted persistence.
- Record filters/CLV, shadow comparisons, diagnostics and selected public publish.
- Mobile layout and measured full-page/ordinary-interaction timing targets.
