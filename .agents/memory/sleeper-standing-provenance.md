---
name: Sleeper standing provenance
description: Why future league analytics must reuse the standings projection rather than trust every legacy normalized total.
---

Use the shared standings interpretation for Sleeper data, including older
accepted rows. A successful historical synchronization is not proof that its
normalized points totals used the correct provider semantics.

**Why:** Earlier synchronization treated fractional fields as complete totals
and confused potential points with points against. Provider-native fixtures
exposed the issue when the League Hub began displaying these fields. Retained
raw settings allow read-time correction without rewriting accepted history.

**How to apply:** Future league analytics should reuse the centralized points
projection. Treat missing provenance as unknown rather than falling back to a
known-unreliable legacy total. Keep normalization fixtures faithful to official
provider examples, not convenient output-shaped substitutes.