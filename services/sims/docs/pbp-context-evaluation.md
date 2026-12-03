# Private PBP context evaluation

## Scope

Only the independent beta engine and its research reports change. Original
fitted models, official pick logs, grading, publication and public pages remain
separate. Reference-model points and yards are evaluation/anchoring targets,
never raw-engine training labels.

## Estimation

- Separate outcome regressions select penalties by chronological, opportunity-
  weighted play-outcome losses. A 2025 forecast tunes on 2023–2024; Week 9 2026
  can tune on 2023–2025. Current-season fitting uses only earlier weeks.
- QB completion, scramble and NGS time-to-throw profiles shrink to league
  estimates using held-out selected pseudocounts.
- PFR pressure/blitz profiles and existing Phase 8 OL/EDGE/IDL indices enter the
  outcome regressions. PFR pressure changes are centered onto the participation
  pressure scale used by the conditional event kernels.
- QB coverage YPA changes team passing efficiency. Receiver coverage YPT changes
  within-team relative weights; the same matchup effect is not multiplied into
  the team total twice. Player splits use only admissible 2022–2025 participation.
  The private calibrated 2026 upload is not used for 2025 predictions.
- Fourth-down go-over-expected uses down-distance/field-position cells and
  sample-size shrinkage. This is not a full clock/score-aware coaching model.
- The last observed pre-cutoff kicker supplies a distance-binned FG curve,
  shrunk toward the league curve with a held-out selected pseudocount.
- Neutral pace is measured from the simulator, not assumed to be 64 plays.
  Completion-probability changes preserve the distinction between yards per
  attempt and yards per completion.
- Additional conversion regressions estimate red-zone TD and outside-red-zone
  chain-moving residuals against past-season state baselines. They adjust
  conditional gain-distribution tails, not final scores. Their penalties use
  the same held-out observed-play objective.

## Data limitations

Historical Phase 8 missing-player indices retain the owner-authorized zero-snap
availability proxy; these are not archived pre-kickoff injury reports.
The 2026 weekly-roster refresh now contains Week 8. A fresh PFR request still
contains only one Week 8 game, so most teams' pressure/blitz observations end
earlier. Incomplete feature/label joins are excluded from fitting rather than
filled with invented no-absence or no-pressure observations. All 544 2025
team-games remain in the acceptance comparison.

Coverage shell rates are not separate per-play scheme effects in this adapter;
the wired player splits use man/zone/other. Cold-start players use their overall
prior and are labeled as such.

## Outputs

`data/processed/pbp_beta/bias-baseline/` preserves the starting recheck.
`context-evaluation/` contains the first complete context run.
`conversion-evaluation/` contains the subsequent conversion/coverage run.
Each run saves point/yard comparisons, selected penalties, wiring tables,
swap results and anchoring traces. `summary.json` is the machine-readable gate.
Do not describe a completed run as accepted unless all required checks pass.
