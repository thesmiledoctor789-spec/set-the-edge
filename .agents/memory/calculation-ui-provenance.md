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

Do not reconstruct SOS observation counts or opponent lists from record games
or independently fetched overview matchups.

**Why:** Record games can differ from qualifying SOS games, and raw overview
completion evidence deliberately differs from DraftIQu's derived finalization.
The user requires UI-only work to preserve the validated calculation contract.

**How to apply:** Show unavailable evidence explicitly until that same
calculation response supplies it. Displaying an SOS value does not authorize
inventing the observation list behind it.