---
name: Rankings tier boundaries
description: Why list moves use tier slots and filtered tier moves preserve hidden membership.
---

Once tiers exist, List reorder uses the destination rank slot's tier rather than
letting assignments produce interleaved tiers.

**Why:** List and Tier views must expose one identical linear ranking. Keeping
every player's old assignment during a cross-boundary list move would make tier
grouping disagree with that ranking.

**How to apply:** Preserve slot boundaries for list operations. Within-tier
filtered moves replace visible slots only; cross-tier moves preserve hidden
players' relative order and membership. Moving an entire tier deliberately moves
all its members, including filtered-out players; make that distinction explicit.