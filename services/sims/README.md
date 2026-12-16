# NFL projections — fitted models, odds history, and official picks

> **Current operating model:** see [docs/core.md](docs/core.md). Sims publish on their own; there is no review, lock or shadow track. Sections below that describe those are historical.


## Sunday Ledger simlab (Phase 10a)

The workspace remains the **only place to refresh sources and fit models**. The
password-protected Streamlit site uses a frozen model bundle from private App
Storage and stores saved QB/player/weather inputs, scenarios, simulations and
append-only official picks in Replit PostgreSQL. No deployed server-side local
file is the canonical store. A 12-hour signed-in Streamlit session is required.

One-time development setup: apply `migrations/001_simlab.sql` to the development
Postgres database only, then run `python -m src.simlab_store` to import any
existing CSV rows, with an exact row/value count printed for each source.
**Do not apply DDL on the deployed server**: Replit Publish propagates the dev
schema to production. If production has not previously had a database, choose
the option to populate it from development while publishing; the development
database includes a schema metadata row even with zero picks. Confirm triggers
on `ledger_picks` are present: locks refuse to run without them. Never overwrite
production data from development after users have saved inputs or picks there.

After each workspace pipeline refresh and model rebuild, publish a new bundle:

```bash
python run_weekly.py
python -m src.publish_model --season 2026 --week 8
```

The `--season`/`--week` flags can be omitted to use the latest workspace
simulation run. Uploads are content-addressed and a manifest switches
atomically to the complete new bundle. Refreshing data **does not require
republishing the code**: in the site sidebar click **Load Latest Model Bundle**.
The older `python -m src.publish` display snapshot is not the simlab model
bundle. No paid odds call occurs while publishing or simulating. **Lock Pick**
after quarterback review makes exactly one fresh, quota-checked Odds API call;
its manual comparison line is never substituted for that market line.

On the Game page, mark a starter **In** explicitly if the current injury feed
still lists him as Out. A QB selection alone does not erase an injury report.
BAL/ATL review holds require a persisted starter override before locking.
If prior-week scores/PBP/player statistics or exact as-of-week ratings are
incomplete, the bundle reports the blocker and refuses inference and locking.
On the site, Run Sim performs one 10,000-draw baseline per unstarted game and
shows actual timings. A later game-specific scenario compares against the
saved baseline. Use Reset To Default to restore that baseline's inputs.

## Simlab weather and three-tier records

`migrations/002_simulation_history.sql` is a development-only schema migration;
Publish propagates the schema to production. It adds simulation observations
without modifying official picks. Each new saved simulation archives its
server-side save time and the saved consensus quote, independently of the
editable current-game view and any manual comparison line.

```bash
python -m src.simlab_weather_report  # Kickoff forecasts, roof audit, new baselines
python -m src.simlab_backfill        # Resumable 2026 Weeks 1–7, no paid odds calls
python -m src.simlab_archive         # Publish the Retro data copy to private storage
```

The weather report preserves the original before-total across retries.
Kickoff forecasts include outside temperature, wind and precipitation chance
even at indoor stadiums. Roof classes come from nflverse records for the same
stadium; retractable defaults closed. Closed/dome inputs use the existing
indoor temperature and zero wind, while opening the roof restores the outside
forecast. No precipitation coefficient or new fitted parameter is introduced.

Games and Record have independent season/week selectors. Past games are
read-only. Records choose exactly one tier per game: official **Locked** picks
take precedence; Week 8+ **Unlocked** games use the last database save strictly
before kickoff and its consensus quote; Weeks 1–7 are labeled **Retro**.
Grading never substitutes a manually entered comparison line or a later save.
Missing market provenance is excluded, not borrowed from another observation.

Retro team simulations use the existing frozen 2026 models, exact as-of-week
ratings, the pre-week last-game QB rule, earlier-week injury/reserve status
only, and no target-game zero-snap absence proxy. No hindsight starters or
observed game-day weather are used. In the absence of archived forecasts,
outdoor retro weather is explicitly neutral; player projections are not
reconstructed. Tuesday historical consensus is preferred independently for
spread/total; nflverse fallbacks are flagged per market. All runs have 10,000
draws and retain their original model version and provenance.

Development and production databases are separate. After publishing the new
schema/code, use **Record → Workspace Retro Archive → Load Retro Results**
to import the published backfill into production. This idempotent DML action
does not replace live overrides or write official picks. Run **Run Sim — Full
Week** on the published site to refresh its live baselines using its own saved
inputs and the new kickoff forecasts. Never overwrite the production database
with development data once live state exists.

## Player projections

Phase 7 adds as-of player usage, role-adjusted opponent defense, availability
overrides and conditional player allocations within the team draws. Official
pick locking is unchanged.

```bash
python -m src.player_data
python -m src.player_tuning                  # Tune only on 2022–2023
python -m src.home_field_compare
python -m src.home_bias_diagnostics          # Identical-game residual/tie audit
python -m src.player_validate
python -m src.simulate --season 2026 --week 8
python -m src.player_project --season 2026 --week 8
```

The weekly runner now prints the top players after its team simulation.
Week 8 player output waits for complete Week 7 **player totals as well as
finals/PBP**. The existing watcher will also produce the player table and a
one-game sample once those sources are complete.
See [player methodology, limitations and outputs](docs/player-projections.md).
The [Phase 7 fix-round protocol](docs/player-fix-round.md) documents pre-game
selection, finer depth priors, QB exits and training-only dispersion calibration.

## Team-level game simulation

```bash
python -m src.simulate --season 2026 --week 8
```

Fits prior-season-only team-stat models, bootstraps paired opponent residuals,
and saves 10,000 raw draws per upcoming game plus score/probability/stat
summaries and 2023–2026 validation tables. `run_weekly.py` prints the simulation
summary too. Player projections extend these draws; no web UI is added.
See [simulation methodology and outputs](docs/team-simulation.md).
Week 8 forecasts wait for complete Week 7 finals/PBP; `python -m src.watch_week8`
automatically rechecks the sources and rebuilds QB assumptions/simulations.

Official locks support `--window thursday|sunday|monday` and
`--games TEAM,game_id`. See [wave locking and QB review holds](docs/official-picks.md).

## Official weekly picks — current direction

The official record begins **2026 week 8** and is separate from the existing
prediction log. See [official pick locking and records](docs/official-picks.md).

```bash
python -m src.lock_picks --season 2026 --week 8 --preview
python -m src.lock_picks --season 2026 --week 8
python -m src.pick_record --season 2026
```

The first command is a **no-spend QB preview**, not a lock. The lock command
requires complete prior-week results/PBP, prints the assumed QBs, pauses for
confirmation, then fetches one fresh odds board. Thursday must be locked before
kickoff. Existing official picks cannot be replaced, and grading never changes
them. Bet-card, EV, paper-trading, and additional opener-backfill work are out of
the current scope. Team simulation is a separate second stage after pick-record
verification and QB review; no simulation implementation is included yet.

Python data pipeline, opponent-adjusted team ratings, fitted game regressions,
QB adjustments, prediction logging, and walk-forward evaluation.
Includes US-region NFL spreads/totals history from The Odds API.
No web UI or player-stat projections.

See [phase-four odds and calibration details](docs/phase-four.md) for quota
protection, opening/current/best numbers, residual probabilities, CLV, and outputs.
See [phase-five historical early-line evaluation](docs/phase-five.md) for
cost-gated backfill, fair pre-week QB forecasts, line movement, and first/last bet records.

## Run

Python 3.13+; dependencies are declared in `pyproject.toml` and locked in
`uv.lock`. In this Replit environment they are already installed.

```bash
uv sync
python run_weekly.py
python run_weekly.py --season 2024 --week 10
python -m src.backtest
python -m src.grade_log
python -m src.odds_pull
python -m src.odds_history    # Historical plan only: NO paid request
python -m src.backtest_early  # Saved historical odds only: NO API request
python -m pytest -q
```

`run_weekly.py` loads all seasons from 2016 through the current NFL season
(2026 now). Past-season parquet files are reused indefinitely; only the current
season is re-downloaded on each run. Missing historical caches are downloaded
once. Files are replaced atomically, and a failed refresh raises an error
instead of quietly using stale data. Raw data is excluded from Git/deployment.

## Files

| Path | Purpose |
| --- | --- |
| `src/config.py` | All adjustable model constants, season range, paths, team aliases |
| `src/data_loader.py` | nflreadpy PBP, schedules, weekly game-level player snap counts; full parquet caches; row-count checks |
| `src/ratings.py` | Play filters, strict pre-week cutoff, recency weights, three ridge fits, descriptive rates, ratings CSV |
| `src/ratings_cache.py` | Incremental as-of-week snapshots, 2017 through the current regular-season week |
| `src/features.py` | Exact season/week/team joins, game covariates, targets, eligibility flags |
| `src/game_model.py` | Separate standardized ridge margin/total models; train only on earlier seasons |
| `src/backtest.py` | Validation-only tuning, walk-forward predictions, MAE, ATS and over/under records |
| `src/qb_ratings.py` | Persistent-skill QB ridge effects, learned replacement pool, team-QB baselines |
| `src/qb_cache.py` | Incremental parameter-checked QB/team-context snapshots |
| `src/qb_features.py` | Completed-game starters, upcoming assumptions, name overrides, QB deltas |
| `src/market_diagnostic.py` | Holdout-only residual correlation, OLS coefficient/SE, Wilson intervals |
| `src/prediction_log.py` | Locked, append-only forecast records; original fields never rewritten |
| `src/grade_log.py` | Result filling, logged records, and signed closing-line movement |
| `src/project_games.py` | Fitted team scores, margin, total, schedule spread/total comparisons |
| `run_weekly.py` | End-to-end orchestration and printed summaries |
| `tests/` | Offline tests of leakage, filters, regressions, caches, and projections |
| `data/raw/{pbp,schedules,snap_counts}_YEAR.parquet` | Full source datasets, one file per type/season |
| `data/processed/team_ratings.csv` | Current ratings, all 32 teams, with season and as-of-week metadata |
| `data/processed/projections_week_X.csv` | Remaining unplayed games in week X |
| `data/processed/ratings_cache.parquet` | All weekly team snapshots in one parameter-checked parquet |
| `data/processed/game_features.parquet` | One row for every regular-season scheduled game from 2017 onward |
| `data/processed/tuning_results.csv` | The 12 validation-only hyperparameter comparisons |
| `data/processed/backtest_summary.csv` | All season/bucket MAEs and records, including overall |
| `data/processed/backtest_predictions.csv` | Auditable per-game predictions, market lines, targets, training-year ceiling |
| `data/processed/backtest_run.json` | Locked parameters, runtime, evaluation counts, data-gap notes |
| `data/processed/qb_ratings_cache.parquet` | QB effects and team-QB contexts in one weekly snapshot cache |
| `data/processed/qb_ratings_current.csv` | Current QB effects, sample sizes, and replacement/pooling flags |
| `data/processed/qb_backtest_comparison.csv` | Matched-game before/after QB-layer MAE |
| `data/processed/backtest_predictions_before_qb.csv` | Recomputed no-QB baseline with unchanged phase-two settings |
| `data/processed/market_diagnostic.csv` | Margin/total holdout residual diagnostics |
| `data/processed/qb_feature_coefficients.csv` | QB delta coefficients by target and forecast season |
| `data/overrides/qb_overrides.csv` | Optional upcoming starter overrides (empty header-only file initially) |
| `data/logs/predictions.csv` | All runs' immutable forecast fields and separately updated grading fields |

Full raw datasets stay in Polars. Only the necessary PBP columns from the target
and previous season are converted to pandas for modeling. Snap counts are
cached for later phases but are **not** model predictors.

## Ratings and time cutoff

```python
from src.ratings import get_ratings

ratings = get_ratings(2026, 7)
# Only 2026 weeks 1–6 and the 2025 season may contribute.
# This function returns a table; it doesn't overwrite the current ratings file.
```

The cutoff applies before any filtering, fitting, weights, or descriptive
statistics. No target-week plays are used, even if some games in that week
have finished. Previous-season data can include postseason games. Earlier
seasons are cached for backtests but do not enter the current fit.
2016 week 1 has no permitted training history and raises an explicit error;
2016 later weeks use only earlier 2016 games, since 2015 is outside the requested
cache range. Missing source/schema data fails explicitly rather than being
replaced with simulated data or a different season.

Each ridge fit estimates:

```
EPA = intercept + offense[team] + defense[opponent] + home_indicator * home_effect
```

All team indicators are retained with an unpenalized intercept. Ridge resolves
the redundant indicators and centers their coefficients around zero. Offense
higher is better; defense **lower is better**; net = offense minus defense.
Separate fits produce overall, pass, and rush ratings (EPA per qualifying play).
The home indicator is 1 for a home offense at a non-neutral venue, otherwise 0.
The fitted EPA home effect is a control in the ratings regression. The separate
game model learns its own intercept and neutral-site effect; the old fixed
1.5-point projection adjustment is no longer used.

Play selection:
- `play_type` is `pass` or `run`; nflverse's nullified penalty plays have
  `play_type="no_play"` and are removed. Kneels and spikes are also removed.
  Sacks retain nflverse's pass classification.
- EPA must be finite, and team/game identifiers must be present.
- In Q4, keep home win probabilities from 0.05 through 0.95 inclusive.
  Missing Q4 probability is excluded conservatively; other quarters, including
  overtime, are not garbage-time filtered.
- Team aliases merge relocated franchises (SD/LAC, OAK/LV, STL/LA).

Weights:
- Exponential week decay: `2 ** (-age_weeks / RECENCY_HALF_LIFE_WEEKS)`.
- Target week minus one has age zero; bye weeks still age.
- Last season's latest observed football week is immediately before current
  week 1; the offseason gap is intentionally skipped.
- All previous-season weights receive a further multiplier of `0.3`.
- The selected half-life and alpha are locked in `src/config.py` and printed
  by the weekly runner. Weights are **not normalized**, so fewer weighted plays
  naturally mean more shrinkage early in a season.
- Validation selected a **10-week half-life and ratings alpha of 1,000**.
  This is separate from the game-regression alpha of 100.

The descriptive statistics use the same eligible plays and weights:
- `success_rate`: share with EPA > 0.
- `neutral_pass_rate`: pass share on downs 1–2, home WP 0.2–0.8 inclusive,
  with more than 120 seconds remaining in the half. This removes the final
  two minutes of each half.
- `plays_per_game`: weighted qualifying offensive plays divided by weighted
  team-games. It is not total raw snaps; excluded plays are not counted.
- Sample counts show the available history. Unobserved teams have ridge effects
  shrunk to zero and missing descriptive rates, not invented statistics.

This is a **play-week cutoff**, not a historical data-vintage archive: later
nflverse statistical corrections can appear in cached past-season data.

## Projections and spread direction

The pipeline selects the minimum week having an unplayed game (missing home or
away final score), and projects only unplayed games in that week. A partially
completed week still uses ratings from **before the entire week**, not the
newly completed games. Completed pre-cutoff games must have source PBP before
ratings are published. Once a season is complete, final ratings are saved and
no new projections file is created. Supplying `--season` and `--week` instead
projects **all** regular-season games in that historical week, without using
their results. Future weeks beyond the current as-of week are rejected because
their complete pre-week ratings do not yet exist. Fitted projections start in
2018, since at least one earlier season is needed for model training.

```
projected_home_score = (projected_total + projected_margin) / 2
projected_away_score = (projected_total - projected_margin) / 2
spread_difference = projected_margin - vegas_spread
total_difference = projected_total - vegas_total
```

Margin and total are independent ridge regressions (`GAME_MODEL_ALPHA=100`).
Numeric values are median-imputed and standardized using **training data only**;
roof is one-hot encoded with unknown categories allowed. Weather missingness is
imputed, not filled from later games. Domes/closed roofs are set to 70°F and
zero wind, with an explicit dome flag. Team scores are not rounded or clipped,
so they preserve the fitted margin and total exactly.

**Both output spreads are home-positive margin equivalents:**
- Positive: home team favored.
- Negative: away team favored.

`vegas_spread` is the schedule's `spread_line` **without negation**. It is
opposite to the usual home-team handicap notation (e.g. a home handicap of
−3 corresponds to nflverse `spread_line=+3`). A positive difference means
the model is more favorable to the home team than the schedule's line.
Missing lines and differences stay blank in CSV and print as `N/A`.

## Walk-forward backtest and tuning

- For target season S, both models train on completed regular-season games in
  2017 through S−1 only. They do **not** retrain on earlier games within S.
- Weeks 1–2 are retained in the feature table with `early_week=True`, but are
  excluded from **all** training, tuning evaluation, and backtest evaluation.
- Only exact as-of-week ratings are joined. Future scheduled games are retained
  with missing ratings and `ratings_available=False`, never forward-filled.
- Neither market lines, scores, targets, IDs, nor future-season statistics are
  predictors. Divisional/rest/venue/roof/weather covariates are schedule inputs.
- The grid is half-life `{4,6,8,10}` × ratings alpha `{10,100,1000}`. Selection
  minimizes the mean of margin MAE and total MAE, pooled over validation games
  in 2019–2022, each predicted by a model trained on strictly earlier seasons.
  The game-regression alpha stays fixed at 100.
- **2019–2022 are validation years, not untouched test years.** Their reported
  scores reflect hyperparameter selection. **2023–2026 are holdouts** and are
  not consulted to choose parameters. No claim of fully prospective
  2019–2022 performance is made.
- Run `python -m src.backtest --tune` to reproduce the grid. It reports a choice
  but does not silently edit config. Explicitly update config before rebuilding
  the locked ratings cache and running `python -m src.backtest`.
- Only missing `(season, week)` cache pairs are computed on later runs. Existing
  snapshots are immutable. A parameter/signature mismatch raises an error;
  archive/remove `ratings_cache.parquet` before deliberately rebuilding it.
  Tuning uses separate disposable, parameter-specific files under
  `generated-artifacts/tuning/`, excluded from Git and deployment.

**Evaluation definitions**
- Each model/market MAE comparison uses the same completed games with a
  nonmissing market line. Per-game predictions retain games with missing lines.
- ATS: pick home when model margin > spread_line, otherwise pick away.
  Over/under: pick over when model total > total_line, otherwise under.
  Equal model/market values are **no-picks**, not pushes. A push is a selected
  game landing exactly on its market line. Win percentage excludes pushes
  and no-picks, with no invented win rate when there are no decisions.
- Disagreement buckets are `[0,1)`, `[1,2)`, `[2,3)`, `[3,5)`, `[5,infinity)`.
  ATS and O/U buckets are based on their respective absolute disagreements,
  so their game counts within the same displayed bucket may differ.
- Records are straight W–L–P, not profit/ROI calculations.
- **nflverse lines are near-closing lines, a hard benchmark. No adjustment is
  made for that.** These results do not imply those lines were available at
  the start of the game week.
- Historical schedule weather is the supplied game condition, not an archived
  forecast known at the start of the week. Together with revised historical
  PBP, this means the exercise is a play/week-cutoff backtest, not a fully
  archived point-in-time trading simulation.
- A canceled/uncompleted historical game is retained with missing targets and
  excluded, not scored as 0–0. Missing-target and missing-line counts are logged.
- Runtime in `backtest_run.json` includes ratings-cache preparation, feature
  construction, all season fits, prediction, evaluation, and CSV writes.
  It excludes upstream downloads and the separate validation grid search.

## QB layer

`get_qb_ratings(season, week)` applies a strict numeric season/week cutoff
before fitting or computing QB context. All available history from 2016 onward
may contribute; skill follows the same player ID across teams and seasons.
QB dropbacks include sacks and scrambles (`qb_dropback == 1`). Scrambles use
the rusher ID/name; other dropbacks use the passer ID/name. Unidentified
passers are explicitly assigned to replacement, never a separate graduate.

The regression is:

```
dropback EPA = intercept + QB effect + offense/supporting-cast effect
              + defense effect + home-field effect
```

- The fit uses phase-one play-quality and garbage-time filters.
- **QB half-life: 1.5 calendar seasons**, defined as `1.5 * 365.25` days.
  Calendar-day decay is measured to the earliest scheduled game date of the
  target week. There is no season-boundary reset or 0.3 previous-year multiplier
  on QB skill. The offseason ages observations normally.
- **QB ridge alpha: 100**, fixed in config, not tuned on holdouts.
- QBs with **fewer than 150 decayed weighted dropbacks** share one learned
  replacement column. At 150 they qualify for their own column. A rookie with
  no earlier plays receives the as-of replacement coefficient, not zero.
- All coefficients are penalized except the intercept. The supporting-cast
  control and ridge stabilize the correlated QB/team indicators; the QB
  coefficient is not a causal or fully separated talent estimate.
- Rankings list only graduated QBs. They can include inactive/retired players
  whose decayed samples still exceed 150; they are not an active-depth-chart list.
- Cache signatures cover QB settings and the team-window definition.
  Snapshots contain both QB rows and team-context rows, appended only for
  missing season/week pairs. Context rows have an explicitly missing pooling flag.

For each team, the baseline QB value is the dropback-weighted mean of the
**current as-of QB effects** of passers who generated that team's eligible
plays in the exact team-ratings window (current earlier weeks plus last season).
Those averaging weights use the locked **team** decay/previous-year discount,
not the longer QB skill decay.

```
qb_delta = starter_qb_rating - team_window_qb_average
qb_delta_difference = home_qb_delta - away_qb_delta
```

Only home delta and away delta are added to each game model;
starter ratings/names/IDs and context are retained for audit, not used as
additional predictors. Phase-two features, training rules, and alpha remain
unchanged. Phase four removes the redundant difference predictor; it remains
an audit column only. Removing a redundant column can change ridge's effective
penalty, so exact predictions need not be identical. Both standardized
coefficients and points per one EPA-unit delta are saved. Neither is a causal
talent effect.

### Upcoming starter assumptions and overrides

- Completed games use the schedule's home/away QB IDs (known starters).
- Upcoming games **do not use** schedule starter guesses. They default to the
  QB with the most **all-source dropbacks** in that team's most recent game
  before the target week. This leader count includes garbage-time dropbacks,
  even though those plays may be excluded from the efficiency fit.
- The heuristic is not confirmation of who will start. Every projection prints
  the assumed names and their sources.
- Add overrides to `data/overrides/qb_overrides.csv`, for example:

```csv
season,week,team,qb_name
2026,7,PHI,Jalen Hurts
```

The shipped file contains only the header; the example is **not applied**.
Overrides affect upcoming games only. Names resolve against pre-week known
full names and passer aliases. Ambiguous names/duplicate rows are errors.
An unseen name is explicitly labeled `override (unseen name: replacement)`;
check spelling, since a genuine rookie and a typo cannot be distinguished
without adding an external roster/depth-chart source.

## Market-information diagnostic and intervals

The diagnostic uses only completed evaluation games from **2023–2026**.
These seasons remain excluded from training their own forecasts and from
parameter tuning; they were already inspected in phase two, so they are not a
new, unseen research sample.

For both margin and total it reports:
1. Pearson correlation between `(prediction - line)` and `(actual - line)`,
   with a two-sided p-value.
2. OLS `actual ~ intercept + line + (prediction - line)`, with the coefficient,
   ordinary residual-variance standard error, p-value, and 95% CI of the last term.

The diagnostic regression is **not** used in the forecast model. A positive,
significant result would support incremental predictive information in this
sample, not prove profitability or causality. These are unadjusted,
game-level inferential statistics; repeated teams, multiple tests, and any
future model selection limit their interpretation.

Every ATS and O/U win percentage in `backtest_summary.csv` has a **95% Wilson
interval**, using wins and losses only (pushes/no-picks excluded). The same
interval convention is used for the prediction log.

## Prediction logging and grading

Each successful weekly run appends one row per projection to
`data/logs/predictions.csv`, including UTC timestamp, unique run ID, game ID,
season/week, assumed QB identities/sources, forecasts, opening and consensus
lines, residual SDs, and the observation timestamps used at that moment.
The additive phase-three migration preserves every original value and retains
an unchanged `predictions.phase3.csv` backup. Legacy lines remain labeled
`nflverse (legacy)`. A file lock prevents concurrent append/grade races.
Re-running a week creates another run record; it does not replace earlier rows.

Run:

```bash
python -m src.grade_log
```

The grader refreshes current-season schedules and fills only grading fields
(actual scores/results, final lines, W/L/P, and CLV) for completed games.
Original timestamps, forecasts, assumed QBs, and logged lines are preserved
verbatim. The write is atomic and locked. Regrading does not append duplicates.

The public schedule may not supply an explicit final-game status; completion
uses the same nonmissing home/away score convention as the pipeline.

`prospective` means the logging timestamp precedes scheduled kickoff, parsed
in America/New_York then converted to UTC. Historical `--season/--week` runs
are still logged but labeled retrospective and excluded from prospective
records/CLV. Missing kickoff times are conservatively excluded too.

Results are scored against the **logged** lines. Signed CLV is:

```
sign(model - logged_line) * (final_line - logged_line)
```

Final lines are the median from our own last observed snapshot strictly before
kickoff, separately for each market. Only if none exists does grading fall back
to nflverse's `spread_line`/`total_line`. The final source and timestamp are
recorded. At-kickoff and in-play pulls are excluded.

Positive means the final line moved in the model's selected direction; this
is directional CLV, not an assertion that an overshooting final line is closer
in absolute distance. The moved-toward rate counts only completed prospective
selected rows whose final line differs from the logged line. Average CLV and an
additional all-selected moved-toward rate also include unchanged lines (zero
CLV); both denominators are labeled. Missing lines, no-picks, pending games,
and retrospective runs do not create fake CLV observations.
The official bet record uses the **first appended row per game**, never a
later, more favorable rerun. The last valid pre-kickoff row is reported
separately, not counted as another bet. All original rows and row-level grades
remain in the file. Final schedule timing is used after reschedules without
rewriting the original forecast's logged kickoff.

Confirmed in nflverse's official schedules data dictionary:
- https://nflreadr.nflverse.com/articles/dictionary_schedules.html
- https://cran.r-project.org/web/packages/nflreadr/vignettes/dictionary_schedules.html

Upstream update timing and availability:
https://nflreadr.nflverse.com/articles/nflverse_data_schedule.html

If upstream files are unavailable, the pipeline prints each data gap and exits
nonzero without writing new ratings/projections. Already generated outputs
are not deleted; check their season/week metadata before using them after a
failed run.

## Phase 9 — Streamlit control panel in Replit

The **NFL control panel** Run workflow starts the existing Python project
directly; no JavaScript migration is required. To launch manually:

```bash
python -m src.admin_server
```

Open Replit's Preview. Dependencies are declared in `pyproject.toml`/`uv.lock`.
The app defaults to the current unfinished slate (Week 8 for the current
2026 official-pick scope). Select another season/week in the sidebar.

- **Week board:** every scheduled game, cached consensus/earliest-saved/best
  bookmaker quotes and timestamps, saved model projections and simulation
  probabilities, assumed QBs, BAL/ATL review holds, and locked/pending state.
  Model margin and consensus spread are **home-positive margin**; the
  separate home-handicap column is its negative. Best book numbers are raw
  handicaps. Cover probabilities retain the line from their simulation;
  they are not silently recomputed against newer quotes.
- **Game detail:** team-stat p10/median/p90, score total/margin histogram from
  real simulation draws, roster availability grouped by unit, fitted stat
  and reconciled score adjustments, player filters, and side-by-side
  offense/defense ratings, plays/game pace and neutral pass rate. The
  displayed rating snapshot's actual `ratings_as_of_week` is explicit:
  incomplete prior-week data may mean the latest snapshot is older.
  FTN blitz rates describe earlier-week covered dropbacks only. When FTN
  lacks a direct pressure field, pressure is explicitly labeled as the
  PBP hit-or-sack proxy on FTN-covered dropbacks, not a full pressure rate.
  These are displays, not model inputs.
- **Overrides:** roster-backed QB and player add/edit/delete forms write
  the existing CSVs atomically under a file lock. Only `in`/`out`, blank or
  elite/starter/backup tier, and finite nonnegative share multipliers are
  accepted. The explicit **Re-run game** button invokes existing model,
  simulation and player-allocation functions for that game only, showing
  before/after margin, total and player-yard medians. It never writes picks.
- **Lock picks:** review all unlocked games, a Thursday/Sunday/Monday wave,
  or specific games. The exact QB assumptions and holds appear before an
  explicit confirmation checkbox. Execution calls the original lock CLI,
  which repeats source-readiness, kickoff, QB-token, hold, concurrent-lock
  and no-overwrite checks. A newly confirmed lock can make the existing
  fresh US spreads/totals Odds API pull and consume credits. **Viewing the
  panel or reviewing a wave makes no paid Odds request.**
- **Record:** existing official grading summaries by week/season, absolute
  edge and original model version. Signed CLV keeps the locked side and
  uses our last saved quote strictly before kickoff, with quote timestamps.
  Missing quotes and games not yet at kickoff have no final CLV. The existing
  final-line grading comparison may separately use the nflverse near-close;
  it is not substituted for the panel's saved-snapshot CLV.
- **Diagnostics:** report-only frozen Phase 8 QB starter-matched evaluation
  and the latest fitted unit effects. Reproduce the saved CSV/report with
  `python -m src.phase9_diagnostic`.

Read adapters use a 60-second Streamlit data cache. Merely visiting a page
does not download NFL inputs, pull paid odds, fit a model or run simulations.
Rerun and lock-review buttons may explicitly refresh public inputs and use
the existing fitting routines with **unchanged** parameters. Incomplete
prior-week sources stop the action rather than creating a future-week
forecast. Saved results remain labeled unavailable/stale rather than being
replaced by invented values. Overrides clear the read/model input caches.

Per-game panel results live in ignored `generated-artifacts/control-panel/`,
separate from official pick/log files and the CLI's weekly simulation output.
Successful generations are published with an atomic metadata pointer; old
results remain readable if a new run fails. Override/config/source-file
changes mark those saved forecasts stale. Existing wave locks and the MNF
DAL/PHI watcher are unchanged. Historical zero-snap unit indices remain an
outcome-derived absence proxy, not archived pre-kickoff inactive reports.

**Private workspace use:** this is a writable control panel, not an
authenticated public website. Do not publish or share unrestricted access
until write actions are protected by authentication/authorization. No
authentication bypass, automatic pick lock or public deployment is added.

### Simlab roster-wide availability

The authenticated simlab Game page exposes the frozen Phase 8 availability
roster, including OL, EDGE, IDL, LB, CB and S, not just skill allocations.
Search both teams by name; expected snaps order each unit, with depth players
under **Show More**. Out/In defaults use the injury and reserve snapshot.
Explicit status, optional quality tiers and existing usage overrides use the
unchanged override format and Phase 8 inference path. QB absences still require
selecting an available starting QB; no automatic starter replacement is added.

**Sim This Game** reports missing-unit indices for both teams and changes
against its saved baseline. Points are reconciled projected scores, other
team stats are simulated means, sacks are offensive sacks taken, and player
line changes compare medians. Old baseline forecasts are not re-simulated to
attach their unit-index audit. Simulating does not lock an official pick.

### Production final-score refresh

**Refresh Scores** appears on Games and Record after login, with the last
successful refresh time in America/Chicago. It fetches only the public nflverse
schedule release and stores paired final scores in Postgres. The first
authenticated app load also refreshes if the last success is over six hours old.
A database-backed one-minute limit includes failed attempts. No odds pull,
workspace pipeline, fitting or simulation is involved.

Record → **Score Tools** allows a manual final for a kicked-off game without an
available nflverse final. Manual scores are labeled. A later matching nflverse
score automatically replaces the manual source label; a differing score stays
pending until the logged-in user confirms that exact candidate. Earlier versions
remain stored, including already-published finals from the frozen schedule.
All final-score imports and derived refresh summaries commit atomically.

Grades use the existing Locked/Unlocked/Retro rules and original tier lines.
Official picks, simulation history and the frozen model bundle remain unchanged.
Publish once to install the new score tables and code; subsequent score updates
run entirely on the deployed site. Do not overwrite production data with the
development database.
