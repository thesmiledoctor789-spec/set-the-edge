---
name: Stats Guy provider semantics
description: Live API sparsity and value-run timestamps must remain distinct from retrieval and metadata freshness.
---

Treat omitted per-player format values as missing, never zero. A format-complete
bulk response does not guarantee every player has every format value.

**Why:** The official bulk response example suggested complete value maps, but
the authorized live response contained sparse maps, especially for redraft.
Rejecting any absent format would reject the real dataset; filling gaps would
fabricate inputs to Power Rankings.

**How to apply:** Validate present numbers strictly, retain missing-player
identity/coverage, and let readiness reflect missing required roster values.
Replay a saved live response when fixing its parsing rather than repeating
provider requests.

Use each format's provider calculation timestamp as snapshot identity and
freshness evidence, not request time or player metadata update time.

**Why:** Stats Guy explicitly documents that unchanged valuesAsOf means an
unchanged dataset, and that redraft calculations can freeze outside the season.
Old redraft values may be stale without indicating a failed provider request.

**How to apply:** Keep provider and retrieval timestamps separate, reuse the
same value-run snapshot, and distinguish age warnings from refresh failures.