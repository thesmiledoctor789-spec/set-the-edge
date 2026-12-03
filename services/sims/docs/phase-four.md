# Phase four: diagnostics, odds history, and probabilities

## Commands

```bash
python -m src.backtest       # Refresh evaluation and residual calibration first
python -m src.odds_pull      # Exactly one fresh combined markets request
python run_weekly.py         # Reuse a fresh snapshot; otherwise refresh once
python -m src.grade_log      # Grade completed logs; no odds request
```

Set `ODDS_API_KEY` through project Secrets. Runtime code reads it; no key,
credential-bearing URL, response body, or raw HTTP exception is logged.
Provider reference: https://the-odds-api.com/liveapi/guides/v4/#get-odds

## Model cleanup and targeted diagnostic

Only `home_qb_delta` and `away_qb_delta` are model predictors. The redundant
difference is retained only as an audit column. Ridge penalties depend on the
feature representation, so removing redundancy need not leave predictions
exactly unchanged. The backtest reports exact before/after MAE; it does not tune
on the holdout to hide a regression.

The 2023–2026 held-out forecasting years are split using **strictly greater
than** `QB_CHANGE_THRESHOLD = 0.05` on either absolute home/away QB delta.
Each group compares the no-QB and QB-enhanced models on the same games, plus
market MAE, for margin and total. Market sample counts are explicit.

The no-QB baseline is distinct from the three-feature cleanup reference.
The existing phase-three predictions are preserved once as
`backtest_predictions_before_cleanup.csv`.

## Pulls, quota, and matching

Each standalone pull requests NFL `regions=us`, `markets=spreads,totals`,
American prices, and upcoming events only. No sports-list, per-game, extra
region, or historical-odds requests are made. There are no automatic retries.
Two markets in one region normally cost **two usage credits** despite being
one HTTP request.

`x-requests-remaining` is printed and saved after every response.
`ODDS_MIN_REQUESTS_REMAINING = 10` blocks further requests when known quota
is low. If a successful pull crosses that threshold, the snapshot is saved
and the command stops clearly. Missing quota headers also stop the command.
After replenishing/resetting quota, explicitly run:

```bash
python -m src.odds_pull --recheck-quota
```

This permits one new request, not a retry loop or automatic quota bypass.

Full team names map to nflverse abbreviations. Both teams and kickoff must
identify a unique schedule game within `ODDS_MATCH_TOLERANCE_HOURS = 3`.
Unmatched games are printed and retained with missing game IDs, never silently
assigned to another game. Missing markets remain missing. Future-dated quote
updates are explicitly excluded.

`src/odds.py` stores normalized game/book quotes in
`data/odds/snapshots.parquet`. Every row includes pull ID/time, event/game IDs,
kickoff, book, both raw handicaps/prices, total and over/under prices, and
available market-update timestamps. Quotes are logically append-only: a file
lock protects writing old rows plus new rows to an atomic parquet replacement.
Old observations are not corrected, deduplicated, or removed.

`data/odds/pulls.jsonl` is an append-only summary history including remaining
quota, matched games, books, unmatched games, and successful empty pulls.
This is local file history; back it up with the prediction log.

## Opening, current, consensus, and best numbers

`src/odds_history.py` derives each market separately:

- **Opening** is the median across books in the earliest valid snapshot **we
  observed**. It is not necessarily the sportsbook's true original opener.
- **Current/consensus** is the median across books at the most recent valid
  observation. Books from different pull times are not mixed in that median.
- **Best home/away handicap** is the largest bettor-facing number on that side.
  Best over uses the smallest total; best under uses the largest. Ties favor
  better American prices. Book and price are saved.

Raw handicaps retain bookmaker signs. Projection/log lines use the model's
home-positive convention: `spread_line = -home_handicap`. Positive means
home favored. `best_*_number` spread columns retain raw bettor-facing signs.

Weekly projections refresh only when the latest successful pull exceeds
`ODDS_MAX_AGE_HOURS = 6`. Fresh pulls cost no further request. Explicit
historical-week runs do not fetch today's odds for past games. Missing odds
produce explicit N/A comparisons/probabilities, not invented opening lines
or silently substituted nflverse consensus.

Collection starts now. Pull when early lines appear and again shortly before
kickoff to measure prospective early-to-close performance. No scheduler was
added. Without a near-kickoff pull, the last observed pregame line can be old;
it must not be described as an exact sportsbook closing quote.

## Residual standard deviations and cover probabilities

`src/calibration.py` fits sample SDs (`ddof=1`) of actual-minus-model errors
from genuine walk-forward predictions in seasons strictly before the target
forecast season. **2026 uses 2019–2025 residuals, never 2026 results.**
Counts, residual means, cutoff years, model version, and settings signatures
are stored. Stale calibration artifacts are rejected. Historical probabilities
start in 2020 because residual evaluation history starts in 2019.

For model margin M, home-positive line L and margin SD s:

`P(home covers) = NormalCDF((M - L) / s)`

Away cover is the complement. Substituting total quantities gives over
probability; under is its complement. Both opening and consensus probabilities
and model-minus-line differences are saved.

These are continuous-normal approximations centered on model forecasts,
not odds-implied probabilities, empirical probability calibration, or evidence
of positive expected value. They omit discrete push probability and
matchup-dependent variance.

## Logging and grading

New rows log consensus lines plus the actual observation time used. Separate
spread/total timestamps support partially missing markets; the combined time
is the latest of those observations. Original phase-three fields remain
verbatim, with a byte-for-byte backup before additive schema migration.

`src/grade_log.py` selects the last own-data snapshot **strictly before
scheduled kickoff**, separately per market, falling back to nflverse only if
that market has no valid observation. At-kickoff and in-play quotes are excluded.
Final source and observation time are recorded.

CLV is `sign(model - logged_line) * (final_line - logged_line)`.
Average signed CLV includes unchanged selected rows (zero). The report shows
moved-toward rates among all valid selected rows and among changed-line rows,
with each denominator labeled. Missing lines, no-picks, pending and
retrospective rows are excluded. Repeated logs of a game are not independent.

## Additional output files

All relative to `data/processed/`:

| File | Contents |
|---|---|
| `qb_cleanup_comparison.csv` | Phase-three versus cleaned-up model MAE, matched games |
| `qb_change_diagnostic.csv` | Holdout QB-change/no-change group MAE before/after QB layer |
| `residual_calibration.csv` | Forecast-season residual SDs and provenance |
| `projections_week_N.csv` | Model scores, QBs, opening/current consensus, best numbers/prices/books, differences and probabilities |
