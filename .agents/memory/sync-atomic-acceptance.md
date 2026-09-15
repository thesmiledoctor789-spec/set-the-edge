---
name: Atomic synchronization acceptance
description: Transaction and connection boundaries for provider synchronization and its audit history.
---

Accept provider data and its terminal sync result in the same transaction, using
the same checked-out connection. Reuse the advisory-lock session for persistence;
do not acquire another connection while holding it.

**Why:** Separate connections can self-block on the same run row or exhaust the
pool under concurrent syncs. Separately committed result metadata can describe
newly accepted data as failed. A lost COMMIT acknowledgement also leaves the
outcome uncertain, so error handling must never overwrite a terminal result.

**How to apply:** Keep provider network calls outside the transaction. Commit
accepted snapshots, revisions, and result metadata together. After rollback,
record failure only if the attempt is still RUNNING. Apply this boundary when
adding future providers or changing synchronization persistence.