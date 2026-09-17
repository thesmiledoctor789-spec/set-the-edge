# Phase 5F: Stats Guy Fantasy market values

DraftIQu's active market-value provider is **Stats Guy Fantasy** (`statsguy`).
`MarketValueProvider` and its neutral `ExternalMarketValue` dataset isolate
core mapping/snapshot persistence from Stats Guy's native response shape; the
Stats Guy adapter is the only core-to-client dependency.

The single live `/players` verification returned a dataset calculated on
September 16, 2026, containing
393 players. Player value maps were observed to be legitimately sparse:
numeric key counts were 378 `sf_dynasty`, 372 `non_sf_dynasty`, 223
`sf_redraft`, and 211 `non_sf_redraft`, while all four `valuesAsOf` timestamps
were valid. Missing format keys therefore mean “no value” (not zero or a
malformed payload); a present `null` or nonnumeric value remains malformed.
Sparse records retain their Sleeper identity with a null stored market value and
explicit missing-value metadata, but are excluded from rankings values; an
entirely empty selected format is a failed sync that preserves the prior
snapshot.
Market values are retrieved only by an authenticated, authorized explicit
`POST /api/leagues/{leagueId}/market-values/sync`; the browser never supplies
values, identities, or provider options. The server performs one parameterless
`GET https://api.statsguyfantasy.com/api/v1/players` request and maps player
IDs exclusively through existing `sleeper` provider IDs. There is no API key,
no legacy-provider fallback, no player-name/alias matching, and no per-player
provider request loop.

## Compatibility and freshness

Persisted league settings map exactly to `sf_dynasty`, `non_sf_dynasty`,
`sf_redraft`, or `non_sf_redraft`. `ppr` and `numTeams` are retained as
descriptive context only; Stats Guy does not expose them as request axes.
Nonzero TE premium, keeper/unknown mode, and unsupported/ambiguous QB/SF
configurations are rejected rather than approximated. The endpoint has no
season parameter: the persisted season is descriptive context only.

`providerValueAsOf` is the selected-format `valuesAsOf` returned by Stats Guy,
not retrieval time or `dataUpdatedAt`. `retrievedAt`,
`lastObservedAt`, and `lastSuccessfulRetrieval` remain DraftIQu timestamps.
Snapshots are deduplicated by provider value timestamp within the compatible
context: repeated observation of the same timestamp reuses a snapshot, while a
new timestamp creates a new immutable snapshot even if values match. An older
redraft timestamp is surfaced as stale (so it cannot appear fresh forever) with
an explicit documented-offseason-freeze warning, not as a provider failure.

The bulk request guard is global (not per format) and conservatively allows one
provider request per day, also honoring a longer provider `Retry-After`;
therefore a sync for one format cannot immediately trigger a second format
request. Every supported provider attempt exposes this actual server cooldown
through the existing `latestAttempt.retryAfterSeconds`, including RUNNING,
success, partial, and failed attempts. Unsupported diagnostic attempts have no
provider cooldown. This phase stores only the requesting league's compatible
format, so cross-format reuse is not claimed.

## API reference

`GET /api/leagues/{leagueId}/market-values` is read-only and returns:

- `provider: "statsguy"`
- nullable compatible `context` with exact `format`
- nullable `providerValueAsOf`, snapshot identifiers, and DraftIQu timestamps
- latest attempt/failure, freshness, compatibility warnings, and roster coverage

The same response follows `POST /api/leagues/{leagueId}/market-values/sync`.
Both routes require Clerk authentication and league membership. Failed syncs
retain the last successful snapshot and record the failed attempt.

Displayed market values require visible attribution: “Player market values
provided by [Stats Guy Fantasy](https://statsguyfantasy.com).”

Official reference: [Stats Guy API documentation](https://statsguyfantasy.com/developers/docs).

## Validation

Targeted backend and League Hub tests passed, as did API/main-menu typechecks
and the main-menu production build. The saved live response also passed the
corrected adapter without a second provider request.

No real Sleeper league, imported rosters, or user league access existed in the
development database during validation. Therefore an authorized live manual
league sync and real-data Power Rankings browser journey remain unverified.
Controlled database fixtures exercised that pipeline separately; they are not
evidence of a successful real-league validation.