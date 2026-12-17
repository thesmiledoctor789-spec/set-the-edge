/**
 * Player detail shared by the league pages.
 *
 *   GET /api/players/:providerPlayerId/value-history   market value over time (Sleeper player id)
 */
import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { authenticatedClerkUserId } from "./leagues";

const router: IRouter = Router();

export interface ValuePoint { asOf: string; value: number }

/** One point per day the market list changed, oldest first. */
export function valueHistory(rows: ReadonlyArray<{ as_of: string | null; retrieved_at: Date | string; value: string | number | null }>): ValuePoint[] {
  const byDay = new Map<string, ValuePoint>();
  for (const row of rows) {
    const value = Number(row.value);
    const stamp = new Date(row.as_of ?? row.retrieved_at);
    if (row.value == null || !Number.isFinite(value) || Number.isNaN(stamp.getTime())) continue;
    byDay.set(stamp.toISOString().slice(0, 10), { asOf: stamp.toISOString(), value: Math.round(value) });
  }
  return [...byDay.values()].sort((a, b) => a.asOf.localeCompare(b.asOf));
}

router.get("/:providerPlayerId/value-history", async (req, res): Promise<void> => {
  if (!authenticatedClerkUserId(req)) { res.status(401).json({ error: "Authentication is required", code: "UNAUTHORIZED" }); return; }
  const id = String(req.params.providerPlayerId ?? "").trim();
  if (!id || id.length > 40) { res.status(400).json({ error: "Invalid player", code: "INVALID_REQUEST" }); return; }
  try {
    const result = await pool.query<{ as_of: string | null; retrieved_at: Date; value: string | null }>(
      `SELECT s.values_as_of->>'non_sf_redraft' AS as_of, s.retrieved_at, p.values->>'non_sf_redraft' AS value
         FROM global_market_players p JOIN global_market_snapshots s ON s.id = p.snapshot_id
        WHERE p.provider_player_id = $1 ORDER BY s.retrieved_at`, [id]);
    res.setHeader("Cache-Control", "private, max-age=600");
    res.json({ points: valueHistory(result.rows) });
  } catch (err) {
    logger.error({ err }, "[players] value history failed");
    res.status(503).json({ error: "Value history is unavailable", code: "UNAVAILABLE" });
  }
});

export default router;
