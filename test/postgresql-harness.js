// Disposable PostgreSQL databases for tests (deployment plan H0).
//
// The only connection setting read is TEST_DATABASE_URL, which must name a disposable test database that nobody else
// relies on. DATABASE_URL is never used as a fallback; it and MIGRATION_DATABASE_URL are read only to refuse a test
// target that resolves to the same database. Each factory call creates a new, uniquely named schema inside that database, applies nothing itself, and
// drops only that schema when it closes, so concurrent test files never share rows and the fixed seed IDs never
// collide. Connection values are never printed.
import { randomBytes } from "node:crypto";
import pg from "pg";
import ConnectionParameters from "pg/lib/connection-parameters.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";

export const ENGINE_VARIABLE = "STEADROUTE_TEST_ENGINE";
export const SCHEMA_PREFIX = "steadroute_test_";
const hidden = "(Its value is not shown.)";

// Names that reach this computer's own server. A Unix-domain socket directory does too. They count as one server, so a
// test target can never pass as separate just by spelling "this computer" differently. DNS aliases are not resolved.
const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|::1?|0:0:0:0:0:0:0:[01])$/i;

// The server, port and database the installed pg driver would connect to. pg resolves it from the connection string with
// its own rules: percent-decoding, the host, port and user query-parameter overrides, the PG* variables of this process
// and its defaults (localhost, 5432, the user's name as the database). No connection is opened. Errors never include
// the value.
function driverParameters(connectionString, name) {
  try {
    return new ConnectionParameters({ connectionString });
  } catch {
    throw new Error(`${name} cannot be read by the PostgreSQL driver. ${hidden}`);
  }
}
export function effectiveTarget(connectionString, name) {
  const params = driverParameters(connectionString, name);
  const host = typeof params.host === "string" ? params.host : "";
  if (!host || host.includes(",") || !Number.isInteger(params.port) || typeof params.database !== "string" || !params.database) {
    throw new Error(`${name} does not resolve to one host, port and database. ${hidden}`);
  }
  const server = host.startsWith("/") || LOCAL_HOST.test(host) ? "this computer" : host.toLowerCase();
  return { server, port: params.port, database: params.database };
}
const sameTarget = (a, b) => a.server === b.server && a.port === b.port && a.database === b.database;

// Throws, before any connection is opened, when the test target resolves to the application database or to the
// deployment migration runner's database (MIGRATION_DATABASE_URL, read only for this comparison).
export function assertSeparateFromApplication(testUrl, env = process.env) {
  for (const name of ["DATABASE_URL", "MIGRATION_DATABASE_URL"]) {
    const other = env[name]?.trim();
    if (!other) continue;
    if (other === testUrl || sameTarget(effectiveTarget(other, name), effectiveTarget(testUrl, "TEST_DATABASE_URL"))) {
      throw new Error(`TEST_DATABASE_URL resolves to the same database as ${name}. Point it at a separate disposable test database.`);
    }
  }
}

// { url, skip }: skip is false or the reason every database case reports when it does not run. A target that resolves
// to the application database is refused outright rather than skipped.
export function testDatabaseTarget(env = process.env) {
  const value = env.TEST_DATABASE_URL?.trim();
  if (!value) return { url: null, skip: "TEST_DATABASE_URL is not set; this database test did not run." };
  // A postgres:// or postgresql:// URL, read by the driver itself (it also accepts forms such as an empty host).
  if (!/^postgres(?:ql)?:\/\//i.test(value)) throw new Error(`TEST_DATABASE_URL is not a PostgreSQL connection URL. ${hidden}`);
  // The .env.example placeholder (USER, PASSWORD, HOST) is not a database. Its exact text is recognized before the
  // driver reads it; any other spelling of the placeholder parts is recognized from the driver's reading.
  const placeholder = "TEST_DATABASE_URL is still the .env.example placeholder; this database test did not run.";
  if (/^postgres(?:ql)?:\/\/USER:PASSWORD@HOST[:/]/.test(value)) return { url: null, skip: placeholder };
  const params = driverParameters(value, "TEST_DATABASE_URL");
  if (params.host === "host" || params.user === "USER" || params.password === "PASSWORD") {
    return { url: null, skip: placeholder };
  }
  effectiveTarget(value, "TEST_DATABASE_URL");
  assertSeparateFromApplication(value, env);
  return { url: value, skip: false };
}

// The engine the shared enrollment fixture uses: PGlite unless STEADROUTE_TEST_ENGINE=postgresql.
export function selectedEngine(env = process.env) {
  const value = (env[ENGINE_VARIABLE] ?? "").trim().toLowerCase() || "pglite";
  if (!["pglite", "postgresql"].includes(value)) throw new Error(`${ENGINE_VARIABLE} must be "pglite" or "postgresql".`);
  return value;
}

// A database factory (the shape scripts/lib/professional-demo.js expects) on a new schema in the test database.
// The result also offers `query` (rows from one parameterized statement) for tests that inspect the catalog, and
// `client(PrismaClientClass)` for a client generated from another revision's schema on the same data.
export function createPostgresqlDatabase(url, { label = "fixture" } = {}) {
  if (!url) throw new Error("A disposable TEST_DATABASE_URL is required.");
  if (!/^[a-z0-9]{1,16}$/.test(label)) throw new Error("Use a short lowercase label.");
  return async function postgresqlDatabase() {
    // Checked again here, so no caller can open a connection to the application database by passing a URL directly.
    assertSeparateFromApplication(url);
    const schema = `${SCHEMA_PREFIX}${label}_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
    const base = { connectionString: url, connectionTimeoutMillis: 5000 };
    const once = async (work) => {
      const client = new pg.Client(base);
      await client.connect();
      try { return await work(client); } finally { await client.end(); }
    };
    await once((client) => client.query(`CREATE SCHEMA "${schema}"`));
    const pools = [];
    const clients = [];
    const pool = (max) => {
      // Every new connection resolves unqualified names (raw SQL, migration scripts, trigger bodies) in this schema
      // only. The pool awaits onConnect before it hands the connection out.
      const created = new pg.Pool({ ...base, max, onConnect: (connection) => connection.query(`SET search_path TO "${schema}"`) });
      created.on("error", () => {}); // an idle connection the server closed; the next query reports the failure
      pools.push(created);
      return created;
    };
    const direct = pool(2);
    // A Prisma client with its own connection pool: separate clients never share a connection.
    const client = (Client = PrismaClient) => {
      const created = new Client({ adapter: new PrismaPg(pool(5), { schema }) });
      clients.push(created);
      return created;
    };
    let closed = false;
    return {
      engine: "postgresql",
      schema,
      db: client(),
      // A script without parameters uses the simple query protocol, so a migration file runs as one multi-statement script.
      exec: async (sql) => { await direct.query(sql); },
      query: async (text, values = []) => (await direct.query(text, values)).rows,
      connect: async () => client(),
      client,
      async close() {
        if (closed) return;
        closed = true;
        for (const created of clients) await created.$disconnect().catch(() => {});
        for (const created of pools) await created.end().catch(() => {});
        await once((client) => client.query(`DROP SCHEMA "${schema}" CASCADE`));
      },
    };
  };
}

// The database factory for the shared fixtures: PGlite by default; with STEADROUTE_TEST_ENGINE=postgresql, a disposable
// schema in TEST_DATABASE_URL. Choosing PostgreSQL without a usable test database is an error, never a silent fallback.
export function fixtureDatabase(env = process.env) {
  if (selectedEngine(env) === "pglite") return undefined;
  const { url, skip } = testDatabaseTarget(env);
  if (!url) throw new Error(`${ENGINE_VARIABLE}=postgresql needs a disposable test database: ${skip}`);
  return createPostgresqlDatabase(url);
}
