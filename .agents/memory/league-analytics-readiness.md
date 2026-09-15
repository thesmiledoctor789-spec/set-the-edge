---
name: League-relative analytics readiness
description: Why ranking readiness depends on the expected league population, not only the rows available to a calculation.
---

For league-relative rankings, validate the expected league population as well as
each component's coverage. A team with complete local inputs is not ranking-ready
when its comparison cohort is incomplete.

**Why:** Partial synchronization can omit entire teams. Normalizing only the rows
that arrived can make an incomplete league appear complete. Likewise, checking
only a team's raw values can label it ready while its score is correctly withheld
because another team's comparison data is missing.

**How to apply:** Future league-relative analytics should distinguish available
diagnostic inputs from trustworthy ranking output. Keep cohort diagnostics,
per-team readiness, missing-component explanations, and score/rank availability
consistent. Do not silently reweight or treat absent teams as zero-valued teams.