# Phase 11a-2 — partial implementation, not accepted

The subsequent team/QB/player wiring investigation is documented in
[Raw-engine differentiation](pbp-strength-continuation.md). Its independently
fitted outcome heads and conditional anchoring gate supersede the initial
prototype wiring described below; acceptance remains a measured requirement.

## Completed prerequisite corrections

- Source-scale correction before coverage blending. A common shift aligns
  league-average man and single-high rates with 2025 participation while
  preserving team ranks in both paired categories and uploaded other rates.
- Original uploads remain unchanged. Reports expose original, calibrated and
  blended rates and league averages.
- Receiver splits exclude non-receivers and require configurable minimum
  historical targets. QB splits require configurable minimum attempts.
- Receiver splits are explicitly yards per target, not yards per route.
- Designed QB rush numerator and denominator are exposed and documented.

## Implemented experimental foundation

`src/pbp_sim/training.py` fits separate empirical situational play-choice
kernels, pressure-conditioned outcomes, yardage distributions and field-goal
rates. Same-week and future rows are excluded. Play choice starts in 2019;
pressure history starts in 2018. Available current-season observations before
the cutoff receive three times the historical observation weight.

`src/pbp_sim/core.py` is a vectorized prototype state loop. It tracks clock,
down, distance, field position, possession, score and timeouts. It has a
regular-season overtime state, kneels, spikes and a single-simulation log.
Its status explicitly says it is not accepted for beta or official use.

The current core is **not the requested full play-by-play engine**. Its
workspace runtime is not evidence of full-feature deployment performance.
Punt distance, PAT probability, pace and kickoff placement still contain
explicit prototype assumptions. The initial core underpredicted sacks and
scrambles. Its participation-conditioned relative effects are now calibrated
back to full PBP marginal event rates; further representativeness and
player-level checks are still required.

An experimental bounded anchor solver is implemented. It uses common random
numbers, preserves the raw run and constrains efficiency multipliers to
0.75–1.25. It reports the remaining gaps and rejects nonconvergence rather than
calling the candidate anchored. Week 9 acceptance probes hit those bounds
without meeting all requested tolerances. This is a failed acceptance result,
not completed anchoring.

## Still required before acceptance

- Player/QB-specific event kernels, target/carry allocation and per-sim share
  variation; FTN first-read adjustments; calibrated coverage draws.
- Every existing QB, availability/tier/unit and weather/roof input, and all
  requested new overrides.
- Opponent role/direction/box adjustments; pressure–TTT–OL–blitz adaptation.
- Fitted special-teams detail, penalties, returns, and complete rule tests.
- Successful constrained anchoring to frozen team-level means, with player
  distributions and logs from an accepted anchored engine.
- Walk-forward holdouts, realism tables, player comparison and calibration.
- Admin-only beta UI and deployment performance measurement.

The published frozen bundle inspected during this work was season 2026,
Week 8. It was only read, not advanced, changed or republished. A separate
private Week 9 reference was prepared with fresh as-of inputs and the exact
published fitted game/stat/calibration objects. Availability and CB fitted
coefficient caches were retained. Ratings cache additions and full reference
results are confined to ignored generated-artifacts. Pre-week QB abbreviations
were resolved by unique GSIS ID, not guessed names or target-game starters.
Preparation is prohibited in live request threads.

`prototype_anchor_gaps_week_9.csv` retains raw, reference and candidate means
with convergence flags. `prototype_anchor_runtimes_week_9.csv` records workspace
runtimes and rejection status. These are not deployment benchmarks or official
forecasts. The prototype
is not imported by official inference, pick locking, grading or public routes.
No official pick was created or changed.

## Reproducibility

```bash
python -m src.engine_audit --season 2026 --as-of-week 9
python -m src.pbp_sim.training --season 2026 --week 9
python -m src.pbp_sim.benchmark --game 2026_09_JAX_BAL --sims 5000
python -m src.pbp_sim.baseline
python -m src.pbp_sim.acceptance_probe
python -m pytest -q
```

The training kernels and prototype benchmark are under
`data/processed/pbp_beta/`. Week filtering cannot reconstruct archived source
publication times; historical release-timing limitations remain explicit.
