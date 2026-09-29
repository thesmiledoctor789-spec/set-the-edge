import { getAuth } from "@clerk/express";
import {
  GetRankingPublicationStatusParams,
  GetRankingPublicationStatusResponse,
  GetRankingPlayerHistoryParams,
  GetRankingPlayerHistoryResponse,
  GetRankingPlayerHistoricalStatsParams,
  GetRankingPlayerHistoricalStatsResponse,
  PublishRankingSetBody,
  PublishRankingSetParams,
  PublishRankingSetResponse,
} from "@workspace/api-zod";
import { Router, type Request, type RequestHandler, type Response } from "express";
import {
  getRankingPublicationStatus,
  getRankingPlayerHistory,
  publishRankingSet,
} from "../lib/rankingHistory";
import {
  getPlayerHistoricalStats,
  HistoricalStatsError,
} from "../lib/historicalStats";
import { RankingSetError, RankingSetsService } from "../lib/rankingSets";
import { requireFeature } from "../middlewares/entitlements";

export function createRankingSetsRouter(dependencies: {
  service: Pick<RankingSetsService, "list" | "get" | "create" | "copy" | "update" | "order" | "delete">;
  getAuthenticatedUserId: (req: Request) => string | null | undefined;
  // Injection keeps route-level tests independent of the billing database.
  requireCustomRankings?: RequestHandler;
  publishRankingSet?: typeof publishRankingSet;
  getRankingPublicationStatus?: typeof getRankingPublicationStatus;
  getRankingPlayerHistory?: typeof getRankingPlayerHistory;
  getPlayerHistoricalStats?: typeof getPlayerHistoricalStats;
}) {
  const router = Router();
  router.use(dependencies.requireCustomRankings ?? requireFeature("customRankings"));
  const handle = (run: (owner: string, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    const owner = dependencies.getAuthenticatedUserId(req);
    if (!owner) { res.status(401).json({ error: "Unauthorized" }); return; }
    try { await run(owner, req, res); }
    catch (err) {
      if (err instanceof RankingSetError || err instanceof HistoricalStatsError) {
        if (err instanceof HistoricalStatsError && err.status >= 500) {
          req.log?.error({ err, playerId: req.params.playerId, rankingSetId: req.params.id }, "ESPN historical statistics failed");
        }
        res.status(err.status).json({ error: err.message }); return;
      }
      req.log?.error({ err }, "Ranking sets unavailable");
      res.status(503).json({ error: req.path.endsWith("/historical-stats")
        ? "Unable to load player statistics right now." : "Ranking sets unavailable" });
    }
  };
  const id = (req: Request) => String(req.params.id);
  const service = dependencies.service;
  router.get("/", handle(async (owner, _req, res) => res.json(await service.list(owner))));
  router.post("/", handle(async (owner, req, res) => res.status(201).json(await service.create(owner, req.body))));
  router.get("/:id", handle(async (owner, req, res) => res.json(await service.get(owner, id(req)))));
  router.patch("/:id", handle(async (owner, req, res) => res.json(await service.update(owner, id(req), req.body))));
  router.post("/:id/copy", handle(async (owner, req, res) => res.status(201).json(await service.copy(owner, id(req), req.body))));
  router.put("/:id/order", handle(async (owner, req, res) => res.json(await service.order(owner, id(req), req.body))));
  router.post("/:id/publish", handle(async (owner, req, res) => {
    const params = PublishRankingSetParams.parse(req.params);
    const rawBody = req.body ?? {};
    const parsedBody = PublishRankingSetBody.safeParse(rawBody);
    if (
      !parsedBody.success
      || rawBody === null
      || typeof rawBody !== "object"
      || Array.isArray(rawBody)
      || Object.keys(rawBody).some(key => key !== "expectedRevision")
      || (parsedBody.data.expectedRevision !== undefined
        && !Number.isSafeInteger(parsedBody.data.expectedRevision))
    ) throw new RankingSetError(400, "Invalid publication request.");
    const body = parsedBody.data;
    const result = await (dependencies.publishRankingSet ?? publishRankingSet)(owner, params.id, body.expectedRevision);
    res.json(PublishRankingSetResponse.parse(result));
  }));
  router.get("/:id/publication-status", handle(async (owner, req, res) => {
    const params = GetRankingPublicationStatusParams.parse(req.params);
    const result = await (dependencies.getRankingPublicationStatus ?? getRankingPublicationStatus)(owner, params.id);
    res.json(GetRankingPublicationStatusResponse.parse(result));
  }));
  router.get("/:id/players/:playerId/history", handle(async (owner, req, res) => {
    const params = GetRankingPlayerHistoryParams.parse(req.params);
    const result = await (dependencies.getRankingPlayerHistory ?? getRankingPlayerHistory)(owner, params.id, params.playerId);
    res.json(GetRankingPlayerHistoryResponse.parse(result));
  }));
  router.get("/:id/players/:playerId/historical-stats", handle(async (owner, req, res) => {
    const params = GetRankingPlayerHistoricalStatsParams.parse(req.params);
    const result = await (dependencies.getPlayerHistoricalStats ?? getPlayerHistoricalStats)(
      owner, params.id, params.playerId,
    );
    res.json(GetRankingPlayerHistoricalStatsResponse.parse(result));
  }));
  router.delete("/:id", handle(async (owner, req, res) => {
    const revision = req.query.expectedRevision;
    if (Object.keys(req.query).some(key => key !== "expectedRevision") || typeof revision !== "string" || !/^[1-9]\d*$/.test(revision)) {
      throw new RankingSetError(400, "expectedRevision query parameter is required.");
    }
    await service.delete(owner, id(req), Number(revision));
    res.status(204).end();
  }));
  return router;
}

export default createRankingSetsRouter({
  service: new RankingSetsService(),
  getAuthenticatedUserId: req => {
    const auth = getAuth(req);
    return (auth?.sessionClaims?.userId as string | undefined) || auth?.userId;
  },
});