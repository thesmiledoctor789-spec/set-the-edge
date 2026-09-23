import { getAuth } from "@clerk/express";
import { Router, type Request, type Response } from "express";
import { RankingSetError, RankingSetsService } from "../lib/rankingSets";

export function createRankingSetsRouter(dependencies: {
  service: Pick<RankingSetsService, "list" | "get" | "create" | "copy" | "update" | "order" | "delete">;
  getAuthenticatedUserId: (req: Request) => string | null | undefined;
}) {
  const router = Router();
  const handle = (run: (owner: string, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    const owner = dependencies.getAuthenticatedUserId(req);
    if (!owner) { res.status(401).json({ error: "Unauthorized" }); return; }
    try { await run(owner, req, res); }
    catch (err) {
      if (err instanceof RankingSetError) { res.status(err.status).json({ error: err.message }); return; }
      req.log?.error({ err }, "Ranking sets unavailable");
      res.status(503).json({ error: "Ranking sets unavailable" });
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