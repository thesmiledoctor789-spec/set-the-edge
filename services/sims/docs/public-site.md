# Public Sunday Ledger

## Addresses and status

The public artifact owns `/`; the existing Streamlit artifact owns `/admin/`.
They run in separate processes with path-based routing. The live deployment is
unchanged until the owner clicks Publish. Use deployment metadata to confirm
the real published origin; never substitute a workspace URL for production.
Deployment metadata most recently identifies `https://sundayledger.net` as the
primary origin and `https://SundayLedger.replit.app` as an additional URL.
After the owner publishes successfully, public pages belong at the origin root
and the private simlab at `/admin/`. PUBLIC_ORIGIN uses the verified primary
origin for social images. These configured addresses are not proof that the
new public routes are live.

Public routes: `/`, `/game/<game_id>`, `/record`, `/about`.
Public result API (GET and HEAD only), all read from the same in-memory copy of the published data:

- `/api/public/core`: every published game without player tables (scores, picks, grades, official props and TDs). The board, record and props pages use this. It is also placed in each page's HTML (`window.__SL_CORE__`).
- `/api/public/game/<game_id>`: one game in full (player projections, replay). Game page only.
- `/api/public/props/<season>/<week>`: every prop the model likes for one week. Props page only.
- `/api/public/ledger`: the whole season in one file (about 10 MB by Week 14). Kept for old links; no page uses it.
All other public API paths and mutation methods are rejected.
The admin requires its existing APP_PASSWORD and twelve-hour session.

## Credential boundary

The public process receives only an explicit environment allowlist. In
particular it never receives DATABASE_URL, PGUSER, PGPASSWORD, APP_PASSWORD,
ODDS_API_KEY, SESSION_SECRET, or App Storage credentials. Its only database
login is `ledger_public_reader`, which has SELECT on `ledger_public_versions`
and no access to overrides, scenarios, raw inputs, private history, API
usage, the lock-recovery outbox or analytics.

The public reader refuses to serve if its login is not the expected role,
is privileged, inherits roles, has schema CREATE, can read other public
tables, or has table write grants. Setting a transaction read-only is not
the security boundary. The PostgreSQL role grants are.

Choose either:

- `PUBLIC_DATABASE_URL`: a connection URL for this restricted login only; or
- `PUBLIC_READER_PASSWORD`: a new random password with at least 24 characters.
  The private launcher passes non-secret host/database/SSL metadata separately
  and authenticates the public child as `ledger_public_reader`.

Never put the owner connection URL into PUBLIC_DATABASE_URL.
Missing or excessive credentials produce a public 503, never an owner fallback.

### Development setup

The additive table schema is `migrations/006_publication.sql`. The explicit
development role setup is `scripts/public-role-development.sql`. After the
password is saved using Replit Secrets, run:

```
python scripts/configure-public-reader-dev.py
```

This sets only the development role password, tests the separate login and
prints no credentials. Restart the API/public services after configuring it.

### Production setup

Publish applies the new additive tables; do not select “overwrite production
data”. Roles, passwords and grants do **not** automatically copy from development
to production. A database administrator must independently provision the
restricted login and SELECT grant in the production database console, then
configure its password/URL in production Secrets. Use the same least-privilege
role attributes and the one-table SELECT grant as the development role file.
Do not grant SELECT on all tables, role membership, ownership or schema CREATE.
There is deliberately no production migration script, build-time DDL or
startup schema repair.

The owner must complete that production credential step and click Publish.
Do not describe the public site as live, or verify a production role, before
those steps actually happen.

## Publication workflow

1. Run/review the existing saved simulations in the password-protected admin.
2. Open **Publish To Public** and select season/week and games (or entire week).
3. Confirm review and press **Publish to public**.
4. The public cache adopts the new immutable versions within 60 seconds.

No automatic simulation, odds pull, score refresh, raw draw export or model
training occurs while publishing or viewing public results. Inputs/results
are explicit scalar allowlists, not arbitrary JSON from private tables.

New official database locks automatically publish the exact locked pick in
the same transaction using a savepoint. A web lock also retains the exact
simulation in a private outbox; after lock commit, a fuller public snapshot
is copied. Publication failure cannot undo or overwrite the official lock.
Retry retained failures from **Publish To Public**. CLI locks without a saved
team/player simulation show the exact locked lines and timestamp, but no
invented scores, empirical probabilities or detailed simulation timestamp.
Older pre-feature locks are not automatically backfilled.

Changes to private simulations, inputs, odds, scores and derived grades do not
automatically change an existing public version. Publish again after reviewing
new finals/grades. Re-publishing a locked game retains its original locked
simulation, only adding reviewed final/line evidence; it never substitutes a
later scenario. If publication includes an after-kickoff private scenario that
does not match the official record's eligible pre-kickoff observation, that
scenario is not silently counted in the public record.
For completed unlocked/retro games with an eligible record, publication selects
that record's exact saved observation rather than an after-game private scenario.

Historical missing empirical distributions, original injury reports, first
lines or simulation timestamps remain explicitly unavailable. No reconstruction
is presented as observed evidence. Initial line means the captured consensus
at the first saved simulation, not necessarily a sportsbook's true opener.
Every displayed line history is captured strictly before kickoff.

## Hosting and performance

The public web artifact builds Vite assets and serves them through the
isolated Node public service, launched by `src.public_site_server`.
The API service is separately launched with a filtered environment.
The admin artifact still runs Python Streamlit with baseUrlPath `admin`;
its production entry point retains the existing private market scheduler.
Do not start the scheduler inside a public process.

Result cache TTL: 60 seconds; HTTP max-age 30 seconds; one in-flight refresh;
at most two DB connections; 1.5 second query limit; at most 1,200 published
games per read; failed reads back off for 60 seconds. Rate limit: 120 requests
per transport peer per minute and 6,000 per process per minute, with a bounded
10,000-key map. Proxy peers can share a limit; X-Forwarded-For is not trusted.
These are process-local protections, not a distributed CDN quota.

Production serves per-page crawler title/description, Open Graph and X/Twitter
tags, including game-specific metadata. PUBLIC_ORIGIN is the deployment-verified
origin used for the branded preview image. The image contains the actual
favicon mark and “NFL simulations, every game”. No admin password is required
to reach published pages.

## Privacy-friendly counts

The browser makes a credential-free same-origin GET to `/view.gif` on page
navigation. Only allowlisted page paths and day-level aggregate counts are
retained. There are no cookies, persistent visitor IDs, raw IP logs, external
analytics, or unique-person claims. An ephemeral salted hash of the transport
peer exists only for the short-lived in-memory abuse limit.

Counts stay in a bounded public-process memory map. The authenticated admin
drains them over a mode-0600 UNIX socket in a mode-0700 directory and persists
day/path totals using the private admin connection. The public DB role cannot
read or write analytics. There is no HTTP counts endpoint. Counts not yet drained
can be lost on restart; they are simple page-request counts, not billing data.

## Verification

The separate development reader login was tested for SELECT on published data
and denials on INSERT, UPDATE, DELETE, private simulations, overrides and counts.
The production web entry point was checked for crawler metadata and rejection
of mutation, internal and admin URLs. Streamlit AppTest checks its real password
gate without signing in. The real public preview initially has no published
games; this is intentional, not a request to seed unreviewed results.

`tests/public-browser.mjs` in the public artifact exercises anonymous navigation
and browser-only serialized fixtures without DB writes. Run against the active
development workflows with a compatible Playwright Chromium installation.
Interactive browser automation was blocked in this workspace by the browser
runtime; do not describe those fixture-populated browser checks or the signed-in
admin publishing UI as verified.
