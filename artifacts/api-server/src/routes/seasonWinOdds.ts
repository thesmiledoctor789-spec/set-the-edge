import { Router, type IRouter } from "express";
import { asc } from "drizzle-orm";
import { db, seasonWinOddsTable } from "@workspace/db";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();

// GET /api/season-win-odds — cached odds from the database (never hits The
// Odds API directly; the scheduler keeps the cache fresh).
router.get("/", async (_req, res) => {
  try {
    const rows = await db
      .select({
        team: seasonWinOddsTable.team,
        sportsbook: seasonWinOddsTable.sportsbook,
        line: seasonWinOddsTable.line,
        overOdds: seasonWinOddsTable.overOdds,
        underOdds: seasonWinOddsTable.underOdds,
        lastUpdated: seasonWinOddsTable.lastUpdated,
      })
      .from(seasonWinOddsTable)
      .orderBy(asc(seasonWinOddsTable.team), asc(seasonWinOddsTable.sportsbook));

    res.json(
      rows.map((r) => ({
        ...r,
        lastUpdated: r.lastUpdated.toISOString(),
      })),
    );
  } catch (err) {
    logger.error({ err }, "[win-odds] failed to read season win odds");
    res.status(500).json({ error: "Failed to load season win odds" });
  }
});

export default router;
