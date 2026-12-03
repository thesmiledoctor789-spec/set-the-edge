# Private engine revision: score-aware decisions and individual QB rushing

The original frozen parameter file and manifest remain unchanged. The new
engine release identifies its reviewed core checksum and records the release
identifier on new shadow runs and kits. Existing picks and shadow runs are
not rewritten.

## Decisions

- First–third-down kicks are rejected outside end-of-half clock situations.
- In the last two minutes of regulation, trailing teams cannot punt or kick
  a field goal when it cannot tie or win. The same restriction applies
  throughout overtime.
- Interventions reuse the existing random action draw. Original snapshots
  without the new policy flag retain their original seeded behavior.

## Individual quarterback rushing

Official player allocation and engine input preparation share the same
individual-QB estimator. Only previous weeks/seasons enter the forecast.
Zero-snap bench listings do not count as observed QB rushing opportunities.

The prior uses league depth-2/3/4 replacement passing stints with at least
15 dropbacks and 50% offensive snaps, through 2023 only. Gadget-only rushing
appearances do not define the backup-passer prior. No team's prior
quarterback's rushing tendency enters a replacement's estimate.

Shrinkage uses 75 on-field non-scramble rushing opportunities, 100 dropbacks,
and 10 efficiency attempts as prior strengths. These are declared
exposure-based smoothing constants, not fitted to scores or model targets.
Designed-run yardage excludes both scrambles and kneels. Exact evidence is
extracted one season at a time with narrow parquet reads and included in
new private model bundles. Missing evidence causes an explicit error rather
than substituting a team's historical QB profile.

Engine QB attempt capture includes scrambles, designed carries and kneels.
This is outcome-neutral bookkeeping; disabled-policy and capture/trace
same-seed regression checks cover the score/team/player outcomes.

## Partial opportunity multipliers

A reduced active RB's lost carry/target share goes first to other active RBs
in proportion to their shares. It is not globally renormalized into QB/WR
opportunities. Existing fully-out-player redistribution remains unchanged.
Directional engine personnel entries are aggregated by player for transfers
and then expanded back to their original directional proportions.

## Operational boundary

News re-sims and kits are private. They do not modify locked picks or publish
public numbers. A locally prepared News result is not a production workflow
job. Publish code through the normal Publishing flow, load the new model
bundle, apply the reviewed inputs and run News in production before attaching
a production kit.

Post-ready thread copy excludes owner-uploaded coverage figures and facts
about unavailable players or backup QBs. Full source/audit details remain in
the private story data, not the exported public text.

## Private admin realism notes

The paired rerun completed all 272 games (151 from 2025 weeks 9–18; 121 from
2026 weeks 1–8), 1,000 simulations per game/version across four past-only
availability scenarios. These are previously inspected development/evaluation
samples, not a newly untouched holdout. No parameters were tuned to these
results.

Several realism misses remain. Per team-game, fourth-down attempts increased
from 1.655 to 1.942 versus 1.501 actual. Under-30 FG attempts are 0.551 versus
0.424 actual; 50–59 attempts are 0.324 versus 0.447; 60+ attempts are 0.016
versus 0.028. Drives (11.840 versus 10.814) and punts (4.394 versus 3.825)
remain high.

Absolute margins of 3 occur 8.21% versus 14.22% actual; 7 occurs 6.59% versus
8.33%; 10 occurs 5.43% versus 4.17%. Do not describe these as fixed or tune
them to score/model targets. The versioned correction fixes illegal or
meaningless kick decisions; it does not resolve all game-flow realism.

Points/margin/total MAE changes were all below 0.07 points in both seasons.
This is a descriptive comparison, not a statistical-significance claim.
