# Phase 5B — Power Rankings

Phase 5B adds a deterministic calculation engine and a protected league API
surface. It does not ingest player market values, call a valuation provider, or
persist a rankings cache.

## Data flow and dependencies

`GET /api/leagues/:leagueId/power-rankings` authenticates with Clerk and calls
the same authorized `getLeagueOverview(userId, leagueId)` read projection used
by the League Hub. The calculation layer is pure after that read: it does not
call Sleeper, FantasyCalc, or any other provider. The authenticated user id is
obtained from Clerk and is never accepted in the URL, query string, or request
body.

Market values are an explicit optional dependency of the pure engine:

```ts
calculatePowerRankings(overview, marketValues?)
```

The HTTP service intentionally does not expose that dependency yet. Until a
server-side market-value source is added, the HTTP result is `NOT_READY`, value
components are null, and no Power Score or rank is fabricated. Record, points,
SOS, and optimizer diagnostics still appear in the response.

## Version and formula

The calculation version is `1.0`. The fixed named weights are:

| Component | Weight |
| --- | ---: |
| Starting roster market value | 0.35 |
| Record | 0.20 |
| Points For | 0.15 |
| Strength of Schedule | 0.15 |
| Points Against | 0.10 |
| Bench market value | 0.05 |

Each raw component is normalized independently within the current league using
min-max normalization:

```text
100 * (value - leagueMinimum) / (leagueMaximum - leagueMinimum)
```

When every available value is equal, the component receives neutral `50`.
Intermediate values and weighted sums are never rounded; only a future
presentation layer may round the final score.

Points Against is inverted after normalization (`100 - normalized(PA)`) because
lower points against is better. Tie ordering is stable and deterministic:

1. Power Score descending
2. Starting roster value score descending
3. Record score descending
4. Points For score descending
5. Stable persisted team id, lexical ascending

The persisted league and settings team counts are part of the calculation
cohort contract. The engine compares both expected counts with the unique
stable team IDs in the overview and fails closed on missing teams, duplicate
IDs, or conflicting expected counts. Components may still show min-max values
for the observed subset, but their metadata is explicitly `INCOMPLETE` and
normal ranks/scores remain blocked.

## Components

Every team contains both convenient explanation fields and a `components`
object. Each component reports:

- `raw`: the persisted or derived input, or `null`;
- `normalized`: its league-relative 0–100 value, or `null`;
- `status`: `READY`, `DERIVED`, `INCOMPLETE`, or `UNAVAILABLE`;
- `reasons`: deterministic human-readable diagnostics;
- `derivedMetadata`: normalization direction and cohort completeness.

### Record

The authoritative standings values are used. Record raw value is:

```text
(wins + 0.5 * ties) / (wins + losses + ties)
```

A team with no games has an unavailable Record component. Ties count as half a
win and no game is inferred from week numbers or scores.

### Points For / Points Against

These values come from persisted standings. Sleeper standings already project
`fpts` plus `fpts_decimal` and `fpts_against` plus
`fpts_against_decimal` through the shared read-time provenance helper. Legacy
normalized columns are not trusted when that raw provenance is absent.

### Strength of Schedule

For each team, every `COMPLETE` matchup must be an unambiguous exactly
two-participant matchup. The opponent's persisted season Points For is used,
and the mean is calculated across completed games. Repeat opponents therefore
count once per game. A missing opponent Points For invalidates the team's SOS
sample rather than silently dropping that game. A week number or scores alone
never infer `COMPLETE`; insufficient history leaves SOS unavailable. Every
completed game that references the team is validated before it is included:
three-participant games, duplicate self participants, unknown opponents, and
stable/provider identity conflicts invalidate that team's SOS history rather
than being filtered out.

Identity matching is stable-ID-first. A provider team ID is a fallback only
when the persisted stable team ID is absent; a row containing both IDs with a
conflict is not matched. Negative wins, losses, or ties make the Record
component unavailable rather than producing a negative win percentage.

### Starting and bench market value

The optimizer receives persisted league settings, the latest roster snapshot,
and the explicit market-value map. It globally optimizes mandatory slots,
FLEX/SUPER_FLEX eligibility, and dual-position eligibility rather than taking
the first N players. IR/taxi players are excluded unless the persisted
settings/model explicitly make them active assets. Bench value is the value of
eligible active players not used by the optimized lineup, so starters are never
double counted.

## Readiness and incomplete cohorts

Readiness is explicit:

- `READY`: all teams have every required component and the complete league
  cohort can be ranked;
- `PARTIAL`: some inputs are available, but no incomplete team receives a
  fabricated score or rank;
- `NOT_READY`: required information is absent, especially the current
  server-side market-value dependency.

Each component normalizes the available cohort and labels that cohort
`INCOMPLETE` when any league team is missing the component. Normalized values
remain visible as diagnostics, but normal ranking is conservatively blocked
until every component has a complete cohort. There is no partial-score
reweighting. A team with locally complete values is downgraded from `READY`
when the league cohort is blocked, so status never contradicts a null score or
rank. Returned rows are score/rank ordered when ranked and stable-ID ordered
only when all rows are unranked.

## Freshness

Freshness is inherited from the overview's persisted sync state:

- the last successful synchronization timestamp is retained;
- stale data can still be calculated from the last accepted snapshot;
- the latest failed attempt is exposed separately as
  `freshness.latestFailedAttempt`.

The rankings engine never refreshes the provider while calculating.

## API contract

The OpenAPI source is `lib/api-spec/openapi.yaml`; generated Zod and React
Query contracts are refreshed with:

```sh
pnpm --filter @workspace/api-spec codegen
```

The route is additive to `routes/leagues.ts`, protected by the existing
`withAuth` wrapper, and returns the calculation version, configuration,
component-level diagnostics, readiness, rankings, and freshness metadata.