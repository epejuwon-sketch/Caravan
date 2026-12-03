import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/modules/database/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  strict: true,
  verbose: true,
  dbCredentials: {
    // Only used by commands that touch the database. Generation does not.
    url: process.env.DATABASE_URL ?? "",
  },
});
