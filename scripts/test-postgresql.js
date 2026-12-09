// Runs the PostgreSQL checks of deployment plan steps H0 and H4 against a disposable test database:
//   * every test file that takes its database from the environment-selected engine (the shared enrollment fixture, or
//     the harness's fixtureDatabase(), as test/hosted-init.test.js does), with STEADROUTE_TEST_ENGINE=postgresql, so each
//     case gets its own new schema in TEST_DATABASE_URL;
//   * every database test in test/db (including the independent-connection races and the upgrade rehearsal).
// See scripts/lib/postgresql-suites.js for the selection. File paths on the command line replace it. `--list` prints
// the files that would run and exits without reading TEST_DATABASE_URL or connecting.
// It reads only TEST_DATABASE_URL (from the environment or the untracked .env), never DATABASE_URL as a fallback,
// and refuses to start when no usable test database is configured. Connection values are never printed.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { testDatabaseTarget } from "../test/postgresql-harness.js";
import { postgresqlSelection } from "./lib/postgresql-suites.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const { list, files } = postgresqlSelection(process.argv.slice(2), root);
if (list) {
  console.log(`${files.length} test files would run on PostgreSQL:\n${files.map((file) => `  ${file}`).join("\n")}`);
  process.exit(0);
}
const { url, skip } = testDatabaseTarget();
if (!url) {
  console.error(`PostgreSQL checks not run: ${skip}`);
  console.error("Set TEST_DATABASE_URL to an authorized, disposable PostgreSQL database (never shared or production data).");
  process.exit(1);
}
console.log(`Running ${files.length} test files on PostgreSQL (one disposable schema per fixture).`);
const result = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...files], {
  cwd: root, stdio: "inherit", env: { ...process.env, STEADROUTE_TEST_ENGINE: "postgresql" },
});
process.exit(result.status ?? 1);
