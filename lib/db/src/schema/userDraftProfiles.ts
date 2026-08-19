import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Authenticated cross-device Draft Profile sync. One row per Clerk user,
 * keyed by their Clerk user id. `library` holds the user's serialized draft
 * profile library (arbitrary JSON object). `revision` is a monotonically
 * increasing integer used for optimistic-concurrency: a PUT only succeeds if
 * the stored revision matches the client's expected revision, otherwise the
 * caller receives a 409 with the current server state.
 */
export const userDraftProfilesTable = pgTable("user_draft_profiles", {
  clerkUserId: text("clerk_user_id").primaryKey(),
  library: jsonb("library").notNull(),
  revision: integer("revision").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertUserDraftProfileSchema = createInsertSchema(
  userDraftProfilesTable,
).omit({ updatedAt: true });
export type InsertUserDraftProfile = z.infer<
  typeof insertUserDraftProfileSchema
>;
export type UserDraftProfile = typeof userDraftProfilesTable.$inferSelect;
