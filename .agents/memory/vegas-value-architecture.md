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
- Consensus uses one source tier per player+market: sportsgameodds > odds_api > admin_upload (workbook) > seed — never blended.
- Production live provider is SportsGameOdds (SPORTSGAMEODDS_API_KEY, X-Api-Key header). Free "amateur" tier: 10 req/min and 2,500 ENTITIES/MONTH — every returned object counts, so polling must stay daily with tiny limits; frequent polling is impossible on this tier.
- SGO structure: oddID = statID-entityID-periodID-betTypeID-sideID; byBookmaker per book (odds, overUnder, lastUpdatedAt); event type ∈ match|prop|tournament. As of Aug 2026 ALL SGO NFL player props are game-scoped ('reg' exists only for team ml3way) — no season-long player props on this tier; pipeline probes daily and auto-ingests when they appear.
- Current season data (Aug 2026) is a one-time BettingPros import at the admin_upload tier (525 rows, DK/BetMGM/bet365; FanDuel + interceptions genuinely absent on BettingPros). BettingPros exposes a clean JSON API (api.bettingpros.com/v3/offers, public browser key, limit must be ≤5/page); player-futures markets carry period:"season" so season/weekly separation is structural. Re-run pattern: scripts/import-bettingpros-props.ts (bundle with esbuild, externalize pg/drizzle/pino).
- Season safety rules (review-mandated): season-period ALLOWLIST (never denylist — unknown provider periodIDs must be rejected), and every event needs a verified 2026 discriminator (season field or startsAt window) before rows are stamped with the season. Fetch failures must be diagnosed distinctly from "no markets". Profile CSV export header (rank,name,position,team,…) is verified against redraft's parseRankingsCsv for clean import.
- Redraft engines are app-local (not shared libs); vegas-value carries adapted copies of scoring/market-sync code.
