import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultPostgresqlSuites, postgresqlSelection } from "../scripts/lib/postgresql-suites.js";

// The file selection of `npm run test:postgresql` (deployment plan H0, H4). Reads file text and starts the runner only
// with --list or without a test database, so nothing connects to any database.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = (...parts) => path.join("test", ...parts);

describe("PostgreSQL test runner selection", () => {
  it("selects the environment-engine suites, including the hosted initialization suite, plus test/db", () => {
    const files = defaultPostgresqlSuites(ROOT);
    for (const expected of [file("hosted-init.test.js"), file("hosted-workstation.test.js"), file("professional-enrollment.test.js"), file("db", "races.test.js")]) {
      assert.ok(files.includes(expected), expected);
    }
    // Not selected: the harness's own unit tests (explicit environments) and suites that never open a fixture database.
    for (const excluded of [file("postgresql-harness.test.js"), file("config.test.js"), file("postgresql-runner.test.js")]) {
      assert.ok(!files.includes(excluded), excluded);
    }
    assert.equal(new Set(files).size, files.length);
  });

  it("keeps an explicit file selection exactly as given", () => {
    const explicit = [file("hosted-init.test.js"), file("db", "races.test.js")];
    assert.deepEqual(postgresqlSelection(explicit, ROOT), { list: false, files: explicit });
    assert.deepEqual(postgresqlSelection(["--list", file("config.test.js")], ROOT), { list: true, files: [file("config.test.js")] });
    assert.deepEqual(postgresqlSelection([], ROOT).files, defaultPostgresqlSuites(ROOT));
  });

  it("lists its selection without a test database, and still refuses to run without one", () => {
    const env = { ...process.env };
    for (const name of ["TEST_DATABASE_URL", "DATABASE_URL", "MIGRATION_DATABASE_URL", "STEADROUTE_TEST_ENGINE"]) delete env[name];
    const runner = path.join(ROOT, "scripts", "test-postgresql.js");
    const listed = spawnSync(process.execPath, [runner, "--list"], { cwd: ROOT, env, encoding: "utf8" });
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /test files would run on PostgreSQL/);
    assert.ok(listed.stdout.includes(file("hosted-init.test.js")));
    const explicit = spawnSync(process.execPath, [runner, "--list", file("hosted-init.test.js")], { cwd: ROOT, env, encoding: "utf8" });
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.match(explicit.stdout, /^1 test files would run on PostgreSQL:\n {2}test[\\/]hosted-init\.test\.js\n$/);
    const refused = spawnSync(process.execPath, [runner], { cwd: ROOT, env, encoding: "utf8" });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /PostgreSQL checks not run: TEST_DATABASE_URL is not set/);
  });
});
