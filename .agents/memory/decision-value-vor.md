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

**How to apply:** Recommendation utility in decision products must condition
replacement level on the acquiring roster's startable slots, never on raw or
pool-global points. Keep that utility separate from quoted market asset value.
Repeat the same replacement threshold for every virtual slot at a position,
including configured K/DST slots. Attribute explanations to the actual
before/after selection removed: a rostered removal is an upgrade; removing a
virtual starter/FLEX/superflex replacement uses that slot label. The user
explicitly rejects hard caps/rules — behavior must emerge continuously from
roster construction.

## Trade calculator distinction

The League IQ trade calculator deliberately keeps raw market asset value
dominant (70–80%) and roster utility secondary (20–30%). Do not replace its
raw-value output with VOR or let fit erase a major asset-value disadvantage.

**Why:** The user explicitly requested a player-value calculator adjusted for
roster needs, rather than a needs-only recommendation engine.

**How to apply:** Use legal lineup and replacement analysis for the fit
component. Keep before/after utility and raw asset-value totals separate,
label estimated replacement availability, and do not treat user ranking-set
tiers as authoritative tiers for an unrelated league market snapshot.

Trade replacement estimates must use the full compatible market population
with verified positional metadata, not only the synchronized roster population.

**Why:** A real 14-team league had enough quoted QB/TE players in the market,
but its rostered subset did not reach the replacement threshold, withholding all
fit results. A one-based replacement rank also must be converted to a zero-based
array index to avoid rejecting exactly sufficient coverage.

**How to apply:** Keep the same selected-format value source for raw and fit;
distinguish estimated replacement value from confirmed free-agent availability.
