# Phase 18 — Final production release gate

Audit snapshot: September 18, 2026 (UTC).

## 1. FINAL STATUS — RELEASE BLOCKED

The remaining mandatory gate is **production authentication configuration and
cross-domain verification**. Public endpoints establish production Clerk mode
and working proxy routing, but do not establish the intended authorized-origin,
redirect-allowlist, canonical-domain and authenticated cross-domain policies.
These remain **MANUAL PRODUCTION-CONSOLE VERIFICATION REQUIRED**.

An older public deployment already exists. This audit did not publish the
current candidate, apply production migrations, change production Clerk/Stripe
settings, perform purchases, or delete analytics/history.

### Critical release blockers

Three confirmed candidate defects were fixed, without changing product policy:

1. **Live billing catalog incompatibility:** production has separate Monthly and
   Annual products, while the candidate required one shared product. The
   candidate now accepts only the explicit approved names and validates each
   selected plan's exact product identity, amount, currency and interval.
2. **Admin Beta label:** legacy campaign audience identifiers rendered directly
   in Send history. The existing friendly label now renders “Launch cohort.”
3. **Retired registry exposure:** public entitlement responses exposed the
   dormant `vegasValue` flag. Both public responses and their generated
   contracts now omit it, without deleting or changing internal authorization.

No demonstrated application-code blocker remains after the fixes and final
browser/build verification. Sections 9 and 12 record the completed checks.

### Manual production verification

The release remains blocked until the authentication verification above is
closed. This is an unverified mandatory configuration gate, **not a claim that
the observed production authentication configuration is demonstrably broken**.
Coming Soon features, dormant implementation, and benign historical analytics
are not blockers.

## 2. Database

Fresh production catalog inspection found 14 existing public tables. The 20
required League/player-identity/market-value tables remain absent.

Fresh managed development-to-production diff:

| Operation | Count |
|---|---:|
| CREATE TABLE | 20 |
| ALTER TABLE ADD CONSTRAINT | 42 |
| CREATE INDEX, including unique indexes | 32 |
| **Total** | **94** |

- Additive only; no DROP TABLE/COLUMN, TRUNCATE, destructive type conversion,
  sequence/identity replacement, schema removal or materialized-view removal.
- No structural-data-loss flag, compatibility warning or removal-list entry.
- No duplicate SQL statements.
- All pending tables are represented in the exported Drizzle registry.
- Existing `users` primary key is `clerk_user_id`, matching the new references.
- SQL is identical to the prior reviewed reference, ignoring statement order
  and whitespace; this was compared rather than assumed.

Required tables:

`leagues`, `user_leagues`, `league_settings_versions`, `league_teams`,
`league_imports`, `canonical_players`, `player_provider_ids`, `player_aliases`,
`player_legacy_ids`, `roster_snapshots`, `roster_snapshot_players`,
`roster_snapshot_slots`, `league_sync_runs`, `league_members`, `league_matchups`,
`league_standings`, **`league_trade_snapshots`**, `market_value_snapshots`,
`market_value_snapshot_players`, `market_value_sync_runs`.

Trade constraints/unique index and market-value constraints/indexes are
included. The corresponding reference files are
`phase3-foundation.sql`, `phase4-sleeper-sync.sql`,
`phase5c-fantasycalc-market-values.sql`, `phase10b-league-trades.sql`, and the
consolidated `phase13-production-additive-reference.sql`. These are not separate
ordered migrations to replay together.

**Production is structurally ready for the reviewed additive migration, not yet
structurally ready to run League Hub.** Apply only through the separately
authorized managed Publish migration flow, after obtaining a fresh diff.
`docs/phase18-pending-production-schema.sql` is a review snapshot, not an
instruction to execute it manually. Nothing was applied.

## 3. Clerk

Verified:

- Replit-managed Clerk binding reported by the management-status tool.
- Production Clerk secret/publishable-key entries exist; values were not read.
- All three registered deployment hosts return healthy public API responses.
- Their same-origin Clerk environment endpoints return HTTP 200 and explicitly
  report production mode with development warnings disabled.
- Source uses the shared proxy and existing global auth-route normalization.
- The public environment configuration identifies the same display
  configuration across the registered hosts.
- Real existing-member development sign-in and account access passed.

Observed domains:

- `https://bestballdraftassistant.com` — deployment metadata's primary URL.
- `https://draftiqu.com`.
- `https://draft-optimizer-overlay--thesmiledoctor7.replit.app`.

All three Home URLs return HTTP 200 without a canonical redirect. Clerk's
public Home/sign-in/sign-up/post-auth defaults point to the Replit-hosted domain.
That is a registered valid host, not by itself proof of a defect.

**MANUAL PRODUCTION-CONSOLE VERIFICATION REQUIRED:**

1. Exact authorized origins and redirect allowlists.
2. Intended canonical domain and effective sign-in/sign-up/fallback/force
   redirect behavior across all registered domains.
3. Authenticated cross-domain session/return behavior.
4. Administrative confirmation of the intended managed production tenant and
   effective frontend proxy/domain binding.

Administrative configuration was not available through this session's
authorized management access; the status tool reported
`dashboardAccess: requires_personal_pro`. No keys were replaced, tenant
switched, instance created, or setting changed. No production-user login was
manufactured.

## 4. Stripe

Read-only calls to the explicitly selected **production** connection confirmed
**live mode**. The production mirror agrees with the live API.

| Plan | Live price ID | Configuration |
|---|---|---|
| Monthly | `price_1U0jZjAdyF6X6VVgzeJMqXL0` | Active; USD 1200; month × 1 |
| Annual | `price_1U0jbjAdyF6X6VVgERAttnFh` | Active; USD 6000; month × 12 |

Both use licensed, per-unit billing with no price trial. Annual month × 12 is
recognized as annual; no price mutation or conversion was needed.

The approved existing live products are “DraftIQu Premium Monthly” and
“DraftIQu Premium Annual.” Development's shared “DraftIQu Premium” product
remains supported. After the compatibility fix, the candidate selector and
expanded-product validator passed against the **actual live catalog**, using
GET requests only. The public billing-config response shape is unchanged.
Duplicate/ambiguous catalogs and arbitrary product identities still fail closed.

Verified configuration:

- One enabled live webhook at the registered Replit-hosted
  `/api/stripe/webhook` endpoint.
- Checkout, subscription, invoice/payment and relevant lifecycle events
  included in its enabled-event set.
- A nonempty signing secret exists in the managed production webhook storage;
  only a Boolean existence result was returned.
- Historical test/live webhook rows have distinct account bindings; no
  mixed-mode account binding was found.
- Product/price/customer/subscription/invoice mirror sync states are complete,
  with no recorded error flags in the inspected rows.
- Exactly one active live default Customer Portal configuration is available:
  invoice history, payment-method/customer updates, and cancellation at period
  end enabled.

Source/tests preserve signed-webhook processing, renewal/expiration handling,
server-owned entitlement reconciliation, Founder behavior and cancellation
access through the appropriate active period.

Phase 16's sandbox Checkout/Portal/webhook/lifecycle evidence remains valid.
No live purchase, Checkout session, Portal session, product, price or
subscription was created during this gate. Actual future renewal/payment-failure
delivery and a production-authenticated billing return were not manufactured;
confirm the authenticated return as part of production authentication sign-off.

## 5. Security

Fresh unauthenticated candidate requests returned **401** for:

- `/api/leagues`;
- `/api/me/entitlements`;
- `/api/billing/invoices`;
- protected League Overview;
- POST Checkout and Portal, including a spoofed `premium=true` request body.

Existing-member browser access proves real Clerk authentication and authorized
League/account reads. Existing route tests/code review establish cross-user and
cross-league denial, selected-team and sync league scoping, and server-derived
customer/subscription identity. Earlier isolated HTTP authorization evidence was
retained rather than recreating memberships in shared development data.

Focused tests cover spoofed plan/price/identity inputs, server-owned entitlement
state, Founder/comp/paid-user rules, public feature-map preservation, omission of
Stripe IDs, and anonymous 401 responses. Both public entitlement endpoints omit
the retired product without changing internal resolver results.

Phase 17's sanitizer remains unchanged. Its transport, storage, proxy and
serialized-log tests remain valid evidence; sensitive URL copies are sanitized,
not actual auth URLs or headers.

**Scope precision:** reusable Premium middleware is tested, but is not a new
hard paywall around existing standalone tool operations. Legacy guest/soft-gate
policy was not changed. This report does not represent unimplemented Coming Soon
features as paid API functionality.

## 6. Historical telemetry

Aggregate-only investigation; no raw credential values or private URLs included
in reports:

| Storage | Finding |
|---|---|
| Production analytics | 28,077 inspected rows; no recognizable retained bearer/token/code credential values found by the documented classifiers |
| Production feedback | 36 inspected rows; no page query strings; two screenshot references, image contents not inspected |
| Development analytics | 1,624 inspected rows; 63 landing pages retain truncated credential-shaped Clerk handshake material at the old 512-character cap |
| Saved development API log | Five credential-shaped Clerk handshake JWT occurrences in one capture |
| Other saved logs | No candidates in the other nine inspected captures, including the saved production log capture |
| Hosted production logs | No candidates in the available filtered 100-line sample; not a certification of all historical retention |

The development records include four distinct handshake prefixes and 22 opaque
accompanying browser-parameter values. No signature validity, replay or
authentication attempt was made with retained material.

Production's 860 encoded/redirect-context rows were ordinary redirect context;
7,481 `d` values were draft UUIDs. Two `createdSessionId` values were session
identifiers, not bearer credentials. Broad keyword matches were not mislabeled
as secrets.

**Remediation:** obtain explicit owner authorization for targeted sanitation of
the affected development analytics fields and saved development API log,
preserving event/navigation history. No blanket purge is justified by the
production findings, and no deletion was performed.

A production purge is **not established as necessary before launch** by these
findings. Development cleanup is a separate recommended privacy action, not a
manufactured production blocker; address it before exporting or sharing affected
development data/logs.

No general analytics/feedback TTL was found. Browser attribution has no TTL but
Phase 17 repairs its own localStorage key on revisits. Other browser profiles,
screenshots, backups, provider retention and unreturned historical production
logs are not certified clean. If later review confirms production credentials,
use narrowly scoped remediation with explicit production-deletion authorization.

Details: `docs/phase18-historical-telemetry-audit.md`.

## 7. Premium

- Locked pricing remains $12/month, $60/year, $5/month annual equivalent.
- Immediate billing and no-trial disclosure remains visible.
- Basic League features remain Free.
- Advanced League capabilities retain Coming Soon status for every account
  tier; no functionality or access is fabricated.
- Founder/comp behavior and server-owned paid-state resolution remain intact.
- The public schema now represents all 24 nonretired feature flags, including
  existing false Coming Soon flags formerly omitted by the account validator.
- No Redraft, Best Ball or Record Predictor policy/calculation changes.

## 8. League Hub

The real existing authorized development member completed:

Home → My Leagues → League Hub → Overview → Power Rankings → Matchups → Rosters
→ Trades → Waivers → Home → Premium → Account.

Real saved leagues, saved team, retained roster/matchup/transaction data and
server-truthful Free status were observed. Success-but-stale data, stale
calculations, unfinalized matchup scoring and failed transaction statuses were
shown honestly. No sync, import, save, team selection change or membership
creation was used to make the test pass.

Code/targeted-test audit found no change to locked Power Rankings methodology,
Stats Guy valuation semantics/freshness, league-scoped sync, matchup finalization
or retained transaction handling. The existing member's temporary test session
was signed out.

Details: `docs/phase18-security-league-audit.md`.

## 9. Product routes and responsive behavior

| Route | Final evidence |
|---|---|
| `/` | Desktop and 390px Home/nav/CTA checks passed |
| `/leagues` | Real member saved leagues and guest auth gate passed on desktop/mobile |
| `/leagues/add` | Authenticated desktop import/source chooser rendered; no import submitted |
| `/leagues/:leagueId` | Real member, all six tabs, saved team and truthful stale states passed on desktop/mobile |
| `/best-ball/` | Guest/member desktop shells and guest mobile setup passed |
| `/redraft/` | Guest/member desktop shells passed; final 390px static screenshot renders normally |
| `/record-predictor/` | Member desktop and fresh guest desktop/mobile renders passed |
| `/premium` | Guest/member and desktop/mobile pricing/disclosure/navigation checks passed |
| `/account` | Real member and 390px account-state checks passed |

The initial guest Record Predictor check encountered a missing-context Vite
overlay while shared modules were changing. Source investigation found
unconditional provider ancestry and identical context imports for guest and
member sessions. After the final workflow restart, a brand-new guest context,
reload and separate 390px context rendered normally without that error. This
is consistent with a development HMR-context transient; no persistent Predictor
defect was reproduced.
No Predictor source was changed.

A fresh 390px Home screenshot renders its navigation, CTAs and League Hub
hierarchy without page clipping. Mobile browser measurements found equal
document/body viewport and scroll widths on the tested Home, League gate,
Premium, Best Ball, Predictor, My Leagues, six League Hub tabs and Account.
Internal League tab/table scrolling remains intentional.

Redraft mobile browser interaction timed out during development reconnect
activity. After final builds settled, a separate 390px screenshot confirmed its
shell/League Library renders without an error overlay or visible page clipping;
that static check is not represented as a complete mobile interaction test.
No live purchase, simulation, draft, reset, export or other destructive action
was part of route smoke. Development-key warnings and isolated nonblocking
resource/reconnect messages were not misclassified as authorization failures.

## 10. Beta

Static/public-content audits and browser smoke found no active user-facing Beta
label outside the identified legacy admin history rendering. That rendering is
now fixed with a rendered regression. Internal audience identifiers and
historical documentation remain intact.

## 11. Vegas Value

No public navigation, landing card, tool menu, Account/Premium promotion, admin
product listing or marketing surface exposes the retired product. Public
entitlement maps and generated validators now omit its flag. The dormant
implementation/internal registry is preserved.

Record Predictor's contextual “Vegas Verdicts” is a separate existing feature,
not a reintroduction of Vegas Value.

## 12. Build and tests

Initial audit: seven builds passed (four active frontends, dormant shell, design
sandbox, API) and workspace typecheck passed.

Post-fix targeted runs all passed:

- Billing/entitlement regressions: **21 passed**.
- Public API map/middleware/semantics/retired predicates: **23 passed**.
- Admin history and Account UI: **12 passed**.
- Shared feature/hook tests: **7 passed**.
- Initial navigation/Home/content/retired smoke: **37 passed**.

These groups overlap and must not be summed as a unique test count.
Fourteen focused regression cases were added across the billing and
visibility fixes. Phase 16/17's unchanged larger suites were not repeated.

The API rebuilt successfully during its final workflow restart. All five
active development services are running without fatal errors in inspected
recent workflow output.

The first consolidated parallel typecheck exceeded the shell time budget
without reporting a compiler error. Shared declaration generation completed;
the remaining checks and active frontend builds were then run sequentially.
The sequential run exited **0**: all eight artifact/script typechecks passed,
followed by successful main-menu, Best Ball, Redraft and Record Predictor
production builds. These results cover the final billing, public-contract and
admin-label changes; the timeout itself was not counted as a pass.

Existing Vite chunk-size/source-map warnings are nonblocking. No dependency
upgrade or broad refactor was performed.

## 13. Dependencies

Fresh advisory review matches the prior 180-record baseline:
14 critical, 112 high, 47 moderate, 7 low; 70 npm and 110 Python records.
Severity is not itself proof of an exploitable application path.

No demonstrated production blocker was identified:

- Critical Orval findings concern malicious build-time inputs; the project uses
  its trusted local specification.
- Critical GitPython findings are outside the configured production products.
- Reported proxy/Drizzle/parser/cookie issues did not have a demonstrated
  vulnerable reachable candidate path in this audit.

Compatible maintenance remains recommended. No broad upgrade was attempted.
Details: `docs/phase18-product-build-audit.md`.

## 14. Required actions before deployment

1. Close the mandatory production Clerk origin/redirect/canonical-domain,
   authenticated cross-domain and tenant/proxy verification items.
2. Obtain separate explicit deployment authorization. Refresh the schema diff
   and accept only the intended additive 20-table/94-statement migration through
   the managed Publish flow; do not replay reference SQL manually.
3. Include the fixed billing catalog compatibility, public-map/admin label fixes
   and Phase 17 privacy protections in that authorized release. Reconfirm that
   live price IDs and portal/webhook configuration have not drifted.
4. At the authorized rollout, verify League endpoints and a real production
   authenticated return on the approved canonical domain. No unnecessary live
   purchase is required merely to read catalog/portal/webhook configuration.

## 15. Post-launch / future work

- Compatible dependency maintenance and bundle-size improvements.
- An explicit retention policy for analytics, feedback and log captures.
- Owner-authorized targeted development historical-credential sanitation,
  without deleting unrelated analytics; recommended promptly before sharing
  affected development data, not classified as a production purge requirement.
- Optional Stripe test-clock renewal/payment-failure boundary automation.
- Coming Soon capabilities when separately scoped and implemented.

None of these optional product/maintenance items is being used to manufacture
a release blocker.