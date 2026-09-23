# Player headshots

## Resolution strategy

`GET /api/player-headshots` is an authenticated, read-only batch endpoint. It performs one
bounded (1.5 second) database query for active `espn` and `nfl` rows in
`player_provider_ids`, inner-joined to active `canonical_players`. It does not search by
name, infer identifiers, import mappings, alter canonical identity, proxy images, or make
an external request on the request path.

The pure resolver groups the trusted batch by provider identity. Within each provider
namespace, a canonical player with multiple different IDs is omitted, as are all players
sharing one provider ID. Exact duplicate rows are deduplicated. ESPN is preferred when
both providers have an unambiguous mapping.

The ESPN adapter accepts only a positive numeric provider ID (at most 20 digits) and
constructs:

`https://a.espncdn.com/i/headshots/nfl/players/full/{espnPlayerId}.png`

It validates HTTPS, host, credentials, and port against source configuration. The NFL
adapter returns `null`: the existing identity schema contains no trusted NFL asset URL
metadata, and an NFL player ID alone is not treated as permission to synthesize a URL.
Missing, inactive, malformed, ambiguous, or unsupported mappings are omitted from the
response so the client can immediately use its initials fallback.

## Current coverage and verification

At implementation time the inspected development database had 296 canonical players and 252 active
provider mappings, all for Sleeper. It had zero ESPN/NFL IDs and zero stored image URLs.
Therefore the current development response is empty until trusted mappings are
separately established; this phase does not create any. The published database was not
queried, and this change was not published.

As a source-format/accessibility check only, a bounded HTTP HEAD request to the example
`https://a.espncdn.com/i/headshots/nfl/players/full/3139477.png` returned HTTP 200.
This example is **not** a persisted player assignment and was not written to the
database. No API was reverse engineered, no page was scraped, and no image was
downloaded.

## Ownership, licensing, and controls

ESPN/NFL images are externally owned; DraftIQu does not claim ownership. Public
accessibility is not permission, and commercial licensing has **not** been established.
Applicable provider terms and rights must be reviewed before relying on the images
commercially.

Source controls live in `artifacts/api-server/src/lib/headshotConfig.ts`. ESPN is enabled as requested and can
be disabled by changing its `enabled` flag without UI or ranking changes. NFL has the same
toggle but currently cannot resolve an asset. Hosts and adapters are isolated for later
replacement. There is no automatic mirroring, local persistence, bulk crawl, or new
headshot cache/table.

This endpoint does not read or modify rankings, ranking order, tiers, saved state, or
Stats Guy market-value logic.

## Browser behavior

The Rankings workspace requests the separate metadata batch without blocking ranking
rendering. React Query keeps metadata fresh for five minutes and in memory for fifteen
minutes; automatic retries and window-focus refetches are disabled. Each request has a
fresh ten-second timeout. The memoized canonical-ID map performs constant-time lookups
without attaching image metadata to ranking entries or market snapshots.

List and Tier use the same `PlayerHeadshot` component: 32px on mobile and 40px on
desktop, reserved dimensions, circular crop, and initials visible while loading or
unavailable. The image is decorative beside the visible player name and cannot start
its own native drag. The first twelve visible players load eagerly; remaining players
are gated by proximity to the viewport. An image error or eight-second load timeout
removes the image and records the failure in a bounded session-memory cache, avoiding
retries when switching views. No image bytes are persisted by the application; normal
browser HTTP caching is left to the external host's response headers.

Client validation independently restricts images to HTTPS on the configured host,
rejecting credentials and nonstandard ports. Changing provider hosts requires updating
this frontend allowlist as well as the isolated backend configuration, not ranking UI.

## Verification results

- Frontend targeted suites: 92 passing tests across five files, including resolver,
  image load/failure/timeout, delayed metadata/lazy loading, query isolation, and existing
  ranking List/Tier behavior.
- Backend headshot and ranking route suites: 12 passing tests.
- OpenAPI generation, workspace library declarations, and both changed artifact
  typechecks passed.
- Authenticated browser: an isolated 260-player ranking rendered; the actual headshot
  endpoint returned `{"headshots":[]}`. A browser-only response fixture for Patrick
  Mahomes displayed the real ESPN image with natural width 600, full opacity, and
  `draggable=false`. No image mapping was persisted.
- Browser verification was incomplete because the notebook worker lost state and
  services became unavailable during the run. Browser 404/timeout, Tier images,
  native drag persistence, and 390px authenticated layout/overflow checks were not
  completed. Unit tests do not substitute for those outstanding browser checks.
- One isolated test ranking was left in its test account after browser state was lost.
  No existing user's ranking or identity mappings were changed.

## Exact implementation files

Backend:
- `artifacts/api-server/src/lib/headshotConfig.ts`
- `artifacts/api-server/src/lib/headshots.ts`
- `artifacts/api-server/src/routes/playerHeadshots.ts`
- `artifacts/api-server/src/routes/index.ts`
- `artifacts/api-server/tests/player-headshots.test.ts`

Frontend:
- `artifacts/main-menu/src/components/rankings/PlayerHeadshot.tsx`
- `artifacts/main-menu/src/components/rankings/PlayerHeadshotsQueryProvider.tsx`
- `artifacts/main-menu/src/components/rankings/player-headshot-config.ts`
- `artifacts/main-menu/src/components/rankings/player-headshots.tsx`
- `artifacts/main-menu/src/components/rankings/PlayerRow.tsx`
- `artifacts/main-menu/src/components/rankings/TierBoard.tsx`
- `artifacts/main-menu/src/components/rankings/RankingsBoard.tsx`
- `artifacts/main-menu/src/components/rankings/RankingsWorkspace.tsx`
- `artifacts/main-menu/tests/player-headshots.test.tsx`
- `artifacts/main-menu/tests/player-headshots-query.test.tsx`
- `artifacts/main-menu/tests/rankings-shell.test.tsx`
- `artifacts/main-menu/tests/rankings-reordering.test.tsx`
- `artifacts/main-menu/tests/rankings-tiers.test.tsx`

API contract and generated output:
- `lib/api-spec/openapi.yaml`
- `lib/api-client-react/src/generated/api.ts`
- `lib/api-client-react/src/generated/api.schemas.ts`
- `lib/api-zod/src/generated/api.ts`
- `lib/api-zod/src/generated/types/index.ts`
- `lib/api-zod/src/generated/types/playerHeadshot.ts`
- `lib/api-zod/src/generated/types/playerHeadshotsResponse.ts`

Documentation:
- `docs/player-headshots.md`
- `.agents/memory/clerk-e2e-browser-testing.md` (browser-worker recovery lesson)