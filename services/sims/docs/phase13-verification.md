# Phase 13 verification

Phase 13b control-room changes and their separate verification evidence are in
[phase13b-verification.md](phase13b-verification.md). They do not authorize cutover.

## Release status

The owner approved serving the React UI at both `/admin/` and `/admin-next/`.
Streamlit remains available at `/admin-legacy/`. This route promotion does not
certify the remaining parity/performance targets. No production publish or
lock-writer switch was performed.

The database-controlled lock writer remains the legacy app outside isolated
tests. The existing strict simulation identity, QB confirmation, fresh-line,
before-kickoff and immutable-pick checks were not relaxed.

## Automated evidence

- Full Python suite: **579 passed**.
- Additional manual-worker startup regression: passed alongside its nine existing
  worker/API-job tests. Explicit web commands work without a Streamlit visitor;
  this does not enable automatic scheduling in the development supervisor.
- Public reader/media tests: **6 passed**.
- Generated TypeScript contracts, frontend type check and production build: passed.
- Real API/queue/SQL verification in a disposable development namespace: saved
  inputs, 10,000-draw simulation, Final, QB review, lock, immutable UPDATE refusal,
  manual official-player prop, fixture prop job, Kit/posted persistence, all read
  routes, missing-CSRF refusal, logout and private-route refusal passed.
- The disposable namespace was removed and original official picks were unchanged.

The isolated test blocks external storage writes and publication hooks. Paid
providers, raw PBP/replay generation and rendering are fixtures in this test;
their successful dispatch is **not** proof of a live provider or render run.

## Parity coverage

| Area | Evidence | Remaining acceptance work |
| --- | --- | --- |
| Password/session/CSRF/rate limits | API tests; browser test-password login; isolated logout/401/CSRF checks | Production session configuration after an approved publish |
| Workflow/queue/history | Real Sim and Final jobs; retry/dismiss contract tests; browser job polling | Remaining workflow controls in browser |
| Board/week/model refresh | Read/API contract tests and browser navigation | Week-wide simulation, live scores/market and bundle reload in browser |
| QB/roster/weather/manual lines | Real saved-input persistence, simulation and strict review | All unit/depth/search/share controls and alternate QBs in browser |
| Results | Browser score distribution/provenance/carry view; historical read-only regression | Dedicated availability, complete team/player tables and latest-lean browser assertions |
| Official locks | Real isolated lock/database mutation refusal; corrected browser QB review and cloned lock passed | Production safety check before any real lock |
| Props | Real isolated manual official-player entry; fixture paid-job dispatch | Manual shadow entry and browser confirmation/results; no live paid pull performed |
| Kits | Browser text/copy and synthetic PNG/MP4 downloads; real isolated posted persistence | Live frozen-engine/replay generation and browser posted persistence |
| Record/CLV/Shadow | Browser read-only visit, read routes and adapter tests | Full filter/result assertions; private Shadow entry controls |
| Diagnostics/operations | Browser diagnostics reported 392 determinable checks passing | Live publication/weekly refresh deliberately not exercised |
| Mobile/performance | Inputs/Results fit 390 px; focused reload/save/navigation budgets now pass (see below) | Other parity checks and minor bottom-nav label truncation remain |

## Browser findings and fixes

The first pass found a strict lock-review refusal after Final, phone overflow,
and slow save feedback. HTML forms omitted server-owned weather/player metadata
present in the saved simulation. The API now restores that metadata and stable
override ordering before calling the **unchanged** strict lock review. Manual
comparison preferences also follow the latest completed simulation.

The corrected isolated API flow passed both review after manual Sim and review
after Final, followed by an actual cloned lock and an append-only trigger refusal.

Phone overflow came from intrinsic fieldset sizing. Admin fieldsets and scroll
containers now remain within the viewport. Saves no longer wait for unrelated
query refetches; duplicate legacy input validation was removed from the HTTP
wrapper, while the legacy save/review functions still perform validation.

Initial browser timings were Games 855 ms, opening a game 796 ms, reload 1,299 ms,
and Save 2,505 ms. These are pre-fix observations, not current performance claims.
Post-fix isolated API command timings were Save 326 ms, Sim enqueue 204 ms,
review 366 ms, lock enqueue 213 ms, and manual prop 21 ms. These exclude browser
and proxy overhead. **The <1 s page / <300 ms ordinary-interaction targets are
not certified by these measurements.**

The focused browser follow-up passed Final → QB confirmation → cloned lock and
verified the **Locked** badge. Inputs and Results measured 375 px within a 390 px
viewport; wide roster/result tables scroll internally rather than widening the
page. Some bottom-navigation labels remain truncated.

Follow-up browser navigation was 812/791 ms (pass); reload was 1,242 ms (fail),
and warm Save was 953 ms (fail), including a 260 ms fixture API POST. Lock review
responded in 1,213 ms and lock enqueue in 280 ms. Those observations did not meet
the browser targets; the focused performance work below supersedes them, not
the remaining cutover requirements.

## Focused reload and Save performance verification

Measured on 2026-11-08 with Chromium, 1440×1000, against the workspace HTTPS
proxy and the isolated SQL/API fixture. Three samples per alias used the same
game, `2026_09_JAX_BAL`. All API requests were redirected to `/api/admin/test/`;
no real picks, paid sources, fitting, simulation, public data or lock ownership
were changed. Browser routing disables HTTP cache, so these do not depend on
a persisted browser cache. The server's published bundle/views were prewarmed,
as in the normal admin startup. This is a focused performance check, not
production certification or completion of the remaining control-parity checks.

### What changed

- The browser chooses the public or private entry before mounting React.
  Admin reloads no longer fetch public-page modules or incur the lazy admin
  Suspense reveal delay. Public pages still never import the private entry.
- Optional Google font CSS is nonblocking; a slow font service cannot delay
  module execution or access to the controls.
- A confirmed input save patches only that game's query data, cancels any
  pre-write game refetch, and marks it stale without an immediate refetch.
  Other commands still invalidate their affected views; the read-only lock
  review needs no refetch. Existing 2s active/15s idle polling remains.
- The roster editor is memoized independently of weather and save-status
  changes. A late save acknowledgement cannot clear newer edits; failed saves
  leave the form dirty. Save & Sim uses one captured input snapshot.
- Input snapshots have separate server cache entries from result/roster views.
  A successful Save evicts only the inputs, so reload gets committed overrides
  without rebuilding unchanged charts/results/provenance. In-flight cold reads
  are generation-fenced against refilling the cache after a write.
- Save validation uses the identical roster cached for the exact published
  bundle. Profiling the old validator measured 546 ms for three calls, with
  524 ms in roster reconstruction. Every legacy validation rule still executes;
  legacy callers retain their original roster lookup. The comparison-preference
  write now captures its base simulation timestamp in a single SQL statement.

### Final measurements

| Measurement | `/admin-next` | `/admin` | Target |
| --- | --- | --- | --- |
| Game page ready for input, browser clock | 479–620 ms | 439–485 ms | <1,000 ms |
| Reload ready for input, browser clock | 440–504 ms | 510–623 ms | <1,000 ms |
| Reload including browser-driver wait | 914–942 ms | 526–965 ms | <1,000 ms |
| Save click → acknowledged form paint | 65–90 ms | 69–100 ms | <300 ms |
| Save API handler (`Server-Timing: app`) | 19–27 ms | 20–23 ms | Reported separately |
| Save fetch → response headers | 33–44 ms | 33–45 ms | Includes proxy/transport |

Results tab: **65 ms**; Inputs tab: **48 ms**; Games navigation: **183 ms**.
The browser reported no runtime exceptions. Saved wind and manual comparison
lines survived every fresh-page reload. A deliberately held Save followed by
a newer edit retained the newer dirty form; a deliberately refused Save did not
mark it clean or persist its value.

“Ready” is measured by a DOM observer followed by a browser animation frame
after the actual Inputs controls mount, not by a skeleton or HTTP status.
Save/control timings likewise run inside the browser through the acknowledged
DOM update and animation frame. Separate driver wall-clock times are retained:
the first full navigation took **1,064 ms** although the controls were ready at
**620 ms**; subsequent full navigations took **491–945 ms**. This driver/assertion
overhead must not be attributed to Python or hidden as a handler improvement.
All six measured reloads, including driver waits, were below one second.

Reload game handlers measured **113–192 ms**, while their fetch-to-headers times
were **133–241 ms**. The difference includes the workspace/test proxy and transport;
the remainder of page-ready time includes document/module loading and React
rendering. `Server-Timing` is application middleware time, not pure SQL time.
These numbers are unthrottled development observations, not network-independent
latency guarantees.

### Reproduction and regression checks

1. Start the existing public/admin workflows.
2. Explicitly run `python -m scripts.admin_e2e_fixture` and wait for
   `Isolated fixture ready`. This creates a disposable namespace and blocks
   external writes/publication.
3. Run `node scripts/phase13_browser_perf.mjs` with the existing
   `ADMIN_TEST_PASSWORD` and `REPLIT_DEV_DOMAIN` environment values. Set
   `PERF_CHROMIUM` to a compatible browser executable if the default local
   Playwright runtime is unavailable. No secret is printed or saved.
4. The probe writes timing breakdowns to the ignored
   `generated-artifacts/phase13/browser-perf.json`, checks page/interaction
   budgets, and verifies successful/failed/overlapping-edit save behavior.
5. Stop the fixture with SIGTERM so it removes its namespace and writes the
   isolation report. The final run confirmed public picks unchanged and its
   test namespace removed.

The focused Python suite passed **124 tests**, including cache fencing, separate
input freshness, exact legacy/cached validation equivalence for valid/invalid
inputs, API authentication/CSRF, immutable locking and historical views.
Frontend typecheck and production build passed. The build retains a nonfatal
tooltip sourcemap warning; Python reports the existing Starlette/httpx
deprecation warning.

## Before cutover

Complete remaining parity/performance checks and obtain explicit owner approval.
Use the normal Publish flow for deployment/schema changes, then check production
Diagnostics. The owner's newer cutover sequence supersedes the one-week
retention plan: report a successful production parity audit and rollback-only
BUF @ MIN rehearsal, wait for separate approval, then switch authority.
Remove Streamlit only after approval and a real BUF @ MIN lock from /admin.
See [current cutover readiness](admin-cutover-readiness.md) for blockers.
