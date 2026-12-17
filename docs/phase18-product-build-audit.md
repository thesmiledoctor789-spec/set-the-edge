# Phase 18 — Product, build, and dependency audit

Date: September 18, 2026. Scope: static gates 8–13; runtime/member/mobile/desktop
journeys belong to the parent tester. The initial audit was read-only. The owner
then authorized the two narrowly scoped product/public-serialization fixes
documented below. No deployment, workflow restart, provider operation, database
mutation, dependency change, or configuration change was performed.

## Confirmed gate gaps — resolved after owner authorization

### Gate 9: reachable admin Beta label — resolved

The initial audit found that the audience selector correctly labeled its internal
`beta` value **Launch cohort**, but
`artifacts/main-menu/src/pages/AdminEmail.tsx:427` rendered `c.audience` directly
in Send history, with CSS capitalization.

The normal send path accepts that audience and persists it unchanged
(`artifacts/api-server/src/routes/adminEmail.ts:172–198`); the campaigns endpoint
returns it unchanged (`:132–142`). Consequently a campaign with the supported
Launch cohort audience could display **Beta** in the admin history table.

This is a reachable application-owned label, not merely an internal identifier
or a grep false positive. Actual campaign rows were not queried and no campaign
was created or sent. The current presence of such a row is unverified; the
rendering defect and supported path producing it are established statically.
**Fix:** Send history now uses the existing friendly audience-label mapping.
Internal audience IDs and campaign data remain unchanged. A rendered-component
regression verifies all five supported audience labels, including historical
`beta` → Launch cohort, absence of a Beta text label, and retention of the
backward-compatible selector value.

### Gate 10: retired member-facing feature key — resolved

No visible active product navigation/card/marketing entry was found. The initial
audit nevertheless established this response path:

- `lib/access/src/features.ts:28` retains `vegasValue`.
- `resolveFeatureAccess()` enumerates every registry entry.
- `artifacts/api-server/src/lib/entitlements.ts:337` includes that complete map.
- `/api/me/entitlements` returned it in its member response.
- `/api/account/entitlements` also returned it; its generated Zod response schema
  explicitly included `vegasValue`.

A read-only execution of the real resolver confirmed the key exists in both
Free and Premium maps, and its Premium value is `true`. This is not an access
bypass, and no current visible component was found rendering the entry. It is
an authenticated client-visible feature-registry disclosure, relevant to the
explicit gate requirement that retired products not appear in feature registries
exposed to users.

**Fix:** Both routes now serialize their feature map through
`publicFeatureAccess`, which copies the map without `vegasValue`. It does not
mutate the internal map. Internal registry/resolver and dormant backend feature
middleware behavior remain unchanged. The shared frontend entitlement type now
describes the public map.

The checked-in OpenAPI spec is the source of truth for public generated contracts.
It was updated and the existing `pnpm --filter @workspace/api-spec run codegen`
workflow regenerated only the relevant client schema, Zod responses, and feature
map derived type. The public spec/generated contracts contain no `vegasValue`.
The prior spec omitted seven existing Coming Soon flags that the legacy endpoint
already returned; they are now explicitly represented so the account Zod
serializer preserves all 24 nonretired flags. This adds no capability or grant:
all existing Coming Soon flags remain false.

Isolated HTTP tests exercise both actual routers for Free, Premium, Founder,
and comp fixtures, verifying exact nonretired maps, unchanged account states,
identity scoping despite spoofing query parameters, absence of Stripe identifiers,
and nonmutation of the dormant internal grant. Anonymous requests remain 401.
These use test identities/in-memory entitlement adapters, not real member data
or production Clerk validation.

## Gates 8 and 11 — static route/hierarchy evidence

- Root App declares `/`, `/premium`, `/leagues`, `/leagues/add`, league detail,
  and all five detailed League Hub subroutes.
- All League Hub entry/detail routes use `LeagueAuthBoundary`, which waits for
  auth, shows the signed-out prompt, preserves the intended destination, and
  remounts private form state when account identity changes.
- Best Ball, Redraft, and Record Predictor have separate artifact mounts with
  matching production static directories and SPA rewrites.
- Home ordering is Hero → League Hub → Draft Tools → Analysis → Premium.
  League Hub has the Flagship Product marker and six capability cards; Redraft
  precedes Best Ball; Record Predictor is the analysis card.
- Hero and League Hub CTAs point to `/leagues` or signup with that destination;
  tool links point to their registered base paths; Premium discovery points to
  `/premium`, or `/account` for an entitled member.
- Coming Soon League analytics are explicitly described as unavailable.
- Static route declarations and asset tests do not certify runtime HTTP
  responses, missing network assets, console behavior, visual emphasis, or
  overflow. Those require the parent browser report.

## Gates 9 and 10 — other string reachability results

Repository searches covered active tool source, shared brand/access components,
main-menu/admin pages, active HTML/manifests, email templates, and retired entry
points.

- No hardcoded active Beta label found; compatibility `BetaBadge` returns null.
  The admin history exception found through dataflow is now fixed.
- Admin email audience dropdown and composer use Launch cohort.
- Admin analytics filters retired tool/source identifiers both in responses and
  UI; feedback similarly filters retired page rows in response/UI. Four focused
  predicate tests passed. This is not a live admin-data rendering test.
- Home, Account, Premium, pricing, FAQ, shared product menus, footers, and active
  tool navigation do not advertise Vegas Value.
- The retired artifact HTML says only Page unavailable, has noindex/nofollow,
  and links Home. Its entry module has no runtime imports or mount: the dormant
  App containing historical product copy is not loaded by that entry.
- The artifact configuration still has the old title; that is workspace
  metadata, not an in-product navigation label.
- Record Predictor's Vegas win totals/Vegas Verdicts are distinct active
  analysis concepts, not the retired Vegas Value product.
- Preserved source/comments/tests/history and the dormant implementation are
  not evidence of visible labels by themselves.

## Gate 12 — current builds and targeted tests

Commands used the PORT and BASE_PATH values in each artifact's configuration.
No development server was started or restarted.

| Build | PORT | BASE_PATH | Result |
|---|---:|---|---|
| Main menu | 20393 | `/` | pass |
| Best Ball | 21686 | `/best-ball/` | pass |
| Redraft | 19460 | `/redraft/` | pass |
| Record Predictor | 21555 | `/record-predictor/` | pass |
| Retired Vegas entry | 20992 | `/vegas-value/` | pass |
| Design mockup sandbox | 8081 | `/__mockup` | pass |
| API backend | build does not start a listener | n/a | pass |

**7 successful builds: 6 frontend and 1 backend.** The design sandbox is an
extra check, not a production product. The Python BBM explorer has no configured
production build and is not one of the active product artifacts.

Root `pnpm typecheck`: **passed**, including the TypeScript shared-library
project-reference build and all eight artifact/script typecheck commands.

| Focused check | Passed |
|---|---:|
| ProductNavigation + home-dashboard component tests | 23 |
| Homepage organization + brand assets static contracts | 10 |
| Retired-product API visibility predicates | 4 |
| **Total newly executed targeted tests** | **37** |

No failed or skipped test in these runs. The resolver inspection above is an
additional diagnostic, not counted as a test suite. Prior Phase 12–17 readiness
documents were reviewed first; Phase 17's 206 checks and the earlier full product
regressions were not rerun wholesale.

Four active product builds emit nonfatal Vite large-chunk warnings and
source-map original-location diagnostics for UI modules; all exit zero.
The retired and design builds and backend build complete without those warnings.
No claim is made that bundle size is a launch-time performance failure.

Build/typecheck evidence was collected before independently owned billing edits
appeared during this parallel audit. The owning agent should associate its final
backend validation with the final merged source state rather than assume these
earlier results cover later modifications.

### Post-fix targeted regressions

| Check | Passed |
|---|---:|
| Actual public entitlement routers, middleware, semantics, retired predicates | 23 |
| Admin send-history labels and Account entitlement UI | 12 |
| Shared internal feature rules and public entitlement hook | 7 |
| **Post-fix total** | **42** |

Zero failures/skips. This is 42 post-fix executions, not 42 newly authored tests:
11 new tests were added (10 public-router cases and 1 admin rendering case), and
existing expectations were updated where the public contract intentionally
changed. The four retired-predicate tests also ran during the initial 37-test
audit. No post-fix build/typecheck or workflow restart was run here, as directed;
the parent owns final consolidated validation and one restart after both workers'
changes. Whitespace/diff checks passed. No billing-worker files were edited.

## Gate 13 — dependency relevance

The required security-skill `runDependencyAudit()` completed. Counts match the
Phase 12 baseline: **180 advisory records** = 14 critical, 112 high, 47 moderate,
7 low (70 npm and 110 Python records). Advisory counts include duplicate
ecosystem/alias reports and do not equal distinct exploitable application bugs.

No demonstrated production release-blocking exploit path was established:

- **http-proxy-middleware 4.0.0:** production Clerk proxy is relevant, but uses
  a fixed target, no vulnerable router-map selection, and no `fixRequestBody`.
  Compatible maintenance floor: 4.1.1.
- **drizzle-orm 0.45.1:** production relevant; inspected application SQL uses
  fixed schema/SQL identifiers and parameterized values. No `sql.identifier`
  or `sql.raw` app call was found exposing attacker-controlled identifiers.
  Compatible maintenance floor: 0.45.2.
- **path-to-regexp 8.3.0:** Express dependency; inspected API route patterns are
  static and do not use the implicated sequential optional/multiple wildcard
  constructions. Maintenance floor: 8.4.0.
- **js-cookie 3.0.5:** transitive Clerk dependency; no direct application import
  or demonstrated attacker-controlled cookie-attribute object. Maintenance
  floor: 3.0.7; dependency presence alone is not proof of exploitation.
- **body-parser/qs:** reachable parsers use default limits or the literal valid
  `5mb` limit, not an attacker-selected invalid limit. No application use of
  implicated nondefault comma/stringify settings was found.
- **DOMPurify 3.4.12:** Record Predictor's jsPDF dependency. Application PDF
  export uses canvas/image output, not the advisory's IN_PLACE sanitizer hook
  removal path. Maintenance floor: 3.4.13.
- **Orval:** 11 critical reports concern malicious code-generation inputs; the
  configuration uses a checked-in local OpenAPI file, not runtime member input.
- **GitPython:** the other three critical reports are in the Python tool
  dependency graph, not the configured Node/static production product paths.
- **xlsx:** only app-repository import found in an operator script writing
  season props, not a production workbook-upload parser.
- **Vite/Vitest/Babel/PostCSS/glob/YAML and related build tooling:** advisory
  preconditions involve dev servers, untrusted compilation/codegen inputs,
  or unused parsing flows. Product production configurations serve built static
  assets rather than Vite. This is not a certification of development-server
  security or every transitive package.

Compatible dependency maintenance remains worthwhile; no broad upgrade or
package/configuration modification was performed. No exploit requests or load
tests were sent to running services. This scope does not certify the entire
repository as vulnerability-free.