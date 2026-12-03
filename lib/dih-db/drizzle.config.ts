import { defineConfig } from "drizzle-kit";
import path from "path";

if (!process.env.DIH_DATABASE_URL) {
  throw new Error("DIH_DATABASE_URL must be set; drizzle-kit must never run against the shared DATABASE_URL");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DIH_DATABASE_URL,
  },
});
