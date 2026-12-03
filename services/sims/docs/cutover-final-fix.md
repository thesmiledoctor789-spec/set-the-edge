# Cutover machinery and Final source failures

## Production evidence

Read-only production investigation found Final job 506 for `2026_09_BUF_MIN`
failed during the 2026 depth-chart download:

`depth_charts 2026 download/cache failed: Failed to download [source URL] 504 Server Error: Gateway Time-out`

The last attempt started 2026-11-09 06:13:15Z and ended 06:14:27Z. Tail:

```text
Refreshing rosters
Refreshing weekly_rosters
Refreshing depth_charts
JOB FAILED: DataUnavailableError
Peak job process-tree RSS (sampled): 1808.3 MiB
```

Production overrides were Josh Allen / Carson Wentz. Standalone simulation job
546 subsequently completed with those QBs. The Final source exception happens
before it loads simulation inputs; it is not evidence of stale Murray validation.
The same failed job was retried, so its retained log includes earlier attempts.

## Changes

Cutover only gates on machinery and a rolled-back real lock-path rehearsal.
BUF/MIN Final and props status are informational warnings. Approval evidence is
single-use, expires after five minutes, and binds bundle/writer. It never relaxes
real game validation or transfers authority automatically.

Real web lock review and submission, and the worker immediately before writing,
explicitly require a matching completed Final/News for that game, bundle and
saved inputs. A standalone sim is not sufficient. Run Final also requests a
new stage when saved inputs or the current simulation changed, rather than
returning an earlier completed Final with old QB inputs.

Prefer an eligible current Final; otherwise a separate one-shot child constructs
an explicit synthetic fixture. The child cannot commit or call the network.
Only its override/simulation/quote sources are temporary. It calls unchanged
lock validation, real official-table triggers, the official insert and outbox;
rollback removes pick/public-version/outbox rows. Negative checks cover writer,
kickoff, QB validity/confirmation, stale simulation, existing pick, immutable
updates and stale odds. No permanent schema objects are created.

Source refresh retries transient network failures up to three attempts (2s/5s
backoff); invalid or exhausted sources still stop explicitly without stale
fallback. This cannot guarantee an upstream 504 resolves. Failed jobs now retain
exception trace lines, expose a plain reason and last 12 log lines in compact
lists as well as full game history. Existing failed jobs need no data migration.

## Release boundary

Publish the current application code together. No production schema change is
needed. Do not apply `pending-changes/remove-streamlit.patch`. No production
jobs, paid pulls, authority switch, real locks or publication were run by the
agent. See `tonight-two-publish-runbook.md` for owner actions after publishing.

Verification: full suite 655 passed; after the final per-game readiness guard and
Final rerun deduplication update, all 107 focused API/workflow/readiness tests
passed. Typecheck and production frontend build passed. The rollback-only fixture
integration exercises the real development database and checks zero leftover
official/public-version/outbox rows. Preview login rendered; the changed signed-in
UI has not been browser-tested. Production checks remain owner-run after Publish.
