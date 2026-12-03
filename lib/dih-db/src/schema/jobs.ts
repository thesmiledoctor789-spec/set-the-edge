import { pgTable, serial, text, integer, timestamp, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const automationJobs = pgTable("automation_jobs", {
  id: serial("id").primaryKey(),
  key: text("key").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("queued"),
  next_run: timestamp("next_run", { withTimezone: true }).defaultNow(),
  last_run: timestamp("last_run", { withTimezone: true }),
  processed: integer("processed").notNull().default(0),
  credits_used: integer("credits_used").notNull().default(0),
  cap: integer("cap").notNull().default(0),
  estimate: integer("estimate").notNull().default(0),
  failures: integer("failures").notNull().default(0),
  error: text("error"),
  state: jsonb("state").notNull().default({}),
}, t => [uniqueIndex("automation_jobs_key_idx").on(t.key)]);
export const insertAutomationJobSchema = createInsertSchema(automationJobs).omit({id:true});
export type AutomationJob = typeof automationJobs.$inferSelect;
