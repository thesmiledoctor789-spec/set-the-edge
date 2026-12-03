# Production public-reader setup

The public API deliberately fails closed unless its independent login can read
only `public.ledger_public_versions`. Replit Publish copies table schema, not
roles, passwords, or grants. This is a manual database-administrator operation,
not an app startup or build hook.

## Steps

1. Open Replit's **Database → Production → SQL console**. Confirm Production is
   selected. Run `scripts/public-role-production.sql` there. The script creates
   the restricted role if missing, grants read-only access to the publication
   table, and rolls back on unsafe existing privileges. It does not change tables
   or records. If it reports an error, stop rather than granting broader access.
2. In that console only, set the role password to the exact existing value of the
   **PUBLIC_READER_PASSWORD** Replit Secret:

   ```sql
   ALTER ROLE ledger_public_reader PASSWORD '<existing secret value>';
   ```

   Replace the placeholder locally in the console; do not execute it literally.
   Double any single quote within the password for SQL quoting. Never paste the
   filled-in statement into chat, a source file, a screenshot, or a report.
   Do not change APP_PASSWORD. The newly created role cannot authenticate until
   this step is complete. Repeating step 1 does not reset the password.
3. Publish the prepared application code using Replit's Publish control. No
   production-data overwrite is needed. Keep both existing password secrets.
4. Verify `/api/public/ledger` returns 200 from a logged-out session. The API
   caches failures for 60 seconds, so allow that cache to expire if checking
   without restarting. No public games is a valid response if none were reviewed
   and published; do not publish private simulations just to populate the page.
5. Verify the admin password gate, current-week board, latest bundle timestamp,
   Run Sim, and Update Market Data. The Workflow page now runs the deployed
   weekly refresh and retains its new bundle timestamp. Do not lock any picks
   during this check.

If authentication still fails, verify secret parity in the console/Secrets UI;
do not switch the public API to the database-owner credentials.

Replit reference:
https://docs.replit.com/features/data-and-storage/publish-database-changes
