// Yahoo Fantasy OAuth + API proxy.
//
// Yahoo's Fantasy Sports API requires OAuth 2.0 and does not allow browser
// CORS, so the redraft client goes through this server: /login starts the
// Yahoo consent flow, /callback stores the tokens against an httpOnly
// session cookie, and /fantasy proxies read-only GETs to the Fantasy API
// with automatic token refresh. Tokens never reach the browser.
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import { logger } from "../lib/logger.js";

const YAHOO_AUTH_URL = "https://api.login.yahoo.com/oauth2/request_auth";
const YAHOO_TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";
const YAHOO_FANTASY_API = "https://fantasysports.yahooapis.com/fantasy/v2";

const SID_COOKIE = "yahoo_sid";
const STATE_COOKIE = "yahoo_oauth_state";
const RETURN_COOKIE = "yahoo_return_to";

interface YahooSession {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
}

// In-memory session store: a server restart just means the user signs in
// again. Sessions are pruned when older than 30 days.
const sessions = new Map<string, YahooSession & { createdAt: number }>();
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function pruneSessions(): void {
  const now = Date.now();
  for (const [sid, s] of sessions) {
    if (now - s.createdAt > SESSION_TTL_MS) sessions.delete(sid);
  }
}

function credentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.YAHOO_CLIENT_ID;
  const clientSecret = process.env.YAHOO_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Public https origin of this request (behind the Replit proxy). */
function requestOrigin(req: Request): string {
  const host = req.get("x-forwarded-host") ?? req.get("host") ?? "";
  return `https://${host}`;
}

function redirectUri(req: Request): string {
  return `${requestOrigin(req)}/api/yahoo/callback`;
}

async function tokenRequest(
  params: Record<string, string>,
): Promise<YahooSession | null> {
  const creds = credentials();
  if (!creds) return null;
  const res = await fetch(YAHOO_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(
        `${creds.clientId}:${creds.clientSecret}`,
      ).toString("base64")}`,
    },
    body: new URLSearchParams(params).toString(),
  });
  if (!res.ok) {
    logger.warn(
      { status: res.status },
      "[yahoo] token request failed",
    );
    return null;
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data.access_token || !data.refresh_token) return null;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
  };
}

/** Only local absolute paths may be used as post-login redirect targets. */
function safeReturnTo(value: unknown): string {
  return typeof value === "string" && /^\/[^/\\]/.test(value) ? value : "/";
}

function session(req: Request): { sid: string; s: YahooSession } | null {
  const sid = (req.cookies as Record<string, string> | undefined)?.[SID_COOKIE];
  if (!sid) return null;
  const s = sessions.get(sid);
  return s ? { sid, s } : null;
}

const router: IRouter = Router();
router.use(cookieParser());

// GET /api/yahoo/status — is the integration configured & this user signed in?
router.get("/status", (req, res) => {
  pruneSessions();
  res.json({
    configured: credentials() !== null,
    authorized: session(req) !== null,
  });
});

// GET /api/yahoo/login?returnTo=/redraft/ — start the Yahoo consent flow.
router.get("/login", (req, res) => {
  const creds = credentials();
  if (!creds) {
    res
      .status(503)
      .json({ error: "Yahoo integration is not configured on this server." });
    return;
  }
  const state = randomBytes(16).toString("hex");
  const cookieOpts = {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    maxAge: 10 * 60 * 1000,
    path: "/api/yahoo",
  };
  res.cookie(STATE_COOKIE, state, cookieOpts);
  res.cookie(RETURN_COOKIE, safeReturnTo(req.query.returnTo), cookieOpts);
  const url = new URL(YAHOO_AUTH_URL);
  url.searchParams.set("client_id", creds.clientId);
  url.searchParams.set("redirect_uri", redirectUri(req));
  url.searchParams.set("response_type", "code");
  // Explicitly request Fantasy Sports read scope — without it Yahoo may
  // issue a token lacking Fantasy access (additional_authorization_required).
  url.searchParams.set("scope", "fspt-r");
  url.searchParams.set("state", state);
  res.redirect(url.toString());
});

// GET /api/yahoo/callback — exchange the code, set the session cookie.
router.get("/callback", async (req, res) => {
  const cookies = (req.cookies ?? {}) as Record<string, string>;
  const returnTo = safeReturnTo(cookies[RETURN_COOKIE]);
  const fail = (reason: string) => {
    logger.warn({ reason }, "[yahoo] oauth callback failed");
    const sep = returnTo.includes("?") ? "&" : "?";
    res.redirect(`${returnTo}${sep}yahooError=${encodeURIComponent(reason)}`);
  };
  try {
    const { code, state, error } = req.query as Record<string, string>;
    if (error) return fail(error === "access_denied" ? "denied" : error);
    if (!code || !state || state !== cookies[STATE_COOKIE]) {
      return fail("state_mismatch");
    }
    const tokens = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(req),
    });
    if (!tokens) return fail("token_exchange_failed");
    const sid = randomBytes(24).toString("hex");
    pruneSessions();
    sessions.set(sid, { ...tokens, createdAt: Date.now() });
    res.cookie(SID_COOKIE, sid, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: SESSION_TTL_MS,
      path: "/api/yahoo",
    });
    res.clearCookie(STATE_COOKIE, { path: "/api/yahoo" });
    res.clearCookie(RETURN_COOKIE, { path: "/api/yahoo" });
    res.redirect(returnTo);
  } catch (err) {
    logger.error({ err }, "[yahoo] oauth callback error");
    fail("callback_error");
  }
});

// POST /api/yahoo/logout — drop the session.
router.post("/logout", (req, res) => {
  const found = session(req);
  if (found) sessions.delete(found.sid);
  res.clearCookie(SID_COOKIE, { path: "/api/yahoo" });
  res.json({ ok: true });
});

/** Fantasy API resource paths the proxy will forward (read-only GETs). */
const ALLOWED_PATH = /^(users;use_login=1|game|games|league|leagues|team|teams|player|players)([/;].*)?$/;

// GET /api/yahoo/fantasy?path=<resource> — authenticated read-only proxy.
router.get("/fantasy", async (req, res) => {
  const found = session(req);
  if (!found) {
    res.status(401).json({ error: "not_authorized" });
    return;
  }
  // Path safety: Express has already decoded the query param once. Reject
  // anything with residual percent-encoding, backslashes, or dot segments so
  // the allowlist can't be bypassed via encoding tricks, then confirm the
  // final normalized URL still targets the Fantasy API resource space.
  const path = typeof req.query.path === "string" ? req.query.path : "";
  if (
    /%|\\/.test(path) ||
    path.split("/").some((seg) => seg === "." || seg === "..") ||
    !ALLOWED_PATH.test(path)
  ) {
    res.status(400).json({ error: "invalid_path" });
    return;
  }
  const upstreamUrl = new URL(`${YAHOO_FANTASY_API}/${path}`);
  upstreamUrl.search = "";
  upstreamUrl.searchParams.set("format", "json");
  if (
    upstreamUrl.origin !== new URL(YAHOO_FANTASY_API).origin ||
    !upstreamUrl.pathname.startsWith("/fantasy/v2/")
  ) {
    res.status(400).json({ error: "invalid_path" });
    return;
  }

  const call = (token: string) =>
    fetch(upstreamUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });

  try {
    let { s } = found;
    // Refresh proactively when expired (and reactively on a 401 below).
    if (Date.now() >= s.expiresAt) {
      const refreshed = await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: s.refreshToken,
      });
      if (!refreshed) {
        sessions.delete(found.sid);
        res.status(401).json({ error: "not_authorized" });
        return;
      }
      s = { ...refreshed };
      sessions.set(found.sid, { ...refreshed, createdAt: Date.now() });
    }

    let upstream = await call(s.accessToken);
    if (upstream.status === 401) {
      logger.warn(
        { body: (await upstream.clone().text()).slice(0, 500) },
        "[yahoo] fantasy API rejected access token",
      );
      const refreshed = await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: s.refreshToken,
      });
      if (!refreshed) {
        sessions.delete(found.sid);
        res.status(401).json({ error: "not_authorized" });
        return;
      }
      sessions.set(found.sid, { ...refreshed, createdAt: Date.now() });
      upstream = await call(refreshed.accessToken);
    }

    const body = await upstream.text();
    if (upstream.status >= 400) {
      logger.warn(
        { status: upstream.status, path, body: body.slice(0, 500) },
        "[yahoo] fantasy API error response",
      );
    }
    res
      .status(upstream.status)
      .type(upstream.headers.get("content-type") ?? "application/json")
      .send(body);
  } catch (err) {
    logger.error({ err }, "[yahoo] fantasy proxy error");
    res.status(502).json({ error: "yahoo_unreachable" });
  }
});

export default router;
