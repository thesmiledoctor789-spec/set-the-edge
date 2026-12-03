# Phase 15: Props and recap graphics

## Accounting

Public props are the reviewed qualifying list. Public records resolve the **last
server publication before kickoff**, including its exact displayed line and
price; later public/private revisions cannot replace that entry. Older
publications retain only their actually published top leans, not a reconstructed
full slate. Admin separately evaluates all qualifying pre-kickoff props.

Starter means projected snap share >=60% or depth-chart starter. Missing old
role metadata is Unknown, not Backup. Probability thresholds, ATS/O-U grading,
model draws, and lock immutability are unchanged. New histograms observe
existing per-sim draws; combo distributions sum the aligned draws, not medians.

One unit is risked per settled prop; wins use its saved American price, pushes
return the stake, voids have zero risk. ROI is net units divided by risk.
Unretained entry prices and missing actuals remain unavailable, never assumed
to be -110 or losses. Existing Locked/Unlocked/Retro game accounting remains.

## Odds API

Verified against https://the-odds-api.com/sports-odds-data/betting-markets.html:

| Market | API key |
|---|---|
| Passing yards | player_pass_yds |
| Passing attempts | player_pass_attempts |
| Completions | player_pass_completions |
| Passing TDs | player_pass_tds |
| Interceptions | player_pass_interceptions |
| Rushing yards | player_rush_yds |
| Rushing attempts | player_rush_attempts |
| Receiving yards | player_reception_yds |
| Receptions | player_receptions |
| Rush + receiving yards | player_rush_reception_yds |
| Pass + rushing yards | player_pass_rush_yds |
| Anytime TD | player_anytime_td |
| First TD | player_1st_td |
| Last TD | player_last_td |
| 2+ TD | player_tds_over, line 1.5 |

Estimate: **15 credits per event for one US region**; actual billed cost comes
from provider headers and depends on returned markets. Final/game-day only,
plus confirmed manual pulls. No Initial pulls. Quota reserve and kickoff guards
are retained. This phase made no new paid test requests.

## Recaps

Score refresh and accepted manual finals/corrections trigger private recap
generation. A rendering/data-source failure does not undo scores: the job reports
a recap warning and admins can retry in Recaps. Files are Playwright-rendered
PNGs in App Storage, with versioned metadata and posted state in PostgreSQL.
Nothing is posted externally. Each generation has its own posted state; changing
data or template produces a new revision.

Four kinds, 1080x1350 and 1080x1080, Thursday/Sunday/Monday/week scopes in Chicago
time. Overflow paginates instead of dropping games. Every card has the requested
21+ disclaimer and Sunday Ledger mark. Season-to-date stops at the chosen week.

## Week 9 verification

Read-only production exports plus retained source data were used for preview
graphics. No production writes, publish, locks or paid requests.

- 15 games; BUF @ MIN remains pending at the export time.
- 60 retained published props have no retained player-stat finals.
- The configured nflverse player_stats_2026.csv source returned HTTP 404.
- No pre-kickoff published TD lottos were retained.
- Consequently prop outcomes/hit rates and TD lotto results are honestly pending
  or absent. Game wager units/ROI are unavailable without retained entry prices.
- Full Python run: 660 passed. Subsequent focused checks: 36 passed.
- Frontend typecheck/production build passed.
- Isolated browser pass verified both public filter combinations, separate
  records, admin recap generation/preview and posted persistence across reload.
  It used an external-write-fenced fixture for admin controls; generated PNG
  dimensions were verified separately from those fixture images.

## Publish

Publish the Python service, React frontend, generated API types and recap scripts
together. No new schema, trigger, role or SQL-console setup is required.
Chromium and Playwright are already installed in the project toolchain.

After publishing:
1. Check Diagnostics and the workflow heartbeat.
2. Run a new Final/News when appropriate to capture the additional empirical
   prop distributions; old results cannot supply missing joint distributions.
3. Confirm the expanded 15-credit prop pull when pulling manually.
4. Review and publish the game snapshot before kickoff to enter its props into
   the public record.
5. Refresh scores. Open Recaps, select week/scope, preview/download. Use Mark
   posted only after manually posting elsewhere.

The missing 2026 player-finals source must be resolved before historical props
can be graded. Never substitute a different season's stats.
