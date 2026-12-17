/**
 * Standalone trade calculator.
 *
 *   GET  /api/trade-calculator/players   values for a league setup (query: scoring, teams, qb, rb, wr, te, flex, superflex, bench, tePremium)
 *   POST /api/trade-calculator/evaluate  { settings, aReceives, bReceives }
 *
 * Both accept rankingSetId to price by the signed-in user's own rankings (premium).
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { authenticatedClerkUserId } from "./leagues";
import { logger } from "../lib/logger.js";
import { CalculatorError, evaluateOnBoard, getCalculatorBoard, parseCalculatorSettings, rankingOrderFor } from "../lib/valuation/calculator";

const router: IRouter = Router();
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 24) : []);

function handle(work: (userId: string, req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = authenticatedClerkUserId(req);
    if (!userId) { res.status(401).json({ error: "Authentication is required", code: "UNAUTHORIZED" }); return; }
    try {
      res.json(await work(userId, req));
    } catch (err) {
      if (err instanceof CalculatorError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
      logger.error({ err }, "[trade-calculator] failed");
      res.status(503).json({ error: "Trade calculator is unavailable", code: "UNAVAILABLE" });
    }
  };
}

router.get("/players", handle(async (userId, req) =>
  getCalculatorBoard(parseCalculatorSettings(req.query as Record<string, unknown>), await rankingOrderFor(userId, req.query.rankingSetId))));

router.post("/evaluate", handle(async (userId, req) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const board = await getCalculatorBoard(parseCalculatorSettings(body.settings as Record<string, unknown>), await rankingOrderFor(userId, body.rankingSetId));
  return evaluateOnBoard(board, strings(body.aReceives), strings(body.bReceives));
}));

export default router;
