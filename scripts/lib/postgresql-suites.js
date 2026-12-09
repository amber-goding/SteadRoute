// The test files `npm run test:postgresql` runs (deployment plan H0, H4). Reads file text only; never connects.
//
// By default: every test file in test/ that takes its database from the engine the environment selects, plus every
// database test in test/db. A file takes the selected engine when it imports the shared enrollment fixture
// (test/enrollment-fixture.js) or calls the harness's `fixtureDatabase()` with no arguments, which reads
// STEADROUTE_TEST_ENGINE (test/hosted-init.test.js does). The harness's own unit tests pass `fixtureDatabase` an explicit
// environment instead, so they are not selected. File paths given on the command line replace the default list.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const SELECTED_ENGINE = [/from "\.\/enrollment-fixture\.js"/, /\bfixtureDatabase\(\)/];

const testFiles = (root, dir) => readdirSync(path.join(root, dir)).filter((name) => name.endsWith(".test.js")).sort().map((name) => path.join(dir, name));

export function defaultPostgresqlSuites(root) {
  const fixtureSuites = testFiles(root, "test").filter((file) => {
    const text = readFileSync(path.join(root, file), "utf8");
    return SELECTED_ENGINE.some((pattern) => pattern.test(text));
  });
  return [...fixtureSuites, ...testFiles(root, path.join("test", "db"))];
}

// { list, files }: `--list` prints the selection without running anything or reading TEST_DATABASE_URL.
export function postgresqlSelection(argv, root) {
  const list = argv.includes("--list");
  const explicit = argv.filter((arg) => arg !== "--list");
  return { list, files: explicit.length ? explicit : defaultPostgresqlSuites(root) };
}
