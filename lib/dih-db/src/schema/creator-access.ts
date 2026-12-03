import { pgTable, text, integer, varchar, timestamp, boolean, index } from "drizzle-orm/pg-core";
import { creators } from "./creators";
import { usersTable } from "./auth";
export const creatorEmails=pgTable("creator_emails",{
  email:text("email").primaryKey(),
  creator_id:integer("creator_id").notNull().references(()=>creators.id,{onDelete:"cascade"}),
  user_id:varchar("user_id").references(()=>usersTable.id),
  created_at:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
},t=>[index("creator_emails_creator").on(t.creator_id)]);
export const creatorAvatarUploads=pgTable("creator_avatar_uploads",{
  object_path:text("object_path").primaryKey(),
  creator_id:integer("creator_id").notNull().references(()=>creators.id,{onDelete:"cascade"}),
  created_at:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
  completed:boolean("completed").notNull().default(false),
});
