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

Do not hold a checked-out client while calling a reader that independently
checks out another client. Complete the independent read first, pass a shared
client where supported, or release the synchronization client before building
the response.

**Why:** At pool capacity, every request can hold one connection while waiting
forever for a second. This can stall unrelated endpoints as well as leave
synchronization locks held. Correct transaction boundaries alone do not prevent
this read-composition deadlock.