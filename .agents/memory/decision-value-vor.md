---
name: Decision Engine value must be user-conditioned VOR
description: Why the recommendation value component uses value-over-replacement conditioned on the user's roster, not raw fantasy points.
---

**Rule:** In the redraft Decision Engine, the "value" component is
user-conditioned value over replacement, not pool-normalized raw fantasy
points. Complete the user's roster with virtual players at the league
replacement threshold, optimize the lineup across dedicated, FLEX, and
superflex slots, then value a candidate only by the lineup points added.

**Why:** Raw fantasy points made QBs dominate value (QBs score the most raw
points), so a QB2 outranked genuine needs like RB3. A first fix using only
league-wide demand baselines still failed: a QB2 is genuinely valuable to
QB-needy *opponents*, so his pool-level VOR stays high — the baseline must
reflect what the *user's* lineup can actually start. A position-local
"weakest incumbent" floor also fails when an incumbent can slide from a
dedicated slot into FLEX/superflex; slot-aware lineup optimization captures
that opportunity without bans or named-player exceptions.

**How to apply:** Any future decision product (trade, waiver, start-sit)
scoring "value" of acquiring a player must condition replacement level on
the acquiring roster's startable slots, never on raw or pool-global points.
Repeat the same replacement threshold for every virtual slot at a position,
including configured K/DST slots. Attribute explanations to the actual
before/after selection removed: a rostered removal is an upgrade; removing a
virtual starter/FLEX/superflex replacement uses that slot label. The user
explicitly rejects hard caps/rules — behavior must emerge continuously from
roster construction.
