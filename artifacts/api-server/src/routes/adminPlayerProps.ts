import { Router, type IRouter } from "express";
import express from "express";
import { requireAuth, requireAdmin } from "../lib/adminAuth";
import { logger } from "../lib/logger.js";
import { SEASON } from "../lib/playerProps/config.js";
import { parseCsvUpload } from "../lib/playerProps/csvUpload.js";
import {
  buildAdminInsertRows,
  getBettingProsDiagnostics,
  getRefreshDiagnostics,
  getRefreshStatus,
  recordUnmatched,
  upsertLines,
} from "../lib/playerProps/refresh.js";
import {
  triggerBettingProsRefresh,
  triggerRefresh,
} from "../lib/playerProps/scheduler.js";

const router: IRouter = Router();

// All admin player-props routes are gated by verified Clerk email == ADMIN_EMAIL.
router.use(requireAuth, requireAdmin);

// POST /api/admin/player-props/refresh — trigger a live refresh now.
router.post("/refresh", async (_req, res) => {
  try {
    await triggerRefresh("admin");
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[player-props] admin refresh failed");
    res.status(500).json({ error: "Refresh failed" });
  }
});

// POST /api/admin/player-props/refresh-bettingpros — trigger a BettingPros
// aggregator refresh now (admin-gated; shares the in-flight guard).
router.post("/refresh-bettingpros", async (_req, res) => {
  try {
    await triggerBettingProsRefresh("admin");
    res.json({ ok: true, diagnostics: getBettingProsDiagnostics() });
  } catch (err) {
    logger.error({ err }, "[player-props] admin BettingPros refresh failed");
    res.status(500).json({ error: "BettingPros refresh failed" });
  }
});

// GET /api/admin/player-props/diagnostics — SportsGameOdds acquisition
// diagnostics (last refresh objects/accepted/rejected, players matched/
// unmatched, markets/books, API errors, rate-limit + budget warning) PLUS a
// BettingPros aggregator section (last attempt/success, rows fetched/accepted,
// players matched/unmatched, sportsbooks/markets found, validation failures,
// API errors, dataset age).
router.get("/diagnostics", (_req, res) => {
  try {
    res.json({
      status: getRefreshStatus(),
      diagnostics: getRefreshDiagnostics(),
      bettingpros: getBettingProsDiagnostics(),
    });
  } catch (err) {
    logger.error({ err }, "[player-props] admin diagnostics failed");
    res.status(500).json({ error: "Diagnostics failed" });
  }
});

// POST /api/admin/player-props/upload — CSV body:
//   name,team,position,market,sportsbook,line,over_odds,under_odds
// Rejects bad rows with itemized errors; inserts good rows (source=admin_upload).
router.post(
  "/upload",
  express.text({ type: ["text/csv", "text/plain"], limit: "2mb" }),
  async (req, res) => {
    try {
      const body = typeof req.body === "string" ? req.body : "";
      if (!body.trim()) {
        res.status(400).json({ error: "Empty CSV body" });
        return;
      }

      const uploadedAt = new Date();
      const { rows, errors } = parseCsvUpload(body, uploadedAt);

      let inserted = 0;
      let unmatched: {
        rawName: string;
        sportsbook: string;
        market: string;
        reason: string;
      }[] = [];
      if (rows.length > 0) {
        // Admin rows carry explicit team/position hints; match with them and
        // key/store unmatched rows by those hints. Unmatched rows are both
        // persisted to player_prop_unmatched and reported in the response so
        // they are never silently dropped.
        const built = buildAdminInsertRows(rows);
        await upsertLines(built.lines);
        await recordUnmatched(built.unmatched);
        inserted = built.lines.length;
        unmatched = built.unmatched.map((u) => ({
          rawName: u.rawName,
          sportsbook: u.sportsbook,
          market: u.market,
          reason: u.reason,
        }));
      }

      res.status(errors.length > 0 && inserted === 0 ? 400 : 200).json({
        season: SEASON,
        inserted,
        rejected: errors.length,
        errors,
        unmatchedCount: unmatched.length,
        unmatched,
      });
    } catch (err) {
      logger.error({ err }, "[player-props] admin CSV upload failed");
      res.status(500).json({ error: "Upload failed" });
    }
  },
);

export default router;
