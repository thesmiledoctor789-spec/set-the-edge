import { getAuth } from "@clerk/express";
import {
  FEATURES,
  isFeatureId,
  type FeatureId,
} from "@workspace/access/features";
import type { NextFunction, Request, Response } from "express";
import {
  ensureUser,
  getUserEntitlements,
  type UserEntitlements,
} from "../lib/entitlements";

type EntitlementLoader = (userId: string) => Promise<UserEntitlements>;

const loadUserEntitlements: EntitlementLoader = async (userId) => {
  await ensureUser(userId);
  return getUserEntitlements(userId);
};

function authenticatedUserId(req: Request): string | null {
  const auth = getAuth(req);
  return (
    (auth?.sessionClaims?.userId as string | undefined) ||
    auth?.userId ||
    null
  );
}

export function createEntitlementMiddleware(loader: EntitlementLoader) {
  const requireEntitlement = (entitlement: "premium") =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const userId = authenticatedUserId(req);
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      (req as Request & { userId: string }).userId = userId;

      // TypeScript callers are constrained, but runtime configuration must
      // also fail closed if an unsupported entitlement is supplied.
      if (entitlement !== "premium") {
        res.status(403).json({ error: "Entitlement unavailable" });
        return;
      }

      try {
        const entitlements = await loader(userId);
        if (entitlements.premium !== true) {
          res.status(403).json({ error: "Premium access required" });
          return;
        }
        next();
      } catch (err) {
        req.log?.error({ err }, "entitlements unavailable");
        res.status(503).json({ error: "Entitlements unavailable" });
      }
    };

  const requireFeature = (feature: FeatureId | string) =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const userId = authenticatedUserId(req);
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      (req as Request & { userId: string }).userId = userId;

      if (!isFeatureId(feature) || FEATURES[feature].tier === "COMING_SOON") {
        res.status(403).json({ error: "Feature unavailable" });
        return;
      }
      if (FEATURES[feature].tier === "FREE") {
        next();
        return;
      }

      try {
        const entitlements = await loader(userId);
        if (!entitlements.features[feature]) {
          res.status(403).json({ error: "Premium access required" });
          return;
        }
        next();
      } catch (err) {
        req.log?.error({ err }, "entitlements unavailable");
        res.status(503).json({ error: "Entitlements unavailable" });
      }
    };

  return { requireEntitlement, requireFeature };
}

export const { requireEntitlement, requireFeature } =
  createEntitlementMiddleware(loadUserEntitlements);