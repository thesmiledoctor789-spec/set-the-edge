---
name: Publish schema safety
description: Guardrails for preventing development-to-production schema reconciliation from deleting unmanaged public tables or replacing sequences.
---

**Rule:** Every data-bearing table in the public schema must be represented in
the Drizzle schema, even when application routes still access it with raw SQL.
Before publishing any database change, the live development-to-production diff
must contain only the intended compatible statements; any table removal,
truncate, identity conversion, or unexpected index removal blocks publishing.

**Why:** A split schema source left required raw-SQL tables outside Drizzle and
allowed development to drift from production. Publish reconciliation then
treated a production-only user table as removable and tried to replace existing
serial sequences with same-named identity sequences.

**How to apply:** Keep legacy bootstrap definitions aligned with Drizzle's
declared SQL types and defaults, run the normal development schema push without
forcing destructive prompts, and inspect the platform schema diff. Never repair
this by copying development data over production or by adding production/startup
DDL scripts.