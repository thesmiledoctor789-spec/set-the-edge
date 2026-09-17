---
name: Home league context
description: Why Home uses explicit URL selection instead of a remembered or automatic league.
---

Home may use an explicitly linked league ID in its URL, but must not remember a
current league or silently choose the first league.

**Why:** Phase 11B found that the existing current-league context belonged only to
League Hub routes. The user explicitly approved URL-based dashboard links as the
small exception to the original reuse-only scope, not a new selection-persistence
system. Saved team selection is separate and remains authoritative per league.

**How to apply:** Preserve the no-selection state on plain Home visits. Resolve
explicit links only against the signed-in user's accessible leagues; treat URL
values as navigation inputs, never as access authorization.