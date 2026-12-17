import { Pool } from "pg";
import { clerkClient } from "@clerk/express";
import {
  resolveFeatureAccess,
  type FeatureAccessMap,
} from "@workspace/access/features";
import { logger } from "./logger";
import { subscriptionInterval, type SubscriptionInterval } from "./billing";
import { sanitizeTelemetryText, sanitizeTelemetryValue } from "@workspace/access/analytics-privacy";

/**
 * Founder program deadline: Aug 17, 2026 @ 12:00 PM ET (EDT = UTC-4).
 * Accounts first seen before this instant get lifetime Premium (Founder).
 */
export const FOUNDER_DEADLINE = new Date("2026-08-17T16:00:00.000Z");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export type Plan = "free" | "premium" | "founder";

export interface Entitlements {
  plan: Plan;
  isFounder: boolean;
  isPremium: boolean;
  founderGrantedAt: string | null;
  subscriptionStatus: string | null;
  subscriptionInterval: SubscriptionInterval | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  founderDeadline: string;
  founderWindowOpen: boolean;
}

/**
 * Founder eligibility is anchored to the Clerk account creation time — the
 * authoritative "first seen" instant — not to when the user first hits the
 * API. This way accounts created before the deadline still get Founder even
 * if they first open a tool after it, and delayed traffic can't create
 * founders retroactively. Falls back to the stored first_seen_at, then to
 * the wall clock, if Clerk is unreachable.
 */
async function isFounderEligible(clerkUserId: string): Promise<boolean> {
  try {
    const user = await clerkClient.users.getUser(clerkUserId);
    return user.createdAt < FOUNDER_DEADLINE.getTime();
  } catch (err) {
    logger.warn({ err, clerkUserId }, "Clerk lookup failed; using fallback founder check");
    const { rows } = await pool.query(
      `SELECT first_seen_at FROM users WHERE clerk_user_id = $1`,
      [clerkUserId],
    );
    const firstSeen = rows[0]?.first_seen_at
      ? new Date(rows[0].first_seen_at).getTime()
      : Date.now();
    return firstSeen < FOUNDER_DEADLINE.getTime();
  }
}

/**
 * Upsert the user row and grant Founder status when the Clerk account was
 * created before the founder deadline. Founder status, once granted, is
 * permanent.
 */
export async function ensureUser(
  clerkUserId: string,
  email?: string | null,
  firstName?: string | null,
  lastName?: string | null,
  ctx: AnalyticsContext = {},
): Promise<void> {
  // Skip the Clerk round-trip when the user is already a founder.
  const { rows: existing } = await pool.query(
    `SELECT is_founder FROM users WHERE clerk_user_id = $1`,
    [clerkUserId],
  );
  const isNewAccount = existing.length === 0;
  const beforeDeadline = existing[0]?.is_founder
    ? true
    : await isFounderEligible(clerkUserId);
  const { rows } = await pool.query(
    `INSERT INTO users (clerk_user_id, email, first_name, last_name, first_seen_at, last_seen_at,
                        is_founder, founder_granted_at, plan)
     VALUES ($1, $2, $3, $4, NOW(), NOW(), $5, CASE WHEN $5 THEN NOW() END,
             CASE WHEN $5 THEN 'founder' ELSE 'free' END)
     ON CONFLICT (clerk_user_id) DO UPDATE
     SET email = COALESCE(EXCLUDED.email, users.email),
         first_name = COALESCE(EXCLUDED.first_name, users.first_name),
         last_name = COALESCE(EXCLUDED.last_name, users.last_name),
         last_seen_at = NOW(),
         is_founder = users.is_founder OR $5,
         founder_granted_at = COALESCE(users.founder_granted_at, CASE WHEN $5 THEN NOW() END),
         plan = CASE WHEN users.is_founder OR $5 THEN 'founder' ELSE users.plan END
     RETURNING is_founder, founder_granted_at,
               (founder_granted_at IS NOT NULL AND founder_granted_at > NOW() - interval '5 seconds') AS just_granted`,
    [clerkUserId, email || null, firstName || null, lastName || null, beforeDeadline],
  );
  // Record an account_created event exactly once, on the first upsert that
  // actually inserted a row. Attribution/visitor context is best-effort.
  if (isNewAccount) {
    await recordAnalyticsEvent("account_created", clerkUserId, {}, ctx);
  }
  if (rows[0]?.is_founder && rows[0]?.just_granted) {
    await recordAnalyticsEvent("founder_granted", clerkUserId, {}, {
      anonymousVisitorId: ctx.anonymousVisitorId ?? null,
    });
  }
}

interface LiveSubscription {
  id: string;
  status: string;
  subscriptionInterval: SubscriptionInterval | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

/** Stripe moved billing periods onto subscription items in newer API versions. */
export function stripeDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  const numeric = typeof value === "number" ||
    (typeof value === "string" && /^\d+(\.\d+)?$/.test(value));
  const date = numeric ? new Date(Number(value) * 1000) : new Date(value as string);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function subscriptionMetadata(row: any) {
  const items: any[] = Array.isArray(row.items?.data) ? row.items.data : [];
  const intervals = items.map((item) => subscriptionInterval(item.price?.recurring ?? item.plan));
  const interval = intervals.length
    ? intervals.every((value) => value === intervals[0]) ? intervals[0] : null
    : subscriptionInterval(row.plan);
  const itemEnds = items.map((item) => stripeDate(item.current_period_end))
    .filter((value): value is string => value !== null).sort();
  return {
    subscriptionInterval: interval,
    currentPeriodEnd: stripeDate(row.current_period_end) ?? itemEnds[0] ?? null,
  };
}

/** Read the newest relevant subscription from the synced stripe schema. */
async function getLiveSubscription(
  stripeCustomerId: string,
  database: Pick<Pool, "query"> = pool,
): Promise<LiveSubscription | null> {
  const { rows } = await database.query(
    `SELECT id, status, current_period_end, cancel_at_period_end, items,
            to_jsonb(s)->'plan' AS plan
     FROM stripe.subscriptions s
     WHERE customer = $1
     ORDER BY CASE WHEN status IN ('active', 'trialing', 'past_due') THEN 0 ELSE 1 END,
              created DESC NULLS LAST
     LIMIT 1`,
    [stripeCustomerId],
  );
  if (!rows.length) return null;
  const row = rows[0];
  if (!row.id || typeof row.status !== "string") {
    throw new Error("Stripe subscription sync is incomplete");
  }
  return {
    id: row.id,
    status: row.status,
    ...subscriptionMetadata(row),
    cancelAtPeriodEnd: !!row.cancel_at_period_end,
  };
}

const PREMIUM_STATUSES = new Set(["active", "trialing", "past_due"]);

export function resolveEntitlementPlan(input: {
  isFounder: boolean;
  compPremium: boolean;
  subscriptionStatus: string | null;
}): Plan {
  if (input.isFounder) return "founder";
  if (
    input.compPremium ||
    (input.subscriptionStatus != null &&
      PREMIUM_STATUSES.has(input.subscriptionStatus))
  ) {
    return "premium";
  }
  return "free";
}

/**
 * Single source of truth for a user's entitlements. Reads the users row plus
 * the live synced Stripe subscription, caches the subscription snapshot back
 * onto the users row, and records analytics on status transitions.
 */
export async function getEntitlements(
  clerkUserId: string,
  database: Pick<Pool, "query"> = pool,
  analytics: typeof recordAnalyticsEvent = recordAnalyticsEvent,
): Promise<Entitlements> {
  const { rows } = await database.query(
    `SELECT is_founder, founder_granted_at, stripe_customer_id, stripe_subscription_id,
            subscription_status, current_period_end, cancel_at_period_end, comp_premium
     FROM users WHERE clerk_user_id = $1 LIMIT 1`,
    [clerkUserId],
  );
  const user = rows[0];
  const founderWindowOpen = Date.now() < FOUNDER_DEADLINE.getTime();

  const base: Entitlements = {
    plan: "free",
    isFounder: false,
    isPremium: false,
    founderGrantedAt: null,
    subscriptionStatus: null,
    subscriptionInterval: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    founderDeadline: FOUNDER_DEADLINE.toISOString(),
    founderWindowOpen,
  };

  if (!user) return base;

  if (user.is_founder) {
    return {
      ...base,
      plan: "founder",
      isFounder: true,
      isPremium: true,
      founderGrantedAt: user.founder_granted_at
        ? new Date(user.founder_granted_at).toISOString()
        : null,
      stripeCustomerId: user.stripe_customer_id ?? null,
    };
  }

  // Admin-comped Premium: full premium access without a Stripe subscription.
  if (user.comp_premium) {
    return {
      ...base,
      plan: "premium",
      isPremium: true,
      stripeCustomerId: user.stripe_customer_id ?? null,
    };
  }

  let customerId: string | null = user.stripe_customer_id ?? null;
  if (!customerId) {
    // Self-heal a missing mapping (e.g. row recreated) from customer metadata.
    customerId = await recoverStripeCustomerId(clerkUserId, database);
  }
  let sub: LiveSubscription | null = null;
  if (customerId) {
    sub = await getLiveSubscription(customerId, database);
  }
  if (!sub && user.stripe_subscription_id && user.subscription_status) {
    // Absence during mirror lag/backfill is NOT a cancellation. Keep the last
    // trusted snapshot until Stripe provides an explicit terminal status.
    logger.warn({ clerkUserId }, "subscription mirror pending; retaining trusted snapshot");
    sub = {
      id: user.stripe_subscription_id,
      status: user.subscription_status,
      subscriptionInterval: null,
      currentPeriodEnd: stripeDate(user.current_period_end),
      cancelAtPeriodEnd: !!user.cancel_at_period_end,
    };
  }

  const plan = resolveEntitlementPlan({
    isFounder: false,
    compPremium: false,
    subscriptionStatus: sub?.status ?? null,
  });
  const isPremium = plan === "premium";

  // Opportunistically cache the snapshot + record transitions.
  const prevStatus: string | null = user.subscription_status ?? null;
  const newStatus = sub?.status ?? null;
  if (
    prevStatus !== newStatus ||
    (user.stripe_subscription_id ?? null) !== (sub?.id ?? null) ||
    !!user.cancel_at_period_end !== !!sub?.cancelAtPeriodEnd ||
    stripeDate(user.current_period_end) !== (sub?.currentPeriodEnd ?? null)
  ) {
    await database.query(
      `UPDATE users SET stripe_subscription_id = $2, subscription_status = $3,
              current_period_end = $4, cancel_at_period_end = $5, plan = $6
       WHERE clerk_user_id = $1`,
      [
        clerkUserId,
        sub?.id ?? null,
        newStatus,
        sub?.currentPeriodEnd ?? null,
        sub?.cancelAtPeriodEnd ?? false,
        plan,
      ],
    );
    if (prevStatus !== newStatus) {
      const event =
        newStatus === "active" && (!prevStatus || prevStatus === "incomplete")
          ? "subscription_started"
          : newStatus === "canceled"
            ? "subscription_cancelled"
            : newStatus === "active" && prevStatus === "past_due"
              ? "subscription_renewed"
              : null;
      if (event) await analytics(event, clerkUserId, { status: newStatus });
    }
  }

  return {
    ...base,
    plan,
    isPremium,
    subscriptionStatus: newStatus,
    subscriptionInterval: sub?.subscriptionInterval ?? null,
    currentPeriodEnd: sub?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
    stripeCustomerId: customerId,
    stripeSubscriptionId: sub?.id ?? null,
  };
}

export interface UserEntitlements extends Entitlements {
  premium: boolean;
  features: FeatureAccessMap;
}

/** Add the shared feature contract to the trusted entitlement calculation. */
export async function getUserEntitlements(
  clerkUserId: string,
): Promise<UserEntitlements> {
  let entitlements = await getEntitlements(clerkUserId);
  // The site admin always has premium, so features can be tested without a subscription or a database edit.
  if (!entitlements.isPremium) {
    const { isAdminUser } = await import("./adminAuth");
    if (await isAdminUser(clerkUserId).catch(() => false)) entitlements = { ...entitlements, plan: "premium", isPremium: true };
  }
  return {
    ...entitlements,
    premium: entitlements.isPremium,
    features: resolveFeatureAccess(entitlements.isPremium),
  };
}

/**
 * Recover a lost/missing users.stripe_customer_id from the synced
 * stripe.customers table via customer metadata (set at checkout time).
 */
export async function recoverStripeCustomerId(
  clerkUserId: string,
  database: Pick<Pool, "query"> = pool,
): Promise<string | null> {
  const { rows } = await database.query(
    `SELECT id FROM stripe.customers
     WHERE metadata->>'clerkUserId' = $1
     ORDER BY created DESC NULLS LAST LIMIT 1`,
    [clerkUserId],
  );
  if (!rows.length) return null;
  await database.query(
    `UPDATE users SET stripe_customer_id = $2 WHERE clerk_user_id = $1`,
    [clerkUserId, rows[0].id],
  );
  return rows[0].id;
}

/**
 * Webhook-driven reconciliation: given a Stripe customer id (and an optional
 * clerkUserId hint from subscription/customer metadata), link the customer to
 * its user and refresh the cached subscription snapshot immediately, rather
 * than waiting for the next /me/entitlements read.
 */
export async function reconcileCustomer(
  stripeCustomerId: string,
  clerkUserIdHint?: string | null,
  dependencies = { database: pool as Pick<Pool, "query">, getEntitlements },
): Promise<void> {
  let clerkUserId: string | null = null;
  const { rows } = await dependencies.database.query(
    `SELECT clerk_user_id FROM users WHERE stripe_customer_id = $1 LIMIT 1`,
    [stripeCustomerId],
  );
  if (rows.length) {
    clerkUserId = rows[0].clerk_user_id;
  } else if (clerkUserIdHint) {
    const upd = await dependencies.database.query(
      `UPDATE users SET stripe_customer_id = $2
       WHERE clerk_user_id = $1 AND stripe_customer_id IS NULL
       RETURNING clerk_user_id`,
      [clerkUserIdHint, stripeCustomerId],
    );
    if (upd.rows.length) clerkUserId = clerkUserIdHint;
  }
  if (!clerkUserId) {
    logger.warn({ stripeCustomerId }, "webhook reconcile: no user found for customer");
    return;
  }
  // Refresh the cached snapshot (also records status-transition analytics).
  await dependencies.getEntitlements(clerkUserId);
}

export async function setStripeCustomerId(
  clerkUserId: string,
  stripeCustomerId: string,
): Promise<void> {
  await pool.query(
    `UPDATE users SET stripe_customer_id = $2 WHERE clerk_user_id = $1`,
    [clerkUserId, stripeCustomerId],
  );
}

export async function getUserRow(clerkUserId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM users WHERE clerk_user_id = $1 LIMIT 1`,
    [clerkUserId],
  );
  return rows[0] ?? null;
}

/**
 * Optional attribution/context columns for an analytics event. All fields are
 * nullable; server-side events supply none of them (or just a visitor id when
 * a request happens to carry one), client events supply the full envelope.
 */
export interface AnalyticsContext {
  anonymousVisitorId?: string | null;
  sessionId?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  landingPage?: string | null;
  tool?: string | null;
  accountState?: string | null;
  referrerHost?: string | null;
}

/** Provider-agnostic analytics sink: structured log + analytics_events table. */
export async function recordAnalyticsEvent(
  event: string,
  clerkUserId: string | null,
  props: Record<string, unknown>,
  ctx: AnalyticsContext = {},
  dependencies = { database: pool as Pick<Pool, "query">, logger },
): Promise<void> {
  try {
    // Internal events can bypass ingestion normalization. Sanitize copies at the
    // sink as well, without imposing ingestion caps on billing/server events.
    const safeProps = sanitizeTelemetryValue(props ?? {});
    const safeCtx = sanitizeTelemetryValue(ctx) as AnalyticsContext;
    // This schema field is OUR anonymous analytics session ID, not an auth
    // session credential. Retain the existing ID contract for internal callers.
    if (typeof ctx.sessionId === "string") {
      safeCtx.sessionId = sanitizeTelemetryText(ctx.sessionId);
    }
    dependencies.logger.info(
      { analytics: { event, userId: clerkUserId, props: safeProps, ctx: safeCtx } },
      "analytics_event",
    );
    await dependencies.database.query(
      `INSERT INTO analytics_events
         (event, clerk_user_id, props, anonymous_visitor_id, session_id,
          source, medium, campaign, content, term, landing_page, tool,
          account_state, referrer_host)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        event,
        clerkUserId,
        JSON.stringify(safeProps),
        safeCtx.anonymousVisitorId ?? null,
        safeCtx.sessionId ?? null,
        safeCtx.source ?? null,
        safeCtx.medium ?? null,
        safeCtx.campaign ?? null,
        safeCtx.content ?? null,
        safeCtx.term ?? null,
        safeCtx.landingPage ?? null,
        safeCtx.tool ?? null,
        safeCtx.accountState ?? null,
        safeCtx.referrerHost ?? null,
      ],
    );
  } catch (err) {
    dependencies.logger.warn({ err, event }, "failed to record analytics event");
  }
}
