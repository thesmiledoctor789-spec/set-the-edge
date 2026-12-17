# Global StatsGuy market sync

The `/players` bulk endpoint is admitted once per **UTC calendar day** across
all League Hub users, leagues, and formats. The existing session advisory lock
`pg_try_advisory_lock(hashtext('statsguy:players'))` is shared with older
deployments. Eligibility is checked again while holding that lock. A successful
legacy bulk request made today also blocks the first global request; compatible
legacy league snapshots remain readable until a global acceptance succeeds.
No live cooldown is reset or synthetic provider snapshot is seeded.

An accepted retrieval creates a new `global_market_snapshots` ID, even when the
provider's four `valuesAsOf` timestamps are unchanged. All four format maps are
retained in `global_market_players`; null/omitted provider values stay missing.
Provider calculation dates are distinct from retrieval and completion dates.
`global_market_state` points to the latest accepted revision, and append-only
`global_market_runs` holds attempt diagnostics. The successful run, snapshot
rows, and state pointer commit atomically on the same checked-out connection.
The old context-snapshot table receives only one global **metadata shell** per
acceptance to maintain the existing ranking-set foreign key; it does not store
per-league values. No historical ranking rows or sets are rewritten.

At read time the selected league format and TE premium are projected from that
same raw revision. Exact active Sleeper IDs determine canonical identities;
unresolved, duplicate, malformed, and ambiguous evidence is not guessed away.
Trade, roster, rankings, and Power Rankings reads share this projection. A
ranking set retains its original global revision, while current rankings use
the latest pointer. Sleeper roster and league sync tables remain independent.

Failures leave the pointer and all previous revisions unchanged. A failed
attempt has a five-minute retry backoff (or a longer explicit provider
Retry-After); successful retrieval gates only through the next 00:00 UTC.
Manual checks authorize league membership but cannot bypass the same global
daily gate. The background endpoint starts the global job even for users with
zero imported leagues, without delaying the HTTP response.

The integration fixture clones public DDL into a separate empty test database;
it never alters the configured database's market clock. It covers 100
concurrent admissions, manual deduplication, two different league formats,
rankings/trade projections, failed-run retention, retry, unique accepted IDs
with unchanged provider timestamps, immutable historical reads, and Sleeper
sync isolation. Pure tests cover the UTC day boundary and failure backoff.

## Verification and publishing gate — 2026-09-29

Fresh complete League Hub regression runs: 512 backend tests, 47 standalone
advisor cases, 417 frontend Vitest tests, 17 frontend Node tests, and 123 shared
access tests: **1,116 passing, zero failures/skips**. Initial fixture regressions
were corrected for the new global queries/status hook and the complete backend
and frontend suites were rerun. Shared-library, backend and frontend typechecks
and both production builds passed. API and frontend workflows restarted cleanly.

The development schema adds only four global tables, their foreign keys and an
index. The publishing diff contains eight additive statements with no removals,
truncation, structural data loss or compatibility warnings. A generic schema
push stopped on an unrelated existing league-team uniqueness prompt; only the
four new declared tables were applied to development explicitly. No truncation,
legacy table mutation, production migration or publish was performed.

Authenticated browser verification used the same existing member's two synced
leagues, The Iron Throne and Fantasy Bros. Cached views, global status, Rankings,
manual market check and retained trade selections worked. Real consolidation
trade results remained +1082.1/-1132.45 weighted impact. Desktop and 390x844 mobile
checks found no page-level horizontal overflow or unexpected application console
errors. The non-admin /api/admin/access 403 was confirmed as expected.

**Publishing remains blocked on live cross-league refresh acceptance.** The
legacy bulk accepted at 2026-09-29 04:09 UTC consumes today's daily allowance.
The new global tables therefore remain empty, and compatibility reads continue.
The browser pass did not witness a real global X→Y transition or the resulting
live cross-page invalidation. Those behaviors passed isolated integration/UI
tests, which are not a substitute for this remaining user-requested live check.

Next eligible window: **2026-09-30 00:00 UTC** (September 29, 7:00 PM America/Chicago).
On a normal authenticated visit/check after that boundary, verify one accepted
global revision, both leagues and Rankings using its ID/values, retained-trade
recalculation, and no second StatsGuy pull when changing leagues. Do not reset
the successful-request clock or invent a bootstrap payload to accelerate this.

### Required persisted-version evidence

Matching visible numbers or successful page refetches alone do not pass this
gate. After the eligible refresh:

1. Read the persisted active global snapshot ID and its successful run. Confirm
   that the referenced immutable snapshot and provider rows exist.
2. Capture the actual consumer responses for League A, League B and current
   Rankings. Each response's market snapshot ID must exactly equal that persisted
   active ID. Also check the evaluated trade's market provenance against it.
3. Corroborate that these consumers read/project the rows belonging to that ID,
   rather than attaching the global ID to separately cached legacy values.
   Record a common player's raw selected-format evidence alongside consumer
   values, accounting explicitly for legitimate league-specific adjustments.
4. Repeat the reads after navigation/reload. Confirm the persisted active ID
   remains unchanged and no additional provider refresh or separate per-league
   accepted snapshot was created.

Record the database ID, each consumer's returned ID, successful run and selected
raw-value evidence in the final verification report. Separate HTTP refetches
are normal; separate market snapshots are not. Hold publishing if any consumer
uses a different revision or its provenance cannot be established.