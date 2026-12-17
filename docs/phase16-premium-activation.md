# Phase 16 — Premium activation verification

Verified September 17, 2026 (America/Chicago).

**Development and Stripe test mode only. Nothing was deployed or published. Production configuration and production data were not changed.**

## 1. Premium pricing implemented

- Monthly: **$12 USD/month**.
- Annual: **$60 USD/year**, displayed with **$5/month equivalent**.
- No free trial; checkout starts paid billing immediately.
- Both the server and purchase UI validate the configured amounts/currency. The server additionally validates product identity, active state, recurring interval, usage type, and billing scheme.

## 2. Monthly Stripe price used

`price_1U0lEkRWa8DEutJ1968uiZ84`

Verified active, test mode, USD 1200, recurring monthly, on the existing **DraftIQu Premium** product.

## 3. Annual Stripe price used

`price_1U0lEkRWa8DEutJ1xRWcOtxG`

Verified active, test mode, USD 6000, recurring yearly, on the same existing product.

## 4. Stripe Checkout status

**Passed in test mode.** A browser journey verified:

1. Guest Upgrade preserved the selected monthly interval through the authentication destination.
2. A newly authenticated Free account opened real Stripe test Checkout showing $12/month.
3. Switching to annual opened Checkout showing $60/year and expired the abandoned monthly session.
4. Exactly one annual sandbox payment completed.
5. The return displayed server-confirmed Premium/Active/Annual and the correct renewal date.
6. Premium then offered subscription management instead of another purchase.

The browser harness required re-authentication to the same disposable account after some back-navigation from Stripe. The completed checkout return itself succeeded. Production authentication/return-domain behavior remains a launch check.

## 5. Stripe webhook status

**Enabled and verified with real test events.** The managed webhook updated the Stripe mirror and application user cache automatically before the lifecycle verifier called the entitlement reader.

Signature rejection and failed-sync behavior are also covered by targeted tests. A failed sync remains retryable; a missing mirror or failed read does not invent a downgrade or grant.

## 6. Customer Portal status

**Working in test mode.** Test configuration `bpc_1UGtO4RWa8DEutJ1KQIjT6Bf` was created with DraftIQu metadata, invoice history, payment-method/customer updates, and cancellation at period end.

The server discovers the app-tagged active configuration rather than hardcoding its ID. Ambiguous/missing configuration fails with an actionable error. Browser verification opened the real test portal and displayed the annual subscription, renewal date, and paid invoice.

## 7. Free features

Unlimited basic leagues, league import/sync, basic League Overview, basic Power Rankings, Matchups, Rosters, Trades, and Waivers remain Free.

## 8. Premium features actually gated

**No newly listed advanced League Hub capability was found as an independently implemented feature that could honestly be activated in this phase.**

Existing Premium classifications/protections for Live Draft Sync, Projection Editing, Player Compare, and PDF Export were left unchanged. The retired Vegas Value registry entry remains preserved but is not offered in the UI.

No entire League Hub tab, existing calculation, basic history view, or Stats Guy methodology was moved behind a new paid gate.

## 9. Premium features registered but Coming Soon

The existing server-owned registry now explicitly identifies these as unavailable with a planned Premium tier:

- Advanced Power Rankings
- Historical Analytics
- Advanced Trade Analysis
- Advanced Waiver Analysis
- Custom Rankings
- League Exports
- Shareable Graphics
- Expanded League Analytics

Coming Soon means unavailable to Free, Premium, and Founder users alike until implemented. The Premium page groups exports/graphics into one marketing row. No fake calculations, history, exports, or endpoint implementations were added.

## 10. Account billing behavior

- Free: Upgrade links to Premium.
- Paid monthly/annual: server-owned status, interval, renewal/end date, and portal management.
- Cancellation at period end: access retained while subscription remains active; date labeled as ending rather than renewing.
- Canceled: canceled record and end date shown; upgrade available again.
- Unpaid/paused/incomplete: management remains available without another checkout.
- Incomplete-expired: does not falsely block a fresh checkout.
- Comped Premium: access shown without inventing a paid subscription.
- Missing interval/status: not fabricated as Monthly/Active.
- Return markers only start bounded verification; they never grant access.
- Delayed confirmation offers Refresh Status and suppresses another purchase.
- Entitlement/portal failures expose error and retry states.

## 11. Founder behavior

Existing lifetime Founder access, recognition, and grant rules remain intact. Founder checkout is rejected server-side and the UI does not offer another purchase. No existing Founder record was altered.

## 12. Premium page redesign

Responsive Free/Premium comparison cards, monthly/annual toggle, exact USD pricing, annual equivalent, account-aware actions, and explicit Coming Soon labels.

A prominent pre-purchase notice says the listed advanced League Hub features are not available yet and paid billing starts immediately without a trial. `/pricing` uses the same page to avoid conflicting pricing.

Desktop screenshot and 390px browser checks passed. Premium and Account showed no horizontal overflow in the tested mobile viewport.

## 13. League Hub gating summary

Home, Power Rankings, Trades, and Waivers distinguish free basics from upcoming advanced capabilities using the existing presentation components. The registry remains the source of truth. No parallel entitlement system, new service, queue, or cache infrastructure was introduced.

## 14. Redraft unchanged

No changes in the Redraft artifact. Its monetization, draft logic, sync behavior, and existing gates were not changed.

## 15. Best Ball unchanged

No changes in the Best Ball/Draft Assistant artifact. Its monetization and draft behavior were not changed.

## 16. Record Predictor unchanged

No changes in the Record Predictor artifact or its monetization/calculations.

## 17. Vegas Value remains invisible

Retired-product visibility tests passed. No navigation, pricing, feature card, or other user-facing entry was restored. Its underlying architecture/data support remains intact.

Phase 15's removal of user-facing Beta labels remains intact. The remaining internal analytics audience value is displayed as “Launch cohort,” not Beta.

## 18. Security tests

Targeted tests cover:

- Unauthenticated checkout/portal rejection and server-owned identity.
- Founder/comp/paid-user checkout guards.
- Spoofed, unknown, stale, mismatched, missing, and ambiguous prices.
- Concurrent checkout serialization across workers, customer/session reuse, interval switching, and completion races.
- Reuse of the lock's database connection under pool saturation.
- Safe same-origin return destinations.
- Rejection of missing, forged, and tampered webhook signatures.
- Stripe-sync/reconciliation failures without fabricated access changes.
- Coming Soon/unknown-feature denial and unchanged Free/Premium resolution.
- Cross-user League authorization/import isolation through real routes and the development database.

This is targeted verification, not a claim of a full security audit. An existing analytics privacy issue was observed separately: auth-related URL query parameters can enter landing-page analytics. Redaction is a recommended pre-production follow-up.

## 19. Subscription tests

The safe development-only lifecycle verifier passed real Stripe/webhook checks for **both monthly and annual**:

- Activation and correct entitlement interval/period.
- Period-end cancellation retaining Premium.
- Cancellation reversal restoring renewal.
- Immediate cancellation removing Premium.
- Real portal session creation.

Its test-mode/deployment guards run before writes. Disposable customers, subscriptions, application users, and verifier analytics were cleaned up.

Unit tests additionally cover renewal/expiration, past-due grace, restoration, terminal states, Founder/comp overrides, mirror lag, and failed reads. Actual passage across a billing boundary using a Stripe test clock was **not** exercised.

The browser saw active access immediately after payment; it did not capture the transient pending state. Pending/timeouts/retry and false return-marker protection are covered by UI/hook tests instead.

## 20. Regression tests

- Main-menu Vitest suite: **173 passed**.
- Main-menu Node/source-contract suite: **17 passed**.
- Shared access/presentation tests: **18 passed**.
- Billing/routes/webhook/entitlement targeted tests: **32 passed**.
- League route parsing and HTTP authorization/import isolation: **5 passed**.
- Retired-product visibility: **4 passed**.
- Browser: guest/auth intent, monthly/annual Checkout, annual payment, active Account, portal, responsive Premium/Account.

Existing League Overview, Power Rankings, Matchups, Rosters, Trades, and Waivers component regressions are included in the main-menu suite. The three standalone tools were unchanged and passed workspace typechecking; no new full browser draft/simulation runs were performed.

## 21. Typecheck/build results

- Root `pnpm typecheck`: passed, including shared-library declaration rebuild and all artifact/script checks.
- Main-menu production bundle: passed.
- API-server build/start: passed during its workflow restart.
- Changed-file whitespace check: passed.
- Both changed development services running successfully.

Non-blocking warning: the main-menu bundle exceeds Vite's 500 KB chunk advisory. No dependency or toolchain changes were made.

## 22. Before production billing is enabled

1. Obtain explicit approval for live billing and any publishing. Neither was performed here.
2. Verify/activate the live Stripe product and exact $12/month and $60/year USD prices. The IDs above are verified test-mode prices, not a live launch configuration.
3. Verify the production signed webhook, live portal configuration, published return origin, and production Clerk authentication round trip.
4. Review immediate billing for an explicitly Coming Soon League Hub roadmap; the disclosure must remain until the features actually exist.
5. Confirm customer-facing business/support, cancellation/refund, tax, and payment settings.
6. Redact auth-related query parameters from analytics capture/storage/logging before launch.
7. Recommended additional automation: a Stripe test-clock billing-boundary renewal/payment-failure check.
8. Perform an approved live-billing smoke test and review deployment/database changes before any eventual publish.

No schema migration was introduced by this phase.

## Reusable verification

Safe real test-mode lifecycle check, with the development API/webhook running:

```sh
NODE_ENV=development pnpm --filter @workspace/scripts exec tsx src/verify-premium-lifecycle.ts
```

Do not use the older fixed-user `verify-billing.ts` script as a substitute.