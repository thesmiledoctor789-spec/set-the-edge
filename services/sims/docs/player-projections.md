# Player projections: methods, data timing and outputs

## Commands

```bash
python -m src.player_data                    # Cache 2017–present player sources
python -m src.player_tuning                   # Freeze dispersion on 2022–2023
python -m src.home_bias_diagnostics           # Same-game centering/tie/gross-yard audit
python -m src.home_field_compare             # 2023–2026 before/after game report
python -m src.player_validate                # 2024–2026 player walk-forward
python -m src.coverage_audit                 # Availability/fill-rate audit ONLY
python -m src.simulate --season 2026 --week 8
python -m src.player_project --season 2026 --week 8
python -m src.watch_week8                    # Wait for complete sources
```

`run_weekly.py` now calls the player projector after a successful, nonempty
upcoming team simulation and prints six leading players per team. The player
CLI requires matching complete team-simulation metadata. It refuses to issue
new upcoming forecasts at/after kickoff. Prior-week player totals must cover
both teams of every prior-week game; PBP becoming available alone is not
sufficient. An upstream publication delay is a blocked run, not permission to
silently use an older week.

The watcher refreshes the public sources, then rebuilds QB assumptions, team
draws and player summaries. It never locks picks and never overrides the
user's BAL/ATL review holds. No Odds API calls are needed for this layer.

## As-of information and caches

Historical season caches are immutable; current-season refreshes are explicit
and atomic. Sources include weekly player statistics, seasonal and weekly
rosters, depth charts, injuries, snaps, schedules and PBP. Weekly roster identity
records define the candidate pool; numerical outcomes from the forecast week
never enter its usage or efficiency estimates. Snap joins use PFR-to-GSIS IDs,
with normalized names only as a fallback.

**Material source limitations:**

* New-format depth charts have capture timestamps, not reliable week labels.
  Some 2025 charts were captured in March 2026. They are excluded from 2025
  forecasts, not backdated to the season in the filename. Older weekly charts
  are used only through the preceding week.
* The injury source lacks report timestamps. Historical walk-forward forecasts
  conservatively use strictly prior-week reports and reserve-roster statuses.
  They do **not** claim that eventual game-week injury reports were known at
  a historical prediction cutoff. Upcoming forecasts use the latest published
  reports through the requested week; lagged reports are printed as
  provisional. Absence from the latest published report does not perpetuate
  a player's ancient Out designation.
* Weekly roster membership is treated as pregame identity information. This
  is not a timestamp-reconstructed early-week roster-publication backtest.
* WR3/slot is a usage/depth role approximation, not observed route alignment.
  Participation/FTN are audited but are not model features.

## Usage, roles and efficiency

Usage is exponentially weighted in football weeks, with a configurable
four-week half-life. A new season advances the recency clock by 20 football
weeks, rather than by the offseason's calendar weeks. Counts include snap,
target, air-yard, carry, red-zone target/carry, inside-five carry shares,
QB scrambles per dropback and designed runs per team carry. Scrambles with
only a rusher ID still count as QB dropbacks.

Roles are QB, WR1, WR2, WR3, WR4+, TE1, TE2, RB1, RB2, RB3+ and RBcommittee
(FB grouped with RB).
Prior usage orders roles; depth breaks ties. Missing/low samples shrink toward
depth-rank-specific shares learned from strictly earlier seasons. Prior
strength declines with the player's career sample; established usage receives
more trust. Secondary-role priors are individual, not a pooled mass divided
across all secondary players. Close top-two RB shares use a committee prior.
The first training season uses explicit generic priors.

Catch rate, yards/target, yards/reception, yards/carry and receiving/rushing TD
rates shrink from player to role to league, with configurable attempt strength.
Defensive catch/yard residuals first subtract each opposing player's
**pre-game** expected production. They are then pooled by WR1, WR2, WR3/slot,
TE and RB, with a 50-target shrinkage denominator. Rushing defense uses 100
carries of shrinkage. The output contains both residual adjustments and
standardized opponent-adjusted allowed rates. This role table is intended for
a later cornerback layer; no cornerback/coverage feature is added here.

## Conditional allocation and exact ledgers

Each game retains its 10,000 paired team draws. Targets and carries use
vectorized Dirichlet-multinomial allocation. Catch-rate draws are bounded by
targets and by attempts minus interceptions; enough catches are reserved for
passing TDs. Receiving and rushing efficiency draws are rescaled and
largest-remainder rounded to **exact signed integer team yardage**.

Receiving yards sum to **gross passing yards, excluding sack losses**.
All team pass attempts are allocated as model targets, as requested. This is
an accounting convention: official player targets omit throwaways/spikes, so
target error includes that difference.

Passing TDs use red-zone target weights and cannot exceed receptions. Rushing
TDs use 70% inside-five and 30% red-zone carry weights, bounded by carries.
Starter/backup passing and QB rushing lines partition the team/QB ledgers using
a fitted early-exit component. Full-game probability is estimated from
2017–2023 QB spells and frozen for 2024+; earlier tuning forecasts use only
earlier seasons. Completion, INT and incompletion categories are partitioned
jointly; TDs cannot exceed their QB's completions or carries.

QB scramble/designed-run rates vary his carry share with the simulated script
while preserving availability/override redistribution. Every draw asserts all
passing, receiving, rushing, completion and TD ledgers. Counts with no possible
completion/carry cannot retain nonzero yardage.

## Availability overrides

Edit `data/overrides/player_overrides.csv`:

```csv
season,week,team,player_name,status,share_multiplier
2026,8,TEAM,Player Name,out,
2026,8,TEAM,Another Player,in,1.2
```

Use real team/player names. `out` and `in` override public injury/reserve status;
a blank multiplier is 1. A zero multiplier prevents receiving redistributed
share. Out, Doubtful and IR/reserve players otherwise project zero.
Questionable defaults to playing, configurable in `src/config.py`.

When a player is unavailable, 80% of his share transfers within position and
20% to the other available positions, weighted by prior shares; when a group
is empty, the other group receives all. Each affected player and the transfers
are printed and written to the redistribution ledger. A player override does
not change the assumed starting QB: use the existing QB override separately.
Official pick locks, wave selection, confirmation and record behavior are unchanged.

## Output files

Under `data/processed/`:

* `player_projections_week_X.csv`: one row per player/team/game; role,
  availability, usage/efficiency inputs, mean/median/p10/p90 for 12 requested
  stats, plus configured yard/reception **strictly-greater-than** probabilities.
* `player_sample_week_X.csv`: all players for the earliest upcoming game in
  that week's completed projection run.
* `player_team_totals_week_X.parquet`: original team draws plus derived team
  completions. The raw team/player ledgers agree exactly.
* `player_redistribution_week_X.csv`: per-source/player/share transfers.
* `player_defense_roles_week_X.csv`: receiving roles plus a RUSH defense row.
* `player_run.json`: exact season/week, status, runtime, provisional-report
  flag, sample game, draws and conservation checks.
* `player_validation.csv`, `player_validation_runtime.csv`,
  `player_validation_gaps.csv`, `player_validation_run.json`,
  `player_validation_missing_players.csv`, `player_snap_match_gaps.csv`:
  metrics, runtime, team failures and explicit player/snap-coverage gaps.
* `player_source_availability.csv`: source/season availability.
* `home_field_before_after.csv`, `home_field_win_calibration.csv`,
  `home_field_training_selection.csv`, `home_field_validation_games.csv`.
* `coverage_data_audit.csv`: participation/FTN source-season-field completeness.

Large draw files and detailed validation rows are excluded from Git/deployment.
Failed or blocked runs do not delete older files: check the run JSON and
season/week metadata, never assume a week-number filename means a fresh run.

## Validation and home-field interpretation

The game margin ridge model now uses a configurable **two-season half-life**;
total-point training remains unchanged. Two seasons was selected by margin MAE
on **2019–2022 only** from uniform, one-, two- and four-season settings. A
recent-intercept-only alternative did not improve that pre-holdout comparison.
2023–2026 results are evaluation, not another parameter-selection loop.

Home calibration is reported twice: each model's own 40–60% probability bin,
and the identical cohort that was in the original model's 40–60% bin. A change
in bin membership is not evidence by itself that individual-game bias improved.
Any remaining home bias must be stated rather than declared solved.

Player validation uses 2024–2026 walk-forward games and the pre-week QB
assumption (never the hindsight starter). The primary population is selected
by **pre-game projected** snap share (at least 30%) and at least one expected
offensive opportunity. A separately labeled actual-snap population is reported
for comparison, never for tuning the holdout. Missing forecasts remain in coverage denominators and
appear in the missing-players file; team/source failures appear in the gaps file.

Report median-forecast bias, MAE, p10–p90 coverage (nominal 80%), trailing-four
offensive-appearance MAE and season-to-date appearance MAE, by role/stat/season.
Baselines use only earlier games; no-history baselines are explicitly zero.
Structural-zero stats remain in the complete CSV; compare the role-appropriate
families rather than using easy non-QB passing zeros as a headline metric.
Runtime tables separate per-week processing from the full run's preparation
cost. Live Week 8 runtime/sample remain unavailable until Week 7 sources finish.

The coverage audit treats zero/False as observed and unknown sentinels as
missing. Fill-rate denominators are all rows in that source file, **not all NFL
plays** and not just eligible passing plays. An unavailable season is NaN, not
0% fill. Source completeness does not establish predictive usefulness or
point-in-time availability.
