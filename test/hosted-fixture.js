import assert from "node:assert/strict";
import { createLogger } from "../src/logger.js";
import { checkedInMigrationNames, createHostedHealthChecks, hostedStartupProblems } from "../src/hosted/checks.js";
import { createHostedServices } from "../src/hosted/services.js";
import { hostedTestEnv, startTestServer, testConfig } from "./helpers.js";

const silent = createLogger({ silent: true });
const PASSING = async () => ({ status: "pass" });

// The migration history Prisma would have written. The local demo applies the checked-in migrations itself, so the
// test records that history (a labeled test fixture) before running the real hosted startup guard.
export async function recordMigrationHistory(db) {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL,
    "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
  const [{ count }] = await db.$queryRawUnsafe('SELECT count(*)::int AS count FROM "_prisma_migrations"');
  if (count > 0) return;
  for (const name of checkedInMigrationNames()) {
    await db.$executeRawUnsafe(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
      VALUES (gen_random_uuid()::text, $1, now(), $2, 1)`, "0".repeat(64), name);
  }
}

// The hosted composition exactly as src/server.js builds it after its startup guards, on the local demo's database and
// on the demo's explicit fixture clock (so sessions and grants are judged at the same instant everywhere). Served
// in-process on 127.0.0.1; nothing connects to a hosted service. `secret` is the surface's own random test secret.
export async function hostedSurface(t, w, surface, { logger = silent } = {}) {
  const config = testConfig(hostedTestEnv(surface));
  const getClient = async () => w.db;
  await recordMigrationHistory(w.db);
  assert.deepEqual(await hostedStartupProblems(getClient, { logger: silent }), [], "the shared fictional database passes the real hosted startup guard");
  const services = await createHostedServices({ config, getClient, db: w.db, logger, clock: () => w.now() });
  const server = await startTestServer({ config, logger, checkDatabase: PASSING, checkHosted: createHostedHealthChecks(getClient, { logger: silent }), ...services });
  t.after(server.close);
  const send = (pathname, { method = "GET", cookie, body } = {}) => fetch(server.baseUrl + pathname, {
    method, redirect: "manual", ...(body && { body: new URLSearchParams(body) }), headers: cookie ? { Cookie: cookie } : {},
  });
  return { config, services, base: server.baseUrl, send, secret: config.surfaceSecret };
}

// A minimal browser for one origin: it keeps the cookies the server sets (honoring expiry and clearing) and sends them
// back, follows no redirects, and returns the status, location, page text and Set-Cookie lines.
export function browser(base) {
  const jar = new Map();
  async function request(path, { method = "GET", body, cookie } = {}) {
    const sent = cookie ?? [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(base + path, {
      method, redirect: "manual", headers: sent ? { Cookie: sent } : {}, ...(body && { body: new URLSearchParams(body) }),
    });
    const setCookies = response.headers.getSetCookie();
    for (const line of setCookies) {
      const [pair, ...attributes] = line.split(/;\s*/);
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      const expired = attributes.some((a) => /^max-age=(0|-)/i.test(a) || (/^expires=/i.test(a) && Date.parse(a.slice(8)) <= Date.now()));
      if (expired || value === "") jar.delete(name);
      else jar.set(name, value);
    }
    const redirect = response.status >= 300 && response.status < 400;
    return { status: response.status, location: response.headers.get("location"), headers: response.headers, setCookies, html: redirect ? "" : await response.text() };
  }
  return {
    jar,
    get: (path, options) => request(path, options),
    post: (path, body, options) => request(path, { ...options, method: "POST", body }),
    cookie: (name) => jar.get(name) ?? null,
  };
}

// The attributes of one Set-Cookie line, lower-cased names.
export function cookieAttributes(line) {
  const [, ...attributes] = line.split(/;\s*/);
  return attributes;
}
export const formValue = (html, action, field = "csrf") =>
  new RegExp(`<form method="post" action="${action.replaceAll("/", "\\/")}">[\\s\\S]*?name="${field}" value="([^"]+)"`).exec(html)?.[1] ?? null;
