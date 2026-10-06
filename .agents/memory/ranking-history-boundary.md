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

**Why:** Changing day labels after publication can reinterpret existing snapshots.
The user explicitly superseded the one-publication-per-UTC-day overwrite rule:
every distinct explicit publication, including same-day publications, is immutable.

**How to apply:** Require an explicit compatibility policy before adopting user
timezones. Never quietly derive them from request headers or server-local time.

Previously recorded daily snapshots must remain available alongside new
publications. No fabricated history, replacement,
or deletion is permitted. An identical retry of
the latest same-day content is a no-op; changed content always creates a snapshot.
Immutability is enforced by application write paths and declared foreign keys,
not custom database triggers (managed publishing does not install those triggers).

Restore is an owner-scoped revision-checked parent-lock transaction changing only
the working draft. Historical rows/order/tiers/notes lead; current-only players and
notes are retained at the unassigned tail, followed by new eligible market players.
Legacy history never stored notes or unused tiers: retain current notes for those
rows and reconstruct only recorded tiers. Never invent missing history.

Latest accepted Stats Guy evidence may append verified positive-value canonical
players to a draft. Never remove, reorder, retier or erase saved notes.

**Why:** The user wants existing ranked players retained while newly valued
players become rankable; provider eligibility is not permission to erase their work.

**How to apply:** Refresh clean working views when market data changes, defer
while edits are unsaved, and retain manual additions through market outages.

Publication conflict recovery must check live autosave state, not state captured
when the publish request began.

**Why:** Users can edit while publication is in flight. A response-time recovery
based on the original clean state can discard those newer edits.

**How to apply:** Any automatic reload following a publication conflict must
verify the order is still clean and idle at response time; otherwise leave the
draft intact and let the existing save/conflict flow resolve it.