import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";

export const importBatches = pgTable("import_batches", {
  id: serial("id").primaryKey(),
  file_name: text("file_name").notNull(),
  rows_total: integer("rows_total").notNull(),
  rows_imported: integer("rows_imported").notNull(),
  rows_skipped: integer("rows_skipped").notNull(),
  imported_by: text("imported_by").notNull().default("admin"),
  imported_at: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
});
