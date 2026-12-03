# Admin cutover readiness — 2026-11-09

Historical first-pass audit. The subsequent implementation and current two-publish
procedure are in `publish-one-verification.md` and
`tonight-two-publish-runbook.md`; the missing-control inventory below predates
that implementation.

## Decision: not ready to switch writers

The owner requires a production parity audit, Sunday grading, and a rolled-back
BUF @ MIN lock rehearsal, followed by a report and **separate approval**.
Keep legacy available. Only after approval and a real BUF @ MIN lock from the
web admin may Streamlit be removed. Neither approval nor a real lock occurred
in this preparation pass.

## Production observations

The browser authenticated normally at https://sundayledger.net/admin.
CSS/JS checks passed. Database queue accepts all eight supported kinds,
including `admin`; database safety checks passed. Diagnostics' sole failure was
`cutover approved`, as expected with the default legacy authority.

Today/Games/Operations were nevertheless broken: state and market requests
returned 503. Production job 510 has a numeric JSON result; the shared job
display assumed an object and called `.items()`. This explains why game-detail,
Record, Shadow and Diagnostics could work while board/job views failed.
The fix normalizes scalar results **for display only**, not in stored records.

BUF @ MIN:
- Saved sim: 2026-11-08 08:43:10.716358 UTC; Josh Allen / Carson Wentz.
- Bundle: `667804a349faf3243a0192112273a99fe153d9834fbd66736d117b44fd7a4833`.
- Latest Final failed on the older MIN Kyler Murray roster assumption.
- Saved sim and current inputs match; that is not proof of a completed Final.
- Leans: BUF -3, Under 44.5. Zero stored prop quotes; no kit.
- No lock rehearsal, Final rerun, paid pull, or real lock was performed.

Production handler/request observations from the browser, not universal latency
guarantees: game detail 131 ms; Record 52 ms; Diagnostics 49–53 ms; Shadow 4.75 s.
State failures took 22.6–30.4 s. A successful stylesheet check alone is not
functional parity.

## Authorized score refresh completed

One Pull scores command was submitted through production /admin. Job 544
completed at 2026-11-09 05:08:52 UTC. Refresh timestamp was
2026-11-08 11:08:36 PM CT. It received 135 season finals, newly graded 12 games,
reported zero conflicts and no regrades.

Week 9 results, checked against production's graded-game records afterward:

| Tier | ATS W-L-P | O/U W-L-P | Pending |
| --- | --- | --- | --- |
| Locked | 0-2-0 | 1-1-0 | 0 |
| Unlocked | 7-5-0 | 8-4-0 | 1 |

BUF @ MIN remains pending. The job's season summary is ATS 19-9-0, O/U 16-11-1,
one pending. Warning: shadow player stats were unavailable; affected props
remain pending. No public snapshot was published by this audit.

## Preparation changes (not yet published)

- Historical scalar job results no longer crash shared job views.
- Stale-bundle Final requests use a separate deduplicated slot; existing
  completed Final/News records stay immutable.
- Today flags stale bundles and offers their Final reruns. Existing Final source
  refresh still occurs before inference.
- Compute, media and lightweight operations use separate bounded worker lanes.
  Claim transactions serialize briefly; same-game jobs and bundle refreshes
  remain fenced. Heavy inference is still bounded rather than unbounded parallel
  execution. A busy render no longer blocks scores.
- Heartbeat absence for five minutes produces Interrupted with existing Retry.
  A supervisor unable to persist heartbeats kills its child before releasing
  its lane. Recovery never automatically repeats paid actions.
- Operations and Diagnostics expose heartbeat age, stale jobs and worker lanes.
- Legacy upstream redirects cannot expose their loopback URL to browsers.

These changes do not switch authority, remove Streamlit, change engine/model
math, alter grading, rewrite picks, or relax lock/replay guards.

## Parity inventory and remaining gates

“Present” means code/control exists, not that a live write was exercised.

| Legacy action | React status / live evidence |
| --- | --- |
| Password/login/logout | Production login passed; existing session guards retained |
| Per-game locks, QB review, waves | Per-game review/confirmation present; repeated per-game locks support waves. Production write deliberately not attempted |
| QB/player/weather/share overrides | Inputs loaded with 146 roster rows; no live edits made |
| Game and week simulations | Present; production Final workflow not certified |
| Market and API props | Present with confirmation/quota guard; no paid calls made |
| Manual official/shadow props | Present; no production test entries added |
| Publish reviewed public result | Present; no public writes performed |
| Score refresh and automatic grading | Production command completed; results above |
| Record/CLV | Production Record loaded; comprehensive filter parity not certified |
| Shadow | Read loaded; affected player grades pending upstream stats |
| Kit/thread/replay/posted | Controls present; BUF has no completed Final/kit, so not certified |
| Weekly/injury refresh and schedule settings | Controls present; no live refit/source refresh performed |
| Diagnostics | Safety/asset checks passed; cutover approval intentionally fails |
| Save/load named scenarios, reset defaults | Legacy actions require additional parity work |
| Coverage/DC CSV upload and audit downloads | Legacy actions require additional parity work |
| Manual final-score correction | Legacy action requires additional parity work |
| Retry locked public publications | Legacy action needs explicit React parity confirmation |

Mutable operational records use PostgreSQL; model bundles and media are durable
App Storage assets, not database blobs. Legacy audit/source-export actions still
need a local-file-dependency audit before claiming zero local-state dependence.
Do not certify “database is the only source of truth” for every legacy action.

## Verification and next gate

Final full Python suite: **631 passed**, including the scalar-display regression,
stale-Final slot checks and worker checks. One existing Starlette/httpx
deprecation warning remains.
Type generation/typecheck and frontend production build passed. Actual
development catalog queries validated lane and heartbeat SQL. Production browser
evidence is the scoped audit described above, not a test-database screenshot.

Publish the prepared fixes through normal Publishing. Then verify the restored
production state/job views, finish remaining parity work, complete BUF Final and
props, and perform the explicit rollback-only rehearsal before requesting
cutover approval. Do not switch authority just because the deployment succeeds.
