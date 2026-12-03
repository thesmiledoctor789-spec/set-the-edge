# Database schema changes

The schema source of truth is `../src/schema`. This project uses Replit's managed
PostgreSQL databases. Migration SQL in this directory records explicit
development-side data/schema operations. Never run it at application startup or
in deployment build commands.

## Removing creator price/stake comparisons

`20261031_remove_creator_claims.sql` removes the two retired columns and their
active warning flags. It does **not** modify grades, source links, locks, prices,
closing lines, settlement review state, or the audit log.

Before applying the development migration, full CSV backups of the development
and production bets tables were saved under the ignored, non-served
`generated-artifacts/backups/` directory, with row counts verified. The change
removed 24 non-null development price/stake pairs. Production had no non-null
values in either retired column.

For production, Publish computes and applies the schema diff against the updated
development database. Review and confirm the column drops in the Publish UI.
Do not use the overwrite-data option: development and production intentionally
retain their own current rows and grades. There were no retired warning flags in
production requiring data cleanup.

## Trusted creator accounts

`20261110_trusted_creators.sql` is an additive development migration for creator
allowlists, OIDC sessions, avatar upload ownership, release timing, live/imported
origin and locked stake sizing. Existing picks retain 1u and public visibility;
the former claimed price/stake fields are not restored. Publish applies the
schema diff to production without overwriting production records. Startup
performs only a one-time data bootstrap of the requested ProFanatics profile,
with access disabled and no email. Add allowed emails in Admin after publishing.

Jake Venom's pre-change snapshots and the exact-statistics comparison report are
also retained in that backup directory. Production must be checked again after
Publish; a pre-publish snapshot check is not a post-deployment verification.
