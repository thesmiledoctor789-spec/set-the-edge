# Official weekly picks — Part 1

## Start and separation

The official record starts at **2026 week 8**. Earlier seasons/weeks cannot be
backfilled as official picks. The immutable file is
`data/logs/official_picks.csv`, separate from `data/logs/predictions.csv`.
Existing prediction logging and grading still work unchanged.

No bet card, EV, paper trading, opener backfill, UI, or player-stat layer is
added. Team simulation is Part 2 and must follow verification of Part 1 and QB
review.

## Preview and confirm QBs

```bash
python -m src.lock_picks --season 2026 --week 8 --preview
```

This refreshes public nflverse schedule/PBP inputs, prints all team/QB assumptions
for the unlocked games, and saves
`data/processed/qb_assumptions_2026_week_8.csv`. It never calls the Odds API or
writes official picks.

If earlier-week games are not final or their PBP is missing, the preview is
explicitly **provisional**. It uses the most-dropbacks QB from each team's latest
completed earlier game, plus explicit overrides. It does not write future-week
ratings or pretend an earlier-week snapshot is the target week's snapshot.
Provisional assumptions must be rechecked once prior games finish.

Correct starters in `data/overrides/qb_overrides.csv`:

```csv
season,week,team,qb_name
```

Then rerun the preview. Overrides apply only to that season/week/team, and
unseen QB names receive the learned replacement estimate rather than an
invented player rating.

## Lock every game

```bash
python -m src.lock_picks --season 2026 --week 8
```

The command refuses to continue until prior-week results and PBP are available.
It uses exact pre-week team/QB snapshots and margin/total models fitted only to
earlier seasons. It prints the QB assumptions and requires typing `LOCK`.
Any other response or EOF stops **before** a paid odds request.

After a previously reviewed table, noninteractive callers can use:

```bash
python -m src.lock_picks --season 2026 --week 8 --confirm-qbs REVIEWED_TABLE_TOKEN
```

The token fingerprints game IDs, season/week, teams, QB identities/sources, and
kickoffs. It is not a secret or authentication credential. Changed assumptions
invalidate it. If the overrides file changes during review, the command stops
and requires a new projection/review rather than locking the old assumptions.

After confirmation, one fresh US spreads+totals board costs approximately
**2 credits** under the live API pricing. The existing shared live/historical
quota guard now reserves the expected two-credit charge **plus ten credits**
before requesting. No extra regions, historical calls, or per-game calls occur.

Only quotes from this specific fresh pull may supply lock consensus. Missing
either market for any unlocked game fails the entire batch; no stale-cache,
nflverse-line, or zero-line substitution is allowed.

The lock timestamp is after the network response. Every game is checked again
immediately before the atomic write. At/after kickoff, completed games, and
unknown kickoffs are refused. In particular, **Thursday must be locked before
Thursday kickoff**.

Each new row stores lock ID/time, season/week/game, teams, kickoff, assumed QBs
and their sources, model margin/total/version, consensus lines, pull ID/time,
ATS team and handicap, O/U direction and total, and signed model edges.
Positive spread means home favored internally; the displayed ATS pick uses the
actual team's betting handicap. Zero edge is a `PASS`, not a forced selection.

Once a game is locked, reruns cannot overwrite its row. If every game is
already locked, no odds request is made. Concurrent CLI runs are serialized
across the fresh pull and write; duplicate official rows are prevented by a
second file lock and an atomic batch append preserving the original bytes.
Already locked Thursday games are skipped when locking remaining future games.
No grades are written back into this file.

## Record

### Locking in waves

```bash
python -m src.lock_picks --season 2026 --week 8 --window thursday
python -m src.lock_picks --season 2026 --week 8 --window sunday
python -m src.lock_picks --season 2026 --week 8 --window monday
# Select either team's abbreviation or the exact game ID:
python -m src.lock_picks --season 2026 --week 8 --games CAR,2026_08_PHI_WAS
```

Windows use kickoff day in Eastern Time. `--games` and `--window` can be
combined (intersection). Without either, select all unlocked, unstarted games.
Previously locked rows are never overwritten; started games are skipped before
confirmation. Games outside the selected wave remain unlocked. Only that wave's
QB assumptions are shown for confirmation. Add `--preview` for a no-spend preview.

The prior-week final-score/PBP gate applies to **every** wave, including Thursday.
It does not require Sunday's games to be locked with Thursday.

For **2026 week 8**, BAL and ATL remain on explicit QB review holds. A default
run skips their games; selecting one explicitly refuses before spending.
Confirm the chosen starter in `data/overrides/qb_overrides.csv` to clear that
team's hold (including an explicit same-starter entry for ATL if appropriate).
No Lamar Jackson override has been entered on the user's behalf.

`python -m src.watch_week8` checks public schedule data every ten minutes for up
to 48 hours, refreshing PBP once prior-week finals appear. Once complete, it
rebuilds the Week 8 QB preview (including DAL/PHI) and team simulation. This
background process requires the workspace to remain running; it never locks
picks or requests paid odds. Restart it if the workspace stops.

### Read-only grading and pending locks

```bash
python -m src.pick_record --season 2026
```

This refreshes the public schedule, makes **no Odds API request**, and prints:

- ATS and O/U W–L–P by week and season to date.
- The same locked selections graded against the final line, never new sides
  chosen by comparing the model with the later line.
- Season records by absolute edge: `[0,1)`, `[1,2)`, `[2,3)`, `[3,+inf)`.
- Pending, excluded, no-pick and missing-final-line counts.
- Unlocked, not-started games in the current official week with status
  `pending lock`, including held QB games.

Completed-game nflverse near-closing lines are preferred for final-line
comparison. If absent, the latest saved **strictly pre-kickoff** consensus is
used and explicitly labeled `last_saved_pre_kickoff`, not asserted to be the
true final market quote. Missing final markets stay ungraded for comparison.
Both sources and saved-quote timestamps are available in the read-only grading
table. The official line-at-lock results do not require a final quote.

Final schedule timing is checked again to exclude invalid retrospective locks
if a game was moved earlier after locking. Picks remain unchanged even in
that case; no replacement selection is promoted.
