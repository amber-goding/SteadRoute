import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadConfig, ConfigError, PROJECT_ROOT, PUBLIC_DIR } from "../src/config.js";
import { randomBytes } from "node:crypto";
import { HOSTED_SURFACE_SECRET_NAMES, hostedTestEnv } from "./helpers.js";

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

describe("hosted fictional demonstration profile configuration", () => {
  const hasProblem = (env, pattern) => {
    const error = problemsFor(env);
    assert.ok(error.problems.some((problem) => pattern.test(problem)), `expected ${pattern} in:\n${error.message}`);
    return error;
  };

  it("keeps the standard profile by default", () => {
    for (const env of [{}, { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app" }, { DEPLOYMENT_PROFILE: "standard" }]) {
      const config = loadConfig(env);
      assert.equal(config.deploymentProfile, "standard");
      assert.equal(config.isHostedDemo, false);
      assert.equal(config.hostedSurface, null);
      assert.equal(config.surfaceSecret, null);
    }
    // The standard production profile is unchanged: no TLS-mode or MFA-key requirement is added to it.
    assert.equal(loadConfig({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app?sslmode=require" }).isProduction, true);
  });

  it("accepts a complete hosted configuration for each surface", () => {
    for (const surface of ["web", "doc"]) {
      const env = hostedTestEnv(surface);
      const config = loadConfig(env);
      assert.equal(config.deploymentProfile, "hosted-fictional-demo");
      assert.equal(config.isHostedDemo, true);
      assert.equal(config.hostedSurface, surface);
      assert.equal(config.isProduction, true);
      assert.equal(config.catalogSource, "database");
      assert.equal(config.host, "0.0.0.0");
      assert.equal(config.surfaceSecret, env[HOSTED_SURFACE_SECRET_NAMES[surface]]);
      assert.ok(!Object.keys(config).includes("surfaceSecret"));
      const serialized = JSON.stringify(config);
      assert.ok(!serialized.includes("fictional-secret"), "the database URL is never serialized");
      assert.ok(!serialized.includes(config.surfaceSecret), "the surface secret is never serialized");
    }
  });

  it("rejects an unknown profile name", () => {
    hasProblem({ DEPLOYMENT_PROFILE: "hosted" }, /DEPLOYMENT_PROFILE must be one of: standard, hosted-fictional-demo/);
    hasProblem({ DEPLOYMENT_PROFILE: "Hosted-Fictional-Demo" }, /DEPLOYMENT_PROFILE must be one of/);
  });

  it("requires NODE_ENV=production, so production cookies, HSTS and refusals stay on", () => {
    for (const nodeEnv of [undefined, "development", "test"]) {
      const env = hostedTestEnv("web", { NODE_ENV: nodeEnv });
      if (nodeEnv === undefined) delete env.NODE_ENV;
      hasProblem(env, /requires NODE_ENV=production/);
    }
  });

  it("requires a valid surface and accepts the surface setting only in the hosted profile", () => {
    const missing = hostedTestEnv("web");
    delete missing.HOSTED_DEMO_SURFACE;
    hasProblem(missing, /HOSTED_DEMO_SURFACE is required/);
    for (const surface of ["DOC", "Web", "admin", "web,doc", " web"]) {
      hasProblem(hostedTestEnv(surface), /HOSTED_DEMO_SURFACE must be one of: web, doc/);
    }
    // A service given a surface but not the profile would otherwise run the standard profile on a DOC address.
    for (const env of [{ HOSTED_DEMO_SURFACE: "doc" }, { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app", HOSTED_DEMO_SURFACE: "doc" }]) {
      hasProblem(env, /HOSTED_DEMO_SURFACE is only valid with DEPLOYMENT_PROFILE=hosted-fictional-demo/);
    }
  });

  it("requires each surface's own secret and refuses the other surface's secret on it", () => {
    for (const [surface, required, other] of [["web", "HOSTED_DEMO_PRESENTER_KEY", "HOSTED_DEMO_WORKSTATION_SECRET"], ["doc", "HOSTED_DEMO_WORKSTATION_SECRET", "HOSTED_DEMO_PRESENTER_KEY"]]) {
      for (const missing of [undefined, ""]) {
        const env = hostedTestEnv(surface, { [required]: missing });
        if (missing === undefined) delete env[required];
        hasProblem(env, new RegExp(`^${required} is required on the ${surface} surface\\.$`));
      }
      const misplaced = randomBytes(32).toString("base64url");
      const error = hasProblem(hostedTestEnv(surface, { [other]: misplaced }), new RegExp(`^${other} belongs only to the ${surface === "web" ? "doc" : "web"} surface`));
      assert.ok(!error.message.includes(misplaced));
      // Even an empty copy of the other surface's variable is refused: each service holds only its own secret.
      hasProblem(hostedTestEnv(surface, { [other]: "" }), new RegExp(`^${other} belongs only to`));
    }
  });

  it("refuses short, spaced, repetitive or reused surface secrets without printing them", () => {
    const mfa = randomBytes(32).toString("base64url");
    const cases = [
      ["a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P", /must contain 32 to 512 characters/],
      ["x".repeat(513), /must contain 32 to 512 characters/],
      ["correct horse battery staple and more words", /visible ASCII characters only, without spaces/],
      ["abcdefghijklmnopqrstuvwxyz0123456789\tABC", /visible ASCII characters only/],
      ["tëst-secret-value-with-accents-0123456789", /visible ASCII characters only/],
      ["ab".repeat(20), /looks too repetitive/],
      ["0123456789a0123456789a0123456789a", /looks too repetitive/],
      [mfa, /must differ from PROFESSIONAL_MFA_KEY/],
    ];
    for (const surface of ["web", "doc"]) {
      const name = HOSTED_SURFACE_SECRET_NAMES[surface];
      for (const [value, pattern] of cases) {
        const error = hasProblem(hostedTestEnv(surface, { PROFESSIONAL_MFA_KEY: mfa, [name]: value }), new RegExp(`^${name} .*${pattern.source}`));
        assert.ok(!error.message.includes(value), `${surface}: value not printed`);
      }
    }
  });

  it("accepts surface secrets only with the hosted profile", () => {
    for (const name of ["HOSTED_DEMO_PRESENTER_KEY", "HOSTED_DEMO_WORKSTATION_SECRET"]) {
      const value = randomBytes(32).toString("base64url");
      for (const env of [{ [name]: value }, { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app", [name]: value }]) {
        const error = hasProblem(env, new RegExp(`^${name} is only valid with DEPLOYMENT_PROFILE=hosted-fictional-demo\\.$`));
        assert.ok(!error.message.includes(value));
      }
    }
  });

  it("requires the database, the database catalog and the MFA key", () => {
    const noDatabase = hostedTestEnv("web");
    delete noDatabase.DATABASE_URL;
    hasProblem(noDatabase, /DATABASE_URL is required when NODE_ENV is production/);
    hasProblem(hostedTestEnv("doc", { CATALOG_SOURCE: "demo" }), /CATALOG_SOURCE=demo serves fictional fixtures/);
    const noKey = hostedTestEnv("doc");
    delete noKey.PROFESSIONAL_MFA_KEY;
    hasProblem(noKey, /PROFESSIONAL_MFA_KEY is required with DEPLOYMENT_PROFILE=hosted-fictional-demo/);
    hasProblem(hostedTestEnv("web", { PROFESSIONAL_MFA_KEY: "not-a-key" }), /PROFESSIONAL_MFA_KEY requires database mode and a random 32-byte key/);
  });

  it("refuses every local DEMO_* setting by name, whatever its value, without printing values", () => {
    const value = "fictional demo passphrase 7f3a";
    for (const key of ["DEMO_SAGUARO_PASSWORD", "DEMO_JUNIPER_PASSWORD", "DEMO_ENROLLMENT_STAFF_PASSWORD", "DEMO_WORKSTATION_PORT",
      "DEMO_PROFESSIONAL_ADMIN_PASSWORD", "DEMO_RECOVERY_OPERATOR_PASSWORD", "DEMO_ENROLLMENT_PORT", "DEMO_ANYTHING_NEW"]) {
      for (const setting of [value, ""]) {
        const error = hasProblem(hostedTestEnv("web", { [key]: setting }), new RegExp(`refuses local demonstration settings: remove ${key}\\.`));
        assert.ok(!error.message.includes(value));
      }
    }
    const both = hasProblem(hostedTestEnv("doc", { DEMO_WORKSTATION_PORT: "3001", DEMO_ENROLLMENT_PORT: "3002" }), /remove DEMO_ENROLLMENT_PORT, DEMO_WORKSTATION_PORT\./);
    assert.ok(!both.message.includes("3001"));
  });

  it("requires sslmode=verify-full for a networked database and refuses weaker or ambiguous modes", () => {
    const base = "postgresql://demo:fictional-secret@db.steadroute.invalid:5432/steadroute_demo";
    for (const query of ["", "?sslmode=require", "?sslmode=prefer", "?sslmode=disable", "?sslmode=no-verify", "?sslmode=verify-ca",
      "?sslmode=VERIFY-FULL", "?sslmode=verify-full&sslmode=require", "?sslmode=require&sslmode=verify-full"]) {
      const error = hasProblem(hostedTestEnv("web", { DATABASE_URL: base + query }), /requires DATABASE_URL to use sslmode=verify-full/);
      assert.ok(!error.message.includes("fictional-secret"));
    }
    assert.equal(loadConfig(hostedTestEnv("web", { DATABASE_URL: `${base}?sslmode=verify-full&connect_timeout=5` })).hostedSurface, "web");
  });

  it("lets only a loopback database without a host override omit TLS", () => {
    for (const url of ["postgresql://u:p@localhost:5432/demo", "postgresql://u:p@127.0.0.1/demo?sslmode=disable", "postgresql://u:p@[::1]:5432/demo"]) {
      assert.equal(loadConfig(hostedTestEnv("doc", { DATABASE_URL: url })).hostedSurface, "doc", url);
    }
    for (const url of ["postgresql://u:p@localhost/demo?host=db.steadroute.invalid", "postgresql://u:p@127.0.0.1/demo?hostaddr=192.0.2.10", "postgresql://u:p@127.0.0.2/demo"]) {
      hasProblem(hostedTestEnv("doc", { DATABASE_URL: url }), /requires DATABASE_URL to use sslmode=verify-full/);
    }
  });

  it("never lets MIGRATION_DATABASE_URL reach the application's connection", () => {
    const migration = "postgresql://migrator:migration-secret@db.steadroute.invalid:5432/steadroute_demo?sslmode=verify-full";
    for (const env of [hostedTestEnv("web", { MIGRATION_DATABASE_URL: migration }), { DATABASE_URL: "postgresql://u:p@db.invalid/app", MIGRATION_DATABASE_URL: migration }]) {
      const config = loadConfig(env);
      assert.equal(config.databaseUrl, env.DATABASE_URL);
      assert.ok(!JSON.stringify(config).includes("migration-secret"));
    }
  });
});
