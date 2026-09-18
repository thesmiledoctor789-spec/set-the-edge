---
name: Shared nav disclosure state ownership
description: Why the cross-product navigation menu's open state lives in the component rather than in CSS hover/focus rules.
---

A disclosure menu in shared navigation must derive its visibility from one
component-owned open state. Presentation rules must not independently reveal it
on `:hover` or `:focus-within`, and pointer affordances must set the same state
the trigger does.

**Why:** when CSS revealed the menu on `:focus-within`, returning focus to the
trigger after Escape re-exposed the collapsed links to assistive technology even
though they looked hidden. The trigger reported collapsed while the links stayed
reachable — a mismatch no screenshot catches.

**How to apply:** any time the shared product navigation or a similar shared
disclosure gains a new interaction (hover intent, touch, submenu), route it
through the existing state rather than adding a CSS reveal selector. Instances
rendered more than once on a page (responsive desktop/mobile copies) also need
per-instance menu ids, not a hardcoded one.

Responsive disclosure containers must wrap links rather than put an absolute
submenu inside horizontal scrolling. At narrow widths, anchor the submenu to
the full navigation width rather than an edge-adjacent wrapped trigger.

**Why:** horizontal overflow also clips vertical overflow, and wrapping the
outer row alone does not constrain an unwrappable inner navigation.

**How to apply:** check both closed navigation and open submenu bounds at narrow
widths; a closed-header screenshot cannot establish submenu usability.

Test the real pointer sequence, not just an isolated synthetic click:
mouseenter can open a hover-enabled disclosure before its trigger receives click.

**Why:** a click-only component test passed while real browser clicks opened on
mouseenter and immediately closed on click. Making every pointer click open is
not sufficient either: it breaks the second-tap toggle on touch devices.

**How to apply:** distinguish an automatic hover-open from a prior deliberate
open; cover first pointer activation, repeated clicks/taps, keyboard toggles,
and Escape against the same component-owned state.
