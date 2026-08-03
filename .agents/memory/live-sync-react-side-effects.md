---
name: External sync sessions vs React updaters
description: Why live-sync/session classes must never run side effects inside React setState updaters; use a getDraft/setDraft host bridge.
---

Rule: a session/sync manager that both mutates app state and publishes its own
observable state (feed, status, conflicts) must NOT do its work inside a React
functional updater (`setState(prev => ...)`).

**Why:** updaters must be pure and may be replayed by React. Running
`useSyncExternalStore` notifications or other setState calls inside one causes
"Cannot update a component while rendering a different component" and can
duplicate feed/status side effects. This bit the redraft Live Draft Mode v1
conflict flow (caught by e2e + architect review).

**How to apply:** give the session a host bridge `{ getDraft(): T | null,
setDraft(next: T): void }` backed by a ref that App keeps in sync
(`ref.current = state` during render + set in the bridge's setDraft). The
session computes pure results from `getDraft()` in timer/event-handler
context, commits via `setDraft(value)` (plain value, not updater), then
publishes its own state afterwards.

Related: "Accept provider" conflict resolution must undo local picks by
looking at the last MANUAL pick each step — the draft engine's undoLastPick
already returns trailing keepers to pending, so never stop the loop just
because the last history entry is a keeper.
