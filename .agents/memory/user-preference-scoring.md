---
name: User preference scoring in recommendations
description: How the user-preference decision component must blend profile signals without dilution or leakage
---

Rules for the Decision Engine's userPreference component (and any future personalization signal):

- **Blend only signals the user actually set.** Averaging unset signals in as neutral 0.5 dilutes a lone fade/favorite to near-nothing; a bare fade must score 0 and a bare favorite ~0.9.
- **The rank signal is ordinal, not delta-vs-consensus.** A cheat sheet is about the user's order: best-ranked *available* player scores 1.0, fading over ~24 spots of the user's own ranking. Delta-vs-consensus made "absolute" strength fail to follow the user's #1.
- **Favorite scores slightly below a #1 rank (0.9)** so an explicit top ranking always beats a bare star in absolute mode.
- **Persist only deviations.** Drag-and-drop reorder must not write rank overrides for players left at consensus position, or the engine treats the whole consensus order as user opinion.
- **Consensus rank for display/comparison = full pool (drafted included)**, not remaining players — otherwise badges drift as the draft progresses.
- **Preferences never touch pool construction, CPU simulation, or forecasts** — only the recommendation scoring path.

**Why:** each rule fell out of a failed behavior test or architect review during the Market Data + Draft Profile milestone (Aug 2026).
**How to apply:** any change to profile signals, strength weights, or new personalization inputs must re-verify: off = exact no-op, absolute = follows user's #1, untouched players keep relative order.
