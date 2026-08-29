---
name: Market snapshot format honesty
description: Prevent provider ADP snapshots from being silently relabeled as another league format.
---

Static provider ADP snapshots are eligible only for the exact scoring format and field used to generate them. If no matching live/imported dataset exists, resolve to the normal default source rather than relabeling another format's values.

**Why:** A Full-PPR snapshot can look structurally valid when returned as Half PPR, Standard, or Superflex, but the displayed source label becomes false and creates silent market-data errors.

**How to apply:** Every generated snapshot must carry its source format. Registry fallback logic and tests must reject format mismatches while continuing to prefer a matching stored provider dataset.