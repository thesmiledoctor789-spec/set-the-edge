---
name: ESPN historical-stat semantics
description: ESPN gamelog omissions and supplemental box-score identity requirements.
---

ESPN athlete game logs do not expose every fantasy-scoring category uniformly
across positions. In particular, QB game logs may omit fumbles lost even when
the athlete lost a fumble. Season totals can have similar omissions.

**Why:** Live verification showed usable passing/rushing logs without all
scoring inputs. Treating absent fumbles as zero would overstate fantasy points.
Box-score responses contain both teams; opponent categories must never supply
zeroes or overwrite an athlete's own raw values.

**How to apply:** Supplement missing game fields from exact athlete-ID box-score
rows and season fields from Core statistics. Infer zero only with verified final
participation and appropriate team/category evidence. Preserve unknown values
and let later refreshes supply finalized data. Regression checks should include
both team orders and games with known lost fumbles, not just total scored rows.