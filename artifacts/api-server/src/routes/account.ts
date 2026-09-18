import { getAuth } from "@clerk/express";
import { GetAccountEntitlementsResponse } from "@workspace/api-zod";
import { Router, type IRouter } from "express";
import { ensureUser, getUserEntitlements } from "../lib/entitlements";
import type { UserEntitlements } from "../lib/entitlements";
import { publicFeatureAccess } from "../lib/publicEntitlements";

interface AccountEntitlementDependencies {
  ensureUser: (userId: string) => Promise<void>;
  getUserEntitlements: (userId: string) => Promise<UserEntitlements>;
}

export function createAccountRouter(
  dependencies: AccountEntitlementDependencies,
): IRouter {
  const router: IRouter = Router();

  router.get("/entitlements", async (req, res): Promise<void> => {
    const auth = getAuth(req);
    const userId =
      (auth?.sessionClaims?.userId as string | undefined) || auth?.userId;
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      await dependencies.ensureUser(userId);
      const entitlements = await dependencies.getUserEntitlements(userId);
      res.json(
        GetAccountEntitlementsResponse.parse({
          authenticated: true,
          plan: entitlements.plan,
          premium: entitlements.premium,
          subscriptionInterval: entitlements.subscriptionInterval,
          features: publicFeatureAccess(entitlements.features),
        }),
      );
    } catch (err) {
      req.log?.error({ err }, "account entitlements unavailable");
      res.status(503).json({ error: "Entitlements unavailable" });
    }
  });

  return router;
}

export default createAccountRouter({ ensureUser, getUserEntitlements });