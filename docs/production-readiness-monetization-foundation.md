# DraftIQu — Production readiness and monetization foundation

Date: September 17, 2026

## Status

**Foundation implemented; production release remains conditional on the outstanding
production-auth configuration review and the reviewed additive schema rollout.**

No deployment, production database/configuration change, new pricing, checkout
flow, or additional feature paywall was introduced.

## 1. Production findings and fixes

Fixed within the existing entitlement implementation:

- **Subscription selection:** a newer canceled subscription could hide another
  subscription that still grants access. Selection now prioritizes the existing
  access-granting statuses before sorting by creation time.
- **Billing read failure:** database errors could be interpreted as no
  subscription and overwrite the cached user state as free. Errors now propagate
  to a controlled **503 Entitlements unavailable**, without treating the failure
  as a confirmed cancellation.
- **Response minimization:** entitlement responses no longer send internal Stripe
  customer/subscription IDs to the browser. Billing operations retain their
  server-side access to those IDs.
- **Reusable backend enforcement:** added centralized entitlement/feature guards.
  Unsupported runtime entitlements, unknown/prototype feature keys, coming-soon
  features, and unavailable premium state deny access.

Founder eligibility, trusted complimentary access, cancellation-at-period-end,
and the existing active/trialing/past-due access policy were preserved.

The earlier development-only public-schema initialization guards remain intact.
No hardcoded audit League IDs, test users, `/tmp` data, or attached fixtures were
found in the main-menu/API runtime paths checked during this work. Historical
Best Ball/player data assets remain legitimate application inputs.

No Stats Guy credentials were added or requested: its existing public/no-auth
server integration, caching, rate limiting, failed-refresh preservation, and
ranking methodology remain unchanged.

## 2. Remaining production prerequisites

The earlier independent production review remains relevant:

1. **Requires production-console verification:** authorized-origin/redirect
   allowlists, intended canonical-domain/cross-domain behavior, managed Clerk
   tenant binding, and effective frontend Clerk proxy configuration. Public
   checks established production mode and working proxy routing, but did not
   establish these complete policies.
2. Production currently lacks the reviewed 20 League/player-identity/market-value
   tables. Their additive schema must be reviewed again and applied through a
   separately authorized managed release.
3. Before accepting real payments under any revised product offering, verify
   production Stripe configuration, signed webhook delivery, product/price
   mappings, and subscription changes in a separately authorized billing
   activation check. This phase did not charge anyone or create Stripe objects.

There is no claim here that live production sign-in or live payment processing
was certified.

## 3. Database and migration safety

Added the review-only reference:

`lib/db/migrations/phase13-production-additive-reference.sql`

It matches the previously retrieved production diff in order:

- **20 CREATE TABLE**
- **42 ADD CONSTRAINT**
- **32 CREATE INDEX**
- **94 total additive statements**

It includes League foundation, roster snapshots/players/slots, memberships,
sync runs, matchups, standings, trades, canonical/provider/alias/legacy identity,
and market-value snapshots/players/sync runs. The trade-snapshot foreign key and
unique index, and both market-value sync request/context indexes, are represented.

Tests compare all expected tables/indexes and reject destructive operations.
The reference requires the existing `users(clerk_user_id)` primary key and the
absence of the 20 new tables. It is **not an idempotent migration runner** and
must not be blindly replayed against a partially migrated database.

The entitlement foundation itself needs **no new billing tables or columns**.
Existing user-to-Stripe references and the Stripe-managed subscription mirror
already contain the required customer, subscription, status, period end,
cancellation, timestamps, and price/item information. Development metadata
confirmed the relevant subscription fields, including JSONB items.

No schema was pushed or applied to production. Temporary test databases were
created only on the development cluster and removed afterward.

## 4. Monetization and Stripe infrastructure

Preserved the established system:

- Server-side Stripe client and environment-specific managed connection.
- Existing checkout, billing portal, invoice, product, and price integration.
- Raw-body signed-webhook processing and the existing subscription reconciliation.
- Stripe-managed PostgreSQL mirror as the subscription source of truth.
- Existing Founder and complimentary-access behavior.

No second subscription database, duplicate product catalog, fake payment-success
state, payment-card storage, live checkout flow, price, or credential was added.

The foundation can run its free-user and authorization tests without real Stripe
credentials. Users whose subscription state cannot be read receive an explicit
unavailable response rather than invented subscription data.

## 5. Entitlement architecture

The pure shared feature registry lives in:

`lib/access/src/features.ts`

It is imported server-side through the React-free `@workspace/access/features`
entry point. Feature access is calculated centrally from trusted server state.
There is one registry, not independent server/client feature-policy copies.

New reusable backend interfaces:

- `getUserEntitlements(userId)`
- `requireEntitlement("premium")`
- `requireFeature(featureId)`

Identity comes from the authenticated Clerk session. Client-supplied `userId`,
`premium=true`, request-body fields, and browser UI state do not grant access.
Free-feature guards do not depend on Stripe being available. Existing League
membership checks remain separate and unchanged: premium does not grant access
to another user's League.

Additional future plans can resolve into the same feature-access map without
rewriting the authorization middleware.

**Deliberate scope:** no new guard was attached to an existing League/tool/feed
endpoint merely to demonstrate monetization. Backend premium-action enforcement
was proved with real Express middleware in an isolated test route, not a fake
production premium feature. Future premium API actions must attach the guard
when their policy is explicitly approved; UI components are not authorization.

## 6. Account API

Added authenticated:

`GET /api/account/entitlements`

Its response contains only:

- `authenticated`
- `plan`
- `premium`
- `features`

Anonymous requests receive 401. There is no user-ID selector for reading another
account, and spoofed user/plan/premium parameters do not alter the authenticated
user's result.

Existing `GET /api/me/entitlements` continues to support current applications,
including existing plan/Founder/subscription display fields, and now includes
the feature map. Stripe customer/subscription IDs are omitted.

OpenAPI, generated React Query interfaces, and generated validation schemas were
updated together. The shared hook retains the established endpoint and profile/
analytics integration, adding feature checks and explicit error state. Its
query cache remains user-scoped, and sign-out/auth-loading transitions cannot
retain a previous identity's premium grant.

## 7. Premium UI primitives

Added and exported from the shared access package:

- **PremiumBadge**
- **PremiumGate**
- **UpgradePrompt**
- **FeatureLockedState**

They use DraftIQu's existing black/gold styling, support loading/login/error/
upgrade/coming-soon states, and use explicit server-provided access. Upgrade
links lead to the existing pricing page; they do not simulate checkout success.

The components are tested in isolation. They were **not spread across Home or
League Hub**, and no public demonstration page or new upsell layout was added.

## 8. Features intentionally not newly gated

The registry keeps these **FREE**:

- My Leagues, League Import, League Overview
- Power Rankings, Matchups, Rosters, Trades, Waivers, League Sync
- Best Ball, Redraft, Record Predictor

It records only already-established premium capabilities:

- Vegas Value
- Live Draft Sync
- Projection Editing
- Player Compare
- PDF Export

Existing advanced-trade-analysis marketing remains **COMING_SOON**.

These are conservative foundation assignments, not a newly finalized pricing or
monetization strategy. Existing gate positions, tool behavior, and the logged-in
Home layout were preserved. League Sync and live draft synchronization are
distinct capabilities; free League refresh was not converted into a paywall.

## 9. Tests

| Verification | Result |
|---|---:|
| Shared access package: registry, primitives, hook/auth transitions, existing tests | **55 passed** |
| Entitlement middleware/account API/subscription semantics | **9 passed** |
| Existing League/API/Stats Guy/rankings/finalization regressions | **107 passed, 0 skipped** |
| Home/My Leagues/Overview/Rankings/Matchups/Rosters/Trades/Waivers UI | **142 passed** |
| Production initialization guards, migration reference, isolated startup | **4 passed** |

**Total: 317 automated tests passed.**

The focused real-member browser pass also passed:

- Both entitlement endpoints returned 401 in a separate anonymous context.
- The real authorized development member received a free plan and exactly 18
  feature keys; the minimal endpoint returned exactly its four documented fields.
- Spoofed `userId`/`premium` parameters produced an identical own-account payload.
- Account displayed Free consistently with the API.
- Home → My Leagues → Iron Throne → Power Rankings → reload remained usable,
  retained the selected team, and introduced no premium block or unauthorized
  League response.
- All four existing tool shells loaded. Vegas Value retained its existing
  free-member gate.
- Anonymous Home remained signed out without My Leagues navigation.

No browser responses/auth were mocked, and no account, membership, import, sync,
or billing operation was created for the browser check. A final Home screenshot
also confirmed the running application renders normally.

Background resource 403 logs occurred on Account and Record Predictor without a
user-facing rendering failure. The Account checked-feature list was separately
confirmed to be pre-existing **upgrade-benefit copy**, not current free-user
authorization; it does not contradict or override the server's feature map.

The League/API regression suite ran sequentially in a schema-only temporary
development database: 34 tables, zero initial application rows, no foreign
servers/tables or cross-schema foreign-key dependencies. Provider responses were
fixtures/local only. Shared Stats Guy state was identical before/after; the
temporary database and fixture data were removed.

The final startup harness bundles and runs the **real production entry, Express
app, middleware stack, and router graph** under `NODE_ENV=production`. Only
external PostgreSQL/Stripe/provider/scheduler boundaries and Clerk authentication
are isolated. Unexpected network calls fail the harness. The real health route
returns 200, the real protected League route returns 401, and no public DDL runs.
This is not a claim of testing live production services.

## 10. Builds, types, and runtime

- Full root TypeScript check: **passed**, including composite libraries, all
  application artifacts, and scripts.
- API production build: **passed**, including copying the Stripe-owned migration
  assets required by its existing initialization.
- Main-menu, Best Ball, Redraft, Record Predictor, and Vegas Value production
  builds: **all passed**.
- Whitespace/diff validation: **passed**.
- Relevant development workflows restarted successfully.

Existing chunk-size and React/Clerk peer-range warnings remain maintenance
findings, not observed build failures. No dependencies were upgraded: the lockfile
change only links the existing shared access package into the API package.

## 11. Environment and activation requirements

No new secret or environment variable is required by the entitlement additions.

Existing deployment requirements remain:

- Runtime-managed PostgreSQL configuration.
- Correct Replit-managed production Clerk keys/tenant and proxy/domain settings.
- API production mode, service ports, and artifact base-path routing.
- Existing managed production Stripe connection and verified signed webhook/
  subscription/product/price configuration before live billing use.
- Other existing integrations retain their own credentials; none were changed.

Do not create fake Stripe keys or replace managed Clerk keys manually. Stats Guy
requires no provider credential in its current public integration.

## 12. Non-blocking maintenance

- Existing large frontend chunks.
- Existing dependency advisory debt from the prior audit; no mass upgrade or
  broad rescan was performed.
- Legacy logging outside the changed entitlement paths, including unstructured
  console calls, remains maintenance work. New entitlement errors use the
  structured logger and return generic messages.
- Existing provider startup refreshes can report unavailable season data while
  preserving prior valid datasets; these were not changed.

## 13. Scope confirmations

- No deployment or publishing performed.
- No production database, secrets, environment variables, or Clerk settings changed.
- No production migration applied.
- No real payment, checkout, price, product, or account created for testing.
- No Home redesign, League Hub rewrite, additional paywall, or invented pricing.
- Best Ball and all other existing tools preserved.
- Stats Guy, Sleeper sync, Power Rankings v1.0, weights 35/20/15/15/10/5, and SOS
  methodology unchanged.
- No Redis, queue, microservice, or replacement billing system introduced.

Normal development startup retained its pre-existing Stripe/provider refresh
behavior, and browser checks emitted normal development analytics.