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

router.get("/", requireAuth, async (req: any, res) => {
  try {
    const includeState = req.query.includeState === "true";
    const cols = includeState
      ? "id, state, picks_count, total_rounds, started_at, updated_at"
      : "id, picks_count, total_rounds, started_at, updated_at";
    const { rows } = await pool.query(
      `SELECT ${cols} FROM user_drafts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 150`,
      [req.userId]
    );
    return res.json({ drafts: rows });
  } catch (err) {
    return res.status(500).json({ error: "Database error" });
  }
});

router.get("/:id", requireAuth, async (req: any, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM user_drafts WHERE id = $1 AND user_id = $2",
      [req.params.id, req.userId]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    return res.json(rows[0]);
  } catch {
    return res.status(500).json({ error: "Database error" });
  }
});

router.put("/:id", requireAuth, async (req: any, res) => {
  try {
    const { state, picksCount, totalRounds, startedAt } = req.body;
    await pool.query(
      `INSERT INTO user_drafts (id, user_id, state, picks_count, total_rounds, started_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (id) DO UPDATE
         SET state = EXCLUDED.state,
             picks_count = EXCLUDED.picks_count,
             updated_at = NOW()
       WHERE user_drafts.user_id = $2`,
      [req.params.id, req.userId, JSON.stringify(state), picksCount ?? 0, totalRounds ?? 18, startedAt ?? new Date().toISOString()]
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "Database error" });
  }
});

router.delete("/:id", requireAuth, async (req: any, res) => {
  try {
    await pool.query(
      "DELETE FROM user_drafts WHERE id = $1 AND user_id = $2",
      [req.params.id, req.userId]
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "Database error" });
  }
});

export default router;
