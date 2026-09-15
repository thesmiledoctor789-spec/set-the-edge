# League foundation

The foundation adds stable, account-owned league and player identity without
replacing browser-local Redraft leagues.

## Data model

- `leagues` is one canonical identity per `(provider, provider_league_id,
  season)`. Sleeper identities use the native league ID; local identities are
  opaque, user/session-namespaced IDs.
- `user_leagues` is explicit Clerk access. `selected_team_id` is a preference,
  and `ownership_verified` remains false until a provider authorization exists.
- `league_settings_versions` stores append-only settings revisions. Roster
  snapshots and sync runs reference the league/team/settings revision with
  foreign keys.
- `league_teams`, `roster_snapshots`, and `roster_snapshot_players` preserve
  stable team and historical-roster relationships.
- `league_imports` stores the original import request privately per user,
  including the complete local/browser snapshot and retry idempotency key. The
  canonical league never copies browser fields for a Sleeper import.
- `canonical_players` is the DraftIQu player identity. `player_provider_ids`
  enforces unique provider IDs, `player_aliases` supports controlled fallback
  matching, and `player_legacy_ids` bridges Redraft-local IDs.

The schema is an additive export from `lib/db/src/schema/index.ts`; the
reviewable SQL reference is `lib/db/migrations/phase3-foundation.sql`. Apply
it through the normal development Drizzle push flow (`lib/db`'s `push`
script). It is not a startup migration runner and does not establish a
journal baseline for existing migrations.

## Provider and import rules

`POST /api/leagues/preview` and `POST /api/leagues/import` require a Clerk
session. Sleeper league, roster, user, settings, and roster IDs are fetched by
the API server. Browser-provided Sleeper snapshot fields are retained privately
for the importing user but never used to overwrite canonical facts. Sleeper
teams use `roster_id`, not `owner_id`; ownerless rosters remain valid teams.

Local imports preserve exact numeric team/scoring fields and reject unsupported
or malformed values instead of coercing them. A SavedLeague `id` anchors the
local identity across retries; older snapshots use a deterministic content
fallback inside the authenticated user's namespace.

Imports are transactional and idempotent by `(Clerk user, idempotencyKey)`.
Reusing a key with different input returns `409 IDEMPOTENCY_KEY_CONFLICT`.
Sleeper leagues can be reused by another authorized user; local identity is
never shared across users.

Player resolution is exact provider ID first, then a controlled alias/name
candidate. No player or mapping is auto-created. Zero candidates are
`UNRESOLVED`; multiple candidates are `AMBIGUOUS`.

## API

- `GET /api/leagues`
- `POST /api/leagues/preview`
- `POST /api/leagues/import`
- `GET /api/leagues/:leagueId`
- `GET /api/leagues/:leagueId/teams`
- `GET /api/leagues/:leagueId/settings`
- `GET /api/leagues/:leagueId/access`
- `PUT /api/leagues/:leagueId/team-selection`

All league reads verify the Clerk session and membership before returning data.
The larger JSON body limit is mounted only at `/api/leagues` to accommodate a
complete private local snapshot; the global API parser remains unchanged.

This phase does not implement recurring synchronization, full roster/matchup
sync, FantasyCalc, valuation, Power Rankings, trades, waivers, or Start/Sit.

## Next synchronization phase

Add provider-backed scoring periods keyed by league and period; matchups keyed
by league, period, and provider matchup ID; and matchup participants referencing
stable league teams with nullable provider-supplied points and status. Preserve
standings as snapshots tied to successful sync runs, rather than deriving or
inventing records from incomplete matchup data.

Populate settings revisions, roster snapshots, and sync runs atomically from
validated Sleeper observations. Keep unresolved player observations separate
from accepted roster rows until their identity is resolved; never substitute a
similarly named player. Display last-successful-sync separately from failed
attempts. Transaction-history tables are intentionally deferred: no current
foundation behavior depends on them.