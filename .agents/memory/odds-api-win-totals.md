---
name: The Odds API season win totals
description: Availability of NFL season win-total futures on The Odds API and how our pipeline handles it
---

As of July 2026, The Odds API (v4) does NOT offer NFL season win totals — the only NFL futures sport key is `americanfootball_nfl_super_bowl_winner` (verified live via `/v4/sports?all=true`). Featured markets are only h2h/spreads/totals/outrights.

**Why:** Futures sport keys are seasonal and appear/disappear; the win-odds refresh pipeline auto-discovers a key matching /win total/ under `americanfootball_nfl*` each run and skips gracefully (keeping cached DB rows) when none exists.

**How to apply:** If win-total odds show "Odds unavailable", check api-server logs for `[win-odds]` — likely the market simply isn't offered yet, not a bug. `ODDS_API_SPORT_KEY` env var overrides discovery once the key appears. Sportsbook list is duplicated in api-server winOdds/config.ts and record-predictor use-win-odds.ts — adding a book needs both edits.
