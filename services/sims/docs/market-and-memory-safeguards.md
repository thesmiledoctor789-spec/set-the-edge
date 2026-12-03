# Market display, quote quality and memory safeguards

These changes do not alter inference, fitted parameters, draws, official locks,
retained publications or historical grades.

## Spread convention

Stored consensus spread is a **home-positive margin**, not a betting handicap.
The shared public/admin formatter negates it for the home handicap, or uses it
directly for the away handicap. Zero displays `PK`. The public official record
already converts this convention correctly; stored picks are not sign-flipped.

## Executable best quotes

Consensus computation is unchanged. Best-book candidates must have a real book,
price and source-update timestamp, no future timestamp, and:

- Spread distance from same-side consensus <= 0.5 points.
- Total distance <= 1.0 point.
- Age <= `MARKET_BEST_MAX_AGE_MINUTES` (default **30**).

Pull time is not source-update time. Missing source metadata is ineligible.
Exclusions are logged by game/book/market/side/reason; identical exclusions are
rate-limited for five minutes with at most 512 retained keys.
No qualifying quote means consensus, no book, no executable price.
New publication contracts retain qualified book/price/line/source time and age;
otherwise they enter at consensus. Existing contracts keep their original entry
unless the pre-existing authorized side-flip policy permits a new entry.
Current cards evaluate freshness at current time; historical evidence is not
relabeled as a current executable offer.

## Memory and process lifecycle

- Display cache: <=64 keys, <=32 MiB serialized values, hard expiry 300 seconds,
  existing per-view freshness and mutation fencing unchanged.
- Large simulation distributions remain excluded from game display payloads.
  Fits/simulations execute in disposable job subprocesses, not cached HTTP work.
- Latest read-only model consumers already share a single bundle generation;
  independent mutating jobs and retained replay remain isolated.
- Workflow logs already retain <=300 lines/job and <=2,000 characters/line.
  No historical durable logs are deleted by this change.
- Every recap renderer and every kit rendering mode gets a **fresh process**:
  effective render-worker job limit **N=1**, stricter than periodic recycling.
- `RENDER_MAX_RSS_MIB` defaults to **2048**; the render family is sampled every
  250ms and terminated with an explicit error if it exceeds the threshold.
  This is sampled RSS, not a hard kernel limit; shared pages may be double-counted.
- `RENDER_BROWSER_MAX_PAGES` defaults to **10** for recap browser recycling.
  Each page and its context are closed on errors as well as success.
- Cleanup signals only recorded descendants with matching process birth time.
  It handles detached Chromium children on success, exceptions and timeouts;
  the owning workflow also records renderer descendants for cleanup if its child
  is interrupted. It never globally kills unrelated Chromium or browser sessions.
  A whole-machine kill cannot run `finally`; a new machine removes its processes.

## Diagnostics

Admin Diagnostics polls every 30 seconds and shows PID, role, RSS, uptime, state,
Chromium count, a per-role/per-PID time series and configurable warnings:

- `DIAGNOSTICS_MEMORY_WARNING_MIB`: **6144**
- `DIAGNOSTICS_CHROMIUM_WARNING_COUNT`: **20**

History is bounded to 2,880 aggregate samples (approximately 24h), with the largest
64 process RSS values per sample. It starts fresh on process restart.
Only the current process namespace is visible. RSS totals can double-count shared
pages; they are not equivalent to VM/cgroup memory.
No raw command lines, environments or secrets are exposed.

Read-only local profile:

```sh
python -m scripts.profile_process_memory --seconds 60 --interval 5
```

The output is generated, ignored JSONL. Local samples and synthetic renderer
cleanup tests are not proof of multi-day production stability.

## Production evidence

The 2026-11-10 18:01–2026-11-11 18:01 UTC investigation found VM-level memory
averaging 49.7%, with a 91.5% peak, later roughly 42–50%. No monotonic rise or OOM
log was found. Per-process production history was not previously available.
Database-pool timeouts were explicitly logged. Do not claim that Chromium leaked
or that memory alone caused the outages; the new bounded telemetry allows that
question to be measured prospectively.
