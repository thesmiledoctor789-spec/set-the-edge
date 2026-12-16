import { Router } from "express";
// Shared implementation also runs as an isolated, credential-filtered process in production.
// @ts-ignore plain JS service uses Node's native modules
import { permit, clientKey, isPublicData, publicResponse, published } from "../public-service.mjs";
// @ts-ignore -- isolated read-only public JS service.
import { mediaResponse } from "../public-media.mjs";

const router = Router();
router.use("/public", (req, res, next) => {
  // Behind the hosting proxy every visitor shares one connection address, so the
  // forwarded address is the visitor (see clientKey).
  if (!permit(clientKey(req))) {
    res.setHeader("Retry-After", "60");
    res.status(429).json({ error: "Too many requests" });
    return;
  }
  next();
});
router.use("/public", (req, res, next) => {
  const pathname = new URL(req.originalUrl, "http://local").pathname;
  if (!isPublicData(pathname)) { next(); return; }
  void publicResponse(req, res, pathname);
});
router.all("/public/replay/:gameId/:digest/:name", async (req, res) => {
  try {
    await mediaResponse(req, res, (await published()).games, new URL(req.originalUrl, "http://local").pathname);
  } catch {
    res.status(503).end();
  }
});
router.use("/public", (_req, res) => { res.status(404).json({ error: "Not found" }); });
export default router;
