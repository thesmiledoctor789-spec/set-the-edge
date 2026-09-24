# Published Ranking History — backend foundation

## Boundary

Autosave remains working state. Only `POST /api/rankings/sets/:id/publish`
creates history. No working-state route or UI was changed and no publish button,
Player Details overlay, history view, chart, sharing, or export was added.

## Schema

Additive migration: `lib/db/migrations/20260925_ranking_set_history.sql`.
Applied explicitly to development only, not through startup. Existing sets have
no backfill: the nine existing development sets still have zero snapshots.

- `ranking_set_history`: ID, Ranking Set FK (cascade deletion), publication date,
  publication timestamp, source working revision, content hash, creation/update
  timestamps. Unique `(ranking_set_id, publication_date)`.
- `ranking_set_history_entries`: snapshot FK (cascade), canonical player FK
  (restrict), overall/positional ranks, frozen tier ID/name/color/order.
  Composite player/snapshot primary key and unique snapshot/overall rank.
  Positive rank/revision and tier completeness checks protect data integrity.

No player metadata, headshots, canonical identity copies, or market values are
stored. Tier fields are frozen so later renames/reordering do not rewrite history.
Deleting the parent Ranking Set cascades its history; immutability applies to
prior publication states while the set exists, not retention after set deletion.

## API

- `POST /api/rankings/sets/:id/publish`
  - Reads persisted working state; no client-supplied state, publication date,
    timezone, or owner is accepted as authority.
  - Returns `snapshotId`, `publicationDate`, `publishedAt`, `sourceRevision`,
    and `status` (`created`, `replaced`, or `unchanged`).
- `GET /api/rankings/sets/:id/players/:playerId/history`
  - Returns set/player identifiers, `timezone`, and ascending `history`.
  - Points include dates/timestamps, source revision, overall/positional ranks,
    frozen tier, and overall/positional movement.
  - Positive movement means improvement: previous published rank minus current.
    The first point, or a player absent from the preceding set snapshot, has null
    movement. Missing calendar days are not interpolated.

Both endpoints require authentication and enforce set ownership. Unauthenticated
requests return 401; another owner's set returns 404. OpenAPI, generated Zod
schemas, and generated React Query clients are updated.

## Publication behavior

A parent-set row lock serializes publication with working writes and other
publishes. Snapshot header and entries commit in one transaction.

The first explicit publish on a date creates a snapshot. A changed same-day
publish replaces its contents while retaining the snapshot ID. Identical content
returns `unchanged` without rewriting its timestamp, source revision, or entries.
The next day's explicit publish creates a new snapshot even if content matches
yesterday. Source revision alone does not make otherwise identical content new.
Publishing never updates working order, tiers, revision, or timestamps.

There is no trusted persisted user/set timezone. Calendar dates therefore use
**UTC**, not process-local dates or the developer's timezone. A future account
timezone feature needs an explicit compatibility policy before changing this
boundary. Prior days cannot be addressed by the publishing API.

## Verification

- Full Rankings regression run: 45 tests passed, zero failures/skips.
- Includes isolated PostgreSQL integration tests for working edits without
  history, explicit publication, same-day replacement, next-day publication,
  S→B→S final state, no backfill, user/set isolation, historical immutability,
  content deduplication, rollback, concurrency, and absence of market metadata.
- Route tests cover authentication, owner forwarding, 404, and sanitized errors.
- Shared-library, API, and Rankings frontend typechecks passed.
- API and Rankings frontend production builds passed. Frontend build emitted
  nonfatal sourcemap/chunk-size warnings.
- No production migration or deployment performed.