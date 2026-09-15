# Phase 5A — League Hub read layer

## Scope

The League Hub presents persisted league data, not analytics. It adds no database
tables, provider requests, scheduled jobs, market values, or ranking calculations.
Existing local imports, synchronization, account authorization, and standalone
tools remain in place.

## Read contract

`GET /api/leagues/:leagueId/overview` returns a coherent league view:

- Existing league detail, settings, access preference, and sync state.
- Stable fantasy teams and persisted standings.
- Persisted matchup groups and their explicit completion states.
- The latest accepted roster composition for each team, its player identities,
  and actual ordered starting slots.
- The latest observed week from an accepted synchronization.

The route requires Clerk authentication and existing league membership.
The server reads on one connection in a read-only repeatable-read transaction.
No browser-supplied account identity is accepted.

The generated client and an account-scoped frontend query provide the shared
entry point for Hub sections. Sync and team selection invalidate this view.
The selected team remains an unverified preference, not proof of ownership.

## Data interpretation

- Provider ranks are displayed only when actually present in stored data.
  Table position is not an official rank.
- Scores use commissioner overrides when supplied, including an override of
  zero. Neither a score nor an earlier week proves that a matchup is complete.
- The observed week describes persisted coverage, not a fresh NFL-state lookup.
- Missing or unknown information remains missing or unknown. Unknown player
  identities retain their provider IDs and available display metadata.
- Starting slots come from persisted slot rows. Unassigned players are not
  assigned fantasy positions by the view.
- Partial synchronization may accept valid data. Failed synchronization does
  not replace accepted data, and its failed week does not advance read coverage.

## Hub presentation

The Overview prioritizes the selected team, observed-week matchup, standings,
roster preview, settings, and recent matches on mobile. Matchups and Rosters are
lightweight tabs over the same account-scoped overview response.

An older matchup is not substituted for a missing observed-week matchup. Recent
matches retain explicit completion labels; unknown completion never produces a
win/loss result. The next available persisted matchup does not require the
selected team's current-week row to exist.

Standings include PF/PA even when official ranks are unavailable. Settings show
persisted normalized fields, original starting-slot labels, and retained scoring
rules, including nested TE reception bonuses when supplied. Local imports have
no inactive or provider-inapplicable synchronization controls.

## Roster recency and standings refresh

Roster snapshots deduplicate repeated compositions. A composition can return
after another lineup was used in the same week, so the first capture timestamp
alone cannot identify the current roster. Successful synchronization refreshes
the existing snapshot's `updated_at`; its original `captured_at` and content are
preserved. The read layer orders by last accepted observation, then first capture
and stable ID.

Roster deduplication also must not skip standings persistence. Records and points
can change while roster composition stays unchanged. Both behaviors have
targeted regression coverage.

Sleeper points totals use a whole-number field plus its fractional hundredths
field: for example, `fpts: 1617` and `fpts_decimal: 78` mean 1617.78.
Points Against uses `fpts_against` and `fpts_against_decimal`, never potential
points (`ppts`). The read layer can interpret retained provider settings for
older accepted rows without rewriting stored history or adding a migration.
See the [official roster example](https://docs.sleeper.com/#getting-rosters-in-a-league).

## Limitations

Availability depends on what earlier imports and synchronization persisted.
The read layer cannot manufacture missing official ranks, lifecycle markers,
future opponents, player identities, or starting slots. It does not reconcile
canonical players or infer final results from calendar dates.

Power Rankings, Trades, and Waivers remain explicitly Coming Soon.