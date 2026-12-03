import { pgTable, serial, text, jsonb, timestamp } from "drizzle-orm/pg-core";

export const verificationRuns = pgTable("verification_runs", {
  id: serial("id").primaryKey(),
  status: text("status").notNull().default("ready"),
  report: jsonb("report").notNull(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
