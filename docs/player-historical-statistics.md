# Player historical statistics

Player Details uses ESPN only for raw NFL athlete statistics and team schedules.
It does not consume ESPN Fantasy rankings, projections, expert opinions, or
player rankings, and statistics never affect DraftIQu ranking order/history.

## Verified ESPN sources

The following unauthenticated ESPN site API endpoints were verified on
September 24, 2026 with the existing verified ESPN athlete ID for Jahmyr Gibbs
(`4429795`):

- `GET https://site.api.espn.com/apis/common/v3/sports/football/nfl/athletes/{espnPlayerId}/gamelog?season={season}`
- `GET https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/{team}/schedule?season={season}`
- `GET https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event={eventId}`
- `GET https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/{season}/types/2/athletes/{espnPlayerId}/statistics`

The athlete response provides a `names` array paired by index with event and
season-total `stats` arrays, an event dictionary with week/opponent/date/team,
and available season options. The schedule response provides regular-season
events, competitors/home-away, week/date, and ESPN status type. Final box scores
fill athlete-ID-specific fields such as QB fumbles when the position game log
omits that category; Core season statistics similarly fill omitted season-total
fields. DraftIQu
normalizes both behind `HistoricalStatsProvider`; UI code never consumes ESPN
shapes directly.

Team schedule status is authoritative when it disagrees with a game-log row, so
a live or postponed event cannot be presented as final merely because ESPN has
started emitting athlete statistics. Invalid event dates are discarded by the
normalizer and defensively rendered blank by the UI.

Identity resolution is fail-closed. The endpoint joins the owner’s persisted
Ranking Set entry to an active `player_provider_ids(provider = 'espn')` record
using the canonical player ID. There is no runtime name matching.

## API and scoring

Authenticated owner-scoped endpoint:

`GET /api/rankings/sets/{id}/players/{playerId}/historical-stats`

Season and scoring format come from the persisted Ranking Set, not request
parameters. The response contains normalized current-season games, future team
schedule, prior seasons, source freshness, and nullable raw stats.

Fantasy points are calculated on the server:

- passing yards: `0.04` each (1 point / 25 yards)
- passing touchdowns: `4`
- interceptions: `-2`
- rushing yards: `0.1` each
- rushing touchdowns: `6`
- receiving yards: `0.1` each
- receiving touchdowns: `6`
- receptions: `1` PPR, `0.5` Half-PPR, `0` Standard
- fumbles lost: `-2`

A completed QB requires passing yards/TD/interceptions, rushing yards/TD, and
fumbles lost. A completed RB/WR/TE requires rushing yards/TD,
receptions/receiving yards/TD, and fumbles lost. If ESPN omits a required
component, fantasy points remain `null`; missing values are never changed to
zero. The sole zero inference is from a final ESPN box score when exactly one
team is identified by the athlete's ESPN ID (or by a completed game-log
appearance matched to the authoritative team schedule), that team's complete
category exists, and the athlete has no row in that category. Opposing-team
categories are never used to overwrite player values or infer zeroes. An
unidentified or ambiguously matched team leaves these values unknown. Supplied occasional statistics are always
scored (for example, QB receiving or RB/WR passing) regardless of primary
position. Scheduled, in-progress, postponed, and cancelled games always keep stats
and fantasy points blank. A later refresh can replace incomplete post-game data
with ESPN’s finalized game log.

Career only includes seasons completed relative to the current NFL calendar as
well as earlier than the Ranking Set season; a future Ranking Set therefore
cannot move the active season into Career. Games played uses ESPN Core’s
explicit `gamesPlayed` total when available and otherwise counts completed
athlete appearances, not arbitrary schedule rows.

## Caching and failure behavior

Normalized requests are coalesced by ESPN ID, Ranking Set season/scoring, and
team. The bounded in-process cache holds at most 500 entries:

- current/recent seasons: fresh for 5 minutes, stale fallback up to 6 hours
- older seasons: fresh for 24 hours, stale fallback up to 7 days
- frontend React Query freshness: 5 minutes, session garbage collection: 1 hour

Final-box-score requests are also coalesced by event and bounded to 1,000
entries. Their four-minute freshness prevents an early post-game response from
remaining indefinitely incomplete.

When ESPN fails, a still-valid stale result is returned with a warning. Without
usable cached data the API returns unavailable and Player Details keeps its
retryable unavailable state. The cache is process-local and intentionally
non-persistent; restarts discard it. There is no database migration or stored
copy of ESPN statistics.

Schedule, individual final-box-score, Core season-total, and individual Career
season failures are isolated. Usable game-log/season data is returned with a
warning rather than discarded; partial responses retry after at most one
minute even when the normal freshness window is longer.

The current implementation supports the raw passing/rushing/receiving/fumble
components used by DraftIQu’s PPR/Half-PPR/Standard formats. ESPN may expose
kicking or defensive categories, but DraftIQu has no position-specific scoring
contract for those in Ranking Sets, so they are not scored or fabricated.