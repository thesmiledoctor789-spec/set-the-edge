---
name: Market simulator eligibility guards
description: Why hard roster-balance gates in ADP-driven draft simulators must be value-guarded, and which rules must never be waived.
---

Rule: in a market-only (ADP-driven) draft simulator, any hard eligibility gate that shrinks the candidate pool (depth rules, flex gates) must be value-guarded — apply the strictest rule tier only if its best available ADP is within a small reach window (~6 picks) of the best base-eligible ADP; otherwise relax and let soft weight penalties handle balance.

**Why:** hard gates without a value guard funnel picks into whatever positions remain eligible, forcing huge market reaches (TEs drafted ~47 picks early once RB/WR slots filled). Conversely, balance cannot rest on probabilistic gates alone — two lucky rolls produced a pure RB×4 draft start.

**How to apply:** keep two rule classes: (1) never-waived base rules for outcomes no human produces — position caps, a hoarding cap (surplus < flex capacity + 1 while starters unfilled, superflex counting toward QB only), and a mono-position block (roster of 3+ all one position can't add a 4th); (2) value-waivable shaping rules (depth, flex gate) chosen per pick via the reach-window tier selection. Keep a dead-end relaxation fallback below everything. Validate both directions: market alignment (avg pick vs ADP outliers) AND balance suites across league shapes — fixing one regresses the other unless both are asserted.

Also: in seeded simulation engines, never let a subordinate scoring module consume rng draws for components that don't affect the outcome (e.g. a zero-weighted random score) — it silently shifts every seeded reproduction. Gate rng consumption on the component actually participating.
