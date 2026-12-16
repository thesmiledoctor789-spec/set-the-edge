import express, { Router } from "express";
import { randomUUID } from "crypto";
import { Pool } from "pg";
import { requireAuth, requireAdmin, optionalAuth } from "../lib/adminAuth";
import {
  ObjectStorageService,
  ObjectNotFoundError,
  objectStorageClient,
} from "../lib/objectStorage";
import { ensureUser } from "../lib/entitlements";
import { contextFromHeaders } from "../lib/analyticsEnvelope";
import { getEmailProvider } from "../lib/email/provider";
import { sanitizeTelemetryUrl } from "@workspace/access/analytics-privacy";
import { logger } from "../lib/logger";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router = Router();

const CATEGORIES = ["general", "bug", "suggestion", "feature"] as const;

/** True when a feedback page belongs to a retired, hidden product surface. */
export function isRetiredProductPage(page: unknown): boolean {
  if (typeof page !== "string" || !page) return false;
  try {
    const path = page.startsWith("http") ? new URL(page).pathname : page;
    return path.replace(/^\/+/, "").split("/")[0]?.toLowerCase() === "vegas-value";
  } catch {
    return false;
  }
}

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

function rateLimited(req: any, kind: string = "fb"): boolean {
  const key = `${kind}:${clientKey(req)}`;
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

const objectStorage = new ObjectStorageService();
const SCREENSHOT_TYPES = ["image/png", "image/jpeg"];
const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/** Resolve the GCS File handle for a screenshot upload id under the private dir. */
function screenshotFile(id: string) {
  let dir = objectStorage.getPrivateObjectDir();
  if (dir.endsWith("/")) dir = dir.slice(0, -1);
  const parts = `${dir}/uploads/${id}`.replace(/^\//, "").split("/");
  const bucketName = parts[0];
  const objectName = parts.slice(1).join("/");
  return objectStorageClient.bucket(bucketName).file(objectName);
}

/** Validate actual image content by magic bytes, not client-claimed type. */
function sniffImageType(buf: Buffer): "image/png" | "image/jpeg" | null {
  if (
    buf.length > 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

// POST /api/feedback/screenshot — upload a bug-report screenshot through the
// API. The server enforces the 5 MB cap (raw body limit) and validates the
// actual image signature before writing anything to object storage, so the
// storage layer only ever receives verified PNG/JPG bytes.
router.post(
  "/screenshot",
  optionalAuth,
  express.raw({ type: ["image/png", "image/jpeg"], limit: SCREENSHOT_MAX_BYTES }),
  async (req: any, res) => {
    try {
      // Separate limiter bucket from feedback submission so one attached
      // report consumes one logical quota of each.
      if (rateLimited(req, "shot")) {
        return res.status(429).json({ error: "Too many submissions. Try again in a few minutes." });
      }
      const body: Buffer | undefined = Buffer.isBuffer(req.body) ? req.body : undefined;
      if (!body || body.length === 0) {
        return res.status(400).json({ error: "Screenshot must be a PNG or JPG image" });
      }
      const sniffed = sniffImageType(body);
      if (!sniffed) {
        return res.status(400).json({ error: "Screenshot must be a PNG or JPG image" });
      }
      const id = randomUUID();
      const file = screenshotFile(id);
      await file.save(body, {
        contentType: sniffed,
        resumable: false,
        metadata: {
          metadata: {
            "custom:aclPolicy": JSON.stringify({
              owner: req.userId ?? "anonymous",
              visibility: "private",
            }),
          },
        },
      });
      return res.json({ objectPath: `/objects/uploads/${id}` });
    } catch (err: any) {
      if (err?.type === "entity.too.large") {
        return res.status(413).json({ error: "Screenshot must be 5 MB or smaller" });
      }
      logger.error({ err }, "[feedback] screenshot upload error");
      return res.status(500).json({ error: "Failed to upload screenshot" });
    }
  }
);

// Sweep for abandoned screenshot uploads: anything under uploads/ older than
// 24h that no feedback row references gets deleted. Runs every 6 hours.
const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
async function cleanupOrphanScreenshots() {
  try {
    let dir = objectStorage.getPrivateObjectDir();
    if (dir.endsWith("/")) dir = dir.slice(0, -1);
    const parts = dir.replace(/^\//, "").split("/");
    const bucketName = parts[0];
    const prefix = `${parts.slice(1).join("/")}/uploads/`;
    const [files] = await objectStorageClient.bucket(bucketName).getFiles({ prefix });
    if (files.length === 0) return;
    const { rows } = await pool.query(
      `SELECT screenshot_url FROM feedback WHERE screenshot_url IS NOT NULL`
    );
    const referenced = new Set(rows.map((r) => String(r.screenshot_url)));
    const now = Date.now();
    for (const file of files) {
      const id = file.name.slice(prefix.length);
      if (!id || referenced.has(`/objects/uploads/${id}`)) continue;
      const created = new Date(String(file.metadata.timeCreated ?? "")).getTime();
      if (!Number.isFinite(created) || now - created < ORPHAN_AGE_MS) continue;
      await file.delete().catch(() => {});
    }
  } catch (err) {
    logger.error({ err }, "[feedback] orphan screenshot cleanup error");
  }
}
setInterval(cleanupOrphanScreenshots, 6 * 60 * 60 * 1000).unref();
setTimeout(cleanupOrphanScreenshots, 60 * 1000).unref();

// GET /api/feedback/screenshots/uploads/:id — serve an uploaded screenshot.
// Admin-only: screenshots may contain sensitive bug-report content.
router.get("/screenshots/uploads/:id", requireAuth, requireAdmin, async (req, res) => {
  try {
    const file = await objectStorage.getObjectEntityFile(`/objects/uploads/${req.params.id}`);
    const response = await objectStorage.downloadObject(file);
    response.headers.forEach((v, k) => res.setHeader(k, v));
    const buf = Buffer.from(await response.arrayBuffer());
    return res.end(buf);
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return res.status(404).json({ error: "Not found" });
    logger.error({ err }, "[feedback] screenshot serve error");
    return res.status(500).json({ error: "Failed to load screenshot" });
  }
});

// POST /api/feedback — submit feedback. Signed-in users are identified;
// logged-out visitors may submit anonymously.
router.post("/", optionalAuth, async (req: any, res) => {
  try {
    const { message, email, firstName, lastName, rating, category, page, browser, version, screenshotPath } =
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
    // Only accept object paths produced by our own upload endpoint.
    const safeScreenshotPath =
      typeof screenshotPath === "string" && /^\/objects\/uploads\/[A-Za-z0-9-]+$/.test(screenshotPath)
        ? screenshotPath
        : null;
    // Verify the uploaded object server-side: the presigned PUT itself cannot
    // enforce type/size, so check stored metadata and delete anything invalid.
    let safeScreenshot: string | null = null;
    if (safeScreenshotPath) {
      let file;
      try {
        file = await objectStorage.getObjectEntityFile(safeScreenshotPath);
      } catch {
        return res.status(400).json({ error: "Screenshot upload not found" });
      }
      const [meta] = await file.getMetadata();
      const validType = SCREENSHOT_TYPES.includes(String(meta.contentType));
      const validSize = Number(meta.size) > 0 && Number(meta.size) <= SCREENSHOT_MAX_BYTES;
      if (!validType || !validSize) {
        await file.delete().catch(() => {});
        return res.status(400).json({ error: "Screenshot must be a PNG or JPG up to 5 MB" });
      }
      // Mark the object private (admin-only proxy is the only read path).
      // If the policy can't be set, drop the upload rather than persist it.
      try {
        safeScreenshot = await objectStorage.trySetObjectEntityAclPolicy(safeScreenshotPath, {
          owner: req.userId ?? "anonymous",
          visibility: "private",
        });
      } catch (aclErr) {
        logger.error({ err: aclErr }, "[feedback] screenshot ACL error");
        await file.delete().catch(() => {});
        return res.status(500).json({ error: "Failed to secure screenshot upload" });
      }
    }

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
      `INSERT INTO feedback (clerk_user_id, email, message, rating, category, page, browser, app_version, screenshot_url, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
      [
        req.userId ?? null,
        req.userId ? email || null : null,
        message.trim().slice(0, 5000),
        safeRating,
        safeCategory,
        clip(sanitizeTelemetryUrl(page), 300),
        clip(browser, 300),
        clip(version, 50),
        safeScreenshot,
      ]
    );

    return res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[feedback] POST error");
    return res.status(500).json({ error: "Failed to submit feedback" });
  }
});

// GET /api/feedback — view all feedback (admin only)
router.get("/", requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT f.id, f.clerk_user_id, f.email, f.message, f.rating, f.category,
              f.page, f.browser, f.app_version, f.screenshot_url, f.submitted_at,
              f.reviewed, f.reply_message, f.replied_at,
              u.first_name, u.last_name, u.email AS user_email
       FROM feedback f
       LEFT JOIN users u ON u.clerk_user_id = f.clerk_user_id
       ORDER BY f.submitted_at DESC`
    );
    // Retired products are suppressed in the response, not merely hidden by the
    // admin UI. Stored rows and the product architecture are untouched.
    res.json({ feedback: rows.filter((r) => !isRetiredProductPage(r.page)) });
  } catch (err) {
    logger.error({ err }, "[feedback] GET error");
    res.status(500).json({ error: "Failed to fetch feedback" });
  }
});

// PATCH /api/feedback/:id — update triage state (admin only). Currently just
// the reviewed flag.
router.patch("/:id", requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid feedback id" });
    }
    const { reviewed } = req.body ?? {};
    if (typeof reviewed !== "boolean") {
      return res.status(400).json({ error: "reviewed must be a boolean" });
    }
    const { rowCount } = await pool.query(
      `UPDATE feedback SET reviewed = $1 WHERE id = $2`,
      [reviewed, id]
    );
    if (rowCount === 0) return res.status(404).json({ error: "Feedback not found" });
    return res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[feedback] PATCH error");
    return res.status(500).json({ error: "Failed to update feedback" });
  }
});

// ── Admin reply emails ──────────────────────────────────────────────────────

const REPLY_INTRO =
  "Thank you for the feedback! Set the Edge can only get better from people like you leaving real, actionable feedback.";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function replyEmailHtml(replyMessage: string, originalMessage: string): string {
  const reply = escapeHtml(replyMessage).replace(/\n/g, "<br/>");
  const original = escapeHtml(originalMessage).replace(/\n/g, "<br/>");
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background-color:#0d0f12;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:32px 24px;">
      <p style="color:#EC8046;font-size:13px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;margin:0 0 16px;">Set the Edge</p>
      <p style="color:#e8eaed;font-size:15px;line-height:1.6;margin:0 0 20px;">${escapeHtml(REPLY_INTRO)}</p>
      <div style="background-color:#16191e;border:1px solid #2a2e35;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="color:#9aa0a6;font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;margin:0 0 10px;">From the Set the Edge team</p>
        <p style="color:#e8eaed;font-size:15px;line-height:1.6;margin:0;">${reply}</p>
      </div>
      <div style="border-left:3px solid #2a2e35;padding:4px 0 4px 14px;margin:0 0 24px;">
        <p style="color:#9aa0a6;font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;margin:0 0 6px;">Your feedback</p>
        <p style="color:#9aa0a6;font-size:13px;line-height:1.5;margin:0;">${original}</p>
      </div>
      <p style="color:#5f6368;font-size:12px;margin:0;">— The Set the Edge team</p>
    </div>
  </body>
</html>`;
}

// POST /api/feedback/:id/reply — email a response to the user who left the
// feedback (admin only). Subject is fixed; every email leads with the
// standard thank-you line, followed by the admin's message.
router.post("/:id/reply", requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid feedback id" });
    }
    const { message } = req.body ?? {};
    if (typeof message !== "string" || message.trim().length === 0) {
      return res.status(400).json({ error: "Reply message is required" });
    }
    const replyMessage = message.trim().slice(0, 5000);

    const { rows } = await pool.query(
      `SELECT f.id, f.email, f.message, f.replied_at, u.email AS user_email
       FROM feedback f
       LEFT JOIN users u ON u.clerk_user_id = f.clerk_user_id
       WHERE f.id = $1`,
      [id]
    );
    const fb = rows[0];
    if (!fb) return res.status(404).json({ error: "Feedback not found" });
    const to = fb.email || fb.user_email;
    if (!to) {
      return res.status(400).json({ error: "This feedback was left anonymously — no email to reply to" });
    }

    const result = await getEmailProvider().send({
      to,
      subject: "Set the Edge Feedback",
      html: replyEmailHtml(replyMessage, fb.message),
    });
    if (!result.ok) {
      logger.error({ err: result.error }, "[feedback] reply email failed");
      return res.status(502).json({ error: result.error || "Failed to send reply email" });
    }

    const { rows: updated } = await pool.query(
      `UPDATE feedback SET reply_message = $1, replied_at = NOW() WHERE id = $2
       RETURNING replied_at`,
      [replyMessage, id]
    );
    return res.json({ ok: true, replied_at: updated[0]?.replied_at ?? null });
  } catch (err) {
    logger.error({ err }, "[feedback] reply error");
    return res.status(500).json({ error: "Failed to send reply" });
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
    logger.error({ err }, "[feedback] GET /users error");
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

// POST /api/feedback/register — upsert user record on sign-in (auth required).
// Uses ensureUser so the Founder grant applies here too: accounts created
// before the founder deadline become Founders, later ones start free.
router.post("/register", requireAuth, async (req: any, res) => {
  try {
    const { email, firstName, lastName } = req.body;
    const ctx = contextFromHeaders(req.headers);
    await ensureUser(req.userId, email, firstName, lastName, ctx);
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[feedback] register error");
    res.status(500).json({ error: "Failed to register user" });
  }
});

export default router;
