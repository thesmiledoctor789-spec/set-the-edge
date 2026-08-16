---
name: Vegas Value architecture
description: Design decisions for the Vegas Value props→projection→ADP-comparison tool
---

- Season-long NFL player props are NOT offered by The Odds API (Aug 2026; season market keys → INVALID_MARKET; per-event props are per-game only). Pipeline mirrors the win-totals pattern: auto-discovery, graceful skip with honest providerNote, seed + admin CSV upload as data sources until live markets appear. UI shows a "Sample lines" badge when sourceMode==='seed' and suppresses the stale warning for seed data.
- **Stat-level fallback is a hard rule:** a Vegas projection stat is either sportsbook consensus or a genuinely-present selected-platform stat; missing stats are 'unavailable' (undefined), never zero-filled. Players with zero prop markets are EXCLUDED from Vegas rankings/disagreements (player-level fallback prohibited). Adapters must only set fields the feed actually returned (present 0 is a real zero).
- **Why:** zero-filling and player-level fallback silently corrupt VOR rankings and disagreement output — the review failed on exactly this.
- Direction convention (post-beta fix): difference = platformPositionRank − vegasPositionRank; POSITIVE = Vegas ranks higher = value, negative = overpriced.
- Displayed Vegas Rank is a PURE fantasy-points sort (overall + positional); VOR/replacement is a separate "draft value" metric used only by the premium Draft Profile. Never let VOR order the Player Browser.
- Platform ADP positional ranks must be computed over the FULL platform dataset — filtering the ADP pool to Vegas-ranked players compresses the order and produces spurious 0 diffs.
- No DraftIQu ADP exists; platforms are Sleeper/ESPN/Yahoo(unavailable). Missing ADP renders "Unavailable", never 0.
- Consensus uses one source tier per player+market: odds_api > admin_upload (workbook) > seed — never blended. Registered books: DraftKings, BetMGM, bet365, FanDuel (FanDuel shown unavailable until markets appear). Profile CSV export header (rank,name,position,team,…) is verified against redraft's parseRankingsCsv for clean import.
- Redraft engines are app-local (not shared libs); vegas-value carries adapted copies of scoring/market-sync code.
