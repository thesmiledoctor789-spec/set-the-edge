---
name: Guest access + anonymous analytics architecture
description: How DraftIQu guest mode, account gates, attribution, and the analytics pipeline are designed.
---

Rules:
- All DraftIQu tools are usable signed-out; `RequireAuth` remains only on account/dashboard/admin pages. Account gates are soft (`useAccountGate().requireAccount(reason)` → dismissible SignupPromptModal, session-deduped per reason) and fire only at live-sync, premium-feature, or server-persistence boundaries. Never reduce guest functionality.
- Guest draft/profile work surviving sign-up in the same browser IS the guest→account migration path; do not clear guest work during authentication.
- Analytics identity comes ONLY from server-verified Clerk auth (Bearer at send time; token resolved lazily per send). Never put a user id in event props — that failed review as PII. `guest_converted_to_account` must be sent authenticated (deferred until a token exists).
- Attribution: first-touch is write-once, last-touch updates on new sourced sessions (localStorage `draftiqu.attribution.v1`; visitor UUID `draftiqu.visitor.v1` — shared keys work because all artifacts share one origin). Server aggregation must use per-visitor FIRST-TOUCH source (earliest sourced event), not per-event or alphabetical source; funnel source filters select visitors by first touch, then keep all their events.
- Server stamps attribution onto `account_created` via `x-draftiqu-visitor` / `x-draftiqu-attribution` headers on authenticated entitlements/register calls.

**Why:** review failures came from client-supplied identity (spoofable + PII), init-time token capture (bootstrap events stayed anonymous), and alphabetical/per-event source attribution (wrong funnel numbers).

**How to apply:** new tools/events go through lib/access `AnalyticsEvents` constants + `track()`; new admin metrics must reuse the first-touch CTE and guest-session (all-events-guest) definitions in adminAnalytics.ts.

Privacy-test evidence must distinguish credential sentinels from ordinary route,
campaign, and referral labels. Check exact sensitive values, not a common fixture
prefix. Empty browser-intercepted beacon bodies are inconclusive, not proof of
safe or missing telemetry.

**Why:** a browser test reported a false privacy failure because all safe fixture
labels shared the same prefix as its credential sentinel; the sensitive query had
actually been removed.

**How to apply:** reserve unique sentinel values for credential fields and verify
their absence alongside retained ordinary context. Inspect Blob contents at the
transport boundary when browser request interception cannot expose beacon data.
