# Phase 17 — Authentication URL parameter redaction

**Development-only change. Nothing was deployed or published.**

## 1. Root cause

Analytics copied `window.location.pathname + window.location.search` into landing-page context and pageview properties. The landing URL was also retained in first-/last-touch attribution storage and forwarded in attribution headers. Server normalization capped lengths but did not remove authentication query parameters. Internal analytics callers could bypass that normalizer.

Normal HTTP request logging already removed query strings. However, structured error messages, stacks, nested URL fields, and analytics log records did not share an equivalent safeguard.

## 2. Exact locations affected

| Location | Protection |
|---|---|
| `lib/access/src/analytics/privacy.ts` | One dependency-free telemetry sanitizer, shared with the server through `@workspace/access/analytics-privacy`. |
| `lib/access/src/analytics.ts` | Landing/pageview copies, custom-transport event boundary, and attribution-header serialization. |
| `lib/access/src/analytics/attribution.ts` | URL-derived attribution before storage; repair of stale attribution on read and write. |
| `lib/access/src/analytics/transport.ts` | Defense immediately before default fetch/beacon serialization. |
| `artifacts/api-server/src/lib/analyticsEnvelope.ts` | Body/header context, landing URL, URL-bearing attribution strings, nested event properties, referrer userinfo removal. |
| `artifacts/api-server/src/lib/entitlements.ts` — `recordAnalyticsEvent` only | Sanitized copies before analytics logging and database insertion, including internal callers. Entitlement decisions are unchanged. |
| `artifacts/api-server/src/lib/logger.ts` | Shared protection on Pino's serialized output, including errors, nested configuration, messages and child bindings. |
| `artifacts/api-server/src/app.ts` | Existing pathname-only request serializer preserved and made testable. |
| `artifacts/api-server/src/routes/feedback.ts` | Defensive page-context sanitation and protected logging instead of raw error console output. |

The audit also covered Clerk proxy forwarding, auth navigation, Stripe return destinations, client console/error reporting, referrer classification, analytics identifier storage, and application analytics bootstraps. No configured external analytics/error-reporting SDK was found in the audited source; the current collector is the first-party API. Feedback's browser-generated page field was already pathname-only.

## 3. Approach

- Sanitize telemetry **copies**, before persistence or transmission.
- Share one pure implementation across client and server, rather than adding independent deny lists.
- Remove sensitive parameter names case-insensitively, including encoded/repeated forms, nested encoded URLs, sensitive fragments and URL userinfo.
- Protect embedded URL/query text in error messages and nested telemetry properties.
- Bound recursion, input length and collection size; handle cycles and malformed input without emitting an unsafe fallback.
- Preserve useful ordinary navigation and attribution parameters such as `interval`, `billing`, league/week context, UTM values and referrals.
- Repair only the existing attribution storage key; do not reset visitor/session identifiers or unrelated browser storage.
- Never modify the actual browser location, Clerk forwarding URL, authentication headers, Stripe return target, or routing state.

## 4. Data prevented from reaching telemetry

Application-generated `redirect_url` was verified in source. Installed Clerk runtime packages also confirmed use of `__clerk_handshake`, `__clerk_handshake_nonce`, `__clerk_db_jwt`, `__clerk_ticket`, `__clerk_invitation_token`, `__clerk_created_session`, Clerk redirect parameters, and sign-in/up force/fallback redirect parameters.

The policy removes Clerk-prefixed telemetry parameters and defensively handles common OAuth authorization codes/state, tokens, nonce/ticket/session credentials, client secrets, credential fields, callback/redirect destinations and sensitive fragment forms. These defensive names are not a claim that every provider is configured in this app.

Analytics' own non-credential session identifiers and normal diagnostic/event properties remain supported.

## 5. Authentication regression results

- A fresh development Clerk account completed real programmatic sign-in.
- Account identity rendered and authenticated entitlements succeeded.
- Guest and authenticated navigation continued to function with normal `interval=monthly` context.
- Analytics did not alter the actual browser query string.
- Isolated proxy tests verified original callback query and authentication headers remain forwarded.
- Shared Clerk navigation and global auth/account contract tests passed.
- The disposable browser-test account was cleaned up.

No authentication architecture, provider settings, callback handler, or real navigation target was changed.

## 6. Stripe regression results

Existing Checkout, return-path, Customer Portal, webhook, entitlement and lifecycle regression tests passed. Monthly/annual pricing, billing interval, `billing` return markers, portal configuration selection and redirect contracts were not changed.

No new payment, subscription, portal configuration or full Stripe lifecycle run was performed. Phase 16's successful sandbox purchase was not repeated.

## 7. Analytics regression results

Tests prove:

- Guest, authenticated and custom transports receive sanitized payload copies.
- Default anonymous beacon and authenticated fetch serialization are sanitized.
- Legitimate authenticated Authorization headers are unchanged.
- Pageviews, attribution, event names/properties and analytics identifiers continue to work.
- Old attribution URL copies are repaired without clearing unrelated storage.
- Body/header ingestion and internal analytics callers are protected.
- Both the analytics database arguments and serialized log output exclude synthetic sensitive URL values.
- Ordinary errors, billing/navigation context, and intentionally submitted feedback message text retain their behavior.

## 8. Tests added

- `lib/access/src/analytics/privacy.test.ts`: URL/text/object cases, encoding, repeated keys, hashes, nested URLs, malformed input, limits, cycles and nonmutation.
- `lib/access/src/analytics.test.ts`: pre-transport sanitation, beacon/auth fetch, stored attribution repair, context headers and unchanged IDs/navigation.
- `artifacts/api-server/tests/analytics-envelope.test.mjs`: sensitive body/header/props sanitation and ordinary context.
- `artifacts/api-server/tests/telemetry-privacy.test.ts`: captured Pino output, request serialization, internal log/database sinks, and feedback page behavior.
- `artifacts/api-server/tests/clerk-forwarding-privacy.test.mjs`: original authentication forwarding preserved.
- Added `test:telemetry-privacy` as a focused server test command.

Tests use synthetic values and in-memory/captured sinks; no historical analytics or production data was read or purged for these tests.

## 9. Tests passed

| Suite | Result |
|---|---:|
| Shared access/analytics/navigation | 122 passed |
| Server telemetry privacy/envelope/proxy | 16 passed |
| Billing/webhook/entitlement/retired-product regressions | 36 passed |
| Premium/Account/billing-return UI regressions | 25 passed |
| Global auth/account source contracts | 7 passed |
| **Total automated checks** | **206 passed** |

Browser evidence: real Clerk authentication and Account success; guest monthly pricing and preserved browser URL; no sensitive key matches in the inspected attribution state.

**Evidence limitation:** the browser observer exposed empty beacon bodies, so it could not directly verify pageview contents from those requests. Payload correctness is established by the transport tests, not by interpreting empty browser captures as a pass. An initial stale-attribution failure was retracted after reviewing its overly broad assertion: it matched retained ordinary campaign/path labels that intentionally shared the test prefix, not a credential leak.

## 10. Typecheck/build results

- Root `pnpm typecheck`: passed, including shared declarations and all artifact/script checks.
- Main-menu build: passed.
- API-server build/start: passed.
- Both affected development workflows running without fatal startup errors.
- Changed-file whitespace check: passed.
- Premium screenshot confirmed the unchanged monthly page renders normally.
- Existing non-blocking Vite large-chunk warning remains.

## 11. Remaining security/privacy considerations

- This prevents new collection through the audited application paths. It does **not** retroactively remove historical analytics rows, existing log files, backups, or previously collected third-party data.
- Production has not received this change because publishing was explicitly prohibited.
- Hosting/proxy/provider-level telemetry outside this repository was not changed or certified.
- Intentional feedback messages are user content, not automatically scrubbed URL telemetry; a user can still deliberately paste sensitive text there.
- This was a focused authentication-URL privacy fix, not a full security audit or a general-purpose arbitrary-secret detector.

No pricing, entitlement logic, Premium functionality, League Hub functionality, draft behavior, Record Predictor behavior, or authentication/Stripe architecture was changed.