import { Router } from "express";
import { Pool } from "pg";
import { requireAuth, requireAdmin, optionalAuth } from "../lib/adminAuth";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router = Router();

const CATEGORIES = ["general", "bug", "suggestion", "feature"] as const;

// Simple in-memory rate limiter: 5 submissions per 10 minutes per client.
// Proxy-aware: the app sits behind Replit's proxy, so use X-Forwarded-For.
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const submissions = new Map<string, number[]>();

function clientKey(req: any): string {
  if (req.userId) return `u:${req.userId}`;
  const xff = String(req.headers["x-forwarded-for"] ?? "");
  return `ip:${xff.split(",")[0].trim() || req.socket?.remoteAddress || "unknown"}`;
}

function rateLimited(req: any): boolean {
  const key = clientKey(req);
  const now = Date.now();
  const recent = (submissions.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    submissions.set(key, recent);
    return true;
  }
  recent.push(now);
  submissions.set(key, recent);
  if (submissions.size > 10000) {
    // Prune stale entries so the map can't grow unbounded.
    for (const [k, v] of submissions) {
      if (v.every((t) => now - t >= RATE_WINDOW_MS)) submissions.delete(k);
    }
  }
  return false;
}

// POST /api/feedback — submit feedback. Signed-in users are identified;
// logged-out visitors may submit anonymously.
router.post("/", optionalAuth, async (req: any, res) => {
  try {
    const { message, email, firstName, lastName, rating, category, page, browser, version } =
      req.body ?? {};
    if (!message || typeof message !== "string" || message.trim().length === 0) {
      return res.status(400).json({ error: "Message is required" });
    }
    if (rateLimited(req)) {
      return res.status(429).json({ error: "Too many submissions. Try again in a few minutes." });
    }
    const safeRating =
      Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
    const safeCategory = CATEGORIES.includes(category) ? category : "general";
    const clip = (v: unknown, max: number) =>
      typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

    if (req.userId) {
      // Upsert user record for signed-in submitters
      await pool.query(
        `INSERT INTO users (clerk_user_id, email, first_name, last_name, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())
         ON CONFLICT (clerk_user_id) DO UPDATE
         SET email = COALESCE(EXCLUDED.email, users.email),
             first_name = COALESCE(EXCLUDED.first_name, users.first_name),
             last_name = COALESCE(EXCLUDED.last_name, users.last_name),
             last_seen_at = NOW()`,
        [req.userId, email || null, firstName || null, lastName || null]
      );
    }

    await pool.query(
      `INSERT INTO feedback (clerk_user_id, email, message, rating, category, page, browser, app_version, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
      [
        req.userId ?? null,
        req.userId ? email || null : null,
        message.trim().slice(0, 5000),
        safeRating,
        safeCategory,
        clip(page, 300),
        clip(browser, 300),
        clip(version, 50),
      ]
    );

    return res.json({ ok: true });
  } catch (err) {
    console.error("[feedback] POST error:", err);
    return res.status(500).json({ error: "Failed to submit feedback" });
  }
});

// GET /api/feedback — view all feedback (admin only)
router.get("/", requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT f.id, f.clerk_user_id, f.email, f.message, f.rating, f.category,
              f.page, f.browser, f.app_version, f.submitted_at,
              u.first_name, u.last_name
       FROM feedback f
       LEFT JOIN users u ON u.clerk_user_id = f.clerk_user_id
       ORDER BY f.submitted_at DESC`
    );
    res.json({ feedback: rows });
  } catch (err) {
    console.error("[feedback] GET error:", err);
    res.status(500).json({ error: "Failed to fetch feedback" });
  }
});

// GET /api/feedback/users — list all registered users (admin only)
router.get("/users", requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.clerk_user_id, u.email, u.first_name, u.last_name,
              u.first_seen_at, u.last_seen_at,
              COUNT(d.id)::int AS draft_count
       FROM users u
       LEFT JOIN user_drafts d ON d.user_id = u.clerk_user_id
       GROUP BY u.clerk_user_id, u.email, u.first_name, u.last_name,
                u.first_seen_at, u.last_seen_at
       ORDER BY u.first_seen_at ASC`
    );
    res.json({ users: rows });
  } catch (err) {
    console.error("[feedback] GET /users error:", err);
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

// POST /api/feedback/register — upsert user record on sign-in (auth required)
router.post("/register", requireAuth, async (req: any, res) => {
  try {
    const { email, firstName, lastName } = req.body;
    await pool.query(
      `INSERT INTO users (clerk_user_id, email, first_name, last_name, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       ON CONFLICT (clerk_user_id) DO UPDATE
       SET email = COALESCE(EXCLUDED.email, users.email),
           first_name = COALESCE(EXCLUDED.first_name, users.first_name),
           last_name = COALESCE(EXCLUDED.last_name, users.last_name),
           last_seen_at = NOW()`,
      [req.userId, email || null, firstName || null, lastName || null]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("[feedback] register error:", err);
    res.status(500).json({ error: "Failed to register user" });
  }
});

export default router;
