---
name: Clerk-gated browser E2E on Replit
description: How to run authenticated Playwright sessions against the Clerk-gated preview apps in this project.
---

# Clerk-gated browser E2E

Standalone tools support guest usage. Account-owned pages such as My Leagues require sign-in; authenticate before testing their persistence flows.

**Working recipe:**
1. Mint auth server-side with `$CLERK_SECRET_KEY`: `POST https://api.clerk.com/v1/users` with a `+clerk_test@example.com` email, then `POST /v1/sign_in_tokens` for that user. Tokens are **single-use** — mint a fresh one per session.
2. In Playwright, load a **stable** page (`/sign-up` — the main-menu app owns the global auth routes), wait for `window.Clerk.loaded`, then `Clerk.client.signIn.create({ strategy: 'ticket', ticket })` + `Clerk.setActive`. Avoid gated pages during authentication because redirects can destroy the execution context. Save `context.storageState()` for reuse.
3. Clerk frontend traffic goes through the api-server proxy — the `artifacts/api-server` workflow must be running or sign-in 502s. Target apps via `http://localhost:80/<previewPath>`.
4. The development tenant may enforce a password on Management API user creation even for ticket-only tests; provide a generated compliant password in `POST /v1/users`.
5. Seed guest localStorage once from the app page. Do not use a persistent context `addInitScript` for app-origin storage: same-origin Clerk frames can rerun it and resurrect a key the app deliberately cleared.

**Browser:** Playwright's downloaded chromium fails (missing libnspr4 etc. in NixOS). Launch with `executablePath` pointing at a nix-store ungoogled-chromium binary (find via `ls /nix/store | grep ungoogled-chromium`) plus `--no-sandbox`.

**Why:** ticket sessions are the reliable auth path for isolated contexts. Tenant password policy and same-origin Clerk frames caused misleading fixture failures during cross-browser profile-sync testing.

**How to apply:** any future UI/E2E verification of redraft, best-ball, or other Clerk-gated artifacts.

## League browser-response fixtures

For a fixture-backed League browser check, use complete current read-only API
projections and preserve required nested fields. Minimized historical fixtures
are evidence for their original tests, not drop-in browser API responses.

**Why:** a historical overview omitted newer transaction-history fields and
caused a false application-crash finding during an audit.

**How to apply:** check the fixture contract before interpreting UI exceptions;
label fixture-backed layout evidence separately from authenticated server access.

For a release gate requiring an existing member, do not substitute an unrelated
test account or mocked API responses. A short-lived development sign-in ticket
for the existing authorized Clerk subject can exercise real membership and
persisted data without granting new memberships.

**Why:** Fresh isolated accounts correctly have no League access; their empty
dashboard cannot establish that the existing-member journey works.

**How to apply:** Use this only when the user authorizes the existing-member
development test, keep subject/ticket handoffs private and temporary, and leave
production identities and League memberships untouched.

## Stable code during browser checks

Freeze hook-structure edits while a browser verification is running; if hooks
change through Vite hot reload, reload the page before diagnosing runtime state.

**Why:** Hot reload retained an old null state after a hook changed to initialize
an object, producing a misleading null-property crash and hook-order warning.

**How to apply:** Finish the code batch before browser checks. A fresh-page
reproduction, not a hot-reloaded tab, establishes whether this is an app defect.

## Native drag verification

Use separate browser mouse move, mouse down on the grip, held move, observation,
and mouse up actions for native HTML dragging.

**Why:** High-level drag attempts previously hung the notebook, but separated
physical pointer actions verified the insertion indicator and persisted reorder
without any application changes. Automation timeouts did not establish a drag bug.

## Browser worker loss

If the testing notebook worker loses state, do not treat a newly authenticated
empty account as continuation of the earlier verification.

**Why:** A headshot check lost its fixture, browser session, and isolated ranking
context across worker failures; a fresh login succeeded but could not establish the
remaining persistence assertions.

**How to apply:** Preserve completed evidence, report unfinished browser checks
explicitly, and avoid repeatedly creating replacement accounts or ranking sets.
Restore the exact managed app/API workflows if a test reset stopped them.

**How to apply:** Capture the held-drag indicator before mouse up, then compare
the saved order after reload. Do not substitute synthetic drag events for this
browser verification or rewrite working drag behavior just to satisfy a helper.
