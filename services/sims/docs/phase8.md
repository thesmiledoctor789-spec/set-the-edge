# Roster availability and QB corrections

## Reproduction

```bash
python -m src.phase8_validate
python run_weekly.py --season 2026 --week 8
python -m src.pick_record --season 2026
```

The weekly command still requires complete prior-week inputs. It does not
lock picks. Official locks remain separate, append-only, selectable in waves,
and subject to the existing QB review holds.

Validation uses 10,000 draws, the frozen Phase 7 player results as its before
comparison, and the existing 2022–2023 dispersion settings. Do not overwrite
`generated-artifacts/player_validation_rows.parquet`: that is the frozen
before population and forecast set.

`generated-artifacts/phase8_base_teams.parquet` and
`phase8_base_games.parquet` are optional local startup caches. Remove those
two files to rebuild the base components after changing upstream team models
or refreshing source data. They are not a replacement for current live inputs.

## Quarterback model

Passing errors are decomposed on the same pre-game-selected QB/team-games:

```
QB median − QB actual
  = team passing median − team actual
  + QB median − team passing median
  + team actual − projected QB's actual
```

The middle term measures the existing early-exit allocation's median effect.
The final term is actual passing by other players; it is reported separately
for assumed starters who did and did not start. Actual starter labels are
diagnostic/training outcomes only, never forecast-time identity substitutions.

A prior-season, 2023-capped starter probability adds a zero-start component
before the existing early-exit split. Its training table and any excluded
training cases are saved separately. No heldout passing-bias constant is
subtracted. A calibrated mixture can still have nonzero *average median*
bias, especially when the projected player sometimes does not play.

QB scrambles now have their own count process. Let `N` be team official
passing attempts plus sacks, and `r` the QB's as-of shrunk scramble rate per
dropback. Scrambles are drawn conditional on the non-scramble outcomes as
`negative_binomial(N, 1-r)`, capped at team rush attempts. Thus expected
scrambles are `N*r/(1-r)` before the rush-volume cap, not `N*r`.

Non-scramble QB runs are drawn from remaining team rush attempts using
as-of designed-run and kneel shares. Kneels are explicitly included in this
non-scramble ledger because official QB rushing totals include them.
Scrambles count once as rushing attempts and once in the dropback denominator,
not as official passing attempts. Both run components are partitioned when
the QB does not start or exits early. Their sum equals QB rush attempts
draw by draw, while all player totals still conserve the team ledger.

Separate as-of scramble and non-scramble rushing efficiencies are shrunk
toward prior-season QB rushing averages. Public PBP versus official weekly
count differences, if any, are exposed in the grading audit.

## Availability

Supported units: OT, OG, C, EDGE, IDL, LB, CB, S, QB, RB, WR and TE.
OT/OG/C also combine into an OL model index. Broad source positions use a
coarse mapping: OLB is treated as EDGE, generic DB as CB. These are personnel
classifications, not coverage or alignment measurements.

Expected snap shares are recency-weighted and exclude the target week.
Historical absence is the **user-authorized zero-target-snap proxy**:
positive expected snaps and no target-game snaps. It can include healthy
benchings and cannot distinguish late injury exits from ordinary usage.
Historical metrics using this proxy are **not** a reconstruction of what
was publicly known before kickoff.
Missing team-week snap feeds are not zero-player observations: completed
games require both offensive and defensive snap coverage, or the availability
layer stops with a source-publication error. The Monday watcher refreshes
and checks this feed as well as PBP and weekly player totals.
Within the current week, an unpublished snap feed for an already-played
Thursday game does not block a later Sunday lock. That completed game is
marked `availability_unobserved` and left unadjusted until its feed arrives;
it is never labeled a roster-wide absence. Required prior-week coverage
still blocks a new week's forecast.

Live absence uses the latest available injury report and IR/reserve status,
with configurable questionable handling and user overrides. Missing/stale
reports are not silently replaced with hindsight inactives.

Contract histories are available from nflreadpy. Quality is a position APY
percentile using the latest contract signed strictly before the forecast
season. Signing-year availability is conservative, not an archived contract
publication timestamp. Missing eligible APY falls back to snap-only weighting
(`quality=1`). The actual source is printed and saved.

```
missing unit index = sum(expected snap share × quality weight), for out players
```

Optional `tier` in `data/overrides/player_overrides.csv` accepts `elite`,
`starter`, or `backup`. These replace the live quality weight using the
configured tier weights; leave the field blank to retain contract/snap logic.

## Fitted adjustments and inference

Missing-unit effects augment out-of-fold base team-stat, margin and total
residuals, fitted only on seasons before the prediction season. Standardized
ridge fitting includes a nuisance intercept through centering; only fitted
slopes are applied. Coefficients are exported in original units per one
missing-unit index. Margin/total effects determine reconciled score means;
the points stat-head coefficient is also reported, but does not independently
override those reconciled scores.

The missing CB1 is the CB with the highest as-of expected snaps × quality.
WR1, WR2, WR3/depth and TE effects estimate target-share and yards-per-target
residuals from as-of usage/efficiency baselines. Missing-CB index, own missing
WR index and prior net-pass ratings are included as controls. Only the two
missing-CB terms are applied as incremental CB personnel adjustments.
Allocation is renormalized to the unchanged team target/yard ledger.

Exported standard errors use a game-clustered ridge sandwich calculation,
back-transformed to original units. They are descriptive uncertainty
estimates, not causal identification or post-selection confidence guarantees.
No man, zone or blitz features are introduced.

## Weekly outputs and version history

`run_weekly.py` prints who is out by unit, missing indices, stat adjustments,
and changed player passing/rushing/receiving means. The player comparison
holds residual draws fixed and removes the new unit/CB personnel adjustment;
it retains existing skill-player availability and the new QB model in both
cases. Complete changes, including small ones omitted from the console, are
saved in `availability_player_adjustments_week_<week>.csv`.

New official pick rows and prediction-log rows carry the config version plus
a ten-character key-config hash. Existing rows are never relabeled.
`pick_record` displays version-specific records alongside the overall record.

Key validation outputs under `data/processed/`:

- `phase8_qb_bias_decomposition.csv`, `phase8_qb_diagnosis_games.csv`
- `phase8_qb_before_after.csv`, `phase8_scramble_grading_audit.csv`
- `phase8_unit_effects.csv`, `phase8_team_before_after.csv`
- `phase8_CB_role_effects.csv`, `phase8_wr1_CB_on_off.csv`
- `phase8_player_validation.csv`, `phase8_runtime.csv`, `phase8_run.json`

The team comparison covers 2023–2026; player/QB/WR1 holdouts cover
2024–2026. QB before/after reporting freezes the original pre-game QB
identities; backups newly meeting the usage threshold under the start mixture
are not added to that comparison. WR1 CB-on/off comparisons freeze the same
pre-game population.
