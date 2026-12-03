# Phase 7 fix round

This round changes evaluation, QB participation, role shrinkage and dispersion.
It adds no coverage modeling and makes no changes to official pick locking.

## Reproduce

```bash
python -m src.player_tuning
python -m src.player_validate
python -m src.home_bias_diagnostics
```

Tuning must finish before holdout evaluation. Upcoming player projections
refuse missing/stale dispersion calibration. Large raw caches remain ignored
by Git/deployment; this remains a Python CLI, not a web app.

## Populations and grading

The primary population is defined **before seeing the game's outcomes**:
available players with projected snap share >= `PLAYER_MEANINGFUL_SNAP_SHARE`
(default .30) and expected targets + carries + passing attempts >=
`PLAYER_MIN_PROJECTED_USAGE` (default 1). QB projected exposure reflects the
starter/backup mixture. Expected opportunities come from as-of shares and
simulated team means, not target-game snaps or production.

All forecast candidates are merged with official statistics, including
zero-stat players. Official absence means zero production when that team's
completed-game totals are present. A separate population uses actual snap
share >= .30, to make the effect of outcome-based selection visible.

`player_validation.csv` contains both populations, labeled `selection`.
`player_validation_pre_game.csv` and `player_validation_actual_snaps.csv`
are the corresponding views. `player_selection_comparison.csv` reports
population overlap. All tables include:

* Projected-median bias = median minus actual; positive means overprediction.
* MAE and P10–P90 coverage.
* Trailing-four and season-to-date baseline MAE **and bias on the same players**.
* Observation counts and forecast coverage; missing forecasts are not zeroed.

The latest actual-snap comparator uses the same revised model, not the old
model's metrics with incompatible role labels.

## QB exposure and gross passing yards

`qb_exit_training_games.csv` is built from 2017–2023 completed regular-season
games. The starter is the first eligible QB dropback. A full passing game
means the final eligible QB dropback is also his; temporary/gadget spells
followed by a return do not count as sustained exits. Kneel-only relief is not
an exit in this definition. QB identities are restricted to the QB stats cohort.

For 2024+ the fitted full-game probability uses the entire 2017–2023 window.
For 2022/2023 tuning forecasts, estimation excludes the forecast season and
all later seasons. `PLAYER_QB_FULL_GAME_PROBABILITY=None` means estimate;
a numeric value explicitly overrides it.

On an exit draw, an empirical training-window starter opportunity fraction is
sampled. The remainder goes to the as-of backup, selected by depth and past
usage, never by the actual game's starter. The fraction measures QB
opportunities, not elapsed clock time. Injury exits and late-game benching are
both represented. Missing eligible backups are explicit errors, not invented
players or silent full-game assumptions.

Completions, INTs and other attempts are partitioned jointly. TD assignments
are capacity-bounded, and gross passing yards are split across the QBs with
completions. QB carries, rush yards and rush TDs are similarly partitioned.
Every passing, receiving and rushing team ledger still sums exactly.

All three quantities use **gross passing yards, excluding sack losses**:
team PBP totals, simulated QB lines and official player statistics for grading.
`passing_yardage_basis_audit.csv` also shows net passing yards separately and
flags PBP/official statistical discrepancies; it does not subtract sacks from
only one side to force agreement.

## Finer priors

WR3 and WR4+ replace pooled WR3/slot; RB2 and RB3+ replace pooled RB2.
TE2 remains the secondary TE role. Skill players have depth buckets 1/2/3/4+.
An available as-of chart and usage rank determine the bucket; unknown chart
rank falls back to usage rank. Future-captured charts remain excluded.

Usage priors are individual-player averages within depth buckets, fitted from
earlier seasons. Established players no longer keep a large fixed shrinkage
weight merely because their recency-weighted sample saturates:

`reliability = weighted_games / (weighted_games + 4 / sqrt(1 + career_active_games/4))`

Career active games are strictly earlier games. Efficiency prior strength also
declines with the player's own attempt sample; depth/role/league shrinkage is
retained for thin samples.

If the top two RBs are within `PLAYER_COMMITTEE_SHARE_GAP` (.10), with at least
`PLAYER_COMMITTEE_MIN_COMBINED_SHARE` (.30) combined, they use the RBcommittee
prior instead of imposing an RB1/RB2 split. Near-zero usage does not create a
spurious committee. The existing receiving-defense buckets are retained;
WR3/WR4+ both map to the former secondary-WR defense bucket. No coverage or
cornerback features are introduced.

## Dispersion protocol

Only **2022–2023** pre-game-selected player-games select concentrations.
Each candidate uses the same team draws, player profiles and selection rule.
The configurable grid is 2, 5, 10, 20, 40, 80, with 2,000 draws per tuning game.
The final holdout retains 10,000 draws per game.

Each role selects the concentration closest to nominal 80% yardage coverage;
ties favor the larger concentration. Receiving yards are the objective for
WR/TE, rushing yards for RB. QB concentration affects **rushing**, not inherited
team passing-yard dispersion; it is not claimed to calibrate QB passing.
The chosen vector is confirmed jointly on the same training window before
any holdout evaluation. That confirmation, and all stats' coverage, are
reported rather than silently replacing a poor result.

Role-specific generalized-Dirichlet stick breaking preserves intended mean
shares. Naively using `alpha_i = role_concentration * share_i` would change the
mean shares while ostensibly tuning only variability. Allocation order is
seeded/randomized by team to avoid permanently assigning the final residual
share to one role. Zero shares stay zero.

`player_dispersion.json` stores the frozen vector, training seasons, settings
signature and runtime. Candidate scores, selected scores and joint training
confirmation are saved separately. Discrete zero-heavy roles and availability
errors can prevent exactly 80% coverage; report that limitation. Do not widen
intervals or revise settings using 2024–2026 outcomes.

## Home diagnostics

`home_bias_diagnostics.csv` reports projected/simulated home margin, actual
home margin, simulated home win probability and actual home win rate on the
identical games, before/after explicit zero-centering.
`residual_bank_centering_audit.csv` shows raw and effective home/away residual
means for every stat and prediction season.

The simulator already centered its bank before this round. The comparison
therefore checks that behavior rather than inventing a new correction.
Both simulated and actual ties count as half a win. Identical-game probability
bins and all game IDs are saved. No margin coefficients are tuned during this
diagnosis, and residual home bias must not be declared solved merely because
the bank is centered.
