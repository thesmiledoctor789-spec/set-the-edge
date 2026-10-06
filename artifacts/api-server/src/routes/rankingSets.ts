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
  ListRankingSetPublicationsParams,
  ListRankingSetPublicationsResponse,
  GetRankingSetPublicationParams,
  GetRankingSetPublicationResponse,
  RestoreRankingSetPublicationBody,
  RestoreRankingSetPublicationParams,
  RestoreRankingSetPublicationResponse,
  SearchRankingPlayerCandidatesQueryParams,
  SearchRankingPlayerCandidatesResponse,
  AddRankingSetPlayerBody,
  AddRankingSetPlayerResponse,
} from "@workspace/api-zod";
import { Router, type Request, type RequestHandler, type Response } from "express";
import {
  getRankingPublicationStatus,
  getRankingPlayerHistory,
  publishRankingSet,
  listRankingSetPublications,
  getRankingSetPublication,
} from "../lib/rankingHistory";
import {
  getPlayerHistoricalStats,
  HistoricalStatsError,
} from "../lib/historicalStats";
import { RankingSetError, RankingSetsService, rankingSetBody } from "../lib/rankingSets";
import { requireFeature } from "../middlewares/entitlements";

export function createRankingSetsRouter(dependencies: {
  service: Pick<RankingSetsService, "list" | "get" | "create" | "copy" | "update" | "order" | "delete">
    & Partial<Pick<RankingSetsService, "restore" | "candidates" | "addPlayer">>;
  getAuthenticatedUserId: (req: Request) => string | null | undefined;
  // Injection keeps route-level tests independent of the billing database.
  requireCustomRankings?: RequestHandler;
  publishRankingSet?: typeof publishRankingSet;
  getRankingPublicationStatus?: typeof getRankingPublicationStatus;
  getRankingPlayerHistory?: typeof getRankingPlayerHistory;
  getPlayerHistoricalStats?: typeof getPlayerHistoricalStats;
  listRankingSetPublications?: typeof listRankingSetPublications;
  getRankingSetPublication?: typeof getRankingSetPublication;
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
  router.get("/:id/publications", handle(async (owner, req, res) => {
    const params = ListRankingSetPublicationsParams.parse(req.params);
    const result = await (dependencies.listRankingSetPublications ?? listRankingSetPublications)(owner, params.id);
    res.json(ListRankingSetPublicationsResponse.parse(result));
  }));
  router.get("/:id/publications/:snapshotId", handle(async (owner, req, res) => {
    const params = GetRankingSetPublicationParams.parse(req.params);
    const result = await (dependencies.getRankingSetPublication ?? getRankingSetPublication)(owner, params.id, params.snapshotId);
    res.json(GetRankingSetPublicationResponse.parse(result));
  }));
  router.post("/:id/publications/:snapshotId/restore", handle(async (owner, req, res) => {
    const params = RestoreRankingSetPublicationParams.parse(req.params);
    const body = RestoreRankingSetPublicationBody.safeParse(rankingSetBody(req.body, ["expectedRevision"]));
    if (!body.success || !Number.isSafeInteger(body.data.expectedRevision)) throw new RankingSetError(400, "Invalid restore request.");
    // Service enforces unknown-field rejection; pass the original object.
    const result = await service.restore!(owner, params.id, params.snapshotId, req.body);
    res.json(RestoreRankingSetPublicationResponse.parse({
      ...result, set: { ...result.set, createdAt: new Date(result.set.createdAt), updatedAt: new Date(result.set.updatedAt) },
    }));
  }));
  router.get("/:id/player-candidates", handle(async (owner, req, res) => {
    const query = SearchRankingPlayerCandidatesQueryParams.safeParse(rankingSetBody(req.query, ["name", "position"]));
    if (!query.success) throw new RankingSetError(400, "A full player name and QB, RB, WR or TE position are required.");
    const result = await service.candidates!(owner, id(req), req.query);
    res.json(SearchRankingPlayerCandidatesResponse.parse(result));
  }));
  router.post("/:id/players", handle(async (owner, req, res) => {
    const body = AddRankingSetPlayerBody.safeParse(rankingSetBody(req.body, ["expectedRevision", "canonicalPlayerId"]));
    if (!body.success || !Number.isSafeInteger(body.data.expectedRevision)) throw new RankingSetError(400, "A confirmed canonical player ID and expected revision are required.");
    const result = await service.addPlayer!(owner, id(req), req.body);
    res.json(AddRankingSetPlayerResponse.parse({
      ...result, set: { ...result.set, createdAt: new Date(result.set.createdAt), updatedAt: new Date(result.set.updatedAt) },
    }));
  }));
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