---
name: Deduplicated roster recency
description: Distinguishing first capture from the last accepted observation of a roster composition.
---

Select the current deduplicated roster by its last accepted observation, not
solely by its first capture timestamp. Preserve first capture as historical
metadata while refreshing observation recency within the acceptance transaction.

**Why:** A lineup can change from A to B and back to A in the same scoring period.
Reusing A's existing snapshot without renewing its recency incorrectly leaves B
as the apparent current roster. Creating duplicate content instead defeats
idempotent synchronization.

**How to apply:** Keep this distinction when changing roster synchronization,
read projections, or future league-aware analytics. Roster content deduplication
must not suppress independent record/points updates.