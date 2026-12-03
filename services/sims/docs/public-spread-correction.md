# Public spread correction

The Phase 16 evaluator mistakenly treated home-positive market margins as home
betting handicaps. It also selected the wager again at display time. Historical
publication payloads sometimes have a newer `published_line` than the actual
retained wager in `locked_pick` or `grade`.

The correction reads the retained wager verbatim, normalizes its handicap into a
home-positive margin for comparison, and grades the selected team's final margin
plus the retained handicap. Total grading likewise uses the retained direction
and entry total. Missing wagers/prices are not invented. Future reviewed
publications without a lock retain a separate selection at publication time.

Winner comparisons use model win probability and paired de-vigged moneyline
prices when retained, otherwise explicitly unavailable. Never infer moneyline
probability from a spread.

## Audit

Read-only production export on 2026-11-10: 47 publication versions, 15 games,
all Week 9. No Week 8 publication rows exist in this database.
Reproducible exported-data audit: `python -m scripts.audit_public_spreads`.
Inputs/output are in `generated-artifacts/spread-audit/`; not committed.

ATS corrections W→L: ARI@SEA, DET@MIA, JAX@BAL, NYJ@KC, TB@CHI.
Total correction L→W: ARI@SEA (retained Under 41.5).
No winner grades change. ATS record becomes 9–6 instead of 14–1.
All 15 retained selections agree with the model/market direction and every
available retained ATS edge agrees with the corrected absolute difference.

## Publish

Publish the Python admin/worker and React public frontend together. This fix has
no schema migration. Existing publication maintenance recomputes derived
display/grade snapshots every 30 seconds when the workflow worker is enabled
and its model bundle loads. Original publication rows and locks are never
updated/deleted; corrections are appended as system updates, excluded from the
pre-kickoff selection cutoff.

After publishing, confirm the worker is healthy, then reload public Games and
Record. JAX@BAL must show BAL +10, JAX -10.0 market, JAX -7.2 model, 2.8 value,
and L. If maintenance is unhealthy, do not treat the old record as corrected.
No production writes or deployment were performed during the audit.
