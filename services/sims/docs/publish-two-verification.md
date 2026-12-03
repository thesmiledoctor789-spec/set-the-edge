# Publish 2: React-only admin

The owner confirmed production cutover and explicitly authorized removal.
This source change requires an owner-triggered Publish to reach production.
It does not change model math, the engine, grading, odds logic, official record
formats or database immutability triggers.

## Removed

- Root Streamlit app, its configuration and all Streamlit-only view modules.
- Loopback child process, HTTP proxy and WebSocket proxy for the legacy app.
- Streamlit, its chart-only Altair dependency, and orphaned transitive packages.
- Pending removal patch/generator, now superseded by the active source.
- Eighteen tests of the retired UI and its UI-only helpers. The inference,
  grading, persistence, auth, API, immutable lock and quota tests remain.
  Legacy route/authority tests are updated rather than bypassed.

The managed admin workflow is retained because it serves the Python API and
React HTML. It no longer launches any Streamlit process. Production still starts
the existing schedulers through `python -m src.simlab_server`.

## Preserved and made explicit

- Existing API/shared Python services and pure spread-format helpers.
- Uvicorn, multipart support and Pillow are direct dependencies. Previously
  they were installed transitively through Streamlit; the API and replay
  renderer must not lose them when Streamlit is removed.
- `/admin-legacy`, `/admin-legacy/` and descendants issue HTTP 308 to `/admin/`.
  The managed alias path remains solely so requests can reach this redirect.
- `owner()` is fixed to web, regardless of missing or stale database settings.
  Legacy/CLI writer surfaces are rejected; the compatibility command cannot
  restore legacy even with its approval option.
- There is no Revert to legacy control. No model or database guard is bypassed.
- Current Final, saved-input matching, QB confirmation and the existing lock
  insert/immutability checks are unchanged.

## Verification

- Full Python suite passed: **649 passed, 1 warning**, with Streamlit uninstalled.
- Frontend TypeScript check and production Vite build passed.
- Built `/admin/` and `/admin-next/` both load hashed JavaScript and applied admin
  CSS (`scripts/check_admin_build.mjs`); no commands or database writes.
- Preview `/admin/` returns 200 and renders the styled password gate.
- Legacy alias and old health route return 308 to `/admin/`.
- Unauthenticated `/api/admin/state` returns 401.
- API and replay imports pass with an explicit import blocker for Streamlit;
  the package is also actually absent from the installed environment and lockfile.
- No Streamlit process runs in the workspace. Only the Python API workflow
  remains for admin serving.
- The signed-in browser UI and live production build were not retested in this
  turn. No real lock, paid call, authority mutation or production publish was
  performed as part of verification.

## Publish

Publish this code and lockfile normally. No SQL migration is needed for removal.
After publishing, reload `/admin/`; an old `/admin-legacy/` bookmark must redirect
to it. Production continues running its previous release until that Publish.
