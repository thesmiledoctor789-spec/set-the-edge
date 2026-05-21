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
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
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
const UNDERDOG_LABEL_BASE = "Underdog Best Ball (your account)";

type CanonicalAdp = { rank: number; name: string; position: string; team: string | null; adp: number };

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
      throw new Error("Underdog rejected the session token (401/403). It may have expired — copy a fresh one from your browser.");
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
              jsonb_array_length(COALESCE(snapshot_json, '[]'::jsonb)) AS player_count
         FROM user_adp_tokens
        WHERE clerk_user_id = $1`,
      [req.userId],
    );
    if (rows.length === 0) {
      return res.json({ hasToken: false, snapshot: null });
    }
    const row = rows[0];
    res.json({
      hasToken: row.has_token === true,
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
    const { ciphertext, iv, tag } = encryptToken(token);
    // Attempt a live fetch BEFORE persisting, so a bad token is rejected
    // up front (no point storing a token we know won't work). We persist
    // the snapshot too if it succeeds.
    let snapshot: CanonicalAdp[] | null = null;
    let fetchError: string | null = null;
    try {
      snapshot = await fetchUnderdogAdp(token);
    } catch (err: any) {
      fetchError = err?.message ?? String(err);
    }

    // If fetch failed, refuse to store — surface the error to the user.
    if (!snapshot) {
      return res.status(400).json({
        error: fetchError ?? "Couldn't reach Underdog with that token.",
        hasToken: false,
      });
    }

    const fetchedAt = new Date();
    await pool.query(
      `INSERT INTO user_adp_tokens
         (clerk_user_id, token_ciphertext, token_iv, token_tag,
          snapshot_json, snapshot_label, snapshot_fetched_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, NOW())
       ON CONFLICT (clerk_user_id) DO UPDATE
         SET token_ciphertext = EXCLUDED.token_ciphertext,
             token_iv = EXCLUDED.token_iv,
             token_tag = EXCLUDED.token_tag,
             snapshot_json = EXCLUDED.snapshot_json,
             snapshot_label = EXCLUDED.snapshot_label,
             snapshot_fetched_at = EXCLUDED.snapshot_fetched_at,
             updated_at = NOW()`,
      [
        req.userId,
        ciphertext,
        iv,
        tag,
        JSON.stringify(snapshot),
        UNDERDOG_LABEL_BASE,
        fetchedAt,
      ],
    );

    res.json({
      ok: true,
      hasToken: true,
      snapshot: {
        label: UNDERDOG_LABEL_BASE,
        fetchedAt: fetchedAt.toISOString(),
        playerCount: snapshot.length,
      },
    });
  } catch (err: any) {
    console.error("[user-adp] POST /token error:", err);
    res.status(500).json({ error: "Failed to store token." });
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
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT token_ciphertext, token_iv, token_tag
         FROM user_adp_tokens
        WHERE clerk_user_id = $1`,
      [req.userId],
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "No Underdog token connected." });
    }
    const row = rows[0];
    const token = decryptToken(row.token_ciphertext, row.token_iv, row.token_tag);

    let snapshot: CanonicalAdp[];
    try {
      snapshot = await fetchUnderdogAdp(token);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message ?? "Refresh failed." });
    }

    const fetchedAt = new Date();
    await pool.query(
      `UPDATE user_adp_tokens
          SET snapshot_json = $2::jsonb,
              snapshot_label = $3,
              snapshot_fetched_at = $4,
              updated_at = NOW()
        WHERE clerk_user_id = $1`,
      [req.userId, JSON.stringify(snapshot), UNDERDOG_LABEL_BASE, fetchedAt],
    );

    res.json({
      ok: true,
      snapshot: {
        label: UNDERDOG_LABEL_BASE,
        fetchedAt: fetchedAt.toISOString(),
        playerCount: snapshot.length,
      },
    });
  } catch (err) {
    console.error("[user-adp] POST /refresh error:", err);
    res.status(500).json({ error: "Refresh failed." });
  }
});

export default router;
