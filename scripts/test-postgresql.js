// Runs the PostgreSQL checks of deployment plan step H0 against a disposable test database:
//   * every test file that uses the shared enrollment fixture (test/enrollment-fixture.js), with
//     STEADROUTE_TEST_ENGINE=postgresql, so each case gets its own new schema in TEST_DATABASE_URL;
//   * every database test in test/db (including the independent-connection races and the upgrade rehearsal).
// It reads only TEST_DATABASE_URL (from the environment or the untracked .env), never DATABASE_URL as a fallback,
// and refuses to start when no usable test database is configured. Connection values are never printed.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testDatabaseTarget } from "../test/postgresql-harness.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const { url, skip } = testDatabaseTarget();
if (!url) {
  console.error(`PostgreSQL checks not run: ${skip}`);
  console.error("Set TEST_DATABASE_URL to an authorized, disposable PostgreSQL database (never shared or production data).");
  process.exit(1);
}
const list = (dir, keep) => readdirSync(path.join(root, dir)).filter((name) => name.endsWith(".test.js")).sort()
  .map((name) => path.join(dir, name)).filter(keep);
const fixtureSuites = list("test", (file) => readFileSync(path.join(root, file), "utf8").includes('from "./enrollment-fixture.js"'));
const databaseSuites = list(path.join("test", "db"), () => true);
const extra = process.argv.slice(2);
const files = extra.length ? extra : [...fixtureSuites, ...databaseSuites];
console.log(`Running ${files.length} test files on PostgreSQL (one disposable schema per fixture).`);
const result = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...files], {
  cwd: root, stdio: "inherit", env: { ...process.env, STEADROUTE_TEST_ENGINE: "postgresql" },
});
process.exit(result.status ?? 1);
