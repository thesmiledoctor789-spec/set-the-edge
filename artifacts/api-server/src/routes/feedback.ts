import { Router } from "express";
import { Pool } from "pg";
import { getAuth } from "@clerk/express";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router = Router();

function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) return res.status(401).json({ error: "Unauthorized" });
  req.userId = userId;
  next();
}

async function requireAdmin(req: any, res: any, next: any) {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) return res.status(403).json({ error: "Admin not configured" });
  try {
    const { rows } = await pool.query(
      `SELECT email FROM users WHERE clerk_user_id = $1 LIMIT 1`,
      [req.userId]
    );
    const userEmail = rows[0]?.email ?? null;
    if (!userEmail || userEmail.toLowerCase() !== adminEmail.toLowerCase()) {
      return res.status(403).json({ error: "Forbidden" });
    }
    next();
  } catch {
    return res.status(500).json({ error: "Admin check failed" });
  }
}

// POST /api/feedback — submit feedback (signed-in users only)
router.post("/", requireAuth, async (req: any, res) => {
  try {
    const { message, email, firstName, lastName } = req.body;
    if (!message || typeof message !== "string" || message.trim().length === 0) {
      return res.status(400).json({ error: "Message is required" });
    }

    // Upsert user record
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

    await pool.query(
      `INSERT INTO feedback (clerk_user_id, email, message, submitted_at)
       VALUES ($1, $2, $3, NOW())`,
      [req.userId, email || null, message.trim()]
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
      `SELECT f.id, f.clerk_user_id, f.email, f.message, f.submitted_at,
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
