# Premium Rankings release verification

Verified September 24, 2026 against the development preview and current source.
This is release-readiness evidence, not a production deployment or production-data audit.

## Result

The remaining authenticated release checks passed. No confirmed application defect
was found and no application changes or new features were introduced in this pass.
Existing ranking data, market snapshots, identities, and ranking methodology were
not intentionally modified. Nothing was published or deployed.

## Access model

- Free accounts retain DraftIQu Market Rankings backed by the current Stats Guy
  market. The existing Market/upgrade desktop and mobile checks from the preceding
  pass remain valid; this pass additionally checked authenticated direct API denial.
- Custom rankings use the existing Premium entitlement system, enforced by the
  backend, not merely by hidden controls.
- The existing Premium card includes Custom Player Rankings and its related benefits.
- Premium owners retain custom order, tiers, market comparison, publication,
  history, player details, exports, and multiple sets.
- Entitlement changes, cache revocation, and fail-closed access are covered by the
  passing relevant frontend and backend suites.

## Authenticated browser evidence

Real development API responses were used, with isolated admin-comped Premium
accounts using the existing entitlement semantics. No API mocks or paid Stripe
fixtures were used.

| Check | Result |
| --- | --- |
| Desktop List | Passed; custom set contained 216 players |
| Native drag/drop | Passed using separate pointer actions; changed order survived reload |
| Tier View/edit | Passed; renamed tier survived reload |
| Compare to Market | Passed; Market/Diff columns populated |
| Publish Changes | Passed; first publication created a dated snapshot |
| Same-day replacement | Passed; replacement confirmation and exactly one database history row for that date |
| Player Details | Passed |
| Game Logs/Career | Passed; real logs and three career seasons rendered |
| Ranking History | Passed; published row displayed on desktop and mobile |
| PNG | Passed; actual 1,423,305-byte download |
| CSV | Passed; actual 9,707-byte download with header and ranked player rows |
| Clipboard | Passed; actual 5,756-byte clipboard content with title, set name, and player rows |
| Copy/switch | API copy returned 201 with required revision; selector switched original/copy correctly |
| Copy data | Matching 216-player order and tier definitions; independent publication state |
| 390×844 custom Rankings | Passed; no document horizontal overflow |
| 390×844 Player Details | Passed; overlay fit viewport with no document horizontal overflow |
| Free direct API | All 12 protected requests returned numeric 403 and `{"error":"Premium access required"}` |
| Cross-account ownership | Second Premium account GET/PATCH/DELETE returned 404; owner set remained intact |

The 12 free requests covered list, create, get, update, tier PATCH, reorder,
copy, publish, player history, historical stats, publication status, and delete.
Delete and copy checks supplied the required revision where appropriate.

### Evidence boundaries

- There is no Copy button in the existing interface. Copying was verified through
  the real API, followed by UI set switching. No new copy UI was added.
- Career content was visible while Game Logs remained selected at one fixed-delay
  observation. The tester did not establish settled scrolling, so this is an
  inconclusive scroll-spy observation, not a confirmed defect or claimed fix.
  Ranking History correctly selected at the measured scroll end on both layouts.
- Expected Clerk development-key and autocomplete warnings were observed.

## Automated checks on the latest label correction

All passed:

| Check | Result |
| --- | --- |
| Main-menu Vitest, one worker | 26 files / 388 tests |
| Main-menu Node tests | 17 tests |
| Shared access tests | 9 files / 123 tests |
| Ranking backend tests | 50 tests |
| Entitlement backend tests | 19 tests |
| Root `pnpm typecheck` | Shared libraries and all configured artifact/scripts typechecks passed |
| Main-menu production build | Passed |
| API production build | Passed |

Total: **597 passing tests**. The frontend build retains a non-blocking warning
about its approximately 1.075 MB minified JavaScript bundle (313 KB gzip).

Commands:

```sh
pnpm --filter @workspace/main-menu exec vitest run --config vitest.config.ts --maxWorkers=1
(cd artifacts/main-menu && node --test tests/*.test.mjs)
pnpm --filter @workspace/access test
pnpm --filter @workspace/api-server test:ranking-sets
pnpm --filter @workspace/api-server test:entitlements
pnpm typecheck
PORT=5001 BASE_PATH=/ pnpm --filter @workspace/main-menu build
pnpm --filter @workspace/api-server build
```

Tests and builds finished before browser verification, avoiding concurrent test
workers. The exact managed main-menu and API workflows were started and their
startup logs checked.

## Cleanup and remaining blockers

- Both exact test ranking sets were deleted through the owner API with HTTP 204.
- Database verification found zero remaining test sets, entries, or history rows.
- All three isolated local users were deleted and verified absent.
- All three isolated Clerk users were deleted successfully and subsequent lookups
  returned 404.
- Temporary sign-in tickets and exported files were removed. Exact cleanup IDs
  remain only in the private temporary manifest, not this report.

No confirmed release blocker remains. The copy-UI limitation, inconclusive Career
scroll-spy observation, and build-size warning are disclosed above rather than
represented as newly implemented or fixed functionality.