# Raw-engine differentiation: acceptance failed

Official picks, fitted official models, grading and the public site were not changed.

## Raw comparisons

| Cohort | Team-games | Raw SD | Reference SD | Correlation | Raw-on-reference slope |
|---|---:|---:|---:|---:|---:|
| 2025, all 272 games; 1,000 draws/game | 544 | 2.418 | 3.620 | 0.853 | 0.570 |
| 2026 Week 9; 5,000 draws/game | 30 | 2.260 | 3.516 | 0.813 | 0.522 |

Correlation exceeds 0.8, but slope and dispersion remain materially below the requested near-1 relationship.

## Week 9 gate

- 21/30 (70%) within three raw points; required at least 24/30.
- 4/21 eligible team-games converged; all were required.
- Ineligible teams retain unit multipliers and are never labelled converged.
- Bounds remain 0.75–1.25.
- Original realism and holdout validation NOT RUN because acceptance failed.

## Requested games

| Team | Raw points | Reference points |
|---|---:|---:|
| LAC | 19.78 | 15.98 |
| HOU | 23.94 | 25.56 |
| SF | 29.15 | 30.50 |
| LV | 25.14 | 19.47 |

## Input swap, LV at SF

| Output slot | Original inputs | Swapped input packages |
|---|---:|---:|
| home | 29.15 | 24.90 |
| away | 25.14 | 29.62 |

The roughly swapped scores demonstrate that the actual input packages, not team labels alone, affect outcomes.

## Wiring and shrinkage

- Used: pre-week opponent-adjusted pass/rush ratings, assumed QB rating and delta, learned outcome/pace heads, receiver shares and relative YPT kernels, and rusher/direction shares and relative YPC kernels.
- Missing/defaulted: QB-specific completion/scramble/TTT, OL/DL availability, coverage, blitz, team fourth-down policy, kicker identity; pressure and FG curves remain league defaults.
- Selected team Ridge alpha: 1000; receiver pseudocount: 30; rusher pseudocount: 100.
- These choices minimize the recorded out-of-sample losses on admissible 2023–2025 seasons. A 2025 forecast excludes 2025 tuning labels; Week 9 2026 training includes only completed weeks through Week 8.
- No projected point targets enter raw-model training.

## CLE at NO

The earlier all-ones result retained iteration zero as best after 12 attempts; it was not a skipped loop. New traces explicitly expose attempted iterations, retained iteration, eligibility and convergence.

## Workspace runtime

- Week 9 raw: 0.79–0.90 seconds/game.
- Week 9 including gated anchoring: 0.87–11.07 seconds/game.
- 2025 raw at 1,000 draws: 0.23–0.39 seconds/game.
- Not deployment benchmarks; timing excludes offline training.

## Verification and limitations

- Regression run: 367 tests passed; subsequent focused run: 11 passed, including the added personnel shrinkage/no-look-ahead test.
- Historical source files are revised caches, not archived publication-time snapshots.
- Week-one personnel uses the previous season roster; current availability and several play mechanics are still absent.
- This is an improved but unaccepted research engine, not an official forecast replacement.
