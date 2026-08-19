import { Router, type IRouter } from "express";
import { getAuth } from "@clerk/express";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router: IRouter = Router();

// Reasonable size cap for a serialized profile library. The whole JSON payload
// must serialize under this to protect the database from unbounded rows.
const MAX_LIBRARY_BYTES = 1_000_000; // ~1 MB

function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  // Identity comes ONLY from Clerk, never from the request body.
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  req.userId = userId;
  next();
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonNegativeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

router.get(
  "/user/draft-profile",
  requireAuth,
  async (req: any, res): Promise<void> => {
    try {
      const { rows } = await pool.query(
        `SELECT library, revision, updated_at AS "updatedAt"
         FROM user_draft_profiles
         WHERE clerk_user_id = $1`,
        [req.userId],
      );
      if (!rows.length) {
        res.json({ library: null, revision: 0, updatedAt: null });
        return;
      }
      res.json(rows[0]);
    } catch (err) {
      req.log.error({ err }, "Failed to read draft profile");
      res.status(500).json({ error: "Database error" });
    }
  },
);

router.put(
  "/user/draft-profile",
  requireAuth,
  async (req: any, res): Promise<void> => {
    const body = req.body;
    if (!isPlainObject(body)) {
      res.status(400).json({ error: "Invalid request body" });
      return;
    }

    const { library, revision } = body as {
      library?: unknown;
      revision?: unknown;
    };

    if (!isPlainObject(library)) {
      res.status(400).json({ error: "library must be an object" });
      return;
    }
    if (!isNonNegativeInteger(revision)) {
      res
        .status(400)
        .json({ error: "revision must be a nonnegative integer" });
      return;
    }

    let serialized: string;
    try {
      serialized = JSON.stringify(library);
    } catch {
      res.status(400).json({ error: "library must be JSON-serializable" });
      return;
    }
    if (Buffer.byteLength(serialized, "utf8") > MAX_LIBRARY_BYTES) {
      res.status(413).json({ error: "library too large" });
      return;
    }

    try {
      if (revision === 0) {
        // First write: insert only when no row exists yet. If a row already
        // exists this is a conflict (client is behind), so DO NOTHING and
        // fall through to reporting the current server state.
        const inserted = await pool.query(
          `INSERT INTO user_draft_profiles (clerk_user_id, library, revision, updated_at)
           VALUES ($1, $2, 1, NOW())
           ON CONFLICT (clerk_user_id) DO NOTHING
           RETURNING library, revision, updated_at AS "updatedAt"`,
          [req.userId, serialized],
        );
        if (inserted.rows.length) {
          res.json(inserted.rows[0]);
          return;
        }
      } else {
        // Update atomically only when the stored revision equals the expected
        // one, incrementing the revision.
        const updated = await pool.query(
          `UPDATE user_draft_profiles
           SET library = $2, revision = revision + 1, updated_at = NOW()
           WHERE clerk_user_id = $1 AND revision = $3
           RETURNING library, revision, updated_at AS "updatedAt"`,
          [req.userId, serialized, revision],
        );
        if (updated.rows.length) {
          res.json(updated.rows[0]);
          return;
        }
      }

      // Conflict: return 409 with the current server state.
      const { rows } = await pool.query(
        `SELECT library, revision, updated_at AS "updatedAt"
         FROM user_draft_profiles
         WHERE clerk_user_id = $1`,
        [req.userId],
      );
      const current = rows.length
        ? rows[0]
        : { library: null, revision: 0, updatedAt: null };
      res.status(409).json(current);
    } catch (err) {
      req.log.error({ err }, "Failed to write draft profile");
      res.status(500).json({ error: "Database error" });
    }
  },
);

export default router;
