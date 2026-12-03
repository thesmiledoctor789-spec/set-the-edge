# Roster override and simulation memory investigation

## Live result

The owner authorized clearing only the saved Jessie Bates / ATL / out override.
It was cleared through the authenticated admin API. KC at ATL subsequently
completed on the live site with Patrick Mahomes and Michael Penix Jr.:

| Measurement | Recorded failed Final | Successful live single-game Sim |
|---|---:|---:|
| Job process-family peak RSS | 3,184.7 MiB | 1,140.0 MiB |
| Worker service-family peak RSS | 6,483.4 MiB | 4,649.1 MiB |

These are **different workloads**: Final also refreshes sources and performs
private shadow work. The live single-game Sim result does not establish that
the full Final workflow is below the same limit.

A subsequent live News run including private shadow work completed at
1,668.9 MiB job peak / 5,596.9 MiB service-family peak, on the previously
published code. That larger workload remains above 1.5 GiB; do not claim it
has met the single-game target.

The long-running production admin/scheduler process still occupied 3,516.2 MiB
afterward. A fresh publish is required to activate the new memory changes and
reset that existing process. Do not describe workspace measurements as a
production steady-state improvement.

## Root causes and changes

- The published roster has Jessie Bates on JAX, while a saved override still
  referenced ATL. Errors now name the input index, player and team.
- Today derives stale flags from the current immutable bundle. Saved overrides
  are not silently deleted or applied to another team. Explicit Move/Clear
  controls resolve them transactionally and retain an audit entry. A normal
  save of other inputs preserves omitted stale overrides.
- Final previously loaded a bundle before `refresh_injuries` loaded a second
  one. It now starts with the refresh-owned bundle.
- Injury-only refresh previously reconstructed historical availability and
  ten years of PBP player history. It now replaces only current-season live
  roster, depth and injury sources. Weekly usage/availability histories,
  efficiency history, contracts and fitted coefficient objects stay intact.
- Bundle publishing now streams pickle directly into gzip rather than holding
  an additional complete uncompressed serialized bundle.
- Single-game draft lookup fetches one game's row, not every game's draws.
- Long-lived monitoring releases unused Python/native allocator pages every
  five minutes. This does not evict live models or fitted caches.
- Production's 32 Chromium entries were zombies with 0 MiB RSS, not active
  browsers consuming gigabytes. Diagnostics now reports active and defunct
  counts separately. Existing per-job renderer cleanup remains enabled.

## Controlled workspace measurements

Real 10,000-draw inference, no forecasts, grades or public versions written:

| Workload | Peak RSS |
|---|---:|
| Original single-game inference | 1,272.1 MiB |
| Narrowed transient column copies | 1,270.9 MiB |
| Fresh source fetch + new refresh path + streaming serialization dry run + inference | 1,454.7 MiB |

The third run used current source feeds, but deliberately did not upload a bundle
or run the private shadow engine. Its result is not a measured production Final
peak. The two inference-only runs produced exactly equal summary values.

## Roster verification

The Week 10 published bundle dated November 14 already placed Josh Downs on KC,
Keenan Allen on SF, Jacoby Brissett on BAL, Kirk Cousins on MIN, J.J. McCarthy on
NYG, Marvin Harrison Jr. on HOU, and Jessie Bates on JAX.

The tracker cross-check also found the correct destinations for Ryan Neuzil,
Andrew Vorhees, Amani Hooker, Davon Godchaux, Andre Cisco, Jeffery Simmons,
DeForest Buckner, Quenton Nelson, Cam Jurgens and Joey Porter Jr.

Jordan Davis appeared in both JAX's Week 10 roster and PHI's latest available
Week 9 roster. A dated PHI-to-JAX correction is included for new bundles so the
old team does not retain him merely because its source snapshot is older.
Defensive corrections affect roster-wide availability, not skill allocation.
That correction was published in a new immutable roster-only bundle; the
previous bundle remains retained. A follow-up latest-bundle KC at ATL Sim was
queued behind existing scheduled shadow jobs.

Source: [NFL 2026 in-season trade tracker](https://www.nfl.com/news/nfl-trade-deadline-track-every-move-since-start-of-2026-regular-season),
cross-checked against nflverse weekly rosters. This is not a claim that the
separate exhaustive signing/release audit is complete.
