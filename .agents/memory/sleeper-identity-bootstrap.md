---
name: Authoritative Sleeper identity bootstrap
description: Why legacy canonicals without provider mappings must not be merged by name during roster-scoped identity population.
---

Treat the authoritative Sleeper ID as the identity bridge, never a matching
display name or an `identity_source` label on a legacy canonical row.

**Why:** Real-league validation found canonical records with a Sleeper source
label but no provider-ID mappings and no discoverable population provenance.
Names and source labels could not safely establish which provider ID belonged
to those records. Preserving them separately is safer than merging identities.

**How to apply:** Keep population explicit and scoped to an existing league's
roster and retained transaction IDs. Preserve established and disabled mappings; report unsafe identities
instead of matching names. Reconcile nullable identities separately from roster
composition so unchanged snapshots do not remain unresolved after population.

Use authorized Sleeper sync acceptance as well as market refresh as atomic
identity-repair boundaries, rather than incidental reads, startup seeds, or
production SQL backfills.

**Why:** Production's published League schema initially contained retained
rosters but none of development's separately populated canonical identities.
An operator-only population script made development look healthy without giving
customers a working recovery path. Transaction-only players also need names.
Market refresh can finish before newly added roster players arrive, and its
daily cooldown then prevents it from repairing those new identities promptly.

**How to apply:** Validate first-use refresh against empty identity tables and
retained league data. Keep incoming-roster identity reconciliation inside sync
acceptance, independent of market refresh ordering. Keep market acceptance
atomic; do not reimport transactions or replace immutable provider values/timestamps.

Previously unresolved immutable market rows can gain a read-time association
through a unique active current provider-ID mapping. Never resolve ambiguous
evidence this way, or rewrite the historical row's identity status or quote.

**Why:** Identity may become known after a valid market snapshot was accepted.
Waiting for another daily pull needlessly withholds already available quotes;
rewriting the old snapshot destroys its original identity-resolution evidence.

**How to apply:** Use the same verified association in roster displays, ranking
baseline, trade values, and replacement pools. Preserve raw nulls and existing
non-factor semantics; new identity knowledge does not create a new numeric quote.