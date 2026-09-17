# Phase 13 — League release-gate validation

September 17, 2026

## OVERALL STATUS: RELEASE BLOCKED

Production schema review, the real existing-member browser journey, tool-route
smoke, isolated Stats Guy persistence, security, and data-integrity checks passed.
The remaining gate is complete production authentication configuration
verification: public checks establish production mode and working proxy routing,
but do not establish the authorized-origin/redirect allowlists or the intended
canonical-domain policy. Those items **require production-console verification**.

No product-code changes were necessary. No production migration, configuration
change, or deployment was performed.

## 1. Production schema — independently verified; additive review passed

Read-only production catalog queries found **14 existing public tables** and
confirmed the absence of all **20 League/player-identity/market-value tables**
listed below. An independent query verified the existing `users` primary key is
`clerk_user_id`, matching the proposed foreign-key target.

The actual development-to-production diff contains **94 statements**:

- 20 `CREATE TABLE`;
- 42 `ALTER TABLE ... ADD CONSTRAINT`;
- 32 `CREATE INDEX`, including unique indexes.

No DROP, TRUNCATE, column removal, sequence/identity conversion, schema removal,
or materialized-view removal was present. The diff reports no structural data
loss, no potentially non-backwards-compatible changes, no warnings, and empty
removal lists. This is a read-only noninteractive diff, not an executed migration
or a guarantee that a later Publish diff will be identical.

### Missing production objects

| Foundation and identity | Sync and retained League data | Market values |
|---|---|---|
| `leagues` | `roster_snapshots` | `market_value_snapshots` |
| `user_leagues` | `roster_snapshot_players` | `market_value_snapshot_players` |
| `league_settings_versions` | `roster_snapshot_slots` | `market_value_sync_runs` |
| `league_teams` | `league_sync_runs` | |
| `league_imports` | `league_members` | |
| `canonical_players` | `league_matchups` | |
| `player_provider_ids` | `league_standings` | |
| `player_aliases` | `league_trade_snapshots` | |
| `player_legacy_ids` | | |

The required schema corresponds to the current Drizzle registry and the Phase
3/4/5C/10B reference migrations. The SQL files are references, not an ordered
replay mechanism to execute blindly.

`league_trade_snapshots`, its league CASCADE foreign key, and its unique
league index are included. Both market-value sync indexes—the context-named
index and the previously unregistered request-named index—are also included.
The Phase 12 registry fix is present. No missing manually created development
table or conflicting production League index was identified.

**Release action:** when a release is separately authorized, use the reviewed
managed Publish schema flow for these additions. Recheck the diff at that time.
Do not overwrite production data, run the SQL references manually, or re-enable
public-schema DDL at application startup.

## 2. Clerk production configuration — partially verified; gate incomplete

### Independently verified

- The project uses Replit-managed Clerk.
- Production database and Clerk secret entries exist; no secret values were
  retrieved or displayed.
- Existing service configuration requires production API mode, port 8080,
  main-menu root routing, and a same-origin `/api/__clerk` proxy.
- Both `https://bestballdraftassistant.com` and `https://draftiqu.com` returned
  HTTP 200 for `/`, `/sign-in`, `/sign-up`, and `/api/healthz`.
- On both domains, public GET `/api/__clerk/v1/environment` returned HTTP 200
  JSON with `display_config.instance_environment_type = production` and
  `show_devmode_warning = false`. This is stronger evidence than secret presence.
- Public Clerk account-portal URLs correspond to each requested custom domain.
- Published deployment metadata recognizes both custom domains and
  `https://draft-optimizer-overlay--thesmiledoctor7.replit.app`.
- Source inspection confirms the fixed Clerk proxy target and path rewriting;
  the production proxy remains separate from JSON/body parsing.

### Observed domain-policy question

On both custom domains, public Clerk defaults for Home, sign-in, sign-up, and
post-sign-in/post-sign-up navigation point to the registered Replit-hosted
domain:

`https://draft-optimizer-overlay--thesmiledoctor7.replit.app`

That host is valid deployment metadata; its presence alone is not proof of a
defect. However, this audit cannot establish whether moving users to that host
is the intended production experience. App-supplied redirect overrides may
supersede these defaults.

### Requires production-console verification

- Exact authorized-origin and redirect allowlists.
- Intended canonical-domain and cross-domain session/redirect policy.
- Administrative confirmation that the managed production tenant/key binding
  is the intended tenant for all published domains.
- Effective frontend proxy configuration for the production build where
  `VITE_CLERK_PROXY_URL` is used.

No production-user session was created to test these settings. No keys were
copied, rotated, or edited. Replit manages the tenant and environment keys;
do not manually replace them as a response to this report.

The currently published `/api/leagues` returns 404, consistent with the older
release and the missing League schema. It is not a failed 401 assertion against
the release candidate: security smoke below targeted the running development
candidate.

## 3. Actual existing-member browser journey — PASSED

Used one existing authorized development member with a short-lived Clerk
sign-in ticket. The existing subject was used without creating a substitute
account, granting membership, or altering League data. All application GETs
used the real backend: no response fixtures, route interception, or fake auth.

Completed:

1. Programmatic sign-in and authenticated `/`.
2. Personalized Home, with no automatic league selection.
3. `/leagues`, displaying the two existing leagues.
4. Iron Throne Overview.
5. Power Rankings.
6. Matchups.
7. Rosters.
8. Trades.
9. Waivers.
10. Return to Home.
11. Explicit `/?league=<Iron Throne ID>`.
12. Refresh.
13. Reopen the League Hub.

Selected team **TDs Are For Chumps** persisted. Power Rankings showed the
expected 14-team cohort and selected-team rank 14/score approximately 24.1.
Real retained matchup, roster, trade, and waiver data loaded. Authentication
and access persisted through navigation and reload, with no user-facing
unexpected 401/403 during the authorized League journey.

The synchronized-but-stale notice correctly remained visible; no sync was
triggered to remove it.

## 4. Existing tool-route smoke — PASSED

| Direct route | Result |
|---|---|
| `/` | Authenticated personalized Home loaded |
| `/leagues` | My Leagues loaded |
| `/leagues/add` | Auth boundary settled to authenticated Import League |
| `/leagues/<Iron Throne ID>` | Real authorized League Overview loaded |
| `/best-ball/` | Existing application shell loaded |
| `/redraft/` | Existing application shell loaded |
| `/record-predictor/` | Existing application shell loaded |
| `/vegas-value/` | Loading settled to the existing premium gate |

No fatal runtime error was observed. Redraft and Record Predictor exceeded an
initial five-second navigation wait but finished rendering shortly afterward.
Redraft logged one background resource 403 without a user-facing failure or
auth redirect. These are non-blocking observations, not a claim that every
internal tool feature was tested.

Existing development workflows were started as needed; one workflow-start
transport disconnect was resolved by retry. No tool application or workflow
configuration was modified.

## 5. Isolated Stats Guy database persistence — PASSED

Executed only the previously skipped named scenario:

**“Stats Guy bulk values persist safely, retain history, and power authorized
read-only rankings”**

Result: **1 passed, 0 failed, 0 skipped**.

The test ran against a separate temporary database on the development cluster,
created empty and populated with schema only. Preflight confirmed 34 application
tables, zero initial rows, no foreign servers/tables, and no cross-schema
application foreign keys. Database boundaries isolated tables, sequences, and
provider advisory locks from the real development database.

Verified:

- successful snapshot/player-row persistence;
- same `valuesAsOf` reuses the snapshot without duplicate player rows;
- new `valuesAsOf` retains separate history and A-B-A observations reuse A;
- simulated provider/503/rate-limit failures preserve the prior snapshot;
- dynasty/redraft selected-format mapping;
- sparse selected-format SQL NULL values and existing non-factor/$0 semantics;
- K/DEF exclusions and read-only cached ranking paths.

All provider responses were injected fixtures; no live bulk request was made.
The original test's shared-cache safety guard was not weakened. The runner
used its exact-name filter and force-exit option after test completion; test
assertions and fixture cleanup completed, and the temporary database was
removed. Catalog inspection confirmed its absence. Shared development Stats
Guy state matched before and after.

## 6. Final security smoke — PASSED

- Running development GET `/api/leagues`: **401**.
- Running development protected League overview: **401**.
- Existing targeted `league-http.test.ts`: **1 passed, 0 failed, 0 skipped**.
- A → B and B → A private League reads: **403**.
- Unauthorized team selection and both League/market-value sync paths:
  **403 LEAGUE_ACCESS_DENIED**.

The cross-user tests used the real Express router and authorization code with
UUID-isolated fixture identities supplied by the existing test-only identity
adapter. The real-member browser journey separately verified actual Clerk
authentication. Fixture cleanup completed; no persistent Clerk account was
created for the negative tests.

## 7. Final Iron Throne data integrity — PASSED, unchanged

| Metric | Observed |
|---|---:|
| Teams | 14 |
| Latest roster players | 213 |
| Positive-valued active players | 171 |
| Active non-factor players | 10 |
| K/DEF excluded from valuation | 28 |
| Inactive/IR players | 4 |
| Position-eligible active valuation population | 181 |
| Trades | 2 |
| Waivers | 54 |
| Free-agent transactions | 8 |
| Combined waiver/free-agent history | 62 |
| All source transactions | 64 |
| Trade movements | 18 |
| Waiver/free-agent movements | 88 |

Population reconciliation: **171 + 10 + 28 + 4 = 213**; the active eligible
valuation population is **171 + 10 = 181**.

Power Rankings remain **v1.0**, weights **35/20/15/15/10/5**. Week 1 is
effectively finalized; Week 2 is unfinalized under the current September 17
clock. Raw persisted status and finalization policy were not changed.

The retained-data projection hash and every metric were identical before and
after the isolated security test. No reimport, reset, provider refresh, or
manual League synchronization was performed.

## 8. Dependency advisory triage

Lightweight review of the Phase 12 advisory evidence found **no new clear
critical/high direct League production blocker**. No full rescan or upgrade was
performed.

- Direct `http-proxy-middleware`: the reported vulnerable multipart
  `fixRequestBody` path is unused; proxy target/routing are fixed.
- Direct Drizzle: League identifiers are trusted, with parameterized values;
  no attacker-controlled identifier interpolation was found.
- `path-to-regexp` and `js-cookie`: no demonstrated vulnerable League path.
- Critical Orval findings concern malicious build-time specifications; this
  project uses a trusted local specification rather than user-supplied codegen.

The 180-advisory Phase 12 workspace baseline remains technical debt, not proof
of 180 exploitable League defects. Compatible maintenance remains advisable,
particularly `http-proxy-middleware >=4.1.1` and `drizzle-orm >=0.45.2`.

## 9. Fixes made

**None to product code, dependencies, APIs, schema declarations, or configuration.**
Only this report and reusable test-safety notes were added/updated. The formerly
skipped test passed unchanged in the isolated database.

## 10. Remaining blockers and exact next actions

1. **Close the production-auth configuration verification gate.** Confirm the
   authorized-origin/redirect policy, intended custom-domain behavior, managed
   tenant binding, and effective frontend proxy configuration through the
   supported production configuration review. Unverified items remain
   **“Requires production-console verification.”**
2. After that gate is resolved and a release is separately authorized, recheck
   the actual schema diff and apply only the intended additive 20-table/94-
   statement schema through the managed release flow. Do not copy development
   data over production.
3. Include the League endpoints and authenticated custom-domain behavior in the
   separately authorized release verification; the currently published older
   app does not yet serve the League API.

The browser and Stats Guy gates no longer require fixture substitutes or a
skipped-test exception. No large code change was discovered or attempted.

## 11. Explicit confirmations

- No production database changed by this validation.
- No production migration applied.
- No production secrets or environment variables changed.
- No production Clerk configuration changed.
- No production deployment or publish performed.
- No production-user login used.
- Power Rankings v1.0 unchanged.
- Weights 35/20/15/15/10/5 unchanged.
- Stats Guy methodology unchanged.
- Sleeper sync methodology unchanged.
- SOS/finalization methodology unchanged.
- No feature, redesign, refactor, or tool application change.

Read-only production schema introspection used the platform's supported
read-replica/diff mechanisms. Temporary database creation/removal and isolated
fixture writes occurred only on the development cluster. Development workflow
startup and browser visits emitted their ordinary refresh/analytics activity.

**Stopped after Phase 13.**