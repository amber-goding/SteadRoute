// The hosted profile's database guards (src/hosted/checks.js) on the in-process PGlite engine: every checked-in
// migration applied, and every agency, facility, account, organization and location fictional. PGlite applies the SQL
// files directly, so the tests write Prisma's migration history table themselves, with the columns `prisma migrate
// deploy` creates. Real PostgreSQL and Neon behavior is not exercised here.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it, before, after } from "node:test";
import { checkedInMigrationNames, createHostedHealthChecks, hostedStartupProblems, migrationStatus, nonFictionalCounts } from "../src/hosted/checks.js";
import { applyMigrations, migrationNames } from "../scripts/lib/migrations.js";
import { createPgliteDatabase } from "../scripts/lib/professional-demo.js";
import * as fixtures from "../prisma/seed-data.js";
import { applyFixtures } from "../prisma/seed-apply.js";
import { captureLogger } from "./helpers.js";

const PRISMA_MIGRATIONS_TABLE = `CREATE TABLE "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
)`;

describe("hosted database guards", () => {
  const expected = checkedInMigrationNames();
  let database;

  const record = (name, { finished = true, rolledBack = false } = {}) => database.query(
    `INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, rolled_back_at, applied_steps_count)
     VALUES ($1, $2, ${finished ? "now()" : "NULL"}, $3, ${rolledBack ? "now()" : "NULL"}, ${finished ? 1 : 0})`,
    [randomUUID(), "0".repeat(64), name]);
  const clearHistory = () => database.query('DELETE FROM "_prisma_migrations"');
  const recordAll = async () => { for (const name of expected) await record(name); };

  before(async () => {
    database = await createPgliteDatabase();
    await applyMigrations(database.exec);
  });
  after(() => database?.close());

  it("lists the same migrations the demo, the harness and `prisma migrate deploy` apply", async () => {
    assert.deepEqual(expected, await migrationNames());
    assert.ok(expected.length >= 23);
  });

  it("treats a database without Prisma's migration history as not migrated", async () => {
    assert.deepEqual(await migrationStatus(database.db, expected), { current: false, missing: expected.length, unfinished: 0 });
    const problems = await hostedStartupProblems(async () => database.db, { expected });
    assert.equal(problems.length, 1);
    assert.match(problems[0], new RegExp(`^The database schema is not current \\(${expected.length} checked-in migration\\(s\\) not applied\\)\\.`));
  });

  it("requires every checked-in migration to have finished, and refuses failed or running ones", async () => {
    await database.exec(PRISMA_MIGRATIONS_TABLE);
    await recordAll();
    assert.deepEqual(await migrationStatus(database.db, expected), { current: true, missing: 0, unfinished: 0 });

    await database.query('DELETE FROM "_prisma_migrations" WHERE migration_name = $1', [expected.at(-1)]);
    assert.deepEqual(await migrationStatus(database.db, expected), { current: false, missing: 1, unfinished: 0 });

    // A failed attempt at the latest migration (Prisma leaves finished_at empty) blocks, even beside a finished one.
    await record(expected.at(-1), { finished: false });
    assert.deepEqual(await migrationStatus(database.db, expected), { current: false, missing: 1, unfinished: 1 });
    await record(expected.at(-1));
    assert.deepEqual(await migrationStatus(database.db, expected), { current: false, missing: 0, unfinished: 1 });
    const [problem] = await hostedStartupProblems(async () => database.db, { expected });
    assert.match(problem, /\(1 failed or unfinished migration\(s\)\)/);

    // Once resolved as rolled back (`prisma migrate resolve --rolled-back`), the failed attempt no longer blocks.
    await database.query('UPDATE "_prisma_migrations" SET rolled_back_at = now() WHERE finished_at IS NULL');
    assert.deepEqual(await migrationStatus(database.db, expected), { current: true, missing: 0, unfinished: 0 });

    // A migration that finished but was later marked rolled back does not count as applied.
    await clearHistory();
    await recordAll();
    await database.query('UPDATE "_prisma_migrations" SET rolled_back_at = now() WHERE migration_name = $1', [expected[0]]);
    assert.deepEqual(await migrationStatus(database.db, expected), { current: false, missing: 1, unfinished: 0 });
  });

  it("allows migrations newer than this build, so an application rollback can start on an additive schema", async () => {
    await clearHistory();
    await recordAll();
    await record("29991231000000_from_a_newer_build");
    assert.deepEqual(await migrationStatus(database.db, expected), { current: true, missing: 0, unfinished: 0 });
  });

  it("passes the fictional seed and refuses any record not marked fictional, reporting counts only", async () => {
    await clearHistory();
    await recordAll();
    await database.db.$transaction((tx) => applyFixtures(tx, fixtures), { timeout: 30000 });
    assert.deepEqual(await nonFictionalCounts(database.db), { agencies: 0, facilities: 0, accounts: 0, organizations: 0, locations: 0 });
    assert.deepEqual(await hostedStartupProblems(async () => database.db, { expected }), []);
    const healthy = createHostedHealthChecks(async () => database.db, { expected });
    assert.deepEqual(await healthy(), { schema: { status: "pass" }, fictionalData: { status: "pass" } });

    // A record that is not marked fictional, as a mistaken import or manual insert would create.
    await database.query("UPDATE organizations SET is_fictional = false WHERE id = $1", [fixtures.organizations[0].id]);
    await database.query("UPDATE accounts SET is_fictional = false WHERE id IN ($1, $2)", [fixtures.accounts[0].id, fixtures.accounts[1].id]);
    assert.deepEqual(await nonFictionalCounts(database.db), { agencies: 0, facilities: 0, accounts: 2, organizations: 1, locations: 0 });
    const problems = await hostedStartupProblems(async () => database.db, { expected });
    assert.deepEqual(problems, ["The database contains records not marked fictional (accounts: 2, organizations: 1). The hosted fictional demonstration serves fictional data only."]);
    for (const value of [fixtures.organizations[0].legalName, fixtures.accounts[0].displayName, fixtures.accounts[0].id]) {
      assert.ok(!problems[0].includes(value), "no record content in the message");
    }
    assert.deepEqual(await healthy(), { schema: { status: "pass" }, fictionalData: { status: "fail" } });

    await database.query("UPDATE organizations SET is_fictional = true WHERE id = $1", [fixtures.organizations[0].id]);
    await database.query("UPDATE accounts SET is_fictional = true WHERE id IN ($1, $2)", [fixtures.accounts[0].id, fixtures.accounts[1].id]);
    assert.deepEqual(await hostedStartupProblems(async () => database.db, { expected }), []);
  });

  it("skips the fictional-data health check while the schema is not current", async () => {
    await clearHistory();
    const check = createHostedHealthChecks(async () => database.db, { expected });
    assert.deepEqual(await check(), { schema: { status: "fail" }, fictionalData: { status: "skipped", reason: "schema is not current" } });
    await recordAll();
  });

  it("fails closed, logging only the error name and code, when the database cannot be checked", async () => {
    const secret = "postgresql://demo:never-print-this@db.steadroute.invalid/steadroute_demo";
    const unreachable = async () => { throw Object.assign(new Error(`connect failed for ${secret}`), { code: "ENOTFOUND" }); };
    const log = captureLogger();
    const problems = await hostedStartupProblems(unreachable, { expected, logger: log.logger });
    assert.deepEqual(problems, ["The database could not be checked, so the fictional-data and migration guards cannot pass. Check DATABASE_URL and the database's availability."]);
    const check = createHostedHealthChecks(unreachable, { expected, logger: log.logger });
    assert.deepEqual(await check(), { schema: { status: "fail" }, fictionalData: { status: "skipped", reason: "schema is not current" } });
    // A query that never answers is bounded by the timeout.
    const hanging = async () => ({ $queryRaw: () => new Promise(() => {}) });
    assert.deepEqual(await hostedStartupProblems(hanging, { expected, timeoutMs: 50, logger: log.logger }), problems);
    assert.ok(!log.lines.join("").includes("never-print-this"));
    assert.deepEqual(log.entries().map((entry) => entry.errorCode), ["ENOTFOUND", "ENOTFOUND", "ETIMEDOUT"]);
  });
});
