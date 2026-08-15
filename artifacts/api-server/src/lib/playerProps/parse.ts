// Parse The Odds API player-prop events into flat, normalized prop rows.
// Pure function (no DB / no network) so it is unit-testable.

import { SPORTSBOOKS, normalizeMarketKey, type MarketKey } from "./config.js";
import type { OddsApiEvent } from "./oddsApiProvider.js";

const bookTitleByKey = new Map(SPORTSBOOKS.map((b) => [b.key, b.title]));

export interface RawPropRow {
  rawName: string; // player name exactly as the book listed it
  market: MarketKey;
  sportsbook: string; // display title
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  lastUpdated: Date;
}

/**
 * Flatten provider events into RawPropRow[]. Player props carry the player
 * name in `outcome.description` and Over/Under in `outcome.name`. Rows are
 * keyed by (player, market, book) so over/under merge into one row.
 */
export function parsePropEvents(events: OddsApiEvent[]): RawPropRow[] {
  const rows = new Map<string, RawPropRow>();

  for (const event of events) {
    for (const bookmaker of event.bookmakers ?? []) {
      const sportsbook = bookTitleByKey.get(bookmaker.key);
      if (!sportsbook) continue; // not one of our configured books

      for (const market of bookmaker.markets ?? []) {
        const marketKey = normalizeMarketKey(market.key);
        if (!marketKey) continue;

        for (const outcome of market.outcomes ?? []) {
          if (typeof outcome.point !== "number") continue;
          const sideMatch = /\b(over|under)\b/i.exec(outcome.name);
          if (!sideMatch) continue;
          const side = sideMatch[1].toLowerCase() as "over" | "under";

          // Player name: prefer description; fall back to the outcome name
          // with the Over/Under token stripped.
          const rawName = (
            outcome.description ??
            outcome.name.replace(/\s*\b(over|under)\b.*$/i, "")
          ).trim();
          if (!rawName || /^(over|under)$/i.test(rawName)) continue;

          const key = `${rawName}::${marketKey}::${sportsbook}`;
          const parsed = new Date(
            market.last_update || bookmaker.last_update,
          );
          const lastUpdated = Number.isNaN(parsed.getTime())
            ? new Date()
            : parsed;

          const existing = rows.get(key);
          const row: RawPropRow = existing ?? {
            rawName,
            market: marketKey,
            sportsbook,
            line: outcome.point,
            overOdds: null,
            underOdds: null,
            lastUpdated,
          };
          row.line = outcome.point;
          if (side === "over") row.overOdds = Math.round(outcome.price);
          else row.underOdds = Math.round(outcome.price);
          if (!Number.isNaN(parsed.getTime())) row.lastUpdated = parsed;
          rows.set(key, row);
        }
      }
    }
  }

  return [...rows.values()];
}
