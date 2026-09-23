# Phase 3 — private persistent Ranking Sets

## Boundaries

Ranking Sets are user decisions, not market data. Existing draft profiles and league Power Rankings cannot represent this independent, private canonical-player ordering: they have different identities, scope and semantics.

Only two tables are added:

- `ranking_sets`: text UUID primary key; owner FK to `users.clerk_user_id` (cascade on user removal); name; season; text mode/scoring format; optional week; positive revision (initially 1); required baseline snapshot FK (`ON DELETE RESTRICT`); creation/update timestamps; owner/update index.
- `ranking_set_entries`: composite primary key `(ranking_set_id, canonical_player_id)`; set FK cascading on deletion; canonical FK restricting deletion; positive rank unique within set; nullable text tier and note reservations.

Registered Drizzle schema and SQL match. Name, season, mode, scoring, conditional week and revision have CHECK constraints. Text registries and text CHECKs can be extended with an additive constraint migration; no PostgreSQL enum or new player/provider identity system is introduced. Cross-table eligibility is enforced by the transaction service, not by fragile CHECK functions referencing mutable tables. Direct SQL writers must use equivalent validation.

`lib/db/migrations/20260923_ranking_sets.sql` is reviewed, additive development SQL with explicit transaction boundaries. The owning agent successfully applied this exact SQL through `executeSql(environment: development)`, creating only the two new tables and their index/constraints. A general Drizzle push was stopped at an unrelated `league_teams` uniqueness/truncate prompt; that prompt was not approved. Only the scoped migration was applied. Nothing is attached to startup or a production script; there was no destructive reset or automatic backfill.

## Baseline and saved state

Creating a set reads the complete Phase 2 `non_sf_redraft` eligible baseline, on demand, in the same database transaction as the inserts. No nine-combination or weekly prepopulation exists. Scoring/mode are metadata only, with no invented value adjustments.

Each set stores only a snapshot reference, never market values, duplicate metadata, or a source timestamp copy. `sourceAsOf` is parsed from the original immutable snapshot's provider timestamp; missing/invalid remains null. The reference is immutable through this API. Existing snapshot observation time may change independently; ranking source time is never substituted with observation/retrieval time.

Copy preserves the source snapshot, ordering, reserved tiers and private notes. Changes to season/mode/scoring metadata do not reseed the set or replace that original snapshot. Later Stats Guy refreshes cannot update stored order. The service never writes market, canonical, identity, or Power Rankings tables.

Saved GET joins live canonical metadata without eligibility filtering, retaining every saved entry even after inactivity/position changes. It truthfully returns nullable position/team. Copy, metadata saves and reorder validate the entire saved pool against original-snapshot Phase 2 evidence and current canonical/identity rows; ineligibility rejects the entire operation with 409. New eligible players are not silently inserted. Delete remains possible for an ineligible set.

## Authorization and concurrency

The existing Clerk `getAuth` identity convention is reused. Every set/entry operation is owner-scoped; missing and nonowned sets both return 404. Owners are neither supplied nor exposed in the contract. No public-sharing mode or tier/note editing API exists.

Creation provisions a first-time authenticated owner with the existing league-foundation convention: `INSERT INTO users (clerk_user_id) ... ON CONFLICT DO NOTHING`, in the same transaction. Failed creation leaves no new user/set rows. Only the verified Clerk identity supplies this value.

Mutations lock the owner-scoped set row, validate `expectedRevision`, then commit atomically. Metadata/order writes increment revision and timestamp. Copy checks/locks source revision but does not mutate it; the new set begins at revision 1. Delete checks revision. For create/copy/metadata/order, the very first command after `BEGIN ISOLATION LEVEL REPEATABLE READ` is `LOCK TABLE canonical_players, player_provider_ids IN SHARE MODE`. This utility command acquires table locks before any SELECT/DML establishes the transaction snapshot. The locks conflict with INSERT/UPDATE/DELETE import locks, covering both changed rows and phantom identity insertions. Existing imports require no modifications. An import already writing must finish before eligibility's snapshot is established; new writes wait until the ranking mutation commits/rolls back. Serialization/deadlock conflicts return an explicit retryable 409 rather than silently replaying stale edits. Ordinary GET/list and delete do not acquire eligibility table locks.

Reordering validates an exact permutation and uses a temporary positive rank offset to avoid transient UNIQUE collisions, preserving tier/note columns. All changes are committed together. Table-level eligibility locks conservatively cover the complete pool for correctness and reuse of Phase 2 diagnostics; they block canonical/identity imports for the entire short mutation transaction, not merely updates of existing rows. This is a deliberate throughput tradeoff. Future performance work can narrow locks only while preserving equivalent ambiguity and phantom-insertion protection.

## HTTP contract

See `ranking-sets-api-contract.md` for exact shapes. All paths are under `/api/rankings/sets`:

| Method | Path | Result |
| --- | --- | --- |
| GET | `/` | private metadata list |
| POST | `/` | 201, complete baseline seed |
| GET | `/:id` | metadata plus canonical entries |
| PATCH | `/:id` | metadata update, expectedRevision required |
| DELETE | `/:id?expectedRevision=N` | 204 |
| POST | `/:id/copy` | 201, independent copy |
| PUT | `/:id/order` | exact permutation save |

Errors: 400 validation, 401 unauthenticated, 404 missing/nonowned, 409 revision/eligibility/missing baseline, 503 backend unavailable. Internal database errors are not returned.

## Test safety and verification

`ranking-sets-postgres.test.ts` creates a unique UUID-named PostgreSQL schema using a separate injected Pool with fixed `search_path` and **no public fallback**. It creates reduced prerequisite table fixtures there, applies the exact new migration there, and drops only that owned schema. It never applies the migration or inserts fixtures in shared public tables. Tests cover persistence, actual FK/UNIQUE/CHECK failures, all owner-scoped operations, concurrent stale edits, copy independence, tiers/notes, contexts, ineligibility and identity changes, source refresh independence, and HTTP CRUD. Market/canonical data and a Power Rankings sentinel are compared before/after user operations; existing Power Rankings suites separately verify real implementation regressions.

Run from `artifacts/api-server`:

```sh
node --import tsx --test tests/ranking-sets*.test.ts tests/rankings-*.test.ts
```

The existing `DATABASE_URL` supplies the connection; no credentials are logged. Persistence tests require schema creation privileges. The PostgreSQL prerequisite fixtures are intentionally minimal and do not claim to reproduce the entire application schema; the new migration itself is executed unmodified.

Regression coverage additionally exercises a first-time owner, failed-create rollback, and a concurrent uncommitted identity INSERT: the test observes the service waiting on its table SHARE lock, commits the importer, then verifies the seeded set sees the inserted identity. Generated Zod request schemas and hydrated response schemas are checked against real API operations. Orval represents response date-time fields as native `Date`, so these test checks explicitly hydrate transport ISO strings; production HTTP responses remain ISO strings. Generated PATCH/copy schemas are now default-free for optional context fields. A dedicated regression parses partial bodies and verifies that no mode/scoring/season/week fields are introduced and that WEEKLY/STANDARD context is inherited unchanged.

No UI, drag/drop, Tier View, expert provider, refresh-overwrite, publish or deployment is included.

### Implementation verification results

- Final targeted verification after the development migration status update and default-free generated PATCH/copy regression: `pnpm --filter @workspace/api-server test:ranking-sets` **27 passed, 0 failed/skipped**, including nine isolated PostgreSQL subtests; `pnpm --filter @workspace/api-server typecheck` passed; `pnpm --filter @workspace/api-server build` passed.
- After the review fixes (table SHARE locks before snapshot establishment, first-time-user provisioning, generated contract checks), the affected Ranking Sets + Phase 2 suites were run once: **26 tests, 26 passed, 0 failed/skipped**, including all nine private-schema PostgreSQL subtests. API and database TypeScript checks both passed again.
- Ranking Sets + Phase 2 + Stats Guy/client/context + Power Rankings regression command: **85 tests, 84 passed, 0 failed, 1 skipped**. The pre-existing Stats Guy persistence integration explicitly skipped to protect existing shared data/cooldown. The new private-schema PostgreSQL persistence/API scenario passed all seven subtests and cleaned up its schema.
- API server TypeScript check: passed.
- Database package TypeScript check (`pnpm exec tsc -p lib/db/tsconfig.json --noEmit`): passed.
- API production build: passed. No workflow started/restarted and no deployment performed.
- Development migration: exact reviewed SQL successfully applied by the owning agent in development, scoped to the two new tables and index/constraints. Separately, isolated persistence tests execute the same SQL in their owned disposable schema, including FK/UNIQUE/CHECK failure assertions. No production migration or general Drizzle push was approved.

### Backend implementation file inventory

- `lib/db/src/schema/rankingSets.ts`
- `lib/db/src/schema/index.ts` (registration)
- `lib/db/migrations/20260923_ranking_sets.sql`
- `artifacts/api-server/src/lib/rankingSets.ts`
- `artifacts/api-server/src/lib/rankings.ts` (optional query-client and pinned-snapshot reuse only; baseline methodology unchanged)
- `artifacts/api-server/src/routes/rankingSets.ts`
- `artifacts/api-server/src/routes/index.ts` (mount)
- `artifacts/api-server/tests/ranking-sets.test.ts`
- `artifacts/api-server/tests/ranking-sets-routes.test.ts`
- `artifacts/api-server/tests/ranking-sets-postgres.test.ts`
- `artifacts/api-server/package.json` (repeatable test command)
- `docs/ranking-sets-api-contract.md`
- `docs/ranking-sets.md`

OpenAPI/generated client/schema changes are maintained separately against the shared contract.