---
name: stripe-replit-sync quirks
description: Non-obvious behaviors of the Stripe Replit connector and stripe-replit-sync package
---

- The Replit Stripe connector's settings payload uses keys `secret` and `publishable` (NOT `secret_key`/`publishable_key` as some skill templates show). Read `settings.secret ?? settings.secret_key` defensively.
- `stripeSync.syncBackfill()` with no args syncs NOTHING and resolves to `{}`. You must pass `{ object: "all" }` to backfill products/prices/customers/subscriptions.
- `runMigrations({ databaseUrl })` takes no `schema` option; it creates the `stripe` schema itself.
- If the server is bundled (esbuild), runMigrations resolves `./migrations` relative to the bundle's dist dir and SILENTLY skips when missing — result: `stripe` schema exists but has zero tables in production. Fix: build step must copy the package's `dist/migrations` folder into the app's `dist/migrations`.
- The connectors API (`/api/v2/connection?connector_names=stripe`) returns BOTH development and production connection items — even to a deployment identity. Never use `items[0]`; select the item whose `environment` matches the runtime (`REPLIT_DEPLOYMENT ? "production" : "development"`) and fail closed if it's missing, or production silently runs on the test key.
- Incremental sync cursors in `stripe._sync_status` are keyed by account id, which is IDENTICAL for test and live mode. After switching test→live keys, old cursors make syncBackfill skip live objects created before the cursor timestamp (silently: "Incremental sync from cursor"). Startup must detect a key-mode switch (sk_live_ prefix vs stored marker, plus a data fallback: mirrored prices exist but none match current livemode) and wipe `_sync_status` + opposite-livemode mirrored rows.
- The Stripe connector serves per-environment keys: dev container gets the development (test-mode) key; the deployment identity fetches the production (live) key. Live-mode data/webhooks can only be verified against the published app, not from the workspace.
- **Why:** these mismatches fail silently (empty synced tables, spurious "not connected" errors) and are hard to diagnose.
- **How to apply:** any time wiring Stripe via the Replit connector + stripe-replit-sync in this project.

Durable billing/founder rules (not code-derivable):
- Founder eligibility must be anchored to the Clerk account creation time, never to first API touch — delayed traffic must not mint founders, and pre-deadline accounts keep eligibility after the window closes.
- Stripe success/cancel/portal URLs must be built from the `REPLIT_DOMAINS` env var, never from request headers (host-header injection).
- Legacy beta gate positions and marketing copy do not authorize new League paywalls or new pricing. Entitlement infrastructure must preserve the free League experience until monetization policy is explicitly decided.
- **Why:** The monetization-foundation brief requires server-owned authorization while deferring the final premium feature list. The older UI-only gating decision no longer defines the authorization architecture.
- **How to apply:** Extend the existing Stripe entitlement source, not a second billing system; do not turn a feature's registry entry into a new deployed gate without a deliberate rollout decision. Public schema changes follow the reviewed migration flow, not startup repair.
