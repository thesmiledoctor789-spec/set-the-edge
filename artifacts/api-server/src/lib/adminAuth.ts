import { getAuth, clerkClient } from "@clerk/express";

// Cache verified admin checks briefly so we don't hit Clerk on every request.
const adminCache = new Map<string, { isAdmin: boolean; expires: number }>();
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;

/** Require a signed-in Clerk user. Sets req.userId. */
export function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) return res.status(401).json({ error: "Unauthorized" });
  req.userId = userId;
  next();
}

/** Attach req.userId when signed in, but allow anonymous requests through. */
export function optionalAuth(req: any, _res: any, next: any) {
  try {
    const auth = getAuth(req);
    req.userId = auth?.sessionClaims?.userId || auth?.userId || null;
  } catch {
    req.userId = null;
  }
  next();
}

/**
 * Require the signed-in user's VERIFIED email (fetched from Clerk, never from
 * our DB or the request body — both are client-influenced) to match
 * ADMIN_EMAIL. Must run after requireAuth.
 */
export async function requireAdmin(req: any, res: any, next: any) {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) return res.status(403).json({ error: "Admin not configured" });
  try {
    const cached = adminCache.get(req.userId);
    let isAdmin: boolean;
    if (cached && cached.expires > Date.now()) {
      isAdmin = cached.isAdmin;
    } else {
      const user = await clerkClient.users.getUser(req.userId);
      const primary = user.emailAddresses.find(
        (e) => e.id === user.primaryEmailAddressId,
      );
      const verified =
        primary && primary.verification?.status === "verified"
          ? primary.emailAddress
          : null;
      isAdmin = !!verified && verified.toLowerCase() === adminEmail.toLowerCase();
      adminCache.set(req.userId, { isAdmin, expires: Date.now() + ADMIN_CACHE_TTL_MS });
    }
    if (!isAdmin) return res.status(403).json({ error: "Forbidden" });
    return next();
  } catch {
    return res.status(500).json({ error: "Admin check failed" });
  }
}
