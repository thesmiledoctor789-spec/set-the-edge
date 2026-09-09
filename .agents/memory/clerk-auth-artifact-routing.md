---
name: Clerk auth across artifact base paths
description: Global Clerk auth navigation from apps mounted under artifact base paths.
---

Treat Clerk navigation targets as resolved URLs, not plain path strings. Strip the current artifact base path before deciding whether account, sign-in, or sign-up belongs to the global app, and preserve query strings and hashes during the document-level navigation.

**Why:** Clerk can emit relative or absolute auth targets that already include the current artifact base path and redirect metadata. Passing those targets to a base-scoped client router can render the product's 404 instead of the global auth page.

**How to apply:** Whenever a base-path artifact customizes Clerk navigation, normalize the resolved pathname at the artifact boundary. Use document navigation for global auth/account destinations and keep only genuine product-local destinations in the client router.