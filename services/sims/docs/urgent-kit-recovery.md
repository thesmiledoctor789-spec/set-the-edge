# Retained-Final kit recovery

## Fault boundary

The reported `actual 19 / desired 15` failure was the saved **CHI Kalif Raymond
receiving-yards median** versus a new inference result, not a 19–15 replay score.
The assertion ran in official forecast reproduction, before the PBP engine,
play log, conversions, or renderer ran. PAT/2PT double-counting did not cause
that failure.

The CIN/ATL counterpart was **ATL Austin Hooper receiving-yards median: 6 saved
versus 3 under the newer usage policy**. Restoring the retained policy reproduces
both games without changing the forecast tolerance.

The individual-usage input revision was being applied retrospectively while
reconstructing old Finals. New forecasts now explicitly record their usage
policy. Kit reconstruction scopes the old policy to Finals that predate that
revision; ordinary inference continues to use the new personal-usage inputs.

Offline reproduction also exposed differences between recomputed availability
indices and the indices captured by the official Final. Kit reconstruction
reuses those captured inputs through an isolated adapter. It does not change
coefficients, replace a Final, or treat unknown values as zero. All original
strict forecast checks must still pass afterward.

## Trace switch and checks

`PBP_REPLAY_TRACE_DETAILS=false` disables the additional kickoff, conversion,
timeout and punt-detail observations. An explicit `trace_details` argument
allows regression tests to exercise both paths. Normal bulk runs never collect
those details, even when the environment switch is on.

Conversion events are annotations on touchdown rows. Their points are already
included in the row's scoreboard; they do not increment it again. There are no
new independent PAT/2PT scoring rows.

Checks retain forecast `atol=1e-9, rtol=0` and exact engine-draw equality.
Additional per-play scoreboard checks identify the team, points, play number,
trace step and quarter. Forecast reproduction errors explicitly say that they
occur before replay play 1, rather than falsely naming a scoring play.

## Repeatable private verification

`python -m scripts.urgent_kit_review --job <retained-job-id>` reconstructs a
private kit from an exported production record without writing the database,
locking, refreshing odds or publishing. Its working files stay under the
ignored `generated-artifacts/urgent-tb-chi/` directory.

`python -m scripts.verify_urgent_trace` verifies the retained TB/CHI and CIN/ATL
Finals, using seed 1102 and 5,000 simulations each. It compares no trace,
details off and details on: scores, team draws and player draws must be exact,
and every traced scoreboard must reconcile.

The initially delivered TB/CHI thread and videos use **details off**. Re-enabling
the switch after both regressions pass must not replace those delivered files.
Production code changes still require the normal user-initiated Publish flow.

## Verified results

Both retained Finals pass strict reproduction. Seed 1102, 5,000 simulations per
game, with no trace / details off / details on produced identical team and player
draws and reconciled every play's scoreboard:

| Game | Selected Index | Passing Candidates | Distance | Replay Score |
| --- | ---: | ---: | ---: | --- |
| TB at CHI | 1425 | 511 / 5000 | 0.423888 | TB 17, CHI 24 |
| CIN at ATL | 4142 | 210 / 5000 | 0.348403 | CIN 23, ATL 20 |

The extra-detail switch was re-enabled only after these checks passed. Local
full-suite verification passed 625 tests, including both real retained-game seed
cases; 13 renderer tests passed. Normal bulk inference remains free of trace
detail collection.
