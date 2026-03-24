# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Structure

```text
artifacts-monorepo/
├── artifacts/              # Deployable applications
│   ├── api-server/         # Express API server
│   └── draft-assistant/    # Underdog Draft Assistant React+Vite frontend
├── lib/                    # Shared libraries
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/                 # Drizzle ORM schema + DB connection
├── scripts/                # Utility scripts (single workspace package)
│   └── src/                # Individual .ts scripts, run via `pnpm --filter @workspace/scripts run <script>`
├── pnpm-workspace.yaml     # pnpm workspace (artifacts/*, lib/*, lib/integrations/*, scripts)
├── tsconfig.base.json      # Shared TS options (composite, bundler resolution, es2022)
├── tsconfig.json           # Root TS project references
└── package.json            # Root package with hoisted devDeps
```

## Application: Underdog Fantasy Draft Assistant

A live draft assistant web app for Underdog Fantasy Best Ball drafts. Designed to be run side-by-side with the Underdog draft room (split screen or second monitor).

### Features
- **Draft Setup**: Configure draft position, total teams, total rounds
- **Live Advance Rate**: Blended advance rate prediction using round-specific BBM data (early rounds) + composition matching (late rounds)
- **Position Recommendation**: Suggests which position to take next with confidence level and insights
- **Position Options**: Shows round-specific advance rate for each position using real BBM IV+V data (not composition matching)
- **Draft Preview**: Simulates ideal rest-of-draft for any given next-pick position choice
- **Historical Data**: Browse underlying Underdog Best Ball advance rate data (BBM IV + V combined)

### Data Sources (Real BBM Data)
- **BBM II–V combined**: 15,680 teams from BBM seasons II (2021), III (2022), IV (2023), V (2024)
- **Primary lookup**: `artifacts/api-server/src/lib/bbmAdvanceData.json` (9MB, loaded at runtime via `fs.readFileSync`)
  — 2,050 pre-computed roster states keyed as `"QB-RB-WR-TE"` (e.g. `"1-2-3-0"`)
  — Each entry: `recommendations[]` (4 positions with `projected_advance_rate`, `delta_vs_baseline`, `label`) + `preview[]` (round-by-round signals)
- **Secondary**: `artifacts/api-server/src/lib/bbmRealData.json` — BBM IV + V round-by-round rates (used for `generateInsights()`)
- **Frontend copy**: `artifacts/draft-assistant/public/bbm_advance_rate_data.json` (same file, available via HTTP)
- **Script**: `scripts/process-bbm-r3.mjs` — downloads and processes BBM IV + V seasons

### Key BBM Findings (from pre-computed advance data)
- RB Round 1: 32.3% advance rate (BEST label — top pick in empty roster)
- WR Round 1: 32.3% advance rate (Neutral label, historically slightly below RB)
- QB Round 1: 25.5% advance rate (AVOID early)
- TE Round 1: 19.8% advance rate (AVOID)
- QB Rounds 6-10: 30.7% advance rate (prime window)
- Best compositions: QB:3 RB:4 WR:9 TE:2 = 32.3% AR (top comps all have QB:3)

### Advance Rate Algorithm (bbmLookup.ts)
The advance rate prediction uses `artifacts/api-server/src/lib/bbmLookup.ts`:
- **Primary**: Roster-state lookup (`getRecommendation(combo, round)`) — direct pre-computed match on `"QB-RB-WR-TE"` key
- **Fallback**: Round-signal-based recommendations using `getRoundSignals(round)` from `round_by_round_rates`
- **Draft preview**: `buildRollingPreview()` — rolling lookup at each round step + position caps (QB≤3, RB≤8, WR≤10, TE≤3) for realistic 20-pick roster plans
- **Data copy**: `build.mjs` copies `bbmAdvanceData.json` to `dist/` at build time (not bundled inline — 9MB)

### Data Processing Note
- BBM V R3 (52MB) and BBM IV R3 (42MB): all teams are R3 semifinalists
- advance = top 4 of each 12-team room by `roster_points` (deterministic, no `made_playoffs` dependency)
- Processed with `scripts/process-bbm-r3.mjs` — handles both seasons in ~5 seconds
- BBM V R3 uses NFL playoff-week scoring (smaller roster_points numbers) but comparison within each room is fair

### API Routes (all under `/api/draft/`)
- `POST /advance-rates` — current team → advance rate + recommendation
- `POST /position-options` — current team → all 4 position impacts
- `POST /draft-preview` — current team + next position → ideal rest of draft
- `GET /historical-data` — raw historical data table

## TypeScript & Composite Projects

Every package extends `tsconfig.base.json` which sets `composite: true`. The root `tsconfig.json` lists all packages as project references. This means:

- **Always typecheck from the root** — run `pnpm run typecheck` (which runs `tsc --build --emitDeclarationOnly`). This builds the full dependency graph so that cross-package imports resolve correctly. Running `tsc` inside a single package will fail if its dependencies haven't been built yet.
- **`emitDeclarationOnly`** — we only emit `.d.ts` files during typecheck; actual JS bundling is handled by esbuild/tsx/vite...etc, not `tsc`.
- **Project references** — when package A depends on package B, A's `tsconfig.json` must list B in its `references` array. `tsc --build` uses this to determine build order and skip up-to-date packages.

## Root Scripts

- `pnpm run build` — runs `typecheck` first, then recursively runs `build` in all packages that define it
- `pnpm run typecheck` — runs `tsc --build --emitDeclarationOnly` using project references

## Packages

### `artifacts/api-server` (`@workspace/api-server`)

Express 5 API server. Routes live in `src/routes/` and use `@workspace/api-zod` for request and response validation and `@workspace/db` for persistence.

- Entry: `src/index.ts` — reads `PORT`, starts Express
- App setup: `src/app.ts` — mounts CORS, JSON/urlencoded parsing, routes at `/api`
- Routes: `src/routes/index.ts` mounts sub-routers; `src/routes/health.ts` exposes `GET /health` (full path: `/api/health`)
- `src/routes/draft.ts` — all draft assistant endpoints
- `src/lib/draftData.ts` — historical advance rate data + calculation algorithms
- Depends on: `@workspace/db`, `@workspace/api-zod`

### `artifacts/draft-assistant` (`@workspace/draft-assistant`)

React + Vite frontend for the draft assistant.

- `src/context/DraftContext.tsx` — global draft state management
- `src/hooks/use-draft-api.ts` — API call hooks
- `src/components/draft/` — all draft UI components
- `src/pages/Assistant.tsx` — main draft page
- `src/pages/Historical.tsx` — historical data page

### `lib/db` (`@workspace/db`)

Database layer using Drizzle ORM with PostgreSQL. Currently no schema tables (draft state is computed, not persisted).

### `lib/api-spec` (`@workspace/api-spec`)

Owns the OpenAPI 3.1 spec (`openapi.yaml`) and the Orval config (`orval.config.ts`). Running codegen produces output into two sibling packages:

1. `lib/api-client-react/src/generated/` — React Query hooks + fetch client
2. `lib/api-zod/src/generated/` — Zod schemas

Run codegen: `pnpm --filter @workspace/api-spec run codegen`

### `lib/api-zod` (`@workspace/api-zod`)

Generated Zod schemas from the OpenAPI spec. Used by `api-server` for response validation.

### `lib/api-client-react` (`@workspace/api-client-react`)

Generated React Query hooks and fetch client from the OpenAPI spec.
- Exports `.` (index) and `./schemas` (raw schema types from `generated/api.schemas.ts`)

### `scripts` (`@workspace/scripts`)

Utility scripts package. Each script is a `.ts` file in `src/` with a corresponding npm script in `package.json`.
