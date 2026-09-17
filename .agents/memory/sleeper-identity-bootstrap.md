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
roster IDs. Preserve established and disabled mappings; report unsafe identities
instead of matching names. Reconcile nullable identities separately from roster
composition so unchanged snapshots do not remain unresolved after population.