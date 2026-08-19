import { Router, type IRouter } from "express";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  playerPropLinesTable,
  playerPropProviderCoverageTable,
  playerPropUnmatchedTable,
} from "@workspace/db";
import { logger } from "../lib/logger.js";
import {
  SEASON,
  STALE_AFTER_HOURS,
  SPORTSBOOKS,
} from "../lib/playerProps/config.js";
import {
  computeConsensus,
  deriveSourceMode,
  selectSourceTierWithCoverage,
  type BookLine,
  type ProviderMarketCoverage,
} from "../lib/playerProps/consensus.js";
import {
  getRefreshStatus,
  getBookAvailability,
  deriveSeasonSourceLabel,
} from "../lib/playerProps/refresh.js";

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

    const coverageRows = await db
      .select({
        playerKey: playerPropProviderCoverageTable.playerKey,
        market: playerPropProviderCoverageTable.market,
        source: playerPropProviderCoverageTable.source,
        available: playerPropProviderCoverageTable.available,
        snapshotAt: playerPropProviderCoverageTable.snapshotAt,
      })
      .from(playerPropProviderCoverageTable)
      .where(
        and(
          eq(playerPropProviderCoverageTable.season, season),
          eq(playerPropProviderCoverageTable.scope, "season"),
          eq(playerPropProviderCoverageTable.source, "bettingpros"),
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
    const coverageByPlayerMarket = new Map<string, ProviderMarketCoverage>();
    let maxResponseUpdated: Date | null = null;

    for (const coverage of coverageRows) {
      coverageByPlayerMarket.set(`${coverage.playerKey}|${coverage.market}`, {
        source: coverage.source,
        available: coverage.available,
        snapshotAt: coverage.snapshotAt.toISOString(),
      });
      if (
        !maxResponseUpdated ||
        coverage.snapshotAt.getTime() > maxResponseUpdated.getTime()
      ) {
        maxResponseUpdated = coverage.snapshotAt;
      }
    }

    for (const r of rows) {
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

    // Aggregate the source tiers ACTUALLY used per player+market (i.e. the
    // books that survive selectSourceTier inside computeConsensus). Discarded
    // lower-tier residue (stale seed/admin rows in a live market) must NOT make
    // a wholly-live response report 'mixed'.
    const effectiveSources = new Set<string>();

    const playersOut = [...players.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((agg) => {
        const markets: Record<string, ReturnType<typeof computeConsensus>> = {};
        for (const [market, books] of agg.markets) {
          const sorted = [...books].sort((a, b) =>
            a.sportsbook.localeCompare(b.sportsbook),
          );
          const selected = selectSourceTierWithCoverage(
            sorted,
            coverageByPlayerMarket.get(`${agg.playerKey}|${market}`),
          );
          if (selected.books.length === 0) continue;
          const consensus = computeConsensus(selected.books);
          for (const b of consensus.books) effectiveSources.add(b.source);
          for (const b of consensus.books) {
            const updated = new Date(b.lastUpdated);
            if (
              !Number.isNaN(updated.getTime()) &&
              (!maxResponseUpdated ||
                updated.getTime() > maxResponseUpdated.getTime())
            ) {
              maxResponseUpdated = updated;
            }
          }
          markets[market] = consensus;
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
      lastUpdated: maxResponseUpdated
        ? maxResponseUpdated.toISOString()
        : null,
      sourceMode: deriveSourceMode(effectiveSources),
      staleAfterHours: STALE_AFTER_HOURS,
      players: playersOut,
      unmatchedCount,
    });
  } catch (err) {
    logger.error({ err }, "[player-props] failed to read player props");
    res.status(500).json({ error: "Failed to load player props" });
  }
});

// GET /api/player-props/status — public status: overall provider availability
// plus the registered sportsbook list and per-book availability so the UI can
// show, e.g., "FanDuel — unavailable until markets appear".
router.get("/status", async (req, res) => {
  try {
    const season = Number(req.query.season) || SEASON;
    const status = getRefreshStatus();
    const books = await getBookAvailability(season);
    res.json({
      // SGO live-provider status (unchanged contract).
      providerName: status.providerName,
      lastUpdated: status.lastRefreshSuccess,
      lastRefreshAttempt: status.lastRefreshAttempt,
      providerAvailable: status.providerAvailable,
      providerNote: status.providerNote,
      // Top-level season-long source label for the market-data strip.
      seasonSourceLabel: deriveSeasonSourceLabel(books),
      // Registered sportsbooks (always shown, even when unavailable).
      registeredBooks: SPORTSBOOKS.map((b) => ({ key: b.key, title: b.title })),
      // Each book carries seasonSource + seasonSourceIsLive for the UI.
      books,
    });
  } catch (err) {
    logger.error({ err }, "[player-props] failed to read status");
    res.status(500).json({ error: "Failed to load status" });
  }
});

export default router;
