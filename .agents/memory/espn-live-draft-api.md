---
name: ESPN live/mock draft API limitation
description: Why ESPN drafts cannot be auto-synced pick-by-pick from a browser app, and what we do instead.
---

Rule: ESPN's public v3 fantasy API (`lm-api-reads...?view=mDraftDetail`) does NOT reflect in-progress drafts — live drafts run on a separate authenticated ESPN draft API, and picks appear in `mDraftDetail` only after the draft completes. ESPN mock-lobby drafts have no public API at all (not league-backed). Confirmed Aug 2026 via espn-api maintainer (issue #558) + endpoint docs.

**Why:** users expect opponent picks to auto-appear like Sleeper; polling harder can't fix an upstream data gap. Never promise ESPN pick-by-pick sync or claim mock/league status ESPN can't verify (label is generic "ESPN Live Draft").

**How to apply:** keep the shared adaptive PollScheduler (active 3s, idle backoff to 10s, error/429 backoff to 15s, stop on complete) so ESPN sync works automatically if ESPN ever populates picks live; keep the calm "ESPN publishes results with a delay; manual entry supported" banner note; suggest Sleeper mocks for automatic practice sync. If real ESPN live sync is ever demanded, it requires user-side auth (espn_s2/SWID + the private draft API or a browser extension) — a product decision, not a bugfix.
