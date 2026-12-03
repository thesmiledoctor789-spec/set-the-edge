# Today publishing and line status

## Findings

- Today let `Scheduled` (the score/clock state) override the separate publishing
  workflow state. Completed current Finals could therefore fail the UI's inferred
  "Ready to publish" filter.
- Update lines displayed the latest manual `market` workflow job, not the shared
  market ledger. The production investigation confirmed scheduled pulls after
  the displayed November 10 timestamp, including November 13 and 14.
- November 14's 9 AM CT slot failed the free quota-verification preflight.
  Subsequent afternoon/evening pulls succeeded. This was not quota exhaustion or
  a stopped scheduler.

## Behavior

The server supplies explicit `final_current`, `publish_ready` and per-game
`publish_blockers`. Score state stays separate. Advisory changes since the early
read do not invalidate a matching current Final; saved input/bundle changes,
missing/stale lines, QB blockers, kickoff and model-readiness errors still block.

Today shows the shared market state's last successful pull, the next planned
CT/DST-aware automatic pull, enabled state and the latest error. A safe free
quota-preflight failure can retry once its five-minute cooldown has passed,
inside the existing ten-minute scheduling grace window. Real quota reserve
failures and paid-request failures are not automatically retried by this rule.

Final requires a successful current market collection (at most five minutes
old), before running inference. A quota failure no longer silently permits a
stale-line Final. Publishing checks each market's timestamp independently;
a fresh total cannot hide an old spread. Moneyline age is checked when retained.
`MARKET_PUBLISH_MAX_AGE_HOURS` sets the publication maximum, default **6 hours**.
Missing, future-dated and timezone-less timestamps fail closed.

## Batch approval

Publish all ready picks opens a preview without publishing. It lists kickoff,
starters, spread/total/winner pick, line, tag and Final time; blocked games have
their own reasons. The owner must type the exact displayed confirmation.

The retained preview expires after 15 minutes. The queue slot is idempotent for
that preview. Each game independently rechecks bundle identity, saved overrides,
weather/comparison edits, current Final, fresh lines and the existing official
writer's QB, kickoff, confirmation, immutability and transaction guards.
Changed preview lines are rejected, not silently substituted. A newly published
game is left unchanged. Failures are retained per game and do not prevent the
remaining games being attempted.

Results are saved after each game, included in Today's brief job response and
restored after reload. A retry skips retained completed entries. The worker
shares one loaded bundle across the batch and checks the latest manifest between
games instead of repeatedly loading full models.

## Verification

184 backend tests passed in the combined regression run. A further focused pass
covered market quality and Today controls. TypeScript and the production build
passed; the existing large-chunk warning remains.

Browser testing used intercepted fake API responses only: ready Scheduled-score
games, complete preview, blocked reasons, strict typed confirmation, one POST
under double-click, partial results, reload persistence and 390px modal scrolling.
No production pick, grade or publication was changed, and no paid line request
was made by the investigation/test.

Code publishing is required for the live site to receive these changes.
