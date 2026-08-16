---
name: API fetch path convention
description: How frontend artifacts must reach the shared api-server in this monorepo
---

- Frontend artifacts call the shared api-server with ROOT-relative `/api/...` URLs (main-menu, record-predictor, vegas-value all do). The shared proxy mounts the api-server artifact at `/api`.
- **Why:** a `BASE_URL`-prefixed path (`/vegas-value/api/...`) hits the SPA's own vite dev server, which returns index.html with HTTP 200 — the fetch "succeeds", JSON parsing fails, and any fixture fallback silently masks the bug (this happened in vegas-value; the app showed sample data indefinitely).
- **How to apply:** api-server is the exception to the general "prepend BASE_URL" rule (which applies to an artifact's own assets/routes). When adding a fixture/fallback path, also guard on `content-type: application/json` and add a test asserting the exact URL fetched.
