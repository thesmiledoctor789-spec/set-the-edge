---
name: Clerk-gated browser E2E on Replit
description: How to run authenticated Playwright sessions against the Clerk-gated preview apps in this project.
---

# Clerk-gated browser E2E

The redraft/best-ball apps wrap all routes in RequireAuth (redirect to /best-ball/sign-up), so browser tests must sign in first.

**Working recipe:**
1. Mint auth server-side with `$CLERK_SECRET_KEY`: `POST https://api.clerk.com/v1/users` with a `+clerk_test@example.com` email, then `POST /v1/sign_in_tokens` for that user. Tokens are **single-use** — mint a fresh one per session.
2. In Playwright, load a **stable** page (`/best-ball/sign-up` — no auth redirect loop; RequireAuth pages navigate away mid-`evaluate` and destroy the execution context), wait for `window.Clerk.loaded`, then `Clerk.client.signIn.create({ strategy: 'ticket', ticket })` + `Clerk.setActive`. Save `context.storageState()` for reuse.
3. Clerk frontend traffic goes through the api-server proxy — the `artifacts/api-server` workflow must be running or sign-in 502s. Target apps via `http://localhost:80/<previewPath>`.

**Browser:** Playwright's downloaded chromium fails (missing libnspr4 etc. in NixOS). Launch with `executablePath` pointing at a nix-store ungoogled-chromium binary (find via `ls /nix/store | grep ungoogled-chromium`) plus `--no-sandbox`.

**Why:** the preview is fully Clerk-gated with no bypass mode; this is the only way to do real-browser verification, and it was needed for the K/DST visual pass.

**How to apply:** any future UI/E2E verification of redraft, best-ball, or other Clerk-gated artifacts.
