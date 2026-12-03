import { Router } from "express";
// Shared implementation also runs as an isolated, credential-filtered process in production.
// @ts-ignore plain JS service uses Node's native modules
import { permit, publicResponse, published } from "../public-service.mjs";
// @ts-ignore -- isolated read-only public JS service.
import { mediaResponse } from "../public-media.mjs";

const router = Router();
router.use("/public", (req, res, next) => {
  // Do not trust arbitrary X-Forwarded-For; rate limit by transport peer in preview.
  if (!permit(req.socket.remoteAddress)) {
    res.setHeader("Retry-After", "60");
    res.status(429).json({ error: "Too many requests" });
    return;
  }
  next();
});
router.all("/public/ledger", publicResponse);
router.all("/public/replay/:gameId/:digest/:name", async (req, res) => {
  try {
    await mediaResponse(req, res, (await published()).games, new URL(req.originalUrl, "http://local").pathname);
  } catch {
    res.status(503).end();
  }
});
router.use("/public", (_req, res) => { res.status(404).json({ error: "Not found" }); });
export default router;
