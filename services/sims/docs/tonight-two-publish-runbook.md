# Tonight: Publish 1, then separately authorized Publish 2

## Boundaries

Publish 1 adds the controls and guarded rehearsal. It does not approve cutover,
write a real pick, remove Streamlit, or change model/engine/grading math.
Publish 2 removal is now applied on explicit owner authorization after production
cutover. See `docs/publish-two-verification.md` for the final verification.

Mutable inputs, scenarios, score observations/audits, job state, approval evidence
and lock authority are in PostgreSQL. Coverage/DC CSV bytes and versioned model/
media assets are in App Storage. Local working caches are replaceable downloads,
not the durable copy of these features. Source audit downloads read App Storage,
not a workspace report path.

## After Publish 1

1. Click **Publish** in Replit and wait for the successful deployment.
2. Open the published **/admin/** in a fresh tab; sign in normally.
3. Open **Operations**. Worker status must not show stale running jobs. Open
   **Diagnostics** and run the browser asset checks: stylesheet and JavaScript
   must pass. Development preview intentionally cannot approve production assets.
4. In **Diagnostics → Lock-writer cutover**, click **Step 1: Run cutover check**.
   Database objects/grants, queue kinds, worker heartbeat, assets and live quota
   must pass. The rehearsal uses an eligible completed Final on the latest bundle,
   or a labeled rehearsal-only fixture when no eligible game is ready.
   Real guards and an official insert run and are rolled back. No official,
   public-version or outbox row remains. The fixture uses transaction-local
   input/quote sources and makes no paid calls; a real-game rehearsal can require
   a normal quota-guarded odds pull. BUF @ MIN's Final/props readiness is a
   separate warning and does not prevent cutover.
5. After machinery checks pass, type **CUTOVER** and click **Approve cutover**
   within five minutes. Approval rechecks safety and binds the bundle and active
   writer, not BUF @ MIN's readiness. Changed bundle/writer or an expired check
   requires another rehearsal.
   Expected: **writer: web**. Legacy/CLI lock attempts are refused permanently.
   Streamlit remains installed until Publish 2; other legacy actions are not
   disabled by changing lock authority alone.
6. Open **Games → BUF @ MIN → Inputs & injuries**. Confirm BUF's Josh Allen and
   MIN's intended starter against your current information. The saved simulation
   used Carson Wentz; do not select the stale Kyler Murray assumption simply
   because it appears in an old error. Save Inputs after your review.
7. Click **Run Final now** (or the game's Final-stage control). Watch its job
   to completion. It refreshes injury sources before inference and uses the
   resulting bundle. Transient source downloads retry at most three times,
   without stale-cache fallback. If it fails, read the plain reason and expand
   **Last log lines**. HTTP 504 on depth charts is a source failure, not a QB
   rejection. If a genuine QB check fails, correct that named starter and retry;
   do not bypass it.
8. Confirm the game shows the new simulation and current bundle, matching leans,
   and stored player props. If props were deferred for quota cooldown, wait for
   that job. Otherwise click **Pull props**, review the displayed credit estimate,
   and confirm once. Quota/cooldown failures are real blockers, not reasons to
   click repeatedly.
9. Open **BUF @ MIN → Lock pick → Run review**. Confirm the displayed quarterbacks
   and pick, then **Lock pick** once. This is the real immutable official lock.
   Expected result: **Locked**, with the same official simulation provenance.
10. Verify the game appears on the public ledger. If the lock succeeded but
    publication failed, use **Operations → Retry publications**. This retries
    retained exact snapshots with their original bundle; it never rewrites picks.
11. Only after that real lock is confirmed, tell the agent **remove Streamlit**.
    That authorizes applying and validating the separate Publish 2 changes.

## Newly ported operations

- **Coverage/DC uploads:** Operations → select CSV(s) → confirm Upload.
  Existing validators reject malformed sources. Uploading does not fit a model
  or alter official picks. Download source audit returns source hashes, upload
  timestamp and parsed rows from the durable uploaded files.
- **Manual scores:** Operations → choose game → enter final scores and a reason →
  type **SCORE**. Existing rules allow manual fallback only after kickoff and
  refuse replacing an accepted nflverse final. Pending conflicts show accepted
  versus candidate scores; confirm the candidate with a reason and **SCORE**.
  Requests/completions are audited; official locks are not edited. Score changes
  remain private until reviewed publication.
- **Named scenarios:** Game → Scenarios & defaults → Save last sim as scenario.
  A current matching saved simulation is required. Loading replaces saved inputs
  only, not the official simulation/lock. Older-bundle scenarios are refused
  rather than silently substituting a new roster.
- **Reset defaults:** same section → type **RESET**. Restores source QB/weather
  defaults and clears player/manual-line adjustments. It does not run a sim or
  change a lock. Run a new sim/Final after reviewing reset inputs.

## Publish 2 gate

The owner has authorized this change after approving production cutover.
The active legacy entry/process and dependency are removed, legacy URLs redirect,
and lock authority is web-only regardless of obsolete database settings.
Publishing remains an owner action; no real picks are written by verification.
