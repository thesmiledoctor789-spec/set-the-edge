# Phase 8 validation report

Version: **phase8-roster-availability+11056f50cb**. 10,000 draws; 922 completed games / 1,844 team-games for 2023–2026 team evaluation; 650 games / 1,300 frozen pre-game QB identities for 2024–2026 player evaluation. Zero failed teams and zero conservation errors. 190 tests passed.

## QB before/after

Bias is projected median minus actual. Coverage is the p10–p90 interval, nominally 80%. The same original pre-game QB identities are used before and after; newly meaningful backups are not added.

| case | stat | meaningful_players | median_bias | median_mae | p10_p90_coverage | trailing_4_mae | season_to_date_mae |
| --- | --- | --- | --- | --- | --- | --- | --- |
| phase7_before | pass_yards | 1300 | 27.296 | 73.794 | 0.742 | 77.428 | 83.681 |
| phase7_before | rush_yards | 1300 | -12.177 | 14.176 | 0.827 | 13.286 | 13.867 |
| phase8_CB_on | pass_yards | 1300 | 12.090 | 71.802 | 0.817 | 77.428 | 83.681 |
| phase8_CB_on | rush_yards | 1300 | -4.620 | 12.284 | 0.764 | 13.286 | 13.867 |

Passing bias improved but is not eliminated (+12.090 yards remains). Rushing bias also remains negative (−4.620). Rushing MAE improved, but interval coverage fell to 76.38%; no holdout dispersion retuning was performed.

### Decomposition

The exact additive identity is team median bias + early-exit median effect + actual yards by other passers = original QB median bias. Early-exit allocation reduced, rather than caused, the positive passing bias. 132 of 1,300 projected starters did not start (10.15%). Starter identity errors dominate the positive aggregate bias. The start mixture expresses uncertainty; it does not use actual starters to repair historical identities.

| cohort | team_games | team_passing_bias | early_exit_effect | actual_yards_by_other_passers | total_phase7_qb_bias | phase8_qb_bias | no_exit_mae | phase7_mae | phase8_mae | no_exit_coverage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 1300 | 6.596 | -6.117 | 26.817 | 27.296 | 12.090 | 74.862 | 73.794 | 71.802 | 0.695 |
| projected starter started | 1168 | 5.010 | -6.128 | 7.199 | 6.081 | -8.202 | 58.274 | 57.755 | 58.142 | 0.773 |
| projected starter did not start | 132 | 20.629 | -6.015 | 200.402 | 215.015 | 191.644 | 221.636 | 215.712 | 192.674 | 0.008 |

### Scrambles and designed runs

Mean projected QB carry median: 1.049 before, 2.911 after; mean actual carries 3.453. Actual component means: scrambles 1.688, designed runs 1.182, kneels 0.584. Across all 4,562 audited 2024–2026 QB player-weeks, official carries minus these three PBP components had zero differences.

The previous model varied an aggregate QB carry share instead of drawing a separate scramble count, and high share dispersion depressed its median. The replacement uses the projected QB's as-of shrunk scramble rate per dropback and draws non-scramble runs from remaining rush volume. Scrambles are rushing attempts and dropbacks, never passing attempts. Kneels remain in the official non-scramble rushing ledger. Both components partition consistently under no-start and early-exit scenarios.

## Team holdout performance

| stat | MAE_before | MAE_after |
| --- | --- | --- |
| points | 7.431 | 7.394 |
| pass_attempts | 6.125 | 6.166 |
| sacks | 1.376 | 1.384 |
| rush_attempts | 5.743 | 5.714 |
| passing_yards | 54.758 | 54.939 |
| rushing_yards | 37.381 | 37.398 |
| margin | 10.141 | 9.990 |
| total | 10.610 | 10.622 |

Results are mixed: margin and points MAE improve modestly; total, passing-yard and sack MAE do not. There is no claim of an across-the-board accuracy gain. The complete CSV includes all team stats, coverage and per-season results.

### Margin and total by season

| season | team_stat | case | team_games | median_mae | mean_bias |
| --- | --- | --- | --- | --- | --- |
| 2023 | margin | after | 272 | 10.413 | -1.078 |
| 2023 | total | after | 272 | 10.836 | 1.679 |
| 2024 | margin | after | 272 | 9.937 | 0.278 |
| 2024 | total | after | 272 | 10.153 | -0.688 |
| 2025 | margin | after | 272 | 9.816 | -0.060 |
| 2025 | total | after | 272 | 10.664 | -0.711 |
| 2026 | margin | after | 106 | 9.484 | 2.545 |
| 2026 | total | after | 106 | 11.173 | -0.573 |
| 2023 | margin | before | 272 | 10.504 | -1.029 |
| 2023 | total | before | 272 | 10.983 | 2.396 |
| 2024 | margin | before | 272 | 10.137 | 0.289 |
| 2024 | total | before | 272 | 10.034 | -0.462 |
| 2025 | margin | before | 272 | 10.108 | -0.146 |
| 2025 | total | before | 272 | 10.543 | -0.303 |
| 2026 | margin | before | 106 | 9.300 | 2.536 |
| 2026 | total | before | 106 | 11.299 | -0.334 |

## Fitted missing-unit effects

Every forecast season uses strictly earlier seasons. OT/OG/C indices are exposed separately and combine into the OL model index. Coefficients are in the actual target's units per +1 missing-unit index, not arbitrary point tags. Below are 2026 coefficients (training through 2025); the separate coefficient CSV contains every forecast fold and standard errors.

| target | feature | effect | standard_error | observations |
| --- | --- | --- | --- | --- |
| points | own_OL | -1.265 | 0.268 | 4766 |
| points | own_QB | -3.080 | 0.572 | 4766 |
| points | own_RB | -1.337 | 0.805 | 4766 |
| points | own_WR | -1.107 | 0.423 | 4766 |
| points | own_TE | -1.587 | 0.739 | 4766 |
| points | own_EDGE | -0.042 | 0.475 | 4766 |
| points | own_IDL | 1.218 | 0.642 | 4766 |
| points | own_LB | -0.338 | 0.537 | 4766 |
| points | own_CB | -0.427 | 0.368 | 4766 |
| points | own_S | -0.236 | 0.438 | 4766 |
| points | opp_OL | 0.489 | 0.270 | 4766 |
| points | opp_QB | 0.064 | 0.619 | 4766 |
| points | opp_RB | 0.812 | 0.778 | 4766 |
| points | opp_WR | 0.530 | 0.421 | 4766 |
| points | opp_TE | -0.120 | 0.751 | 4766 |
| points | opp_EDGE | 0.825 | 0.450 | 4766 |
| points | opp_IDL | 1.982 | 0.671 | 4766 |
| points | opp_LB | 1.452 | 0.532 | 4766 |
| points | opp_CB | 1.562 | 0.366 | 4766 |
| points | opp_S | -0.241 | 0.440 | 4766 |
| offensive_plays | own_OL | -0.311 | 0.247 | 4766 |
| offensive_plays | own_QB | -0.548 | 0.581 | 4766 |
| offensive_plays | own_RB | 0.233 | 0.671 | 4766 |
| offensive_plays | own_WR | -0.374 | 0.382 | 4766 |
| offensive_plays | own_TE | -0.553 | 0.642 | 4766 |
| offensive_plays | own_EDGE | -0.090 | 0.408 | 4766 |
| offensive_plays | own_IDL | -0.155 | 0.588 | 4766 |
| offensive_plays | own_LB | 0.590 | 0.488 | 4766 |
| offensive_plays | own_CB | 0.123 | 0.316 | 4766 |
| offensive_plays | own_S | -0.366 | 0.382 | 4766 |
| offensive_plays | opp_OL | 0.261 | 0.237 | 4766 |
| offensive_plays | opp_QB | -0.060 | 0.560 | 4766 |
| offensive_plays | opp_RB | -0.037 | 0.692 | 4766 |
| offensive_plays | opp_WR | -0.148 | 0.375 | 4766 |
| offensive_plays | opp_TE | 1.494 | 0.649 | 4766 |
| offensive_plays | opp_EDGE | 0.431 | 0.419 | 4766 |
| offensive_plays | opp_IDL | 0.156 | 0.582 | 4766 |
| offensive_plays | opp_LB | -0.227 | 0.478 | 4766 |
| offensive_plays | opp_CB | 0.220 | 0.308 | 4766 |
| offensive_plays | opp_S | -0.290 | 0.400 | 4766 |
| pass_attempts | own_OL | 0.267 | 0.232 | 4766 |
| pass_attempts | own_QB | -0.554 | 0.551 | 4766 |
| pass_attempts | own_RB | 1.385 | 0.645 | 4766 |
| pass_attempts | own_WR | -0.587 | 0.380 | 4766 |
| pass_attempts | own_TE | 0.354 | 0.616 | 4766 |
| pass_attempts | own_EDGE | -0.159 | 0.396 | 4766 |
| pass_attempts | own_IDL | 0.188 | 0.572 | 4766 |
| pass_attempts | own_LB | 0.903 | 0.453 | 4766 |
| pass_attempts | own_CB | 0.422 | 0.300 | 4766 |
| pass_attempts | own_S | -0.401 | 0.372 | 4766 |
| pass_attempts | opp_OL | -0.362 | 0.224 | 4766 |
| pass_attempts | opp_QB | -1.063 | 0.527 | 4766 |
| pass_attempts | opp_RB | -0.219 | 0.638 | 4766 |
| pass_attempts | opp_WR | -0.428 | 0.371 | 4766 |
| pass_attempts | opp_TE | 0.677 | 0.608 | 4766 |
| pass_attempts | opp_EDGE | -0.327 | 0.400 | 4766 |
| pass_attempts | opp_IDL | -0.594 | 0.545 | 4766 |
| pass_attempts | opp_LB | 0.242 | 0.451 | 4766 |
| pass_attempts | opp_CB | 0.524 | 0.301 | 4766 |
| pass_attempts | opp_S | -0.460 | 0.379 | 4766 |
| sacks | own_OL | 0.212 | 0.053 | 4766 |
| sacks | own_QB | -0.045 | 0.112 | 4766 |
| sacks | own_RB | 0.401 | 0.145 | 4766 |
| sacks | own_WR | -0.073 | 0.079 | 4766 |
| sacks | own_TE | 0.170 | 0.136 | 4766 |
| sacks | own_EDGE | 0.022 | 0.082 | 4766 |
| sacks | own_IDL | -0.109 | 0.119 | 4766 |
| sacks | own_LB | 0.006 | 0.102 | 4766 |
| sacks | own_CB | -0.058 | 0.066 | 4766 |
| sacks | own_S | -0.062 | 0.081 | 4766 |
| sacks | opp_OL | -0.086 | 0.050 | 4766 |
| sacks | opp_QB | 0.106 | 0.114 | 4766 |
| sacks | opp_RB | 0.049 | 0.141 | 4766 |
| sacks | opp_WR | -0.109 | 0.077 | 4766 |
| sacks | opp_TE | -0.074 | 0.128 | 4766 |
| sacks | opp_EDGE | -0.154 | 0.082 | 4766 |
| sacks | opp_IDL | -0.344 | 0.123 | 4766 |
| sacks | opp_LB | -0.131 | 0.099 | 4766 |
| sacks | opp_CB | -0.268 | 0.064 | 4766 |
| sacks | opp_S | 0.026 | 0.081 | 4766 |
| rush_attempts | own_OL | -0.790 | 0.209 | 4766 |
| rush_attempts | own_QB | 0.051 | 0.490 | 4766 |
| rush_attempts | own_RB | -1.553 | 0.589 | 4766 |
| rush_attempts | own_WR | 0.286 | 0.328 | 4766 |
| rush_attempts | own_TE | -1.077 | 0.566 | 4766 |
| rush_attempts | own_EDGE | 0.047 | 0.354 | 4766 |
| rush_attempts | own_IDL | -0.234 | 0.484 | 4766 |
| rush_attempts | own_LB | -0.319 | 0.418 | 4766 |
| rush_attempts | own_CB | -0.242 | 0.269 | 4766 |
| rush_attempts | own_S | 0.097 | 0.339 | 4766 |
| rush_attempts | opp_OL | 0.709 | 0.206 | 4766 |
| rush_attempts | opp_QB | 0.897 | 0.481 | 4766 |
| rush_attempts | opp_RB | 0.133 | 0.605 | 4766 |
| rush_attempts | opp_WR | 0.390 | 0.331 | 4766 |
| rush_attempts | opp_TE | 0.891 | 0.558 | 4766 |
| rush_attempts | opp_EDGE | 0.912 | 0.346 | 4766 |
| rush_attempts | opp_IDL | 1.095 | 0.480 | 4766 |
| rush_attempts | opp_LB | -0.338 | 0.418 | 4766 |
| rush_attempts | opp_CB | -0.036 | 0.276 | 4766 |
| rush_attempts | opp_S | 0.144 | 0.333 | 4766 |
| passing_yards | own_OL | -3.493 | 2.071 | 4766 |
| passing_yards | own_QB | -13.097 | 4.644 | 4766 |
| passing_yards | own_RB | 8.807 | 5.875 | 4766 |
| passing_yards | own_WR | -12.252 | 3.158 | 4766 |
| passing_yards | own_TE | -6.555 | 5.247 | 4766 |
| passing_yards | own_EDGE | -2.853 | 3.480 | 4766 |
| passing_yards | own_IDL | 0.211 | 4.940 | 4766 |
| passing_yards | own_LB | 4.130 | 4.105 | 4766 |
| passing_yards | own_CB | 2.170 | 2.702 | 4766 |
| passing_yards | own_S | 4.797 | 3.255 | 4766 |
| passing_yards | opp_OL | -5.248 | 1.938 | 4766 |
| passing_yards | opp_QB | -6.932 | 4.541 | 4766 |
| passing_yards | opp_RB | 1.578 | 5.793 | 4766 |
| passing_yards | opp_WR | 0.647 | 3.244 | 4766 |
| passing_yards | opp_TE | -0.410 | 5.265 | 4766 |
| passing_yards | opp_EDGE | 1.948 | 3.459 | 4766 |
| passing_yards | opp_IDL | -2.235 | 4.868 | 4766 |
| passing_yards | opp_LB | 7.787 | 3.951 | 4766 |
| passing_yards | opp_CB | 9.548 | 2.691 | 4766 |
| passing_yards | opp_S | -9.498 | 3.231 | 4766 |
| rushing_yards | own_OL | -3.420 | 1.382 | 4766 |
| rushing_yards | own_QB | -4.900 | 3.115 | 4766 |
| rushing_yards | own_RB | -11.826 | 4.041 | 4766 |
| rushing_yards | own_WR | 2.494 | 2.274 | 4766 |
| rushing_yards | own_TE | -6.328 | 3.721 | 4766 |
| rushing_yards | own_EDGE | 0.836 | 2.345 | 4766 |
| rushing_yards | own_IDL | 2.258 | 3.331 | 4766 |
| rushing_yards | own_LB | -4.009 | 2.796 | 4766 |
| rushing_yards | own_CB | 0.140 | 1.908 | 4766 |
| rushing_yards | own_S | -0.847 | 2.230 | 4766 |
| rushing_yards | opp_OL | 3.539 | 1.429 | 4766 |
| rushing_yards | opp_QB | 4.597 | 3.230 | 4766 |
| rushing_yards | opp_RB | -2.219 | 3.975 | 4766 |
| rushing_yards | opp_WR | 2.049 | 2.282 | 4766 |
| rushing_yards | opp_TE | 1.338 | 3.619 | 4766 |
| rushing_yards | opp_EDGE | 7.390 | 2.351 | 4766 |
| rushing_yards | opp_IDL | 6.774 | 3.515 | 4766 |
| rushing_yards | opp_LB | 0.373 | 2.872 | 4766 |
| rushing_yards | opp_CB | 0.417 | 1.883 | 4766 |
| rushing_yards | opp_S | 0.046 | 2.311 | 4766 |
| passing_tds | own_OL | -0.086 | 0.032 | 4766 |
| passing_tds | own_QB | -0.359 | 0.066 | 4766 |
| passing_tds | own_RB | -0.047 | 0.090 | 4766 |
| passing_tds | own_WR | -0.132 | 0.049 | 4766 |
| passing_tds | own_TE | -0.091 | 0.087 | 4766 |
| passing_tds | own_EDGE | 0.020 | 0.056 | 4766 |
| passing_tds | own_IDL | 0.072 | 0.076 | 4766 |
| passing_tds | own_LB | -0.014 | 0.063 | 4766 |
| passing_tds | own_CB | -0.000 | 0.044 | 4766 |
| passing_tds | own_S | -0.023 | 0.053 | 4766 |
| passing_tds | opp_OL | -0.013 | 0.032 | 4766 |
| passing_tds | opp_QB | -0.012 | 0.072 | 4766 |
| passing_tds | opp_RB | -0.009 | 0.096 | 4766 |
| passing_tds | opp_WR | 0.026 | 0.053 | 4766 |
| passing_tds | opp_TE | -0.003 | 0.090 | 4766 |
| passing_tds | opp_EDGE | 0.016 | 0.053 | 4766 |
| passing_tds | opp_IDL | 0.030 | 0.083 | 4766 |
| passing_tds | opp_LB | 0.134 | 0.063 | 4766 |
| passing_tds | opp_CB | 0.204 | 0.045 | 4766 |
| passing_tds | opp_S | -0.066 | 0.053 | 4766 |
| rushing_tds | own_OL | -0.090 | 0.026 | 4766 |
| rushing_tds | own_QB | -0.091 | 0.058 | 4766 |
| rushing_tds | own_RB | -0.203 | 0.074 | 4766 |
| rushing_tds | own_WR | 0.008 | 0.043 | 4766 |
| rushing_tds | own_TE | -0.045 | 0.072 | 4766 |
| rushing_tds | own_EDGE | 0.013 | 0.043 | 4766 |
| rushing_tds | own_IDL | 0.131 | 0.065 | 4766 |
| rushing_tds | own_LB | -0.002 | 0.052 | 4766 |
| rushing_tds | own_CB | -0.008 | 0.036 | 4766 |
| rushing_tds | own_S | 0.004 | 0.044 | 4766 |
| rushing_tds | opp_OL | 0.040 | 0.027 | 4766 |
| rushing_tds | opp_QB | 0.009 | 0.062 | 4766 |
| rushing_tds | opp_RB | 0.085 | 0.075 | 4766 |
| rushing_tds | opp_WR | 0.017 | 0.042 | 4766 |
| rushing_tds | opp_TE | 0.057 | 0.072 | 4766 |
| rushing_tds | opp_EDGE | 0.109 | 0.045 | 4766 |
| rushing_tds | opp_IDL | 0.272 | 0.067 | 4766 |
| rushing_tds | opp_LB | 0.059 | 0.058 | 4766 |
| rushing_tds | opp_CB | -0.001 | 0.035 | 4766 |
| rushing_tds | opp_S | -0.014 | 0.044 | 4766 |
| interceptions | own_OL | 0.009 | 0.026 | 4766 |
| interceptions | own_QB | 0.163 | 0.059 | 4766 |
| interceptions | own_RB | 0.050 | 0.074 | 4766 |
| interceptions | own_WR | -0.036 | 0.042 | 4766 |
| interceptions | own_TE | -0.028 | 0.070 | 4766 |
| interceptions | own_EDGE | 0.069 | 0.046 | 4766 |
| interceptions | own_IDL | 0.034 | 0.063 | 4766 |
| interceptions | own_LB | 0.008 | 0.051 | 4766 |
| interceptions | own_CB | 0.025 | 0.035 | 4766 |
| interceptions | own_S | -0.039 | 0.042 | 4766 |
| interceptions | opp_OL | 0.005 | 0.026 | 4766 |
| interceptions | opp_QB | -0.007 | 0.057 | 4766 |
| interceptions | opp_RB | -0.105 | 0.078 | 4766 |
| interceptions | opp_WR | -0.051 | 0.042 | 4766 |
| interceptions | opp_TE | -0.004 | 0.068 | 4766 |
| interceptions | opp_EDGE | -0.021 | 0.045 | 4766 |
| interceptions | opp_IDL | -0.064 | 0.063 | 4766 |
| interceptions | opp_LB | -0.025 | 0.053 | 4766 |
| interceptions | opp_CB | -0.059 | 0.034 | 4766 |
| interceptions | opp_S | -0.121 | 0.043 | 4766 |
| field_goals | own_OL | 0.006 | 0.036 | 4766 |
| field_goals | own_QB | 0.071 | 0.079 | 4766 |
| field_goals | own_RB | 0.091 | 0.109 | 4766 |
| field_goals | own_WR | -0.021 | 0.054 | 4766 |
| field_goals | own_TE | -0.131 | 0.090 | 4766 |
| field_goals | own_EDGE | -0.064 | 0.057 | 4766 |
| field_goals | own_IDL | -0.079 | 0.086 | 4766 |
| field_goals | own_LB | -0.050 | 0.068 | 4766 |
| field_goals | own_CB | -0.013 | 0.046 | 4766 |
| field_goals | own_S | 0.008 | 0.053 | 4766 |
| field_goals | opp_OL | 0.038 | 0.035 | 4766 |
| field_goals | opp_QB | 0.006 | 0.082 | 4766 |
| field_goals | opp_RB | 0.083 | 0.105 | 4766 |
| field_goals | opp_WR | 0.062 | 0.057 | 4766 |
| field_goals | opp_TE | -0.094 | 0.092 | 4766 |
| field_goals | opp_EDGE | -0.032 | 0.060 | 4766 |
| field_goals | opp_IDL | 0.041 | 0.092 | 4766 |
| field_goals | opp_LB | 0.010 | 0.070 | 4766 |
| field_goals | opp_CB | 0.038 | 0.045 | 4766 |
| field_goals | opp_S | 0.095 | 0.055 | 4766 |
| margin | difference_OL | -1.729 | 0.380 | 2383 |
| margin | difference_QB | -3.095 | 0.818 | 2383 |
| margin | difference_RB | -2.121 | 1.109 | 2383 |
| margin | difference_WR | -1.612 | 0.584 | 2383 |
| margin | difference_TE | -1.450 | 1.044 | 2383 |
| margin | difference_EDGE | -0.861 | 0.647 | 2383 |
| margin | difference_IDL | -0.752 | 0.882 | 2383 |
| margin | difference_LB | -1.762 | 0.709 | 2383 |
| margin | difference_CB | -1.956 | 0.500 | 2383 |
| margin | difference_S | -0.002 | 0.606 | 2383 |
| total | sum_OL | -0.758 | 0.365 | 2383 |
| total | sum_QB | -2.951 | 0.831 | 2383 |
| total | sum_RB | -0.519 | 1.083 | 2383 |
| total | sum_WR | -0.565 | 0.584 | 2383 |
| total | sum_TE | -1.665 | 1.018 | 2383 |
| total | sum_EDGE | 0.764 | 0.633 | 2383 |
| total | sum_IDL | 3.127 | 0.934 | 2383 |
| total | sum_LB | 1.086 | 0.771 | 2383 |
| total | sum_CB | 1.108 | 0.516 | 2383 |
| total | sum_S | -0.469 | 0.609 | 2383 |

## Missing CB1 role effects

2026 fit, training through 2025. CB1 is the CB with the highest pre-game expected snaps × quality. Target-share effects are percentage points; YPT is yards per target. WR3 includes depth receivers. Estimates also control for aggregate missing-CB index, own missing WRs and prior net-pass ratings. Game-clustered ridge sandwich standard errors are descriptive, not causal confidence guarantees.

| role | YPT_effect | YPT_SE | target_share_pp | target_share_SE_pp |
| --- | --- | --- | --- | --- |
| WR1 | 0.282 | 0.224 | -0.298 | 0.526 |
| WR2 | 0.451 | 0.303 | -0.261 | 0.525 |
| WR3 | -0.046 | 0.226 | 0.421 | 0.201 |
| TE | 0.195 | 0.197 | -0.016 | 0.175 |

### WR1 CB adjustment off/on, identical pre-game cohort

| case | meaningful_players | median_mae | median_bias | p10_p90_coverage |
| --- | --- | --- | --- | --- |
| phase8_CB_off | 1300 | 31.415 | -2.507 | 0.798 |
| phase8_CB_on | 1300 | 31.467 | -1.832 | 0.795 |

The CB adjustment did not improve heldout WR1 MAE: 31.415 off versus 31.467 on. Its fitted role effects are implemented, but the holdout does not establish an accuracy gain. No man/zone/blitz features were added.

## Availability, contracts and limitations

Contract histories were available. Quality uses position APY percentiles from the latest contract signed strictly before the forecast season. Players lacking an eligible APY use snap-only weighting (quality 1); optional live override tiers replace that weight. Signing-year filtering is conservative but not an archived publication timestamp.

Historical availability uses the explicitly authorized zero-target-snap proxy when expected snaps were positive. It can mark healthy benchings as unavailable and is not proof of a publicly known pre-kickoff inactive. Do not interpret these historical results as fully archived-pregame forecasts. Live forecasts use injury/IR reports and overrides. Missing team-week snap feeds are never treated as roster-wide zero snaps. Prior-week coverage is required; unpublished same-week Thursday snaps do not block Sunday waves and are marked unobserved instead.

## Weekly operation and version history

New pick and prediction-log rows carry the config version and short hash. Existing rows are untouched. pick_record now displays a version breakdown. Wave selections, skipped existing locks, pending-lock display and prior-week gates remain intact.

run_weekly prints unit absences and indices, fitted stat adjustments, the reconciled score adjustment actually used, and affected player lines. Its saved counterfactual retains the new QB model and old skill-player availability while removing the new unit/CB mean shift with matched residual draws.

The DAL/PHI watcher is running every 10 minutes and still waits for Week 7 MNF to be final and PBP/player/snap feeds to publish. It never locks picks. BAL/ATL remain review holds. No Odds API calls were made for this work.

Methods and reproduction: docs/phase8.md. Full outputs: data/processed/phase8_*.csv and phase8_run.json. Frozen before predictions were preserved.
