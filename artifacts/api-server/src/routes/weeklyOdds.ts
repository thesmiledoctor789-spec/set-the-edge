import { Router, type IRouter } from "express";
import { logger } from "../lib/logger.js";
import { SEASON } from "../lib/playerProps/config.js";
import { getBoard, getEventProps } from "../lib/playerProps/weekly.js";
import {
  getDiscrepancies,
  WEEKLY_BOOK_KEYS,
  type DiscrepancyCategory,
  type DiscrepancyFilters,
} from "../lib/playerProps/weeklyDiscrepancy.js";

const router: IRouter = Router();

const DISCREPANCY_CATEGORIES = new Set<string>([
  "game",
  "passing",
  "rushing",
  "receiving",
  "other",
]);
const DISCREPANCY_TYPES = new Set<string>(["line", "price"]);
const BOOK_SET = new Set<string>(WEEKLY_BOOK_KEYS);

// GET /api/weekly-odds/board — the weekly sportsbook odds board for the active
// NFL week. Served entirely from cache/DB (the frontend never triggers a
// provider call). Honest status ('live'|'stale'|'unavailable'|'rate_limited'|
// 'error') with a human-readable note.
router.get("/board", async (req, res) => {
  try {
    const season = Number(req.query.season) || SEASON;
    const board = await getBoard(season);
    res.set("Cache-Control", "no-store");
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

// GET /api/weekly-odds/discrepancies — the Sportsbook Discrepancy Engine
// (Milestone 3). Ranks the ACTIVE-week markets where books disagree, using a
// normalized 0-100 score. Served ENTIRELY from cache/DB — this endpoint NEVER
// triggers a provider call and shares the same persisted-freshness status logic
// as /board. All filters + ranking + limit are applied server-side so the
// Top-N is per-filter.
//
// Query params (all optional, invalid values fall back to 'all'/defaults):
//   category = all|game|passing|rushing|receiving|other
//   type     = all|line|price
//   book     = all|draftkings|betmgm|fanduel|bet365
//   limit    = positive integer (default 10, capped server-side)
router.get("/discrepancies", async (req, res) => {
  try {
    const season = Number(req.query.season) || SEASON;

    const rawCategory = String(req.query.category ?? "all");
    const category: "all" | DiscrepancyCategory =
      DISCREPANCY_CATEGORIES.has(rawCategory)
        ? (rawCategory as DiscrepancyCategory)
        : "all";

    const rawType = String(req.query.type ?? "all");
    const type: "all" | "line" | "price" = DISCREPANCY_TYPES.has(rawType)
      ? (rawType as "line" | "price")
      : "all";

    const rawBook = String(req.query.book ?? "all");
    const book: "all" | string = BOOK_SET.has(rawBook) ? rawBook : "all";

    const limitRaw = Number(req.query.limit);
    const filters: DiscrepancyFilters = {
      category,
      type,
      book,
      ...(Number.isFinite(limitRaw) && limitRaw > 0 ? { limit: limitRaw } : {}),
    };

    const result = await getDiscrepancies(filters, season);
    res.json(result);
  } catch (err) {
    logger.error({ err }, "[weekly-odds] failed to build discrepancies");
    res.status(500).json({ error: "Failed to load weekly odds discrepancies" });
  }
});

export default router;
