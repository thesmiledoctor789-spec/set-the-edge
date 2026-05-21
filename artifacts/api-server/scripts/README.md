# ADP updater

`update-adp.mjs` refreshes the canonical `src/data/adp2025.json` snapshot
that powers the advisor. The API server hot-reloads the file when its
mtime changes, so a successful run is picked up without a server restart.

## Run it manually

```
pnpm --filter @workspace/api-server run update-adp
```

On success you'll see:

- `[adp] backup written: src/data/adp-backups/adp2025-<timestamp>.json`
- `[adp] wrote <N> players → src/data/adp2025.json`
- `[adp] refreshed dist copy: dist/adp2025.json` (if a build is present)
- A list of movers (rank change ≥ 5, plus new / dropped players)
- `[adp] diff log: src/data/adp-backups/movers-<timestamp>.json`

If the fetch or parse fails the previous `adp2025.json` is left untouched
and the script exits non-zero — cron/Scheduled Deployments will surface
the failure but the running server keeps serving the last good snapshot.

## Source

The updater supports two source formats today, selected via
`ADP_SOURCE_FORMAT`:

### `fantasycalc` (default, no auth)

```
ADP_SOURCE_URL=https://api.fantasycalc.com/values/current?isDynasty=false&numQbs=1&numTeams=12&ppr=0.5
ADP_SOURCE_FORMAT=fantasycalc
ADP_SOURCE_LABEL="FantasyCalc consensus (half-PPR redraft)"
```

This is the public FantasyCalc consensus values feed. It's the default
because it's open and stable. It tracks Underdog Best Ball ADP closely
at the top of boards but diverges in the mid/late rounds, and it strips
generational suffixes (so "James Cook III" arrives as "James Cook").

### `underdog` (recommended, true Underdog ADP)

```
ADP_SOURCE_URL=<your Underdog ADP endpoint>
ADP_SOURCE_FORMAT=underdog
ADP_SOURCE_LABEL="Underdog Best Ball ADP"
```

This is the actual Underdog Best Ball ADP feed. The normalizer accepts
the three shapes Underdog's endpoints return today:

- `{ players: [{ first_name, last_name, name_suffix?, position_id | position, team_id? | team_name?, adp }] }`
- a bare top-level array of the same row shape (community mirrors)
- `{ appearances: [{ adp, player: { ...same fields... } }] }`

`name_suffix` is re-joined onto the display name so "James Cook III"
and "Marvin Harrison Jr." retain their suffixes — the main ergonomic
win over FantasyCalc.

Underdog does not publish a fully open ADP API; you'll need to point
`ADP_SOURCE_URL` at either (a) a paid passthrough that re-exposes
Underdog's ADP, or (b) an authenticated session bearer that your own
Underdog account is permitted to hit. Don't commit that URL — set it in
the api-server's environment via the environment-secrets skill.

### Other tunables

- `ADP_LIMIT` — keep top N players (default 250)
- `ADP_MOVER_THRESHOLD` — pick delta that counts as a notable mover (default 5)

## Schedule it (daily)

Two supported paths:

**1. In-process scheduler (default off, easy to turn on).** Set
`ADP_AUTO_UPDATE=1` in the api-server's environment. The server then:
- on startup, checks the snapshot's age and runs one update if it's
  older than `ADP_SCHEDULE_MAX_AGE_HOURS` (default 24);
- thereafter runs every `ADP_SCHEDULE_INTERVAL_HOURS` (default 24).

Each run spawns this script as a child process, so a fetcher failure
can't crash the server. Logs are emitted via the server's logger
(grep for `adp-scheduler`).

**2. Replit Scheduled Deployment.** Configure a daily Scheduled
Deployment running:

```
pnpm --filter @workspace/api-server run update-adp
```

Either approach is fine. The api-server polls the file's mtime on every
`/api/draft/adp` and `/api/draft/adp/meta` request, so the next API call
picks up the new snapshot without a restart.

## Source label

The updater writes a sibling `src/data/adp-source.json` with the
upstream label, URL, fetch time, and player count. The api-server reads
that file when the ADP snapshot's mtime changes and exposes the label
as the `source` field on `/api/draft/adp` and `/api/draft/adp/meta`, so
the UI always reports honest provenance for whichever feed last
refreshed the data. You can also pin the label via `ADP_SOURCE_LABEL`
on the api-server.

## UI indicator

The Account page renders an "ADP updated: <date>" footer line. If the
snapshot is older than 7 days the line turns amber and shows the age, so
a silently broken cron is visible.

## Tests

```
pnpm --filter @workspace/api-server run test:adp
```

Tests run against the checked-in `tests/fixtures/fantasycalc-sample.json`
fixture so they don't need network access.
