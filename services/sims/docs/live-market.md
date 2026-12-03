# Live market tracking

The deployed app's market data is separate from its frozen model bundle.
Updating market data never runs a simulation, fits a model, changes a saved
forecast, regrades an original line, or rewrites an official pick.

## Publishing once

Publish the code and development schema changes, **without overwriting production
data**. The configured production target is Reserved VM, with
`python -m src.simlab_server` as its run command. This starts Streamlit and its
market scheduler in the same process, including when nobody is visiting.
`ODDS_API_KEY` must exist in production Secrets.

The new schema consists of market pulls, individual book/side quotes, milestone
evidence, shared rate/quota state, and scheduled-job state. Pulls, quotes and
milestones have database-enforced append-only protection. No startup/build DDL is
used. Publish is responsible for applying the schema.

## Updating lines

Sign in and choose **Update Market Data** on Games or any game page. Each paid
pull requests `spreads,totals,h2h` together for `regions=us`, using American
prices. A free sports-metadata quota check verifies the shared key's balance
before each paid request, including credits spent by the workspace or other
clients; it does not request odds.

The board recalculates comparison edges from unchanged saved model projections.
Game pages show consensus, best available numbers/prices/books, moneylines,
captured history and milestone markers. Historical games show their last saved
pre-kickoff lines, not in-play prices. Responses available only after kickoff
cannot become a pre-kickoff snapshot.

One shared Postgres guard allows at most one paid collection attempt per five
minutes across manual actions, scheduled jobs and new official locks. New locks
can reuse a successful pull from that collection window; the original lock
validator still checks freshness, completeness, prior-week data, QB confirmation
and kickoff. Existing locked rows are never edited.

The app shows remaining credits and refuses paid pulls below the configured
reserve (default 40). Errors preserve prior market data; billed quota is retained
even if the new payload fails validation. An ambiguous network timeout
conservatively reserves three credits until a free quota reconciliation.

## Schedule and configuration

All wall-clock times use `America/Chicago`, including daylight-saving changes.

| Variable | Default | Purpose |
|---|---|---|
| `MARKET_SCHEDULER_ENABLED` | `false` | `true` in production; disabled in workspace |
| `MARKET_CT_TIMES` | `09:00,15:00,21:00` | Regular Monday–Saturday pulls |
| `MARKET_PRE_KICKOFF_MINUTES` | `120,15` | Additional pulls before every distinct scheduled kickoff window |
| `MARKET_MIN_CREDITS` | `40` | Minimum balance before making a paid pull |

Exact duplicate slots share a request. Recent successful pulls can cover
overlapping slots; other rate-limit collisions retry within a ten-minute grace
window. Persistent job claims prevent duplicate processing across sessions and
VM restarts. Stale interrupted claims are recovered without repeating a saved
successful pull.

The schedule panel lists upcoming times and the current calendar month's planned
maximum. The server logs the same monthly plan at startup and on month changes.
Budget is **three credits per scheduled request**: three markets × one US
region, not multiplied by games or books. Manual/new-lock pulls are additional.
Quota stops, coalescing and missed/offline slots can reduce actual usage.

For the published schedule available during implementation, November 2026 has
145 planned slots, or **435 scheduled credits**. Changes to the schedule or
configuration change this estimate.

## Milestones and CLV

- **Opening seen:** earliest saved snapshot, not a claim about the true opener.
- **First simulation:** latest captured consensus available at the first eligible
  saved simulation's timestamp, alongside that simulation's fixed model side.
  Original recorded consensus is a fallback if per-book history is absent.
- **Official lock:** the unchanged line and side from the original pick.
- **Closing:** last available saved quote strictly before kickoff; only treated
  as closed after kickoff. Missing history is never reconstructed.

Milestone event times and quote times are kept separately. Quotes may be old;
the timestamp is the evidence, not a promise of continuous market coverage.
Missing entry/close values and no-bet ties are excluded from CLV denominators.

Positive CLV means movement toward the original selected side. Examples:
favorite -2.5 to -3.5 = +1; underdog +2.5 to +1.5 = +1; Over 44.5 to 45.5 = +1;
Under 44.5 to 43.5 = +1. Spread moves crossing either signed 3 or 7 are flagged.
Record summaries keep Model first-simulation sides separate from Locked picks,
split spread/total, and show weekly and season-to-date averages and positive rates.
The existing W–L grading rules and original lines are unchanged.

No workspace pipeline or model publication is needed for routine market updates
after the one-time code/schema publish.
