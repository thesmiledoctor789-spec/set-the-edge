# Isolated service resilience check

Run from the project root:

```sh
python -m pytest -q tests/test_service_resilience.py
```

Requires Python project dependencies, installed workspace Node dependencies, Node,
and PostgreSQL `initdb`/`pg_ctl` on PATH. Missing dependencies fail explicitly.
The complete scenario has a 90-second external deadline. Per-request assertions
allow two seconds for static/session/login/health, seven seconds for the real
five-second request-pool wait, and three seconds for the public SQL timeout.
These are regression ceilings, not production latency guarantees.

## Isolation

The launcher passes only a positive environment allowlist. The harness creates a
fresh local PostgreSQL cluster in pytest's temporary directory; it never connects
to either development or production ledger databases. Minimal fixture tables,
including a genuinely restricted public reader role, are created there. No
production migrations, model loading, provider calls, publication, real job
execution, or App Storage writes occur.

The Python API uses its real HTTP router, authentication, error handling,
`AdminService.memo`, `simlab_store` connection pool, and `workflow_worker.tick`
claim/advisory locks. Model-dependent display adapters and command execution are
fixtures; the command adapter tests cache invalidation, not domain mutation rules.
Only worker domain execution is replaced with inert OS children, retaining real
claim/lock/serialization behavior. Execution receipts have a unique job key.

The real independent Node static service runs with a disposable HTML/CSS fixture
and restricted connection. Its source is copied with **only** its fixed telemetry
socket directory changed to the test directory, so it cannot unlink the running
site's telemetry socket. The Express API is built and launched separately for its
actual `/api/healthz`; the static service does not have that endpoint.

## Assertions

- Compute, operations and media children overlap, holding three dedicated
  advisory-lock sessions while leaving request-pool capacity free.
- Competing lane ticks cannot duplicate work; same-game and exclusive weekly
  refresh fencing survive cross-lane claims.
- Concurrent cold polling coalesces; stale reads return promptly; display
  concurrency never exceeds two builders.
- A committed fixture mutation plus authenticated invalidation cannot be
  overwritten in cache by an older in-flight refresh.
- SQL delay/cancellation, exhausted request leases, public publication lock
  contention and a complete database outage produce bounded failures. The
  private test Node process is restarted during the outage to test a fresh
  refused connection rather than its prior failure-backoff cache.
- Public HTML, static CSS, health, session and login routes respond during the
  combined workload; database-dependent responses fail closed. Repeated login
  probes retain the real five-attempt limit and assert prompt 429s after it.
- Failed reads release their display slots and in-flight markers.
- All children and the disposable database are stopped on failure or success;
  the outer process-group deadline also catches regressions that hang cleanup,
  with a separate database stop for PostgreSQL's detached server session.

This is not an OS memory/CPU saturation test, a real model refresh, a browser
journey, or evidence that a particular production outage has been resolved.
