import { getAuth } from "@clerk/express";
import { Router, type IRouter, type Request } from "express";
import { getRankingsBaseline } from "../lib/rankings";
import { parseRankingsQuery } from "../lib/rankingsBaseline";
import { pool } from "@workspace/db";
import { bootstrapRankingMarketIdentities } from "../lib/rankingPlayerCandidates";

export function createRankingsRouter(dependencies: {
  getBaseline: typeof getRankingsBaseline;
  getAuthenticatedUserId: (req: Request) => string | null | undefined;
}): IRouter {
  const router = Router();
  router.get("/baseline", async (req, res): Promise<void> => {
    if (!dependencies.getAuthenticatedUserId(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    let query;
    try {
      query = parseRankingsQuery(req.query);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Invalid rankings query." });
      return;
    }
    try {
      res.json(await dependencies.getBaseline(query));
    } catch (err) {
      req.log?.error({ err }, "Rankings baseline unavailable");
      res.status(503).json({ error: "Rankings baseline unavailable" });
    }
  });
  return router;
}

export default createRankingsRouter({
  getBaseline: async query => {
    // New market players must appear even when the first visitor opens Market
    // Rankings rather than an existing personal set. Do this before baseline
    // reads, never while a ranking-set transaction holds a pool connection.
    const warnings = await bootstrapRankingMarketIdentities(pool);
    const result = await getRankingsBaseline(query);
    return { ...result, warnings: [...result.warnings, ...warnings] };
  },
  getAuthenticatedUserId: req => {
    const auth = getAuth(req);
    return (auth?.sessionClaims?.userId as string | undefined) || auth?.userId;
  },
});