// Which connection Prisma commands use (prisma.config.js, deployment plan H1). Each case loads the real configuration
// file in a child process whose working directory is a new temporary folder, so the project's own .env is never read
// and only the variables given here exist. The child reports which fictional URL was chosen, never the URL itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { PROJECT_ROOT } from "../src/config.js";

const APPLICATION = "postgresql://app:app-secret@db.steadroute.invalid:5432/steadroute_demo?sslmode=verify-full";
const MIGRATION = "postgresql://migrator:migration-secret@direct.steadroute.invalid:5432/steadroute_demo?sslmode=verify-full";
const CONFIG_URL = pathToFileURL(path.join(PROJECT_ROOT, "prisma.config.js")).href;
const PROBE = `
const { default: config } = await import(${JSON.stringify(CONFIG_URL)});
const url = config.datasource.url;
process.stdout.write(url === process.env.EXPECT_APPLICATION ? "application" : url === process.env.EXPECT_MIGRATION ? "migration" : url === "" ? "none" : "other");
`;

function loadPrismaConfig({ env = {}, dotEnv } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "steadroute-prisma-config-"));
  try {
    if (dotEnv !== undefined) writeFileSync(path.join(dir, ".env"), dotEnv);
    const base = { PATH: process.env.PATH, EXPECT_APPLICATION: APPLICATION, EXPECT_MIGRATION: MIGRATION, CHECKPOINT_DISABLE: "1" };
    if (process.env.SystemRoot) base.SystemRoot = process.env.SystemRoot;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], { cwd: dir, env: { ...base, ...env }, encoding: "utf8", timeout: 60000 });
    return { status: result.status, chosen: result.stdout, stderr: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("Prisma CLI for deployment migrations", () => {
  it("is a pinned production dependency matching the client, so pruning devDependencies keeps `npm run db:migrate` working", () => {
    const pkg = JSON.parse(readFileSync(path.join(PROJECT_ROOT, "package.json"), "utf8"));
    const lock = JSON.parse(readFileSync(path.join(PROJECT_ROOT, "package-lock.json"), "utf8"));
    assert.match(pkg.dependencies.prisma, /^\d+\.\d+\.\d+$/, "exact pin");
    assert.equal(pkg.dependencies.prisma, pkg.dependencies["@prisma/client"]);
    assert.equal(pkg.dependencies.prisma, pkg.dependencies["@prisma/adapter-pg"]);
    assert.equal(pkg.devDependencies.prisma, undefined);
    assert.equal(pkg.scripts["db:migrate"], "prisma migrate deploy");
    assert.equal(lock.packages[""].dependencies.prisma, pkg.dependencies.prisma);
    const installed = lock.packages["node_modules/prisma"];
    assert.equal(installed.version, pkg.dependencies.prisma);
    assert.ok(!installed.dev && !installed.devOptional, "the lockfile keeps the CLI in the production tree");
  });
});

describe("Prisma command connection", () => {
  it("keeps local commands on DATABASE_URL, from the environment or .env", () => {
    assert.deepEqual(loadPrismaConfig({ env: { DATABASE_URL: APPLICATION } }).chosen, "application");
    assert.deepEqual(loadPrismaConfig({ dotEnv: `DATABASE_URL=${APPLICATION}\n` }).chosen, "application");
    assert.deepEqual(loadPrismaConfig({ env: { DATABASE_URL: APPLICATION, MIGRATION_DATABASE_URL: "" } }).chosen, "application");
    assert.deepEqual(loadPrismaConfig().chosen, "none", "generate and validate still work without any URL");
  });

  it("uses MIGRATION_DATABASE_URL from the hosting environment for the migration runner", () => {
    assert.equal(loadPrismaConfig({ env: { DATABASE_URL: APPLICATION, MIGRATION_DATABASE_URL: MIGRATION } }).chosen, "migration");
    assert.equal(loadPrismaConfig({ env: { MIGRATION_DATABASE_URL: MIGRATION }, dotEnv: `DATABASE_URL=${APPLICATION}\n` }).chosen, "migration");
  });

  it("refuses MIGRATION_DATABASE_URL in .env, so a local command cannot be redirected, without printing it", () => {
    const result = loadPrismaConfig({ env: { DATABASE_URL: APPLICATION }, dotEnv: `MIGRATION_DATABASE_URL=${MIGRATION}\n` });
    assert.notEqual(result.status, 0);
    assert.equal(result.chosen, "");
    assert.match(result.stderr, /MIGRATION_DATABASE_URL is set in \.env\. It is a hosting variable for the deployment migration runner only/);
    assert.ok(!result.stderr.includes("migration-secret") && !result.stderr.includes("app-secret"));
    // An empty line in .env is not a value and is ignored.
    assert.equal(loadPrismaConfig({ env: { DATABASE_URL: APPLICATION }, dotEnv: "MIGRATION_DATABASE_URL=\n" }).chosen, "application");
  });
});
