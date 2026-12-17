# Phase 18 — Security, Premium, and League Hub audit

## Scope and conclusion

Code/test review for release gates **4, 6, and 7**, against the Phase 18 request, followed by the parent's specifically authorized minimal billing compatibility fix. The initial read-only review demonstrated no new critical blocker in its scope. The parent subsequently confirmed a real production-catalog compatibility blocker; the source-only correction and regression results are documented below. This is not a production configuration sign-off or an overall release decision.

No database records, memberships, authentication settings, provider data, workflows, or billing configuration were changed. No live synchronization, checkout, portal creation, database integration test, or application startup was performed. Following the initial read-only audit, only the authorized billing library, billing routes, focused billing tests, and this report were changed.

**Initial targeted audit: 40 passed, 0 failed. Post-fix billing/entitlement regression: 21 passed, 0 failed, 0 skipped.** These runs overlap and must not be summed as distinct tests. An additional 64 UI cases were deliberately excluded by name filters, not failed or unavailable prerequisites. Prior broad suite results are cited separately, not counted as new verification.

Production Clerk/Stripe/schema verification and real-member desktop/mobile browser testing belong to the parent release audit.

## Gate 4 — Authentication and authorization

| Requirement | Current source evidence | Result and evidence limits |
|---|---|---|
| Verified authentication before protected routes | `artifacts/api-server/src/app.ts:71-80`; `src/routes/leagues.ts:34-44,84-100` | Clerk middleware precedes API routes; League routes obtain identity from verified auth, not body/query identity. Missing identity returns 401. |
| Own-account data and Premium spoof resistance | `src/routes/account.ts:17-40`; `src/routes/me.ts:46-68`; `src/middlewares/entitlements.ts:30-88` | Own identity selects the server entitlement loader. Query `userId`/`premium=true` and body `premium: true` do not grant access. Fresh middleware tests verify 401, own Free/Premium state, 403 denial, unknown/Coming Soon rejection, and billing-unavailable behavior. |
| Cross-league authorization | `src/lib/leagueFoundation.ts:450-478,547-572` | Membership lookup requires both Clerk identity and league ID. Existing unauthorized leagues return `403 LEAGUE_ACCESS_DENIED`; nonexistent leagues return 404. Library queries filter the authenticated identity. |
| Saved team selection | `src/lib/leagueFoundation.ts:703-736` | Membership authorization precedes selection. Team ID must belong to the requested league; a mismatch returns `422 TEAM_LEAGUE_MISMATCH`. Update targets the current identity and league together. |
| League sync isolation | `src/lib/leagueSync.ts:246-266,1253-1292`; `src/routes/leagues.ts:143-161` | Identity/league membership is checked before the league lock, run creation, or provider request. Client supplies no replacement league settings or identity; the route requires an empty body. |
| Market sync isolation | `src/lib/marketValues.ts:245,447-460`; `src/routes/leagues.ts:212-231` | Persisted context authorizes membership before provider work. Route requires an empty JSON object. Global public market snapshots do not confer access to another member's private league. |
| Stripe/customer isolation | `src/routes/billing.ts:16-20,63-110,118-153`; `src/lib/entitlements.ts:193-204,345-359` | Customer mapping is selected by verified user identity. Portal/invoices ignore client customer selectors. Fresh injected-route tests verify checkout/portal/invoice identity isolation and Founder/paid/comp safeguards. |
| Other saved account data | `src/routes/userDrafts.ts:9-12,23-68`; `src/routes/userDraftProfile.ts:12-21,37-41,98-130` | Saved-draft reads/writes and profile state include the verified user in SQL predicates. |
| Authentication telemetry prevention | `src/lib/logger.ts:11-48`; `src/lib/entitlements.ts:436-479`; shared `lib/access/src/analytics/privacy.ts` | Current logger sanitizes serialized copies and omits request query strings; internal analytics sanitize before logging and persistence. Phase 17 documented 16 server privacy/envelope/proxy passes and 206 total checks. Those unchanged suites were not rerun here. Historical retained-data review is not established by these prevention checks. |

The existing `tests/league-http.test.ts` explicitly covers bidirectional cross-user League reads, team selection, both sync paths, and anonymous denial (`:288-304,416-420,449-535`). It writes fixture users/leagues, so it was **inspected, not run** under this audit's no-write constraint. `docs/phase13-release-gate-validation.md:203-216` records its prior successful execution and separate real Clerk member journey. Phase 16 also records route/import isolation validation.

**Important limitation:** fresh middleware/billing tests use the existing test-only identity adapters and injected in-memory dependencies. They prove route/authorization logic, not a fresh production Clerk login. No fresh DB-backed cross-user exercise was manufactured.

## Gate 6 — Premium and entitlements

- Shared pricing remains **USD $12/month, $60/year** (`lib/access/src/constants.ts:22-25`). `artifacts/main-menu/src/pages/Premium.tsx:244-250` displays the **$5/month annual equivalent**. Checkout configuration and actual price validation are server-owned; fresh selected billing tests reject spoofed/mismatched/stale/missing/ambiguous prices.
- Premium UI validates the server's USD amounts against advertised pricing before checkout (`Premium.tsx:82-113`). Its purchase disclosure explicitly states immediate paid billing, **no free trial**, and unavailable advanced League Hub capabilities (`:276-279`).
- `lib/access/src/features.ts:15-72` keeps the specified basic League Hub features and the three standalone tools Free. All eight advanced registry entries are `COMING_SOON`, planned Premium; resolution never grants those entries, including to Premium/Founder users (`:82-99`).
- Seven marketing rows group the eight upcoming entries, combining exports and graphics. Every row is explicitly marked Coming Soon (`Premium.tsx:19-27,259-273`); no new fake analysis is exposed.
- Founder precedence remains ahead of subscription resolution (`src/lib/entitlements.ts:172-185,224-245`). Existing Founder grants persist; new eligibility is based on verified Clerk account creation time, with the existing stored-first-seen fallback (`:44-58,73-98`). Founder checkout is rejected server-side. Fresh tests cover Founder purchase prevention and Founder/lifetime UI.
- Entitlement cache keys include the current Clerk identity and suppress access during missing auth/loading/errors (`lib/access/src/useEntitlements.ts:33-98`). Premium status comes from the server, not URL parameters or local storage.
- No Redraft, Best Ball, or Record Predictor source or monetization behavior was changed by this audit.

### Do not overstate the existing paid-feature enforcement

The reusable server `requireFeature` / `requireEntitlement` middleware is **not attached to a production route** in the current API source. The positive paid-action enforcement tests use isolated test routes. This is an explicitly documented foundation decision (`docs/production-readiness-monetization-foundation.md:137-141`), not evidence that every existing tool operation is hard-paywalled.

The registry classifies Live Draft Sync, Projection Editing, Player Compare, and PDF Export as Premium, while existing standalone tool interactions retain their prior account/guest behavior. For example, `lib/access/src/useAccountGate.tsx:38-65` is intentionally a **soft account gate**, not a paid authorization gate.

Consequently, this audit establishes **unspoofable server account entitlement state**, Free League Hub accessibility, and denial of unavailable advanced features; it does **not** claim a newly enforced paid boundary around those legacy tool operations. Do not add or redesign those gates during this release audit: the request explicitly locks the standalone tools unchanged. Any future paid API must attach server enforcement when its policy is approved. This policy/enforcement distinction is existing scope, not a newly demonstrated cross-account or entitlement-escalation vulnerability.

## Gate 7 — League Hub

| Area | Current evidence and outcome |
|---|---|
| Overview, saved team, rosters, matchups, trade/waiver history | `src/lib/leagueOverview.ts:792-849` reads one authorized repeatable-read, read-only projection and uses the saved team preference. Fresh UI tests verify selected-team context reset and exact server totals without invented historical rosters. |
| Sync success/partial/error | `src/lib/leagueSync.ts:1253-1337` authorizes first, locks by league, fetches outside the persistence transaction, and commits accepted data with terminal run status. Warnings yield PARTIAL; only SUCCESS advances the successful import timestamp. Failure rolls back accepted writes and records a failed attempt without fabricating a success. No sync was triggered here. |
| Locked calculations | `src/lib/powerRankingsEngine.ts:19-27` remains **v1.0**, weights **35/20/15/15/10/5**. Fresh pure tests verify exact weighted scores, completed-opponent season-PF SOS, incomplete-cohort blocking, and stale state after failed sync. UI tests preserve server scores rather than recalculating them. |
| Stats Guy integration | `src/lib/powerRankings.ts:21-51` only reads authorized persisted inputs. Fresh client tests verify the parameterless documented bulk endpoint, sparse/null format semantics, and typed transport/timeout/HTTP/rate-limit/body-size failures using injected transport, not a live provider call. |
| Market freshness | `src/lib/marketValues.ts:413-444` derives 48-hour age from provider `valuesAsOf`, not retrieval time, and distinguishes unavailable data, latest failed attempts, and expected offseason redraft freezes. Historical failures remain diagnostics and do not override a newer successful attempt. Fresh UI tests check stale READY ranks and historical-versus-latest failure display. |
| Matchup finalization | `src/lib/powerRankingsFinalization.ts:98-151` derives effective completion from the established cutoff only for valid persisted same-season pairings; malformed provider completion fails closed. Fresh tests cover before/after cutoff, current/future weeks, malformed completion, and UI use of effective rather than raw completion. No persisted completion state or methodology was changed. |
| Historical transactions | `src/lib/leagueOverview.ts:358-391` reads league-scoped snapshots and supports both legacy arrays and version-2 transaction envelopes. `src/lib/leagueSync.ts:1157-1164` persists the transaction envelope. Fresh `league-transactions` cases retain unknown types, pending/failed status, pure adds/drops, zero versus missing FAAB, unresolved identity, and malformed-movement warnings. |

Prior isolated Stats Guy persistence evidence is in `docs/phase13-release-gate-validation.md:171-201`: **1 named test passed**, including retained version history, snapshot reuse, failures preserving the last successful snapshot, sparse values, and cached read-only rankings. That test and DB-writing sync/invariant suites were not rerun. Current production table presence/freshness and live provider availability are not inferred from source or fixture tests.

Actual desktop/mobile rendering, real saved-league/team persistence through a member session, and the current live data cohort remain the parent browser audit's evidence. JSDOM component tests below are not substitutes for those checks.

## Fresh targeted commands and counts

From `artifacts/api-server` (the per-command invalid test database URL prevents accidental use of the configured database; selected tests use injected or pure dependencies):

```sh
DATABASE_URL=postgres://audit.invalid/no_connection node --import tsx --test tests/entitlement-middleware.test.ts
```

**6 passed, 0 failed, 0 skipped.**

```sh
DATABASE_URL=postgres://audit.invalid/no_connection node --import tsx --test --test-name-pattern='config and checkout lock|invalid, spoofed|authentication, Founder|checkout and portal ignore' tests/billing-routes.test.ts
```

**4 passed, 0 failed, 0 skipped.** Unselected Node tests were omitted by the runner.

```sh
DATABASE_URL=postgres://audit.invalid/no_connection node --import tsx --test --test-name-pattern='calculates exact weighted|counts repeated completed|labels an incomplete normalization|marks failed latest|does not derive completion|derives valid historical completion|keeps current and future|preserves valid provider|retains a known-status|projects pure add|preserves zero and missing|uses the parameterless|accepts sparse format|returns typed transport' tests/power-rankings-engine.test.ts tests/power-rankings-finalization.test.ts tests/league-transactions.test.ts tests/stats-guy-client.test.ts
```

**14 passed, 0 failed, 0 skipped.**

From `artifacts/main-menu`:

```sh
pnpm exec vitest run --config vitest.config.ts tests/premium-discovery.test.tsx tests/power-rankings-ui.test.tsx tests/account-entitlements.test.tsx -t 'shows conceptual intro for free users|shows active status message for Premium|shows lifetime status message|rejects a server price|shows Founder status|shows comped Premium access|does not award weighted points|displays the server power score|keeps stale READY|does not label a historical market failure|guards private data until auth|does not apply a late refresh result'
```

**12 passed, 51 deliberately deselected, 0 failed.**

```sh
pnpm exec vitest run --config vitest.config.ts tests/phase10a-matchups-rosters-ui.test.tsx -t 'uses effective finalization rather than raw provider state|resets a browsed roster to the saved selected team|renders backend totals exactly|does not fabricate historical roster rows'
```

**4 passed, 13 deliberately deselected, 0 failed.**

## Confirmed billing blocker — source-only compatibility correction

The parent inspected the real live Stripe catalog read-only and confirmed two existing active products: **DraftIQu Premium Monthly** with USD 1200 per one month, and **DraftIQu Premium Annual** with USD 6000 per twelve months. Both use licensed, per-unit recurring billing. The pre-fix release candidate selected only the exact shared product name **DraftIQu Premium** and required both prices to have one product identity. Its live expanded-product validator also rejected either legacy name. Thus the otherwise correctly priced existing live catalog could not work with the candidate. This was a genuine release blocker, not a requirement to recreate Stripe products.

The parent's authorized correction changes only:

- `artifacts/api-server/src/lib/billing.ts`: query an explicit three-name allowlist; select each interval only from the shared name or its exact interval-specific legacy name; retain all amount/currency/recurrence/usage/billing-scheme checks. Reject duplicate same-name product identities even when one lacks a matching price, and reject multiple matching interval prices.
- The selected monthly/annual records now carry their own internal product identity. `validateLivePrice` requires the expanded live product to match that selected identity and the interval's approved name, while preserving product/price active-state checks and all locked price terms.
- `artifacts/api-server/src/routes/billing.ts`: checkout uses the selected interval's product identity, never a client product selector. `/config` explicitly strips internal product identities and preserves the exact prior public shape.
- The shared-product development catalog remains supported, including its existing internal shared `productId` field for the development lifecycle verifier. A split-product catalog represents that shared field as null; checkout never relies on it.
- `artifacts/api-server/tests/billing-routes.test.ts`: three focused regressions reproduce the parent-observed split catalog, verify unchanged public config and both checkout intervals, reject arbitrary/wrong-interval names and ambiguous catalogs, and exercise expanded live-product identity and locked-term rejection. Existing shared-product and concurrency/lifecycle safeguards remain covered.

No live products, prices, IDs, settings, subscriptions, or provider data were created or modified. No price IDs are hardcoded in application code; the observed public IDs occur only in the isolated test fixture. The existing `subscriptionInterval` support for annual `month × 12` was retained unchanged. Pricing, trial policy, entitlements, and tool policies were not altered.

Post-fix command, from `artifacts/api-server`:

```sh
DATABASE_URL=postgres://audit.invalid/no_connection node --import tsx --test tests/billing-routes.test.ts tests/entitlement-middleware.test.ts
```

**21 passed, 0 failed, 0 skipped: 15 billing-route tests (including 3 new tests), 6 entitlement middleware tests.** All external billing/database dependencies are injected; no real purchase or provider write occurred. This run includes existing checkout serialization, pool-saturation, duplicate-subscription, completion-race, Founder, portal, invoice-ownership, and URL-safety regressions.

The source compatibility blocker is corrected and regression-tested. The already deployed application and live catalog were not changed. Production mirror readiness, actual candidate `/config` verification, workflow restart, and workspace typechecking remain the parent audit's responsibility.

## Remaining classification

- **Critical release blocker supplied by the parent:** confirmed live split-product catalog incompatibility, corrected in source and covered by focused regression tests. No remaining blocker was demonstrated by this scoped code review; this does not replace the parent's overall release decision.
- **Manual/current-environment verification:** production authentication and billing configuration, real-member browser journey, current production schema/data readiness, and retained historical telemetry contents remain outside this sub-audit. Do not label these verified from the tests above.
- **Existing policy/future work:** attach server enforcement for any future paid API when approved; retain honest Coming Soon disclosure. Do not convert unchanged standalone tools into newly paywalled features as an audit side effect.
- **No deployment or publish performed.**