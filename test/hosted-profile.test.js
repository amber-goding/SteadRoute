// Hosted fictional demonstration profile (deployment plan H1): surface isolation, labeling, robots and health, all
// in-process with fictional services. Workspace authorization for the hosted entries arrives in H2/H3; until then
// those areas must stay closed even when services are supplied. The standard profile must not change.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it, before, after } from "node:test";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/logger.js";
import { createDemoCatalog } from "../src/catalog/demo-catalog.js";
import { createDemoParticipantStore, DEMO_FACILITIES } from "../src/auth/demo-store.js";
import { createParticipantAuth } from "../src/auth/participant-auth.js";
import { createProfessionalAuth } from "../src/auth/professional-auth.js";
import { createDemoProfessionalStore, DEMO_PROFESSIONAL_EMAIL } from "../src/auth/professional-demo.js";
import { CLOSED_AREA_PREFIXES } from "../src/routes/closed-areas.js";
import { hostedTestEnv, rawGet, startTestServer, testConfig } from "./helpers.js";

const PASSING = async () => ({ status: "pass" });
const HOSTED_PASSING = async () => ({ schema: { status: "pass" }, fictionalData: { status: "pass" } });
const WEB_BANNER = /<div class="fictional-banner">\s*<div class="wrap">\s*<p><strong>Fictional demonstration\.<\/strong> Every program, person and account here is invented\. Not connected to any corrections agency or housing provider, and nothing here is real\.<\/p>/;
const DOC_BANNER = /<div class="fictional-banner">\s*<div class="wrap">\s*<p><strong>Simulated approved DOC workstation\.<\/strong> Fictional demonstration; this connection is not a verified DOC entry\./;
const facilityPath = `/participant/sign-in/${DEMO_FACILITIES[0].id}`;
// Objects that would crash with a 500 if any router tried to use them: their presence must never open an area.
const UNUSABLE = Object.freeze({});

// Records every call to a service function, so a test can prove a route never reached it.
function recorded(target, calls, label) {
  return new Proxy(target, {
    get(object, key, receiver) {
      const value = Reflect.get(object, key, receiver);
      if (typeof value !== "function") return value;
      return function (...args) {
        calls.push(`${label}.${String(key)}`);
        return value.apply(this === receiver ? object : this, args);
      };
    },
  });
}

async function fictionalServices({ calls = [] } = {}) {
  const participantStore = await createDemoParticipantStore([`fictional ${randomBytes(8).toString("hex")}`, `fictional ${randomBytes(8).toString("hex")}`]);
  const participantAuth = createParticipantAuth(participantStore, { isDemo: true });
  const staffPassword = `fictional staff ${randomBytes(8).toString("hex")}`;
  // The store's only account is a fictional DOC-only COIII (coiii@saguaro.example).
  const professionalStore = recorded(await createDemoProfessionalStore(staffPassword, participantStore.consumeAttempt), calls, "store");
  // The production sign-in rules: authenticator required, no password-only exception.
  const professionalAuth = recorded(createProfessionalAuth(professionalStore, { key: randomBytes(32) }), calls, "auth");
  calls.length = 0; // construction is not a sign-in attempt
  return { staffPassword, services: { participantAuth, professionalAuth, professionalEnrollment: UNUSABLE, staffWorkspaces: UNUSABLE, providerWorkspaces: UNUSABLE } };
}

async function body(response) {
  return { status: response.status, headers: response.headers, html: await response.text() };
}

describe("hosted profile: web surface", () => {
  let server;
  let staffPassword;
  const calls = [];
  before(async () => {
    const fixture = await fictionalServices({ calls });
    staffPassword = fixture.staffPassword;
    server = await startTestServer({ config: testConfig(hostedTestEnv("web")), checkDatabase: PASSING, checkHosted: HOSTED_PASSING, ...fixture.services });
  });
  after(() => server.close());

  it("labels every kind of page as a fictional demonstration and keeps noindex", async () => {
    for (const [path, status] of [["/", 200], ["/search", 200], [facilityPath, 200], ["/professional/sign-in", 403], ["/no-such-page", 404], ["/admin", 403]]) {
      const { status: actual, headers, html } = await body(await fetch(server.baseUrl + path));
      assert.equal(actual, status, path);
      assert.match(html, WEB_BANNER, path);
      assert.equal((html.match(/class="fictional-banner"/g) ?? []).length, 1, `${path}: one banner`);
      assert.ok(html.indexOf("fictional-banner") < html.indexOf('<header class="site-header">'), `${path}: banner precedes the header`);
      assert.match(html, /<meta name="robots" content="noindex">/, path);
      assert.equal(headers.get("x-robots-tag"), "noindex", path);
      assert.doesNotMatch(html, /Simulated approved DOC workstation/, path);
    }
    const home = await (await fetch(`${server.baseUrl}/`)).text();
    assert.match(home, />Find housing</);
    assert.match(home, />Participant access</);
  });

  it("serves a disallow-all robots.txt and sends noindex on assets and health", async () => {
    const robots = await fetch(`${server.baseUrl}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get("content-type"), /^text\/plain/);
    assert.equal(await robots.text(), "User-agent: *\nDisallow: /\n");
    for (const path of ["/robots.txt", "/assets/css/main.css", "/health"]) {
      const response = await fetch(server.baseUrl + path);
      assert.equal(response.headers.get("x-robots-tag"), "noindex", path);
      assert.match(response.headers.get("strict-transport-security"), /max-age=31536000/, path);
    }
  });

  it("keeps production cookie protections on participant sign-in", async () => {
    for (const path of [facilityPath]) {
      const cookies = (await fetch(server.baseUrl + path)).headers.getSetCookie();
      assert.ok(cookies.length > 0, path);
      for (const cookie of cookies) {
        const [, ...attributes] = cookie.split("; ");
        assert.match(cookie, /^__Host-/, path);
        for (const required of ["Path=/", "HttpOnly", "Secure", "SameSite=Strict"]) assert.ok(attributes.includes(required), `${path}: ${required}`);
        assert.ok(!attributes.some((attribute) => /^Domain=/i.test(attribute)), `${path}: host-only`);
      }
    }
  });

  it("closes professional sign-in, so a DOC-only account is denied before any MFA challenge or session exists", async () => {
    calls.length = 0;
    const attempts = [
      ["GET", "/professional/sign-in"], ["GET", "/professional"],
      ["POST", "/professional/sign-in", { email: DEMO_PROFESSIONAL_EMAIL, password: staffPassword, csrf: "0".repeat(64) }],
      ["POST", "/professional/sign-in/factor", { code: "123456" }], ["POST", "/professional/sign-in/setup", { code: "123456" }],
    ];
    for (const [method, path, form] of attempts) {
      const { status, headers, html } = await body(await fetch(server.baseUrl + path, {
        method, redirect: "manual", body: form ? new URLSearchParams(form) : undefined,
        headers: { Cookie: "__Host-steadroute-professional-login=" + "a".repeat(43) },
      }));
      assert.equal(status, 403, `${method} ${path}`);
      assert.equal(headers.getSetCookie().length, 0, `${method} ${path}: no challenge, session or form cookie`);
      assert.match(html, /This workspace isn(?:'|&#39;)t available/);
      assert.doesNotMatch(html, /authenticator|Set up/i);
    }
    assert.deepEqual(calls, [], "no professional sign-in, challenge or session function ran");
    // The navigation offers no professional entry either.
    assert.doesNotMatch(await (await fetch(`${server.baseUrl}/`)).text(), /href="\/professional/);
  });

  it("keeps facility, provider, enrollment, review and administrator areas closed even when services are supplied", async () => {
    for (const path of ["/staff", "/staff/queue", "/provider", "/provider/listings", "/demo-staff", "/review", "/admin", "/workspace", "/professional/access", "/professional/access/redeem"]) {
      for (const method of ["GET", "POST"]) {
        const { status, headers, html } = await body(await fetch(server.baseUrl + path, { method }));
        assert.equal(status, 403, `${method} ${path}`);
        assert.equal(headers.get("cache-control"), "no-store");
        assert.match(html, /This workspace isn(?:'|&#39;)t available/);
      }
    }
  });

  it("does not serve the DOC entry page, whatever the request claims", async () => {
    for (const headers of [{}, { Host: "doc.steadroute.invalid" }, { "X-Forwarded-Host": "doc.steadroute.invalid", "X-SteadRoute-Surface": "doc", Cookie: "surface=doc" }]) {
      const home = await rawGet(server.port, "/", headers);
      assert.equal(home.status, 200);
      assert.match(home.body, /<form class="search-form search-form--home"/);
      assert.doesNotMatch(home.body, /Simulated DOC workstation entry/);
      assert.equal((await rawGet(server.port, "/staff/queue", headers)).status, 403);
    }
  });
});

describe("hosted profile: DOC surface", () => {
  let server;
  before(async () => {
    server = await startTestServer({ config: testConfig(hostedTestEnv("doc")), checkDatabase: PASSING, checkHosted: HOSTED_PASSING, ...(await fictionalServices()).services });
  });
  after(() => server.close());

  it("serves a labeled entry page without public search or participant navigation", async () => {
    const { status, headers, html } = await body(await fetch(`${server.baseUrl}/`));
    assert.equal(status, 200);
    assert.match(html, DOC_BANNER);
    assert.match(html, /<h1>Simulated DOC workstation entry<\/h1>/);
    assert.match(html, /<div class="notice notice--simulated">\s*<p><strong>This is a simulation\.<\/strong> This address stands in for an approved DOC workstation in the fictional demonstration\. It is not a real DOC connection, and every account behind it is invented\.<\/p>/);
    assert.match(html, /Facility staff sign-in is not available here yet\./);
    assert.doesNotMatch(html, />Find housing</);
    assert.doesNotMatch(html, />Participant access</);
    assert.doesNotMatch(html, /<form/);
    assert.equal(headers.get("x-robots-tag"), "noindex");
  });

  it("serves health, assets and robots.txt", async () => {
    assert.equal((await fetch(`${server.baseUrl}/health`)).status, 200);
    const css = await fetch(`${server.baseUrl}/assets/css/main.css`);
    assert.equal(css.status, 200);
    assert.equal(css.headers.get("x-robots-tag"), "noindex");
    assert.equal(await (await fetch(`${server.baseUrl}/robots.txt`)).text(), "User-agent: *\nDisallow: /\n");
  });

  it("does not serve public research routes", async () => {
    for (const [method, path] of [["GET", "/search"], ["POST", "/search"], ["GET", "/programs/canyon-path"], ["GET", "/compare"], ["POST", "/compare"]]) {
      const { status, html } = await body(await fetch(server.baseUrl + path, { method }));
      assert.equal(status, 404, `${method} ${path}`);
      assert.match(html, DOC_BANNER);
    }
  });

  it("keeps participant, professional and every workspace route closed even when services are supplied", async () => {
    const paths = [...CLOSED_AREA_PREFIXES, facilityPath, "/participant/sign-in", "/professional/sign-in", "/professional/access/redeem", "/staff/queue"];
    for (const path of paths) {
      for (const method of ["GET", "POST"]) {
        const { status, headers, html } = await body(await fetch(server.baseUrl + path, { method }));
        assert.equal(status, 403, `${method} ${path}`);
        assert.equal(headers.get("cache-control"), "no-store");
        assert.match(html, DOC_BANNER);
        assert.equal(headers.getSetCookie().length, 0, `${method} ${path} sets no cookie`);
      }
    }
  });

  it("ignores request headers, hosts and cookies that claim the web surface or a role", async () => {
    const claims = [
      { Host: "web.steadroute.invalid" },
      { "X-Forwarded-Host": "web.steadroute.invalid", "X-Forwarded-Proto": "https", "X-Forwarded-For": "127.0.0.1", "X-Real-IP": "127.0.0.1" },
      { "X-SteadRoute-Surface": "web", "X-SteadRoute-Role": "administrator", Cookie: "surface=web; role=administrator" },
    ];
    for (const headers of claims) {
      assert.equal((await rawGet(server.port, "/search", headers)).status, 404);
      assert.equal((await rawGet(server.port, facilityPath, headers)).status, 403);
      assert.equal((await rawGet(server.port, "/professional/sign-in", headers)).status, 403);
      assert.match((await rawGet(server.port, "/", headers)).body, /Simulated DOC workstation entry/);
    }
  });
});

describe("hosted profile: health", () => {
  async function health(surface, checkDatabase, checkHosted) {
    const server = await startTestServer({ config: testConfig(hostedTestEnv(surface)), checkDatabase, checkHosted });
    try {
      const response = await fetch(`${server.baseUrl}/health`);
      return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
    } finally {
      await server.close();
    }
  }

  it("reports the database, schema and fictional-data checks on both surfaces", async () => {
    for (const surface of ["web", "doc"]) {
      const { status, cache, body } = await health(surface, PASSING, HOSTED_PASSING);
      assert.equal(status, 200);
      assert.equal(cache, "no-store");
      assert.deepEqual(body, { status: "ok", checks: { database: { status: "pass" }, schema: { status: "pass" }, fictionalData: { status: "pass" } } });
    }
  });

  it("returns 503 when the schema or the fictional-data check fails", async () => {
    const schemaFail = await health("web", PASSING, async () => ({ schema: { status: "fail" }, fictionalData: { status: "skipped", reason: "schema is not current" } }));
    assert.equal(schemaFail.status, 503);
    assert.equal(schemaFail.body.status, "unavailable");
    const dataFail = await health("doc", PASSING, async () => ({ schema: { status: "pass" }, fictionalData: { status: "fail" } }));
    assert.equal(dataFail.status, 503);
    assert.deepEqual(dataFail.body.checks.fictionalData, { status: "fail" });
  });

  it("skips the hosted checks with a fixed reason when the database is unavailable", async () => {
    let calls = 0;
    const { status, body } = await health("web", async () => ({ status: "fail" }), async () => { calls += 1; return HOSTED_PASSING(); });
    assert.equal(status, 503);
    assert.equal(calls, 0);
    assert.deepEqual(body, { status: "unavailable", checks: {
      database: { status: "fail" }, schema: { status: "skipped", reason: "database unavailable" }, fictionalData: { status: "skipped", reason: "database unavailable" },
    } });
  });

  it("refuses to build a hosted app without the hosted checks", () => {
    for (const surface of ["web", "doc"]) {
      assert.throws(() => createApp({ config: testConfig(hostedTestEnv(surface)), logger: createLogger({ silent: true }), checkDatabase: PASSING, catalog: createDemoCatalog() }),
        /requires its schema and fictional-data health checks/);
    }
  });
});

describe("standard profile is unchanged by the hosted additions", () => {
  it("standard production still offers professional sign-in with an authenticator", async () => {
    const calls = [];
    const { services } = await fictionalServices({ calls });
    const server = await startTestServer({ config: testConfig({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app" }), checkDatabase: PASSING, professionalAuth: services.professionalAuth });
    try {
      const page = await fetch(`${server.baseUrl}/professional/sign-in`);
      assert.equal(page.status, 200);
      const login = page.headers.getSetCookie().find((cookie) => cookie.startsWith("__Host-steadroute-professional-login="));
      assert.ok(login);
      const csrf = (await page.text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
      // A wrong password: the recorder sees the attempt, which shows that an empty record on hosted web is meaningful.
      const attempt = await fetch(`${server.baseUrl}/professional/sign-in`, {
        method: "POST", redirect: "manual", headers: { Cookie: login.split(";")[0] },
        body: new URLSearchParams({ email: DEMO_PROFESSIONAL_EMAIL, password: "not the right passphrase", csrf }),
      });
      assert.equal(attempt.status, 401);
      assert.ok(calls.includes("auth.start") && calls.some((call) => call.startsWith("store.")), calls.join(", "));
    } finally {
      await server.close();
    }
  });

  for (const [label, config] of [
    ["development defaults", () => testConfig()],
    ["standard production", () => testConfig({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db.invalid/app" })],
  ]) {
    it(`${label}: no banner, no X-Robots-Tag header, no robots.txt, and hosted checks are never reported`, async () => {
      let hostedCalls = 0;
      const server = await startTestServer({ config: config(), checkDatabase: PASSING, checkHosted: async () => { hostedCalls += 1; return HOSTED_PASSING(); } });
      try {
        const home = await fetch(`${server.baseUrl}/`);
        const html = await home.text();
        // The hosted banners never appear. The local demo catalog carries its own slim line outside production.
        assert.doesNotMatch(html, DOC_BANNER);
        assert.doesNotMatch(html, /Not connected to any corrections agency/);
        if (label === "standard production") assert.doesNotMatch(html, /fictional-banner/);
        assert.match(html, />Find housing</);
        assert.match(html, /<meta name="robots" content="noindex">/);
        assert.equal(home.headers.get("x-robots-tag"), null);
        assert.equal((await fetch(`${server.baseUrl}/robots.txt`)).status, 404);
        assert.deepEqual(await (await fetch(`${server.baseUrl}/health`)).json(), { status: "ok", checks: { database: { status: "pass" } } });
        assert.equal(hostedCalls, 0);
      } finally {
        await server.close();
      }
    });
  }
});
