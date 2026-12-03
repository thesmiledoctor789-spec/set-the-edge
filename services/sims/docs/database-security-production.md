# Production database security setup

Publish manages the table schema, not PostgreSQL functions, triggers, roles, or
grants. Never install these during startup or a deployment build.

The audit found all nine custom triggers and four guard functions absent in
production. The existing public reader had its SELECT/USAGE grants, but lacked
its read-only default and 1500 ms statement timeout.

## Run once, then verify

1. Open this project's **Database** tool and choose **Production Database**.
2. Open its SQL console. Confirm the production selection before running anything.
3. Open `scripts/database-security-production.sql` in the workspace editor.
   Copy the entire file, including `DO $security_setup$` through the final
   `$security_setup$;`, into the production SQL console.
4. Select the entire statement and click **Run**. It is one atomic operation.
   Run it when no lock/write job is active; a lock-timeout error means retry later.
   **Executed / no rows** is normal: it installs security objects, not data.
   On any error, none of its changes commit. Do not continue past an error.
5. Run the same statement a second time if desired: it must succeed unchanged.
6. Replace the console contents with `scripts/verify-database-security.sql`
   and run it. It must return **nine rows, all PASS**, with the listed triggers.
   This SELECT does not lock or mutate any pick.
7. Publish the code changes to expose the new UI. Sign into `/admin`, open
   **Diagnostics**, and use **Refresh Database Safety Check**. Every row must PASS:
   the four function bodies, all nine triggers, restricted-reader settings,
   effective grants/denials, private shadow boundary, and admin access.

The setup restores development guard definitions and trigger events, preserves
existing evidence and activation timestamps, and does not reset a reader password.
If the reader is newly created, set its password separately using the existing
`docs/public-reader-production.md` process; never put a password in a script.
An existing reader with unexpected privileges or memberships causes a rollback
rather than silently repurposing the role.

The SQL verification checks trigger bindings and enable modes. Diagnostics also
checks the exact reviewed function bodies and execution attributes. Neither check
inserts or locks picks; neither proves the configured password can log in.

Source: https://docs.replit.com/features/data-and-storage/publish-database-changes
