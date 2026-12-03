# Raw-engine differentiation investigation

## Boundaries

All work is confined to the research engine. No official fitted coefficients,
pick formats, lock behavior, grading, or public-site readers are changed.
Reference point predictions are evaluation targets only, never features or
training outcomes for the raw engine.

## Confirmed original wiring defect

The original loop used team pass tendency, fumble probability, and game-level
variance. Its pass/run yardage distributions and pressure outcomes were shared.
The previously fitted player profiles were not consumed.

The continuation connects:

- Pre-week opponent-adjusted offensive/defensive pass and rush ratings.
- Pre-week assumed QB rating and QB delta, not the target game's actual starter.
- Separate observed-outcome heads for yards per attempt, yards per rush, sacks,
  interceptions, and pace.
- Receiver and rusher/direction selection with player-specific relative yardage
  effects. These are scaled empirical distributions, not a completed player-line
  simulator. Relative effects are centered within a team to avoid counting its
  aggregate efficiency twice.

The outcome heads train against actual statistical outcomes, not model
predictions. Missing recent actual games in the reference OOF cache are added
from PBP with matching pre-week ratings. No reference forecasts are invented.

Ridge strength is selected on held-out seasons from 2023–2025, using only
completed earlier seasons: a 2025 forecast tunes on 2023–2024, never later 2025
labels. Validation and final fitting use the same historical recency weighting.
Current-season observations receive additional weight.

Player pseudocounts are separately selected from 1, 10, 30, 100, and 300 using
opportunity-weighted next-game yardage errors in the same admissible seasons.
Prior observations decay across seasons. Pre-cutoff rosters filter eligibility;
week-one profiles use the previous season's roster and therefore retain a
documented cold-start limitation.

The efficiency adapter measures neutral field-capped yards per attempt before
converting learned physical efficiency into play gains. This calibration has
no access to reference-model point targets.

## Still absent or defaulted

The audit explicitly flags QB-specific completion/scramble/TTT, availability,
coverage, blitz, team-specific fourth-down policy, and kicker identity where
they are not consumed. Pressure and distance-based field goals remain league
defaults. Thus this is not the completed original play-by-play feature set.
Historical source files remain revised caches, not archived publication-time
snapshots.

## Anchoring

Eligibility is checked per team: absolute raw point gap must be at most 3.
Ineligible teams' factors stay at one. They are never called converged.
Eligible teams may be attempted even when their opponent is ineligible.
Factor bounds remain 0.75–1.25.

CLE @ NO's original report recorded **12 iterations**, despite returning all
ones: the initial candidate had the lowest retained loss. It did not skip
iteration. Reports now expose both `iterations_attempted` and `best_iteration`,
plus the full trace, rather than presenting final factors as evidence of
whether optimization ran.

## Reproduction and interpretation

Run `python -m src.pbp_sim.recheck`. Outputs are under
`data/processed/pbp_beta/continuation/`:

- `wiring.csv`: LV @ SF and HOU @ LAC, including missing/default flags.
- `swap.csv`: complete input-package swap, not just swapping team labels.
- `tuning.json`: selected strengths and held-out losses.
- `week9_gaps.csv`, `week9_points.csv`, `traces.json`: 5,000-draw runs and gates.
- `2025_points.csv`: all 2025 reference games, week-by-week as-of fitting,
  1,000 draws per game.
- `summary.json`: raw-on-reference slope, correlation, sample standard deviations,
  and the Week 9 acceptance decision.

Runtimes are workspace measurements, not deployment guarantees. The original
realism and holdout validation must not run unless at least 80% of Week 9
team-games are raw-eligible and every eligible team converges.
