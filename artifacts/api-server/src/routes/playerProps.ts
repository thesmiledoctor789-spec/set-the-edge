import { Router, type IRouter } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, playerPropLinesTable, playerPropUnmatchedTable } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { SEASON, STALE_AFTER_HOURS } from "../lib/playerProps/config.js";
import {
  computeConsensus,
  deriveSourceMode,
  type BookLine,
} from "../lib/playerProps/consensus.js";
import { getRefreshStatus } from "../lib/playerProps/refresh.js";

const router: IRouter = Router();

// GET /api/player-props?season=2026 — cached lines from the DB, aggregated
// into the fixed public contract (per-player, per-market consensus).
router.get("/", async (req, res) => {
  try {
    const season = Number(req.query.season) || SEASON;

    const rows = await db
      .select({
        playerKey: playerPropLinesTable.playerKey,
        displayName: playerPropLinesTable.displayName,
        position: playerPropLinesTable.position,
        nflTeam: playerPropLinesTable.nflTeam,
        market: playerPropLinesTable.market,
        sportsbook: playerPropLinesTable.sportsbook,
        line: playerPropLinesTable.line,
        overOdds: playerPropLinesTable.overOdds,
        underOdds: playerPropLinesTable.underOdds,
        source: playerPropLinesTable.source,
        lastUpdated: playerPropLinesTable.lastUpdated,
        fetchedAt: playerPropLinesTable.fetchedAt,
      })
      .from(playerPropLinesTable)
      .where(
        and(
          eq(playerPropLinesTable.season, season),
          eq(playerPropLinesTable.scope, "season"),
        ),
      );

    // Real count of provider/upload rows that couldn't be matched to a
    // canonical player this season (never silently zeroed).
    const [{ unmatchedCount }] = await db
      .select({ unmatchedCount: sql<number>`count(*)::int` })
      .from(playerPropUnmatchedTable)
      .where(eq(playerPropUnmatchedTable.season, season));

    // Group: player -> market -> book lines.
    interface PlayerAgg {
      playerKey: string;
      name: string;
      position: string | null;
      nflTeam: string | null;
      markets: Map<string, BookLine[]>;
    }
    const players = new Map<string, PlayerAgg>();
    const allSources = new Set<string>();
    let maxFetched: Date | null = null;

    for (const r of rows) {
      allSources.add(r.source);
      if (!maxFetched || r.fetchedAt > maxFetched) maxFetched = r.fetchedAt;

      let agg = players.get(r.playerKey);
      if (!agg) {
        agg = {
          playerKey: r.playerKey,
          name: r.displayName,
          position: r.position,
          nflTeam: r.nflTeam,
          markets: new Map(),
        };
        players.set(r.playerKey, agg);
      }
      const books = agg.markets.get(r.market) ?? [];
      books.push({
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        lastUpdated: r.lastUpdated.toISOString(),
        source: r.source,
      });
      agg.markets.set(r.market, books);
    }

    const playersOut = [...players.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((agg) => {
        const markets: Record<string, ReturnType<typeof computeConsensus>> = {};
        for (const [market, books] of agg.markets) {
          const sorted = [...books].sort((a, b) =>
            a.sportsbook.localeCompare(b.sportsbook),
          );
          markets[market] = computeConsensus(sorted);
        }
        return {
          playerKey: agg.playerKey,
          name: agg.name,
          position: agg.position,
          nflTeam: agg.nflTeam,
          markets,
        };
      });

    res.json({
      season,
      scope: "season",
      lastUpdated: maxFetched ? maxFetched.toISOString() : null,
      sourceMode: deriveSourceMode(allSources),
      staleAfterHours: STALE_AFTER_HOURS,
      players: playersOut,
      unmatchedCount,
    });
  } catch (err) {
    logger.error({ err }, "[player-props] failed to read player props");
    res.status(500).json({ error: "Failed to load player props" });
  }
});

// GET /api/player-props/status — public minimal status.
router.get("/status", async (_req, res) => {
  try {
    const status = getRefreshStatus();
    res.json({
      lastUpdated: status.lastRefreshSuccess,
      providerAvailable: status.providerAvailable,
      providerNote: status.providerNote,
    });
  } catch (err) {
    logger.error({ err }, "[player-props] failed to read status");
    res.status(500).json({ error: "Failed to load status" });
  }
});

export default router;
