---
name: Admin auth uses verified Clerk email
description: Why admin gating must never trust users.email from the app DB
---
Admin checks (`requireAdmin` in the api-server) must compare ADMIN_EMAIL against the user's **verified primary email fetched from Clerk** (clerkClient.users.getUser), cached ~5 min.

**Why:** `users.email` is client-supplied via /api/feedback/register and feedback POSTs — any signed-in user could write ADMIN_EMAIL into their row and pass a DB-based check (privilege escalation found in code review, Aug 2026).

**How to apply:** Any new admin-gated route should reuse `lib/adminAuth.ts` (requireAuth + requireAdmin). Never gate on DB-stored or request-body emails. Same reasoning applies to any future role/permission fields writable through public endpoints.
