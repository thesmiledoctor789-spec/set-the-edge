import { Router } from "express";
import { Pool } from "pg";
import { requireAuth, requireAdmin } from "../lib/adminAuth";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router = Router();

// All admin analytics routes are gated by verified Clerk email == ADMIN_EMAIL.
router.use(requireAuth, requireAdmin);

/**
 * Parse ISO from/to query params into a parameterized WHERE fragment on
 * created_at. Missing bounds = all time. Returns the SQL fragment plus the
 * ordered parameter values so callers never interpolate user input.
 *
 * `startIndex` is the 1-based $N index where the first date param should bind;
 * additional query params must use indices >= startIndex + (# of date params).
 */
function dateClause(
  from: unknown,
  to: unknown,
  column: string,
  startIndex: number,
): { clause: string; params: string[]; nextIndex: number } {
  const conds: string[] = [];
  const params: string[] = [];
  let idx = startIndex;
  const fromIso = validIso(from);
  const toIso = validIso(to);
  if (fromIso) {
    conds.push(`${column} >= $${idx}`);
    params.push(fromIso);
    idx += 1;
  }
  if (toIso) {
    conds.push(`${column} <= $${idx}`);
    params.push(toIso);
    idx += 1;
  }
  return {
    clause: conds.length ? conds.join(" AND ") : "",
    params,
    nextIndex: idx,
  };
}

/** Accept only parseable ISO-ish timestamps; return normalized ISO or null. */
function validIso(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString();
}

/**
 * Retired products stay out of admin responses entirely, not just out of the
 * rendered tables. Historical rows remain stored and the underlying product
 * architecture is untouched; only its reporting visibility is suppressed.
 */
export function isRetiredProductValue(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith("vegasvalue")
  );
}

/** Compose a WHERE clause from a list of already-parameterized conditions. */
function where(...conds: string[]): string {
  const kept = conds.filter(Boolean);
  return kept.length ? `WHERE ${kept.join(" AND ")}` : "";
}

// ── GET /summary ────────────────────────────────────────────────────────────
// High-level visitor + conversion snapshot for the selected window.
router.get("/summary", async (req, res) => {
  try {
    const { from, to } = req.query;
    const d = dateClause(from, to, "created_at", 1);
    const w = where(d.clause);

    const { rows } = await pool.query(
      `
      WITH ev AS (
        SELECT * FROM analytics_events ${w}
      )
      SELECT
        (SELECT COUNT(DISTINCT anonymous_visitor_id) FROM ev
           WHERE anonymous_visitor_id IS NOT NULL) AS unique_visitors,
        (SELECT COUNT(DISTINCT anonymous_visitor_id) FROM ev
           WHERE anonymous_visitor_id IS NOT NULL
             AND (account_state = 'guest' OR clerk_user_id IS NULL)) AS guest_visitors,
        (SELECT COUNT(DISTINCT anonymous_visitor_id) FROM ev
           WHERE anonymous_visitor_id IS NOT NULL
             AND clerk_user_id IS NOT NULL) AS logged_in_visitors,
        (SELECT COUNT(*) FROM ev WHERE event = 'account_created') AS new_accounts,
        (SELECT COUNT(*) FROM ev WHERE event = 'founder_granted') AS founder_accounts,
        (SELECT COUNT(DISTINCT clerk_user_id) FROM ev
           WHERE event IN ('subscription_started','subscription_renewed')
             AND clerk_user_id IS NOT NULL) AS premium_accounts
      `,
      d.params,
    );

    // Guest -> account conversion: distinct visitors that had a guest event and
    // later (or same window) converted (account_created / guest_converted_to_account),
    // over distinct guest visitors.
    const conv = await pool.query(
      `
      WITH ev AS (
        SELECT * FROM analytics_events ${w}
      ),
      guests AS (
        SELECT DISTINCT anonymous_visitor_id AS vid FROM ev
          WHERE anonymous_visitor_id IS NOT NULL
            AND (account_state = 'guest' OR clerk_user_id IS NULL)
      ),
      converted AS (
        SELECT DISTINCT anonymous_visitor_id AS vid FROM ev
          WHERE anonymous_visitor_id IS NOT NULL
            AND event IN ('account_created','guest_converted_to_account')
      )
      SELECT
        (SELECT COUNT(*) FROM guests) AS guest_visitors,
        (SELECT COUNT(*) FROM guests g WHERE g.vid IN (SELECT vid FROM converted)) AS converted_visitors
      `,
      d.params,
    );

    const r = rows[0] ?? {};
    const c = conv.rows[0] ?? {};
    const guestCount = Number(c.guest_visitors ?? 0);
    const convertedCount = Number(c.converted_visitors ?? 0);
    const conversionRate = guestCount > 0 ? convertedCount / guestCount : 0;

    res.json({
      uniqueVisitors: Number(r.unique_visitors ?? 0),
      guestVisitors: Number(r.guest_visitors ?? 0),
      loggedInVisitors: Number(r.logged_in_visitors ?? 0),
      newAccounts: Number(r.new_accounts ?? 0),
      founderAccounts: Number(r.founder_accounts ?? 0),
      premiumAccounts: Number(r.premium_accounts ?? 0),
      guestToAccountConversionRate: conversionRate,
      convertedGuests: convertedCount,
    });
  } catch (err) {
    console.error("[adminAnalytics] summary error:", err);
    res.status(500).json({ error: "Failed to load analytics summary" });
  }
});

// ── GET /sources ──────────────────────────────────────────────────────────────
// Per-source acquisition funnel. Founders/accounts joined by visitor id.
router.get("/sources", async (req, res) => {
  try {
    const { from, to } = req.query;
    const d = dateClause(from, to, "created_at", 1);
    const w = where(d.clause);

    const { rows } = await pool.query(
      `
      WITH ev AS (
        SELECT * FROM analytics_events ${w}
      ),
      -- First-touch attribution: each visitor's source is taken from their
      -- EARLIEST event that carries a non-null source. Visitors that never sent
      -- a source fall back to 'direct'.
      first_touch AS (
        SELECT DISTINCT ON (anonymous_visitor_id)
               anonymous_visitor_id AS vid,
               source
        FROM ev
        WHERE anonymous_visitor_id IS NOT NULL
          AND source IS NOT NULL
        ORDER BY anonymous_visitor_id, created_at ASC, id ASC
      ),
      all_visitors AS (
        SELECT DISTINCT anonymous_visitor_id AS vid
        FROM ev
        WHERE anonymous_visitor_id IS NOT NULL
      ),
      visitor_source AS (
        SELECT av.vid,
               COALESCE(ft.source, 'direct') AS source
        FROM all_visitors av
        LEFT JOIN first_touch ft ON ft.vid = av.vid
      )
      SELECT
        vs.source,
        COUNT(DISTINCT vs.vid) AS visitors,
        COUNT(DISTINCT vs.vid) FILTER (
          WHERE vs.vid IN (SELECT anonymous_visitor_id FROM ev WHERE event = 'tool_viewed')
        ) AS tool_users,
        COUNT(DISTINCT vs.vid) FILTER (
          WHERE vs.vid IN (SELECT anonymous_visitor_id FROM ev WHERE event = 'guest_draft_started')
        ) AS drafts_started,
        COUNT(DISTINCT vs.vid) FILTER (
          WHERE vs.vid IN (SELECT anonymous_visitor_id FROM ev WHERE event = 'account_created')
        ) AS accounts,
        COUNT(DISTINCT vs.vid) FILTER (
          WHERE vs.vid IN (SELECT anonymous_visitor_id FROM ev WHERE event = 'founder_granted')
        ) AS founders
      FROM visitor_source vs
      GROUP BY vs.source
      ORDER BY visitors DESC
      `,
      d.params,
    );

    res.json({
      sources: rows.filter((r) => !isRetiredProductValue(r.source)).map((r) => {
        const visitors = Number(r.visitors ?? 0);
        const accounts = Number(r.accounts ?? 0);
        return {
          source: r.source,
          visitors,
          toolUsers: Number(r.tool_users ?? 0),
          draftsStarted: Number(r.drafts_started ?? 0),
          accounts,
          founders: Number(r.founders ?? 0),
          conversionRate: visitors > 0 ? accounts / visitors : 0,
        };
      }),
    });
  } catch (err) {
    console.error("[adminAnalytics] sources error:", err);
    res.status(500).json({ error: "Failed to load source analytics" });
  }
});

// ── GET /tools ──────────────────────────────────────────────────────────────
// Per-tool usage: visitors, guest vs authenticated usage, guest->account.
router.get("/tools", async (req, res) => {
  try {
    const { from, to } = req.query;
    const d = dateClause(from, to, "created_at", 1);
    const w = where(d.clause);

    const { rows } = await pool.query(
      `
      WITH ev AS (
        SELECT * FROM analytics_events ${w}
      ),
      tool_ev AS (
        SELECT tool, anonymous_visitor_id AS vid, account_state, clerk_user_id
        FROM ev
        WHERE event = 'tool_viewed' AND tool IS NOT NULL
      )
      SELECT
        t.tool,
        COUNT(DISTINCT t.vid) AS visitors,
        COUNT(DISTINCT t.vid) FILTER (
          WHERE t.account_state = 'guest' OR t.clerk_user_id IS NULL
        ) AS guest_visitors,
        COUNT(DISTINCT t.vid) FILTER (
          WHERE t.clerk_user_id IS NOT NULL AND COALESCE(t.account_state,'') <> 'guest'
        ) AS authenticated_visitors,
        COUNT(DISTINCT t.vid) FILTER (
          WHERE t.vid IN (SELECT anonymous_visitor_id FROM ev WHERE event = 'account_created')
        ) AS converted_visitors
      FROM tool_ev t
      WHERE t.vid IS NOT NULL
      GROUP BY t.tool
      ORDER BY visitors DESC
      `,
      d.params,
    );

    res.json({
      tools: rows.filter((r) => !isRetiredProductValue(r.tool)).map((r) => {
        const visitors = Number(r.visitors ?? 0);
        const converted = Number(r.converted_visitors ?? 0);
        return {
          tool: r.tool,
          visitors,
          guestVisitors: Number(r.guest_visitors ?? 0),
          authenticatedVisitors: Number(r.authenticated_visitors ?? 0),
          convertedVisitors: converted,
          guestToAccountConversionRate: visitors > 0 ? converted / visitors : 0,
        };
      }),
    });
  } catch (err) {
    console.error("[adminAnalytics] tools error:", err);
    res.status(500).json({ error: "Failed to load tool analytics" });
  }
});

// ── GET /funnel ──────────────────────────────────────────────────────────────
// Staged distinct-visitor counts, optionally filtered by source.
router.get("/funnel", async (req, res) => {
  try {
    const { from, to, source } = req.query;
    const d = dateClause(from, to, "created_at", 1);
    const w = where(d.clause);
    const params = [...d.params];
    let sourceFilter = "";
    if (typeof source === "string" && source.trim()) {
      // Keep only visitors whose FIRST-TOUCH source matches; all of their
      // events (including sourceless ones like account_created) stay in scope.
      sourceFilter = `WHERE vid IN (SELECT vid FROM first_touch WHERE source = $${d.nextIndex})`;
      params.push(source.trim().toLowerCase());
    }

    // Each stage counts distinct visitors that fired the qualifying event(s).
    const { rows } = await pool.query(
      `
      WITH ev AS (
        SELECT * FROM analytics_events ${w}
      ),
      -- First-touch source per visitor (earliest event carrying a source).
      first_touch AS (
        SELECT DISTINCT ON (anonymous_visitor_id)
               anonymous_visitor_id AS vid,
               source
        FROM ev
        WHERE anonymous_visitor_id IS NOT NULL
          AND source IS NOT NULL
        ORDER BY anonymous_visitor_id, created_at ASC, id ASC
      ),
      base AS (
        SELECT anonymous_visitor_id AS vid, event FROM ev
        WHERE anonymous_visitor_id IS NOT NULL
        ${sourceFilter}
      )
      SELECT
        COUNT(DISTINCT vid) FILTER (WHERE event = 'visitor_session_started') AS session_started,
        COUNT(DISTINCT vid) FILTER (WHERE event = 'tool_viewed') AS tool_viewed,
        COUNT(DISTINCT vid) FILTER (
          WHERE event LIKE 'guest_%' AND event <> 'guest_draft_started'
                AND event <> 'guest_draft_completed'
        ) AS guest_tool_usage,
        COUNT(DISTINCT vid) FILTER (WHERE event = 'guest_draft_started') AS guest_draft_started,
        COUNT(DISTINCT vid) FILTER (WHERE event = 'guest_draft_completed') AS guest_draft_completed,
        COUNT(DISTINCT vid) FILTER (WHERE event = 'signup_prompt_shown') AS signup_prompt_shown,
        COUNT(DISTINCT vid) FILTER (WHERE event = 'account_created') AS account_created,
        COUNT(DISTINCT vid) FILTER (WHERE event = 'founder_granted') AS founder_granted,
        COUNT(DISTINCT vid) FILTER (
          WHERE event IN ('subscription_started','subscription_renewed')
        ) AS premium
      FROM base
      `,
      params,
    );

    const r = rows[0] ?? {};
    res.json({
      funnel: [
        { stage: "visitor_session_started", visitors: Number(r.session_started ?? 0) },
        { stage: "tool_viewed", visitors: Number(r.tool_viewed ?? 0) },
        { stage: "guest_tool_usage", visitors: Number(r.guest_tool_usage ?? 0) },
        { stage: "guest_draft_started", visitors: Number(r.guest_draft_started ?? 0) },
        { stage: "guest_draft_completed", visitors: Number(r.guest_draft_completed ?? 0) },
        { stage: "signup_prompt_shown", visitors: Number(r.signup_prompt_shown ?? 0) },
        { stage: "account_created", visitors: Number(r.account_created ?? 0) },
        { stage: "founder_granted", visitors: Number(r.founder_granted ?? 0) },
        { stage: "premium", visitors: Number(r.premium ?? 0) },
      ],
    });
  } catch (err) {
    console.error("[adminAnalytics] funnel error:", err);
    res.status(500).json({ error: "Failed to load funnel analytics" });
  }
});

// ── GET /behavior ────────────────────────────────────────────────────────────
// Session/engagement behaviour metrics for guests.
router.get("/behavior", async (req, res) => {
  try {
    const { from, to } = req.query;
    const d = dateClause(from, to, "created_at", 1);
    const w = where(d.clause);

    const { rows } = await pool.query(
      `
      WITH ev AS (
        SELECT * FROM analytics_events ${w}
      ),
      sessions AS (
        SELECT session_id, anonymous_visitor_id AS vid,
               COUNT(*) AS event_count,
               MIN(created_at) AS first_ts,
               MAX(created_at) AS last_ts,
               -- A session is "guest" only if EVERY event was a guest event; a
               -- single non-guest (authenticated) event makes the whole session
               -- authenticated.
               bool_and(account_state = 'guest' AND clerk_user_id IS NULL) AS is_guest
        FROM ev
        WHERE session_id IS NOT NULL
        GROUP BY session_id, anonymous_visitor_id
      ),
      guest_sessions AS (
        SELECT * FROM sessions WHERE is_guest
      ),
      visitor_sessions AS (
        SELECT vid, COUNT(DISTINCT session_id) AS session_count
        FROM guest_sessions
        WHERE vid IS NOT NULL
        GROUP BY vid
      )
      SELECT
        (SELECT COUNT(*) FROM guest_sessions) AS guest_sessions,
        (SELECT COUNT(*) FROM visitor_sessions WHERE session_count > 1) AS returning_guests,
        (SELECT COALESCE(AVG(session_count), 0) FROM visitor_sessions) AS avg_sessions_per_visitor,
        (SELECT COUNT(*) FROM ev WHERE event = 'guest_draft_started') AS draft_starts,
        (SELECT COUNT(*) FROM ev WHERE event = 'guest_draft_completed') AS draft_completions,
        (SELECT COUNT(*) FROM ev WHERE event = 'recommendation_viewed') AS recommendation_viewed,
        (SELECT COUNT(*) FROM ev WHERE event = 'signup_prompt_shown') AS signup_prompts,
        (SELECT COUNT(DISTINCT anonymous_visitor_id) FROM ev
           WHERE event IN ('account_created','guest_converted_to_account')
             AND anonymous_visitor_id IS NOT NULL) AS conversions,
        (SELECT COUNT(*) FROM ev WHERE event = 'feedback_submitted') AS feedback_submitted,
        (SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (last_ts - first_ts))), 0)
           FROM guest_sessions WHERE event_count >= 2) AS avg_session_duration_seconds
      `,
      d.params,
    );

    const r = rows[0] ?? {};
    res.json({
      guestSessions: Number(r.guest_sessions ?? 0),
      returningGuestSessions: Number(r.returning_guests ?? 0),
      avgSessionsPerVisitor: Number(r.avg_sessions_per_visitor ?? 0),
      draftStarts: Number(r.draft_starts ?? 0),
      draftCompletions: Number(r.draft_completions ?? 0),
      recommendationViewed: Number(r.recommendation_viewed ?? 0),
      signupPrompts: Number(r.signup_prompts ?? 0),
      conversions: Number(r.conversions ?? 0),
      feedbackSubmitted: Number(r.feedback_submitted ?? 0),
      avgSessionDurationSeconds: Number(r.avg_session_duration_seconds ?? 0),
    });
  } catch (err) {
    console.error("[adminAnalytics] behavior error:", err);
    res.status(500).json({ error: "Failed to load behavior analytics" });
  }
});

export default router;
