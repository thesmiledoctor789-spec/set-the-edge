# Rankings foundation

`/rankings` is a standalone authenticated player-ranking workspace, not an alias
for League Hub's team Power Rankings. This phase is a shell only: no player
fetching, saving, ordering, tiers, expert lists, or schema changes.

## Existing systems and intended reuse

- **Routing/navigation:** main-menu `src/App.tsx` uses Wouter inside the existing
  Clerk, query-cache, and Layout providers. `lib/brand/src/ProductNavigation.tsx`
  supplies desktop/mobile and cross-product navigation. All previous routes remain.
- **Authentication:** the existing `LeagueAuthBoundary` supports optional copy
  for Rankings while preserving league defaults, loading behavior, return URLs,
  and account-keyed remounting. `UserQueryCacheBoundary` clears queries on account
  changes. No second authentication system is introduced.
- **Ownership:** API league services use Clerk-derived identity and
  `authorizeLeague` in `leagueFoundation.ts`, not browser-supplied user IDs or
  Sleeper ownership. Future personal ranking records must be account-owned;
  a global personal list must not be forced into a league ownership model.
  This shell has no private data endpoints or persistence.
- **Canonical identity:** API `playerIdentity.ts` resolves canonical players via
  `player_provider_ids` and controlled aliases; unresolved/ambiguous states remain
  explicit. Future ranking entries must reference canonical IDs, not names,
  array positions, or new provider-specific primary keys.
- **Sleeper IDs:** `sleeperIdentity.ts` and `leagueProviderNormalization.ts`
  maintain existing provider mappings/catalog access. Identity population is
  explicit, not a page-load side effect. Stats Guy mappings use existing Sleeper IDs.
- **Stats Guy:** `statsGuyClient.ts` and `statsGuyMarketValueProvider.ts` implement
  the current bulk provider adapter. Do not add browser requests, a new provider,
  or a parallel ingestion pipeline.
- **Persisted values:** API `marketValues.ts` owns snapshot metadata and
  `market_value_snapshot_players`, canonical mappings, selected-format values,
  timestamps, coverage, and persisted-row adaptation. Future list reads should
  compose these existing storage/provider contracts with appropriate account
  authorization, not call the league Power Rankings calculation as a player list.
  No global player-list endpoint currently exists for this module.
  Preserve snapshot compatibility and distinguish missing, invalid, stale, and zero.
- **Metadata:** canonical records plus roster provider metadata supply player name,
  position, and NFL team; `leagueOverview.ts` already handles display fallbacks.
- **Headshots:** no shared canonical headshot integration was found. Redraft's
  optional `avatarUrl` is not a canonical image service. The shell uses no player
  images and adds no image provider.
- **UI:** shared brand navigation/theme and main-menu Card, typography, color,
  spacing, and responsive conventions. Existing League Hub components remain
  separate and unchanged.

No existing identity, Stats Guy, market-value, or Power Rankings calculations are
modified by this foundation. Server authorization will be required when actual
ranking data endpoints are introduced; the page boundary alone is not API security.