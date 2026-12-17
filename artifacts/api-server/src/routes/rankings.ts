import { getAuth } from "@clerk/express";
import { Router, type IRouter, type Request } from "express";
import { getRankingsBaseline } from "../lib/rankings";
import { parseRankingsQuery } from "../lib/rankingsBaseline";
import { pool } from "@workspace/db";
import { bootstrapRankingMarketIdentities } from "../lib/rankingPlayerCandidates";

/** Number of players shown to signed-out visitors. */
export const PUBLIC_PREVIEW_LIMIT = 25;
/** How long one built baseline is shared between signed-in requests. */
const BASELINE_TTL_MS = 60_000;
const PUBLIC_PREVIEW_TTL_MS = 10 * 60 * 1000;

export interface PublicRankingsPreview {
  status: string;
  sourceAsOf: string | null;
  limit: number;
  totalPlayers: number;
  players: { rank: number; playerName: string; position: string; team: string | null }[];
}

/**
 * Shape the full baseline into the public preview: the first few players in
 * market order, names/positions/teams only. Market values and internal ids
 * are deliberately left out of the anonymous response.
 */
export function toPublicRankingsPreview(
  baseline: Awaited<ReturnType<typeof getRankingsBaseline>>,
  limit = PUBLIC_PREVIEW_LIMIT,
): PublicRankingsPreview {
  const players = Array.isArray((baseline as any)?.players) ? (baseline as any).players : [];
  return {
    status: String((baseline as any)?.status ?? "NOT_READY"),
    sourceAsOf: (baseline as any)?.baseline?.sourceAsOf ?? null,
    limit,
    totalPlayers: players.length,
    players: players.slice(0, limit).map((player: any) => ({
      rank: player.rank,
      playerName: player.playerName,
      position: player.position,
      team: player.team ?? null,
    })),
  };
}

/** Set PUBLIC_RANKINGS_PREVIEW=off to disable the signed-out preview. */
export function publicPreviewEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.PUBLIC_RANKINGS_PREVIEW ?? "").trim().toLowerCase();
  return value !== "off" && value !== "false" && value !== "0";
}

/** Share one read across anonymous visitors instead of querying per request. */
export function cachedPublicPreview(
  load: () => Promise<PublicRankingsPreview>,
  ttlMs = PUBLIC_PREVIEW_TTL_MS,
  now: () => number = Date.now,
): () => Promise<PublicRankingsPreview> {
  let cached: { value: PublicRankingsPreview; expires: number } | null = null;
  let pending: Promise<PublicRankingsPreview> | null = null;
  return async () => {
    if (cached && cached.expires > now()) return cached.value;
    if (!pending) {
      pending = load()
        .then(value => {
          // Do not pin a not-ready board for the full TTL.
          cached = { value, expires: now() + (value.players.length ? ttlMs : 30_000) };
          return value;
        })
        .finally(() => { pending = null; });
    }
    return pending;
  };
}

/**
 * The market baseline is the same for every signed-in user, and today it is
 * also the same for every scoring format and mode, yet it was rebuilt from
 * several full-table reads on every request. Share one build per distinct
 * query for a short time, and let simultaneous requests wait on the same one.
 */
export function cachedBaseline<Q, R>(
  load: (query: Q) => Promise<R>,
  ttlMs = BASELINE_TTL_MS,
  now: () => number = Date.now,
): (query: Q) => Promise<R> {
  const cache = new Map<string, { value: R; expires: number }>();
  const pending = new Map<string, Promise<R>>();
  return async (query: Q) => {
    const key = JSON.stringify(query);
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.value;
    let inFlight = pending.get(key);
    if (!inFlight) {
      inFlight = load(query)
        .then((value) => {
          // A board with no players is "not ready yet": check again soon rather than pinning it.
          const players = (value as { players?: unknown[] } | null)?.players;
          const ready = Array.isArray(players) && players.length > 0;
          if (cache.size > 200) cache.clear();
          cache.set(key, { value, expires: now() + (ready ? ttlMs : 5_000) });
          return value;
        })
        .finally(() => { pending.delete(key); });
      pending.set(key, inFlight);
    }
    return inFlight;
  };
}

export function createRankingsRouter(dependencies: {
  getBaseline: typeof getRankingsBaseline;
  getAuthenticatedUserId: (req: Request) => string | null | undefined;
  /** Optional signed-out preview source. Omitted → the route is not mounted. */
  getPreview?: () => Promise<PublicRankingsPreview>;
  previewEnabled?: () => boolean;
}): IRouter {
  const router = Router();
  const getPreview = dependencies.getPreview;
  const getBaseline = cachedBaseline(dependencies.getBaseline);
  if (getPreview) {
    // Public, read-only and heavily cached: the top of the market board so
    // signed-out visitors can see what Rankings is before creating an account.
    router.get("/preview", async (req, res): Promise<void> => {
      if (dependencies.previewEnabled && !dependencies.previewEnabled()) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      try {
        res.setHeader("Cache-Control", "public, max-age=300");
        res.json(await getPreview());
      } catch (err) {
        req.log?.error({ err }, "Rankings preview unavailable");
        res.status(503).json({ error: "Rankings preview unavailable" });
      }
    });
  }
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
      res.json(await getBaseline(query));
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
  getPreview: cachedPublicPreview(async () =>
    toPublicRankingsPreview(
      await getRankingsBaseline(parseRankingsQuery({ mode: "DRAFT", scoringFormat: "PPR" })),
    ),
  ),
  previewEnabled: () => publicPreviewEnabled(),
});