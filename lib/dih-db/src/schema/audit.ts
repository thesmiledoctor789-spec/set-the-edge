import { pgTable, serial, integer, text, timestamp } from "drizzle-orm/pg-core";
import { bets } from "./bets";

export const betAuditLog = pgTable("bet_audit_log", {
  id: serial("id").primaryKey(),
  bet_id: integer("bet_id").notNull().references(() => bets.id),
  field: text("field").notNull(),
  old_value: text("old_value"),
  new_value: text("new_value"),
  changed_by: text("changed_by").notNull().default("admin"),
  changed_at: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  reason: text("reason").notNull(),
});
