---
name: Rankings tier boundaries
description: Why Rankings uses one canonical order with movable tier separators.
---

Once tiers exist, List reorder uses the destination rank slot's tier rather than
letting assignments produce interleaved tiers.

**Why:** List and Tier views must expose one identical linear ranking. Keeping
every player's old assignment during a cross-boundary list move would make tier
grouping disagree with that ranking.

**How to apply:** Preserve slot boundaries for list operations. Within-tier
filtered moves replace visible slots only; cross-tier moves preserve hidden
players' relative order and membership.

Separator operations must never move players: moving a boundary changes
membership, and reordering tier labels swaps their identities at boundary slots.

**Why:** The user replaced grouped tier movement with continuous-ranked-list
semantics. Moving whole tier groups would silently change their personal ranks.

**How to apply:** Preserve existing assignments on read/copy. New empty tiers are
a manual starting point, not methodology. Never let market comparison sorts or
filtered presentation become a second persisted ordering.

Automatic allocation is allowed only through the user's explicit Generate Tier
List action, not initialization or opening Tier View.

**Why:** Empty initial tiers preserve user control; the later requested generator
is an optional convenience, not a new ranking methodology.

**How to apply:** Generate from the full current personal order and existing tier
configuration only. Never use market values or filtered results as its input.