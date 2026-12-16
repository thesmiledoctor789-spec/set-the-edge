# Grading and Leans

## Full model record

- **Locked:** original lock side and number, unchanged. The immutable pick payload
  and official CSV schema are not modified.
- **Unlocked (Week 8 onward):** select the final database save strictly before
  kickoff, ignoring the user-controlled simulation timestamp. For spread and
  total independently, select the final captured consensus strictly before
  kickoff if its pull was at or after that save. Otherwise retain the explicit
  sim-time consensus and flag the fallback. Never use manual comparison lines.
- **Retro (Weeks 1–7):** retain the original Tuesday snapshot and its disclosed
  historical fallback, without borrowing later quotes.

`ledger_graded_games` contains recomputable derived per-game evidence: selected
side/number, original save time, each market's line time, source and fallback
flag. Authenticated boards, game views, score refresh and Record recompute it.
It is not an official pick log.

Completed cards explicitly separate **Graded** picks/results from latest model
and market comparisons. Sub-0.5-point edges remain in the full model record;
the edge-size breakdown labels them **No edge**.

## Leans

Separate from the full model/Locked record. A lean's side is selected by the
model vs captured consensus; its number is the best available number for that
side in that same pull. The strongest eligible book price breaks number ties.
Spread/total tags: No lean below 0.5 points, Slight 0.5–<1.5, Lean 1.5–<3,
Strong 3+. Leans are recomputed when saved simulations or lines change.

The final pre-kickoff simulation and final pre-kickoff captured market evidence
determine the derived lean record, not post-kickoff saves or current lines.
If no pull follows the last save, the sim-time consensus fallback is explicitly
labeled; a missing best-book quote is not invented. Grade evidence is stored in
`ledger_lean_grades`, separately from official/model grades.

New simulations retain exact empirical counts of the **existing** team
margin/total and player-stat draws. Capturing them makes no new RNG calls,
changes no math, and changes no fitted parameters or CSV columns. Historical
saves did not retain these distributions: show probability unavailable rather
than extrapolating from means/quantiles or backfilling hindsight simulations.

## Player props

Manual two-sided quotes are available on a pre-kickoff game page, with rostered
player, stat, line, Over/Under American prices and book. Every saved quote is
append-only. Four stats: passing yards, rushing yards, receiving yards,
receptions. Name matching for API quotes is exact after the existing name
normalization; ambiguous/missing roster matches are skipped.

Use the existing empirical player draws. Rank by push-adjusted sim probability
minus paired, de-vigged market probability. Show only edges of at least five
percentage points and at most five distinct player/stat leans. Display raw win
probability, not push-adjusted probability. Tags: Slight 5–<10 probability
points, Lean 10–<15, Strong 15+. The Record page's **Refresh Player Prop Results**
loads nflverse player stats into a durable results cache. Missing players/stats
remain pending, never assumed zero; ties at an integer line are pushes.

### API collection

On by default (`MARKET_PLAYER_PROPS_ENABLED=false` turns it off). Every
publishing stage (Initial, News / Re-run now, admin re-sims, Final, game day)
pulls the game's props right before it publishes. Stage pulls for different
games run back to back; the same game is never pulled twice within five
minutes. The manual **Update Player Props** button keeps the five-minute guard.

The Odds API event odds endpoint requests the 15 prop markets listed in
`src/simlab_prop_market.py` (yards, receptions, attempts, TD scorers and
combos) for one US region. The documented cost is
returned unique markets × regions: **up to fifteen credits per game per pull**.
The response `x-requests-last` and remaining quota are recorded.

The collector shares the market advisory lock and persisted five-minute
attempt guard, checks quota with the free `/sports` request, fails closed on
unknown quota, and refuses below `max(40, MARKET_MIN_CREDITS)`. Paid failures
retain billed quota and import no partial props. No paid prop pull is needed
to use manual lines.

## Weather

Open-Meteo's live hourly window cannot reconstruct yesterday's kickoff.
Past games now skip the live request and use a clean neutral-weather fallback;
the UI no longer prints exception class names. Stadium metadata lookup is
inside the per-game fallback boundary so one bad forecast/metadata result does
not abort the rest of the board. No weather coefficients were changed.

## Publishing

Apply `migrations/005_grading_leans.sql` to development; publishing carries the
additive schema to production. Do not overwrite production data with a
workspace database. There is no startup DDL. After publishing, opening Games
or Record recomputes the derived grades from that site's own evidence.
Publishing does not create missing historical book lines or distributions.
