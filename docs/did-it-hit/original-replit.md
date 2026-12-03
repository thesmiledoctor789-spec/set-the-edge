# Did It Hit?

Did It Hit? is a public ledger of sports betting creators' picks.
Phase 2 adds NFL weekly game matching and explicitly approved historical odds;
grading remains manual and original imported hand grades are immutable.

## Scope and source brief

- The original workspace contained only the uploaded brief, not a legacy app.
- The source brief is preserved unchanged in `attached_assets/Pasted-Build-a-web-app-called-Receipts-placeholder-name-keep-b_1793042203670.txt`.
- Build in phases and finish and verify each phase before moving on.
- Phase 1: PostgreSQL records, password-protected admin pick entry and grading,
  creator management, public leaderboard/profiles/pick records and audit histories.
- Do not implement later-phase automatic odds lookup, settlement jobs, Staking Lab, or creator accounts during Phase 1.

## Workspace

- `artifacts/receipts/`: React + Vite web frontend, preview path `/`.
- `artifacts/api-server/`: shared Express backend, path `/api`.
- `artifacts/mockup-sandbox/`: pre-existing component preview sandbox.
- `lib/db/`: PostgreSQL + Drizzle schema.
- `lib/api-spec/openapi.yaml`: API contract for public records and admin actions.
- `lib/api-client-react/` and `lib/api-zod/`: generated client and validation packages.

## Run and verify

Use the managed workflows, which provide the required service environment:

- `artifacts/receipts: web`
- `artifacts/api-server: API Server`

Do not run root-level `pnpm dev` or manually supply artifact ports.
The shared proxy routes `/api` to the backend and `/` to the frontend.

- `pnpm run typecheck`: workspace typecheck.
- `pnpm --filter @workspace/api-spec run codegen`: regenerate API client and Zod schemas.
- `pnpm --filter @workspace/db run push`: apply development schema changes when models are added.
- `DATABASE_URL`: database connection, managed through environment settings; never commit credentials.

## Season attribution and trust

The newer user scope overrides the attachment: include only seasons that start in
2026 or later. NFL/MLB/WNBA begin at 2026; NBA/NHL begin at 2026-27.
NFL January/February 2027 playoffs remain in season 2026.
Manual calendar attribution uses the league table's start/end months and exact
initial opening dates. Offseason and contradictory labels are rejected. Within
overlapping regular/postseason months, the admin confirms season type; this is not
authoritative schedule verification. Phase 2 NFL imports use nflverse schedule
season/week/game type metadata, not the calendar year of a game.

Opening-date references used for initial config:
- NFL 2026-09-09: https://media.nfl.com/football-information/2026/news/2026-nfl-schedule-announced
- NBA 2026-10-20: https://www.nba.com/news/key-dates
- NHL 2026-09-29: https://www.nhl.com/news/nhl-home-openers-for-2026-27-season
- MLB 2026-03-25: https://www.mlb.com/news/mlb-2026-schedule-released
- WNBA 2026-05-08: https://www.wnba.com/news/2026-regular-season-key-dates

Branding is served from the backend brand config. UTC storage/entry; display defaults
to America/Chicago. Manual prices and verified historical prices are distinguished;
missing closing lines are never fabricated.
Returns, ROI, and the cumulative-units chart use only flat 1u stakes and
market-sourced prices (`line_status=found`). Manual prices are unverified and
excluded from monetary metrics. Original hand grades still contribute to W–L
unless explicitly excluded. Never add creator price/stake comparison features.

## Admin and development data

Set ADMIN_PASSWORD through Secrets; SESSION_SECRET protects database-backed sessions.
There is no default password or bypass. The API rate-limits login, uses HttpOnly
same-site cookies and rejects cross-site admin mutations. Started edits and all grades
need public reasons. Pick removals are soft deletions with public pick records retained.

`pnpm --filter @workspace/api-server run seed` initializes league config and labeled
fictional demo data once. Clearing demos cannot erase real picks; it will not reseed
them. This is a development command, NOT a startup or production migration.
`pnpm --filter @workspace/api-server run test` covers season/math and transactional
database operations; database tests remove only the temporary records they create.

## CSV imports and unmatched picks

Admin > Import supports the NFL regular-season anytime-TD CSV format with an
explicit preview/confirmation step, editable/skippable rows, per-week counts,
server-side revalidation, and import history. Files are parsed transiently;
only normalized picks and audit metadata are persisted, not uploaded file bytes.
Import confirmation is transactional and serialized; a unique normalized import
key prevents duplicate picks, including on concurrent/repeated imports.

Unmatched imports have NULL game, kickoff, and odds, `pending_lookup` line status,
and `manual import` settlement source. Original `reference_result` is immutable
through the API. Grades may contribute to W–L; monetary metrics/trends exclude
unpriced picks, and UI shows unavailable rather than invented zero returns.
Only result/notes corrections with public reasons are allowed on all imported picks;
verified game/price changes must go through the verification workflow.
Import history records filename, counts, actor, and timestamp; each pick has an
import audit entry. Clear-demo never deletes imported real picks.

The CSV season/week is an unverified claim: the initial validator checks the NFL
season floor and posting-date contradictions without inventing event metadata.
Later matching must validate the actual game's season and posting-before-kickoff.
Historical verification must estimate credits and obtain explicit approval before
paid requests, reuse event/snapshot fetches, and leave reference grades unchanged.
Later settlement must expose auto/reference mismatches for admin review, not
silently replace the original hand grades.

## Phase 2 verification

Admin > Verify lines provides free dry runs, weekly roster match corrections,
single-pick testing, budget-approved bulk runs, separately approved closing lines,
live progress and a raw cached response/all-book price viewer.

Confirmed corrections persist stable nflverse player identities in player aliases;
future picks resolve the confirmed identity against their own week's roster.
Admin-saved hard caps default to 1,200 opening / 1,100 closing credits.
Approvals above the saved cap are rejected. Cap exhaustion pauses before another
request; explicitly approved resume retains cumulative spend and completed picks.
Historical API timestamps use whole-second UTC (fractional seconds return 422).
The server accepts either ODDS_API_KEY or the configured ODDS_API_Key spelling.

- NFL adapter uses nflverse weekly rosters and games.csv. Team names use one fixed
  32-team table. The adapter registry leaves other four leagues unimplemented.
- Local CSV source cache lives under ignored `generated-artifacts/nflverse-cache`
  and refreshes daily. It is not committed or bundled for deployment.
- Normalize names before exact matching; use fuzzy >=0.85 only without exact
  candidates. Prefer offensive skill positions; ambiguous/fuzzy candidates need
  an audited correction. Schedule times are America/New_York, including DST.
- Before-post games stay visible but `record_excluded` removes them from W–L,
  samples, money metrics and trends. Hand grades and references stay unchanged.
- ODDS_API_KEY is an optional server secret required only for paid actions.
  No paid call happens on startup, dry run, correction, polling, or cache viewing.
  Each paid action requires a current dry-run id, explicit approval phrase and
  credit ceiling. A global session advisory lock serializes verification actions.
- Persist request cache entries in PostgreSQL, keyed by credential-free endpoint
  and canonical UTC date; cache successes and HTTP failures. Track account used,
  remaining, per-action spend and cache hits. API credentials never leave server.
- Base estimate is unique posted times + matched game/post groups ×10. Maximum
  permits 13 snapshots per group and up to 16 games per unresolved fallback post;
  fallback/retries may exceed base, but the server stops at the approved ceiling.
- Request hourly retries only when the market is absent, up to +12h and before
  both schedule/provider kickoff. A present market missing the player is not_found.
  All books remain cached, preferred_books determines entry price, fuzzy odds names
  are flagged rather than silently priced.
- Closing requests use five minutes before kickoff and share each event snapshot.
  CLV%=(entry decimal / closing decimal - 1)*100; compare same book when available,
  flag a different-book comparison. Closing prices never trigger automatic grading.
- Tests use a saved fixture and mock transport, never paid provider calls.
  Production schema changes must be applied through the normal publish workflow;
  development schema push does not update production automatically.
