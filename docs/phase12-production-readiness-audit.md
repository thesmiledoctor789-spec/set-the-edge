# Phase 12 — League production-readiness audit

Date: September 17, 2026

## Overall status: READY WITH REQUIRED FIXES

The confirmed code defects identified by this audit have been fixed and targeted
checks pass. This is **not an unconditional production sign-off**: the final
production schema diff, production Clerk/domain setup, and the remaining
integration-verification gaps below must be reviewed before release. Nothing was
published.

## 1. Findings and fixes

### P0 — security, data loss, or production blocker

No confirmed exploitable League authorization bypass or loss of accepted League
data was found. Production rollout remains blocked until its actual schema diff
is reviewed; this audit did not establish that the production schema is current.

### P1 — significant production bugs, fixed

1. **Ambiguous transaction-player identity.** Transactions could display a
   canonical identity when multiple active Sleeper IDs mapped to that canonical.
   Transaction reads now reject that reverse ambiguity, consistent with roster
   identity handling. A regression test confirms the player remains unresolved.
   No names are guessed and no stored transactions were rewritten.
   - `artifacts/api-server/src/lib/leagueOverview.ts`
   - `artifacts/api-server/tests/league-overview.test.ts`
2. **Public-schema DDL at production startup.** The legacy application bootstrap
   and standalone `app_meta` creation ran in production, creating an additional
   schema-change path outside the reviewed Publish diff. Both are now
   development-only. Production relies on the declared schema and reviewed
   migration. Separate Stripe-owned schema setup and cache reconciliation were
   deliberately left unchanged.
   - `artifacts/api-server/src/lib/initDb.ts`
   - `artifacts/api-server/src/index.ts`
   - `artifacts/api-server/tests/production-schema-guard.test.ts`

### P2 — non-blocking defects

Fixed:

- Declared the already-existing `market_value_sync_runs_request_started_idx` in
  Drizzle alongside the equivalent context-named index. This prevents the
  registry from treating that existing index as unrepresented. Neither index
  was dropped and no schema push was run.
- Corrected a failed full transaction-scan error from “trade data” to
  “transaction data”; behavior and HTTP handling are unchanged.
- Corrected low-contrast stale/partial-sync warning text observed in the mobile
  smoke. Two local text-color classes now use the bright warning color rather
  than the dark foreground intended for solid warning badges. Added regression
  assertions; no layout or design-system change.

Open, not automatically refactored:

- My Leagues adds a sync-state query per Sleeper league; sync performs per-player
  identity lookups and per-row persistence. These are demonstrable query-count
  growth patterns, not proven launch-time performance failures.
- Overview includes overlapping historical lineup/matchup projections and full
  accepted transaction history. Large-history payload growth deserves monitoring.
- Expected market-value-sync authorization denials are logged at error level.
  Client responses remain controlled 403s.
- One Stats Guy database integration scenario self-skipped to protect shared
  cached data. It requires a properly isolated persistence test environment.
- Compatible dependency updates remain advisable; applicability is discussed
  below. No broad package upgrades were made.

### P3 — future maintenance

- The deterministic finalization schedule currently covers 2026. Future seasons
  need deliberate schedule data before use; no cutoff-policy change is needed.
- The frontend production bundle warns about a chunk above 500 kB. The generated
  main JavaScript is approximately 827 kB, or 242 kB gzip. No splitting rewrite
  was performed.
- Trusted-input build-tool advisories and out-of-scope Python/tool dependencies
  remain separate maintenance work.

## 2. Authentication, authorization, and API validation

The real Express League router was exercised against UUID-isolated development
fixture users A/B and their private leagues. The test-only Clerk request adapter
supplies identities to the real authorization code; this is not a test of Clerk's
cryptographic token verification.

- Unauthenticated list, preview/import, detail, teams, settings, access, overview,
  rankings, market values, both sync paths, and team selection return **401**.
- Both A → B and B → A private reads return **403**, including overview, which
  carries matchup, roster, trade, and waiver data.
- Cross-league league-sync, market-value-sync, and team-selection attempts return
  **403**. Neither can expose or mutate the other league.
- Passing an actual other-league team ID while selecting within an authorized
  league returns **422 TEAM_LEAGUE_MISMATCH**.
- Lists are account-scoped. Selected team membership stays user-specific even
  when a canonical provider league is legitimately shared.
- Strict mutation bodies reject missing required fields and client-supplied user
  IDs. Malformed/nonexistent IDs produce controlled errors with parameterized SQL.
- Week/filter query parameters are not part of these APIs' input contract; extra
  query parameters are ignored rather than interpreted as identity or SQL.
- Known domain failures use controlled 4xx responses. Unexpected service errors
  become generic 500 JSON; no raw SQL error or stack trace is returned to clients.
- Browser checks separately confirmed public Home, the logged-out League gate,
  and no private data for an isolated signed-in nonmember's explicit league URL.

## 3. Sleeper sync, identity, and transaction integrity

Targeted fixtures verified successful sync, repeated sync, simulated provider
failure, failed transaction scans, two later-stage rollback cases, and
concurrent per-league locking. Previously accepted valid data survives failures.

Accepted data and terminal sync metadata share one transaction. A failed attempt
cannot overwrite an already accepted terminal result. Roster content identity,
observation recency, stable matchup/standing identities, stale status, and
repeat-import behavior remain intact. Full transaction scans fail closed rather
than replacing history with incomplete provider results.

Identity remains exact Sleeper-provider-ID based. Population is transactional and
idempotent; duplicate/ambiguous mappings do not silently overwrite identities.
Unresolved players stay unresolved. No name fallback or new matcher was added.

Read-only Iron Throne checks found:

- 64 unique source transactions: 2 trades, 54 waivers, 8 free-agent transactions.
- 18 trade movements and 88 waiver/free-agent movements exactly match the saved
  source projections.
- All transaction team references resolve to stable league-team identities.
- 37 player movements without an exact active mapping remain unresolved.
- No reverse-map collision exists in that league's current validation data.

Types derive from provider transactions, not roster differences. No real league
was reset, reimported, duplicated, or manually synced for this audit.

## 4. Stats Guy

Verified existing format/context mapping, Sleeper-ID identity, `valuesAsOf`,
compatible cached snapshots, failed-refresh preservation, identical-snapshot
deduplication, 429 cooldown/retry handling, and K/DEF exclusions.

Raw missing selected-format values stay missing. Valid-identity calculation
absence retains the existing non-factor/$0 semantics. No second provider,
market-value methodology change, or additional testing bulk request was made.

The provider/context/persistence-adapter tests passed. The database integration
scenario that would touch shared cached state deliberately self-skipped; this
limits the database-level refresh-failure evidence, not the pure/adapter results.

## 5. Locked Power Rankings and finalization

Version **1.0** and weights **35/20/15/15/10/5** are unchanged:
starting market value / record / PF / SOS / PA / bench market value.

Verified min-max league-relative normalization, PA inversion, legal lineup
optimization, K/DEF exclusion, missing-value semantics, and deterministic results.
The existing Iron Throne comparison matched **28/28 canonical rows across two
controlled clocks**, with all 14 teams READY in both contexts.

Finalization remains centralized and deterministic: Tuesday **02:00
America/Chicago**, with the unusual-schedule **six-hour safeguard**. Effective
status is derived at read/calculation time; persisted raw status is unchanged.
Malformed completed matchups invalidate affected SOS samples. Neither scores
alone nor a cron job infer completion. Cutoffs do not refresh saved provider data.

## 6. Performance and error handling

No new provider N+1 or repeated Stats Guy bulk request was found in page reads.
Overview batches roster players, and market-value enrichment uses bulk reads.
The concrete database query-growth and payload observations above are retained
as P2; there was no broad performance rewrite or load/capacity certification.

As an approximate payload indicator, the temporary complete serialized Iron
Throne list + overview + rankings fixture was 544 kB uncompressed. This is a
combined fixture size, not one HTTP response or a production latency measurement.

## 7. Database and migration readiness

Development metadata confirms all **34 public tables** are represented in the
Drizzle registry. Reviewed League/membership/team/settings, roster/matchup,
canonical/provider mapping, sync-run, and transaction constraints match the
critical declared unique/FK relationships.

The SQL files are migration references, not a tracked ordered replay mechanism.
Do not blindly rerun Phase 3 against existing tables. Drizzle remains the schema
source of truth. Existing data is preserved by the targeted declaration change.

At minimum, a production database predating Phase 10B needs:

- `league_trade_snapshots`: text primary key `id`, non-null `league_id`, non-null
  JSONB `trades` default `[]`, non-null `captured_at` default `now()`;
- FK `league_id → leagues(id) ON DELETE CASCADE`;
- unique `league_trade_snapshots_league_idx (league_id)`.

Source: `lib/db/migrations/phase10b-league-trades.sql` and
`lib/db/src/schema/leagueTrades.ts`. Older production schemas may also lack
Phase 3/4/5C objects. Their actual presence was not queried.

**Before release:** review the actual Replit-managed development → production
Publish diff. Allow only intended compatible changes. Stop on unexpected table,
column, index, or sequence removal, truncate, or identity conversion. Do not
overwrite production data with development data. No manual production SQL or
startup public-schema “repair” should substitute for this review.

## 8. Required production configuration

Existence-only checks confirmed production entries for:

- `DATABASE_URL` — runtime-managed, required;
- `CLERK_SECRET_KEY`;
- `CLERK_PUBLISHABLE_KEY`;
- `VITE_CLERK_PUBLISHABLE_KEY`.

Secret values were not retrieved or displayed. Presence does not establish
correct tenant, key mode, domain authorization, or operational connectivity.
Replit-managed Clerk supplies distinct development/production tenants and keys;
verify the intended production configuration through that managed flow, not by
copying development keys.

Also required by existing service/build configuration:

- API `NODE_ENV=production`, `PORT=8080`, `/api` routing and `/api/healthz`;
- main-menu `PORT=20393`, `BASE_PATH=/`, matching root routing;
- a working same-origin `/api/__clerk` proxy and production Clerk domain setup.
  Verify `VITE_CLERK_PROXY_URL` against that intended proxy configuration; its
  production value was not independently validated.

Sleeper and the current Stats Guy endpoint use public HTTPS GETs and require no
provider secret in the present implementation. `LEAGUE_SYNC_FRESHNESS_TTL_MS` is
optional tuning, not a missing required credential. Unrelated billing/odds/email
credentials were not changed.

Deployment metadata lists `https://bestballdraftassistant.com` as primary, with
`https://draftiqu.com` and the existing Replit-hosted URL as additional domains.
Their live authentication/routing was not exercised. Validate the intended
public domains and callbacks before release.

## 9. Security scanners

All three scanners completed:

- Static code scan: **0 findings**, scan reported complete.
- Privacy/dataflow scan: **0 findings**.
- Workspace dependency scan: **180 advisories** — 14 critical, 112 high,
  47 moderate, 7 low. These are scanner advisory counts, not 180 distinct
  exploitable League defects.

League runtime applicability review found no demonstrated P0/P1 exploit path:

- `http-proxy-middleware` 4.0.0: production Clerk proxy exists, but the reported
  vulnerable `fixRequestBody` path is not used; compatible update ≥4.1.1 advised.
- `drizzle-orm` 0.45.1: League SQL/schema identifiers are trusted and values are
  parameterized; compatible update ≥0.45.2 advised.
- `path-to-regexp` 8.3.0: static trusted Express route patterns, not attacker-
  supplied patterns; update ≥8.4.0 advised.
- `js-cookie` 3.0.5 is transitive, without direct app imports; update ≥3.0.7 advised.
- Critical Orval findings concern malicious OpenAPI inputs. This project uses
  trusted local build-time specifications, not a user-supplied runtime compiler.

No claim is made that the entire repository is vulnerability-free. Python,
other-tool, and build-only advisories were separated from League launch bugs;
upgrading the whole workspace would exceed the requested targeted-fix scope.

## 10. Tests and build evidence

| Check | Result |
|---|---|
| League HTTP/access + input-route tests | 5 passed |
| Sync, identity, transaction, overview tests | 23 passed executions; 21 unique tests |
| Stats Guy, context, normalization, optimizer, engine, finalization | 67 passed, 1 safely skipped |
| New production public-schema guards | 2 passed |
| League/Home frontend: six targeted files | 141 initially passed; affected 23-test file passed after warning fix, including one new test (142 unique) |
| Iron Throne canonical comparisons | 28/28 matched |
| Shared TypeScript build | passed |
| API and main-menu TypeScript checks | passed |
| API and main-menu production builds | passed |
| Whitespace/diff validation | passed |
| Restarted development API health | 200; anonymous League list 401 |

Commands:

- `pnpm run typecheck:libs`
- `pnpm --filter @workspace/api-server run typecheck`
- `pnpm --filter @workspace/main-menu run typecheck`
- `pnpm --filter @workspace/api-server run build`
- `PORT=20393 BASE_PATH=/ pnpm --filter @workspace/main-menu run build`
- API: `node --import tsx --test` with the directly affected `league-http`,
  `league-routes`, `league-sync`, `league-sync-invariants`, `league-transactions`,
  `league-trades`, `sleeper-identity`, `league-overview`, `stats-guy-client`,
  `stats-guy-integration`, `market-value-context`, `market-values-pure`,
  `power-rankings-optimizer`, `power-rankings-engine`,
  `fantasy-week-finalization`, `power-rankings-finalization`,
  `league-provider-normalization`, and `production-schema-guard` test files.
- Main-menu: `pnpm exec vitest run --config vitest.config.ts` with
  `home-dashboard`, `league-library`, `leagues-ui`, `league-hub-sections`,
  `phase10a-matchups-rosters-ui`, and `power-rankings-ui` test files.

The full repository suite was not run. An initial test invocation from the
workspace root failed to locate the package-local `tsx`; running from the API
package corrected the runner setup. This was not an application test failure.

## 11. Desktop/mobile and routing evidence

Public Home, logged-out League gating, isolated signed-in nonmember protection,
and mobile Home/My Leagues empty states were checked in the real development
browser. The latter had no horizontal overflow. A final 390 px direct visit to
`/leagues/add` also rendered the correct signed-out access gate after the frontend
restart.

The complete current-response fixture matrix covered Home with explicit league
query, My Leagues, Overview, Power Rankings, Matchups, Rosters, Trades, and Waivers
at **1280 px and 390 px**: **16/16 direct visits rendered without exceptions**.
Home and Overview reloads also retained the expected content and routes.
No document-width overflow was detected. Waivers displayed 62 transactions,
filters, and expandable controls; roster/matchup content and Hub links rendered.

These were isolated signed-in browser sessions with GET-only responses captured
from current read-only development helpers, not an existing-member browser
session against live authorization. The backend A/B tests supply separate access
evidence. An earlier minimized fixture lacked newer transaction fields and
caused a false crash; it was replaced with the current full contract, and the
crash did not recur. No application fallback was added for that invalid fixture.

The narrow tab strip is horizontally scrollable by design; not all tab labels
are visible simultaneously. Intermittent resource 502 messages occurred during
the session, which overlapped the development API restart; no route exception
remained. A causal diagnosis of each resource message was not established.
The warning-contrast issue visible in the smoke was corrected afterward and
checked by the affected UI tests. Loading/error/empty states additionally have
targeted component-test coverage.

## 12. Exact actions still required before a future release

1. Review and approve the intended compatible production schema diff, including
   Phase 10B and any earlier missing prerequisites. Do not run SQL manually or
   select development-data overwrite.
2. Verify managed production Clerk tenant/domain configuration and the intended
   public-domain/API proxy routing. Key presence alone is insufficient.
3. Complete an actual existing-member browser journey against real authorized
   development API responses; fixture-backed layout plus isolated route access
   tests are distinct evidence, not a substitute for that end-to-end session.
4. Run the skipped Stats Guy database persistence scenario in a safely isolated
   context without changing shared caches, cooldowns, or real league data.
5. Review the dependency advisories and schedule compatible maintenance. No
   demonstrated League exploit currently makes the full upgrade list a blocker.

The independent tool workflows were not started or modified. Their link targets
and route configuration were inspected, but their direct runtime navigation was
not fully smoke-tested; include those routes in the eventual release smoke.

## 13. Scope and safety confirmations

- Power Rankings **1.0 unchanged**.
- Weights **35/20/15/15/10/5 unchanged**.
- **Stats Guy integration and valuation methodology unchanged**.
- **Sleeper sync methodology unchanged**; only transaction error wording changed.
- **SOS and finalization methodology unchanged**.
- **No new provider, feature, navigation, redesign, or large refactor**.
- **No production database modified or production migration applied**.
- **No production secret or environment setting changed**.
- **No production user connected for testing**.
- **No publish or deployment performed**.
- No existing development League validation data was reset or reimported.
  Isolated fixture tests cleaned up their own data. One development API restart
  ran its existing development bootstrap and unrelated startup refresh routines;
  browser visits also emitted normal development analytics.

Phase 12 ends with this audit and its targeted fixes. No subsequent phase was
started.