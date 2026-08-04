---
name: Global hotkeys must be overlay-gated
description: Draft-room keyboard shortcuts (Enter drafts a player) once fired underneath open dialogs/sheets/popovers and focused buttons.
---
Rule: any global keydown shortcut that triggers a consequential action (e.g. Enter drafts the highlighted player) must (a) bail if any Radix overlay is open — check `[role="dialog"][data-state="open"]` or `[data-radix-popper-content-wrapper]` — and (b) only act when focus is in its own context (its search input, body, or its list container), never a focused button/select/link.

**Why:** Architect review flagged a launch-blocking accidental-draft path: Enter pressed inside the detail sheet, compare dialog, or on any focused control could draft the wrong player mid-draft.

**How to apply:** Whenever adding document-level key handlers with side effects, gate on overlay presence and focus target; regression-test Enter inside every overlay.
