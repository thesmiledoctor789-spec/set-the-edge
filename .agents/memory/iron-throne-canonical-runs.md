---
name: Iron Throne canonical runs
description: Regeneration and interpretation rules for the bundled 10,000-trial Iron Throne report.
---

Rule: Any simulation-engine change that can alter picks, roster feasibility, scoring, season outcomes, or auction mapping requires regenerating the bundled canonical study before release. Deterministic shards must use disjoint trial offsets.

**Why:** A serial 10,000-trial-per-slot run exceeds the normal shell time budget. The current bundled report was produced from four equal deterministic shards. Equal-weight pooling is exact for counts and means, but merging already-finalized quantiles and per-round modes is only an approximation.

**How to apply:** Prefer an accumulator-level shard format that preserves counts, strength samples, and round-player frequencies, then finalize once after merging. Detached shell jobs are reaped in this workspace, so run 2,500-trial shards in foreground calls. Until accumulator merging exists, disclose that bundled median/IQR and modal paths are shard-aggregated approximations; in-browser runs finalize directly from their own trials.