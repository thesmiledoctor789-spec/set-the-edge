# Automatic verification and NFL settlement

## Jobs

Admin → Jobs (or `/admin/jobs`) polls durable database-backed jobs. New CSV/pasted CSV imports and builder saves enqueue in the same transaction as the picks. Nothing automatically queues the existing imported history for another opening run.

- Entry: live odds for posts no more than ten minutes old, historical otherwise. Free matching first. Automatic approval is at most 300 credits and never above the saved opening cap. Larger estimated batches pause before paid requests. Exhausting any approved cap pauses before the next request; resuming uses a cumulative budget and retained cache.
- Closing: every five minutes, games starting within ten minutes, one shared game snapshot covering its markets. Missing a kickoff uses the historical snapshot at kickoff minus five minutes. Saved closing cap, default 1,100 per cycle.
- NFL settlement: daily 9am America/Chicago and Tuesday 6am, with timezone/DST-aware scheduling. Settle now queues the same free adapter. Final scores support h2h/spreads/totals. Weekly player stats plus full-game snap coverage support anytime TD: rush + receiving + special teams + fumble recovery; passing TDs excluded. Overtime counts. Missing/contradictory evidence or unsupported markets do not become invented losses/voids.
- Movement: off by default, hourly only while explicitly enabled. Live US region price requests, grouped by game/markets, capped by the opening limit per run. The pre-toggle weekly estimate covers currently known open picks through kickoff, capped at the next seven days. New picks can raise it.

All workers serialize with manual verification using the same PostgreSQL advisory lock. Durable reservations are written before provider calls, so an uncertain transport outcome is not automatically retransmitted. Interrupted running jobs require review/approval; cached successful responses and partial progress remain intact. On-page alerts fire after two consecutive failures. Turning movement off stops subsequent paid requests; an already-sent request cannot be cancelled.

Stats and snap sources are nflverse's current `stats_player/stats_player_week_YEAR.csv` and `snap_counts/snap_counts_YEAR.csv` releases. nflverse's older `player_stats_YEAR.csv` naming is no longer used. Settlement revalidates final-game season and type; never grades solely because enough time has elapsed. Non-NFL schedules use ESPN event season metadata, including end-year-to-start-year conversion for NBA/NHL.

Original `reference_result` never changes. Differing grades remain in Jobs → Mismatches until an admin explicitly chooses a result with a public reason. That reviewed choice persists across repeat automatic runs with the same automatic grade. Explicit no-bet exclusions remain excluded.

## Publish on Reserved VM

The workspace deployment target is configured as `vm`. The API production command remains the existing built Node server; the web artifact remains static. The scheduler starts inside the API process, without browser traffic or an external cron service. Do not publish on Autoscale if relying on these in-process timers.

1. Open Publishing → Adjust settings.
2. Select/confirm Reserved VM and choose CPU/RAM. Official August 2026 documentation lists 0.25 vCPU / 1 GiB at $0.0104/hour, about $7.59 per 730 hours. The publishing screen's current quote is authoritative. A larger machine costs more; database, outbound transfer, provider odds credits and any other usage are separate. Subscription credits may offset charges.
3. Review deployment secrets (ADMIN_PASSWORD, SESSION_SECRET and the existing Odds API secret); do not paste their values into code or chat.
4. Review and apply the additive production schema changes offered by Publishing: automation job table and new nullable/defaulted bet metadata fields. Do not copy or overwrite the production data with the dev dataset.
5. Click Publish/Republish. Configuration here does not itself publish or change the currently serving deployment.
6. Sign in to the published app → Admin → Jobs. Check next run times, movement remains off, then watch for completed cycles or clear source/provider errors. Dev and production job state/data are separate.

The published deployment was Autoscale before this change. Merely saving `deploymentTarget = "vm"` does not move the currently live app until the user republishes.
