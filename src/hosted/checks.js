// Database checks of the hosted fictional demonstration profile (deployment plan H1). Startup refuses to serve when
// either fails, and /health reports both. Results carry statuses and counts only: never migration names, table rows,
// connection details or driver messages.
import { readdirSync } from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "../config.js";

const MIGRATIONS_DIR = path.join(PROJECT_ROOT, "prisma", "migrations");
const MIGRATION_NAME = /^\d{14}_/;

// The checked-in migrations, the same directory list `prisma migrate deploy` applies.
export function checkedInMigrationNames(dir = MIGRATIONS_DIR) {
  return readdirSync(dir).filter((name) => MIGRATION_NAME.test(name)).sort();
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Timed out"), { code: "ETIMEDOUT" })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Compares Prisma's migration history with the checked-in list. Current means every checked-in migration finished
// and was not rolled back, and no migration is failed or still running. Migrations newer than this build are
// allowed, so that rolling the application back to an earlier deployment does not lock it out of a newer, additive
// schema (deployment plan §9). Checksums are not compared.
export async function migrationStatus(client, expected) {
  const [{ present }] = await client.$queryRaw`SELECT to_regclass('_prisma_migrations') IS NOT NULL AS present`;
  if (!present) return { current: false, missing: expected.length, unfinished: 0 };
  const rows = await client.$queryRaw`
    SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack"
    FROM _prisma_migrations`;
  const applied = new Set(rows.filter((row) => row.finished && !row.rolledBack).map((row) => row.name));
  const missing = expected.filter((name) => !applied.has(name)).length;
  const unfinished = rows.filter((row) => !row.finished && !row.rolledBack).length;
  return { current: missing === 0 && unfinished === 0, missing, unfinished };
}

// The seed's own fictional-data rule: every agency, facility, account, organization and location is marked fictional.
export async function nonFictionalCounts(client) {
  const [row] = await client.$queryRaw`
    SELECT
      (SELECT count(*) FROM agencies WHERE NOT is_fictional)::int AS agencies,
      (SELECT count(*) FROM facilities WHERE NOT is_fictional)::int AS facilities,
      (SELECT count(*) FROM accounts WHERE NOT is_fictional)::int AS accounts,
      (SELECT count(*) FROM organizations WHERE NOT is_fictional)::int AS organizations,
      (SELECT count(*) FROM locations WHERE NOT is_fictional)::int AS locations`;
  return Object.fromEntries(Object.entries(row).map(([table, count]) => [table, Number(count)]));
}

const safeError = (error) => ({ errorName: error?.name, errorCode: error?.code });

// Problems that stop the hosted profile from starting, as messages safe to print. A database that cannot be checked
// is a problem, never a pass.
export async function hostedStartupProblems(getClient, { expected = checkedInMigrationNames(), timeoutMs = 10000, logger } = {}) {
  let client;
  let migrations;
  try {
    client = await getClient();
    migrations = await withTimeout(migrationStatus(client, expected), timeoutMs);
  } catch (error) {
    logger?.warn("Hosted startup check could not reach the database", safeError(error));
    return ["The database could not be checked, so the fictional-data and migration guards cannot pass. Check DATABASE_URL and the database's availability."];
  }
  if (!migrations.current) {
    const parts = [];
    if (migrations.missing > 0) parts.push(`${migrations.missing} checked-in migration(s) not applied`);
    if (migrations.unfinished > 0) parts.push(`${migrations.unfinished} failed or unfinished migration(s)`);
    return [`The database schema is not current (${parts.join("; ")}). Run the deployment migration step (npm run db:migrate) first.`];
  }
  try {
    const counts = await withTimeout(nonFictionalCounts(client), timeoutMs);
    const found = Object.entries(counts).filter(([, count]) => count > 0);
    if (found.length > 0) {
      return [`The database contains records not marked fictional (${found.map(([table, count]) => `${table}: ${count}`).join(", ")}). The hosted fictional demonstration serves fictional data only.`];
    }
  } catch (error) {
    logger?.warn("Hosted fictional-data check failed", safeError(error));
    return ["The fictional-data check could not run, so the hosted profile cannot confirm that every record is fictional."];
  }
  return [];
}

// The /health detail for the hosted profile: two more checks, statuses only.
export function createHostedHealthChecks(getClient, { expected = checkedInMigrationNames(), timeoutMs = 3000, logger } = {}) {
  return async function checkHosted() {
    const result = {};
    let client;
    try {
      client = await getClient();
      const migrations = await withTimeout(migrationStatus(client, expected), timeoutMs);
      result.schema = { status: migrations.current ? "pass" : "fail" };
    } catch (error) {
      logger?.warn("Hosted schema health check failed", safeError(error));
      result.schema = { status: "fail" };
    }
    if (result.schema.status !== "pass") {
      result.fictionalData = { status: "skipped", reason: "schema is not current" };
      return result;
    }
    try {
      const counts = await withTimeout(nonFictionalCounts(client), timeoutMs);
      result.fictionalData = { status: Object.values(counts).every((count) => count === 0) ? "pass" : "fail" };
    } catch (error) {
      logger?.warn("Hosted fictional-data health check failed", safeError(error));
      result.fictionalData = { status: "fail" };
    }
    return result;
  };
}
