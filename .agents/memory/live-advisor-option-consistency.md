---
name: Live advisor option↔headline consistency
description: Why per-option AR in liveAdvisor.ts must mirror the post-pick headline computation rather than score over its own cohort.
---

# Per-option AR must mirror the post-pick headline

In `artifacts/api-server/src/lib/liveAdvisor.ts`, the per-option pick-card AR and
the post-pick "headline" AR are two views of the SAME quantity: "what advance rate
do I get if I take position X?". They must be computed by the identical path or the
card will advertise one number and the headline will show another after the pick is
committed.

**The rule:** an option's displayRate (in unconstrained/auto mode) must be computed
by reproducing the headline path for `picks + [the hypothetical pick]` — i.e. resolve
conditions for the *new* pick list via the normal cascade (personalized || reliable,
then firstOnly/smart/reliable fallback) and run the same expected-AR averaging. Do
NOT score options over an ad-hoc cohort like `[reliableConds(oldPicks) + oneHypotheticalCondition]`.

**Why:** scoring over `reliableConds + hyp` pins a single survivor-biased condition
(e.g. "took 2nd QB by R5") on top of the *old* picks' broadened cohort. That cohort
is self-selected (aggressive early-QB teams) and inflates off-meta picks, AND it
differs from the cohort the headline uses after the pick — producing both inflation
and a visible discontinuity (observed ~38% option → 16.6% headline).

**How to apply:** keep the headline computation factored so options can reuse it
(`computeConsistentHeadlineAR`). Gate it to unconstrained scoring only
(`!effectivePredicate && !lockedCounts`) so constrained-manual and locked-target
modes keep their intentionally constrained scoring. Make the consistent score
authoritative (no legacy `> 0` fallback) so the continuity guarantee can't silently
break. Auto mode never hard-excludes a position — every position stays visible even
at a poor (honest) AR; do not reintroduce "guardrail" hard-exclusions in auto mode.

Regression coverage lives in `tests/advisor-bugcases.mjs` (run with
`API_BASE=https://$REPLIT_DEV_DOMAIN node tests/advisor-bugcases.mjs` while the
api-server workflow is up). The continuity invariant: an option's `advanceRate`
equals the `currentAdvanceRate` returned when that pick is actually committed.
