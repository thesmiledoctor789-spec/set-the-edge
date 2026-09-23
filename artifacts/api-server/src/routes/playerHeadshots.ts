import { getAuth } from "@clerk/express";
import { GetPlayerHeadshotsResponse } from "@workspace/api-zod";
import { Router, type IRouter, type Request } from "express";
import { getPlayerHeadshots } from "../lib/headshots";

export function createPlayerHeadshotsRouter(dependencies: {
  getHeadshots: typeof getPlayerHeadshots;
  getAuthenticatedUserId: (req: Request) => string | null | undefined;
}): IRouter {
  const router = Router();
  router.get("/", async (req, res): Promise<void> => {
    if (!dependencies.getAuthenticatedUserId(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    try {
      res.json(GetPlayerHeadshotsResponse.parse(await dependencies.getHeadshots()));
    } catch (err) {
      req.log?.error({ err }, "Player headshots unavailable");
      res.status(503).json({ error: "Player headshots unavailable" });
    }
  });
  return router;
}

export default createPlayerHeadshotsRouter({
  getHeadshots: getPlayerHeadshots,
  getAuthenticatedUserId: req => {
    const auth = getAuth(req);
    return (auth?.sessionClaims?.userId as string | undefined) || auth?.userId;
  },
});
