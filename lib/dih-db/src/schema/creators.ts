import { pgTable, serial, text, boolean, timestamp, integer } from "drizzle-orm/pg-core";

export const creators = pgTable("creators", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  handle: text("handle").notNull().default(""),
  platform_url: text("platform_url").notNull().default(""),
  avatar: text("avatar"),
  bio: text("bio").notNull().default(""),
  youtube_url: text("youtube_url").notNull().default(""),
  patreon_url: text("patreon_url").notNull().default(""),
  x_url: text("x_url").notNull().default(""),
  backfill_floor: integer("backfill_floor").notNull().default(2026),
  creator_access_enabled: boolean("creator_access_enabled").notNull().default(false),
  active: boolean("active").notNull().default(true),
  verified_submitter: boolean("verified_submitter").notNull().default(false),
  is_demo: boolean("is_demo").notNull().default(false),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
