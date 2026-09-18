---
name: Composite lib .d.ts refresh
description: Why downstream apps see stale exports after editing a shared composite lib, and how to fix it.
---

# Composite lib changes need `tsc --build` to refresh dist `.d.ts`

After adding/changing exports in a shared composite lib package (e.g. `lib/brand`, `lib/api-client-react`), downstream apps' typecheck can fail with "module has no exported member X" even though the source is correct.

**Why:** Project references in this monorepo resolve to each lib's built `dist/*.d.ts`, NOT its `src`. Until the lib is rebuilt, downstream apps see the **stale** declaration files. Orval codegen alone does not rebuild dependent libs.

**How to apply:** After editing a composite lib (or running OpenAPI codegen), run root `pnpm run typecheck:libs` (which runs `tsc --build`) to refresh every lib's `dist/*.d.ts` BEFORE typechecking individual apps. Then `pnpm --filter <app> run typecheck` resolves the new exports.

Treat browser provider/context failures during concurrent shared-code generation
as provisional until reproduced in a fresh context after the final workflow
restart.

**Why:** a guest Predictor smoke showed a missing-provider overlay while shared
modules were changing, despite unconditional provider ancestry and matching
imports. Fresh desktop/mobile loads passed without any Predictor source change.

**How to apply:** finish the shared edits, inspect actual ancestry/import identity,
and confirm the narrow failing flow on a clean load before rewriting providers.
