---
name: Calculation UI provenance
description: Keep displayed calculation results and their input metadata atomic across refreshes.
---

Keep a calculated response intact until its replacement read succeeds. Show
manual input-refresh outcomes separately rather than merging new input metadata
into the old calculation.

**Why:** Updating only market-value metadata can falsely make an old Power Score
appear calculated from newly retrieved values. Independent overview queries can
also be newer than the inputs used for the displayed calculation. Historical
failure records are not proof that the latest attempt failed.

**How to apply:** Use calculation-response freshness for the displayed rankings;
label current league state separately. Preserve usable cached calculations on
refresh failure, show the failure explicitly, and compare attempt chronology
before describing a failure as the latest outcome.