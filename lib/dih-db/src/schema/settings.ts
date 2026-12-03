import { pgTable, text, jsonb, timestamp, serial, integer } from "drizzle-orm/pg-core";

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});
export const adminSessions = pgTable("admin_sessions", {
  token_hash: text("token_hash").primaryKey(),
  expires_at: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const oddsCache = pgTable("odds_cache", {
  params_hash: text("params_hash").primaryKey(),
  endpoint: text("endpoint").notNull(),
  snapshot_returned: timestamp("snapshot_returned", { withTimezone: true }),
  raw_json: jsonb("raw_json").notNull(),
  usage: jsonb("usage").notNull().default({}),
  fetched_at: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
export const settlementRuns = pgTable("settlement_runs", {
  id: serial("id").primaryKey(),
  league: text("league").notNull(),
  graded_count: integer("graded_count").notNull().default(0),
  failures: jsonb("failures"),
  started_at: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
});
