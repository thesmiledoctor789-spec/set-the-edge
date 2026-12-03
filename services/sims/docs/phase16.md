# Phase 16 — public publication accounting

## Rules

- Public official game results use the last immutable **server-timestamped**
  publication strictly before kickoff, never the newest private simulation.
- All three markets count, including close picks. Existing display thresholds
  remain: below 0.5 points close, 0.5–under 3 lean, >=3 strong. This is presentation,
  not a model adjustment.
- Internal locks and their immutable rows remain unchanged. The admin action is
  named **Publish pick (official)**; re-publication before kickoff runs the same
  current Final/News, saved-input identity, QB review, writer, kickoff, trigger
  and market quota checks without overwriting an internal lock.
- The old unguarded publication command refuses and points to the reviewed flow.
- Retro is filtered from the public API. 2026 Week 8 is shown separately as
  pre-launch, excluded from official totals.
- Score-only and official-prop metadata updates are marked system updates and
  cannot become a new game-pick entry or change its entry line.

## Official props

Admin → Props → Official prop slates → Publish slate (official), type PUBLISH.
One frozen selection per local-date slate. It uses eligible published candidates,
ranked by probability edge, with exact saved line/book/price. Unknown roles and
TD lottos do not occupy starter/backup slots; TD lottos retain their separate
published record. Duplicate player/stat/side alternatives use the highest edge.

Default weekly allocation: Thursday 1+1, Sunday 8+8, Monday 1+1. Other local dates
share the Sunday allocation by game count, using deterministic largest-remainder
rounding, preserving 10 starter + 10 backup slots. International games on Sunday
are in Sunday's slate, so its deadline is the earliest international kickoff.
The optional `official-prop-allocation` setting contains nonnegative
thursday/sunday/monday weights; the defaults are 1/8/1.

If not manually published, the independent publication worker attempts the slate
at one hour before its first kickoff (checked every 30 seconds). Long simulations
and renders do not block this loop. Publication is serialized and idempotent.
No publication or backfill is allowed at/after the first kickoff. Missing eligible
candidates produce a visible shortfall, not fabricated picks. The worker must be
running with WORKFLOW_ENABLED; outages cannot guarantee a publication.

## Scores and costs

Official docs checked:
https://the-odds-api.com/liveapi/guides/v4/#get-scores

Completed games require daysFrom; this costs **2 credits per NFL-wide request**,
not per game. Polling runs every two minutes during kickoff-to-six-hours game
windows, sharing the market advisory lock and quota reserve. This is at most
60 credits/hour while active; overlapping games share one request. A free quota
reconciliation precedes every paid request. Potential cost is reserved before
the request, then reconciled from provider headers.

Final scores grade provisionally. Free nflverse reconciliation runs every 15
minutes. Matching nflverse scores remove the provisional label. Conflicts retain
the current score, flag the public/admin display, and use the existing audited
score-review path. Repeated provider polling cannot clear that conflict.

Both public and admin use the same persisted score source. The restricted public
reader still SELECTs only immutable public-version rows; it gains no private
table access. Public read requests never make paid API calls.

## Publishing

Development has widened ledger_score_finals.source to permit odds_api in addition
to nflverse/manual. The source migration is 011_live_score_source.sql. **Publish
must apply that constraint diff** along with code; there is no startup DDL and no
production SQL has been executed. Roles/grants/triggers are unchanged.

After publishing:
1. Check Diagnostics and the worker heartbeat.
2. Open a game with a current Final, run Publish review, confirm QBs and publish.
3. Check public Games and Record for the reviewed publication.
4. In Props, review each slate's deadline, allocation and candidates; publish
   manually or leave the one-hour fallback enabled.
5. Check the live-score warning/confirmation state and retained worker logs.

The publication worker derives historical public grades from retained public
evidence automatically; it does not backfill historical official prop slates.

## Verification

- Full existing suite: 659 passed, one outdated mock signature failed; fixed and
  the complete affected API/public/score suites passed (92 focused tests).
- New pure tests cover all three picks, close/push accounting, kickoff cutoff,
  pre-launch/Retro exclusion, and normal/unusual 20-slot allocation.
- Isolated PostgreSQL acceptance verifies automatic publication, 20 selected
  rows, idempotence, frozen selections, public grading, provisional finals,
  mismatch flags and cleanup. Real picks remain unchanged.
- Frontend typecheck and production build passed.
- Browser verification uses only the isolated fixture and an exported test
  public response; screenshots are not represented as live production evidence.
- Public browser checks passed: three graded game picks, 2–1 record, official
  10+10 props, and the game-specific Props link. The empty-full-list filter bug
  found during that pass was fixed and checked.
- Admin browser check passed: typed publication confirmation, real isolated
  POST, visible shortfall for an empty fixture slate, and frozen published state
  after reload. No real lock or paid route was touched.

Pre-existing production logs still report recurring generic workflow warnings.
Those were not caused by this unpublished code and need a separate diagnosis;
verify production worker health after publishing rather than assuming its old
warnings have been resolved.
