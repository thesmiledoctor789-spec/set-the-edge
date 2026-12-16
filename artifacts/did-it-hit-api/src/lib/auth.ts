import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { pool } from "@workspace/dih-db";
import { LoginAdminBody } from "@workspace/dih-api-zod";
import { isSuiteAdmin, suiteUser } from "./suite-auth";

const cookieName = "receipts_admin";
const attempts = new Map<string, { count: number; until: number }>();
const hash = (s: string) => createHash("sha256").update(s).digest();
export const configured = () => Boolean(process.env.ADMIN_PASSWORD && process.env.SESSION_SECRET);
const tokenHash = (s: string) => createHmac("sha256", process.env.SESSION_SECRET!)
  .update(s).update(hash(process.env.ADMIN_PASSWORD!)).digest("hex");

export function sameOrigin(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  const expectedHost = req.get("x-forwarded-host") || req.get("host");
  if (req.get("sec-fetch-site") === "cross-site" || (origin && new URL(origin).host !== expectedHost)) {
    res.status(403).json({ error: "Cross-site administrative requests are not allowed." }); return;
  }
  next();
}
/** The original password session. */
async function passwordSession(req: Request) {
  if (!configured()) return false;
  const token: unknown = req.cookies?.[cookieName];
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const found = await pool.query("SELECT 1 FROM admin_sessions WHERE token_hash=$1 AND expires_at>now()", [tokenHash(token)]);
  return found.rowCount === 1;
}
/** Admin by either route: the password session, or the suite account whose verified email is ADMIN_EMAIL. */
export async function authenticated(req: Request) {
  if (await passwordSession(req)) return true;
  return isSuiteAdmin(await suiteUser(req));
}
export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!await authenticated(req)) { res.status(401).json({ error: "Sign in as an administrator to make changes." }); return; }
  next();
}
export const sessionRouter = Router();
sessionRouter.use(sameOrigin);
sessionRouter.get("/session", async (req, res) => {
  res.set("Cache-Control", "no-store").json({ configured: configured(), authenticated: await authenticated(req) });
});
sessionRouter.post("/session", async (req, res) => {
  if (!configured()) { res.status(503).json({ error: "Admin sign-in is not configured. Set ADMIN_PASSWORD in project Secrets. No default password is enabled." }); return; }
  const key = req.ip || "unknown";
  const now = Date.now();
  for (const [ip, item] of attempts) if (item.until <= now) attempts.delete(ip);
  const attempt = attempts.get(key) || { count: 0, until: now + 15 * 60_000 };
  if (attempt.count >= 8 || attempts.size > 10000) {
    res.set("Retry-After", String(Math.ceil((attempt.until-now)/1000))).status(429).json({ error: "Too many sign-in attempts. Please wait 15 minutes before trying again." }); return;
  }
  attempt.count++;
  attempts.set(key, attempt);
  const parsed = LoginAdminBody.safeParse(req.body);
  if (!parsed.success || !timingSafeEqual(hash(parsed.success ? parsed.data.password : ""), hash(process.env.ADMIN_PASSWORD!))) {
    res.status(401).json({ error: "Incorrect admin password." }); return;
  }
  attempts.delete(key);
  const previous = req.cookies?.[cookieName];
  if (typeof previous === "string") await pool.query("DELETE FROM admin_sessions WHERE token_hash=$1", [tokenHash(previous)]);
  await pool.query("DELETE FROM admin_sessions WHERE expires_at<=now()");
  const token = randomBytes(32).toString("hex");
  await pool.query("INSERT INTO admin_sessions(token_hash, expires_at) VALUES($1,now()+interval '12 hours')", [tokenHash(token)]);
  res.cookie(cookieName, token, {
    httpOnly: true, secure: req.secure || req.get("x-forwarded-proto") === "https",
    sameSite: "strict", maxAge: 12*60*60_000, path: "/api/dih",
  }).json({ configured: true, authenticated: true });
});
sessionRouter.delete("/session", async (req, res) => {
  const token = req.cookies?.[cookieName];
  if (configured() && typeof token === "string") await pool.query("DELETE FROM admin_sessions WHERE token_hash=$1", [tokenHash(token)]);
  res.clearCookie(cookieName, { path: "/api/dih", httpOnly: true, sameSite: "strict" }).json({ message: "Signed out." });
});
