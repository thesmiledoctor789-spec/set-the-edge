import { pgTable, text, integer, date } from "drizzle-orm/pg-core";

export const leagues = pgTable("leagues", {
  code: text("code").primaryKey(),
  sport_key: text("sport_key").notNull().unique(),
  earliest_season: text("earliest_season").notNull(),
  earliest_season_start_date: date("earliest_season_start_date", { mode: "string" }).notNull(),
  season_start_month: integer("season_start_month").notNull(),
  season_end_month: integer("season_end_month").notNull(),
});
