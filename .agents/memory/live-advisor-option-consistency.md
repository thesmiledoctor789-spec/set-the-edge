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
(`computeConsistentHeadlineAR`). Gate the consistent path to *non-manual* mode only
(keyed on the manual predicate, not on whether a target build is locked) so ONLY
constrained-manual mode keeps its intentionally constrained scoring. Locked-target
mode (auto + a locked build, no manual constraints) must ALSO use the consistent
path — see the lock-invariance rule below. Make the consistent score authoritative
(no legacy `> 0` fallback) so the continuity guarantee can't silently break. Auto
mode never hard-excludes a position — every position stays visible even at a poor
(honest) AR; do not reintroduce "guardrail" hard-exclusions in auto mode.

**Lock invariance:** locking a build must NOT re-rank the options. In particular,
locking the very build auto already recommended must leave every option's AR and the
"Best" pick unchanged. The lock's legitimate effects are (1) hard-capping positions
whose count would exceed the locked build (the `lockedCounts` exclusion filter) and
(2) defending the locked build as the `topBuild` label — NOT a different per-option
scoring method. **Why:** the old locked path scored over the survivor-biased
`reliableConds + hyp` cohort (`computeExpectedAR`), which inflated off-meta picks and
flipped Best (e.g. WR→TE) the instant a build was locked. Route locked-target through
`computeConsistentHeadlineAR` like auto so the AR stays lock-invariant and continues
to match the post-pick headline.

Regression coverage lives in `tests/advisor-bugcases.mjs` (run with
`API_BASE=https://$REPLIT_DEV_DOMAIN node tests/advisor-bugcases.mjs` while the
api-server workflow is up). The continuity invariant: an option's `advanceRate`
equals the `currentAdvanceRate` returned when that pick is actually committed.
