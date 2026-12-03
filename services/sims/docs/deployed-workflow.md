# Deployed weekly workflow

Operate from the password-protected **Workflow** page under `/admin/`.
No pick is locked automatically.

## Normal week

1. Tuesday, 6 AM Central: the weekly job refreshes source data, runs the existing
   pipeline with unchanged settings, checks prior-week completeness, and uploads
   a versioned model bundle. Failures retry hourly. Its logs and bundle timestamp
   appear on Workflow. **Run weekly refresh** is the manual alternative.
2. Wednesday–Saturday, 8 AM Central: injury/roster sources refresh without
   refitting coefficients. Owner-provided coverage and defensive-coordinator
   changes are uploaded privately through **Data sources and uploads**.
3. Initial: two days before kickoff at 10 AM Central. Collect guarded market
   data and retain the complete official team/player simulation privately.
4. Final: one day before kickoff at 6 PM Central. Refresh injuries and market
   data, retain another simulation, and review Initial-to-Final changes.
   **Review / lock** opens the existing manual lock flow; all existing prior-week,
   QB and pre-kickoff checks remain in effect.
5. Game day: three hours before kickoff, refresh market evidence only and queue
   the post kit. An optional **News re-sim** requires explicit confirmation.
   It creates a separate private result and never replaces an existing pick.
6. **Generate post kit** uses the exact latest completed Final/News result,
   its original model bundle and timestamp. The frozen engine produces a
   representative game, thread and full/landscape/square replay outputs.
   Rendering is serial in an isolated child process. Runtime, memory and each
   output's render time are saved with the job. Errors are visible, not replaced
   with old outputs.
7. Review and copy the numbered posts, download videos/stills, then optionally
   record **Posted** time. A manual lock or explicit **Publish** approves public
   output. Only the reviewed highlight and preview image can be served publicly.
   Later private News runs do not automatically replace an approved public replay.

Missed historical stages are not backdated. Manual runs record their actual time.
Initial and Final stage records are retained; use News for a later new forecast.
The existing first-sim/lock CLV evidence is immutable, including any first-sim
evidence captured before this workflow was introduced.

## Persistence and restart behavior

PostgreSQL owns jobs, progress, stage results and posting/review state. App Storage
owns immutable model bundles, media and private runtime snapshots. Local files
are disposable caches restored from storage after a fresh deployment. A
database advisory lock serializes workers across processes. Interrupted jobs
become failed and can be retried; no automated lock is retried or created.

Paid pulls share the existing global quota/rate guard and recent pulls across
games. Workflow displays the stage credit plan; quota-limited skips are logged
and saved lines retain their real timestamps. No historical odds are invented.

## Configuration

Production uses `WORKFLOW_ENABLED=true` to arm scheduled work. Manual queueing
still works when the scheduled worker is disabled. The legacy unfinished story
page remains behind `PHASE11B_ENABLED=false`.

Non-secret optional environment settings:

| Setting | Default |
|---|---|
| `WORKFLOW_INITIAL_DAYS` | `2` |
| `WORKFLOW_INITIAL_CT` | `10:00` |
| `WORKFLOW_FINAL_DAYS` | `1` |
| `WORKFLOW_FINAL_CT` | `18:00` |
| `WORKFLOW_GAME_DAY_HOURS` | `3` |
| `WORKFLOW_INJURY_CT` | `08:00` |
| `WORKFLOW_MIN_RENDER_MEMORY_MB` | `4096` |

Offsets apply to each kickoff weekday, not a Sunday-specific calendar. Invalid
stage ordering fails explicitly. Production needs an always-on Reserved VM,
Node, FFmpeg and Chromium. The render guard's 4 GiB floor is a safety minimum,
not a verified production capacity guarantee; production timing/peak-memory
verification is still required before relying on automated kits.
The weekly fitting job also refuses to start on a known memory limit below
4 GiB, before downloading inputs or starting a fit.

Optional email notifications are not configured; failures and lock reminders
currently appear in the admin dashboard.

## One-time release setup, not weekly operations

- A release preparation script packages the frozen engine's private runtime
  inputs into App Storage. This is not a weekly workspace dependency.
- Publish the development database schema through the normal publishing flow.
  Startup/build commands do not execute production DDL.
- The public process requires its separate restricted database login. Follow
  `docs/public-reader-production.md` once using the production SQL console.
  Creating tables through Publish does **not** create database roles or passwords.
  Public reads remain fail-closed until this is complete.
- `APP_PASSWORD` and `PUBLIC_READER_PASSWORD` must exist in production Secrets.
- Production validation is separate from development tests. Record actual
  production bundle timestamps, stage comparisons, thread text, render timings,
  memory use and stills; do not substitute previous workspace runs.
