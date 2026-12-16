# Sunday Ledger: how it works now

This is the current operating model. It replaces the older review, lock,
cutover and shadow-track documents, which were removed.

## The flow

1. **Weekly sim.** Once the previous week's last game is final and nflverse has
   its stats (usually early Tuesday), the worker rebuilds the model data for the
   new week, sims every game and publishes the picks. Nothing waits for approval.
2. **Update run.** The evening before each game (6 PM Central by default, set in
   Operations) the worker pulls injury news, rosters and fresh lines, re-sims and
   publishes the update.
3. **News.** If a quarterback, a key starter or the weather changes materially,
   the worker re-sims that game on its own. See "News watch (Dec 14)" below.
4. **Lines.** Three pulls a day Monday to Saturday, plus two hours and fifteen
   minutes before each kickoff. The last one is the closing line for CLV.
   When the NFL moves a game to another time slot (a flex) before nflverse
   updates its schedule, the lines pull still matches the game (same teams and
   home side within six days) and records the sportsbook's start time as that
   game's kickoff. Every freeze, update run, prop lock and admin card uses it.
5. **Player props.** Every publication carries player props: the weekly first
   sim, the evening-before update, news re-sims, Re-run now, Save & re-run and
   game day each pull the game's props from The Odds API right before
   publishing. Cost is the prop markets the books have posted (up to 13 credits
   per game per pull). `MARKET_PLAYER_PROPS_ENABLED=false` turns this off.
   **Midweek top-up (Dec 8).** Books post most Sunday games' props on Wednesday or
   Thursday, after the weekly first sim has already pulled. A game with no saved
   price for passing yards, rushing yards, receiving yards or receptions is pulled
   again every 6 hours (`PROP_TOPUP_HOURS`, at most `PROP_TOPUP_MAX_PULLS`=20 per
   game) until all four are in, stopping an hour before its evening-before update.
   When a core market arrives the game's public version gets the new props: the
   saved sim is priced against them, with no re-sim and no change to the picks
   (`src/prop_topup.py`; the game timeline shows "Player lines added"). The admin
   Props page names the games still waiting. `PROP_TOPUP_ENABLED=false` turns it off.
6. **Grading.** Scores are polled during games. A final score grades the spread,
   total and winner at once; props grade when player stats arrive.

A finished sim is published in the same job. There is no review step and no lock.

## Change rules

- A pick is graded at the line it was first published at.
- A pick changes side only when there is real news (quarterback, key starter,
  roof or wind) **and** the new edge clears the threshold: 1.5 points on the
  spread, 2 on the total, 6 percentage points on the winner. Line movement alone
  never changes a pick. A changed pick is graded at the line when it changed.
- Projections and tags can update on any re-sim.
- Scheduled updates and line moves stop two hours before kickoff (Freeze hours). News re-sims and
  re-runs the owner starts keep publishing until 20 minutes before kickoff (News cutoff).
- A first publication never uses lines older than six hours.

## Books (Nov 26)

Odds come only from DraftKings, FanDuel, BetMGM, Fanatics and Kalshi (`src/books.py`).
- Pulls ask The Odds API for those five by name (`bookmakers=`, one region's cost) and save nothing else.
- Saved prop quotes from any other book are never read (`simlab_leans.prop_quotes`), so the TD card, the
  prop sheet and the next publication's props drop them with no new pull or sim. A price typed in by hand is kept.
- Game-line quotes already saved from other books stay in history (grading and CLV of past weeks are unchanged);
  each new pull holds only the five.

## The admin (`/admin`)

- **This week**: one card per game with the public picks, a **Re-run now**
  button, **Edit inputs**, and a **Card** download. The Automation strip shows
  the last line pull, weekly data, injury news and game sims.
- **Edit inputs → Save & re-run (publishes)**: change a quarterback, a player's
  status or share, or the weather, and the game re-sims and updates on its own.
- **Props**: tick up to 10 starters and 10 backups for the week and publish.
  Each prop locks at its own kickoff. Slots left open fill automatically with
  the highest-edge props one hour before each day's first kickoff.
- **Recaps** (Dec 4): 1080x1350 cards per week: game picks, **Player props** (the top 10; tiles: the
  week's record, units, and the season so far with units and ROI), **Top 10 TDs** (same layout; only
  for weeks that have TD plays), the week report card and the season to date. Backup props get their
  own card only in weeks that had them. The two report cards list Player props first, then Top 10 TDs,
  Spread, Winner, Over/Under, and a **Total** line (record, units, ROI on units risked) over all of them;
  backup props are not graded there (`recap.ledger`). They also generate after grading.
- **Kits** (on a game page): the thread text, the site-style game card and the
  full replay video. The video is most of the wait. `scripts/render_broadcast.mjs`
  draws each of its ~20,000 frames in a headless browser; since Nov 26 the
  frames are compressed inside the browser (H.264, else VP9, else the old JPEG
  route), still pictures are drawn once, and the static backdrop and box
  shadows are cached (`src/pbp_sim/broadcast/capture.js`, `renderer.js`). The
  final file is still written by ffmpeg with the same settings. The kit result's
  `timings.full` says which route ran (`capture`), how long it took and how many
  CPU cores it saw. `KIT_RENDER_WORKERS=2` draws two halves side by side; only
  worth it with 4+ cores, and it needs `RENDER_MAX_RSS_MIB` raised to about 2800.
- **TD card** and **Prop sheet** (on each game on the week page, and in a game
  page's Files panel): one image each, made on demand and separate from the
  kit. The TD card lists Anytime and 2+ TDs (First TD was removed Nov 27 and is no longer pulled, modelled or shown); the prop sheet lists
  Passing, Rushing and Receiving. Each table is up to five plays, ranked by
  edge, and only plays with a positive edge are listed. A full card is
  1080x1350; with fewer plays the card is shorter rather than padded.
  The prop sheet never stacks a player on overlapping lines: Passing takes at
  most three lines per quarterback (one yardage, one of attempts or
  completions, one of passing TDs or interceptions); Rushing and Receiving
  take one line per player.
- **Prop sheet recap** (Dec 4; a game page's Files panel, once the game is Final): the
  posted prop sheet again, in the same look, with each player's final, the units won
  or lost (1u a play at the listed price) and the record per table and overall.
  **Mark posted** on the kit saves the plays the prop sheet would show at that
  moment (`ledger_settings`, `prop-sheet:<game_id>`, `posted: true`) and the recap
  grades exactly those lines; a sheet downloaded later never replaces them, only
  marking posted again does. Until a kit is marked posted, the last prop sheet
  downloaded before kickoff is kept in the same place. Grading is the Record's (`props_report.settle`):
  a player with no stat line once his team's official stats are in is No action;
  until then he is Pending. If a play's player has no stats saved yet, the recap
  reads ESPN's box score for the game first. A game with no saved lines is
  rebuilt from the saved sim and the prices saved before kickoff, only as of a
  price pull chosen on the game page (match the "Odds" time in the posted
  sheet's footer); the recap never picks a pull itself, because the last pull
  before kickoff can hold different lines and fewer markets. `src/prop_sheet_recap.py`,
  `GET /api/admin/games/<id>/prop-sheet-recap` (status) and `.png`.
- **Operations**: manual buttons for things that otherwise run on their own,
  the schedule and change-rule settings, source uploads and manual scores.

## Kit thread (Nov 27)

The thread tells the featured game from the same play log the video shows
(`src/pbp_sim/story_narrative.py`): the hook with the final score and what kind
of game it was, the model's leans, each half's scoring in order, the game-winner,
the play that moved the winner's chances most (told after the result, as a look
back), a box score and the 10,000-sim numbers. A half post never says who "won"
the half: it ends on where the game stood (the halftime score, or the score when
the winning play came). The last post says the favorite "still wins" its share
when the featured game went to the underdog, and the underdog's share otherwise.
Every sentence comes from a logged play or an official sim number; every post
fits in 280 characters. Post 1 goes out with the replay video and post 2 with
the game card (the admin shows the card on that post, a Copy button per post and
Copy whole thread). `thread.txt` marks what to attach. If the story cannot be
written, the kit logs why and writes the older plain thread.

## Admin on a phone (Nov 27)

Below the desktop width the admin shell is one screen tall: the header and the
tab bar are ordinary rows and only the page area between them scrolls
(`.adm-shell`, `.adm-main` in `admin.css`). Nothing in the shell is fixed or
sticky to the window, because iOS Safari from version 26 can leave window-fixed
bars mid-screen after the keyboard closes or during a scroll. The pop-up notices
and the bottom-sheet dialogs are still window-fixed.

## Quarterbacks with a thin record (Nov 27)

A quarterback gets his own rating once he passes 150 weighted dropbacks, and the
fit pulls that number toward the league average. Just past the line he was rated
like an average starter (Mason Rudolph, week 12: +0.006, above Aaron Rodgers at
-0.036, with replacement level at -0.122). On the field those quarterbacks play
closer to replacement: 128 starts at 150-200 weighted dropbacks, 2019-2026, were
rated -0.03 and played at -0.09. Now his own number counts half at 150 and in
full at 450 (`config.QB_ENTRY_CREDIT`, `QB_FULL_CREDIT_DROPBACKS`,
`qb_features.credible`); replacement level makes up the rest. It applies when a
game's QB feature is read, so a re-sim picks it up with no data rebuild.

- Walk-forward 2019-2026, 1,782 games: margin error 10.348 to 10.323 points
  (better in 7 of 8 seasons; 10.41 to 10.28 on the 376 games it moves by half a
  point or more). The same pull made totals worse, so the total model reads the
  unpulled numbers (`features.QB_TOTAL_FEATURES`) and its error is unchanged.
- Until the next weekly rebuild the saved total model still reads the shared
  pair, so a re-sim of a game with a thin-record quarterback also lowers its
  total a little. The rebuild refits both models on their own columns.
- `QB_CREDIBILITY=off` restores the old numbers.

## Props that are not real edges (Nov 27)

A play with an edge over 30 points, or on a player projected for under a quarter
of the snaps, is a book still listing someone the model has out or limited. It is
no longer published (`public_publish`), the public Props list hides the ones
already published, and the admin prop picker leaves them out unless "Show plays
left out" is ticked. Official picks already frozen are untouched.

## Job log (Nov 27)

Any finished job can be dismissed except the newest good result for its game.
A dismissed job leaves the list at once ("Show N dismissed" brings them back),
and Failed runs has Dismiss all.

## Load times (Nov 27)

- Public data: serialized and compressed once per revision (brotli or gzip),
  with an ETag so a revisit is a 304. JS, CSS and pages are gzipped from memory.
  A failed read pauses 5 seconds and serves the last good data; the full read
  may take 15 seconds; the data is read at start-up and every 20 seconds.
- Admin: the model goes live as soon as it is loaded after a restart; rosters
  and default inputs are built when a page asks and filled in behind
  (`admin_models.ModelCache`). A bundle replacing a live one still switches only
  when all of its views build. Admin JSON is gzipped.
- Worker: queued jobs are picked up within `workflow_worker.POLL_SECONDS` (1).

## Public and admin layout (Nov 27)

- Public game card: projected score in large type, a win-chance bar, three pick
  tiles. Model line, market line, price and line changes are on the game page.
- Public props: official plays, then a one-line-per-play list
  (`components/prop-list.tsx`) with week, game, type chips and player search.
  `PropsTable` and `PropFilters` remain for the admin.
- Admin game page: a summary strip and four steps (Set inputs, Check the sim,
  Post, More). The sim summary is a two-team table; the full dump is under
  "Every number".

## Custom recap card (Nov 27)

Admin Recaps has a "Custom recap card" panel: every graded play of the week
(game picks, official props, and the TD plays on the reference list) with a
tick box, quick buttons (All, Wins, a group, a day), a title, and Make card.
One card, 1080 wide, as tall as its rows need, up to 16 plays. The card states
how many of the week's graded plays it shows. Nothing is stored
(`src/custom_recap.py`, `/api/admin/recaps/custom`, template
`custom-recap-template.mjs`). The five weekly cards now carry the site fonts.

## TD chances (usage policy v1.4, Nov 28)

The first real TD price check showed the model above the price on most of the 40 likeliest scorers.
A walk-forward check (`scripts/review_td_chances.py`: 2025 and 2026 through week 12, each week
forecast from earlier data, players who took a snap) found the cause in the sim, not the market:

- Team touchdown totals were right (1.53 passing and 0.91 rushing a game against 1.50 and 0.95).
- They were handed to too few players. A team's receiving TDs followed red-zone target share alone
  and rushing TDs followed 70% inside-the-five and 30% red-zone carry share. Those shares come from
  a handful of recent plays, so whoever had the last few red-zone looks was given most of the scores.
- The 40 likeliest scorers each week were given 51.6% and scored 42.8% of the time. Lead backs,
  WR1s and TE1s ran high; quarterbacks and depth players ran low.

Now (`situational_usage.td_weights`, constants beside it): receiving TDs follow 90% overall target
share and 10% red-zone target share; rushing TDs follow 50% carry share, 30% inside-the-five and
20% red-zone carry share; both are raised to the power 0.8, which moves a little from the lead
players to the rest; a quarterback's rushing weight is multiplied by 1.5. The numbers were fitted
on who scored in 2025 and held on 2026. In the full sim the top 40 a week are now given 46.1%
against 43.0% scored (2026 alone: 45.2% against 43.8%), and 2+ TD chances of 10% or more went from
17.6% modelled against 12.7% to 15.7% against 15.2%.

- Team totals, yards, targets and carries are unchanged. Only who scores moves, so Anytime TD,
  2+ TDs and rushing/receiving TD numbers change on a game's next sim.
- Sims saved under v1.1 to v1.3 replay with the old hand-out, so existing kits do not drift.
- Still off: players under 5% score about 5% of the time (the model says 1%), and the very top
  is still about 3 points high.

## TD chances v1.6: where the touches happen (Nov 28)

Joe's idea: borrow what works from Venom Analytics' anytime TD method. Each of its main factors was
tested on top of the sim's chance over 2025 and 2026 (fit on one season, scored on the other):

- **Helps:** expected TDs from where a player's touches happen (goal line, red zone, the rest).
- **Does not help:** "due" / TD debt (leans slightly the wrong way), games since the last TD, TDs a
  defence has allowed to the position over its last eight games.
- **Betting-line team points** looked useful in 2025-2026, but the long-run relation between a
  team's line and its TDs (2016-2024) explains almost none of it, so nothing was built on it.

What changed (usage policy `situational-usage-v1.6`, `situational_usage.td_weights` and
`zone_expected`): half of the TD hand-out is now each player's part of his team's expected TDs
over his last twelve games played (a touch inside the five is worth 0.42 of a rushing TD or 0.47
of a receiving one, the rest of the red zone 0.07 / 0.18, elsewhere 0.006 / 0.016; two empty games
are added so a thin record is not a role). The other half is the v1.4 share rule. The hand-out is
flattened a little less (power 0.85) and the quarterback boost is 1.25. A per-touch version of the
same idea made things worse: the gain is the longer, steadier record, not touch quality.

Walk-forward in the full sim, old against new (log loss, lower is better): 2025 0.4101 to 0.4069,
2026 0.4150 to 0.4106. The ten likeliest scorers a week scored 53.3% (was 52.8%) in 2025 and 65.8%
(was 63.3%) in 2026. Players moved up five points or more (292) went from 26% to 33% and scored
35%; players moved down that much (247) went from 27% to 21% and scored 20%.

- Team totals, yards, targets and carries do not change. Sims saved under v1.5 or earlier replay
  with their old hand-out.
- Still off: players under 5% score about 5% of the time (the sim says 1.3%), and the sim's team
  rushing TDs run about a tenth low.
- This is a better forecast, not proof of profit. There are no past TD prices to test against here.

## The weekly top 10 TDs (Nov 28)

A second official list beside the top 10 props: ten anytime TD plays a week, one unit each, frozen
before kickoff, with its own record (`src/official_tds.py`, saved as `official-tds:<season>:<week>:<slate>`).

- Same slate split as the props: Thursday 1, Sunday 8, Monday 1. Since Dec 4 published automatically
  **24 hours** before each day's first kickoff (`official_tds.LEAD`; worker step "TD slate publication"),
  so the graphic and posts can go out the day before. The props still fill an hour before.
- Hand picks (Dec 5): admin Props page, "Pick this week's top 10 TDs" panel, under the props picker.
  Same flow as the props: tick, publish in batches, remove until kickoff. A hand pick is frozen at the
  best saved price shown (allowed books, TD card's 3-hour rule) and may break the automatic rules
  (shown as warnings, hidden unless "show" is ticked); one per player, ten a week. It counts toward
  its slate: the automatic fill takes only `open_slots` (slate allocation minus hand picks in its
  games, capped by the ten), keeps one per team and skips teams already picked.
  `official_tds.picks / publish_picks / withdraw`; `GET/POST /api/admin/td-picks`, `POST /api/admin/td-picks/remove`;
  saved as `official-tds:<season>:<week>:hand:<time>` with `manual: true`.
- Right before a slate publishes, the worker pulls fresh anytime TD prices for its games (`pull_prices`,
  stage `td_slate`, one Odds API credit a game, once per slate, saved as `td-slate-pull:<season>:<week>:<slate>`)
  and every play is priced from the freshest cheapest allowed book (`best_prices`, the TD card's 3-hour
  rule); a player with no fresh price is left out. The sim chance is the last publication's. A game whose
  pull failed keeps its newest saved prices. Lists lock before the evening-before update run, so news
  after the lock (Saturday elevations, late scratches) is not reflected; a player who does not play is void.
- Rules, there to cut what sank the old TD plays (39-258, -88.67 units through Week 12):
  anytime TD only; starters; sim chance 25% or more (no longshots); the sim at most 10 points above
  what the price costs (a bigger gap is almost always news the sim has missed); expected return
  per unit above zero with Kalshi's fee counted; ranked by that return; one play per player and
  per team.
- A slate with too few plays that pass publishes fewer than its slots; the list is not padded.
- On the site: "Top 10 TDs" under the top 10 props on the home and Props pages, and its own record
  and closing line card on the record page. The old table of every TD play on the reference list
  stays below it, labelled as not the top 10.
- Public payload: `official_tds` (frozen picks) and `official_td_record` (graded, with closing numbers).

## The product is the weekly top 10 props (Nov 28)

Joe's decision: the model's purpose is player props with a real positive expected return. Game
picks are still published, graded and shown, and primetime sims are still posted, but the product
being tested is **ten starter props a week, one unit each**.

- **Official props are starters only.** `official_props.CAPS = {"Starter": 10, "Backup": 0}`.
  Backups are no longer picked by the automatic fill or offered in the admin picker; the backup
  plays already published stay on the record under their own heading.
- **Ranked by expected return at the price on offer** (`official_props.worth`: the play's `ev`,
  falling back to the no-vig edge for rows saved without one), not by the gap to a no-vig price.
  A play that loses money at its price is never picked.
- **One play per player per week** in the automatic fill, counting hand picks already made.
- Unchanged: the slate split (Thursday 1, Sunday 8, Monday 1, other days share Sunday's), the fill
  one hour before each day's first kickoff, hand-picking, the edge-over-30 and under-25%-snaps
  filters, and TD markets staying out of the ten.
- Public site: the home page opens with "Top 10 player props" for the week, then "Game picks".
  The record page leads with the top 10 record (Starters, Backups retired after Week 12, Both),
  then game picks. The Props page shows one top 10 list.
- Not built yet (Joe: later): a page per player with every line at its best price, headshots.
- The weekly recap set: game picks, player props, top 10 TDs, week, season. A week that has
  backup props still gets the backup card (`recapKinds` in the template, `recap.cards`).

### Closing line value for the top 10 (Nov 28)

The record says whether a prop won; closing line value says whether the books moved toward
our side after the pick, which shows an edge (or its absence) far sooner than wins and losses.

- `src/prop_clv.py`, run by the worker's publication loop as "Prop closing prices".
- A closing price pull runs once between 20 and 3 minutes before kickoff, only for games that
  hold official props and only for the markets those props are in (about one Odds API credit
  per market, at most ~10 a week). `PROP_CLOSING_PULL=off` stops it; the measure then falls back
  to the game-day pull about 3 hours out. Prices older than 4 hours before kickoff never count.
- After kickoff each official prop is measured once and saved in `ledger_settings` as
  `prop-clv:<game_id>`: closing line (middle of the allowed books), `clv_line` (points the line
  moved our way), `clv_ev` (return per unit of our price against the no-vig close, when a book
  still had our line), `clv_price` (same line: the best closing price's implied chance minus ours),
  `beat_close` (line first; same line, then our price against the BEST closing price at any allowed
  book). Nothing after kickoff is read.
- Rule 2 (same day): the first version compared our price with the books' average closing price.
  Our price was the best of several books when picked, so that showed a beat when nothing had moved.
  Games measured under the first rule are measured again once, from the same saved prices.
- The top 10 TD plays are tracked the same way. Books sell only the "yes" side of an anytime TD, so
  there is no no-vig number for them unless a two-sided (Kalshi) price was on file.
- The numbers ride on each row of `official_prop_record`; the record page shows a
  "Closing line" card under the top 10 record. Weeks before this date only have a number where
  a game-day pull exists inside the 4-hour window.

## Game model reads last week's market (Nov 28)

A search for an edge on game lines found none, and showed the closing line predicts results better
than the model (final margin: line r = 0.46, model 0.39; 1,736 walk-forward games). So the game
model now also reads the market's rating of each team **through the previous week**
(`src/market_prior.py`): a spread rating and a total rating per team from earlier closing lines,
recent weeks counting most, last season's final weeks seeding the new one. Two inputs,
`market_prior_margin` and `market_prior_total`, join the ridge. The line of the game being
projected is never read (test: `tests/test_phase_two.py`, `tests/test_market_prior.py`).

| 2019-2026 walk-forward | Before | With last week's market | Closing line |
| --- | --- | --- | --- |
| Average miss, margin | 10.36 | 10.22 | 9.84 |
| Average miss, total | 10.72 | 10.62 | 10.33 |
| Winner picked | 63.1% | 64.5% | 66.5% (favourite) |
| 2023-2026 only: margin miss | 10.18 | 10.09 | |

- It makes the projections more accurate. It does not make spread or total picks beat the closing
  line (50.7% and 50.3%).
- `MARKET_PRIOR=off` restores the old model and its old calibration signature. The signature
  changed, so `data/processed/residual_calibration.csv` was refitted and committed with it.
- A bundle built before this keeps its own game model, so nothing changes until model data is
  rebuilt (the weekly rebuild, or "Rebuild model data"). A bundle built after carries the two
  numbers on its fixtures; a model that reads them refuses to predict games that lack them.
- Callers that pass only the coming week's games (`project_games`, `simulate`, the pbp baseline)
  get the earlier lines from the cached schedule files.

## Targets and carries (usage policy v1.5, Nov 28)

The same walk-forward check as the TD one, on volume (2025-2026, players who took a snap): lead
players were given too much. Receivers at 30%+ of team targets were given 11.3 targets and saw 9.2;
backs at 75%+ of carries 22.0 and got 18.4; WR1 catches 5.6 against 4.6, with the actual number
over the model's median only 40% of the time.

Now (`situational_usage.flatten`, used by `player_sim.allocate`): target and carry shares are
raised to the power 0.8 before the hand-out (fitted on 2025, better on 2026 too), and catch rates
are multiplied by 0.95 because every attempt is handed to a player here while about one in twenty
is thrown at nobody. Team totals do not change. Sims saved under v1.1 to v1.4 replay as before.
The admin workload editor still shows the shares before flattening.

## Player numbers lean on the market's team score (Nov 28)

After the v1.4 change the price check still showed whole teams above their prices (NYJ, ARI, IND,
CLE): the model had those teams about 4 points above the market. Checked against 1,736 walk-forward
games (2019-2026, `data/processed/backtest_predictions.csv`, closing lines):

- When the model had a team 3.5 or more points above the market (386 team-games): model 24.3,
  market 19.6, actual 20.6. About a fifth of the gap showed up. When the model was 3.5 or more
  below (188): model 21.0, market 25.7, actual 25.8. None of it did.
- Backup quarterbacks are not the cause: teams starting a replacement-level QB were projected
  0.6 points above what they scored (401 team-games), against 0.1 for the market.
- So any prop on a team the model likes is the model's game pick again, not a separate edge.
  Players at 30% or more on teams 3+ points above the market were given 41.6% and scored 28.7%.

Now (`src/prop_anchor.py`): picks, the projected score and the score distribution still come from
the model's own draws. The player step runs on the same simulated games re-drawn so each team's
average points sit at the market's number plus 15% of the model's disagreement
(`PROP_MARKET_WEIGHT`, default 0.15; `off` restores the old behaviour). Whole games are re-drawn,
so yards, plays and touchdowns move with the points. The saved result carries `prop_anchor`
(market, model and target points); a kit replays a sim with the anchor it was saved with, and a
sim saved before this replays without one. No market line, no anchor.

- 2025-2026 walk-forward: teams the model had 3+ above the market: 2.49 offensive TDs modelled,
  2.04 anchored, 1.98 actual; 3+ below: 2.41, 2.83, 3.06. TD Brier 0.1238 to 0.1234.
- The projected box score now adds up to the anchored score, not the score on the card.
- The lead-versus-second split was also checked after v1.4 and left alone: backs with 70%+ of
  carries are given 55.5% and score 47.0%, so lead players are still slightly high, not low.

## TD price check (Nov 28)

One image for a whole day of games: "TD price check" at the top of the week page
(`/api/admin/td-prices.png?season=&week=`, optional `day=YYYY-MM-DD`; `src/td_prices.py`,
`scripts/render-td-prices.mjs`, template `td-prices-template.mjs`). Nothing is stored.

- Games: the published games of the next Central-time day that still has a kickoff ahead (Sunday's
  slate when drawn on Saturday, Monday night's game when drawn on Monday). A game with no saved sim
  or no anytime TD price is left out and named in the footer.
- Players: the 40 likeliest anytime TD scorers who have a fresh price (`TOP`), each at his cheapest
  allowed book. Gap = model chance minus the price's implied chance, vig left in, as on the TD card.
- Groups: Underpriced, Overpriced, About right (within 2 points, `FAIR`), Check the news (over 10
  points, `NEWS`). Unlike the prop sheet, big gaps are shown, set apart, not dropped.
- Layout: two columns of ruled lines. The rule under each name is filled to the model chance and a
  tick marks the price. 1080 wide; rows tighten to keep a full card at 1350, a thin slate is shorter.
- Standard look only: a slate spans games, so the holiday and primetime looks do not apply.
- **Kalshi's fee** (0.07 x price x (1 - price) per contract) is now added to a Kalshi price before it
  is compared (`td_card.cost`). This applies to the TD card too. The prop sheet does not add it yet.

## Calibration file

`data/processed/residual_calibration.csv` comes from the repo and is keyed to
the model settings. A change to anything in `calibration_signature()` needs
`python -m src.backtest` and that file committed, or the weekly rebuild stops
with "No leakage-safe calibration".

The saved data archive (`workflow_assets.checkpoint`) also holds this file, as it
was at the last weekly rebuild. A fresh deployment restores that archive over the
working directory, so after a model change the archived file used to replace the
committed one and the next weekly rebuild stopped with that same message (Week
13, Dec 1). `ensure_runtime` now keeps the deployed file unless only the archived
one fits the running code (`keep_deployed_calibration`).

## TD backtest

`python -m src.td_backtest --top 20` (run where the live database is) grades
each week's top plays by edge in Anytime TD and 2+ TDs at the best pre-kickoff
price and writes every play to `generated-artifacts/td_backtest.csv`.

## Special looks (holiday and primetime games)

The game card, TD card, prop sheet and replay video draw a different look for
some games. The look is worked out from the game's kickoff every time a graphic
is drawn (`src/game_theme.py`); nothing is saved, so it cannot carry over to
another game or week.

| Kickoff (Eastern time) | Look |
| --- | --- |
| The Wednesday before Thanksgiving | Thanksgiving Eve |
| Thanksgiving Day (fourth Thursday of November), all games | Thanksgiving Day |
| The Friday after Thanksgiving | Black Friday |
| Thursday, 7 PM or later | Thursday Night |
| Sunday, 7 PM or later | Sunday Night |
| Monday, 7 PM or later | Monday Night |
| Anything else | Standard |

A holiday wins over a primetime slot (the Thanksgiving night game is a
Thanksgiving card). The kickoff is the one on the game's public page, so a
flexed game follows its real slot.

Colours, wording and art are in `assets/themes` (`themes.json` plus one SVG per
drawing). The card layouts for each look are in
`artifacts/sunday-ledger-public/scripts/card-theme.mjs`; the video reads its
colours and art from the same theme (`src/pbp_sim/broadcast/renderer.js`).
To add a look, add an entry to `themes.json` and a rule to `game_theme.key`.

## Processes

`python -m src.simlab_server` serves the admin and starts the worker as a
separate, supervised process (`src.worker_main`). The website process only
serves pages and queues jobs. Each job runs in its own short-lived process. If
the worker process cannot stay up, the server runs the worker in-process
instead. `LEDGER_SINGLE_PROCESS=true` forces that layout.

## Things that are easy to break

- **Job rows are large.** A game sim stores about 0.4 MB of JSON in
  `ledger_workflow_jobs.result`; a week sim about 4 MB. Lists, polls, the
  scheduler and the publication loop must use `workflow_store.jobs_brief`,
  `slot_rows` or `slots`, or a SQL projection. Never `SELECT *` a list of jobs.
- **The weekly rebuild blocks every game sim** while it runs. It is scheduled
  once per week. Do not start it by hand on a game day.
- **The rebuild that loads next week is a next-week job** (Dec 1). The admin
  week list (`jobs_brief(season, week)`, 250 rows) therefore never showed it, so
  a rebuild that kept failing looked like "No run yet". The state now carries
  `weekly_job` (this week's rebuild) and `rollover` (next week, whether every
  game is final, and that rebuild), both read with `workflow_store.weekly_latest`.
  Once every game is final, This week shows a "Week N" row with the rebuild's
  status and error and a "Start Week N now" button.
- **A rebuild started by hand uses the scheduler's slot prefix**
  (`weekly-first:<season>:<week>:manual:<id>`), so the scheduler counts it as the
  week's rebuild instead of queueing a second one, and retries it hourly if it
  fails.
- **A fresh deployment has an empty data cache.** Every job restores it first
  (`workflow_assets.ensure_runtime`).
- **Published picks are append-only.** New public versions are added; old ones
  are never edited. Grading rules live in `official_public.evaluate`.

## Weather (Dec 5)

- **Forecast** (`src/weather.py`): Open-Meteo for the kickoff hour and the next three. `wind` is the
  average steady wind over those hours, `precipitation` the average mm an hour. Peak wind, peak gust,
  rain chance and snowfall are saved with the inputs for reference only.
- **Effects** (`src/weather_effects.py`, numbers from `scripts/review_weather.py`): read only
  temperature, wind, precipitation and roof, so the admin weather boxes drive them. Half of each
  measured effect is used (`WEATHER_EFFECTS`, default `0.5`; `off` removes them).
  - Rain (precipitation 0.4 mm/hr or more counts in full, less counts in proportion): the model's
    total drops 3.25 points, so the total pick follows; the player step sits 2.2 points under the
    market total; fewer passes and passing yards, more runs, a lower catch rate.
  - Snow (precipitation at 32F or colder): pass/run mix only, no points.
  - Wind above 10 mph (capped at 25): passing volume and catch rate only. The game model already
    has its own wind term for points.
- **Weather game** (half-wet or wind 15+): the player step keeps none of the model's disagreement
  with the market's team points (`prop_anchor.targets`).
- A sim saves its `weather_effects`; a replay uses the saved ones, and a sim saved before this
  replays with none.
- **Re-sims**: a forecast change of 1 mph wind, 5 degrees or 0.1 mm/hr already re-sims a game on
  the next check. The "material" wind change default is now 5 mph (was 15), and a game becoming or
  ceasing to be a weather game is material. A `wind_change_mph` saved in admin Operations wins over
  the default.

## Kit data: pressure, time to throw, play charting (Dec 10)

A kit reads three current-season files beside the play-by-play: `pfr_pass` (QB pressure
faced, each defense's pressure and blitz rate), `ngs_passing` (time to throw) and
`ftn_charting` (play action, motion, blitzers, box counts). They feed the thread's facts
and the replay's pressure and time-to-throw inputs.

- `src/context_refresh.py` downloads them in the weekly rebuild (always) and before every
  kit (only if the file is older than `CONTEXT_REFRESH_HOURS`, default 6).
- A failed, wrong-season or shorter download keeps the saved file; a kit never stops for it.
- The job log and the kit's notes say what week each file runs through.
- Before this nothing in the deployed flow downloaded `pfr_pass` or `ngs_passing`; only the
  manual `python -m src.engine_intake --refresh-current` did (last run Nov 3).
- Not automatic: man/zone and single-high/two-high coverage comes from the uploaded
  `data/external/coverage_2026.csv`, and coordinator changes from `dc_changes_2026.csv`.
  nflverse has no 2026 play-level coverage file during the season.
- The QB table has one row per QB and team. Anything read from it must go by row, not by
  player id (a two-team QB stopped every Week 14 kit).

## Failed jobs keep their error trace (Dec 10)

A failed job saves its error trace on the job (`payload.error_trace`, library steps left
out) as well as in the log. The admin shows it first under "Last log lines" and in
Details. The list loads only a job's last 12 log lines, and output printed just before a
failure lands after the trace, so a long table used to push the trace out of sight.
Retry clears the saved trace.

## Local development

See `scripts/dev/README.md`. The real model, database, queue, worker and admin
run outside Replit with a folder in place of Object Storage and schedule-file
lines in place of The Odds API.

## Tests

`DATABASE_URL=postgresql://... python -m pytest tests`. Some tests need a
PostgreSQL to create session-local tables; they skip without one.


## Staying up and loading fast (Dec 13 2026)

**Public process (`artifacts/api-server/src/public-service.mjs`)**
- Once one read of the published data has succeeded, every visitor is answered from memory. The database is checked in the background every 20 seconds and only games whose version changed are read again.
- A database read is abandoned after 12 seconds (20 overall) and its connection closed. Before, a connection the network had dropped left every data request waiting with no limit, so the site showed its loading state until a restart.
- Request counting is per visitor (the proxy's forwarded address), 600 a minute, with the 6,000 a minute site-wide ceiling unchanged. Before, it counted the connection's own address, which behind the hosting proxy is the same for everyone: the whole site shared 120 requests a minute per process.
- Both public launchers (`src/public_site_server.py`, `scripts/public-preview-dev.mjs`) start their process again if it stops. Before, they exited and the site stayed down until a republish.
- Pages use the small data files listed in `docs/public-site.md`; the board data is inside the page HTML and the page script is preloaded. Team logos are requested at 96px instead of 500px.

**Admin**
- `dismiss_failed` (command) hides every failed run of a week in one step. A dismissed failed run no longer marks its game Failed on the week page.
- Removing an official prop or TD play: the row leaves the list at once and the server call follows; the server reads and republishes only the affected game. Publishing or removing picks clears the week, game and record views only (`AdminService.clear(picks=True)`).
- `/api/admin/state` and `/api/admin/record` send JSON text prepared once per refresh of the cached view. The week page reads every game's score on one database connection.

## News watch (Dec 14)

Injuries and inactives (`src/news_watch.py`), with weather alongside it (`publication_schedule.schedule_news`).

- **Source.** ESPN's league injury feed: one free request for all 32 teams, each listed player's
  current status (Out, Doubtful, Questionable, Injured Reserve, Active). Checked every 5 minutes
  when a kickoff is within 8 hours, every 15 within 48 hours, hourly otherwise.
- **What it changes.** A player ESPN has out whom the model still has playing gets an automatic
  "out"; a player ESPN has Active whom the weekly report has out gets an automatic "in". These are
  ordinary player overrides marked `source: "espn"`, removed again when ESPN no longer says it. A row
  saved in Edit inputs is never changed. A response with fewer than 24 teams or 120 players is ignored.
- **Re-sim.** A change for a skill player expected on 10% or more of snaps, or anyone on 40% or
  more, queues a News re-sim of that game at once (lines and props pulled, published). Smaller
  changes are saved for the next sim.
- **Starting quarterback out.** Reported in the admin, not acted on: pick the starter in Edit inputs.
- **Late window.** News re-sims, Re-run now and Save & re-run work inside the two-hour freeze, up to
  `news_cutoff_minutes` (20) before kickoff. Game-day inactives come out about 90 minutes before.
  `freeze_at` in `src/publication_policy.py` decides by the sim's kind.
- **Weather.** A forecast that fails to load used to fall back to calm, dry weather, which could
  re-sim a rain game as a clear one. The last sim's weather is kept instead.
- **Admin.** Automation has a News watch row (last check, errors) and the week's changes.
- **Off switch.** `NEWS_WATCH_ENABLED=false`, or `news_watch` in the schedule settings.
- Not covered: a healthy scratch ESPN does not list, and the kit. A kit made before a late re-sim
  shows the earlier sim; make a new one from the game page.

## Player pages (Dec 14)

- `/players` (search) and `/player/<nflverse id>`. Names on the props list, top 10s and box score link there.
- Every publication now carries `player_lines` (`src/player_lines.py`): each market a book has
  priced for each player, at the line most books use, with the sim's chance on each side, the
  best price per side and the edge (no-vig for yardage, vig left in for TDs, as elsewhere).
  A game published before this shows its 5-point plays until its next update.
- Served by `api/public/players` and `api/public/player/<id>` (`public-service.mjs`).

## Team logos (Dec 14)

- No box behind a logo anywhere. The video's cream squares and the primetime cards' light chips are
  gone; on dark looks a thin light outline follows the logo's shape.
- `assets/logos/NYG.png` was a white "ny" on a solid blue square; it is now the blue "ny" on a clear background.
