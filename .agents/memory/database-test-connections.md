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