// Fetches NFL season win-total odds from The Odds API, parses each
// sportsbook's line/over/under, and upserts into the season_win_odds table.

import { sql } from "drizzle-orm";
import { db, seasonWinOddsTable, type InsertSeasonWinOdds } from "@workspace/db";
import { logger } from "../logger.js";
import { SPORTSBOOKS } from "./config.js";
import {
  discoverWinTotalsSportKey,
  fetchWinTotalOdds,
  type OddsApiEvent,
} from "./oddsApiClient.js";

const bookTitleByKey = new Map(SPORTSBOOKS.map((b) => [b.key, b.title]));

/**
 * Parse The Odds API events into flat rows. Futures market shapes vary, so
 * two shapes are supported:
 *  1. One event per team (home_team is the team) with Over/Under outcomes.
 *  2. A single event whose outcomes carry the team name in `description`
 *     (or "Team Name Over"-style outcome names).
 */
export function parseEvents(events: OddsApiEvent[]): InsertSeasonWinOdds[] {
  const rows = new Map<string, InsertSeasonWinOdds>();

  for (const event of events) {
    for (const bookmaker of event.bookmakers ?? []) {
      const sportsbook = bookTitleByKey.get(bookmaker.key);
      if (!sportsbook) continue; // not one of our configured books

      for (const market of bookmaker.markets ?? []) {
        for (const outcome of market.outcomes ?? []) {
          const overUnderMatch = /\b(over|under)\b/i.exec(
            `${outcome.name} ${outcome.description ?? ""}`,
          );
          if (!overUnderMatch || typeof outcome.point !== "number") continue;
          const side = overUnderMatch[1].toLowerCase() as "over" | "under";

          // Team name: prefer the per-team event shape, then description,
          // then an outcome name like "Kansas City Chiefs Over".
          const team =
            event.home_team ||
            (outcome.description && !/^(over|under)$/i.test(outcome.description)
              ? outcome.description
              : outcome.name.replace(/\s*\b(over|under)\b.*$/i, "").trim());
          if (!team || /^(over|under)$/i.test(team)) continue;

          const key = `${team}::${sportsbook}`;
          const existing = rows.get(key);
          const parsed = new Date(market.last_update || bookmaker.last_update);
          // Guard against malformed provider timestamps: never let an
          // Invalid Date reach the DB payload.
          const lastUpdated = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
          const row: InsertSeasonWinOdds = existing ?? {
            team,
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

async function upsertRows(rows: InsertSeasonWinOdds[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(seasonWinOddsTable)
    .values(rows)
    .onConflictDoUpdate({
      target: [seasonWinOddsTable.team, seasonWinOddsTable.sportsbook],
      set: {
        line: sql`excluded.line`,
        overOdds: sql`excluded.over_odds`,
        underOdds: sql`excluded.under_odds`,
        lastUpdated: sql`excluded.last_updated`,
        fetchedAt: sql`now()`,
      },
    });
}

/**
 * If the table is empty and the live provider has no data yet, seed it with
 * the manually compiled 7/26 lines so every environment (including a fresh
 * production database) shows real odds. Live refreshes overwrite these rows.
 */
export async function seedIfEmpty(): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(seasonWinOddsTable);
  if (count > 0) return 0;
  const { SEED_ODDS, SEED_TAKEN_AT } = await import("./seedData.js");
  const rows: InsertSeasonWinOdds[] = SEED_ODDS.map((r) => ({
    ...r,
    lastUpdated: SEED_TAKEN_AT,
  }));
  await upsertRows(rows);
  logger.info({ rows: rows.length }, "[win-odds] seeded empty table with compiled 7/26 lines");
  return rows.length;
}

/**
 * One full refresh cycle: discover the sport key, fetch odds, parse, upsert.
 * Throws on failure (callers decide whether to log-and-continue).
 */
export async function refreshSeasonWinOdds(): Promise<{ rows: number }> {
  const sportKey = await discoverWinTotalsSportKey();
  if (!sportKey) return { rows: 0 }; // market not offered right now; keep cache as-is
  const events = await fetchWinTotalOdds(sportKey);
  const rows = parseEvents(events);
  if (rows.length === 0) {
    logger.warn({ sportKey, events: events.length }, "[win-odds] refresh parsed 0 rows");
    return { rows: 0 };
  }
  await upsertRows(rows);
  logger.info({ sportKey, rows: rows.length }, "[win-odds] refresh complete");
  return { rows: rows.length };
}
