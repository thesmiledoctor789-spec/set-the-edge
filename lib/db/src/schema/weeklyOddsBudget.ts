import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Persisted MONTHLY admission ledger for the weekly SportsGameOdds pipeline.
 *
 * The free "amateur" SGO tier allows only ~2,500 entities/MONTH, and that key
 * is SHARED with the season-long pipeline. To hard-bound the weekly pipeline's
 * consumption across process restarts, we persist an estimated entity tally per
 * calendar month (keyed by `YYYY-MM`, UTC). Before ANY provider call the
 * refresh layer checks this ledger + the run's pre-call estimate against a
 * configurable budget and skips the run honestly if it would exceed it.
 *
 * `estimatedEntities` is a conservative pre-call reservation; after a run we
 * reconcile it toward the authoritative /account/usage delta when available.
 * This table is completely isolated from all season-long tables.
 */
export const weeklyOddsBudgetTable = pgTable("weekly_odds_budget", {
  // Calendar month key, e.g. "2026-08" (UTC).
  monthKey: text("month_key").primaryKey(),
  // Estimated entities consumed by the weekly pipeline this month.
  estimatedEntities: integer("estimated_entities").notNull().default(0),
  // Number of provider runs admitted this month (diagnostics).
  runCount: integer("run_count").notNull().default(0),
  // Last authoritative monthlyEntitiesUsed observed from /account/usage.
  lastUsageObserved: integer("last_usage_observed"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertWeeklyOddsBudgetSchema = createInsertSchema(weeklyOddsBudgetTable);
export type InsertWeeklyOddsBudget = z.infer<typeof insertWeeklyOddsBudgetSchema>;
export type WeeklyOddsBudget = typeof weeklyOddsBudgetTable.$inferSelect;
