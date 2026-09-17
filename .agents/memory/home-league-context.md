---
name: Home league context
description: Why Home uses explicit URL selection instead of a remembered or automatic league.
---

The public Home must remain a product landing page for both guests and signed-in
users. It must not remember a current league or silently choose the first league.
Saved team selection is separate and remains authoritative per league.

**Why:** The user replaced the personalized root dashboard with a shared landing
experience, while explicitly requiring reusable dashboard logic and saved League
state to survive. Earlier URL-based dashboard selection was a narrow exception,
not permission to create a global remembered league.

**How to apply:** Home CTAs lead signed-in users to their league library, not an
automatically selected League. If preserved dashboard components are reused,
resolve explicit links only against accessible leagues; URL values are navigation
inputs, never access authorization.