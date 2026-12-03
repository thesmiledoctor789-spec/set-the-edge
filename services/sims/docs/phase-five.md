# Phase five: historical early lines and market movement

## Historical coverage, cost, and approval

Official docs: https://the-odds-api.com/liveapi/guides/v4/#get-historical-odds

The whole-board historical endpoint starts **2020-06-06**, so the first NFL
regular season eligible here is 2020. Snapshots were every 10 minutes initially
and every 5 minutes from September 2022. Individual book/market coverage varies.
Historical access requires a paid plan.

Cost is 10 credits per market per region: **20 per call** for US spreads and
totals. There are no per-game requests, extra regions, or retries. Runtime
reads `ODDS_API_KEY`; credentials, URLs containing credentials, response bodies,
and raw HTTP errors are not printed.

```bash
python -m src.odds_history
```

This prints and saves the remaining plan and estimated credit cost, with
**no paid request**. Execution requires explicit approval:

```bash
python -m src.odds_history --confirm-credits 4560
```

The approved amount must cover the displayed pending plan. This is an explicit
CLI spending authorization, not an automatic default. Obtain user approval
before an agent invokes it. On 2026-10-26 the full plan contained 228 calls:
2020: 34; 2021–2025: 36 each; 2026 weeks 1–7: 14, totaling 4,560 credits.
Future snapshot dates are never requested. Weeks 1–2 are collected even though
the unchanged game-model eligibility rule evaluates weeks 3 onward.

Each regular-season week requests Tuesday noon and Friday noon in
`America/New_York`, including daylight-saving conversion. The API's returned
snapshot must be equal to or before the requested time and at most
`HISTORICAL_MAX_SNAPSHOT_LAG_MINUTES = 15` minutes older.

The **returned historical observation time**, not today's retrieval time,
is stored in `pull_timestamp`. Today's retrieval time, requested cutoff,
season/week/stage, credits charged, remaining balance, book/match counts and
unmatched messages are in `data/odds/historical_pulls.jsonl`.

The raw quote schema is exactly the live schema, stored append-only at
`data/odds/historical_snapshots.parquet`. The same strict team/time matcher is
used; unmatched quotes remain unassigned. No re-fetch is needed to evaluate
or report existing snapshots.

## Quota protection and resume

The runner prioritizes 2023–2026, newest season first, both snapshots per week,
then earlier seasons. Before each request, it reserves the expected 20-credit
cost plus `HISTORICAL_MIN_REQUESTS_REMAINING = 10`. Live and historical pulls
share quota history and a lock; no concurrent pull can ignore a newly recorded
historical balance.

Successful snapshots, including empty boards, are skipped on resume.
Deterministic pull IDs recover saved nonempty parquet rows after a crash
between parquet and ledger writes without another paid call. Recovery with
unknown quota stops conservatively; a manually authorized live quota recheck
can establish a fresh balance before continuing.

The ledger is authoritative for cumulative credit accounting. It records
response headers even for HTTP errors or invalid response timestamps, then
stops without retrying. Missing headers are explicitly unknown, not reported
as zero consumption. A missing parquet referenced by successful ledger rows
is an error, not an invitation to silently pay to recreate it.

## Model information at each cutoff

`qb_mode="pre_week"` uses the most-dropbacks QB from the latest earlier game,
including for completed historical games. It ignores actual target-game
starters and rejects present-day overrides. `actual_starter` retains the old
actual-starter treatment for completed games and is labeled a **hindsight/oracle
comparison**, not an implementable Tuesday strategy.

Both modes fit separate models by forecast season, using only earlier-season
training games and strictly pre-week team/QB snapshots. No target-week play or
outcome is used as a predictor.

Early-line evaluation also removes kickoff temperature/wind and replaces the
realized `open`/`closed` retractable-roof decision with an unspecified retractable
category. Those observations are not archived Tuesday/Friday forecasts.
The masks apply consistently to training and test features in both QB modes.
The ordinary phase-four/closing-line backtest is unchanged.

Delayed games break the assumption that every previous-week game is complete
by Tuesday. A conservative prior-game kickoff-plus-six-hours availability
check flags a comparison if prior-week information could still be unavailable.
EARLY exclusions include 2020 weeks 6, 13 and 14, and 2021 week 16.
MIDWEEK has its own cutoff check, so it is not automatically excluded when
the prior game finished after Tuesday but before Friday.

There are no archived PBP publication/revision timestamps in the source cache.
The audit establishes game-time availability, not proof that every later data
correction was published before the historical cutoff.

## Quote selection and exclusions

Each game uses only its own season/week's explicitly requested EARLY or
MIDWEEK pull, identified by pull ID. The whole board may include games from
later weeks or hypothetical postseason matchups; those do not substitute for
the intended week's observation. Consensus is the median across books.

Home spread handicaps are negated to match the model convention: positive line
means home favored. Thursday/already-started games have **no Friday line**.
At-kickoff and later observations are excluded. Missing/unmatched lines remain
N/A, never substituted with a closing or live line.

MAE comparisons use common finite samples for model, historical line, closing
line and actual. ATS/O/U records need the early line and actual score but not
a closing quote. Movement and simulated CLV need model, snapshot and close.

## Evaluation and interpretation

```bash
python -m src.backtest_early
```

This makes **no Odds API request**. It saves per-season, all-available and
2023–2026 headline results for both QB modes. Earlier seasons are shown but
are not the headline holdout because they were used for earlier tuning.

- Margin/total MAE: model versus historical consensus versus nflverse close.
- EARLY ATS/O/U: all games and `[0,1)`, `[1,2)`, `[2,3)`, `[3,5)`, `[5,+inf)`
  disagreement buckets. Wins/losses exclude pushes/no-picks from percentages.
  Every win percentage includes a 95% Wilson interval.
- Movement: correlation and OLS with intercept of
  `(close - snapshot)` on `(model - snapshot)`, separately EARLY/MIDWEEK.
  Both p-values, slope SE and 95% CI are saved.
- Simulated CLV: `sign(model - snapshot) * (close - snapshot)` when absolute
  disagreement is **strictly above** 1, 2 or 3 points, configurable.
  Counts and mean points include unchanged lines as zero CLV.

A significant positive movement relationship supports predicted market
movement in this sample, not profitable ATS/OU outcomes. Results are unadjusted
game-level statistics; repeated teams, multiple tests, retrospective research
and book availability limit interpretation. The actual-starter comparison has
additional hindsight information and cannot establish a tradable Tuesday edge.
Simulated CLV is a comparison to nflverse's near-closing line, not realized
execution at a sportsbook, ROI, or a causal estimate.

### Output files in `data/processed/`

| File | Contents |
|---|---|
| `historical_backfill_plan.csv` | Requested season/week/cutoff, fairness flags and estimated cost |
| `historical_backfill_run.json` | Spending/status of last invocation and cumulative ledger credits |
| `early_model_predictions.csv` | Both modes, QB assumptions, OOF forecasts and training cutoff |
| `historical_game_lines.csv` | Target-week EARLY/MIDWEEK consensus and observation timestamps |
| `historical_unmatched.csv` | Every unmatched event/pull, books and target-week candidate audit; raw quotes stay unchanged |
| `backtest_early_coverage.csv` | Saved/missing weeks and line counts, including started/unsafe games |
| `backtest_early_gaps.csv` | Missing markets and excluded game/cutoff combinations |
| `backtest_early_games.csv` | Joined forecast/line/score audit table |
| `early_mae.csv` | Matched MAE by target, mode, season and scope |
| `early_records.csv` | ATS/O/U records, disagreement buckets and Wilson intervals |
| `line_movement.csv` | EARLY/MIDWEEK correlations and regression results |
| `simulated_clv.csv` | Threshold-specific counts, mean CLV and movement rates |

## First and last prediction-log records

`python -m src.grade_log` retains and grades every logged row, then reports:

1. **Official:** the first appended row for each game.
2. **Separate comparison:** the latest timestamped valid pre-kickoff row.

The two views are never combined into one betting record. A retrospective or
unknown-time first row is excluded, not replaced by a later favorable row.
For rescheduled games, the grader checks final schedule kickoff timing in a
transient reporting field; original forecast timestamps/kickoff values remain
verbatim. No rows are deleted, reordered in storage, or promoted after results.
