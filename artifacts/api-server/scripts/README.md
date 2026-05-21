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

Default source is the public FantasyCalc consensus values feed:

```
https://api.fantasycalc.com/values/current?isDynasty=false&numQbs=1&numTeams=12&ppr=0.5
```

Underdog does not publish a public ADP API. FantasyCalc's redraft
consensus is the closest public proxy, and it tracks Underdog BBM ADP
closely at the top of boards. Override the source URL with the
`ADP_SOURCE_URL` env var; note that a different source shape will need a
new normalizer in `parseAdpSource.mjs`.

Other tunables:

- `ADP_LIMIT` — keep top N players (default 250)
- `ADP_MOVER_THRESHOLD` — pick delta that counts as a notable mover (default 5)

## Schedule it (daily)

The easiest path on Replit is a **Scheduled Deployment** running the
command above on a daily cron. The script is idempotent and safe to run
manually any time.

If you'd rather drive it from the running workflow box, add a cron entry
(or a `setInterval`-based wrapper) that runs:

```
node artifacts/api-server/scripts/update-adp.mjs
```

The api-server polls the file's mtime on every `/api/draft/adp` and
`/api/draft/adp/meta` request, so the next API call picks up the new
snapshot.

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
