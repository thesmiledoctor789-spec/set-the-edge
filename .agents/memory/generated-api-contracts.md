---
name: Generated API contract pitfalls
description: Preserve partial-update semantics and avoid Orval path/query export collisions.
---

Optional PATCH/copy fields must use default-free schemas, even when equivalent
baseline query enums have defaults.

**Why:** Orval/Zod propagated DRAFT/PPR defaults into partial bodies, which could
silently replace inherited WEEKLY/scoring context in a future schema consumer.

**How to apply:** Test parsed partial bodies for absence of omitted fields, not
only acceptance. Keep intentional query defaults separate from update contracts.

Avoid hand-editing generated exports when an operation has both path parameters
and query parameters.

**Why:** Orval can name both a Zod path validator and the query type
`<Operation>Params`, causing duplicate barrel exports. Renaming the operation
alone does not fix the underlying collision.

**How to apply:** Resolve collisions in generator configuration or source schemas,
then verify clean generation and the shared declaration build.