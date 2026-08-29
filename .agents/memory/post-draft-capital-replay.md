---
name: Post-draft capital replay
description: Rules for deterministic pick-time Draft Capital Efficiency grading from retained draft history.
---

Post-draft capital grading must replay only retained draft evidence and attribute selections by the actual owner. A user's next opportunity means their next discretionary pick, not an auto-applied keeper or an unmatched placeholder.

**Why:** Treating a keeper or placeholder as the next decision point shortens the wait window, leaves intervening players falsely available, and inflates positional replacement quality. Fetching current data would also make an archived grade change over time.

**How to apply:** Use chronological pick history and pick-time player snapshots. Keep every intervening selection in the unavailable-player set, but exclude keepers and placeholders when locating the next user decision. Never rerun the advisor or query current market data.