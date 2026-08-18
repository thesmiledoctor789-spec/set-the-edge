import { Router, type IRouter } from "express";
import { logger } from "../lib/logger.js";
import { SEASON } from "../lib/playerProps/config.js";
import { getBoard, getEventProps } from "../lib/playerProps/weekly.js";

const router: IRouter = Router();

// GET /api/weekly-odds/board — the weekly sportsbook odds board for the active
// NFL week. Served entirely from cache/DB (the frontend never triggers a
// provider call). Honest status ('live'|'stale'|'unavailable'|'rate_limited'|
// 'error') with a human-readable note.
router.get("/board", async (req, res) => {
  try {
    const season = Number(req.query.season) || SEASON;
    const board = await getBoard(season);
    res.json(board);
  } catch (err) {
    logger.error({ err }, "[weekly-odds] failed to build board");
    res.status(500).json({ error: "Failed to load weekly odds board" });
  }
});

// GET /api/weekly-odds/events/:eventId/props — player props for one event,
// grouped by player + market. Served from cache/DB only.
router.get("/events/:eventId/props", async (req, res) => {
  try {
    const season = Number(req.query.season) || SEASON;
    const props = await getEventProps(req.params.eventId, season);
    if (!props) {
      res.status(404).json({ error: "Event not found or no cached props" });
      return;
    }
    res.json(props);
  } catch (err) {
    logger.error({ err }, "[weekly-odds] failed to build event props");
    res.status(500).json({ error: "Failed to load event props" });
  }
});

export default router;
