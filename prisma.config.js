// Prisma ORM 7 configuration. Prisma 7 does not read .env by itself, so load
// the untracked local file when it exists. Real environment variables (for
// example hosting variables) take precedence over values in the file.
import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node prisma/seed.js",
  },
  datasource: {
    // generate and validate do not need a database. Commands that connect
    // (migrate deploy, db seed) fail clearly when DATABASE_URL is missing.
    url: process.env.DATABASE_URL ?? "",
  },
});
