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

Use the authorized market refresh as the identity-repair boundary, rather than
an incidental read, startup seed, or production SQL backfill.

**Why:** Production's published League schema initially contained retained
rosters but none of development's separately populated canonical identities.
An operator-only population script made development look healthy without giving
customers a working recovery path. Transaction-only players also need names.

**How to apply:** Validate first-use refresh against empty identity tables and
retained league data. Keep identity reconciliation and market acceptance atomic;
do not reimport transactions or replace immutable provider values/timestamps.