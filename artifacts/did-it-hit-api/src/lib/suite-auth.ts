/**
 * Suite sign-in for Did It Hit?.
 *
 * The rest of Set the Edge signs people in with Clerk. This lets the same
 * account work here, alongside the original logins (admin password, Replit
 * creator login), which keep working unchanged:
 *   - admin  = the suite account whose VERIFIED primary email is ADMIN_EMAIL,
 *              the same rule the main API uses for its admin pages;
 *   - creator = a suite account whose verified primary email is on a
 *              creator's allowlist (creator_emails), checked on every request.
 *
 * It fails closed. No Clerk keys, a Clerk outage, an unverified email or any
 * error here means "not signed in through the suite"; it can never grant
 * access by mistake, and it can never block the original logins.
 * Set DIH_SUITE_LOGIN=off to switch it off without a code change.
 */
import { clerkClient, clerkMiddleware, getAuth } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { logger } from "./logger";

export interface SuiteUser { id: string; email: string }

export const suiteLoginEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  Boolean(env.CLERK_SECRET_KEY) && env.DIH_SUITE_LOGIN !== "off";

/** Same host rule as the main API, so both verify sessions for the same Clerk instance. */
function clientHost(req: Request): string {
  const forwarded = req.headers["x-forwarded-host"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return raw?.split(",")[0]?.trim() || req.headers.host?.trim() || "";
}

export function suiteAuthMiddleware(): RequestHandler {
  if (!suiteLoginEnabled()) return (_req, _res, next) => next();
  const clerk = clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(clientHost(req as Request), process.env.CLERK_PUBLISHABLE_KEY),
  }));
  // A failure to read the suite session must not take the API down with it.
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      clerk(req, res, (err?: unknown) => {
        if (err) logger.warn({ err }, "[suite-auth] could not read the suite session; continuing without it");
        next();
      });
    } catch (err) {
      logger.warn({ err }, "[suite-auth] could not read the suite session; continuing without it");
      next();
    }
  };
}

type ClerkUserLike = {
  id: string;
  primaryEmailAddressId: string | null;
  emailAddresses: Array<{ id: string; emailAddress: string; verification?: { status?: string } | null }>;
};

/** The account's primary email, only if Clerk has verified it. Lower-cased. */
export function verifiedPrimaryEmail(user: ClerkUserLike): string | null {
  const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
  if (!primary || primary.verification?.status !== "verified") return null;
  const email = primary.emailAddress.trim().toLowerCase();
  return email || null;
}

export function isSuiteAdmin(user: SuiteUser | null, env: NodeJS.ProcessEnv = process.env): boolean {
  const admin = env.ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(user && admin && user.email === admin);
}

const CACHE_MS = 60_000;
const cache = new Map<string, { user: SuiteUser | null; expires: number }>();

/** The signed-in suite account for this request, or null. Never throws. */
export async function suiteUser(req: Request): Promise<SuiteUser | null> {
  if (!suiteLoginEnabled()) return null;
  try {
    const userId = getAuth(req)?.userId;
    if (!userId) return null;
    const hit = cache.get(userId);
    if (hit && hit.expires > Date.now()) return hit.user;
    const email = verifiedPrimaryEmail(await clerkClient.users.getUser(userId));
    const user = email ? { id: userId, email } : null;
    if (cache.size > 5000) cache.clear();
    cache.set(userId, { user, expires: Date.now() + CACHE_MS });
    return user;
  } catch (err) {
    logger.warn({ err }, "[suite-auth] suite account lookup failed; treating as signed out");
    return null;
  }
}

/** What the pages need to know: is a suite account signed in, and is it the admin. */
export const suiteSessionRouter = Router();
suiteSessionRouter.get("/suite-session", async (req, res) => {
  const user = await suiteUser(req);
  res.set("Cache-Control", "no-store").json({
    enabled: suiteLoginEnabled(),
    signedIn: Boolean(user),
    email: user?.email ?? null,
    admin: isSuiteAdmin(user),
  });
});
