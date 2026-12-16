# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Running on Replit

- **Dependencies**: Install workspace packages with `pnpm install`.
- **Database schema**: Push the DraftIQu PostgreSQL schema with `pnpm --filter @workspace/db run push-force` (uses Replit's built-in `DATABASE_URL`).
- **DraftIQu services (managed artifact workflows)**:
  - `artifacts/api-server: API Server` — shared Express backend mounted at `/api` (port 8080, health check at `/api/healthz`)
  - `artifacts/main-menu: web` — main DraftIQu site at `/`
  - `artifacts/draft-assistant: web` — Best Ball Draft Assistant at `/best-ball/`
  - `artifacts/redraft: web` — Redraft Draft Assistant at `/redraft/`
  - `artifacts/record-predictor: web` — Season Record Predictor at `/record-predictor/`
- **Authentication**: Replit-managed Clerk (`CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`) is provisioned automatically.
- **Optional services / secrets**:
  - **Stripe**: Connect the Stripe integration to enable Premium billing and webhook sync (the API server runs with billing disabled until connected).
  - **Live odds feeds**: Add `ODDS_API_KEY` and/or `SPORTSGAMEODDS_API_KEY` as Replit Secrets to enable scheduled win-odds and player-prop refreshes.
  - **Did It Hit?**: `artifacts/did-it-hit-api` requires its own `DIH_DATABASE_URL` secret (never pointed at `DATABASE_URL`).

## Suite layout (Set the Edge)

This repo now also contains Did It Hit? (`artifacts/did-it-hit`, `artifacts/did-it-hit-api`, `lib/dih-*`) and Sims, formerly Sunday Ledger (`services/sims`). Start at `docs/suite/README.md`.

- Did It Hit? and Sims each keep their own database (`DIH_DATABASE_URL`, `SIMS_DATABASE_URL`). Never point them at `DATABASE_URL`, and never run a schema push for them against it.
- Follow `services/sims/SIMS-RULES.md` for anything under `services/sims`. Do not port the Python models to TypeScript.
- Did It Hit? rules are in `docs/did-it-hit/original-replit.md`: verified market lines only, original grades immutable, NFL only.
- The DraftIQu sections below are unchanged and still describe the paid product.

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
│   ├── api-server/         # Express API server (mounted globally at /api)
│   ├── main-menu/          # Site shell at /: home, League IQ, Rankings, pricing, account, admin
│   ├── draft-assistant/    # Best Ball Draft Assistant at /best-ball/
│   ├── redraft/            # Redraft Draft Assistant at /redraft/ (full app)
│   ├── record-predictor/   # Season Record Predictor at /record-predictor/
│   ├── vegas-value/        # RETIRED. /vegas-value/ serves a "Page unavailable" page; source kept dormant
│   ├── mockup-sandbox/     # Replit component preview server (/__mockup), dev tooling only
│   └── bbm-explorer/       # Old Streamlit experiment, not part of the product
├── lib/                    # Shared libraries
│   ├── access/             # Entitlements, feature tiers, upgrade prompts, analytics, feedback button
│   ├── brand/              # Shared branding: header, ProductNavigation, logo, theme.css
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/                 # Drizzle ORM schema + DB connection
├── docs/                   # Design notes and release audits (start at docs/README.md)
├── scripts/                # Utility and data-processing scripts
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── tsconfig.json
└── package.json
```

## Multi-App Architecture (DraftIQu)

DraftIQu is a suite of front-end apps in this monorepo, all sharing one backend (`api-server`, mounted globally at `/api`), one branding package (`@workspace/brand`) and one access package (`@workspace/access`):

- **Main site** (`artifacts/main-menu`) at `/` — home page, **League IQ** (`/leagues`: league import/sync, overview, Power Rankings, matchups, rosters, trades incl. trade calculator, waivers), **Rankings** (`/rankings`: free market rankings + Premium custom ranking sets), `/pricing` + `/premium`, `/account`, `/faq`, and `/admin/*`.
- **Best Ball** (`artifacts/draft-assistant`) at `/best-ball/` — the live best ball draft assistant (see below).
- **Redraft** (`artifacts/redraft`) at `/redraft/` — full redraft draft assistant (league setup, live/mock drafts, draft archive, labs).
- **Record Predictor** (`artifacts/record-predictor`) at `/record-predictor/` — pick every NFL game; opens on the current week. Share export is a PNG drawn directly on a canvas (`src/lib/prediction-graphic.ts`), not a page screenshot.
- **Vegas Value** (`artifacts/vegas-value`) — retired. Do not link to it or advertise it.

League IQ conventions:
- Tabs: Overview, Power Rankings, Luck, Matchups, Rosters, Trades, Waivers. Copy is plain language: no sync internals, provider names, or methodology text in the UI.
- **Power Rankings** are driven only by Record (40%), Starter Strength (30%) and Points For (30%) (`POWER_RANKING_DRIVERS` in `powerRankingsEngine.ts`, calculation version 2.0). Schedule strength, points against and bench value are still computed but carry no weight and never block a rank.
- **Luck** (`components/league/luck/`) is computed in the browser from the overview's final matchups: all-play record, deserved wins, luck = wins − deserved wins. `luck-graphic.ts` draws the shareable PNG on a canvas in three themes.
- Rankings list view supports click-to-move (click a row, then click the destination row) alongside drag and drop and the arrow buttons.

Routing rules:
- All API calls are **root-relative `/api/...`** (the API is mounted globally, not under each app's base path). In `draft-assistant`, `BASE`/`BASE_ADMIN` constants are `""` for this reason; `import.meta.env.BASE_URL` (= `/best-ball/`) is used only for Clerk in-app routing (sign-in/up pages).
- Cross-app navigation uses plain absolute `<a href>` links, NOT wouter.
- Shared theme: each app's `src/index.css` declares `@layer theme, base, clerk, components, utilities;` then imports `tailwindcss`, `tw-animate-css`, the typography plugin, and `@workspace/brand/theme.css`. Fonts (Inter + Outfit) are loaded via `<link>` in each `index.html`.

Navigation conventions:
- `ProductNavigation` (from `@workspace/brand`) is the global nav. On desktop it lives in the **top header row** of every app; each tool's own tabs go in the header's second row as a tab strip. On narrow screens the tool tabs sit beside the logo and the global nav takes the second row.
- Pass `activeProduct="home"` only on the home page and `"none"` on pages that belong to no product (pricing, FAQ, account) so nothing is wrongly highlighted.

Season-aware home page:
- `artifacts/main-menu/src/lib/season-phase.ts` decides DRAFT_SEASON / IN_SEASON / OFFSEASON. Draft tools lead the home page only during draft season; their badge and blurb change with the phase. Do not hard-code "Pre-Season" copy.

Signed-out previews:
- `/rankings` shows the top 25 of the market board to signed-out visitors via `GET /api/rankings/preview` (public, cached, names/positions/teams only — no values or ids). Disable with `PUBLIC_RANKINGS_PREVIEW=off`.
- `/leagues` shows `LeagueIQSample`, an illustrative sample league with invented data, labelled as a sample.

Premium positioning (keep consistent everywhere):
- What Premium includes **today** is the custom rankings workspace (`CUSTOM_RANKINGS_BENEFITS`). Advanced League IQ analytics are roadmap items and must be shown separately as "not available yet", never as checked features.
- League IQ basics and all draft tools are free.

Third-party data and attribution:
- **Stats Guy Fantasy** market values require visible attribution wherever values or rankings derived from them are shown. League IQ carries one quiet credit line at the bottom of every league page (`ValuesCredit` in `components/league/LeagueUi.tsx`); other League IQ copy does not mention the provider. Do not remove or hide that line.
- **FantasyCalc** is the source for the Best Ball ADP refresh (`scripts/update-adp.mjs`). It is redraft consensus, not Underdog best ball ADP; the ADP badge says so and links to FantasyCalc. FantasyCalc's terms require attribution and written permission for commercial use.

API hardening:
- CORS is restricted (`src/middlewares/corsPolicy.ts`) to draftiqu.com, this app's `REPLIT_DOMAINS` / `REPLIT_DEV_DOMAIN`, anything in `CORS_ALLOWED_ORIGINS`, and localhost outside production. Never go back to `origin: true` with credentials.
- Rate limits (`src/middlewares/rateLimit.ts`): 600 req/min per caller across `/api`, 30 writes/min on `/api/leagues` (import/sync hit third-party providers), 10 writes/min on `/api/billing`. Keyed by Clerk user id when signed in, otherwise IP.

## Application: Best Ball Draft Assistant (`/best-ball/`)

A live draft assistant web app for Underdog Fantasy Best Ball drafts. Designed to be run side-by-side with the Underdog draft room (split screen or second monitor).

### Features
- **Draft Setup**: Configure draft position, total teams, total rounds
- **Live Advance Rate**: Blended advance rate prediction using round-specific BBM data (early rounds) + composition matching (late rounds)
- **Position Recommendation**: Suggests which position to take next with BEST/NEUTRAL/CAUTION/AVOID labels; top non-AVOID position always promoted to BEST
- **Position Options**: Shows round-specific advance rate for each position using real BBM IV+V data (not composition matching)
- **Draft Preview**: Simulates ideal rest-of-draft; shows best-reachable AR (≥200 sample filter), optimal target build, and round RANGE windows (R3–7 style) with NOW/SOON/MID/LATE priority badges per position need
- **Draft Summary**: Post-draft screen (when all rounds complete) with trophy header, position count cards, roster display, and Similar Historical Teams table showing BBM II–V compositions with R1/R2/R3 advance rates and similarity descriptions
- **Similar Teams Endpoint**: `GET /api/draft/similar-teams?build=QB-RB-WR-TE&totalRounds=18` — finds compositions within 4-position distance across all 4 BBM seasons
- **Historical Data**: Browse all four BBM seasons with per-season filter chips (BBM II–V, 2021–2024)
- **ADP Autocomplete**: Player search with name, team, and ADP from static 2025 pre-season curated list

### Data Sources (Real BBM Full-Field Data)
- **All four BBM seasons** — full field, streamed from Underdog's public GCS bucket:
  - BBM II (2021): 155,375 R1 teams
  - BBM III (2022): 451,235 R1 teams
  - BBM IV (2023): 677,376 R1 teams + 112,896 R2 + 7,056 R3
  - BBM V (2024): 672,672 R1 teams
  - **Combined: 1,956,658 teams** — all validate at 16.67% advance rate ✓
- **Season files**: `artifacts/api-server/src/lib/bbmData_BBM{2,3,4,5}.json` — loaded on demand by `seasonLoader.ts`
- **Filter data files**: `artifacts/api-server/src/lib/bbmFilterData_BBM{2,3,4,5}.json` — per-team round-indexed binary data (base64, ~44MB total)
  — Generated by `scripts/process-bbm-filter-data.mjs` (memory-efficient flat typed arrays, <2GB heap for all seasons)
  — Loaded at startup by `filterEngine.ts` into columnar Uint8Arrays for fast filtering
- **Multi-season API**: `GET /api/draft/historical-data?seasons=BBM2,BBM3,BBM4,BBM5` — weighted average merge
- **Processing script**: `scripts/process-bbm-seasons.mjs` — targeted column parser (3 strings/row vs N) with R2 cross-reference for BBM III + V
- **Primary lookup**: `artifacts/api-server/src/lib/bbmAdvanceData.json` (v2.0, ~8.5MB, loaded at runtime via `fs.readFileSync`)
  — 3,000 pre-computed roster states keyed as `"QB-RB-WR-TE"` (e.g. `"1-2-3-0"`)
  — Each entry: `recommendations[]` (4 positions with `projected_advance_rate` already in Playoffs % scale, `delta_vs_baseline`, `label`) + `preview[]`
  — `compositions[]`: real R1 advance rates with `r1_teams`, `r1_advance_rate`, `r2_teams`, `r3_teams` fields
  — `round_by_round_rates`: real R1 field advance rates per position per round (e.g., QB R1=6.32%, WR R1=17.63%)
- **Secondary**: `artifacts/api-server/src/lib/bbmRealData.json` — used only for `generateInsights()`
- **Processing script**: `scripts/process-bbm-full.mjs` — two-pass streaming processor
  — Pass 1: Loads team metadata from GCS URLs (no disk write, ~120MB memory for R1)
  — Pass 2: Re-streams for per-round pick statistics
  — Run: `node --max-old-space-size=768 scripts/process-bbm-full.mjs` (takes ~2 minutes)
  — Data URL: `https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters/best_ball_mania_iv_2023_r1_results_pick_by_pick.csv`

### BBM Advance Structure (verified from real data)
- R1 → R2 (Playoffs): top 2 of each 12-team room = **16.67%** ✓ matches RotoViz 16.7%
- R2 → R3 (Semis): top 1 of each 16-team room = **6.25%** → cumulative 1.042% ≈ 1.28% ✓
- R3 → Finals: top 1 of each 16-team room = **6.25%** → cumulative 0.065% ≈ 0.08% ✓

### Key BBM IV Findings (real full-field R1 data, 677K teams)
- WR Round 1: **17.63%** advance rate (best round-1 position)
- RB Round 1: **16.42%** advance rate (near baseline)
- QB Round 1: **6.32%** advance rate (AVOID early — major penalty)
- TE Round 1: **10.95%** advance rate (below baseline)
- QB Round 8: ~**16%** advance rate (prime QB window, near baseline)
- Best compositions: `2-6-7-3` = 18.4%, `3-6-7-2` = 18.2%, `3-5-7-3` = 17.7%
- Baseline: 16.67% average advance rate for all builds combined

### Advance Rate Algorithm (bbmLookup.ts)
The advance rate prediction uses `artifacts/api-server/src/lib/bbmLookup.ts`:
- **Primary**: Roster-state lookup (`getRecommendation(combo, round)`) — direct pre-computed match on `"QB-RB-WR-TE"` key
- **Values**: `projected_advance_rate` is already in Playoffs % scale (~16.7% baseline) — NO scaling factor needed
- **Fallback**: Round-signal-based recommendations using `getRoundSignals(round)` from `round_by_round_rates`
- **Draft preview**: `buildRollingPreview()` — rolling lookup at each round step + position caps (QB≤3, RB≤8, WR≤10, TE≤3) for realistic 20-pick roster plans
- **Data copy**: `build.mjs` copies `bbmAdvanceData.json` to `dist/` at build time (not bundled inline — ~8.5MB)

### API Routes (all under `/api/draft/`)
**Composition-lookup routes (existing, in-memory bbmAdvanceData.json):**
- `POST /advance-rates` — current team → advance rate + recommendation (projects best-reachable AR using getCompositions(200))
- `POST /position-options` — current team → all 4 position impacts
- `POST /draft-preview` — current team + next position → ideal rest of draft + strategyWindows
- `GET /historical-data` — raw historical data table
- `GET /adp` — 2025 Underdog pre-season ADP for 200 players (from adp2025.json, copied to dist/ at build)

**Filter-engine routes (new, RotoViz-style per-team round data):**
- `POST /filter-advance-rate` — picks[] with round numbers → AR from filtered historical population + populationSize
- `POST /filter-position-options` — picks[] with rounds → per-position AR and labels from filtered population
- `POST /filter-top-builds` — picks[] with rounds → top 3 builds by AR in filtered population (≥200 teams per build)
  — Body: `{picks: [{position, round}], currentRound?, totalRounds?, seasons?}`
  — Returns `filterDataAvailable: false` with composition-lookup fallback when filter data not loaded
  — Includes `lowSample: true` warning when filtered population < 200 teams

### ADP Data
Static `artifacts/api-server/src/data/adp2025.json` — 200 players with rank, name, position, team, adp fields.
Path resolution: tries `dist/adp2025.json` (prod), then `../../src/data/adp2025.json` (dev), then `../src/data/adp2025.json`.
`build.mjs` copies it to `dist/` alongside the BBM JSON data files.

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

### `lib/brand` (`@workspace/brand`)

Shared DraftIQu branding consumed by all four front-end apps. Exports:
- `.` — `BrandLogo` and `BrandWordmark` React components (inline styles, no cross-package Tailwind class deps; wordmark color uses `hsl(var(--primary))`).
- `./theme.css` — the full BALLHAWK dark theme (CSS tokens, base layer, fonts: `--font-display` Outfit, `--font-sans` Inter, `--primary` gold).

Imported into each app's `src/index.css` after `@import "tailwindcss"`. Composite TS project referenced by every front-end app's `tsconfig.json`.

### `lib/db` (`@workspace/db`)

Database layer using Drizzle ORM with PostgreSQL. Schema lives in `lib/db/src/schema/`: app/user tables, saved drafts and draft profiles, league foundation (leagues, teams, rosters, matchups, standings, sync runs), league trades, player identity, market value snapshots, ranking sets with publications and history, season win odds, player prop lines and weekly odds.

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
