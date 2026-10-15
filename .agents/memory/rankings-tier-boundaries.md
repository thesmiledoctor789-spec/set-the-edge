---
name: Rankings tier boundaries
description: Why Rankings uses one canonical order with movable tier separators.
---

List cross-tier moves transfer only the moved player into the destination tier.
Never preserve fixed tier sizes by changing other players' memberships.

**Why:** The user reported fixed-size tier slots as a bug: promoting one player
must not force another out. This supersedes the previous slot-preservation policy.

**How to apply:** Within-tier filtered moves replace visible slots only;
cross-tier moves insert the player at the target and preserve every other
player's relative order and membership. Drag targets determine membership even
when dropping at a boundary leaves the overall player order unchanged.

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