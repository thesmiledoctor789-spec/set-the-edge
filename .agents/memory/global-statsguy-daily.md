---
name: Global StatsGuy daily policy
description: UTC-day policy and non-destructive migration from format-specific snapshots.
---

One successful StatsGuy bulk retrieval per UTC calendar day serves all market
consumers; league-specific roster/format adjustments do not own refresh state.
This supersedes the older rolling-24-hour rule.

**Why:** A global request cooldown with league-format persistence left other
leagues and Rankings stale despite a successful bulk retrieval.

**How to apply:** Preserve raw multi-format evidence and historical ranking
snapshots. League settings select a read-time projection, not another provider
request or independently refreshed snapshot.

Honor an already-successful legacy bulk request on the migration day. Do not
reset the provider clock or fabricate a global snapshot from selected-format
legacy rows to make migration tests pass.

**Why:** Legacy rows retain only selected-format values, not the full bulk
payload; reconstructing other formats would invent evidence, and another pull
would violate the requested daily policy.

**How to apply:** Retain legacy fallback until the next eligible UTC window,
separate isolated-fixture cross-league proof from real-provider browser evidence,
and keep the user's publishing gate explicit until the latter is observed.

Cross-league acceptance requires exact consumer snapshot IDs matching the
persisted active revision, with raw-row provenance—not merely matching UI values.

**Why:** The user explicitly confirmed that shared persisted-version evidence,
rather than independent page refetches, is the architectural deployment gate.

**How to apply:** Compare both leagues, current Rankings and trade provenance
against the database pointer and immutable rows; account for contextual
adjustments without requiring different league formats to have equal prices.