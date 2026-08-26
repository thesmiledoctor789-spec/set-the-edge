import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Durable outcome state for the weekly SportsGameOdds acquisition pipeline.
 *
 * Odds rows preserve the last valid dataset. This singleton row separately
 * records the latest attempt/outcome so public freshness messaging remains
 * truthful across autoscale restarts and scheduled-job process exits.
 */
export const weeklyOddsRefreshStateTable = pgTable("weekly_odds_refresh_state", {
  key: text("key").primaryKey().default("weekly"),
  status: text("status").notNull().default("idle"),
  lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  statusNote: text("status_note"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  nextEligibleAt: timestamp("next_eligible_at", { withTimezone: true }),
  detectedSeason: integer("detected_season"),
  detectedWeek: integer("detected_week"),
  detectedWeekType: text("detected_week_type"),
  detectedWeekLabel: text("detected_week_label"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertWeeklyOddsRefreshStateSchema = createInsertSchema(
  weeklyOddsRefreshStateTable,
);
export type InsertWeeklyOddsRefreshState = z.infer<
  typeof insertWeeklyOddsRefreshStateSchema
>;
export type WeeklyOddsRefreshState =
  typeof weeklyOddsRefreshStateTable.$inferSelect;