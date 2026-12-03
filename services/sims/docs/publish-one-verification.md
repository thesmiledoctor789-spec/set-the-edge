# Publish 1 verification

## Implemented scope

- Operations: validated coverage/DC uploads to App Storage, downloadable source
  audit (hashes, timestamp, rows), existing manual-final/conflict approval with
  required reason and durable audit records, exact retained-publication retries.
- Games: named scenarios saved in PostgreSQL, game/bundle-bound loading,
  explicit reset, immediate form rehydration with newer-edit protection.
- Diagnostics: server safety/queue/worker/assets checks, confirmed BUF/MIN QBs,
  current Final and props gates, live quota check and real lock-path rollback.
- Approval: typed CUTOVER, server-retained five-minute single-use evidence,
  fresh simulation identity and safety checks, permanent web authority.
- Real lock and post-commit auto-publication use the existing path unchanged.

## Automated evidence

The full Python suite passed **645 tests**. After the final UUID interoperability
fix and rollback staging assertions, **64 focused API/readiness tests passed**.
Type generation, frontend typecheck and production build passed. Existing
Starlette/httpx deprecation and nonfatal tooltip sourcemap warnings remain.

Tests cover missing confirmations, failed prerequisites, expired/reused/changed
check evidence, approval's writer-only update, UUID scenario IDs, scenario bundle
refusal, audited scores, asset existence, and executing the real lock wrapper
with guards/insert/outbox then rollback without post-commit publication.
The lock-wrapper unit test uses mocked storage; it is not a production rehearsal.

## Browser evidence and limits

The first isolated fixture was lost before the browser could connect. A durable
background fixture resolved that infrastructure issue. In the resumed pass:
login, per-game sim, saving/listing a named scenario and its load confirmation
worked. Loading exposed UUID-versus-string comparison; this was corrected and
covered by the focused regression test.

The browser did not rerun that fix or finish reset/dirty-edit/Operations/cutover
flows. Do not describe this as full browser acceptance. Those surfaces are
implemented and typechecked, but not comprehensively browser-certified.

Fixture cleanup confirmed its namespace removed and real development picks
unchanged. No production actions, paid Odds API calls, real lock, authority
switch or public publication were performed in this build turn.

## Deployment boundary

Publish 1 code has not been published by the agent. The published-build asset
check and production rollback-only rehearsal are intentionally run by the owner
using `docs/tonight-two-publish-runbook.md`; approval stays blocked until passing.

Publish 2 is a separate unapplied patch in `pending-changes/`, with its remaining
dependency/test-retirement steps stated there. Streamlit and legacy routing
remain active until the explicit removal instruction.
