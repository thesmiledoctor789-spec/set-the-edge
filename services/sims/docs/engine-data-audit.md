# Engine data intake and audit

This is descriptive research only. It does not train or change the NFL model,
simulate games, grade picks, publish results, call paid APIs or read FantasyLife.
The only existing UI change is an **Engine Data Audit** page in the private
Streamlit simlab. That page reads saved CSV files and bypasses bundle loading
and automatic score refresh.

## Run and inspect

```
python -m src.engine_audit --intake --refresh-current
python -m src.engine_audit --season 2026 --as-of-week 9
```

`--as-of-week 9` means regular-season games in weeks **1–8 only**. Current
season is the default; absent a week argument the cutoff is the latest cached
PBP week plus one. Week zero season aggregates and postseason rows are excluded.
This is a game-week cutoff, not proof of an archived source release timestamp:
later source corrections can be present. Metadata lists actual included weeks
and completed schedule games missing PBP. Do not claim full coverage of a
requested week when the source has not caught up.

Sources are nflreadpy's free nflverse NGS, PFR, FTN, participation and PBP
releases, plus existing free schedules/player stats/snaps/roster identity
caches. New raw NGS/PFR files use the existing `data/raw/<type>_<season>.parquet`
pattern. Old seasons do not refresh. Current refresh is explicit, writes are
atomic, and errors are recorded in `source_inventory.csv`. The intake checks
the upstream participation release asset list as well as the loader guard.
Source availability is an observation at intake time, not a promise of future
availability. Full-season source files are cached; every computation filters
the requested week before aggregation.

Saved outputs live under
`data/processed/engine_audit/season_<year>_before_week_<week>/`:

- Team offense, full QB, top-25 QB and team defense tables.
- Field inventory with observed seasons, numerator, denominator, fill rate
  and gaps. FTN/participation rates use eligible **PBP plays after a left
  join**, not just rows the charting provider happened to return. NGS/PFR
  source-row fill is explicitly not league-wide player/game coverage.
- Coverage priors and player coverage splits, all labelled
  **2025 coverage data**.
- Narrow game-clock interval audit and snapshot metadata.

## Definitions

- Plays: run/pass scrimmage plays, excluding no-play penalties and two-point
  attempts. PPG uses scoreboard points (including defensive/special-teams points),
  not an inferred offensive-only total. PBP game counts and score-game counts
  are separate.
- Plays/minute of possession: scrimmage plays divided by the sum of each unique
  game/team/drive's reported possession duration; repeated drive time is counted
  once. It is not wall-clock pace.
- Dropback rate: `qb_dropback / scrimmage plays`. Neutral PROE: mean nflverse
  `pass_oe / 100` in quarters 1–3 with offense win probability between 20–80%.
  This is a fraction, not percentage points.
- Motion/no-huddle rates use observed eligible plays only. Play action uses
  observed dropbacks. A distinct shift flag is unavailable; shifts are not
  relabelled motion.
- Early-down pass rate uses dropbacks on first/second down.
- Fourth-down opportunities include eligible go/punt/FG decisions. Expected
  go rate is **historical decision frequency**, not optimal strategy: previous
  four seasons, grouped by distance, field-position band and neutral context,
  with 50 pseudo-decisions toward the historical league rate. The current
  season never fits that benchmark. Difference is actual rate minus this
  explicitly descriptive benchmark.
- QB attempts include spikes and exclude sacks; dropbacks use the PBP flag.
  Completion rate and YPA use attempts. Designed rushes exclude scrambles and
  kneels; designed-rush rate divides by dropbacks plus designed rushes.
  Scramble and sack rates divide by dropbacks. Inside-5 rush share divides
  QB rushes (including scrambles, excluding kneels) by all team non-kneel
  rushes at the opponent's five or closer.
- Snap share uses GSIS/PFR identity matches, QB offensive snaps divided by
  maximum team offensive snaps per game in the PBP-covered game window.
  Missing identity linkage remains missing, never zero.
- NGS time-to-throw is weekly-attempt weighted for matched QB/team/weeks.
  NGS eligibility thresholds mean some low-volume QBs have no observation.
- PFR QB pressure rate is times pressured divided by matched PBP
  attempts plus sacks; the table exposes its denominator. Identity prefers
  roster GSIS/PFR IDs, with an explicitly labelled exact normalized full-name
  plus team fallback. Defense pressure/blitz rates aggregate these matched
  opponent QB games. They are not sums of overlapping pressure events.
- Pass rushers per dropback and box counts come from matched FTN plays.
  Eight-plus-box rate is on designed runs with observed box counts. Pass EPA
  uses dropbacks; rush EPA uses non-dropback, non-kneel rushes. Explosives are
  gains of at least 20 on dropbacks or 10 on designed runs. Run-direction YPC
  excludes kneels/scrambles and reports attempts beside each direction.
- Time between plays means elapsed **game clock** within a game/half, capped
  at 120 seconds and otherwise missing. It is not real-time between snaps.
  Raw wall-clock/play-clock fields are inventoried separately.

## Private uploaded 2026 coverage and historical priors

The owner-supplied `data/external/coverage_2026.csv` now supplies the current
season's aggregate coverage profile. Its four rates are percentages, with all
32 teams required. Keep separate `100 - man - zone` and
`100 - middle_closed - middle_open` remainders as "other"; never normalize the
four supplied rates to add to 100. Invalid, duplicate, missing or over-100
groups fail validation before replacing either input.

`data/external/dc_changes_2026.csv` is the owner's authoritative DC-change list.
Teams not listed are not flagged as DC changes. This does not assert that
their head coach or other staff stayed the same.

The upload lacks charted-play counts. With the owner's approval, use 2026
PBP **defensive dropbacks as a sample-size proxy**, not as claimed coverage
charting counts. Each team's 2025 prior uses its observed charted defensive
dropbacks, capped at **50 effective dropbacks**, or **5** for a flagged DC
change. For each rate:

```
weight_2026 = defensive_dropback_proxy_2026 /
              (defensive_dropback_proxy_2026 + effective_prior_dropbacks_2025)
blended_rate = weight_2026 * calibrated_2026_rate + (1 - weight_2026) * 2025_rate
```

These are explicit research defaults, not fitted parameters. The resulting
table exposes raw counts, effective counts and both weights. The uploaded 2026
table dominates at current season-to-date sample sizes. The 2025 comparison
uses **unshrunk team proportions**, including other/unclassified charted
coverages, not the older league-shrunk research priors.

### Source-scale calibration

Raw uploaded and participation percentages use different scales. Before
blending, shift every team's man rate by the difference between the unweighted
2025 participation league mean and the uploaded league mean. Subtract that
same shift from zone. Apply the same operation to single-high/two-high.
This common percentage-point shift preserves every team's rank in **both**
categories and preserves its uploaded "other" remainder exactly. Source CSV
percentages remain unchanged. A future upload that cannot support the shift
within valid probability bounds fails explicitly rather than being clipped.

Both man and zone cannot match their respective 2025 means while also keeping
the uploaded other remainder: 2025's two labels nearly exhaust the denominator.
Man is the calibration target; zone is the companion remainder. Single-high
is the shell calibration target; two-high is its companion remainder.
`coverage_scale_comparison.csv` reports unweighted means for all six categories
at each stage: 2025, original upload, calibrated upload and final blend.

2025 shell proportions map coverage calls to single-/two-high proxies. Cover
0 and other/unclassified calls remain in shell "other". The uploaded 2026
shell definitions have not been independently verified, so shell differences
must not be interpreted as precisely comparable tracking measurements.

`coverage_profiles_2026.csv` shows each team's 2025 profile, uploaded 2026
profile, blended profile, percentage-point changes, DC flags, hashes and load
times. `coverage_changes_2026.csv` ranks the largest absolute change across
man, zone, single-high and two-high; DC changes are explicitly flagged.

Import both files once and rebuild the private report:

```bash
python -m src.engine_coverage_current \
  --coverage-file path/to/new_coverage.csv \
  --dc-file path/to/dc_changes.csv
```

Weekly replacement needs only `--coverage-file path/to/updated_coverage.csv`.
The command validates, replaces the canonical file and rebuilds the latest
2026 descriptive audit. Or replace the canonical CSV directly and run
`python -m src.engine_audit`. A private provenance sidecar records UTC load
times and SHA-256 hashes; unchanged bytes retain their original load date.
The admin viewer displays the load date in America/Chicago.

The current upload is **not an archived historical as-of source**. Earlier
week-cutoff audits do not apply the new season-to-date aggregate retroactively.
All inputs and outputs remain private research: no model/simulation consumer,
no public route and no publication hook. A public-serializer regression test
checks that uploaded profiles, DC flags, rates and hashes are excluded.

## Legacy 2025-only priors

No 2026 participation asset was present at the upstream release check. The
2025 defense profile uses charted man/zone dropbacks, excluding unknown labels;
it shrinks toward the play-weighted league average with 400 pseudo-dropbacks.
This is a fixed research default, not a fitted model parameter.

Edit `data/overrides/coverage_coaching_changes.csv`: set head-coach and defensive
coordinator change flags to true/false, and review status to `reviewed` after
checking. All initial rows are explicitly **unreviewed**, not assertions that
staff stayed the same. Reliability is 1 for reviewed unchanged staffs, .25 for
any flagged change, .5 for unreviewed staffs; reliability scales historical
sample size before shrinkage. Changed staffs therefore have weaker priors.
Rebuild the audit after editing; no fitted model consumes this file.

Coverage-call mix comes from `defense_coverage_type`. Zero/single/two-high
columns are **shell proxies mapped from reported coverage calls**, not observed
pre-snap shell tracking. The original call mix and caveat are retained.

## Player splits: based on 2022–2025 coverage data

Eligibility is configured in `data/overrides/coverage_split_settings.json`.
Defaults require 25 overall historical targets for receiving splits and 50
attempts for QB splits. Receiving positions are WR, TE, RB and FB; defenders,
offensive linemen, QBs catching trick passes and unclassified identities are
excluded from the receiver table. Historical roster positions come only from
2022–2025. Thresholds apply to overall historical opportunities, not each
coverage bucket; small coverage buckets remain heavily shrunk. Each row
exposes the position, opportunity threshold and metric (YPT or YPA).

Designed QB rush rate remains designed runs divided by (dropbacks + designed
runs). Designed runs exclude scrambles and kneels; dropbacks include scrambles
and sacks. Counts and denominator are exposed beside the rate. Through Week 8
of 2026, Josh Allen has 28 designed runs and 237 dropbacks: 28/265 = 10.566%.
This is not a percentage of all Buffalo team rushes or all team offensive
plays. A provider's 16% is not directly comparable without its exact numerator,
denominator and cutoff; no FantasyLife data is incorporated.

Player splits use 2022–2025 target/attempt outcomes joined on game+play, shrunk
toward that player's overall historical YPT/YPA with 100 receiver-target or
200 QB-attempt pseudo-opportunities. Raw samples, raw means, overall means and
shrinkage weights remain visible. A zero-size split shrinks fully to overall.
No complete per-player route denominator exists in these participation files:
the single `route` field describes a target route, not every eligible receiver's
route on the play. **Yards per route remains unavailable.** Current 2026
pressure-versus-clean passing-yard splits are likewise unavailable: PFR pressure
counts alone cannot identify which attempts or yards occurred under pressure.
Historical coverage tables are not generated for seasons before 2026, to avoid
using future 2025 data in an earlier-season audit.
