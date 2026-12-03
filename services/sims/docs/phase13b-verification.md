# Phase 13b control room

## Safety boundary

React still serves both `/admin` and `/admin-next`; `/admin-legacy` remains.
The real database lock writer has NOT been switched. No production write,
paid request, real lock, publication, model fit, or engine run was performed.
All browser API requests were redirected to the disposable test namespace.
Models, simulation math, grading, official lock format, and quota rules are unchanged.

## Implemented

- Durable, validated Central Time schedule controls using existing settings:
  Wednesday/Saturday/Sunday 18:00 Final defaults; Initial two calendar days
  before kickoff; game-day three hours before kickoff; morning games get
  their kit stage at 20:00 the night before. DST uses America/Chicago.
- Final retains injury refresh, market, official simulation, shadow capture,
  and props. Cooldown-refused scheduled props get one idempotent deferred job;
  that job still passes all normal quota and kickoff checks.
- Today checklist, source-backed review flags, terminal-stage completion,
  grouped failures, hidden Initial task, legacy lock-authority warning.
- Eleven initially collapsed game sections (the requested ten plus preserved
  lock review), shared public/private lean and projected box-score presentation.
  Public components accept public data only and call no private endpoints.
- Explicit loading/error/retry states for Record and Shadow; lazy Shadow tables.
- Fail-first Diagnostics, anchored failure count, reviewed setup guidance;
  a three-second display cache does not replace live lock safety checks.
- Model bundle identity/time, board summaries, button styling and inline icons.

## Read-only production findings

At inspection, **eight** failed rows existed, rather than the earlier seven:
four old weekly refresh exit `-9` failures, two interrupted workers, one Kit
without Final, and ARI–SEA Final rejected because Sam Darnold was unavailable
or not uniquely on the published roster. No QB was substituted and no guard
was relaxed. The historical failures/logs remain intact for review/dismissal.

TB–CHI, HOU–LAC, NYG–PHI and NYJ–KC Final prop warnings all said:
“A paid market request was attempted within five minutes. Please wait.”
They were not empty-market failures. The new deferred scheduling addresses this
orchestration issue without bypassing the paid-request cooldown.

Production's `ledger_workflow_jobs_kind_check` still lacks `admin`; the normal
Publish schema migration is required before React queued controls can run there.
Inspected production triggers, normalized guard bodies, public reader settings,
table/sequence permissions matched the reviewed expectations. Development's full
safety report had no failures. A second production failure from the user's
earlier view was not reproduced; do not invent a cause or certify it resolved.

## Verification

- Full Python suite: **606 passed**, one existing deprecation warning.
- Frontend TypeScript check: passed.
- Initial isolated HTTPS route reload timings: Today 608 ms, Games 567 ms,
  Record 569 ms, Shadow 782 ms, Operations 702 ms; Diagnostics 1,748 ms.
  Diagnostics received the subsequent display-cache fix.
- Browser worker confirmed authenticated Today and all eleven game sections
  initially collapsed. Its tooling prevented finishing the remaining journey;
  local Playwright evidence is recorded separately by `scripts/phase13b_pages.mjs`.
- The local continuation loaded both aliases, expanded all eleven sections,
  captured Overview/game/Record/Shadow/Diagnostics, and reported no JavaScript
  errors. It issued no command requests. Final reload samples: Today 687 ms,
  Games 567 ms, Record 630 ms, Shadow 1,135 ms, Diagnostics 558 ms, Operations
  619 ms. **The strict every-page-under-one-second target is not certified**:
  Shadow exceeded it, and an earlier Record sample reached 1,190 ms.
- Full suite was followed by 82 passing focused backend regressions after the
  final display changes; frontend typecheck also passed again.
- Screenshot WEB authority labels belong only to the disposable test namespace.
  They do not represent a real lock-authority change.
- Synthetic isolated data is not certification of live providers, rendering,
  publication, production sessions, or production performance.

## Explicit limits

No new moneyline recommendation formula was introduced: the shared card says
no lean when the existing official layer supplies none. Sacks shown in the
projected passing table are explicitly the existing **team sacks taken**
distribution, not a newly modeled individual-QB distribution.

Wait for separate owner approval and production safety verification before any
lock-writer cutover.
