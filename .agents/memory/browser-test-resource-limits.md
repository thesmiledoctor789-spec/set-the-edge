---
name: Browser and test resource limits
description: Avoid parallel frontend test workers while the authenticated browser is running.
---

Run the large frontend Vitest suite with a single worker and outside active
browser testing.

**Why:** Running the default parallel suite during an authenticated browser pass
coincided with a container/worker disconnect, interrupted workflows, and an
uncertain create-request commit. A single-worker run completed successfully.

**How to apply:** Finish unit tests before starting the browser. If a browser
disconnects during a mutation, inspect the development database for the exact
owned test resource before cleanup; never assume a lost response means rollback.