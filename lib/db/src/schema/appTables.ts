import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/**
 * Account and billing identity. Both Stripe-customer indexes intentionally
 * remain declared while production still has the legacy index name; removing
 * it separately can be considered later without coupling that cleanup to a
 * data-bearing schema migration.
 */
export const usersTable = pgTable(
  "users",
  {
    clerkUserId: text("clerk_user_id").primaryKey(),
    email: text("email"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    plan: text("plan").notNull().default("free"),
    isFounder: boolean("is_founder").notNull().default(false),
    founderGrantedAt: timestamp("founder_granted_at", { withTimezone: true }),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    subscriptionStatus: text("subscription_status"),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    compPremium: boolean("comp_premium").notNull().default(false),
  },
  (table) => [
    index("idx_users_stripe_customer").on(table.stripeCustomerId),
    index("idx_users_stripe_customer_id").on(table.stripeCustomerId),
  ],
);

/**
 * Persisted cross-device draft state. This table is required by the account
 * archive, authenticated draft sync, and admin user summaries.
 */
export const userDraftsTable = pgTable(
  "user_drafts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    state: jsonb("state").notNull(),
    picksCount: integer("picks_count").notNull().default(0),
    totalRounds: integer("total_rounds").notNull().default(18),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("user_drafts_user_id_idx").on(table.userId),
    index("user_drafts_updated_at_idx").on(
      table.userId,
      table.updatedAt.desc().nullsFirst(),
    ),
  ],
);

/**
 * Production uses BIGSERIAL semantics for analytics ids. `props` intentionally
 * remains nullable with no database default to match the existing table.
 */
export const analyticsEventsTable = pgTable(
  "analytics_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    event: text("event").notNull(),
    clerkUserId: text("clerk_user_id"),
    props: jsonb("props"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    anonymousVisitorId: text("anonymous_visitor_id"),
    sessionId: text("session_id"),
    source: text("source"),
    medium: text("medium"),
    campaign: text("campaign"),
    content: text("content"),
    term: text("term"),
    landingPage: text("landing_page"),
    tool: text("tool"),
    accountState: text("account_state"),
    referrerHost: text("referrer_host"),
  },
  (table) => [
    index("idx_analytics_events_event_created").on(
      table.event,
      table.createdAt,
    ),
    index("idx_analytics_events_created").on(table.createdAt),
    index("idx_analytics_events_event").on(table.event),
    index("idx_analytics_events_visitor").on(table.anonymousVisitorId),
    index("idx_analytics_events_source").on(table.source),
  ],
);

/**
 * Production feedback ids are INTEGER SERIAL, not BIGINT identity. Retaining
 * serial semantics keeps the existing feedback_id_seq and all feedback rows.
 */
export const feedbackTable = pgTable("feedback", {
  id: serial("id").primaryKey(),
  clerkUserId: text("clerk_user_id"),
  email: text("email"),
  message: text("message").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  rating: smallint("rating"),
  category: text("category"),
  page: text("page"),
  browser: text("browser"),
  appVersion: text("app_version"),
  screenshotUrl: text("screenshot_url"),
  reviewed: boolean("reviewed").notNull().default(false),
  replyMessage: text("reply_message"),
  repliedAt: timestamp("replied_at", { withTimezone: true }),
});

export const appMetaTable = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value"),
});

export const emailCampaignsTable = pgTable("email_campaigns", {
  id: bigint("id", { mode: "number" })
    .primaryKey()
    .generatedAlwaysAsIdentity(),
  subject: text("subject").notNull(),
  bodyHtml: text("body_html").notNull(),
  audience: text("audience").notNull(),
  status: text("status").notNull().default("draft"),
  recipientCount: integer("recipient_count").notNull().default(0),
  sentCount: integer("sent_count").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});