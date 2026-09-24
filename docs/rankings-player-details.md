# Rankings Player Details and Publish Changes

## Implemented behavior

Player names/headshots open an in-page overlay from List and Tiers. Canonical IDs
identify tabs; adding, switching, individually closing, and closing the workspace
do not navigate or remount the Rankings board. Each open player remembers its
section. The existing PlayerHeadshot resolver supplies ESPN images and initials.

Overview shows current working player/ranking context. Ranking History reads only
published snapshots, with publication dates in UTC, ranks, frozen tiers, movement,
and a chart where smaller numerical ranks appear higher. No dates are fabricated.
Queries run when history is opened, cache within the session, and are invalidated
after publication. The surrounding board retains its search, filter, comparison,
view, order, and tier state.

Game Logs and Career have honest unavailable states. The existing app has no
verified current-season game-log or historical season-stat provider. Stats Guy
is market data, not historical performance; ESPN is currently used for identity
and headshots only. No additional external data provider, fake stats, or player
identity system was introduced. Nullable TypeScript stat contracts are in
PlayerOverlay.tsx; the runtime intentionally supplies no stats until a verified
provider and scoring-format provenance are integrated.

Publish Changes waits for autosave, checks the persisted revision, and creates
or replaces today's private historical snapshot. It never changes the working
ranking. Loading, pending, success, unavailable-status, and retryable failure
states are shown. An unchanged same-day state disables publishing. UTC rollover,
focus, and persisted revision changes refresh server-owned publication status.

## API

New authenticated, owner-scoped endpoint:
`GET /api/rankings/sets/:id/publication-status`.

It returns current revision, latest publication metadata, UTC timezone,
`canPublish`, and one of `NO_PUBLICATION`, `UNPUBLISHED_CHANGES`,
`PUBLISHED_TODAY`, or `PUBLISHED_OTHER_DAY`.

Existing `POST /api/rankings/sets/:id/publish` now accepts optional
`{ expectedRevision }`; stale revisions fail with 409 under the parent lock.
Unknown/server-owned request fields are rejected. Existing callers with no body
remain compatible. Existing player history GET is reused unchanged.

No schema migration was needed. No production data changes or deployment.

## Verification

- Backend/API/PostgreSQL regression suite: 49 passed.
- Frontend Vitest: 328 passed across 23 files, run with one worker.
- Additional frontend Node checks: 17 passed.
- Shared declarations, backend/frontend typechecks and production builds passed.
  Frontend builds retain nonfatal sourcemap and large-chunk warnings.
- Authenticated desktop verified publication, one same-day snapshot after
  replacement, cached history refresh, reload persistence, autosave without
  history, and controlled HTTP 503 failure preserving working order with retry.
- Authenticated 390px mobile verified multiple player tabs, individual/final
  closure, remembered history section, chart/table, Game Logs/Career unavailable
  states, and preserved search/RB filter/Compare ON/List through publication.
  Document width was 390px; dialog width/scroll width were 389px. The history
  table scrolls internally, without page overflow.
- The browser caught nested Tier headshot buttons, subsequently corrected.
  Later review corrected the List headshot trigger and the top-corner close
  selector; unit tests cover List/Tier headshot callbacks and valid controls.
- Final targeted browser verification was interrupted by a browser-worker
  disconnect. Therefore final browser confirmation of those two later fixes,
  forced CDN-failure initials, and native drag is incomplete. Native drag's code
  path was unchanged; attempted drop coordinates were before the target row's
  midpoint, where unchanged order is expected. Automated reorder tests and
  browser move-arrow saves passed. Do not report native-drag browser success.
- All disposable browser sets, entries, and history were cleaned up, including
  the set committed during the interrupted create request. Existing user sets
  were not edited by testing.

## Exact changed files

Backend:
- artifacts/api-server/src/lib/rankingHistory.ts
- artifacts/api-server/src/routes/rankingSets.ts
- artifacts/api-server/tests/ranking-history-postgres.test.ts
- artifacts/api-server/tests/ranking-history-routes.test.ts

Frontend:
- artifacts/main-menu/src/components/rankings/PlayerOverlay.tsx
- artifacts/main-menu/src/components/rankings/RankingPublication.tsx
- artifacts/main-menu/src/components/rankings/PlayerRow.tsx
- artifacts/main-menu/src/components/rankings/PlayerRow.test.tsx
- artifacts/main-menu/src/components/rankings/RankingsBoard.tsx
- artifacts/main-menu/src/components/rankings/TierBoard.tsx
- artifacts/main-menu/src/components/rankings/TierBoard.test.tsx
- artifacts/main-menu/src/components/rankings/__tests__/PlayerOverlay.test.tsx
- artifacts/main-menu/src/components/rankings/__tests__/RankingPublication.test.tsx
- artifacts/main-menu/tests/rankings-reordering.test.tsx
- artifacts/main-menu/tests/rankings-shell.test.tsx
- artifacts/main-menu/tests/rankings-tiers.test.tsx

API contract and generated files:
- lib/api-spec/openapi.yaml
- lib/api-client-react/src/generated/api.ts
- lib/api-client-react/src/generated/api.schemas.ts
- lib/api-zod/src/generated/api.ts
- lib/api-zod/src/generated/types/index.ts
- lib/api-zod/src/generated/types/rankingSetPublication.ts
- lib/api-zod/src/generated/types/rankingSetPublicationStatus.ts
- lib/api-zod/src/generated/types/rankingSetPublicationInput.ts
- lib/api-zod/src/generated/types/rankingSetPublicationStatusProperty.ts
- lib/api-zod/src/generated/types/rankingSetPublicationStatusStatus.ts
- lib/api-zod/src/generated/types/rankingSetPublicationStatusTimezone.ts

Documentation:
- docs/rankings-player-details.md
- .agents/memory/browser-test-resource-limits.md
- .agents/memory/MEMORY.md