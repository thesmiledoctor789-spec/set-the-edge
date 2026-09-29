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

New data sections that share the league's freshness indicator must not silently
skip failed provider reads while the overall synchronization reports success.

**Why:** Keeping an old snapshot protects data, but a successful shared sync
indicator would falsely suggest that retained section was refreshed too.

**How to apply:** Require a complete source scan before replacing its snapshot,
including successful empty scans; route failures through the existing sync
failure state rather than adding a separate freshness policy.

When expanding which transaction categories a snapshot retains, record capture
coverage explicitly. A successful older, narrower snapshot does not prove that
newly supported categories were empty.

**Why:** The original trade-only capture discarded other transaction types even
though the provider endpoint returned them. Reinterpreting that retained data as
a complete activity history would turn unobserved activity into false emptiness.

**How to apply:** Preserve older trade reads, but mark newly supported history
unavailable until a successful scan explicitly establishes the broader coverage.

Automatic refresh must recheck freshness after acquiring the same durable lock
as manual sync, not only at initial admission. Recover orphaned RUNNING attempts
only while holding that lock.

**Why:** A manual or other-process sync can complete between admission and lock
acquisition, otherwise causing another unnecessary provider pull. Elapsed time
alone cannot distinguish a crashed worker from a slow active provider call.

**How to apply:** Keep failure retry backoff separate from successful freshness.
StatsGuy's daily limit is provider-global and uses the UTC calendar date of
successful completion; failed pulls must not advance that successful clock or
discard accepted values. See global-statsguy-daily.md for migration semantics.