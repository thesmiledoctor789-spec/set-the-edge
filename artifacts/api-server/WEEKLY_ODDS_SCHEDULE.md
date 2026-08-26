# Weekly odds scheduled deployment

The API process deliberately does **not** own a weekly SportsGameOdds timer.
Publish one Replit **Scheduled Deployment** for the one-shot job below:

- Build command: `pnpm --filter @workspace/api-server run build`
- Run command: `pnpm --filter @workspace/api-server run start:weekly-refresh`
- Schedule: `0 13,23 * * *` (13:00 and 23:00 UTC every day)

## Publish prerequisite

Publish the API changes before enabling the schedule. Replit Publish is this
project's production schema-migration mechanism; its schema diff must apply the
single additive `weekly_odds_refresh_state` table exported from
`@workspace/db`. Do not duplicate that table in `initAppDb()` startup DDL.

The verified development-to-production diff contains only that `CREATE TABLE`
statement, with no destructive or backwards-incompatible changes. Enable the
scheduled deployment only after Publish reports that the schema change
completed successfully.

The job and the admin manual refresh share a PostgreSQL advisory lock, so an
overlap exits without making a second provider call. The SportsGameOdds key and
database connection remain server-only deployment environment variables.

The weekly active-board boundary remains Tuesday at 2:00 AM
`America/Chicago`; the schedule only controls acquisition cadence.