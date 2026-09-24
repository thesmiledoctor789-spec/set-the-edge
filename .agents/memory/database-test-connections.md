---
name: Database test safety
description: Isolate provider-global state and release owned PostgreSQL connections.
---

Database readiness helpers that return a checked-out client transfer responsibility
for releasing that client to the test—even when the test only calls services
that acquire their own connections.

**Why:** All assertions can pass while the worker hangs indefinitely in
`pool.end()` waiting for an unused readiness-probe client. Passing individual
TAP lines are not proof that the test process completed.

**How to apply:** Release unused probe clients immediately, release transaction
clients in `finally`, and close the pool once per worker. Investigate checked-out
clients before increasing timeouts when every test has already printed a pass.

Isolating fixture league IDs is not sufficient for tests that advance a
provider-wide cooldown. Those scenarios require an isolated database/schema.

**Why:** A real provider request can block a test in another league; a test helper
that ages the latest provider attempt could then change the real user's cooldown
instead of fixture state.

**How to apply:** Protect existing provider attempts before running stateful
fixtures. Run pure normalization/coverage tests against shared development
workspaces, and reserve cooldown-advancing integration scenarios for isolation.

**Isolation option:** When the development cluster permits temporary database
creation, a schema-only clone into a separate empty database isolates ordinary
tables, sequences, and advisory locks together. This is stronger than a search
path override when test code probes or names `public` explicitly.

**Why:** The stateful Stats Guy regression cannot safely age cooldown rows in the
shared development database, but its unchanged scenario can run in an empty,
schema-compatible database.

**How to apply:** Verify no initial rows, foreign servers, foreign tables, or
cross-schema dependencies; inject only fixture provider responses, compare shared
provider state before/after, and remove only the owned temporary database. If
those isolation guarantees or permissions are unavailable, retain the safe skip.

Canonical player fixtures are independently owned data: deleting a fixture
league does not cascade to `canonical_players`. A leaked active skill-position
canonical can contaminate a global eligibility projection even when it has no
provider mapping, snapshot value, alias, or surviving roster reference.

**How to apply:** Track every canonical ID created by a test and delete those
rows explicitly after league-owned rows have been removed, or run the scenario
in an isolated schema/database. Eligibility projections should also require
unique active provider identity evidence so an orphan canonical cannot become a
missing-value eligible player.