import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createDemoParticipantStore, DEMO_FACILITIES } from "../src/auth/demo-store.js";
import { createParticipantAuth } from "../src/auth/participant-auth.js";
import { createParticipantEnrollment } from "../src/auth/participant-enrollment.js";
import { PROFESSIONAL_IDLE_MS } from "../src/auth/professional-auth.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { demoProfessionalFixture, DEMO_PROFESSIONAL_EMAIL } from "./professional-fixtures.js";
import { startTestServer, testConfig } from "./helpers.js";

async function fixture() {
  const store = await createDemoParticipantStore();
  const password = randomBytes(20).toString("hex");
  let now = Date.now();
  const { auth, store: officers } = await demoProfessionalFixture(store.consumeAttempt, password, () => new Date(now), { workstationOnly: true });
  const fields = { email: DEMO_PROFESSIONAL_EMAIL, password, ip: "local" };
  return {
    auth, fields, account: await officers.findAccount(fields.email), advance: (ms) => { now += ms; },
    services: { professionalAuth: auth, participantAuth: createParticipantAuth(store, { isDemo: true }), participantEnrollment: createParticipantEnrollment(store) },
  };
}

it("checks the fictional identity and current facility grant at sign-in and again during the session", async () => {
  const { auth, fields, account, advance } = await fixture();
  const start = () => auth.start(fields);
  const first = await start();
  assert.equal(first.status, "ok");
  assert.equal((await auth.readSession(first.token)).accountId, account.id);
  assert.equal(await auth.inspectChallenge(first.token), null);
  advance(PROFESSIONAL_IDLE_MS);
  assert.equal(await auth.readSession(first.token), null);
  const fresh = await start();
  const replacement = await auth.start({ ...fields, previousToken: fresh.token });
  assert.equal(await auth.readSession(fresh.token), null);
  assert.ok(await auth.readSession(replacement.token));
  account.assignments[0].facilityId = DEMO_FACILITIES[1].id;
  assert.equal(await auth.readSession(replacement.token), null);
  assert.equal((await start()).status, "invalid");
  account.assignments[0].facilityId = DEMO_FACILITIES[0].id;
  assert.equal(await auth.readSession(replacement.token), null);
  account.assignments[0].permissionGroup = "INTAKE_STAFF";
  assert.equal((await start()).status, "invalid");
  account.assignments[0].permissionGroup = "COIII";
  account.id = "different-professional";
  assert.equal((await start()).status, "invalid");
});

it("denies the outside connection for sign-in, the queue, the console and session actions even with valid cookies", async (t) => {
  const { auth, fields, services } = await fixture();
  const inside = await startTestServer({ ...services, approvedDemoWorkstation: true });
  t.after(inside.close);
  const outside = await startTestServer(services);
  t.after(outside.close);
  const form = await fetch(inside.baseUrl + "/professional/sign-in");
  const loginCookie = form.headers.getSetCookie()[0].split(";")[0];
  const csrf = (await form.text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const post = (url, cookie, body) => fetch(url, {
    method: "POST", headers: { Cookie: cookie }, body: new URLSearchParams(body), redirect: "manual",
  });
  const passwordFields = { csrf, email: fields.email, password: fields.password };
  assert.equal((await post(outside.baseUrl + "/professional/sign-in", loginCookie, passwordFields)).status, 403);
  assert.equal((await post(inside.baseUrl + "/professional/sign-in", loginCookie, { ...passwordFields, csrf: "" })).status, 403);
  const response = await post(inside.baseUrl + "/professional/sign-in", loginCookie, passwordFields);
  assert.equal(response.headers.get("location"), "/staff/queue");
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith("demo-doc-steadroute-professional=")).split(";")[0];
  const token = cookie.split("=")[1];
  const get = (server, path) => fetch(server.baseUrl + path, { headers: { Cookie: cookie }, redirect: "manual" });
  const queue = await get(inside, "/staff/queue/" + DEMO_FACILITIES[0].id);
  const html = await queue.text();
  assert.match(html, /Saguaro example 01/);
  assert.doesNotMatch(html, /Juniper/);
  assert.equal(queue.headers.get("cache-control"), "no-store");
  assert.equal((await get(inside, "/staff/queue/" + DEMO_FACILITIES[1].id)).status, 403);
  for (const path of ["/professional", "/professional/sign-in", "/professional/factor", "/demo-staff", "/staff/queue?workstation=approved"]) {
    const denied = await get(outside, path);
    assert.equal(denied.status, 403, path);
    assert.equal(denied.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await denied.text(), /Saguaro|Juniper|example 01|name="password"/);
  }
  for (const action of ["continue", "sign-out"]) {
    assert.equal((await post(outside.baseUrl + "/professional/" + action, cookie, { csrf: actionToken("professional-" + action, token) })).status, 403);
  }
  assert.equal((await post(outside.baseUrl + "/demo-staff/access-codes", cookie, {
    csrf: actionToken("issue", token), identityVerified: "yes", purpose: "ACTIVATION", docNumber: "0010B",
  })).status, 403);
  assert.ok(await auth.readSession(token));
  assert.equal((await post(inside.baseUrl + "/professional/sign-out", cookie, { csrf: actionToken("professional-sign-out", token) })).status, 303);
  assert.equal(await auth.readSession(token), null);
  assert.equal((await get(inside, "/staff/queue")).status, 303);
});

it("keeps the workstation disabled in database and production configurations", async (t) => {
  const { services } = await fixture();
  for (const NODE_ENV of ["test", "production"]) {
    const config = testConfig({ NODE_ENV, CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://localhost/unused" });
    const server = await startTestServer({ ...services, config, approvedDemoWorkstation: true });
    t.after(server.close);
    for (const path of ["/professional/sign-in", "/staff/queue", "/demo-staff"]) {
      assert.equal((await fetch(server.baseUrl + path)).status, 403);
    }
  }
});
