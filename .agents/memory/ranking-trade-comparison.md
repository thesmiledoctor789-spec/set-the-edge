---
name: Ranking trade comparison
description: Positional market comparison and untiered trade-target semantics.
---
Market Difference is intended to find trade targets. Untiered players are not
expressed trade preferences: display no difference score and sort them after
scored players, rather than letting large tail rank gaps dominate.

**Why:** The user explicitly wants useful trade targets, not low-ranked untiered
players promoted because of large overall-rank gaps.

**How to apply:** Offer overall and positional comparison. Market positional
ranks must use the full baseline, not the saved subset; user positional ranks
must use the full working order, not search or position-filter results.
