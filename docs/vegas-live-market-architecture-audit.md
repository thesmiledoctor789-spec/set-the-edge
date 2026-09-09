# A. Current Architecture

**Scope and evidence date.** This is a read-only audit of the attached brief, task plan, current source, supplied database metadata, coverage artifacts, and verified evidence pack. Development and production observations are **as of 2026-09-09**. Values identified as **code constants** are not presented as live measurements. No application, database, schema, migration, configuration, secret, scheduler, or production data was changed.

```text
SportsGameOdds / BettingPros
  -> provider request and pacing
  -> quota admission (weekly SGO) / validation floors (BettingPros)
  -> scheduler, deployment job, or admin trigger
  -> normalization and deterministic main-line selection
  -> current-state upsert tables
  -> source precedence and consensus
  -> weekly board / discrepancies / parlay / projection consumers
  -> backend API routes
  -> entitlement-gated Vegas Value frontend
```

| Layer | Current implementation |
|---|---|
| SGO season props | `artifacts/api-server/src/lib/playerProps/sportsGameOddsProvider.ts`: `request`, `fetchUsage`, `discoverSeasonPlayerProps`, `parseSeasonPlayerProps`; `refresh.ts`: `refreshPlayerProps` |
| SGO weekly board | `weeklyOddsProvider.ts`: event fetch and normalization; `weekly.ts`: `refreshWeeklyOdds`, `getBoard`, `getEventProps`; `weeklyRefreshJob.ts` |
| BettingPros | `bettingProsProvider.ts`: `fetchPage`, `fetchAllOffers`, `parseOffers`; `refresh.ts`: `refreshBettingPros` |
| Scheduling and locking | `scheduler.ts`: in-process promise-chain serialization and PostgreSQL advisory lock `hashtext('sportsgameodds_refresh')` |
| Storage | `player_prop_lines`, `player_prop_provider_coverage`, `player_prop_unmatched`, `weekly_odds_lines`, `weekly_odds_budget`, `weekly_odds_refresh_state`, `season_win_odds` |
| Source selection | `consensus.ts`: SGO > dormant Odds API > BettingPros > admin upload > seed |
| Weekly discrepancy | `artifacts/api-server/src/lib/playerProps/weeklyDiscrepancy.ts` |
| Backend routes | `routes/index.ts`, `routes/weeklyOdds.ts`, `routes/playerProps.ts`, `routes/adminPlayerProps.ts`, `routes/adminWeeklyOdds.ts` |
| Frontend | `/vegas-value/`, `artifacts/vegas-value/src/App.tsx`, `WeeklyView.tsx`, weekly hooks/components |

SGO credentials are server-only. No browser-to-SGO or browser-to-BettingPros call was found. The mounted Vegas Value app has no client router or active Season Long tab; it renders the weekly board for premium users and the weekly gate for others.

## Refresh entry points

* Season SGO: `startPlayerPropsScheduler()` seeds if empty, then performs a delayed startup refresh and a 24-hour interval when `SPORTSGAMEODDS_API_KEY` is present (`scheduler.ts:208-240`).
* BettingPros: delayed startup if empty or older than 26 hours, then daily at UTC hour 9 (`config.ts:121-130`, `scheduler.ts:168-205`).
* Weekly SGO: external Scheduled Deployment, documented as `0 13,23 * * *` in `WEEKLY_ODDS_SCHEDULE.md`, calls `triggerWeeklyRefresh` in `weeklyRefreshJob.ts`.
* Manual player-prop and weekly refresh endpoints enqueue guarded operations.
* All relevant refreshes share the in-process queue; SGO/weekly execution also uses a PostgreSQL advisory lock for cross-process protection.

# B. Current Provider Usage

## SportsGameOdds request behavior

| Function/path | HTTP request | Parameters and limits | Current role |
|---|---|---|---|
| `sportsGameOddsProvider.ts:212-254`, `request` | SGO v2 API requests | Base `https://api.sportsgameodds.com/v2`; `X-Api-Key`; global 7-second spacing (**code constant**) | Server-only request wrapper, timeout/error handling, key-free logs |
| `fetchUsage` (`:256-275`) | `GET /account/usage` | Authenticated account request | Preflight and post-call quota observation |
| `discoverSeasonPlayerProps` (`:344-443`) | `GET /events/` | `leagueID=NFL`, `type=tournament` or `prop`, `season=2026`, `limit=5` | One page per event-type probe; distinguishes unavailable from transport failure |
| `fetchEvents` (`weeklyOddsProvider.ts:219-269`) | `GET /events/` | `leagueID=NFL`, `type=match`, `finalized=false`, bounded `startsAfter`/`startsBefore`, clamped limit | Event-level weekly ingestion with cursor support |
| Weekly pagination | Same event endpoint | Default maximum two pages, page size up to 50 (**code constants**) | Bounded active/next-week event window |

The weekly request is architecture **A: one event-level response containing many markets and books**, not many narrow player/book requests. Nested event data is normalized after retrieval. Season discovery is a small set of narrow event-type probes; source comments state that published NFL props were observed as per-game and that tournament/prop discovery could return zero.

The default weekly window uses a two-day lookback and 16-day lookahead (`config.ts:169-178`). Unsupported books and rejected offers are skipped and counted diagnostically; they do not create additional provider calls.

No repository log proves a universal actual request count or object count per refresh. A source comment records an observed/probe result of approximately 300 provider entities for a 100-event run. That is an observed source comment, not a current runtime log.

## BettingPros request behavior

`bettingProsProvider.ts:285-359` calls:

```text
GET https://api.bettingpros.com/v3/offers
  ?limit=5
  &market_id=<allowlisted market>
  &season=2026
  &sport=NFL
  &page=<page>
```

The request includes the configured public `x-api-key` and Origin. Page 1 is requested for each allowlisted market; subsequent pages follow `_pagination.total_pages`. There is no global page cap. Pages are spaced 400ms by default and receive one retry for network and 5xx failures. The provider documents that limits above 5 are invalid.

## Provider markets, stat IDs, periods, sides, storage, display, discrepancy, and parlay use

### Weekly SGO exhaustive normalized market matrix

Evidence: `artifacts/api-server/src/lib/playerProps/weeklyOddsProvider.ts:301-363,381-566`; SGO player map `sportsGameOddsProvider.ts:55-69`.

| Market | SGO `statID` | `betTypeID` | `periodID` | Valid sides | Normalized identity | Stored? | Displayed? | Discrepancy? | Parlay eligible? |
|---|---|---|---|---|---|---|---|---|---|
| Moneyline | Game-level stat/entity | `ml` | `game` | `home`, `away` | `marketKey=moneyline`, `marketClass=game`, `line=null` | Yes, `weekly_odds_lines` | Yes, game board | Yes, price-only | Yes, as board selection |
| Spread | Game-level | `sp` | `game` | `home`, `away` | `spread`, `game`, line from bookmaker `spread`, fallback odd `bookSpread`/`fairSpread` | Yes | Yes | Yes, line and price | Yes |
| Total | Game-level | `ou` | `game` | `over`, `under` | `total`, `game`, line from bookmaker `overUnder`, fallback odd `bookOverUnder`/`fairOverUnder` | Yes | Yes | Yes, line and price | Yes |
| Passing yards | `passing_yards` | `ou` | `game` | `over`, `under` | `passYds`, `player_prop`, category `passing` | Yes | Event props panel | Yes | Yes |
| Passing TDs | `passing_touchdowns` | `ou` | `game` | `over`, `under` | `passTds`, category `passing` | Yes | Event props panel | Yes | Yes |
| Passing INTs | `passing_interceptions` | `ou` | `game` | `over`, `under` | `passInts`, category `passing` | Yes | Event props panel if accepted | Yes | Yes |
| Passing attempts | `passing_attempts` | `ou` | `game` | `over`, `under` | `passAtt`, category `passing` | Yes | Event props panel if accepted | Yes | Yes |
| Passing completions | `passing_completions` | `ou` | `game` | `over`, `under` | `passComp`, category `passing` | Yes | Event props panel if accepted | Yes | Yes |
| Rushing attempts | `rushing_attempts` | `ou` | `game` | `over`, `under` | `rushAtt`, category `rushing` | Yes | Event props panel if accepted | Yes | Yes |
| Rushing yards | `rushing_yards` | `ou` | `game` | `over`, `under` | `rushYds`, category `rushing` | Yes | Event props panel | Yes | Yes |
| Rushing TDs | `rushing_touchdowns` | `ou` | `game` | `over`, `under` | `rushTds`, category `rushing` | Yes | Event props panel | Yes | Yes |
| Receptions | `receiving_receptions` | `ou` | `game` | `over`, `under` | `receptions`, category `receiving` | Yes | Event props panel | Yes | Yes |
| Receiving yards | `receiving_yards` | `ou` | `game` | `over`, `under` | `recYds`, category `receiving` | Yes | Event props panel | Yes | Yes |
| Receiving TDs | `receiving_touchdowns` | `ou` | `game` | `over`, `under` | `recTds`, category `receiving` | Yes | Event props panel | Yes | Yes |

Weekly accepts only `periodID === "game"`. Player props require `betTypeID === "ou"`, a modeled stat, player metadata, and a valid over/under side (`weeklyOddsProvider.ts:422-465`). Unknown stats, periods, bet types, sides, missing player metadata, unsupported books, and noncanonical offers are rejected.

Stored weekly row fields are `providerEventId`, `marketKey`, `marketClass`, `side`, `providerPlayerId`, `sportsbook`, `line`, `odds`, `available`, `lastUpdated`, plus event/team/season/week/category metadata (`weeklyOddsProvider.ts:270-290`, `weekly.ts:355-378`).

Board grouping is event → market → side → books for game markets and player → market → side → books for props (`weekly.ts:474-691`). The best-book rules are:

* Moneyline: highest American odds.
* Spread: highest numeric spread, then price.
* Total/player over: highest line, then price.
* Total/player under: lowest line, then price.
* Ties return `null`.

Accepted board selections are eligible for frontend parlay state. There is no parlay persistence endpoint.

### Season SGO and generic season mappings

| Raw SGO stat | Normalized key |
|---|---|
| `passing_yards` | `passYds` |
| `passing_touchdowns` | `passTds` |
| `passing_interceptions` | `passInts` |
| `passing_attempts` | `passAtt` |
| `passing_completions` | `passComp` |
| `rushing_attempts` | `rushAtt` |
| `rushing_yards` | `rushYds` |
| `rushing_touchdowns` | `rushTds` |
| `receiving_receptions` | `receptions` |
| `receiving_yards` | `recYds` |
| `receiving_touchdowns` | `recTds` |

Season periods allow `reg`, `season`, and `full` (**code constant**). `game`, `1h`, `1q`, `2h`, `2q`, `3q`, `4q`, `ot`, and unknown periods are rejected (`config.ts:52-63`, `sportsGameOddsProvider.ts:95-104`).

The generic season normalizer also contains aliases for pass yards/TD/INT/attempts/completions, rush attempts/yards/TD, receptions, targets, receiving yards, and receiving TD. `MARKET_KEYS` additionally includes `recTargets` (`config.ts:235-252`, `265-342`).

### BettingPros market inventory

| BettingPros market ID | Normalized key | Stored/displayed role |
|---:|---|---|
| 300 | `passYds` | Season current-state rows; legacy season endpoint |
| 304 | `passTds` | Season current-state rows; legacy season endpoint |
| 303 | `passInts` | Coverage/seed/season data where available |
| 301 | `rushYds` | Season current-state rows |
| 305 | `rushTds` | Season current-state rows |
| 302 | `recYds` | Season current-state rows |
| 306 | `recTds` | Season current-state rows |
| 330 | `receptions` | Season current-state rows |

BettingPros is an aggregator/season source, not the current live weekly source. It accepts only `main === true`, `is_off !== true`, and `active !== false`; consensus book 0 and unknown books are skipped. Over/under pairs with divergent lines are rejected as `side_pair_mismatch`. Alternates are not stored.

### Sportsbook coverage

Configured SGO books are `draftkings`, `betmgm`, `bet365`, and `fanduel` (`config.ts:17-22`; normalized weekly declaration `weekly.ts:48-49`). Configured BettingPros IDs are 12 DraftKings, 10 FanDuel, 19 BetMGM, and 24 bet365; ID 0 is BettingPros Consensus and is excluded (`config.ts:100-109`).

| Environment/source | Requested | Returned evidence | Stored evidence | Displayed evidence |
|---|---|---|---|---|
| Development SGO weekly | DK, MGM, bet365, FD | Supplied development aggregation shows MGM, DK, and FD across weekly markets; individual combinations are absent | 918 `weekly_odds_lines`; 83 distinct events | Accepted normalized rows only |
| Production SGO weekly | DK, MGM, bet365, FD | Supplied production aggregation shows MGM, DK, and FD; 34 distinct events | 789 `weekly_odds_lines` | Current cached weekly board subject to status/entitlement |
| Development BP season | DK, FD, MGM, bet365 | Supplied detail is not a complete returned-book census; source allowlist is the authoritative requested set | 1,015 `player_prop_lines` total across sources | Legacy season endpoint only, not mounted Vegas UI |
| Production BP season | DK, FD, MGM, bet365 | As of 2026-09-09, BP rows show BetMGM, DraftKings, and bet365 for available aggregations; no current BP FD rows appear in supplied aggregation | `player_prop_lines` contains BP source rows; seed/admin rows coexist | `/api/player-props` and `/status` can expose season data, but current Vegas UI does not call them |

Requested, returned, stored, and displayed are distinct. A configured book can be absent because the provider did not return it, the offer failed main-line validation, the player was unmatched, the source tier was not selected, or the event/market was outside the accepted window.

# C. Current Quota Economics

## Constants and accounting

* Provider ceiling: **2,500 entities/month** and **10 requests/minute** (**code/documented constants**).
* Internal weekly ceiling: **1,800 entities/month** (**code constant**), leaving approximately 700 entities of provider headroom for shared season use.
* Weekly request limit: default two pages × 50 events, clamped to reservation.
* Request spacing: 7 seconds for SGO (**code constant**).
* BettingPros page spacing: 400ms (**code default**).

```text
admit =
  observed_or_ledger_usage + exact_max_request_entities <= 1,800

provider headroom =
  2,500 - 1,800 = 700

reconciled charge =
  authoritative post-call usage delta
  otherwise max(reservation, objectsReturned)
```

Weekly admission reads authoritative `/account/usage` under the shared lock. If usage cannot be obtained, the refresh safely skips the billable call. If the internal budget is exhausted, the refresh also skips the billable call and serves cached lines.

After a non-429 provider call, the ledger is charged before parsing using authoritative post-call usage when available, otherwise the conservative reservation/returned-object fallback. HTTP 429 is marked rate-limited and is not charged. Other completed calls are charged even if parsing or database commit fails, preventing under-accounting.

This architecture is optimized for event-level requests containing many markets/books, not narrow individual-market requests. BettingPros has no SGO entity ledger; its protections are pacing, one retry for network/5xx, accepted-row/player floors, and atomic replacement.

## Observed DB quota state

Production metadata **as of 2026-09-09** records:

```text
weekly_odds_budget:
  month_key = 2026-09
  estimated_entities = 1874
  last_usage_observed = 1874
  run_count = 0

weekly_odds_refresh_state:
  status = budget_exhausted
  last_success_at = 2026-08-26
  status_note = cached lines; updates resume next month
```

Development metadata recorded a separate August state of 1,800 estimated entities and 1,155 last observed. These are observed database values, not code defaults.

The current system is safer than the previous over-reservation behavior because admission is bounded and provider usage reconciles to `/account/usage`. It can nevertheless exhaust the 1,800 weekly allocation before month end, after which no live refresh is attempted.

# D. Current Data Model

## Tables and full relevant columns

| Table | Columns | Primary key and indexes | Relationships/lifecycle |
|---|---|---|---|
| `player_prop_lines` | `id`; `season`; `scope`; nullable `week`; nullable `event_id`; `player_raw_name`; `player_key`; `display_name`; nullable `position`; nullable `nfl_team`; `market`; `sportsbook`; `line`; nullable `over_odds`; nullable `under_odds`; `source`; `last_updated`; `fetched_at`; nullable `provider_player_id` | PK `id`; unique `(season, scope, player_key, market, sportsbook, source)` | Current season/source identity rows. SGO, BP, admin, seed tiers can coexist because source is part of uniqueness. Upserts overwrite matching identity rows. |
| `player_prop_provider_coverage` | `id`; `season`; `scope`; `source`; `player_key`; `market`; `available`; `snapshot_at` | PK `id`; unique `(season, scope, source, player_key, market)` | Latest source/player/market availability state. `snapshot_at` is coverage metadata, not price history. |
| `player_prop_unmatched` | `id`; `raw_name`; `sportsbook`; `market`; `season`; `reason`; `created_at` | PK `id` | Audit records for unmatched provider names; append-like diagnostic lifecycle. |
| `weekly_odds_lines` | `id`; `provider_event_id`; `league`; `season`; nullable `week`; `week_type`; nullable `event_start`; `home_team`; `away_team`; `market_key`; `market_scope`; `market_class`; `side`; nullable `player_name`; `provider_player_id`; `category`; `sportsbook`; nullable `line`; `odds`; `available`; `last_updated`; `fetched_at` | PK `id`; unique `(provider_event_id, market_key, side, provider_player_id, sportsbook)`; index `provider_event_id`; index `(season, week, week_type)` | Current weekly event/offer rows. Accepted refreshes clean up only stale rows for event IDs present in that run. |
| `weekly_odds_budget` | `month_key`; `estimated_entities`; `run_count`; nullable `last_usage_observed`; `updated_at` | PK `month_key` | Monthly internal SGO ledger. |
| `weekly_odds_refresh_state` | `key`; `status`; nullable `last_attempted_at`; nullable `last_success_at`; nullable `status_note`; `consecutive_failures`; nullable `next_eligible_at`; nullable detected season/week/type/label; `updated_at` | PK `key` | Refresh status, exponential backoff, last success, and detected active week. |
| `season_win_odds` | `id`; `team`; `sportsbook`; `line`; nullable `over_odds`; nullable `under_odds`; `last_updated`; `fetched_at` | PK `id`; unique `(team, sportsbook)` | Current season win-total rows. |

Canonical Drizzle definitions are under `lib/db/src/schema/playerPropLines.ts`, `weeklyOddsLines.ts`, `weeklyOddsBudget.ts`, `weeklyOddsRefreshState.ts`, `seasonWinOdds.ts`, and `index.ts`. SQL initialization is in `artifacts/api-server/src/lib/initDb.ts:12-205`.

## Relationships and identity nuances

The weekly parser identity is:

```text
providerEventId
+ marketKey
+ marketClass
+ side
+ providerPlayerId
+ sportsbook
```

joined with `\0x01` (`weeklyOddsProvider.ts:354-363`).

The database/upsert identity is:

```text
providerEventId
+ marketKey
+ side
+ (providerPlayerId ?? "")
+ sportsbook
```

(`weekly.ts:1099-1109`). It omits `marketClass`, creating a documented identity-risk boundary if game and player rows could ever share the same normalized key. Database deduplication requires matching line, odds, player name, provider player ID, and market class; conflicting rows throw `conflicting weekly rows for unique key`, while equivalent duplicates select the newest timestamp.

## Counts and retention evidence

| Environment, as of 2026-09-09 artifact | `player_prop_lines` | Coverage | Unmatched | `weekly_odds_lines` | Distinct weekly events | `season_win_odds` |
|---|---:|---:|---:|---:|---:|---:|
| Development | 1,015 | 1,392 | Supplied output did not provide a valid positive count | 918 | 83 | 96 |
| Production | 1,835 | 1,392 | 227 | 789 | 34 | 96 |

Production `weekly_odds_refresh_state` has a row; development output showed no row. Supplied metadata contains no separate event table, market-definition table, sportsbook table, raw response table, or historical price table.

**Historical conclusion:** current rows are current identity rows. Matching upserts overwrite prior line/price values. `last_updated` and `fetched_at` identify the latest known value; `coverage.snapshot_at` identifies latest availability observation only. The current schema cannot answer “what was a particular player’s DraftKings line yesterday at noon?” Historical point-in-time odds snapshots are not currently preserved.

# E. Current Vegas Value Dependencies

## Downstream dependency matrix

| Consumer | Source and exact dependency | Preservation requirement |
|---|---|---|
| Source precedence | `consensus.ts:40-174` | Preserve SGO > Odds API > BP > admin upload > seed and select exactly one tier; do not silently blend tiers |
| Coverage-aware source selection | `selectSourceTierWithCoverage` | Live row may win only when newer than BP snapshot; otherwise BP wins if available, or market is explicitly unavailable |
| Weekly board | `weekly.ts:426-703` | Preserve event/team/start, active-week scope, category, canonical market, side, nullable player identity, per-book line/odds/timestamps, and best-book fields |
| Best-line comparison | `weekly.ts:248-350` | Preserve market-specific line/price tie rules and null-on-tie behavior |
| Discrepancy engine | `weeklyDiscrepancy.ts` | Preserve grouping, minimum book depth, median, dominant identical-line group, stale handling, nullable dimensions, and stable sort |
| Parlay | `parlayModels.ts`, `parlayEngine.ts`, `useParlay.tsx` | Preserve exact event/market/selection/player/line/book identity and no substitution across books or lines |
| Fantasy projection | `projectionEngine.ts` | Preserve market-to-stat mapping, finite-only Vegas overrides, platform fallback, and explicit unavailable coverage |
| Fantasy scoring | `scoring/fantasyPoints.ts` | Preserve league-specific yards, TD, reception, interception, fumble, and TE-premium coefficients |
| Vegas ranking | `rankings.ts` | Preserve fantasy-points descending rank and name tie-break; this is separate from ADP/VOR |
| Draft Profile | `marketDataProvider.ts`, `DraftProfilePage.tsx` | Preserve independent ADP/projection provider resolution, player IDs, provider metadata, format, timestamps, and resolver version |
| Entitlement | `entitlements.ts`, shared access package | Preserve founder/comp/Stripe premium semantics and weekly gating |

## Parlay and SGP behavior

`parlayModels.ts:111-137` identifies a leg by:

```text
eventId
+ marketKey
+ selection
+ player discriminator
+ line
+ sportsbook
```

Props use provider player ID where available and player name fallback otherwise. `legsKeyOf` sorts leg IDs, making leg order irrelevant. `isSameGame` is true only when at least two legs share an event ID; a single leg is classified separately as `single`.

`priceParlay` (`parlayEngine.ts:139-210`) builds a quote index from game-board rows and fetched event-prop snapshots. A captured own-book snapshot seeds only when no live quote exists at any line. `quoteForBook` (`:343-437`) requires every leg at the same sportsbook, exact event, market, side, player, and line, with finite nonzero odds. A missing leg produces `missing_leg`; the engine never substitutes another sportsbook, line, or incompatible stale snapshot.

American-to-decimal conversion is:

```text
americanToDecimal(a) =
  a > 0 ? 1 + a/100
        : 1 + 100/abs(a)
```

For a standard multi-game or multi-leg calculated parlay:

```text
combinedDecimal = product(decimalOdds_i)
payout = wager * combinedDecimal
profit = payout - wager
```

`pickBestBook` compares highest decimal odds, not display-form American odds. Different-line offers are informational notes only.

A valid direct quote requires target-book match, quoted status, finite nonzero odds, quote type matching `sgp` versus `parlay`, and matching current `legsKey`; a valid direct quote overrides calculated pricing. Same-game parlay pricing is otherwise **estimated** by multiplying individual prices. It is not a directly quoted correlated SGP price, and the UI states that actual sportsbook SGP pricing may differ.

Leg-state logic detects removed markets, changed lines/odds, stale data, and unverified prop snapshots. The parlay slip does not issue a new provider fetch. Parlay state is frontend-only; no persistence endpoint exists.

## Discrepancy engine

The backend source of truth is `artifacts/api-server/src/lib/playerProps/weeklyDiscrepancy.ts`. The frontend contract and query serialization are in `artifacts/vegas-value/src/lib/weekly/discrepancyModels.ts:173-212`.

### Grouping and eligibility

Rows are grouped by:

```text
event | market | side | player
```

(`weeklyDiscrepancy.ts:318-373`). Unavailable rows are excluded. A configured minimum book count is enforced (`:375-378`). The engine computes median line, range, maximum deviation from median, dominant identical-line group, and book count.

### Line discrepancy

```text
lineComp =
  100 * min(
    1,
    spread / marketScale * lineSpreadWeight
      + maxDeviationFromMedian / marketScale * lineDeviationWeight
  )
```

### Price discrepancy

Only the deterministic dominant identical-line group is used. The dominant group is the group with the most books; ties are broken by the group closest to the all-line median, then the lowest line.

American implied probability:

```text
p(a) =
  a > 0 ? 100 / (a + 100)
        : -a / (-a + 100)
```

Price discrepancy:

```text
priceComp =
  min(100, (max(p) - min(p)) / PRICE_SCALE * 100)
```

Zero or unavailable dimensions are omitted rather than fabricated as zero. Result type is `line`, `price`, or `both`.

### Weighting, stale penalty, confidence, ranking

The verified evidence pack establishes the current constants:

```text
blended =
  0.6 * lineComp
  + 0.4 * priceComp
```

Moneyline is price-only. Where stale treatment applies, the stale penalty is:

```text
stalePenalty = 0.7
```

Otherwise the configured non-stale penalty is 1. Confidence is:

```text
confidence =
  min(1, 0.6 + (bookCount - 2) * 0.2)
```

Final normalized score:

```text
score =
  clamp(
    round(blended * confidence * stalePenalty),
    0,
    100
  )
```

Filtering occurs before the result limit. Sort order is score descending, book count descending, then stable ID. The API’s `limit` produces the requested top-N result; the frontend does not independently recalculate the ranking. A zero-discrepancy item is omitted from the discrepancy result but remains available on the ordinary board.

## Projection, scoring, ADP, and Draft Profile

`projectionEngine.ts:29-160` uses the market-to-stat map for passing yards/TDs/interceptions, rushing yards/TDs, receptions, receiving yards/TDs, and supported related markets. `buildVegasProjection` begins with finite platform stats, then overrides each stat only when a finite Vegas consensus exists. Missing statistics remain unavailable; the system does not claim missing Vegas data is a zero projection.

`scoring/fantasyPoints.ts:9-44` applies league-provided coefficients for:

* Passing yards.
* Passing touchdowns.
* Interceptions.
* Rushing yards.
* Rushing touchdowns.
* Receiving yards.
* Receiving touchdowns.
* Receptions.
* Fumbles.
* TE reception premium.

Arithmetic may use nullish-zero fallback internally, but projection coverage separately records unavailable fields.

Vegas ranks are fantasy-points descending with player-name tie-break (`rankings.ts:152-170`). They do not incorporate ADP, VOR, or scarcity. Draft value is separate: demand is calculated from positional slots × teams plus superflex QB demand; flex slots are allocated by marginal RB/WR/TE value; replacement is the first player beyond total demand; VOR is `max(0, fantasyPoints - baseline)` and sorting is VOR then points.

`marketDataProvider.ts:53-151` resolves ADP and projections independently:

```text
linked league platform
  -> user manual selection
  -> DraftIQu fallback
```

`buildPlayerPool` joins by player ID and applies per-player fallback. `DraftProfilePage.tsx` uses the same resolver/build path, reconciles rankings, and preserves provider ID, label, format, last-updated metadata, and resolver version in the draft market context.

**Weekly SGO data does not feed season-long fantasy projections or Draft Profile.** Weekly data is isolated in `weekly_odds_lines` and weekly service logic; season projection consumers use season datasets and platform projection/ADP data. This separation is explicit in `weekly.ts:1-8`.

# F. Problems / Bottlenecks

1. **No historical price snapshots.** `player_prop_lines` and `weekly_odds_lines` overwrite current identity rows, preventing line movement, point-in-time lookup, and audit reconstruction.
2. **Production budget exhaustion.** Production had 1,874 recorded September entities against the 1,800 internal weekly ceiling as of 2026-09-09, with `budget_exhausted` status and cached-only behavior.
3. **Coverage limits.** Weekly ingestion is bounded by a two-page/50-event request policy and a finite date window. Missing returned events/books can leave mixed coverage.
4. **Season SGO discovery mismatch.** Season discovery probes tournament/prop event types even though source comments say NFL player props were observed as per-game.
5. **Book coverage variability.** Four books are configured, but returned, main-line accepted, stored, and displayed books differ by event, market, source, and player matching.
6. **Identity mismatch risk.** Parser identity includes `marketClass`; weekly database uniqueness does not.
7. **Freshness overstatement.** A zero-row season SGO result preserves old data but can advance success diagnostics.
8. **Admin upload atomicity.** Admin CSV writes lines and unmatched records in separate operations, so a mixed partial state is possible.
9. **Legacy Season Long surface.** Dead frontend and backend terminology complicate maintenance and reachability analysis.
10. **Integration test gaps.** Existing tests cover many pure functions but not the full provider-to-database-to-API-to-browser lifecycle or historical behavior.

## Failure-mode matrix

| Scenario | Current behavior | Last-known-good preservation |
|---|---|---|
| Valid SGO weekly response | Normalize, validate, transactionally upsert, and scope cleanup to event IDs in accepted run | Yes; publication is atomic |
| Partial response | Reject commit; non-429 call is still quota-accounted; serve cache | Yes |
| Zero events/no markets | `no_markets`/unavailable; no commit or cleanup | Yes |
| Timeout/network error | Catch, record failure/backoff, no replacement | Yes |
| Provider quota exhausted | No billable call; `budget_exhausted`; cache served | Yes |
| Usage preflight unavailable | Safe skip before billable request | Yes |
| Provider HTTP 429 | Rate-limited; no charge; no commit; backoff | Yes |
| Other provider error after request | Charge conservatively/authoritatively; no commit | Yes |
| Empty or implausibly small parse | Reject before cleanup | Yes |
| Conflicting normalized rows | Reject conflicting rows; no replacement | Yes |
| Database/transaction error | Rollback; prior dataset remains | Yes |
| Two simultaneous refreshes | Promise chain and advisory lock serialize; loser does not call provider | Yes |
| Refresh while current data is valid | Backoff/admission and cached state prevent unnecessary replacement | Yes |
| BettingPros fetch/page error | No BP upsert or stale-row cleanup | Yes |
| BP below 200 accepted rows or 80 matched players | Validation fails; prior dataset retained | Yes |
| Season SGO zero accepted rows | Existing rows remain, but success diagnostics may advance | Data yes; freshness metadata may be misleading |
| Admin CSV partial failure | Separate line/unmatched writes can produce mixed state | Existing data is not erased, but upload is not atomic |

# G. Proposed OddsJam-lite Architecture

```text
SGO event-level feed
  -> bounded cohort scheduler and quota admission
  -> provider response/run metadata
  -> deterministic normalization and selection proof
  -> current event/market/offer/price state
  -> append-only accepted snapshots
  -> consensus, best-line, stale, movement, discrepancy services
  -> compatibility weekly/parlay/projection APIs
  -> premium frontend
```

## Retain

* Server-only provider credentials and request pacing.
* Event-level SGO ingestion.
* PostgreSQL advisory lock and in-process serialization.
* Current source precedence and coverage-aware source selection.
* Explicit main-line proof and fail-closed ambiguity.
* Cached fallback and last-known-good behavior.
* Exact parlay matching and SGP disclaimer semantics.
* Fantasy projection, scoring, ADP, Draft Profile, and entitlement contracts.
* Weekly API shapes where compatibility is practical.

## Refactor

* Separate fetch, normalize, validate, quota reconciliation, and publish stages.
* Put SGO and BettingPros behind a canonical provider adapter contract.
* Make accepted runs explicit and publish current state only after complete validation.
* Emit requested, returned, rejected, accepted, and stored counts separately.
* Make identity handling consistent between parser and database.
* Treat zero accepted rows as failure/unavailable unless a deliberate empty-state contract proves otherwise.

## Introduce

* Ingestion run IDs and quota observations.
* Event, market, offer, and sportsbook-price identities.
* Explicit main/alternate designation and proof metadata.
* Immutable accepted snapshots.
* A current-state publication pointer.
* Movement, stale-market, biggest-mover, and book-discrepancy queries.
* Retention and audit metrics.

Alternates should be stored separately for future use but excluded from current main-line consensus, discrepancy, parlay, and fantasy projections unless a future feature explicitly requests them.

# H. Proposed Data Model

The minimum additive model should be snapshot-oriented while allowing existing tables to remain compatibility projections during migration.

| Entity | Proposed content and key |
|---|---|
| Event | Provider event ID, league, season, week, week type, teams, start time, finalized/live status; unique provider event |
| Market | Event ID, canonical stat/market, market class, period, side/selection, nullable player ID/name, category |
| Offer | Market ID, sportsbook, source, main/alternate designation, selection proof, availability/status |
| Current price | Offer ID, line, odds, over/under values, provider timestamp, observed timestamp, current run ID |
| Snapshot price | Immutable accepted run ID, offer identity, line, odds, observed-at timestamp |
| Ingestion run | Provider, request/window parameters, status, requested/returned/rejected/accepted counts, reservation, actual usage, errors, accepted flag |
| Current publication | Scope/window and pointer to last accepted run; status and last-known-good timestamp |
| Provider coverage | Source, market, player, availability, reason, snapshot timestamp |
| Retention record | Snapshot age, retention class, aggregate movement reference |

Suggested uniqueness:

```text
offer =
  event
  + canonical market
  + side/selection
  + player discriminator
  + sportsbook
  + main/alternate designation

price observation =
  offer
  + line
  + observed run/time
```

Current-state indexes should support event/start, player/market, sportsbook, and active scope. Snapshot indexes should support offer identity/time and movement range queries.

Retain current state indefinitely. An initial historical retention policy could retain raw accepted snapshots for 30–90 days and then preserve aggregated movement data, but the retention period must be deliberately selected, monitored, and documented. The current system does not have this model.

# I. Proposed Quota-efficient Refresh Strategy

Use the provider’s event-level request shape. Do not add player-by-player, market-by-market, or sportsbook-by-sportsbook SGO requests.

## Cohort schedule proposal

| Cohort | Suggested cadence | Treatment |
|---|---:|---|
| Live/in progress | 5–10 minutes | Highest priority; refresh only active events |
| Starting within six hours | 15 minutes | Refresh until kickoff |
| Upcoming beyond six hours | 2–4 hours | Windowed/incremental refresh |
| Finished | No billable refresh | Preserve final accepted snapshot |

These are proposed schedules, not current behavior. Actual cadence must be tied to observed provider entity deltas rather than event count.

Maintain:

```text
Provider maximum: 2,500 entities/month
Internal weekly allocation: 1,800 entities/month
Reserved headroom: 700 entities/month
```

Admission must use authoritative usage whenever available. If a live-cohort request cannot fit the remaining allocation, skip it and serve last-known-good data. Prioritize live events, then imminent starts, then upcoming events. Stop refreshing finalized games. Use provider cursor support and, if available, response hashes or ETags to avoid republishing unchanged observations.

Every completed non-429 request must be quota-accounted even if parsing or publishing fails. Every accepted run must pass:

* Provider response validity.
* Main-line and alternate selection rules.
* Minimum event/market sanity checks.
* Duplicate/conflict checks.
* Atomic database publication.
* Current-state pointer update.

An omitted event should not be deleted merely because it is absent from a bounded response unless the provider explicitly proves it finalized or removed. This preserves last-known-good rows during pagination caps and partial windows.

# J. Migration Plan

1. Freeze current API contracts, source precedence, market mappings, selection rules, parlay identities, discrepancy formulas, projection formulas, entitlement behavior, fixtures, and DB counts.
2. Add contract tests for every weekly market, book, period, side, main/alternate proof, and rejected response condition.
3. Introduce a canonical provider adapter and normalization layer while continuing to write existing current tables.
4. Add run metadata and quota observability for requested, returned, rejected, accepted, reserved, and authoritative entity counts.
5. Prove the 1,800 admission ceiling, 2,500 provider ceiling, preflight behavior, post-call reconciliation, 429 treatment, and cross-process lock.
6. Add snapshot/current-state storage without changing existing API reads.
7. Dual-write only accepted, sanity-validated runs; verify that failed, empty, partial, timeout, quota, and DB-error paths retain the prior state.
8. Shadow-read consensus, best-line, discrepancy, stale, movement, and coverage services against existing APIs.
9. Compare parlay quotes, SGP estimates, projection outputs, ADP resolution, Draft Profile context, weekly isolation, and premium behavior.
10. Correctly transactionalize any admin-upload path relied on during migration.
11. Feature-flag current-state reads to the new publication pointer; retain immediate rollback to existing tables.
12. Observe production through a complete refresh and rollover period before expanding scope.
13. Add alternates, movement, movers, book discrepancies, arbitrage, middles, and additional intelligence independently.
14. Retire legacy current-only paths only after historical retrieval, quota safety, parity, last-known-good preservation, and downstream contract gates pass.

Rollback must preserve:

* Parlay builder and direct-quote validation.
* Discrepancy ranking and formulas.
* Fantasy projections and scoring.
* ADP and Draft Profile.
* Premium gating.
* Cached/stale/error states.
* Last-known-good data.
* Quota safety.

# K. Season Long UI Findings

## Current mounted reachability

As of 2026-09-09, no Season Long UI is reachable from the mounted Vegas Value application.

`artifacts/vegas-value/src/App.tsx:11-86` renders entitlement loading, `WeeklyView`, or `WeeklyGate`. There is no client router, Season Long route, or active mode tab. `src/App.test.tsx` explicitly asserts absence of Season Long text and the legacy mode marker.

The mounted weekly experience has a “THIS WEEK” product context, not a Season Long tab.

## Orphaned/dead Season Long presentation code

* `src/hooks/useProps.ts`: calls `GET /api/player-props?season=2026` and falls back to a local fixture.
* `src/hooks/useBookStatus.ts`: calls `GET /api/player-props/status`, with default five-minute polling.
* `src/components/BookStatusStrip.tsx`: contains the visible “Season Long” label but is not mounted.
* `src/components/Controls.tsx`, `PlayerTable.tsx`, `PlayerDetail.tsx`, `DraftProfile.tsx`, `Disagreements.tsx`, and `NoMarketList.tsx`: legacy season presentation outside the current App import graph.
* `src/lib/props/{propsModels,statusModels,propsFixture}.ts`.
* `src/lib/vegas/{tableView,rankings,projectionEngine}.ts`.
* `artifacts/vegas-value/index.html:7`: stale metadata describing season-long markets as “Coming soon.”
* Backend `/api/player-props` and `/api/player-props/status`.
* Season provider/config/refresh/consensus/seed files under `artifacts/api-server/src/lib/playerProps/`.
* Current season tables `player_prop_lines`, `player_prop_provider_coverage`, and `season_win_odds`.
* `weekly.ts:971` and related internal comments referring to a former Season Long tab.

Main-menu “Season-long” copy and redraft metadata are general product descriptions, not reachable Vegas Value tab content. The internal season pipeline may still be required for non-Vegas fantasy/Draft Profile dependencies and should not be removed solely because the public tab is absent.

# L. Test Gaps

## Static declaration inventory

The verified evidence pack counts static `it`, `test`, and `describe` declarations from current files. `describe` blocks are included. These counts are an inventory of declarations, not necessarily executable test totals.

### API server static inventory

| File | Static declaration count |
|---|---:|
| `artifacts/api-server/tests/weekly-odds.test.mjs` | 44 |
| `artifacts/api-server/tests/weekly-discrepancy.test.mjs` | 32 |
| `artifacts/api-server/tests/player-props.test.mjs` | 101 |
| `artifacts/api-server/tests/win-odds-parser.test.mjs` | 4 |
| `artifacts/api-server/tests/draft-profile.test.mjs` | 1 |
| `artifacts/api-server/tests/analytics-envelope.test.mjs` | 8 |
| `artifacts/api-server/tests/win-odds-invalid-timestamp.test.mjs` | 1 |
| `artifacts/api-server/tests/adp-updater-failure.test.mjs` | 2 |
| `artifacts/api-server/tests/adp-parser.test.mjs` | 6 |

Static total: **199 declarations**.

### Vegas Value static inventory

| File | Static declaration count |
|---|---:|
| `src/App.test.tsx` | 9 |
| `src/hooks/useWeeklyAdminRefresh.test.ts` | 3 |
| `src/hooks/useWeeklyBoard.test.ts` | 6 |
| `src/hooks/useParlay.test.tsx` | 6 |
| `src/hooks/useDiscrepancies.test.ts` | 6 |
| `src/hooks/useEventProps.test.ts` | 4 |
| `src/hooks/useBookStatus.test.ts` | 7 |
| `src/hooks/useProps.test.ts` | 4 |
| `src/lib/weekly/bestLine.test.ts` | 15 |
| `src/lib/weekly/discrepancyModels.test.ts` | 8 |
| `src/lib/weekly/parlay/parlayEngine.test.ts` | 55 |
| `src/lib/weekly/parlay/isolation.test.ts` | 2 |
| `src/lib/weekly/parlay/odds.test.ts` | 17 |
| `src/lib/vegas/projectionEngine.test.ts` | 10 |
| `src/lib/vegas/rankings.test.ts` | 7 |
| `src/lib/vegas/regression.test.ts` | 9 |
| `src/lib/vegas/board.test.ts` | 3 |
| `src/lib/vegas/csvExport.test.ts` | 4 |
| `src/lib/vegas/tableView.test.ts` | 12 |
| `src/lib/vegas/comparison.test.ts` | 13 |
| `src/lib/market/sleeperMarketData.test.ts` | 3 |
| `src/components/PlayerTable.test.tsx` | 8 |
| `src/components/DraftProfile.test.tsx` | 6 |
| `src/components/PlayerDetail.test.tsx` | 4 |
| `src/components/Controls.test.tsx` | 6 |
| `src/components/BookStatusStrip.test.tsx` | 11 |
| `src/components/weekly/WeeklyGate.test.tsx` | 4 |
| `src/components/weekly/WeeklyView.test.tsx` | 16 |
| `src/components/weekly/DiscrepancyPanel.test.tsx` | 13 |
| `src/components/weekly/WeeklyNavigation.test.tsx` | 3 |
| `src/components/weekly/parlay/AddToParlayButton.test.tsx` | 3 |
| `src/components/weekly/parlay/ParlaySlip.test.tsx` | 18 |

The supplied prior executed-suite synthesis reported **32 frontend test files and 215 `it`/`test` cases**. That number is not interchangeable with the evidence-pack static count: the static inventory includes `describe` declarations and counts current source declarations; the prior number was an executed-suite/source count from a different counting method. Similarly, the API static total of 199 declarations should not be described as 199 guaranteed runnable tests without executing the suite.

## Coverage by requested audit category

| Category | Existing paths/evidence | Material gap |
|---|---|---|
| Provider ingestion | `artifacts/api-server/tests/player-props.test.mjs`, `weekly-odds.test.mjs` | No complete provider-response-to-DB integration suite; response-shape/pagination/retry coverage incomplete |
| Normalization | Weekly fixtures and weekly/player-props tests | Missing exhaustive nested-event shape, unsupported-period, unsupported-book, invalid-side, and conflict matrix |
| Main/alternate selection | `player-props.test.mjs`; weekly provider tests | Need property tests for row order, proof ranking, alternate override, ambiguity, canonical odd IDs, and duplicate identity |
| Quota | `weekly-odds.test.mjs` | Need authoritative usage delta, usage outage, 429 non-charge, non-429 failed parse charge, reservation boundary, rollover, and 1,800/2,500 tests |
| Refresh | `weekly-odds.test.mjs`; scheduler implementation | Need cross-process lock, overlap, partial response, empty response, DB rollback, and stale cleanup tests |
| Stale data | Weekly UI/status tests; parlay stale-state tests | No end-to-end stale retention or snapshot-age/movement test |
| Discrepancy engine | `weekly-discrepancy.test.mjs`, `src/lib/weekly/discrepancyModels.test.ts`, `useDiscrepancies.test.ts` | Need exact 0.6/0.4 weights, 0.7 stale penalty, dominant-line tie-breaks, filters-before-limit, nullable dimensions, and stable ordering |
| Parlay builder | `src/lib/weekly/parlay/parlayEngine.test.ts`, `isolation.test.ts`, `odds.test.ts`, `src/hooks/useParlay.test.tsx` | Need fetch-to-snapshot-to-reprice integration, missing-book/line behavior, direct SGP quote validation, and real stale transitions |
| Fantasy projection | `src/lib/vegas/projectionEngine.test.ts`, `rankings.test.ts`, `regression.test.ts`, board/comparison/table tests | Need full market data → consensus → projection → scoring integration and explicit unavailable-stat assertions |
| ADP/Draft Profile | API `draft-profile.test.mjs`, `adp-*` tests; redraft profile/market tests | Need linked-provider precedence, per-player fallback, context snapshot, profile override → player-value → draft-board integration |
| Frontend | App, gates, weekly view/status, hooks, discrepancy, parlay, legacy component tests | No mounted artifact end-to-end route test, browser/API integration, or direct provider-call assertion |
| Premium access | `src/App.test.tsx`, `src/components/weekly/WeeklyGate.test.tsx` | Need full auth/entitlement/API integration and fetch-disabled assertions across all entitlement states |
| Season Long UI | App absence assertions plus legacy component tests | No import-graph/reachability test proving all legacy Season Long components remain unmounted |
| Historical snapshots | No current snapshot suite | Entire proposed point-in-time, retention, movement, and rollback behavior is untested |
| Failure preservation | Weekly status/UI tests | Need explicit zero, partial, timeout, quota, usage-outage, 429, non-429, and DB-failure preservation tests |
| Event-level ingestion | Weekly unit/fixture tests | No live-shaped event-level response through normalization, quota, storage, and API |
| Duplicate markets | Some parser/dedupe coverage | Need parser identity versus DB identity mismatch and conflicting market-class tests |

## Frontend state and endpoint matrix

| Surface | Endpoint/trigger | Loading | Error | Empty | Polling/stale behavior |
|---|---|---|---|---|---|
| Entitlement/App | `useEntitlements` | `weekly-entitlements-loading` (`App.tsx:64-70`) | Gate/error behavior depends on entitlement hook | N/A | Weekly fetch disabled until premium entitlement resolves |
| Weekly board | `GET /api/weekly-odds/board[?season=]` | `weekly-loading` | `weekly-error`, “Odds board unavailable,” if no cached board | `weekly-no-games` | `cache:no-store`; 90-second polling while enabled; AbortController and request ID prevent stale response overwrite |
| Event props | `GET /api/weekly-odds/events/:eventId/props[?season=]` | `props-loading` | Event-props error state; backend 404 for missing cache and 500 on failure | `props-empty` | Lazy on game expansion; no polling; abort/race protection |
| Discrepancies | `GET /api/weekly-odds/discrepancies?...` | `discrepancy-loading` | Discrepancy error state | `discrepancy-empty` | Lazy fetch when panel expands; no polling |
| Parlay slip | Frontend state only | Component-local loading/quote states | Leg warnings, unavailable, stale, missing-leg | Renders nothing/empty slip when no legs | No persistence endpoint; no automatic prop refetch |
| Weekly status | Board status payload | Loading label | `live`, `stale`, `unavailable`, `rate_limited`, `error`; also budget-exhausted behavior | Off-week/no games | Cached board retained on provider failure; default stale threshold six hours |
| Admin refresh | `POST /api/admin/weekly-odds/refresh` | Hook-local pending state | Admin refresh error | N/A | Admin-only |
| Legacy season props | `GET /api/player-props?season=2026` | Legacy hook loading | Fixture fallback and `usingFixture` | Legacy no-market components | No normal polling |
| Legacy book status | `GET /api/player-props/status` | Legacy status loading | Status error | Legacy book-status empty states | Five-minute polling; unreachable from current App |

Backend routes validate/fallback query values for discrepancy category, type, book, and limit. No frontend endpoint calls a provider directly.

# M. Implementation Order

1. Preserve this audit as the baseline and freeze current contracts, formulas, fixtures, source precedence, selection proof, market mappings, book behavior, and database counts.
2. Add exhaustive provider contract tests for all market rows, periods, sides, books, response shapes, retries, missing fields, and unsupported candidates.
3. Add property tests for row-order invariance, explicit-main ranking, canonical odd proof, alternate rejection, ambiguity rejection, parser identity, database identity, and conflict handling.
4. Correct refresh freshness and atomicity semantics behind tests, including zero accepted rows and separate admin upload writes.
5. Define canonical event/market/offer/price/run contracts without changing consumer behavior.
6. Implement quota admission and reconciliation in dry-run/shadow mode; enforce the 1,800 internal ceiling and 700 headroom.
7. Add snapshot/run/current-publication storage and retention; verify point-in-time lookup and rollback.
8. Dual-write accepted runs and compare current-table parity, requested/returned/stored/displayed book coverage, failure preservation, and active-window behavior.
9. Shadow consensus, best-line, discrepancy, stale, movement, and source-precedence calculations using the verified 0.6 line / 0.4 price weighting and 0.7 stale penalty.
10. Verify parlay standard pricing, SGP estimation/direct quote precedence, exact-line matching, missing-leg behavior, projection/scoring, ADP resolution, Draft Profile context, weekly isolation, and premium access end to end.
11. Add mounted frontend route/state tests covering entitlement loading, board loading/error/empty/stale, event-prop loading/error/empty, discrepancy loading/error/empty, polling cancellation, and no browser provider calls.
12. Feature-flag current-state reads to the new publication pointer with immediate rollback to existing tables and cached last-known-good data.
13. Retain internal season data required by fantasy and Draft Profile consumers while retiring only unreachable Season Long presentation after import-graph and dependency verification.
14. Add alternates, line movement, price movement, biggest movers, book discrepancies, arbitrage, middles, and other OddsJam-lite capabilities one independently tested feature at a time.
15. Decommission current-only legacy paths only after a full production observation period proves quota safety, historical retrieval, API parity, refresh-failure preservation, parlay correctness, discrepancy parity, projection parity, Draft Profile behavior, and premium gating.

**Final conclusion:** the current implementation is a weekly, event-level, fail-closed system with cached fallback and no historical offer-price snapshots. The appropriate redesign is additive, snapshot-oriented, quota-bounded, atomic, and compatibility-first. This audit makes no implementation, database, schema, migration, provider, scheduler, secret, or frontend change.