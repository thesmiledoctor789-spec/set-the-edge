---
name: Decision Engine value must be user-conditioned VOR
description: Why the recommendation value component uses value-over-replacement conditioned on the user's roster, not raw fantasy points.
---

**Rule:** In the redraft Decision Engine, the "value" component is value over
replacement, not pool-normalized raw fantasy points, and the replacement
baseline is conditioned on the user's roster: pure-depth players (those not
filling any of the user's starter/flex appetite) are measured against the
user's weakest incumbent at that position.

**Why:** Raw fantasy points made QBs dominate value (QBs score the most raw
points), so a QB2 outranked genuine needs like RB3. A first fix using only
league-wide demand baselines still failed: a QB2 is genuinely valuable to
QB-needy *opponents*, so his pool-level VOR stays high — the baseline must
reflect what the *user's* lineup can actually start. Also: with zero
remaining demand at a position the baseline must be 0 (no replacement
consumed), not the best available player's points, or upgrades get zeroed.

**How to apply:** Any future decision product (trade, waiver, start-sit)
scoring "value" of acquiring a player must condition replacement level on
the acquiring roster's startable slots, never on raw or pool-global points.
The user explicitly rejects hard caps/rules — fixes must be smooth
consequences of roster construction. Validated by scripted top-rec drafts
across seeds (no premature backup QB/TE tops recommendations before the
tail rounds).
