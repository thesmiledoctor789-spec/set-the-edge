import { getWeekPreview } from "../lib/weekPreview";
import { getLeagueHubValues } from "../lib/leagueHubValues";
import { CalculatorError } from "../lib/valuation/calculator";
import { Router, type Request, type Response } from "express";
import { getAuth } from "@clerk/express";
import {
  GetLeagueOverviewParams,
  GetLeagueMarketValuesParams,
  GetPowerRankingsParams,
  ImportLeagueBody,
  PreviewLeagueImportBody,
  SelectLeagueTeamBody,
  SyncLeagueMarketValuesParams,
  EvaluateLeagueTradeParams,
  EvaluateLeagueTradeBody,
} from "@workspace/api-zod";
import {
  getLeague,
  getLeagueAccess,
  getLeagueSettings,
  importLeague,
  LeagueDomainError,
  listLeagueTeams,
  listLeagues,
  previewLeagueImport,
  selectLeagueTeam,
  type ImportInput,
} from "../lib/leagueFoundation";
import { synchronizeLeague } from "../lib/leagueSync";
import { getBackgroundLeagueStatus, requestBackgroundLeagueSync } from "../lib/backgroundLeagueSync";
import { getLeagueOverview } from "../lib/leagueOverview";
import { getPowerRankings } from "../lib/powerRankings";
import { getTradeEvaluation } from "../lib/tradeCalculator";
import { getLeagueTradeReviews } from "../lib/valuation/tradeReview";
import {
  getMarketValueMetadata,
  syncMarketValues,
} from "../lib/marketValues";

const router = Router();

export function authenticatedClerkUserId(req: Request): string | null {
  const auth = getAuth(req);
  const claims = auth?.sessionClaims as
    | { userId?: unknown; sub?: unknown }
    | undefined;
  const userId =
    (typeof auth?.userId === "string" && auth.userId) ||
    (typeof claims?.userId === "string" && claims.userId) ||
    (typeof claims?.sub === "string" && claims.sub) ||
    null;
  return userId;
}

function inputFromBody(body: unknown): ImportInput {
  return body as ImportInput;
}

export function parseLeagueImportBody(body: unknown) {
  return ImportLeagueBody.strict().safeParse(body);
}

export function parseLeaguePreviewBody(body: unknown) {
  return PreviewLeagueImportBody.strict().safeParse(body);
}

export function parseTeamSelectionBody(body: unknown) {
  return SelectLeagueTeamBody.strict().safeParse(body);
}

function leagueIdFrom(req: Request): string {
  const value = req.params.leagueId;
  return Array.isArray(value) ? value[0] ?? "" : value;
}

function errorResponse(error: unknown, res: Response): void {
  if (error instanceof LeagueDomainError) {
    res.status(error.status).json({
      error: error.message,
      code: error.code,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
    return;
  }
  res.req?.log?.error({ err: error }, "[leagues] request failed");
  res.status(500).json({
    error: "League service unavailable",
    code: "LEAGUE_SERVICE_ERROR",
  });
}

function withAuth(
  handler: (userId: string, req: Request, res: Response) => Promise<void>,
) {
  return async (req: Request, res: Response) => {
    try {
      const userId = authenticatedClerkUserId(req);
      if (!userId) {
        res.status(401).json({ error: "Authentication is required", code: "UNAUTHORIZED" });
        return;
      }
      await handler(userId, req, res);
    } catch (error) {
      // Keep this local to the league routes so database/domain errors do not
      // leak through the generic Express error middleware.
      errorResponse(error, res);
    }
  };
}

router.get(
  "/",
  withAuth(async (userId, _req, res) => {
    res.json(await listLeagues(userId));
  }),
);

router.get(
  "/background-sync",
  withAuth(async (userId, _req, res) => {
    res.json(await getBackgroundLeagueStatus(userId));
  }),
);

router.post(
  "/background-sync",
  withAuth(async (userId, req, res) => {
    const body = req.body;
    if (body !== undefined && (body === null || typeof body !== "object" ||
      Array.isArray(body) || Object.keys(body).length !== 0)) {
      res.status(400).json({ error: "Background synchronization accepts an empty body only", code: "INVALID_REQUEST" });
      return;
    }
    res.status(202).json(await requestBackgroundLeagueSync(userId));
  }),
);

router.post(
  "/preview",
  withAuth(async (userId, req, res) => {
    const parsed = parseLeaguePreviewBody(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid league preview request",
        code: "INVALID_REQUEST",
        details: parsed.error.flatten(),
      });
      return;
    }
    res.json(await previewLeagueImport(userId, inputFromBody(parsed.data)));
  }),
);

router.post(
  "/import",
  withAuth(async (userId, req, res) => {
    const parsed = parseLeagueImportBody(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid league import request",
        code: "INVALID_REQUEST",
        details: parsed.error.flatten(),
      });
      return;
    }
    const result = await importLeague(userId, inputFromBody(parsed.data));
    res.status(201).json(result);
  }),
);

router.post(
  "/:leagueId/sync",
  withAuth(async (_userId, req, res) => {
    const body = req.body;
    const isEmptyBody =
      body === undefined ||
      (body !== null &&
        typeof body === "object" &&
        !Array.isArray(body) &&
        Object.keys(body).length === 0);
    if (!isEmptyBody) {
      res.status(400).json({
        error: "League synchronization accepts an empty body only",
        code: "INVALID_REQUEST",
      });
      return;
    }
    res.status(200).json(await synchronizeLeague(_userId, leagueIdFrom(req)));
  }),
);

router.get(
  "/:leagueId/overview",
  withAuth(async (userId, req, res) => {
    const parsed = GetLeagueOverviewParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid league overview request",
        code: "INVALID_REQUEST",
        details: parsed.error.flatten(),
      });
      return;
    }
    res.json(await getLeagueOverview(userId, parsed.data.leagueId));
  }),
);

router.get(
  "/:leagueId/power-rankings",
  withAuth(async (userId, req, res) => {
    const parsed = GetPowerRankingsParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid league power rankings request",
        code: "INVALID_REQUEST",
        details: parsed.error.flatten(),
      });
      return;
    }
    res.json(await getPowerRankings(userId, parsed.data.leagueId));
  }),
);

router.post(
  "/:leagueId/trade-evaluation",
  withAuth(async (userId, req, res) => {
    const params = EvaluateLeagueTradeParams.safeParse(req.params);
    // rankingSetId (grade by the user's own rankings, premium) rides alongside the generated body shape.
    const { rankingSetId, ...tradeBody } = (req.body ?? {}) as Record<string, unknown>;
    const body = EvaluateLeagueTradeBody.strict().safeParse(tradeBody);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid trade evaluation request", code: "INVALID_REQUEST",
        details: { params: params.success ? undefined : params.error.flatten(),
          body: body.success ? undefined : body.error.flatten() } });
      return;
    }
    try {
      res.json(await getTradeEvaluation(userId, params.data.leagueId, body.data, typeof rankingSetId === "string" ? rankingSetId : null));
    } catch (error) {
      if (error instanceof CalculatorError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      throw error;
    }
  }),
);

// Who won each completed trade so far, from the lineups and scores already synced.
// A week before it is played: projected lineups, totals and win chance for each matchup.
router.get("/:leagueId/week-preview", async (req, res): Promise<void> => {
  const userId = authenticatedClerkUserId(req);
  if (!userId) { res.status(401).json({ error: "Authentication is required", code: "UNAUTHORIZED" }); return; }
  const week = Number(req.query.week);
  if (!Number.isInteger(week) || week < 1 || week > 18) { res.status(400).json({ error: "Invalid week", code: "INVALID_REQUEST" }); return; }
  try {
    res.setHeader("Cache-Control", "private, max-age=300");
    res.json(await getWeekPreview(userId, String(req.params.leagueId), week));
  } catch {
    res.status(404).json({ error: "Week preview is unavailable", code: "UNAVAILABLE" });
  }
});

router.get("/:leagueId/values", async (req, res): Promise<void> => {
  const userId = authenticatedClerkUserId(req);
  if (!userId) { res.status(401).json({ error: "Authentication is required", code: "UNAUTHORIZED" }); return; }
  try {
    res.json(await getLeagueHubValues(userId, String(req.params.leagueId), typeof req.query.rankingSetId === "string" ? req.query.rankingSetId : null));
  } catch (error) {
    if (error instanceof CalculatorError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
    res.status(404).json({ error: "League values are unavailable", code: "UNAVAILABLE" });
  }
});

router.get(
  "/:leagueId/trade-reviews",
  withAuth(async (userId, req, res) => {
    const leagueId = typeof req.params.leagueId === "string" ? req.params.leagueId : "";
    if (!leagueId || leagueId.length > 100) {
      res.status(400).json({ error: "Invalid league", code: "INVALID_REQUEST" });
      return;
    }
    res.json(await getLeagueTradeReviews(userId, leagueId));
  }),
);

router.get(
  "/:leagueId/market-values",
  withAuth(async (userId, req, res) => {
    const parsed = GetLeagueMarketValuesParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid market-value request",
        code: "INVALID_REQUEST",
        details: parsed.error.flatten(),
      });
      return;
    }
    res.json(await getMarketValueMetadata(userId, parsed.data.leagueId));
  }),
);

router.post(
  "/:leagueId/market-values/sync",
  withAuth(async (userId, req, res) => {
    const parsed = SyncLeagueMarketValuesParams.safeParse(req.params);
    const body = req.body;
    const isEmptyObject =
      body !== null &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      Object.keys(body).length === 0;
    if (!parsed.success || !req.is("application/json") || !isEmptyObject) {
      res.status(400).json({
        error: "Market-value synchronization requires an empty JSON object",
        code: "INVALID_REQUEST",
        ...(parsed.success ? {} : { details: parsed.error.flatten() }),
      });
      return;
    }
    res.json(await syncMarketValues(userId, parsed.data.leagueId));
  }),
);

router.get(
  "/:leagueId",
  withAuth(async (userId, req, res) => {
    res.json(await getLeague(userId, leagueIdFrom(req)));
  }),
);

router.get(
  "/:leagueId/teams",
  withAuth(async (userId, req, res) => {
    res.json(await listLeagueTeams(userId, leagueIdFrom(req)));
  }),
);

router.get(
  "/:leagueId/settings",
  withAuth(async (userId, req, res) => {
    res.json(await getLeagueSettings(userId, leagueIdFrom(req)));
  }),
);

router.get(
  "/:leagueId/access",
  withAuth(async (userId, req, res) => {
    res.json(await getLeagueAccess(userId, leagueIdFrom(req)));
  }),
);

router.put(
  "/:leagueId/team-selection",
  withAuth(async (userId, req, res) => {
    const parsed = parseTeamSelectionBody(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid team selection request",
        code: "INVALID_REQUEST",
        details: parsed.error.flatten(),
      });
      return;
    }
    res.json(
      await selectLeagueTeam(userId, leagueIdFrom(req), parsed.data.teamId),
    );
  }),
);

export default router;