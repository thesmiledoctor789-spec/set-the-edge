---
name: Vite build env
description: How to run local production builds for artifact apps whose vite.config throws without PORT/BASE_PATH
---
Each web artifact's `vite.config.ts` throws at load if `PORT` or `BASE_PATH` is unset. Deployment supplies them from the artifact's `.replit-artifact/artifact.toml` `[services.env]`.
**Why:** a bare `pnpm --filter <app> run build` fails with "PORT environment variable is required" — this is not a publish blocker, just missing env.
**How to apply:** when verifying publish-readiness, run e.g. `PORT=<localPort> BASE_PATH=</path/> npx vite build` with values from that app's artifact.toml.

Run the five large production web builds sequentially rather than all at once.
**Why:** launching all five Vite builds together interrupted the development container; the same builds succeeded individually without code changes.
**How to apply:** parallelize lightweight checks, but serialize production bundling while the development workflows are running.
