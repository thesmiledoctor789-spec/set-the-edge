import { getAuth } from "@clerk/express";
import { Router, type IRouter, type Request } from "express";
import { getRankingsBaseline } from "../lib/rankings";
import { parseRankingsQuery } from "../lib/rankingsBaseline";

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
  getBaseline: getRankingsBaseline,
  getAuthenticatedUserId: req => {
    const auth = getAuth(req);
    return (auth?.sessionClaims?.userId as string | undefined) || auth?.userId;
  },
});