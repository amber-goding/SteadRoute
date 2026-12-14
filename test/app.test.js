import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { startTestServer, captureLogger, testConfig, rawGet } from "./helpers.js";
import { CLOSED_AREA_PREFIXES } from "../src/routes/closed-areas.js";

const SECRET = "hunter2-secret-value";

describe("pages and assets", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("serves an accessible search-first homepage", async () => {
    const res = await fetch(`${server.baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/html/);
    const html = await res.text();
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.match(html, /<title>SteadRoute<\/title>/);
    assert.match(html, /<a class="skip-link" href="#main">Skip to main content<\/a>/);
    assert.match(html, /<main id="main"[^>]*tabindex="-1"/);
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1, "exactly one h1");
    assert.match(html, /<link rel="stylesheet" href="\/assets\/css\/main.css">/);
    assert.match(html, /<form class="search-form search-form--home" action="\/search" method="post"/);
    // Truthful status: fictional catalog, nothing confirmed, no sign-in.
    assert.match(html, /Fictional demonstration catalog\./);
    assert.match(html, /Nothing here has been confirmed by a housing provider or a corrections agency\./);
    // Search works without script. The only script is the landing page's optional motion, loaded from this site and deferred; none is inline.
    assert.deepEqual([...html.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0]), ['<script src="/assets/js/landing.js" defer>']);
  });

  it("serves the stylesheet and icon with correct types", async () => {
    const css = await fetch(`${server.baseUrl}/assets/css/main.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type"), /^text\/css/);
    assert.match(await css.text(), /--target-min: 44px/);

    const icon = await fetch(`${server.baseUrl}/assets/images/favicon.svg`);
    assert.equal(icon.status, 200);
    assert.match(icon.headers.get("content-type"), /^image\/svg\+xml/);
  });

  it("does not list asset directories or serve missing assets", async () => {
    for (const p of ["/assets/", "/assets/css/", "/assets/css/missing.css"]) {
      const res = await fetch(`${server.baseUrl}${p}`);
      assert.equal(res.status, 404, p);
    }
  });

  it("returns a helpful 404 page for unknown routes and methods", async () => {
    for (const [method, p] of [["GET", "/no-such-page"], ["POST", "/no-such-page"], ["GET", "/participants"], ["DELETE", "/"]]) {
      const res = await fetch(`${server.baseUrl}${p}`, { method });
      assert.equal(res.status, 404, `${method} ${p}`);
      const html = await res.text();
      assert.match(html, /<h1>Page not found<\/h1>/);
      assert.match(html, /href="\/"/);
    }
  });
});

describe("security headers", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("sets a strict content security policy and related protections", async () => {
    const res = await fetch(`${server.baseUrl}/`);
    const csp = res.headers.get("content-security-policy");
    assert.ok(csp, "CSP header present");
    for (const directive of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'"]) {
      assert.ok(csp.includes(directive), `CSP includes ${directive}`);
    }
    assert.ok(!csp.includes("unsafe-inline") && !csp.includes("unsafe-eval"), "no unsafe CSP sources");
    assert.ok(!csp.includes("upgrade-insecure-requests"), "plain HTTP stays usable for local development");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.match(res.headers.get("permissions-policy"), /geolocation=\(\)/);
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.equal(res.headers.get("strict-transport-security"), null, "HSTS only in production");
    assert.match(res.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
  });

  it("adds HSTS and upgrade-insecure-requests in production", async () => {
    const production = await startTestServer({ config: testConfig({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app" }) });
    try {
      const res = await fetch(`${production.baseUrl}/`);
      assert.match(res.headers.get("strict-transport-security"), /max-age=31536000/);
      assert.match(res.headers.get("content-security-policy"), /upgrade-insecure-requests/);
    } finally {
      await production.close();
    }
  });
});

describe("health response", () => {
  async function health(checkDatabase) {
    const server = await startTestServer({ checkDatabase });
    try {
      const res = await fetch(`${server.baseUrl}/health`);
      return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
    } finally {
      await server.close();
    }
  }

  it("reports the database check as skipped when no database is configured", async () => {
    const { status, cache, body } = await health(async () => ({ status: "skipped", reason: "DATABASE_URL is not configured" }));
    assert.equal(status, 200);
    assert.equal(cache, "no-store");
    assert.deepEqual(body, { status: "ok", checks: { database: { status: "skipped", reason: "DATABASE_URL is not configured" } } });
  });

  it("lists only checks actually performed", async () => {
    const { body } = await health(async () => ({ status: "pass" }));
    assert.deepEqual(Object.keys(body), ["status", "checks"]);
    assert.deepEqual(Object.keys(body.checks), ["database"], "no storage, email, scanner or job claims");
  });

  it("returns 503 when the database check fails", async () => {
    const { status, body } = await health(async () => ({ status: "fail" }));
    assert.equal(status, 503);
    assert.deepEqual(body, { status: "unavailable", checks: { database: { status: "fail" } } });
  });
});

describe("controlled server failures", () => {
  let server;
  let capture;
  before(async () => {
    capture = captureLogger();
    server = await startTestServer({
      logger: capture.logger,
      extraRoutes(app) {
        app.get("/__test/sync-failure", () => {
          throw new Error(`Simulated failure postgresql://user:${SECRET}@db.invalid/app`);
        });
        app.get("/__test/async-failure", async () => {
          await Promise.resolve();
          throw new Error(`Simulated async failure ${SECRET}`);
        });
        app.get("/__test/client-error", () => {
          throw Object.assign(new Error(`Simulated bad input ${SECRET}`), { status: 400 });
        });
      },
    });
  });
  after(() => server.close());

  for (const route of ["/__test/sync-failure", "/__test/async-failure"]) {
    it(`shows a safe 500 page with a log reference for ${route}`, async () => {
      const res = await fetch(`${server.baseUrl}${route}`);
      assert.equal(res.status, 500);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const html = await res.text();
      const reference = res.headers.get("x-request-id");
      assert.match(html, /<h1>Something went wrong<\/h1>/);
      assert.ok(html.includes(reference), "page shows the reference");
      assert.ok(!html.includes(SECRET), "page never includes the error message");
      assert.doesNotMatch(html, /at \S+ \(|app\.test\.js|Error:/, "page never includes a stack trace");

      const logged = capture.entries().find((entry) => entry.message === "Unhandled request error" && entry.requestId === reference);
      assert.ok(logged, "server log records the failure under the same reference");
      assert.equal(logged.path, route);
    });
  }

  it("keeps client errors as 4xx without a server reference", async () => {
    const res = await fetch(`${server.baseUrl}/__test/client-error`);
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.match(html, /We couldn't complete that request|We couldn&#39;t complete that request/);
    assert.ok(!html.includes(SECRET));
    assert.doesNotMatch(html, /include this reference/);
  });

  it("rejects malformed paths deliberately instead of crashing", async () => {
    const res = await rawGet(server.port, "/assets/%E0%A4%A");
    assert.ok([400, 404].includes(res.status), `got ${res.status}`);
    const after = await fetch(`${server.baseUrl}/`);
    assert.equal(after.status, 200, "server keeps serving");
  });
});

describe("closed workspaces", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("keeps every role workspace closed regardless of what the request claims", async () => {
    const spoofed = {
      "X-SteadRoute-Role": "administrator",
      "X-Forwarded-User": "admin",
      Cookie: "role=administrator; session=forged",
      Authorization: "Bearer forged",
    };
    for (const prefix of CLOSED_AREA_PREFIXES) {
      for (const [method, suffix] of [["GET", ""], ["GET", "/queue?role=administrator&as=supervisor"], ["POST", "/anything"]]) {
        const res = await fetch(`${server.baseUrl}${prefix}${suffix}`, { method, headers: spoofed });
        assert.equal(res.status, 403, `${method} ${prefix}${suffix}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
        const html = await res.text();
        assert.match(html, /This workspace isn(?:'|&#39;)t available/);
      }
    }
  });
});

describe("private files", () => {
  let server;
  const config = testConfig();
  const probeName = `probe-${randomUUID()}.txt`;
  const probeContent = `private probe ${randomUUID()}`;
  const probePath = path.join(config.privateStorageDir, probeName);

  before(async () => {
    mkdirSync(config.privateStorageDir, { recursive: true });
    writeFileSync(probePath, probeContent);
    server = await startTestServer({ config });
  });
  after(async () => {
    rmSync(probePath, { force: true });
    await server.close();
  });

  it("never serves private storage over HTTP, including through traversal", async () => {
    const attempts = [
      `/private-storage/${probeName}`,
      `/assets/../private-storage/${probeName}`,
      `/assets/%2e%2e/private-storage/${probeName}`,
      `/assets/..%2fprivate-storage%2f${probeName}`,
      `/assets/%2e%2e%2f%2e%2e%2fprivate-storage%2f${probeName}`,
      "/assets/..%2fpackage.json",
      "/assets/..%5cpackage.json",
      "/assets/%2e%2e/.env.example",
    ];
    for (const attempt of attempts) {
      const res = await rawGet(server.port, attempt);
      assert.notEqual(res.status, 200, attempt);
      assert.ok(!res.body.includes(probeContent), `${attempt} leaked private content`);
      assert.ok(!res.body.includes('"name": "steadroute"'), `${attempt} leaked package.json`);
    }
  });
});
