import { Router, type IRouter } from "express";
import { requireAuth, requireAdmin } from "../lib/adminAuth";
import { logger } from "../lib/logger.js";
import { triggerWeeklyRefresh } from "../lib/playerProps/scheduler.js";
import {
  getBoard,
  getWeeklyDiagnostics,
} from "../lib/playerProps/weekly.js";

const router: IRouter = Router();

// All admin weekly-odds routes are gated by verified Clerk email == ADMIN_EMAIL.
router.use(requireAuth, requireAdmin);

// POST /api/admin/weekly-odds/refresh — trigger a weekly board refresh now.
// Routes through the shared refresh mutex so it serializes with BP / SGO-season.
router.post("/refresh", async (_req, res) => {
  try {
    const result = await triggerWeeklyRefresh("admin");
    const board = await getBoard();
    res.set("Cache-Control", "no-store");
    res.json({
      ok: result.committed,
      result,
      board,
      diagnostics: getWeeklyDiagnostics(),
    });
  } catch (err) {
    logger.error({ err }, "[weekly-odds] admin refresh failed");
    res.status(500).json({ error: "Weekly refresh failed" });
  }
});

// GET /api/admin/weekly-odds/diagnostics — weekly acquisition diagnostics:
// per-book/market counts, apiErrors, rate-limit state, backoff, entity budget
// notes, and the detected active week.
router.get("/diagnostics", (_req, res) => {
  try {
    res.json({ diagnostics: getWeeklyDiagnostics() });
  } catch (err) {
    logger.error({ err }, "[weekly-odds] admin diagnostics failed");
    res.status(500).json({ error: "Weekly diagnostics failed" });
  }
});

export default router;
