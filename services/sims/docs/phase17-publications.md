# Early-week publications and retained grading lines

## Release

Publish the updated Python admin/worker and public frontend together. No new table,
constraint, trigger, role, grant, or SQL-console setup is required. No model or
engine fitting code, coefficients, draw generation, immutable lock format, or
lock guard was changed. Testing did not publish, run paid odds calls, lock real
picks, or modify production.

1. After publishing, open **Admin → Operations → Automatic schedule**.
2. Automatic First publication is the default. Enable **Require my approval
   before First picks publish** if you want to approve each candidate yourself.
   Save the schedule with confirmation.
3. On a game's stage/history panel, review **Publication timeline**, the First
   summary, and its retained job details. In manual mode choose **Approve First
   candidate**. Approval is tied to that job, and does not lock anything.
4. Verify the worker heartbeat in Diagnostics/Operations. The existing
   `WORKFLOW_ENABLED=true` deployment setting must remain enabled. This work did
   not change deployment settings or enable the scheduler in workspace preview.
5. Tuesday at 8 AM **America/Chicago**, the worker releases eligible First
   candidates. Poll cadence is 30 seconds; missed slots catch up when the worker
   resumes, but never after a game's freeze deadline. Missing candidates remain
   visibly absent rather than relabeling last week's cards or inventing picks.
6. The public **Games** and **Last Week** tabs use the same card component.
   **Record** still defaults to the season. Public refresh is at most one minute
   outside live windows (30 seconds during live windows).

## Schedule and source completeness

The scheduler starts a next-week refresh only after all prior-week games are
final. A live score can establish that the last game ended, but the pipeline's
existing nflverse schedule, play and player-data completeness guards must still
pass before a fresh bundle is produced. Scheduled failures retry hourly.

After that weekly job finishes and the fresh period's bundle is available,
First jobs are queued for every unstarted game. These reuse the existing
`initial` queue kind; no production queue-constraint change is needed. The old
per-game two-day Initial offset no longer controls automated First execution.
The existing Wednesday/Saturday/Sunday 6 PM CT Final schedule remains.

Injury source refreshes and weather/input comparisons can enqueue News runs.
Small weather/injury updates can refresh projections without qualifying as a
material trigger. Material triggers are evaluated separately at publication.
Completed Final, News, and saved admin Run Sim/Week Sim results become publication
candidates after the First release. Rendering, shadow simulations, and merely
saving a named scenario are not publication candidates. Failed simulations are
never consumed. First release/updates are deduplicated by retained job and
simulation identity. Each game's release is savepoint-isolated; its failure
is shown in its timeline without rolling back other games' releases.

## Defaults and interpretation

| Setting | Default |
|---|---:|
| First publication | Tuesday, 8 AM CT |
| Manual First approval | Off |
| Freeze before kickoff | 2 hours |
| Availability material change | 0.15 absolute change in any team's unit missing index |
| Weather material change | Wind changes by at least 15 mph, or roof changes |
| Spread opposite-side edge | At least 1.5 points |
| Total opposite-side edge | At least 2.0 points |
| Winner opposite-side edge | At least 0.06 probability (6 percentage points) |

A side flip requires **both** a material QB/availability/weather change relative
to the previous publication and sufficient edge toward the proposed new side.
The winner must also be the model's preferred winner and have the required edge
relative to the market probability. Missing availability evidence is unknown,
not zero, and cannot manufacture an injury trigger.

A line-only update cannot flip a side. The retained pick can consequently have
negative current value; it then has a Close tag and the card explicitly says
how many points are against the published pick. Internal availability indices
used for comparisons stay in private database evidence, not public responses.

## Entries, prices, and immutable versions

Every forecast/line update appends a publication version. No past publication
or lock is rewritten. A per-market contract retains:

- the original first-publication side, line, price and timestamp for CLV;
- the active grading entry, unchanged until an authorized flip;
- the most recent flip timestamp and previous pick, when applicable.

A flip resets only that market's grading entry. A later flip back still keeps
its original first-publication anchor for CLV. Current values and tags use
current lines, not the old grading line. The first simulation's captured line
is separately retained; it is not confused with the first publication line.

Available paired moneylines are retained from the same book and pull, de-vigged
per pair, then aggregated. Spread/total prices are actual best offered prices
at the exact retained consensus line, not fabricated averages for an unavailable
line. Unavailable historical prices remain unavailable. If paired moneylines
are absent, the comparison is explicitly a **spread-implied estimate** using
the fitted prior-season margin-residual scale; no model is refitted. Missing
calibration remains unavailable rather than using an arbitrary scale.

Winner tags convert the existing 0.5 / 3 point ATS thresholds through the fitted
margin CDF at the selected side’s market probability. Near pick’em this is about
1.5 / 9 percentage points; thresholds decrease for heavy favorites. If a fitted
scale is unavailable, the near-pick’em approximation is used. Cards show, for example, `Model 72% · Market
64%`, and identify de-vigged versus spread-implied probabilities.

Public grades use the retained spread/total/winner entry. Existing historical
publications are not retroactively rewritten into new contracts; a game's
first new version adopts its retained historical selection as its starting
entry when available. Admin Record includes **Published pick CLV · first
publication to close**, including the original side after a later flip.

The freeze is checked both before preparation and in the SQL insert predicate.
After freeze, forecast, pick, market-display and tag updates stop. Score-derived
results and the separately governed prop slates can still update. Outbox/media
retries cannot overwrite a frozen forecast with an older simulation. Existing
lock writes/guards remain separate and unchanged; a late internal lock does not
reopen frozen public selections.

## Status fix

Missing pandas/NumPy scores were being tested with `is not None`, allowing NaN
scores to be labeled Final. Status now uses finite scores and the same live/
confirmed-final source on public and admin pages. A future kickoff is Scheduled;
a started game without final confirmation is Live; Final requires final-score
evidence. Workflow readiness is separate from game lifecycle status.

## Verification

- Full Python suite and focused publication/storage/scheduler regression suites.
- Real PostgreSQL tests use session-local temporary tables and roll back all
  changes. They verify append-only behavior, original entries, private evidence,
  deduplication, manual approval, and per-game failure isolation.
- Frontend typecheck and production build.
- Six frontend calendar assertions covering DST, Monday games, Tuesday 08:00,
  and a delayed new-week publication.
- Public Last Week route screenshot; development has no populated public cards.
  Admin HTML returns 200 and its unauthenticated data API returns 401.
- No signed-in browser acceptance or populated production visual validation was
  performed. Deploy first, then verify the production timeline and worker health;
  a passing development test is not proof the production worker ran.
