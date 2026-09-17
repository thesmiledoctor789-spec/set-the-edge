# Phase 6A matchup completion evidence

## Decision

No matchup completion implementation was changed. The retained records remain
`UNKNOWN`, and SOS readiness remains unchanged. The evidence below does not
support changing any record to `COMPLETE`, `IN_PROGRESS`, or `SCHEDULED`.

The investigation was read-only:

- `/tmp/phase6-overview.json`
- development `league_matchups` rows for league
  `lg_204cb3857d931d97ad3e3d33f3e2645b`
- public Sleeper GET endpoints and the official Sleeper API documentation
- no league import/sync request and no Stats Guy request was made

The provider league is Sleeper league `1312697302846046208`, season `2026`.
This document intentionally does not reproduce league participant names or
player metadata.

## Retained overview and database evidence

`/tmp/phase6-overview.json` contains 12 projected matchup groups and
`observedWeek: 2`:

| Week | Matchup groups | Participant rows | Projected state | `customPoints` | Points observed |
| --- | ---: | ---: | --- | --- | --- |
| 1 | 6 (`matchupId` 1 through 6) | 12 | all `UNKNOWN` | all `null` | 81.7 through 164.66 |
| 2 | 6 (`matchupId` 1 through 6) | 12 | all `UNKNOWN` | all `null` | all `0` |

The development query of `league_matchups` confirms the same shape:

- Week 1: 12 rows, 12 `UNKNOWN`, 0 non-`UNKNOWN`, no null `points`,
  no null check is needed for `custom_points` because all 12 are `NULL`;
  points range from `81.7` to `164.66`.
- Week 2: 12 rows, 12 `UNKNOWN`, 0 non-`UNKNOWN`, no null `points`;
  every point value is `0` and every `custom_points` value is `NULL`.
- Every week has provider matchup IDs 1 through 6 and 12 provider team IDs.
- `completion_state` is a separate normalized database column. It is not
  present in the provider payload or in the retained `source` object.

### Exact retained `raw_metadata` keys

For every retained row in both weeks, the outer `raw_metadata` keys are:

```text
matchupId
rosterId
customPoints
providerPoints
matchupOnlyPlayerResolutions
source
```

The nested `raw_metadata.source` keys are:

```text
starters
roster_id
players
matchup_id
points
custom_points
starters_points
players_points
```

There is no lifecycle `status`, `state`, `lifecycle`, `complete`, `completed`,
`in_progress`, `live`, `scheduled`, `started_at`, `finished_at`, or equivalent
per-matchup field in the provider `source` object or its normalized outer
metadata. A nested `status` can occur inside
`matchupOnlyPlayerResolutions`; those values describe player identity
resolution, not matchup lifecycle.

The persisted rows therefore retain the raw provider response and normalized
numeric values without fabricating a lifecycle state.

## Existing Sleeper client and normalization rules

The single provider client is
`artifacts/api-server/src/lib/leagueProviderNormalization.ts`:

- `sleeperJson()` performs GET requests against
  `https://api.sleeper.app/v1`.
- `leagueSync.ts` fetches
  `/league/{leagueId}/matchups/{week}` in
  `fetchSyncPayload()`.
- The sync accepts a response only when it is an array containing usable
  `matchup_id` and `roster_id` values.

The current lifecycle normalizer is
`artifacts/api-server/src/lib/leagueSync.ts`, `completionState()`:

```text
raw.status = "complete" or "completed"       -> COMPLETE
raw.status = "in_progress" or "live"         -> IN_PROGRESS
raw.status = "scheduled" or "upcoming"       -> SCHEDULED
missing/unrecognized raw.status               -> UNKNOWN
```

Sleeper matchup objects have no `status`, so the observed response takes the
last branch. The normalizer deliberately does not derive lifecycle from points,
the current week, or dates.

Persistence in `leagueSync.ts` stores:

- effective points as `custom_points ?? points`;
- the complete provider object under `raw_metadata.source`;
- the normalized state from `completionState(raw)` in
  `league_matchups.completion_state`.

This is why raw `points` and `custom_points` remain available without making
an unsupported completion claim.

## Public Sleeper API evidence

Read-only GETs were made to:

- `https://api.sleeper.app/v1/league/1312697302846046208`
- `https://api.sleeper.app/v1/league/1312697302846046208/matchups/1`
- `https://api.sleeper.app/v1/league/1312697302846046208/matchups/2`
- `https://api.sleeper.app/v1/state/nfl`

The observed league response included the broad league field
`status: "in_season"` and settings values including `leg: 2` and
`last_scored_leg: 1`. The observed NFL-state response included
`season: "2026"`, `week: 2`, `display_week: 2`, and
`season_type: "regular"`. None is a documented per-matchup completion
contract, so none was used to change `completion_state`.

The official documentation is
`https://docs.sleeper.com/`:

- The “Getting matchups in a league” section documents the response fields as
  `starters`, `roster_id`, `players`, `matchup_id`, `points`, and
  `custom_points`. It says that objects represent teams and equal
  `matchup_id` values identify the two teams. It does not document a matchup
  lifecycle/status field or a completion rule.
  Direct section:
  `https://docs.sleeper.com/#getting-matchups-in-a-league`
- The “Get a specific league” section documents the league-level `status`
  values (`pre_draft`, `drafting`, `in_season`, and `complete`). It does not
  define those values as completion status for any individual weekly matchup.
  Direct section:
  `https://docs.sleeper.com/#get-a-specific-league`
- The “Get NFL state” section documents `week`, `season_type`, `season`,
  `leg`, and `display_week` as current sport/season state. It does not define
  any of them as a final signal for a matchup.
  Direct section:
  `https://docs.sleeper.com/#get-nfl-state`
- The documented playoff bracket endpoint has winner/loser fields for bracket
  rows, but that is a separate playoff bracket model and is not a lifecycle
  field on regular-season `/matchups/{week}` objects.

The official docs therefore provide no authoritative per-matchup lifecycle
contract for these regular-season records. In particular, `last_scored_leg`
is retained provider settings data but has no documented contract here that
would authorize treating Week 1 as final or Week 2 as incomplete.

## SOS effect and existing test pointers

`artifacts/api-server/src/lib/powerRankingsEngine.ts`, `sosValues()`, selects
only `completionState === "COMPLETE"` and otherwise returns no SOS sample with
the reason:

```text
No completed, unambiguous two-participant matchup is available
```

This preserves the existing SOS invariant: missing authoritative completion
evidence does not become a completed game through week, points, standings, or
date inference.

Useful existing targeted tests:

- `artifacts/api-server/tests/league-overview.test.ts`, case
  `test("league overview is an authorized coherent read projection")`
  (around lines 47–230):
  persists `UNKNOWN` matchup rows, verifies the projected zero custom-score
  handling, and leaves the lifecycle state untouched.
- `artifacts/api-server/tests/power-rankings-engine.test.ts`, case
  `test("invalidates SOS when any completed opponent Points For is missing")`
  (around lines 202–223): verifies that SOS remains unavailable when required
  completed-game evidence is not complete.
- `artifacts/api-server/tests/power-rankings-engine.test.ts`, case
  `test("invalidates SOS after a later completed game has missing opponent
  Points For")` (around lines 290–391): verifies that one invalid completed
  game invalidates the team's SOS sample rather than silently filtering it.
- `artifacts/api-server/tests/league-sync-invariants.test.ts`, case beginning
  `test("season sync covers week one through current and preserves
  provider-only IDs")` (around lines 256–495): exercises the provider matchup
  fetch/persistence path without supplying a lifecycle field.

No matchup test was added because no code changed.

## Smallest deterministic future approach

Do not add a week/date/score/standings rule. If Sleeper later documents an
explicit per-matchup lifecycle field or endpoint, the smallest safe change is
to extend the provider normalization boundary to:

1. retain the raw field unchanged;
2. map only the documented enum values to the existing normalized states;
3. map absent or unrecognized values to `UNKNOWN`;
4. add fixture tests for each documented value, absent evidence, and the
   existing SOS-unavailable behavior.

Until that provider contract exists, keep the current behavior and require
another authoritative lifecycle source before changing any stored matchup
state.