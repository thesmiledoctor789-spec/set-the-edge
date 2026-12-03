# Team-level simulation

```bash
python -m src.simulate --season 2026 --week 8
python -m src.simulate --season 2026 --week 8 --draws 10000 --seed 482019
python -m src.simulate --season 2026 --week 8 --skip-validation
```

`run_weekly.py` also prints the per-game simulation summary and saves raw draws.
It passes its existing score projections through, so simulation means match
those scores (within one point divided by the draw count). The original
prediction-log append/grading behavior is unchanged.

## Inputs and training

Eleven team-level targets: points, offensive plays, pass attempts, sacks,
rush attempts, passing yards, rushing yards, passing TDs, rushing TDs,
interceptions and **made** field goals. Points include defensive/special-teams
scoring, from the final schedule score. Other targets are aggregated from
regular-season play-by-play. Official pass attempts exclude sacks even though
the nflfastR pass-attempt indicator includes them. Offensive plays are defined
as pass attempts + sacks + rush attempts, including kneels/spikes counted by
those underlying official indicators. Historical franchise abbreviations
are normalized.

Each season's Ridge stat heads train exclusively on prior seasons. Inputs
include both teams' exact as-of-week offense/defense, pass/rush, net, QB delta,
neutral pass rate, pace, success rate, rest, venue, week and **out-of-fold**
projected game margin/total. These script/neutral-rate/pace features let
pass/run volumes respond to the projected matchup.

There is no prior fitted game/stat season before the first 2017 fold in this
project. That fold therefore uses **2016-only** team-stat averages and
home/away scoring/offense-against averages. From 2018 onward, the regular
prior-season fitted game and stat models are used. Historical QB identity
always uses the pre-week proxy, never the actual target-game starter. Observed
kickoff weather and realized retractable-roof state are excluded from this
historical forecast path. No current overrides enter historical validation.

Upcoming fixtures may use explicit user QB overrides. They are filtered to
unfinished, strictly future kickoffs before override-aware features are built.
BAL/ATL's Week 8 review holds are marked on simulation summaries but do not
prevent diagnostic simulation; they do prevent official pick locking.

## Joint draws and score reconciliation

One historical game contributes a **paired 22-dimensional** vector: all eleven
home residuals and all eleven away residuals. The 2017–2025 bank contains
2,383 regular-season games. For each historical validation season, only bank
seasons **before that season** are eligible; 2026 draws never sample 2026
residuals. Residual columns are centered without changing their covariance.

Each simulation samples one entire paired vector, rather than drawing stats
or opponents independently. The points head is reconciled to the game model's
score projection; its residual is computed against that same reconciled score.
Counts are clipped/rounded; pass/rush TDs and interceptions cannot exceed
their associated attempts, and offensive plays equal attempts + sacks.
Negative yardage is allowed. Integer score draws receive small distributed
location corrections after clipping so their means match the model scores.
Clipping, rounding, and reconciliation can change empirical covariance
slightly; the underlying draws retain the paired empirical structure.

Win/cover/over probabilities give ties/pushes half weight. Cover/over use the
last **saved pre-kickoff** consensus, with its pull timestamp shown. Standalone
simulation never calls the Odds API, and saved quotes may be old; unavailable
markets/probabilities remain N/A, not zero or fabricated. `run_weekly.py`
continues its existing fresh/cached odds policy and supplies its market lines.

## Validation and files

Validation uses completed 2023–2026 regular-season games with 10,000 draws per
game by default; it discards historical raw draws after computing summaries
to avoid retaining millions of unnecessary rows in memory.

- `simulation_stat_validation.csv`: per-season and combined median MAE,
  inclusive P10–P90 coverage (nominal 80%), and mean interval width.
- `simulation_win_calibration.csv`: simulated home-win bins vs actual home
  wins, ties half; sparse and empty bins are shown explicitly.
- `simulation_validation_games.csv`: per-game holdout distributions/actuals.
- `team_stat_oof_predictions.parquet`: complete historical team-stat forecasts,
  unconstrained points head, reconciled score, actuals and training cutoff.
- `team_game_paired_residuals.parquet`: paired residual bank.
- `simulation_week_8_summary.csv`: all upcoming games, score/probabilities and
  every team-stat mean, median, P10 and P90, QBs and review flags.
- `simulations_week_8.parquet`: 10,000 paired raw draws per upcoming game,
  including game/team/QB identities, ready for the later player layer.
- `simulation_run.json`: season/week, seed/draw count, residual-year limits,
  data status and errors.

The future-week final-score/PBP gate is the same strict gate used for locks.
If Week 7 is incomplete, validation still runs and is saved, but the command
exits nonzero with `waiting_for_prior_week` and **does not fabricate Week 8
ratings or simulations**. Existing output files are not deleted; verify
`simulation_run.json` before using a prior run's files.

As of the implementation check, 2026 has 106 completed games available and
DAL–PHI is not final/PBP-complete. Combined validation covers 922 games /
1,844 team-games. Discrete-count interval coverage is conservative (often
well above 80%); that is a reported limitation, not a calibration claim.
