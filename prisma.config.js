// Prisma ORM 7 configuration. Prisma 7 does not read .env by itself, so load
// the untracked local file when it exists. Real environment variables (for
// example hosting variables) take precedence over values in the file.
//
// MIGRATION_DATABASE_URL is the deployment migration runner's connection
// (deployment plan H1). Prisma 7 has no separate directUrl, so when it is set
// in the process environment it replaces DATABASE_URL for Prisma commands
// only; the application always connects with DATABASE_URL. It is a hosting
// variable and is refused in .env, so a local command such as
// `DATABASE_URL=<test url> npx prisma migrate deploy` can never be redirected
// to another database by a value in that file.
import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

const present = (value) => value !== undefined && value !== "";
const hostMigrationUrl = process.env.MIGRATION_DATABASE_URL;

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}
if (!present(hostMigrationUrl) && present(process.env.MIGRATION_DATABASE_URL)) {
  throw new Error("MIGRATION_DATABASE_URL is set in .env. It is a hosting variable for the deployment migration runner only; remove it from .env (local Prisma commands use DATABASE_URL).");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node prisma/seed.js",
  },
  datasource: {
    // generate and validate do not need a database. Commands that connect
    // (migrate deploy, db seed) fail clearly when no URL is set.
    url: present(hostMigrationUrl) ? hostMigrationUrl : (process.env.DATABASE_URL ?? ""),
  },
});
