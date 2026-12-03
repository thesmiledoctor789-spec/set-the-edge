import { pgTable, text, timestamp, primaryKey } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const playerAliases = pgTable("player_aliases", {
  league: text("league").notNull(),
  alias: text("alias").notNull(),
  player_id: text("player_id").notNull(),
  player_name: text("player_name").notNull(),
  position: text("position").notNull(),
  reason: text("reason").notNull(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.league, table.alias] })]);
export const insertPlayerAliasSchema = createInsertSchema(playerAliases);
export type PlayerAlias = typeof playerAliases.$inferSelect;
