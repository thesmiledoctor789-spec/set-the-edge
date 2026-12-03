# Phase 9: report-only diagnostic

Frozen Phase 8 forecasts, original pre-game QB identities, restricted after the fact to projected starters who actually started. This is a conditional diagnostic, not a fair replacement for the full pre-game evaluation. Bias is median minus actual. Coverage is the inclusive p10–p90 interval. No fit, model configuration, or forecast changed. Historical unit availability retains the authorized outcome-derived zero-snap proxy; it is not archived pre-kickoff inactive information.

## QB yards

```
   season       stat    n       bias       mae  coverage
2024–2026 pass_yards 1168  -8.202483 58.141695  0.896404
2024–2026 rush_yards 1168  -6.380993 12.433219  0.748288
     2024 pass_yards  486  -8.417695 58.627572  0.886831
     2024 rush_yards  486  -7.332305 13.367284  0.726337
     2025 pass_yards  490  -5.146939 56.824490  0.910204
     2025 rush_yards  490  -5.990816 12.019388  0.748980
     2026 pass_yards  192 -15.455729 60.273438  0.885417
     2026 rush_yards  192  -4.968750 11.125000  0.802083
```

## Latest fitted unit effects

Positive missing index means more personnel absent. Effects are target units per +1 missing-unit index, conditional ridge associations, not causal estimates. Sacks are sacks taken by the offense. Points here are the stat-head coefficient, not the separately reconciled margin/total score change.

```
 prediction_season        target  feature    effect  standard_error  training_max_season  observations                                  units                                              inference
              2026        points   own_OL -1.264826        0.268467                 2025          4766 target units per +1 missing-unit index game-clustered ridge sandwich; descriptive, not causal
              2026        points   opp_CB  1.562188        0.366465                 2025          4766 target units per +1 missing-unit index game-clustered ridge sandwich; descriptive, not causal
              2026         sacks   own_OL  0.211751        0.053431                 2025          4766 target units per +1 missing-unit index game-clustered ridge sandwich; descriptive, not causal
              2026         sacks opp_EDGE -0.154422        0.081935                 2025          4766 target units per +1 missing-unit index game-clustered ridge sandwich; descriptive, not causal
              2026 passing_yards   own_OL -3.492940        2.070919                 2025          4766 target units per +1 missing-unit index game-clustered ridge sandwich; descriptive, not causal
              2026 passing_yards   opp_CB  9.548407        2.691294                 2025          4766 target units per +1 missing-unit index game-clustered ridge sandwich; descriptive, not causal
```
