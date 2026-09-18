import { Router, type IRouter } from "express";
import { Pool } from "pg";
import { requireAuth, requireAdmin } from "../lib/adminAuth";
import { getEmailProvider } from "../lib/email/provider";
import { LAUNCH_SUBJECT, LAUNCH_HTML } from "../lib/email/launchNewsletter";
import { logger } from "../lib/logger";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router: IRouter = Router();

router.use(requireAuth, requireAdmin);

const AUDIENCES = ["all", "founders", "premium", "free", "beta"] as const;
type Audience = (typeof AUDIENCES)[number];

/**
 * Audience → SQL filter over users. All audiences require a stored email.
 * "beta" is the backwards-compatible internal ID for accounts created before
 * the Founder deadline; user-facing clients label this the Launch cohort.
 */
const FOUNDER_DEADLINE_ISO = "2026-08-17T16:00:00Z";

function audienceWhere(audience: Audience): { where: string; params: unknown[] } {
  const base = "email IS NOT NULL AND email <> ''";
  switch (audience) {
    case "all":
      return { where: base, params: [] };
    case "founders":
      return { where: `${base} AND is_founder = TRUE`, params: [] };
    case "premium":
      return { where: `${base} AND (plan = 'premium' OR is_founder = TRUE)`, params: [] };
    case "free":
      return { where: `${base} AND plan = 'free' AND is_founder = FALSE`, params: [] };
    case "beta":
      return { where: `${base} AND first_seen_at < $1`, params: [FOUNDER_DEADLINE_ISO] };
  }
}

// POST /founders/backfill — grant founder status to every existing account.
// One-off admin action for making all prior signups founders.
router.post("/founders/backfill", async (_req: any, res) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE users SET is_founder = TRUE, founder_granted_at = NOW(), plan = 'founder'
       WHERE is_founder = FALSE`,
    );
    // Repair the plan label for any founders still cached as 'free'.
    await pool.query(`UPDATE users SET plan = 'founder' WHERE is_founder = TRUE AND plan <> 'founder'`);
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS total FROM users WHERE is_founder = TRUE`,
    );
    logger.info({ granted: rowCount }, "[admin-email] founder backfill");
    return res.json({ ok: true, granted: rowCount ?? 0, totalFounders: rows[0].total });
  } catch (err) {
    logger.error({ err }, "[admin-email] founder backfill error");
    return res.status(500).json({ error: "Backfill failed" });
  }
});

// POST /users/:clerkUserId/plan — per-account plan management.
// Actions: grant_founder (permanent lifetime premium), grant_premium (comped
// premium, revocable), revoke_premium (remove the comp; Stripe subs unaffected).
router.post("/users/:clerkUserId/plan", async (req: any, res) => {
  const { clerkUserId } = req.params;
  const action = req.body?.action as string;
  try {
    let result;
    if (action === "grant_founder") {
      result = await pool.query(
        `UPDATE users SET is_founder = TRUE, plan = 'founder',
                founder_granted_at = COALESCE(founder_granted_at, NOW())
         WHERE clerk_user_id = $1 RETURNING clerk_user_id`,
        [clerkUserId],
      );
    } else if (action === "grant_premium") {
      result = await pool.query(
        `UPDATE users SET comp_premium = TRUE,
                plan = CASE WHEN is_founder THEN 'founder' ELSE 'premium' END
         WHERE clerk_user_id = $1 RETURNING clerk_user_id`,
        [clerkUserId],
      );
    } else if (action === "revoke_premium") {
      result = await pool.query(
        `UPDATE users SET comp_premium = FALSE,
                plan = CASE WHEN is_founder THEN 'founder'
                            WHEN subscription_status IN ('active','trialing','past_due') THEN 'premium'
                            ELSE 'free' END
         WHERE clerk_user_id = $1 RETURNING clerk_user_id`,
        [clerkUserId],
      );
    } else {
      return res.status(400).json({ error: "Unknown action" });
    }
    if (!result.rowCount) return res.status(404).json({ error: "User not found" });
    logger.info({ clerkUserId, action }, "[admin-email] plan change");
    return res.json({ ok: true });
  } catch (err) {
    logger.error({ err, clerkUserId, action }, "[admin-email] plan change error");
    return res.status(500).json({ error: "Plan change failed" });
  }
});

// GET /users — registered users for the admin table (optionally filtered)
router.get("/users", async (req: any, res) => {
  try {
    const audience = (req.query.audience as string) || "all";
    if (!AUDIENCES.includes(audience as Audience)) {
      return res.status(400).json({ error: "Unknown audience" });
    }
    const { where, params } = audienceWhere(audience as Audience);
    const { rows } = await pool.query(
      `SELECT clerk_user_id, email, first_name, last_name, plan, is_founder, comp_premium,
              subscription_status, first_seen_at, last_seen_at
       FROM users
       WHERE ${where}
       ORDER BY first_seen_at DESC`,
      params,
    );
    return res.json({ users: rows });
  } catch (err) {
    logger.error({ err }, "[admin-email] users error");
    return res.status(500).json({ error: "Failed to load users" });
  }
});

// GET /template/launch — prefill for the first newsletter
router.get("/template/launch", (_req, res) => {
  res.json({ subject: LAUNCH_SUBJECT, html: LAUNCH_HTML });
});

// GET /campaigns — send history
router.get("/campaigns", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, subject, audience, status, recipient_count, sent_count, error, created_at, sent_at
       FROM email_campaigns ORDER BY created_at DESC LIMIT 50`,
    );
    res.json({ campaigns: rows });
  } catch (err) {
    logger.error({ err }, "[admin-email] campaigns error");
    res.status(500).json({ error: "Failed to load campaigns" });
  }
});

function validateEmailBody(body: any): { subject: string; html: string } | null {
  const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
  const html = typeof body?.html === "string" ? body.html.trim() : "";
  if (!subject || !html) return null;
  return { subject, html };
}

// POST /test — send a single test email to the admin (or a provided address)
router.post("/test", async (req: any, res) => {
  const parsed = validateEmailBody(req.body);
  if (!parsed) return res.status(400).json({ error: "Subject and body are required" });
  const to =
    typeof req.body?.to === "string" && req.body.to.includes("@")
      ? req.body.to.trim()
      : process.env.ADMIN_EMAIL;
  if (!to) return res.status(400).json({ error: "No test recipient available" });
  try {
    const result = await getEmailProvider().send({ to, ...parsed });
    if (!result.ok) return res.status(502).json({ error: result.error ?? "Send failed" });
    return res.json({ ok: true, to });
  } catch (err: any) {
    logger.error({ err }, "[admin-email] test send error");
    return res.status(500).json({ error: err?.message ?? "Send failed" });
  }
});

// POST /send — send a campaign to an audience
router.post("/send", async (req: any, res) => {
  const parsed = validateEmailBody(req.body);
  if (!parsed) return res.status(400).json({ error: "Subject and body are required" });
  const audience = req.body?.audience as Audience;
  if (!AUDIENCES.includes(audience)) {
    return res.status(400).json({ error: "Unknown audience" });
  }

  try {
    const { where, params } = audienceWhere(audience);
    const { rows } = await pool.query(
      `SELECT DISTINCT LOWER(email) AS email FROM users WHERE ${where}`,
      params,
    );
    const recipients = rows.map((r) => r.email as string);
    if (recipients.length === 0) {
      return res.status(400).json({ error: "No recipients match this audience" });
    }

    const {
      rows: [campaign],
    } = await pool.query(
      `INSERT INTO email_campaigns (subject, body_html, audience, status, recipient_count)
       VALUES ($1, $2, $3, 'sending', $4) RETURNING id`,
      [parsed.subject, parsed.html, audience, recipients.length],
    );

    const provider = getEmailProvider();
    let sent = 0;
    let lastError: string | null = null;
    try {
      for (let i = 0; i < recipients.length; i += 100) {
        const chunk = recipients.slice(i, i + 100);
        const results = await provider.sendBatch(
          chunk.map((to) => ({ to, subject: parsed.subject, html: parsed.html })),
        );
        sent += results.filter((r) => r.ok).length;
        lastError = results.find((r) => !r.ok)?.error ?? lastError;
      }
    } catch (err: any) {
      // Never leave the campaign stuck in "sending" — record what happened.
      lastError = err?.message ?? "Unexpected send failure";
    }

    const status = sent === recipients.length ? "sent" : sent > 0 ? "partial" : "failed";
    await pool.query(
      `UPDATE email_campaigns SET status = $1, sent_count = $2, error = $3, sent_at = NOW() WHERE id = $4`,
      [status, sent, lastError, campaign.id],
    );

    if (status === "failed") {
      return res.status(502).json({ error: lastError ?? "All sends failed", campaignId: campaign.id });
    }
    return res.json({ ok: true, campaignId: campaign.id, sent, total: recipients.length, status });
  } catch (err: any) {
    logger.error({ err }, "[admin-email] send error");
    return res.status(500).json({ error: err?.message ?? "Send failed" });
  }
});

export default router;
