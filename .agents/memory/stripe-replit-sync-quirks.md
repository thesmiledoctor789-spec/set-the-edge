---
name: stripe-replit-sync quirks
description: Non-obvious behaviors of the Stripe Replit connector and stripe-replit-sync package
---

- The Replit Stripe connector's settings payload uses keys `secret` and `publishable` (NOT `secret_key`/`publishable_key` as some skill templates show). Read `settings.secret ?? settings.secret_key` defensively.
- `stripeSync.syncBackfill()` with no args syncs NOTHING and resolves to `{}`. You must pass `{ object: "all" }` to backfill products/prices/customers/subscriptions.
- `runMigrations({ databaseUrl })` takes no `schema` option; it creates the `stripe` schema itself.
- **Why:** these mismatches fail silently (empty synced tables, spurious "not connected" errors) and are hard to diagnose.
- **How to apply:** any time wiring Stripe via the Replit connector + stripe-replit-sync in this project.

Durable billing/founder rules (not code-derivable):
- Founder eligibility must be anchored to the Clerk account creation time, never to first API touch — delayed traffic must not mint founders, and pre-deadline accounts keep eligibility after the window closes.
- Stripe success/cancel/portal URLs must be built from the `REPLIT_DOMAINS` env var, never from request headers (host-header injection).
- App schema changes ship as idempotent startup migrations so production converges on deploy — never hand-run SQL against prod.
- Premium gates are deliberately UI-level intercepts and the free tier is deliberately generous (per approved beta plan); only live sync, projection editing, compare, and PDF export are premium.
