# Rankings baseline (Phase 2)

## Read flow and boundaries

`GET /api/rankings/baseline` uses existing Clerk authentication (verified
session-claim user ID, then Clerk user ID). It needs no league, membership,
subscription, or league ownership. Caller identity headers/query parameters
cannot authorize it. The router factory injects authentication and retrieval
for DB-free tests; the production instance always uses Clerk.

The service reads existing `market_value_snapshots`, selects one compatible
Stats Guy `market-value-context-v2`, `non_sf_redraft`, non-dynasty snapshot for
the requested season, then reads its raw `market_value_snapshot_players`,
the canonical catalog, and existing active Sleeper ID mappings. There are no
provider network requests, refreshes, identity-population calls, database
writes, migrations, new tables, or changes to the shared provider/adapter.
Persisted raw provider metadata is retained unchanged.

Selection orders valid provider calculation timestamps newest first, then
snapshot ID ascending (code-point comparison). Retrieval and last-observation
times never determine snapshot preference. Both provider_version and context.version
must match market-value-context-v2. Missing/invalid provider times
sort after valid times; if all are unknown, snapshot ID breaks ties. Context
and snapshot season must both match. League-relative TEP, scoring, and team
counts do not affect compatibility: the shared persisted-value adapter is
called with `tep: 0`, always starting from raw persisted values.

## Identity, eligibility, and missing values

Canonical IDs and metadata come only from the existing canonical catalog.
Persisted resolved canonical IDs are reused, never guessed by names or teams.
Active Sleeper mappings are consistency checks, not a new resolver: unresolved
rows that now point to a known canonical candidate block that candidate;
conflicting mappings block both candidates. Production always supplies active
mapping evidence; a missing/inactive mapping blocks an otherwise resolved
persisted row rather than trusting an outdated snapshot mapping. The pure
helper may omit identity evidence for isolated adapter tests, but the service
never does. Unresolved evidence without a known candidate is diagnosed without
guessing a canonical identity.

Only canonical `is_active = true` QB/RB/WR/TE players are eligible. Inactive
players and all other positions are excluded, with counters. Duplicate
canonical catalog IDs, ambiguous mappings, unresolved evidence with known
candidate IDs, and invalid or duplicate persisted values are excluded before
absence can become zero. The unchanged shared adapter validates numeric
values (finite, nonnegative, no greater than MAX_SAFE_INTEGER), retaining
fractional values and explicit zero. No provider rank substitutes for the
DraftIQu ordering.

With a compatible snapshot, a valid eligible canonical player with a null
selected-format value or no provider row has `marketValue: null`,
`baselineValue: 0`, and `valueStatus: MISSING_AS_ZERO`. Explicit provider zero
is `PROVIDER_VALUE`. This follows existing market-value non-factor semantics,
without fabricating stored quotes. Without a snapshot, return NOT_READY,
baseline null, and no players, never an all-zero ranking.

Exclusion counters count unique canonical players after inactive/position
filters, with identity exclusion before invalid-value exclusion. Unresolved
or orphan provider evidence without an identifiable canonical candidate adds
one identity diagnostic per row. Duplicate persisted canonical rows count as
invalid; ambiguous canonical rows count as identity failures. These counters
are diagnostics, not a partition of returned players or of all provider rows.

## Ranking state and provenance

The request supports DRAFT (default), REST_OF_SEASON, WEEKLY and PPR (default),
HALF_PPR, STANDARD. All nine combinations use exactly the same seed values.
Mode, scoring format, and week are ranking state, not provider methodology.
There are no invented weekly/ROS projections, scoring adjustments, tiers,
manual overrides, saved rankings, or user customizations.

Season defaults to current UTC year; explicit season must be four digits
1000–9999. WEEKLY requires an integer week 1–18; other modes reject week.
Unknown, repeated, or structured parameters are rejected (400); unauthenticated
requests return 401 before validation. Retrieval failures return 503, not
NOT_READY, and do not expose database details.

Players sort by descending effective baseline value, then canonical ID
ascending, and receive contiguous one-based ranks. The response separates
request/ranking state from baseline provenance and individual raw values.
Source is always `statsguy`; format always `non_sf_redraft`. Source timestamps
come from the selected snapshot's provider calculation time, not retrieval.
Missing-as-zero players share that baseline timestamp without claiming an
individual provider quote.

READY means a compatible snapshot has a valid provider timestamp no more
than 48 hours old. Older, missing, invalid, or future timestamps yield STALE;
unknown timestamps serialize as null and never throw or fall back to retrieval.
Exactly 48 hours is still READY. Retrieval and last-observation timestamps are
reported separately. Stale redraft data can reflect offseason freezes, not
necessarily a failed request. Warnings always disclose seed-only methodology.

## Verification

Targeted DB-free tests: `node --import tsx --test tests/rankings-*.test.ts`
from `artifacts/api-server` (the existing DB module requires DATABASE_URL at
import time, but these tests never connect). Generated Zod response-contract
checks cover NOT_READY, READY, STALE and nullable timestamps. Route tests use
a local ephemeral HTTP listener, no running app or database.