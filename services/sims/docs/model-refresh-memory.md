# Model refresh memory

## Scope and changes

Background publication maintenance previously downloaded and deserialized the
latest bundle every 30 seconds. The workflow scheduler did so every five minutes,
the market scheduler hourly, and the admin maintained its own pointer-aware model.

These read-only consumers now share a single latest-model cache **per Python
process**. Each existing refresh opportunity still reads and validates the small
pointer. Only a changed checksum downloads/deserializes the bundle. A single
lock covers pointer reading and loading, so concurrent readers cannot duplicate
a cold load or install a pointer fetched before another reader's newer load.
The exact validated pointer is used for the download, without a second pointer
fetch. A failed reload raises, retains the prior cached generation, and retries
on the next call; it does not silently return the old model to that call.

The cache retains no historical model list. Existing in-flight consumers may
retain their previous reference until their next normal refresh. Admin roster
and default-input views still switch only after the matching view is complete.
Jobs, injury refreshes, and retained-run replay still load isolated models;
they must not mutate a shared background model.

Both fresh and retained loading now deserialize from a buffered gzip stream
instead of holding a complete decompressed pickle alongside the decoded model.
Checksum verification still happens before unpickling, runtime/model-setting
checks remain, and the gzip stream is drained through EOF to validate its trailer.
No fitted parameters, bundle objects in storage, immutable identities, official
picks, forecasts, publication guards, or quota rules were changed.

Cadence remains: publication 30 seconds, workflow planning five minutes, market
due checks 30 seconds with hourly model checks, and admin pointer checks 15 seconds.
Unchanged identity never suppresses publication or due-slot maintenance.

## Measured workspace results

Measured on 2026-11-11, in separate fresh Python processes, using read-only
downloads of actual compatible published artifacts. No database jobs, simulations,
fits, paid provider calls, bucket writes, or publication actions were run.

Latest artifact:
`f93f8a632ca3b7aae5e863409612eb6099f7b19424725a0594f1dde003d88d34`
(2026 Week 10; 100,391,495 compressed bytes).

The bounded comparison holds admin and publication references, then overlaps
publication maintenance's model refresh with an isolated child executing the
job model-load phase. The optional market reader is deliberately excluded to
bound workspace pressure; it would otherwise add another independent resident
model in the baseline. The baseline reproduces the previous full-buffer loader
and independent loads. The optimized mode uses the shared cache and streaming
decoder. Local files replace storage transport in both modes.

| Measurement | Before | Shared + streaming |
| --- | ---: | ---: |
| Warm parent resident RSS | 1,430.0 MiB | 834.2 MiB |
| Sampled concurrent parent + child tree peak | 3,341.3 MiB | 1,805.6 MiB |
| Parent deserializations, including warm-up | 3 | 1 |
| Parent `ru_maxrss` high-water mark | 2,718.8 MiB | 976.6 MiB |
| Overlap elapsed time, including child startup | 4.42 s | 5.92 s |

The sampled concurrent tree peak decreased **46.0%** (1,535.7 MiB).
This is one observation per mode, not a statistical performance estimate.

A second optimized run warmed a real retained Week 9 artifact
`0a2e1dd6a19abe1657f55e49d73545af53b018cc11f3e1814e87d186f50536d0`,
then switched the local pointer to the latest Week 10 artifact while both
background readers and a separate job child requested the new model:

- Sampled concurrent service-family peak: **2,146.3 MiB**.
- Parent high-water mark: **1,454.9 MiB**.
- Parent deserializations: **2 total**, one warm-up and one changed-generation load.
- Both background readers received the same object; the isolated child used
  the same checksum identity.
- No production pointer was changed. A before-change baseline was not run for
  this extra scenario, to avoid unnecessary workspace memory pressure.

RSS trees were sampled every 50 ms using `/proc` PPid relationships, deduplicating
process IDs. Tree RSS sums shared pages across processes and can miss peaks
between samples; it is not cgroup memory usage. Per-process `ru_maxrss` is a
high-water mark, not a simultaneous family peak, and a child's value may include
its inherited pre-exec footprint. Never add parent/child high-water marks to
claim a concurrent peak.

### Reproduce

Place a trusted bundle download in an ignored directory as `bundle.pkl.gz` and
its matching pointer as `manifest.json`, then run from the project root:

```sh
python -m scripts.measure_model_memory --mode baseline \
  --bundle-dir generated-artifacts/model-memory
python -m scripts.measure_model_memory --mode shared \
  --bundle-dir generated-artifacts/model-memory
python -m scripts.measure_model_memory --mode shared \
  --bundle-dir generated-artifacts/model-memory \
  --initial-bundle-dir generated-artifacts/model-memory/retained
```

The last command requires a second compatible artifact and matching local
pointer. The script checks each compressed checksum before decoding. Raw files
and result JSON stay under ignored `generated-artifacts/`, not in Git or deployment.
Allow several GiB of free memory for the baseline; do not run the modes together.

## Ongoing measurement and limits

Job logs and payloads continue recording the job-only sampled process-tree peak
(`peak_memory_mib`). They now also record the worker service-family peak during
the job (`peak_service_memory_mib`), including the Python parent, bundle reloads,
other active worker lanes, and their descendants. Both samples come from the
same `/proc` snapshot every 0.2 seconds. The service-family metric excludes the
independent public Node service and is not memory attributable solely to that job.
Telemetry failure must not change the job's outcome.

These measurements exercise real bundle loading and replacement, not complete
weekly fitting, inference, rendering, multiple deployment processes, sustained
host saturation, or browser responsiveness under that load. They do not
establish a production capacity guarantee or a proven cause of an outage.
Production evidence showed a memory spike but did **not** establish OOM.

## Verification

The isolated focused suite passed (55 tests):

```sh
python -m pytest -q tests/test_model_bundle_cache.py \
  tests/test_production_workflow_fixes.py tests/test_weekly_workflow.py \
  tests/test_phase17_schedule.py tests/test_admin_jobs.py
```

Checks cover simultaneous cold/changed reads, pointer snapshot consistency,
unchanged-pointer validation, checksum/CRC/truncation failures, retry without
silent stale fallback, old-generation release, fresh job/replay isolation,
matching admin views, unchanged publication/market cadence, and separate
job/service memory telemetry. Existing workflow tests also preserve fit
coefficients on injury refresh and retained-forecast identity checks.

An expanded run including `tests/test_public_publication.py` passed 64 tests
and exposed an unrelated existing failure in
`test_public_launcher_uses_supported_psycopg_ssl_metadata`: it mocks a store
connection, but the current launcher reads connection metadata from its
environment instead. The public launcher/test was not changed in this task.
