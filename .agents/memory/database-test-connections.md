---
name: Database test connection ownership
description: Avoid false test completion and hanging PostgreSQL integration-test workers.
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