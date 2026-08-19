---
name: Advisor evidence state revision
description: How to prevent post-draft reports from attributing stale recommendation evidence to a rapid pick.
---

# Persisted advisor evidence must match the full decision state

**The rule:** Only attach recommendation rank and explanation evidence to a
committed pick when the displayed evaluation is tagged with, and still matches,
an immutable fingerprint of every Decision Engine input. That includes the
complete draft/pick state and scoring-relevant Draft Profile content—not merely
the current pick number, history length, or a client timestamp.

**Why:** React commits changed inputs before passive effects clear stale
evaluations. A rapid pick can therefore occur during a one-render window where
the UI still holds a previous evaluation. Draft Profile sync creates the same
window independently of the draft clock, and exact-timestamp server-wins merges
mean `updatedAt` alone is not a sufficient content identity. Persisting that
stale rank would make a later report falsely claim the advisor supported the
pick in its actual state.

**How to apply:** Store the decision-state fingerprint alongside each
recommendation result and synchronously compare it with the current draft and
profile before creating a pick snapshot. Reject mismatches rather than relying
on an effect to set loading state. Regress both rapid consecutive picks and
same-timestamp profile-content changes.