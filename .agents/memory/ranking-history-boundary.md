---
name: Published ranking history boundary
description: Why working edits must never produce history and how to treat timezone changes.
---

Historical rankings are explicit user publication, not an audit log of autosave.
Keep working-state writes independent from publication, including tier generation,
accidental edits, and market refreshes.

**Why:** The user specifically wants temporary S→B→S edits absent from history.
Only their final explicitly published state represents their historical opinion.

**How to apply:** Future Player Details history must read published snapshots,
never reconstruct history from revisions, market data, or current rankings.
Do not backfill existing sets or introduce a standalone History navigation view.

UTC is the documented fallback until a trusted persisted account/set timezone
exists; a developer's personal timezone is not app account data.

**Why:** Changing day boundaries after publication can reinterpret existing daily
snapshots and violate expectations about same-day replacement.

**How to apply:** Require an explicit compatibility policy before adopting user
timezones. Never quietly derive them from request headers or server-local time.

Publication conflict recovery must check live autosave state, not state captured
when the publish request began.

**Why:** Users can edit while publication is in flight. A response-time recovery
based on the original clean state can discard those newer edits.

**How to apply:** Any automatic reload following a publication conflict must
verify the order is still clean and idle at response time; otherwise leave the
draft intact and let the existing save/conflict flow resolve it.