// The disposable-database target rules (test/postgresql-harness.js). No database is contacted: every host below is in
// the reserved .invalid domain, and the guard resolves targets with the installed pg driver's own parser without
// connecting.
import assert from "node:assert/strict";
import { it } from "node:test";
import { createPostgresqlDatabase, effectiveTarget, fixtureDatabase, selectedEngine, testDatabaseTarget } from "./postgresql-harness.js";

const TEST = "postgresql://tester:secret-value@db.steadroute.invalid:5432/steadroute_test";
const APP = "postgresql://app:other-secret@db.steadroute.invalid:5432/steadroute";
const PG_VARIABLES = ["PGHOST", "PGPORT", "PGDATABASE", "PGUSER"];

// Runs `work` with exactly these PG* variables, then restores the process environment.
function withPgEnvironment(values, work) {
  const saved = Object.fromEntries(PG_VARIABLES.map((name) => [name, process.env[name]]));
  try {
    for (const name of PG_VARIABLES) {
      if (values[name] === undefined) delete process.env[name];
      else process.env[name] = values[name];
    }
    return work();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
const refused = (error) => /resolves to the same database as DATABASE_URL/.test(error.message) && !/secret|steadroute\b/.test(error.message);
const refuses = (test, app) => assert.throws(() => testDatabaseTarget({ TEST_DATABASE_URL: test, DATABASE_URL: app }), refused, `${test} against ${app}`);
const accepts = (test, app) => assert.deepEqual(testDatabaseTarget({ TEST_DATABASE_URL: test, DATABASE_URL: app }), { url: test, skip: false }, `${test} against ${app}`);

it("never falls back to DATABASE_URL when no test database is named", () => {
  for (const env of [{}, { DATABASE_URL: APP }, { TEST_DATABASE_URL: "   ", DATABASE_URL: APP }]) {
    assert.deepEqual(testDatabaseTarget(env), { url: null, skip: "TEST_DATABASE_URL is not set; this database test did not run." });
  }
});

it("treats the .env.example placeholder as no database", () => {
  const { url, skip } = testDatabaseTarget({ TEST_DATABASE_URL: "postgresql://USER:PASSWORD@HOST:5432/DATABASE_TEST?sslmode=require" });
  assert.equal(url, null);
  assert.match(skip, /placeholder/);
});

it("refuses a test target identical to the application database, and accepts a different database", () => {
  withPgEnvironment({}, () => {
    refuses(APP, APP);
    refuses("postgresql://someone:else@db.steadroute.invalid/steadroute?sslmode=disable", APP);
    accepts(TEST, APP);
  });
});

it("also refuses a test target that resolves to the deployment migration database", () => {
  withPgEnvironment({}, () => {
    const migration = "postgresql://migrator:other-secret@db.steadroute.invalid:5432/steadroute_migrate";
    assert.throws(
      () => testDatabaseTarget({ TEST_DATABASE_URL: "postgresql://t:p@DB.steadroute.invalid/steadroute_migrate", DATABASE_URL: APP, MIGRATION_DATABASE_URL: migration }),
      (error) => /resolves to the same database as MIGRATION_DATABASE_URL/.test(error.message) && !/secret|steadroute_migrate/.test(error.message),
    );
    assert.deepEqual(testDatabaseTarget({ TEST_DATABASE_URL: TEST, DATABASE_URL: APP, MIGRATION_DATABASE_URL: migration }), { url: TEST, skip: false });
  });
});

it("resolves percent-encoded database names as the driver does", () => {
  withPgEnvironment({}, () => {
    assert.equal(effectiveTarget("postgresql://t:p@db.steadroute.invalid/stead%72oute", "T").database, "steadroute");
    refuses("postgresql://t:p@db.steadroute.invalid/stead%72oute", APP);
    refuses("postgresql://t:p@db.steadroute.invalid/%73%74%65%61%64%72%6F%75%74%65", APP);
    refuses("postgresql://t:p@db.steadroute.invalid/my%20data", "postgresql://a:b@db.steadroute.invalid/my data");
    // The driver sends the exact name; PostgreSQL database names are case-sensitive at connection.
    accepts("postgresql://t:p@db.steadroute.invalid/SteadRoute", APP);
  });
});

it("applies the driver's host and port query-parameter overrides", () => {
  withPgEnvironment({}, () => {
    assert.deepEqual(effectiveTarget("postgresql://t:p@elsewhere.invalid:7000/steadroute?host=db.steadroute.invalid&port=5432", "T"),
      { server: "db.steadroute.invalid", port: 5432, database: "steadroute" });
    refuses("postgresql://t:p@elsewhere.invalid/steadroute?host=db.steadroute.invalid", APP);
    refuses("postgresql://t:p@db.steadroute.invalid:6543/steadroute?port=5432", APP);
    refuses(TEST.replace("/steadroute_test", "/steadroute?host=DB.SteadRoute.invalid"), APP);
    // The overrides also move a target away: then it is a different database.
    accepts("postgresql://t:p@db.steadroute.invalid/steadroute?port=6543", APP);
    accepts("postgresql://t:p@db.steadroute.invalid/steadroute?host=replica.steadroute.invalid", APP);
  });
});

it("fills missing parts from the driver's defaults and this process's PG* variables", () => {
  withPgEnvironment({}, () => {
    refuses("postgresql://t:p@db.steadroute.invalid:5432/steadroute", "postgresql://a:b@db.steadroute.invalid/steadroute");
    // No database in the URL: the driver uses the user's name.
    refuses("postgresql://steadroute:p@db.steadroute.invalid", APP);
    // No host: the driver uses localhost, the same server as any other spelling of this computer.
    refuses("postgresql://t:p@/steadroute", "postgresql://a:b@127.0.0.1:5432/steadroute");
    refuses("postgresql://t:p@[::1]/steadroute", "postgresql://a:b@localhost/steadroute");
    accepts("postgresql://t:p@localhost/steadroute_test", "postgresql://a:b@127.0.0.1/steadroute");
  });
  withPgEnvironment({ PGPORT: "6543", PGHOST: "db.steadroute.invalid" }, () => {
    refuses("postgresql://t:p@/steadroute", "postgresql://a:b@db.steadroute.invalid:6543/steadroute");
    accepts("postgresql://t:p@/steadroute", APP);
  });
});

it("refuses before connecting when the factory is called directly with an equivalent target", async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = APP;
  try {
    await withPgEnvironment({}, () => assert.rejects(createPostgresqlDatabase("postgresql://t:p@db.steadroute.invalid/stead%72oute")(), refused));
  } finally {
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
});

it("rejects a value the driver cannot resolve, without echoing it", () => {
  for (const value of ["not a url secret-value", "mysql://u:secret-value@h.invalid/d", "postgresql://u:secret-value@h.invalid/d?port=abc"]) {
    assert.throws(() => testDatabaseTarget({ TEST_DATABASE_URL: value }), (error) => !error.message.includes("secret-value"), value);
  }
  assert.throws(() => testDatabaseTarget({ TEST_DATABASE_URL: TEST, DATABASE_URL: "postgresql://u:secret-value@h.invalid/d?port=abc" }),
    (error) => /DATABASE_URL cannot be read|does not resolve/.test(error.message) && !error.message.includes("secret-value"));
});

it("defaults the shared fixtures to PGlite and makes a PostgreSQL choice without a test database an error", () => {
  assert.equal(selectedEngine({}), "pglite");
  assert.equal(selectedEngine({ STEADROUTE_TEST_ENGINE: " PostgreSQL " }), "postgresql");
  assert.throws(() => selectedEngine({ STEADROUTE_TEST_ENGINE: "sqlite" }), /pglite.*postgresql/);
  assert.equal(fixtureDatabase({ DATABASE_URL: APP }), undefined, "PGlite: the demo's own default factory");
  assert.throws(() => fixtureDatabase({ STEADROUTE_TEST_ENGINE: "postgresql", DATABASE_URL: APP }), /needs a disposable test database/);
  assert.equal(typeof fixtureDatabase({ STEADROUTE_TEST_ENGINE: "postgresql", TEST_DATABASE_URL: TEST }), "function");
});
