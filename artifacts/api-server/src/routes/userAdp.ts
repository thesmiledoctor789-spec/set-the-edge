// Per-user Underdog ADP. Lets a signed-in user paste their personal
// Underdog session bearer; we encrypt-at-rest, then use it server-side to
// fetch the authenticated Underdog Best Ball ADP feed and cache a snapshot
// against their account. The advisor and /api/draft/adp endpoints prefer
// the per-user snapshot when present, falling back to the shared
// FantasyCalc consensus when it isn't.
//
// Security:
//   - Token is encrypted at rest (AES-256-GCM). Key is read from
//     ADP_TOKEN_ENCRYPTION_KEY (64 hex chars = 32 bytes). If absent we
//     derive a stable key from CLERK_SECRET_KEY/DATABASE_URL so the
//     feature still works in dev, but we log a warning urging the
//     operator to set an explicit key.
//   - We never return the bearer to the client; once stored, it's
//     write-only. The status endpoint just reveals "hasToken: true".
//   - Per-user snapshot row holds the parsed canonical list (the same
//     shape as the shared adp2025.json) plus a fetched_at timestamp.

import { Router } from "express";
import { Pool } from "pg";
import { getAuth } from "@clerk/express";
import crypto from "node:crypto";
// @ts-ignore — .mjs sibling, types in parseAdpSource.d.ts
import { normalizeUnderdog } from "../../scripts/parseAdpSource.mjs";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router = Router();

// ─── Encryption ────────────────────────────────────────────────────────────────

function resolveEncryptionKey(): Buffer {
  const raw = process.env.ADP_TOKEN_ENCRYPTION_KEY;
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  // Fallback: derive a stable 32-byte key from whatever long-lived secret we
  // can find. Defense-in-depth — not a substitute for an explicit key.
  const seed = (process.env.CLERK_SECRET_KEY ?? "")
    + "|"
    + (process.env.DATABASE_URL ?? "")
    + "|adp-token-v1";
  if (seed.length < 16) {
    // Truly nothing useful — fall back to a deterministic constant so the
    // server still boots in unconfigured dev; the warning makes the risk
    // visible. Operators should set ADP_TOKEN_ENCRYPTION_KEY.
    console.warn("[user-adp] no encryption seed available; using static dev key (set ADP_TOKEN_ENCRYPTION_KEY for production)");
  } else {
    console.warn("[user-adp] ADP_TOKEN_ENCRYPTION_KEY not set; deriving from secrets (set explicitly for production)");
  }
  return crypto.createHash("sha256").update(seed).digest();
}

const ENCRYPTION_KEY = resolveEncryptionKey();

function encryptToken(plain: string): { ciphertext: string; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    ciphertext: ct.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptToken(ciphertext: string, iv: string, tag: string): string {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    ENCRYPTION_KEY,
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const pt = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]);
  return pt.toString("utf8");
}

// ─── Schema init ───────────────────────────────────────────────────────────────
// We don't have a migrations setup in this project (other routes use raw
// queries against pre-existing tables), so we lazy-create the table here.
// Idempotent — safe to call on every startup.

let schemaReady: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_adp_tokens (
        clerk_user_id TEXT PRIMARY KEY,
        token_ciphertext TEXT NOT NULL,
        token_iv TEXT NOT NULL,
        token_tag TEXT NOT NULL,
        snapshot_json JSONB,
        snapshot_label TEXT,
        snapshot_fetched_at TIMESTAMPTZ,
        token_expired_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    // Idempotent column add for installations that pre-date the auto-refresh
    // feature. Safe to run on every boot.
    await pool.query(`
      ALTER TABLE user_adp_tokens
        ADD COLUMN IF NOT EXISTS token_expired_at TIMESTAMPTZ
    `);
    // Refresh-token columns. Populated when the user signs in with email +
    // password (Underdog returns both an access_token and a refresh_token);
    // null when the user pasted a bare bearer. Same AES-256-GCM scheme as the
    // access token.
    await pool.query(`
      ALTER TABLE user_adp_tokens
        ADD COLUMN IF NOT EXISTS refresh_token_ciphertext TEXT,
        ADD COLUMN IF NOT EXISTS refresh_token_iv TEXT,
        ADD COLUMN IF NOT EXISTS refresh_token_tag TEXT
    `);
    // Wall-clock expiry of the stored access token, when Underdog reported one
    // on sign-in / MFA / refresh. Lets the daily sweep renew proactively a
    // little before expiry instead of waiting for a 401 to bounce a snapshot
    // fetch. Distinct from token_expired_at, which is the "fully dead, prompt
    // user to reconnect" flag.
    await pool.query(`
      ALTER TABLE user_adp_tokens
        ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ
    `);
  })().catch(err => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

// Kick off schema creation on module load so the first request doesn't
// pay the latency. Failures are logged but won't crash the server — the
// per-request ensureSchema() call will retry.
ensureSchema().catch(err => {
  console.error("[user-adp] schema init failed:", err);
});

// ─── Underdog fetch ────────────────────────────────────────────────────────────

const UNDERDOG_ADP_URL = process.env.UNDERDOG_ADP_URL
  ?? "https://api.underdogfantasy.com/v2/best_ball/draftable_appearances?sport=nfl";
const UNDERDOG_SIGNIN_URL = process.env.UNDERDOG_SIGNIN_URL
  ?? "https://api.underdogfantasy.com/v1/users/sign_in";
const UNDERDOG_MFA_URL = process.env.UNDERDOG_MFA_URL
  ?? "https://api.underdogfantasy.com/v1/users/sign_in/mfa";
// Underdog's token-refresh endpoint. Default matches their documented OAuth
// path; override via env if their API moves. We send `{ refresh_token }` and
// expect a fresh `{ access_token, refresh_token }` pair (refresh_token may
// be rotated on each call).
const UNDERDOG_REFRESH_URL = process.env.UNDERDOG_REFRESH_URL
  ?? "https://api.underdogfantasy.com/v1/users/refresh_token";
const UNDERDOG_LABEL_BASE = "Underdog Best Ball (your account)";

type CanonicalAdp = { rank: number; name: string; position: string; team: string | null; adp: number };

class UnderdogAuthError extends Error {
  constructor(message: string) { super(message); this.name = "UnderdogAuthError"; }
}

// ─── Pending MFA cache ────────────────────────────────────────────────────────
// Underdog's MFA endpoint doesn't expose a "resend" — instead we restart the
// sign-in transparently using the credentials the user just typed. We hold
// them in process memory for the lifetime of the challenge only (10 minutes
// max) and wipe them as soon as the challenge succeeds, fails terminally, or
// the user navigates away. The map is keyed by Clerk user id so a single user
// can't be impersonated by another session.

type PendingMfa = {
  email: string;
  password: string;
  // The most recently issued challenge key — used to invalidate cached creds
  // once verification succeeds.
  challengeKey: string;
  // Wall-clock expiry; entries past this are pruned lazily on access.
  expiresAt: number;
  // Last resend time, used to enforce a server-side cooldown.
  lastResendAt: number;
};

const PENDING_MFA_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const pendingMfa = new Map<string, PendingMfa>();

function rememberPendingMfa(clerkUserId: string, email: string, password: string, challengeKey: string): void {
  pendingMfa.set(clerkUserId, {
    email,
    password,
    challengeKey,
    expiresAt: Date.now() + PENDING_MFA_TTL_MS,
    // Seed lastResendAt with the original sign-in time so the user can't
    // immediately fire a resend right after the initial challenge issued.
    lastResendAt: Date.now(),
  });
}

function getPendingMfa(clerkUserId: string): PendingMfa | null {
  const entry = pendingMfa.get(clerkUserId);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    pendingMfa.delete(clerkUserId);
    return null;
  }
  return entry;
}

function clearPendingMfa(clerkUserId: string): void {
  pendingMfa.delete(clerkUserId);
}

/**
 * Thrown when Underdog responds to a sign-in with a two-factor challenge.
 * The route catches this and surfaces the challenge state to the client so
 * the user can submit their 6-digit code via /sign-in/challenge.
 */
class UnderdogMfaChallenge extends Error {
  challengeKey: string;
  factor: "totp" | "sms" | "unknown";
  hint: string | null;
  constructor(challengeKey: string, factor: "totp" | "sms" | "unknown", hint: string | null) {
    super("Underdog two-factor verification required.");
    this.name = "UnderdogMfaChallenge";
    this.challengeKey = challengeKey;
    this.factor = factor;
    this.hint = hint;
  }
}

function extractAccessToken(body: any): string | null {
  const token: string | undefined =
    body?.access_token
    ?? body?.token
    ?? body?.user?.access_token
    ?? body?.data?.access_token;
  return typeof token === "string" && token.length >= 16 ? token : null;
}

/**
 * Underdog sometimes ships the refresh token alongside the access token on
 * sign-in. Accept the common variants and return null when it isn't present
 * so manual-paste flows (which only have a bearer) still work.
 */
function extractRefreshToken(body: any): string | null {
  const token: string | undefined =
    body?.refresh_token
    ?? body?.refreshToken
    ?? body?.user?.refresh_token
    ?? body?.data?.refresh_token;
  return typeof token === "string" && token.length >= 16 ? token : null;
}

type UnderdogTokens = {
  accessToken: string;
  refreshToken: string | null;
  // When Underdog tells us the access token's wall-clock expiry, we record it
  // so the daily sweep can renew proactively. Null when Underdog didn't say.
  expiresAt: Date | null;
};

/**
 * Underdog's auth responses sometimes include a hint about when the access
 * token expires. Accept the common variants — `expires_in` (seconds from
 * now), `expires_at` (epoch seconds, epoch ms, or ISO string), and a few
 * camelCase / nested aliases — and return a wall-clock Date, or null if the
 * payload didn't include anything useful.
 */
function extractExpiry(body: any, receivedAt: number = Date.now()): Date | null {
  if (!body || typeof body !== "object") return null;
  const inRaw =
    body?.expires_in
    ?? body?.expiresIn
    ?? body?.user?.expires_in
    ?? body?.data?.expires_in;
  if (inRaw != null) {
    const seconds = typeof inRaw === "number" ? inRaw : Number(inRaw);
    if (Number.isFinite(seconds) && seconds > 0) {
      return new Date(receivedAt + seconds * 1000);
    }
  }
  const atRaw =
    body?.expires_at
    ?? body?.expiresAt
    ?? body?.user?.expires_at
    ?? body?.data?.expires_at;
  if (atRaw != null) {
    if (typeof atRaw === "number" && Number.isFinite(atRaw)) {
      // Heuristic: values smaller than 10^12 are epoch seconds; larger are ms.
      const ms = atRaw < 1e12 ? atRaw * 1000 : atRaw;
      return new Date(ms);
    }
    if (typeof atRaw === "string") {
      const parsed = Date.parse(atRaw);
      if (Number.isFinite(parsed)) return new Date(parsed);
    }
  }
  return null;
}

/**
 * Pull a usable MFA challenge handle out of an Underdog 422 body.
 * Underdog has tweaked these field names over the years — we accept the
 * common variants and just need *something* we can echo back on the
 * follow-up verify call.
 */
function extractMfaChallenge(body: any): { key: string; factor: "totp" | "sms" | "unknown"; hint: string | null } | null {
  if (!body || typeof body !== "object") return null;
  const key: string | undefined =
    body?.mfa_key
    ?? body?.mfaKey
    ?? body?.challenge_token
    ?? body?.challengeToken
    ?? body?.two_factor_token
    ?? body?.twoFactorToken
    ?? body?.error?.mfa_key
    ?? body?.error?.challenge_token
    ?? body?.meta?.mfa_key
    ?? body?.meta?.challenge_token;
  if (typeof key !== "string" || key.length === 0) return null;
  const factorRaw = String(
    body?.factor ?? body?.factor_type ?? body?.mfa_type ?? body?.error?.factor ?? body?.meta?.factor ?? "",
  ).toLowerCase();
  const factor: "totp" | "sms" | "unknown" =
    factorRaw.includes("sms") || factorRaw.includes("text") ? "sms"
    : factorRaw.includes("totp") || factorRaw.includes("authenticator") || factorRaw.includes("app") ? "totp"
    : "unknown";
  const hint =
    typeof body?.phone_last_four === "string" ? `••• ${body.phone_last_four}`
    : typeof body?.hint === "string" ? body.hint
    : null;
  return { key, factor, hint };
}

/**
 * Exchange Underdog email/password for a bearer token by hitting their
 * mobile/web sign-in endpoint server-side. The user's password is forwarded
 * once to Underdog and never persisted — only the resulting bearer is stored
 * (encrypted at rest) via the same path as the manual paste flow.
 *
 * Throws UnderdogAuthError on invalid credentials. Throws UnderdogMfaChallenge
 * when the account has two-factor turned on so the caller can prompt the user
 * for a code. Throws generic Error on network or shape problems.
 */
async function signInToUnderdog(email: string, password: string): Promise<UnderdogTokens> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(UNDERDOG_SIGNIN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "bbm-draft-assistant/user-adp",
      },
      body: JSON.stringify({ user: { email, password } }),
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      throw new UnderdogAuthError("Underdog rejected those credentials. Double-check your email and password.");
    }
    // Underdog returns 422 when MFA is required or the payload is rejected.
    if (res.status === 422) {
      let body: any = null;
      try { body = await res.json(); } catch { /* ignore parse errors */ }
      const challenge = extractMfaChallenge(body);
      if (challenge) {
        throw new UnderdogMfaChallenge(challenge.key, challenge.factor, challenge.hint);
      }
      const detail = body?.error?.message || body?.errors?.[0]?.detail || body?.message || "";
      if (/mfa|two[\s-]?factor|verification/i.test(detail)) {
        // Underdog signalled MFA but didn't include a key we could use.
        throw new UnderdogAuthError("Your Underdog account requires two-factor verification, but Underdog didn't return a challenge token. Use the paste-token fallback instead.");
      }
      throw new UnderdogAuthError(detail || "Underdog rejected the sign-in request.");
    }
    if (!res.ok) {
      throw new Error(`Underdog sign-in returned HTTP ${res.status}`);
    }
    const receivedAt = Date.now();
    const body: any = await res.json();
    const token = extractAccessToken(body);
    if (!token) {
      throw new Error("Underdog sign-in succeeded but no access token was returned.");
    }
    return {
      accessToken: token,
      refreshToken: extractRefreshToken(body),
      expiresAt: extractExpiry(body, receivedAt),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Complete an Underdog two-factor sign-in by submitting the 6-digit code the
 * user received (SMS) or generated (authenticator app), along with the
 * challenge handle we received from the initial sign-in call.
 */
async function verifyUnderdogMfa(challengeKey: string, code: string): Promise<UnderdogTokens> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(UNDERDOG_MFA_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "bbm-draft-assistant/user-adp",
      },
      // Underdog has used a few variant names for the key field — send the
      // common ones so we're resilient to which one their API expects.
      body: JSON.stringify({
        mfa_key: challengeKey,
        challenge_token: challengeKey,
        code,
        otp: code,
      }),
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403 || res.status === 422) {
      let detail = "";
      try {
        const body: any = await res.json();
        detail = body?.error?.message || body?.errors?.[0]?.detail || body?.message || "";
      } catch { /* ignore parse errors */ }
      if (/expire/i.test(detail)) {
        throw new UnderdogAuthError("That challenge has expired — sign in again to get a new code.");
      }
      throw new UnderdogAuthError(detail || "Underdog rejected that verification code. Double-check the digits and try again.");
    }
    if (!res.ok) {
      throw new Error(`Underdog MFA verify returned HTTP ${res.status}`);
    }
    const receivedAt = Date.now();
    const body: any = await res.json();
    const token = extractAccessToken(body);
    if (!token) {
      throw new Error("Underdog accepted the code but didn't return an access token.");
    }
    return {
      accessToken: token,
      refreshToken: extractRefreshToken(body),
      expiresAt: extractExpiry(body, receivedAt),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Swap a stored refresh token for a fresh access token (and possibly a
 * rotated refresh token). Throws UnderdogAuthError when the refresh token
 * itself is dead — the caller should then surface the "sign in again" UI.
 */
async function refreshUnderdogTokens(refreshToken: string): Promise<UnderdogTokens> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(UNDERDOG_REFRESH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "bbm-draft-assistant/user-adp",
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403 || res.status === 422) {
      throw new UnderdogAuthError("Underdog refused to renew the session — please sign in again.");
    }
    if (!res.ok) {
      throw new Error(`Underdog refresh returned HTTP ${res.status}`);
    }
    const receivedAt = Date.now();
    const body: any = await res.json();
    const access = extractAccessToken(body);
    if (!access) {
      throw new Error("Underdog refresh succeeded but no access token was returned.");
    }
    // Underdog rotates the refresh token on most renewals; fall back to the
    // existing one when they don't echo a new one so we don't lose the
    // ability to renew again next time.
    return {
      accessToken: access,
      refreshToken: extractRefreshToken(body) ?? refreshToken,
      expiresAt: extractExpiry(body, receivedAt),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUnderdogAdp(bearer: string): Promise<CanonicalAdp[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(UNDERDOG_ADP_URL, {
      headers: {
        "Authorization": bearer.startsWith("Bearer ") ? bearer : `Bearer ${bearer}`,
        "Accept": "application/json",
        "User-Agent": "bbm-draft-assistant/user-adp",
      },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      throw new UnderdogAuthError("Underdog rejected the session token (401/403). It may have expired — copy a fresh one from your browser.");
    }
    if (!res.ok) {
      throw new Error(`Underdog returned HTTP ${res.status}`);
    }
    const raw = await res.json();
    const normalized = normalizeUnderdog(raw, { limit: 250 }) as CanonicalAdp[];
    if (normalized.length < 50) {
      throw new Error(`Underdog returned only ${normalized.length} players — feed shape may have changed.`);
    }
    return normalized;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Shared refresh helper (used by both manual /refresh and the scheduler) ────

type RefreshOutcome =
  | { ok: true; players: CanonicalAdp[]; fetchedAt: Date }
  | { ok: false; expired: boolean; error: string };

/**
 * Refresh a single user's Underdog snapshot using the stored encrypted token.
 * On 401/403, the snapshot is cleared and the token is marked expired so the
 * UI can prompt the user to reconnect. Other errors leave existing state
 * untouched. Returns whether the operation succeeded.
 */
async function refreshUserSnapshot(clerkUserId: string): Promise<RefreshOutcome> {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT token_ciphertext, token_iv, token_tag,
            refresh_token_ciphertext, refresh_token_iv, refresh_token_tag,
            token_expires_at
       FROM user_adp_tokens
      WHERE clerk_user_id = $1`,
    [clerkUserId],
  );
  if (rows.length === 0) {
    return { ok: false, expired: false, error: "No Underdog token connected." };
  }
  const row = rows[0];
  let token: string;
  try {
    token = decryptToken(row.token_ciphertext, row.token_iv, row.token_tag);
  } catch (err: any) {
    return { ok: false, expired: false, error: "Stored token could not be decrypted." };
  }
  const tokenExpiresAt: Date | null = row.token_expires_at
    ? new Date(row.token_expires_at)
    : null;
  let refreshToken: string | null = null;
  if (row.refresh_token_ciphertext && row.refresh_token_iv && row.refresh_token_tag) {
    try {
      refreshToken = decryptToken(
        row.refresh_token_ciphertext,
        row.refresh_token_iv,
        row.refresh_token_tag,
      );
    } catch {
      // Don't fail the whole refresh just because the refresh token is
      // unreadable — fall through to the normal path and we'll mark
      // expired if the access token is also dead.
      refreshToken = null;
    }
  }

  const markExpired = async (message: string): Promise<RefreshOutcome> => {
    // Token chain is fully dead — clear the snapshot and mark expired so the
    // UI can prompt for a reconnect. Keep the ciphertexts around for audit;
    // the next reconnect will overwrite them.
    await pool.query(
      `UPDATE user_adp_tokens
          SET snapshot_json = NULL,
              snapshot_fetched_at = NULL,
              token_expired_at = NOW(),
              updated_at = NOW()
        WHERE clerk_user_id = $1`,
      [clerkUserId],
    );
    return { ok: false, expired: true, error: message };
  };

  const writeSnapshot = async (
    players: CanonicalAdp[],
    fetchedAt: Date,
  ): Promise<void> => {
    await pool.query(
      `UPDATE user_adp_tokens
          SET snapshot_json = $2::jsonb,
              snapshot_label = $3,
              snapshot_fetched_at = $4,
              token_expired_at = NULL,
              updated_at = NOW()
        WHERE clerk_user_id = $1`,
      [clerkUserId, JSON.stringify(players), UNDERDOG_LABEL_BASE, fetchedAt],
    );
  };

  const writeRenewedTokens = async (tokens: UnderdogTokens): Promise<void> => {
    const access = encryptToken(tokens.accessToken);
    if (tokens.refreshToken) {
      const refresh = encryptToken(tokens.refreshToken);
      await pool.query(
        `UPDATE user_adp_tokens
            SET token_ciphertext = $2,
                token_iv = $3,
                token_tag = $4,
                refresh_token_ciphertext = $5,
                refresh_token_iv = $6,
                refresh_token_tag = $7,
                token_expires_at = $8,
                updated_at = NOW()
          WHERE clerk_user_id = $1`,
        [
          clerkUserId,
          access.ciphertext, access.iv, access.tag,
          refresh.ciphertext, refresh.iv, refresh.tag,
          tokens.expiresAt,
        ],
      );
    } else {
      await pool.query(
        `UPDATE user_adp_tokens
            SET token_ciphertext = $2,
                token_iv = $3,
                token_tag = $4,
                token_expires_at = $5,
                updated_at = NOW()
          WHERE clerk_user_id = $1`,
        [clerkUserId, access.ciphertext, access.iv, access.tag, tokens.expiresAt],
      );
    }
  };

  // Proactive renewal: when Underdog told us the access token's wall-clock
  // expiry and we're within the renewal threshold (default 1h) of it, skip
  // the access-token attempt and go straight to refresh. This makes daily
  // sweeps and manual /refresh truly silent instead of relying on a 401 to
  // trip the fallback path.
  const renewBeforeMs = Number(process.env.UNDERDOG_RENEW_BEFORE_EXPIRY_MS ?? 60 * 60 * 1000);
  const shouldRenewProactively =
    tokenExpiresAt !== null
    && refreshToken !== null
    && tokenExpiresAt.getTime() - Date.now() <= renewBeforeMs;

  if (shouldRenewProactively && refreshToken) {
    let renewed: UnderdogTokens;
    try {
      renewed = await refreshUnderdogTokens(refreshToken);
    } catch (renewErr: any) {
      if (renewErr instanceof UnderdogAuthError) {
        // Refresh token itself died — surface the reconnect nudge. (We
        // don't fall through to fetching with the access token: it's
        // already expired by the clock and would just 401 anyway.)
        return markExpired(renewErr.message);
      }
      // Transient renewal failure. If the access token *might* still be
      // alive (clock skew, lenient server-side expiry), one fallback
      // attempt is worth it before giving up for this sweep.
      try {
        const players = await fetchUnderdogAdp(token);
        const fetchedAt = new Date();
        await writeSnapshot(players, fetchedAt);
        return { ok: true, players, fetchedAt };
      } catch {
        return {
          ok: false,
          expired: false,
          error: renewErr?.message ?? "Couldn't renew Underdog session.",
        };
      }
    }
    try {
      const players = await fetchUnderdogAdp(renewed.accessToken);
      const fetchedAt = new Date();
      await writeRenewedTokens(renewed);
      await writeSnapshot(players, fetchedAt);
      return { ok: true, players, fetchedAt };
    } catch (retryErr: any) {
      if (retryErr instanceof UnderdogAuthError) {
        return markExpired(retryErr.message);
      }
      try { await writeRenewedTokens(renewed); } catch { /* best-effort */ }
      return {
        ok: false,
        expired: false,
        error: retryErr?.message ?? "Refresh failed after renewing session.",
      };
    }
  }

  try {
    const players = await fetchUnderdogAdp(token);
    const fetchedAt = new Date();
    await writeSnapshot(players, fetchedAt);
    return { ok: true, players, fetchedAt };
  } catch (err: any) {
    if (!(err instanceof UnderdogAuthError)) {
      return { ok: false, expired: false, error: err?.message ?? "Refresh failed." };
    }
    // Access token died. If we have a refresh token, try swapping it for a
    // new bearer before giving up. Successful renewal is invisible to the
    // user — no "expired, sign in again" UI.
    if (!refreshToken) {
      return markExpired(err.message);
    }
    let renewed: UnderdogTokens;
    try {
      renewed = await refreshUnderdogTokens(refreshToken);
    } catch (renewErr: any) {
      if (renewErr instanceof UnderdogAuthError) {
        return markExpired(renewErr.message);
      }
      // Transient network/shape problem — leave the user's stored state
      // untouched so the next sweep can try again.
      return {
        ok: false,
        expired: false,
        error: renewErr?.message ?? "Couldn't renew Underdog session.",
      };
    }
    try {
      const players = await fetchUnderdogAdp(renewed.accessToken);
      const fetchedAt = new Date();
      await writeRenewedTokens(renewed);
      await writeSnapshot(players, fetchedAt);
      return { ok: true, players, fetchedAt };
    } catch (retryErr: any) {
      if (retryErr instanceof UnderdogAuthError) {
        // Renewed token was rejected immediately — treat as fully expired.
        return markExpired(retryErr.message);
      }
      // Persist the renewed tokens even though the snapshot fetch failed
      // transiently — they're still valid and we don't want to throw them
      // away.
      try { await writeRenewedTokens(renewed); } catch { /* best-effort */ }
      return {
        ok: false,
        expired: false,
        error: retryErr?.message ?? "Refresh failed after renewing session.",
      };
    }
  }
}

/**
 * Background sweep: refresh every user whose snapshot is older than
 * `maxAgeHours` (or who has no snapshot but has a stored token and isn't
 * already flagged expired). Called by the in-process scheduler.
 */
export async function refreshAllUserSnapshots(
  maxAgeHours: number = 24,
): Promise<{ attempted: number; refreshed: number; expired: number; failed: number }> {
  await ensureSchema();
  // Pick rows that have a token, aren't already flagged expired, and either
  // (a) have no snapshot yet, (b) have a stale snapshot, or (c) have an
  // access token whose recorded expiry is inside the proactive-renewal
  // window. Case (c) catches users whose token is about to die but whose
  // snapshot is still technically fresh — we want to renew silently before
  // a real fetch ever sees a 401.
  const renewBeforeMs = Number(process.env.UNDERDOG_RENEW_BEFORE_EXPIRY_MS ?? 60 * 60 * 1000);
  const renewBeforeSeconds = Math.max(0, Math.floor(renewBeforeMs / 1000));
  const { rows } = await pool.query(
    `SELECT clerk_user_id
       FROM user_adp_tokens
      WHERE token_expired_at IS NULL
        AND (
          snapshot_fetched_at IS NULL
          OR snapshot_fetched_at < NOW() - ($1 || ' hours')::interval
          OR (
            token_expires_at IS NOT NULL
            AND token_expires_at < NOW() + ($2 || ' seconds')::interval
          )
        )`,
    [String(maxAgeHours), String(renewBeforeSeconds)],
  );
  let refreshed = 0;
  let expired = 0;
  let failed = 0;
  for (const row of rows) {
    const outcome = await refreshUserSnapshot(row.clerk_user_id);
    if (outcome.ok) refreshed++;
    else if (outcome.expired) expired++;
    else failed++;
  }
  return { attempted: rows.length, refreshed, expired, failed };
}

// ─── Auth middleware ───────────────────────────────────────────────────────────

function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) return res.status(401).json({ error: "Unauthorized" });
  req.userId = userId;
  next();
}

// ─── Public-facing accessor (used by /api/draft/adp) ───────────────────────────

/**
 * Returns the current user's personal Underdog ADP snapshot, or null when
 * they haven't connected an account or haven't fetched one yet. Read-only
 * — does NOT trigger a refresh. Safe to call on every /api/draft/adp hit.
 */
export async function getUserAdpSnapshot(userId: string): Promise<{
  players: CanonicalAdp[];
  label: string;
  fetchedAt: string;
} | null> {
  try {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT snapshot_json, snapshot_label, snapshot_fetched_at
         FROM user_adp_tokens
        WHERE clerk_user_id = $1
          AND snapshot_json IS NOT NULL
        LIMIT 1`,
      [userId],
    );
    if (rows.length === 0) return null;
    const row = rows[0];
    const players = row.snapshot_json as CanonicalAdp[];
    if (!Array.isArray(players) || players.length === 0) return null;
    return {
      players,
      label: row.snapshot_label ?? UNDERDOG_LABEL_BASE,
      fetchedAt: row.snapshot_fetched_at?.toISOString?.() ?? new Date(row.snapshot_fetched_at).toISOString(),
    };
  } catch (err) {
    console.error("[user-adp] getUserAdpSnapshot error:", err);
    return null;
  }
}

// ─── Routes ────────────────────────────────────────────────────────────────────

// GET /api/user/adp/status — does this user have a token + snapshot?
router.get("/status", requireAuth, async (req: any, res): Promise<any> => {
  try {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT (token_ciphertext IS NOT NULL) AS has_token,
              snapshot_label,
              snapshot_fetched_at,
              token_expired_at,
              jsonb_array_length(COALESCE(snapshot_json, '[]'::jsonb)) AS player_count
         FROM user_adp_tokens
        WHERE clerk_user_id = $1`,
      [req.userId],
    );
    if (rows.length === 0) {
      return res.json({ hasToken: false, tokenExpired: false, snapshot: null });
    }
    const row = rows[0];
    res.json({
      hasToken: row.has_token === true,
      tokenExpired: row.token_expired_at != null,
      snapshot: row.snapshot_fetched_at
        ? {
            label: row.snapshot_label ?? UNDERDOG_LABEL_BASE,
            fetchedAt: row.snapshot_fetched_at,
            playerCount: row.player_count ?? 0,
          }
        : null,
    });
  } catch (err) {
    console.error("[user-adp] /status error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

/**
 * Verify the supplied bearer by calling Underdog, then persist the encrypted
 * token + the fresh snapshot. Shared by the manual-paste and sign-in routes.
 */
async function persistTokenAndSnapshot(
  clerkUserId: string,
  token: string,
  refreshToken: string | null = null,
  expiresAt: Date | null = null,
): Promise<
  | { ok: true; snapshot: { label: string; fetchedAt: string; playerCount: number } }
  | { ok: false; status: number; error: string }
> {
  const { ciphertext, iv, tag } = encryptToken(token);
  // Refresh token is optional — manual-paste flows don't have one. When
  // present we store it encrypted so the daily sweep can silently renew the
  // bearer before the user sees an "expired" prompt.
  const refresh = refreshToken ? encryptToken(refreshToken) : null;
  let snapshot: CanonicalAdp[];
  try {
    snapshot = await fetchUnderdogAdp(token);
  } catch (err: any) {
    return {
      ok: false,
      status: err instanceof UnderdogAuthError ? 401 : 400,
      error: err?.message ?? "Couldn't reach Underdog with that token.",
    };
  }
  const fetchedAt = new Date();
  await pool.query(
    `INSERT INTO user_adp_tokens
       (clerk_user_id, token_ciphertext, token_iv, token_tag,
        refresh_token_ciphertext, refresh_token_iv, refresh_token_tag,
        snapshot_json, snapshot_label, snapshot_fetched_at,
        token_expires_at, token_expired_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, NULL, NOW())
     ON CONFLICT (clerk_user_id) DO UPDATE
       SET token_ciphertext = EXCLUDED.token_ciphertext,
           token_iv = EXCLUDED.token_iv,
           token_tag = EXCLUDED.token_tag,
           refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
           refresh_token_iv = EXCLUDED.refresh_token_iv,
           refresh_token_tag = EXCLUDED.refresh_token_tag,
           snapshot_json = EXCLUDED.snapshot_json,
           snapshot_label = EXCLUDED.snapshot_label,
           snapshot_fetched_at = EXCLUDED.snapshot_fetched_at,
           token_expires_at = EXCLUDED.token_expires_at,
           token_expired_at = NULL,
           updated_at = NOW()`,
    [
      clerkUserId,
      ciphertext,
      iv,
      tag,
      refresh?.ciphertext ?? null,
      refresh?.iv ?? null,
      refresh?.tag ?? null,
      JSON.stringify(snapshot),
      UNDERDOG_LABEL_BASE,
      fetchedAt,
      expiresAt,
    ],
  );
  return {
    ok: true,
    snapshot: {
      label: UNDERDOG_LABEL_BASE,
      fetchedAt: fetchedAt.toISOString(),
      playerCount: snapshot.length,
    },
  };
}

// POST /api/user/adp/token — { token: string } — encrypt & store, then try
// a single fetch+cache so the user gets immediate feedback on whether the
// token works.
router.post("/token", requireAuth, async (req: any, res): Promise<any> => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (token.length < 16) {
    return res.status(400).json({ error: "Token looks too short to be valid." });
  }
  if (token.length > 4000) {
    return res.status(400).json({ error: "Token is too long." });
  }
  try {
    await ensureSchema();
    const outcome = await persistTokenAndSnapshot(req.userId, token);
    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error, hasToken: false });
    }
    res.json({ ok: true, hasToken: true, snapshot: outcome.snapshot });
  } catch (err: any) {
    console.error("[user-adp] POST /token error:", err);
    res.status(500).json({ error: "Failed to store token." });
  }
});

// POST /api/user/adp/sign-in — { email, password } — exchange Underdog
// credentials for a bearer server-side, then persist + snapshot using the
// same path as the manual paste flow. The password is forwarded once to
// Underdog and never logged or stored.
//
// If Underdog responds with a two-factor challenge, this returns a 200 with
// { mfaRequired: true, challenge: { key, factor, hint } } so the client can
// prompt the user for their 6-digit code and submit it to /sign-in/challenge.
router.post("/sign-in", requireAuth, async (req: any, res): Promise<any> => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Please enter a valid email address." });
  }
  if (password.length < 6 || password.length > 200) {
    return res.status(400).json({ error: "Please enter your Underdog password." });
  }
  try {
    await ensureSchema();
    let tokens: UnderdogTokens;
    try {
      tokens = await signInToUnderdog(email, password);
    } catch (err: any) {
      if (err instanceof UnderdogMfaChallenge) {
        // Stash the credentials in memory so we can transparently re-issue
        // the challenge if the user asks to resend the code. Wiped on
        // verification success, terminal failure, or 10-minute timeout.
        rememberPendingMfa(req.userId, email, password, err.challengeKey);
        return res.json({
          ok: false,
          mfaRequired: true,
          hasToken: false,
          challenge: {
            key: err.challengeKey,
            factor: err.factor,
            hint: err.hint,
          },
        });
      }
      // Sign-in failed before we ever got a challenge — drop any stale cache.
      clearPendingMfa(req.userId);
      const status = err instanceof UnderdogAuthError ? 401 : 502;
      return res.status(status).json({
        error: err?.message ?? "Couldn't sign in to Underdog.",
        hasToken: false,
      });
    }
    const outcome = await persistTokenAndSnapshot(req.userId, tokens.accessToken, tokens.refreshToken, tokens.expiresAt);
    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error, hasToken: false });
    }
    res.json({ ok: true, hasToken: true, snapshot: outcome.snapshot });
  } catch (err: any) {
    console.error("[user-adp] POST /sign-in error:", err);
    res.status(500).json({ error: "Sign-in failed." });
  }
});

// POST /api/user/adp/sign-in/challenge — { challengeKey, code } — submit the
// 6-digit code from the user's authenticator/SMS to finish a two-factor
// sign-in started by POST /sign-in.
router.post("/sign-in/challenge", requireAuth, async (req: any, res): Promise<any> => {
  const challengeKey = typeof req.body?.challengeKey === "string" ? req.body.challengeKey.trim() : "";
  const codeRaw = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  const code = codeRaw.replace(/\s+/g, "");
  if (challengeKey.length === 0 || challengeKey.length > 4000) {
    return res.status(400).json({ error: "Missing or invalid challenge — start the sign-in again." });
  }
  if (!/^\d{4,8}$/.test(code)) {
    return res.status(400).json({ error: "Enter the numeric code Underdog sent you (usually 6 digits)." });
  }
  try {
    await ensureSchema();
    let tokens: UnderdogTokens;
    try {
      tokens = await verifyUnderdogMfa(challengeKey, code);
    } catch (err: any) {
      const status = err instanceof UnderdogAuthError ? 401 : 502;
      return res.status(status).json({
        error: err?.message ?? "Couldn't verify that code with Underdog.",
        hasToken: false,
      });
    }
    // Successful verification — wipe the cached credentials immediately.
    clearPendingMfa(req.userId);
    const outcome = await persistTokenAndSnapshot(req.userId, tokens.accessToken, tokens.refreshToken, tokens.expiresAt);
    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error, hasToken: false });
    }
    res.json({ ok: true, hasToken: true, snapshot: outcome.snapshot });
  } catch (err: any) {
    console.error("[user-adp] POST /sign-in/challenge error:", err);
    res.status(500).json({ error: "Verification failed." });
  }
});

// POST /api/user/adp/sign-in/resend — re-issue a verification code by
// transparently re-running the original sign-in with the credentials we
// cached in memory when the first MFA challenge fired. Returns a fresh
// challenge handle the client should swap in. Server-side cooldown prevents
// hammering Underdog's MFA dispatch.
router.post("/sign-in/resend", requireAuth, async (req: any, res): Promise<any> => {
  const pending = getPendingMfa(req.userId);
  if (!pending) {
    return res.status(410).json({
      error: "Your sign-in attempt has expired — start over with your email and password.",
      expired: true,
    });
  }
  const now = Date.now();
  const elapsed = now - pending.lastResendAt;
  if (elapsed < RESEND_COOLDOWN_MS) {
    const retryAfter = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).json({
      error: `Please wait ${retryAfter}s before requesting another code.`,
      retryAfter,
    });
  }
  try {
    let tokens: UnderdogTokens | null = null;
    try {
      tokens = await signInToUnderdog(pending.email, pending.password);
    } catch (err: any) {
      if (err instanceof UnderdogMfaChallenge) {
        // Expected path — Underdog issued a new challenge (and dispatched a
        // new code). Refresh the cached entry with the new key and bump the
        // cooldown timer.
        pending.challengeKey = err.challengeKey;
        pending.lastResendAt = now;
        pending.expiresAt = now + PENDING_MFA_TTL_MS;
        pendingMfa.set(req.userId, pending);
        return res.json({
          ok: true,
          challenge: {
            key: err.challengeKey,
            factor: err.factor,
            hint: err.hint,
          },
          cooldownMs: RESEND_COOLDOWN_MS,
        });
      }
      // Auth or transport error — wipe the cache so the user has to start
      // over rather than being trapped on the MFA screen.
      clearPendingMfa(req.userId);
      const status = err instanceof UnderdogAuthError ? 401 : 502;
      return res.status(status).json({
        error: err?.message ?? "Couldn't ask Underdog to resend the code.",
      });
    }
    // Underdog skipped the MFA step entirely on retry (e.g. account no
    // longer requires it). Persist the tokens and tell the client to
    // finish.
    clearPendingMfa(req.userId);
    if (!tokens) {
      return res.status(502).json({ error: "Underdog didn't return a token or challenge." });
    }
    const outcome = await persistTokenAndSnapshot(req.userId, tokens.accessToken, tokens.refreshToken, tokens.expiresAt);
    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }
    return res.json({ ok: true, signedIn: true, snapshot: outcome.snapshot });
  } catch (err: any) {
    console.error("[user-adp] POST /sign-in/resend error:", err);
    res.status(500).json({ error: "Couldn't resend the verification code." });
  }
});

// DELETE /api/user/adp/token — remove the user's token + cached snapshot.
router.delete("/token", requireAuth, async (req: any, res) => {
  try {
    await ensureSchema();
    await pool.query(
      `DELETE FROM user_adp_tokens WHERE clerk_user_id = $1`,
      [req.userId],
    );
    res.json({ ok: true, hasToken: false });
  } catch (err) {
    console.error("[user-adp] DELETE /token error:", err);
    res.status(500).json({ error: "Failed to remove token." });
  }
});

// POST /api/user/adp/refresh — re-fetch using the stored token.
router.post("/refresh", requireAuth, async (req: any, res): Promise<any> => {
  try {
    const outcome = await refreshUserSnapshot(req.userId);
    if (!outcome.ok) {
      // 401 surfaces "expired" so the client can show the reconnect nudge;
      // any other failure is a transient 400.
      return res
        .status(outcome.expired ? 401 : 400)
        .json({ error: outcome.error, tokenExpired: outcome.expired });
    }
    res.json({
      ok: true,
      snapshot: {
        label: UNDERDOG_LABEL_BASE,
        fetchedAt: outcome.fetchedAt.toISOString(),
        playerCount: outcome.players.length,
      },
    });
  } catch (err) {
    console.error("[user-adp] POST /refresh error:", err);
    res.status(500).json({ error: "Refresh failed." });
  }
});

export default router;
