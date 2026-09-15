# Phase 5C: FantasyCalc market values

Phase 5C adds a server-side, persisted FantasyCalc market-value boundary. It
does not add a browser-to-provider path, accept browser market values, alter
the Phase 5B calculator, or establish permission to use FantasyCalc
commercially.

See [FantasyCalc API verification](./fantasycalc-api-verification.md) for the
official endpoint, documented format inputs, rate limits, attribution, and
commercial/release requirements.

## API

All routes require a Clerk session and league membership:

- `GET /leagues/{leagueId}/market-values` returns the compatible persisted
  snapshot state, context, freshness, safe coverage (including missing
  canonical and unresolved provider IDs), and safe attempt
  diagnostics. It is read-only and never calls a provider.
- `POST /leagues/{leagueId}/market-values/sync` explicitly attempts a refresh.
  Its JSON body must be exactly `{}`. Season, scoring format, player IDs, and
  values are derived server-side from persisted data only.

The Power Rankings read path only consumes the compatible persisted canonical
value map. It never performs a FantasyCalc request. Its response includes
`marketValues` metadata and is stale when that compatible source is stale.

## Persistence and identity safety

`market_value_snapshots` is content-addressed by provider, normalized context,
and hash; its player rows retain the FantasyCalc ID whether or not it resolves.
Different content creates a new immutable historical state. Re-observing an
earlier content hash reuses that historical state while recording a new sync
attempt, preserving A-B-A history rather than replacing A or B.

Each explicit refresh records `RUNNING`, `SUCCESS`, `PARTIAL`, or `FAILED` in
`market_value_sync_runs`. A successful snapshot, its rows, newly safe provider
mappings, and the terminal run state are committed atomically. Failed attempts
never delete or modify the last successful values.

FantasyCalc IDs are matched only to existing canonical players in this order:

1. existing `fantasycalc` `player_provider_ids` mapping;
2. exact existing Sleeper or ESPN provider-ID crosswalk;
3. an explicitly reviewed `fantasycalc`-scoped alias with compatible position
   evidence, only when FantasyCalc supplied no unresolved external ID.

Conflicts fail closed as ambiguous. There is no fuzzy name matching, no
canonical display-name matching, and no nondeterministic tie-break. Unresolved
and ambiguous IDs remain retained in the snapshot for review.

Values are retained as supplied (no invented rounding) only when finite and
within the JavaScript-safe numeric range `0..9007199254740991`; a database
constraint enforces that technical integrity bound.

## Freshness, coverage, and provider protection

Snapshots are stale after 24 hours by default and are immediately stale after
a latest failed or partial refresh. Coverage counts only active optimizer
players: IR and TAXI are excluded, `PICK` rows never enter canonical roster
coverage, and active unresolved/ambiguous roster identities are reported
explicitly.

A PostgreSQL advisory lock and a context-wide database record enforce one
flight and at least one hour between requests for the same documented provider
format. The rate key deliberately excludes season and context-version aliases,
which cannot bypass the provider cache interval. Failures consume the same
interval; a provider `Retry-After` longer than one hour must be retained and
honored when supplied by the client boundary.

Live calls remain disabled by default. They require an explicit server-side
`FANTASYCALC_ENABLED=true` and configured current dataset season, as well as
the required FantasyCalc permission and release review before any public or
commercial use. No secret is accepted through these endpoints.

## Phase 5D recommendation

Before presenting values or derived rankings publicly, complete the approved
attribution UX and provider review/permission process. Phase 5D should add
operator-facing mapping review and snapshot-history tooling; it should not
loosen the fail-closed identity rules.