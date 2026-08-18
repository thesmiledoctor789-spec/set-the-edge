---
name: Traded draft picks = ownership overrides
description: Design rule for traded/missing draft picks in snake drafts — ownership map, not schedule changes.
---

Rule: model a traded draft pick as an ownership override (overall pick → owning teamId), never by mutating the snake schedule. The chronological slot never moves; only who makes the selection changes.

**Why:** every downstream system (forecast, recommendations, CPU simulation, live sync) keys off "team on clock". If the clock consults the override map, they all see the corrected pick schedule with zero engine-specific changes — no "round N strategy" hacks needed.

**How to apply:** derive the on-clock team from the override map at every clock advance; record the original slot owner on the pick for board placement (traded picks render in the original slot's column showing the actual picker); resolve keepers to a pick their team actually OWNS in the round (own untraded or received; error if none). Any "user's next pick" computation must scan overalls with the ownership helper, not slot arithmetic — grep for snake-slot math when adding features.
