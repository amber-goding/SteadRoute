import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadConfig, ConfigError, PROJECT_ROOT, PUBLIC_DIR } from "../src/config.js";

function problemsFor(env) {
  try {
    loadConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError, `expected ConfigError, got ${error?.name}`);
    return error;
  }
  assert.fail("expected configuration to be rejected");
}

describe("configuration", () => {
  it("uses safe local defaults when nothing is set", () => {
    const config = loadConfig({});
    assert.equal(config.nodeEnv, "development");
    assert.equal(config.port, 3000);
    assert.equal(config.host, "127.0.0.1");
    assert.equal(config.hasDatabase, false);
    assert.equal(config.databaseUrl, null);
    assert.equal(config.privateStorageDir, path.join(PROJECT_ROOT, "private-storage"));
    assert.ok(Object.isFrozen(config));
  });

  it("binds all interfaces by default in production and requires a database", () => {
    const error = problemsFor({ NODE_ENV: "production" });
    assert.ok(error.problems.some((p) => p.includes("DATABASE_URL is required")));

    const config = loadConfig({ NODE_ENV: "production", DATABASE_URL: "postgresql://user:pw@db.invalid:5432/app" });
    assert.equal(config.host, "0.0.0.0");
    assert.equal(config.isProduction, true);
  });

  it("rejects an unknown NODE_ENV", () => {
    const error = problemsFor({ NODE_ENV: "staging" });
    assert.match(error.message, /NODE_ENV must be one of/);
  });

  for (const port of ["abc", "70000", "-1", "3.5", "1e3", " 80"]) {
    it(`rejects PORT=${JSON.stringify(port)}`, () => {
      const error = problemsFor({ PORT: port });
      assert.match(error.message, /PORT must be a whole number/);
    });
  }

  it("accepts PORT=0 so tests can request a free port", () => {
    assert.equal(loadConfig({ PORT: "0" }).port, 0);
  });

  it("rejects non-PostgreSQL or malformed DATABASE_URL values without echoing them", () => {
    const secret = "s3cret-should-never-print";
    for (const value of [`mysql://admin:${secret}@db.invalid/app`, `not a url ${secret}`]) {
      const error = problemsFor({ DATABASE_URL: value });
      assert.match(error.message, /DATABASE_URL/);
      assert.ok(!error.message.includes(secret), "error message must not include the supplied value");
    }
  });

  it("reports every problem at once", () => {
    const error = problemsFor({ NODE_ENV: "staging", PORT: "abc", DATABASE_URL: "mysql://x" });
    assert.equal(error.problems.length, 3);
  });

  it("never serializes the database URL", () => {
    const url = "postgresql://user:hidden-password@db.invalid:5432/app";
    const config = loadConfig({ DATABASE_URL: url });
    assert.equal(config.databaseUrl, url);
    assert.equal(config.hasDatabase, true);
    assert.ok(!JSON.stringify(config).includes("hidden-password"));
    assert.ok(!Object.keys(config).includes("databaseUrl"));
  });

  it("keeps private storage outside the public assets directory", () => {
    for (const dir of ["public", "public/uploads", path.join(PUBLIC_DIR, "css"), ".", PROJECT_ROOT]) {
      const error = problemsFor({ PRIVATE_STORAGE_DIR: dir });
      assert.match(error.message, /PRIVATE_STORAGE_DIR must be outside the public assets directory/);
    }
    assert.match(problemsFor({ PRIVATE_STORAGE_DIR: "views/uploads" }).message, /outside the views directory/);
  });

  it("serves the fictional demo catalog by default outside production and the database in production", () => {
    assert.equal(loadConfig({}).catalogSource, "demo");
    assert.equal(loadConfig({ NODE_ENV: "test" }).catalogSource, "demo");
    assert.equal(loadConfig({ DATABASE_URL: "postgresql://u:p@db.invalid/app" }).catalogSource, "demo", "a configured database does not switch the source by itself");
    assert.equal(loadConfig({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app" }).catalogSource, "database");
    assert.equal(loadConfig({ CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://u:p@db.invalid/app" }).catalogSource, "database");
  });

  it("refuses the demo catalog in production and the database catalog without a database", () => {
    assert.match(problemsFor({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app", CATALOG_SOURCE: "demo" }).message, /CATALOG_SOURCE=demo serves fictional fixtures/);
    assert.match(problemsFor({ CATALOG_SOURCE: "database" }).message, /CATALOG_SOURCE=database requires DATABASE_URL/);
    assert.match(problemsFor({ CATALOG_SOURCE: "fixtures" }).message, /CATALOG_SOURCE must be one of: demo, database/);
  });

  it("accepts private storage in a sibling or absolute location", () => {
    assert.equal(loadConfig({ PRIVATE_STORAGE_DIR: "private-storage" }).privateStorageDir, path.join(PROJECT_ROOT, "private-storage"));
    const absolute = path.resolve(PROJECT_ROOT, "..", "steadroute-private-files");
    assert.equal(loadConfig({ PRIVATE_STORAGE_DIR: absolute }).privateStorageDir, absolute);
  });
});
