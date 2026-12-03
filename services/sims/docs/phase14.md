# Phase 14

## Inputs and release

Engine revision: `pbp-situational-v1.1`, with the approved core checksum recorded
in `src/pbp_sim/release.py`; shadow records retain version and checksum.
No team-model fitting, grading of existing ATS/O-U picks, immutable locks, or
public auto-publication behavior was changed.

Recency uses up to four prior player games with a two-game half-life. A faster
two-game decline check prevents an older snap spike from keeping a low-snap
player active in target allocation. TE/RB target shares additionally use personal
targets per snap, shrunk to that same player's history, not a position prior.
All route-participation displays say **snap-share proxy**.

Situations use inside 5, inside 10, third/fourth and 1–2 yards, final two minutes
of a half, and red-zone targets/rushes. No personal situation history means zero
role absent explicit player role overrides. Availability/QB selection and saved
partial-share multipliers still apply. UI role overrides persist in JSON inputs.

Old Finals retain their recorded usage policy. Old bundles require the normal
weekly refresh to acquire the new PBP-derived usage columns. No inferred/fake
situational rows are substituted into old bundles.

## TD markets

Eight markets per event / one US region: four prior stat markets, anytime,
first, last, and `player_tds_over` at 1.5 for 2+. Estimated cost is 8 credits.
Actual provider accounting is retained; quota, confirmation, stage and kickoff
guards remain in place.

Anytime/2+ use official rushing+receiving TD draws. First/last combine ordered
engine team/situation frequencies with personal active role weights. Other
includes no TD and unresolved/non-player outcomes. The frozen engine does not
gain a new defensive/special-teams TD mechanism in this change.

Minimum probability defaults to .05 and EV to .05, configured through
`TD_LEAN_MIN_PROBABILITY` and `TD_LEAN_MIN_EV`. Paired Yes/No prices are de-vigged;
one-sided prices are explicitly raw implied probabilities. Admin shows rankings;
only one qualifying pick/category crosses the reviewed public publication
boundary, labeled Lotto. Simulation/replay scorers are not picks.

TD settlement uses credited scorer identity and ordered official PBP, excluding
nullified plays and conversions, plus snap participation for voids. Missing
scorer/participation evidence stays pending. Book-specific exceptional settlement
rules still require manual review; no generalized settlement should overrule a
book's explicit ruling.

## Kits

Points/margin/total ±3, panel yards max(15%,15 yards), panel TDs ±1.
Config: `KIT_POINTS_TOLERANCE`, `KIT_YARDS_TOLERANCE`,
`KIT_YARDS_FRACTION`, `KIT_TD_TOLERANCE`, `KIT_CANDIDATE_CAP` (default 20,000).
Only sane candidates are selectable. Additional independent seeded batches run
until one qualifies or the cap is reached. At the cap, the nearest sane candidate
is explicitly flagged with deviations. Sanity and replay consistency are never
relaxed.

## Verification and publishing

- Full Python suite: 653 passed before final snap-decline/multiplier refinements.
- Focused player/story/TD/shadow checks: 40 passed after snap-decline refinement.
- Final TD/market/lean/admin regression checks: 107 passed.
- Frontend typecheck and production build passed.
- Built `/admin` and `/admin-next` load hashed CSS/JS correctly.
- Isolated browser pass: set a player's inside-5 carry override to 25%, saved,
  navigated away/back, reloaded, and verified persistence; cleared and reloaded
  successfully. Exactly two save-input requests, no other commands. TD/kit empty
  states rendered with zero browser errors. No production changes.
- Real BUF/MIN live prop request: 8 credits, all eight markets returned, 896
  normalized quotes. Development shadow rows: 0 (no eligible development shadow
  run); no production write.
- Private game evidence/report: `generated-artifacts/phase14/`.
- The previously reported TB/CHI and CIN/ATL consistency failure was retained
  player forecast reproduction, not PAT double-counting. Strict regression tests
  remain; trace details are already enabled.

Publish the frontend and Python changes together through normal Publish. No SQL
migration. Run the normal weekly refresh/load bundle afterward, confirm QBs and
inputs, then run a new Final/News and prop pull. Do not reuse or relabel old
Finals as v1.1. Review TD leans and any kit tolerance warnings before posting.
