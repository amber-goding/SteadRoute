import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { createDemoParticipantStore, DEMO_DOC_NUMBER, DEMO_FACILITIES } from "../src/auth/demo-store.js";
import { ABSOLUTE_MS, IDLE_MS, createParticipantAuth } from "../src/auth/participant-auth.js";
import { newToken, tokenDigest, hashParticipantPassword, verifyParticipantPassword } from "../src/auth/secrets.js";
import { captureLogger, startTestServer, testConfig } from "./helpers.js";

const password = () => `fictional passphrase ${randomBytes(12).toString("hex")}`;
const signInPath = (index) => `/participant/sign-in/${DEMO_FACILITIES[index].id}`;
const shiftMinutes = (time, minutes) => time + minutes * 60_000;
const cookieFrom = (res) => res.headers.getSetCookie().find((cookie) => /^steadroute-participant(?:-login)?=[\w-]{43};/.test(cookie))?.split(";")[0];
const csrfFrom = (html) => html.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];
const csrfFor = (html, path) => csrfFrom(html.split(`action="${path}"`)[1] ?? "");

describe("participant access", () => {
  const passwords = [password(), password()];
  const clockStart = Date.parse("2026-12-03T12:00:00Z");
  const log = captureLogger();
  let now = clockStart;
  let server;
  let store;
  let auth;

  before(async () => {
    store = await createDemoParticipantStore(passwords);
    auth = createParticipantAuth(store, { clock: () => new Date(now), isDemo: true });
    server = await startTestServer({ participantAuth: auth, logger: log.logger });
  });
  after(async () => server?.close());

  function fetchPath(path, { body, cookie, headers } = {}) {
    return fetch(new URL(path, server.baseUrl), {
      headers: { ...headers, ...(cookie && { Cookie: cookie }) },
      method: body ? "POST" : "GET", body: body ? new URLSearchParams(body) : undefined, redirect: "manual",
    });
  }

  async function form(index) {
    const response = await fetchPath(signInPath(index));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { cookie: cookieFrom(response), csrf: csrfFrom(await response.text()) };
  }

  async function attempt(index, docNumber, secret) {
    const { cookie, csrf } = await form(index);
    return fetchPath(signInPath(index), { cookie, body: { csrf, docNumber, password: secret } });
  }

  async function logIn(index = 0) {
    const response = await attempt(index, DEMO_DOC_NUMBER, passwords[index]);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/participant");
    const headers = response.headers.getSetCookie();
    const header = headers.find((cookie) => /^steadroute-participant=[\w-]{43};/.test(cookie));
    // The session is readable by search and program pages, not only /participant.
    assert.match(header, /Path=\/;/);
    // A copy scoped to /participant by an earlier development build is cleared, never sent alongside.
    assert.ok(headers.some((cookie) => /^steadroute-participant=;.*Path=\/participant;.*Expires=Thu, 01 Jan 1970/.test(cookie)));
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Strict/i);
    assert.doesNotMatch(header, /(?:Max-Age|Expires)=/i);
    return cookieFrom(response);
  }

  it("opens only the signed-in participant landing route and ignores spoofed roles and query identity", async () => {
    const response = await fetchPath("/participant?docNumber=secret-query", {
      cookie: `steadroute-participant=${newToken()}; role=admin`,
      headers: { "x-role": "participant", "x-account-id": "invented" },
    });
    assert.equal(response.status, 401);
    assert.doesNotMatch(await response.text(), /Participant workspace|secret-query/);
    const session = await logIn();
    for (const path of ["/participant/another-account", "/staff", "/provider", "/admin", "/review", "/workspace"]) {
      assert.equal((await fetchPath(path, { cookie: session })).status, 403, path);
    }
  });

  it("isolates the same textual DOC number by the agency from the facility link", async () => {
    const first = await logIn(0);
    const second = await logIn(1);
    assert.notEqual(first, second);
    for (const [index, cookie] of [first, second].entries()) {
      const response = await fetchPath("/participant", { cookie });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const html = await response.text();
      assert.ok(html.includes(DEMO_FACILITIES[index].name));
      assert.ok(!html.includes(DEMO_FACILITIES[1 - index].name));
      assert.ok(!html.includes(DEMO_DOC_NUMBER));
    }
    const { cookie, csrf } = await form(1);
    const crossAgency = await fetchPath(signInPath(1), { cookie, body: {
      csrf, docNumber: DEMO_DOC_NUMBER, password: passwords[0], agency: DEMO_FACILITIES[0].id,
    } });
    assert.equal(crossAgency.status, 401);
    const truncated = await attempt(0, "7A", passwords[0]);
    assert.equal(truncated.status, 401);
    const missing = await attempt(1, "not-a-fixture", passwords[0]);
    assert.equal(missing.status, 401);
    assert.match(await crossAgency.text(), /couldn&#39;t sign you in/);
    assert.match(await missing.text(), /couldn&#39;t sign you in/);
    assert.equal((await fetchPath("/participant/sign-in/not-a-facility")).status, 404);
  });

  it("requires the browser and facility token for sign-in and the correct action token for session changes", async () => {
    const { cookie, csrf } = await form(0);
    const body = { csrf, docNumber: DEMO_DOC_NUMBER, password: passwords[0] };
    assert.equal((await fetchPath(signInPath(0), { body })).status, 403);
    assert.equal((await fetchPath(signInPath(1), { body, cookie })).status, 403);
    const session = await logIn();
    const html = await (await fetchPath("/participant", { cookie: session })).text();
    const crossAction = await fetchPath("/participant/sign-out", {
      cookie: session, body: { csrf: csrfFor(html, "/participant/continue") },
    });
    assert.equal(crossAction.status, 403);
    assert.equal((await fetchPath("/participant", { cookie: session })).status, 200);
    assert.equal((await fetchPath("/participant/sign-out", { cookie: session })).status, 403);
  });

  it("enforces the idle boundary even after GETs and clears expired sessions from the browser", async () => {
    const cookie = await logIn();
    const started = now;
    now += IDLE_MS - 1;
    const beforeExpiry = await fetchPath("/participant", { cookie });
    assert.equal(beforeExpiry.status, 200);
    const html = await beforeExpiry.text();
    assert.match(html, /data-expires-in="1"/);
    assert.match(html, /Choose Continue session/);
    now = started + IDLE_MS;
    const staleAction = await fetchPath("/participant/continue", { cookie, body: { csrf: csrfFor(html, "/participant/continue") } });
    assert.equal(staleAction.status, 303);
    const expired = await fetchPath("/participant", { cookie });
    assert.equal(expired.status, 401);
    assert.match(expired.headers.get("set-cookie"), /Expires=Thu, 01 Jan 1970/);
    assert.match(await expired.text(), /Your session ended/);
  });

  it("renews idle access only after Continue and never beyond two hours", async () => {
    const cookie = await logIn(1);
    const started = now;
    const page = await (await fetchPath("/participant", { cookie })).text();
    const body = { csrf: csrfFor(page, "/participant/continue") };
    for (let minutes = 4; minutes < 120; minutes += 4) {
      now = shiftMinutes(started, minutes);
      assert.equal((await fetchPath("/participant/continue", { cookie, body })).status, 303);
    }
    now = started + ABSOLUTE_MS - 1;
    const end = await fetchPath("/participant", { cookie });
    assert.equal(end.status, 200);
    assert.match(await end.text(), /Sign in again after it ends/);
    now += 1;
    await fetchPath("/participant/continue", { cookie, body });
    assert.equal((await fetchPath("/participant", { cookie })).status, 401);
  });

  it("revokes a signed-out token even when replayed and keeps signed-in account values out of logs", async () => {
    const cookie = await logIn();
    const rawToken = cookie.split("=")[1];
    assert.equal(store.findSession(rawToken), null);
    assert.ok(store.findSession(tokenDigest(rawToken)));
    const directVisit = await fetchPath("/participant/signed-out", { cookie });
    assert.equal(directVisit.status, 303);
    assert.equal(directVisit.headers.get("location"), "/participant");
    const html = await (await fetchPath("/participant", { cookie })).text();
    const result = await fetchPath("/participant/sign-out", { cookie, body: { csrf: csrfFor(html, "/participant/sign-out") } });
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), "/participant/signed-out");
    assert.equal(store.findSession(tokenDigest(rawToken)), null);
    assert.match(await (await fetchPath("/participant/signed-out")).text(), /signed out/);
    assert.equal((await fetchPath("/participant", { cookie })).status, 401);
    for (const value of [...passwords, rawToken, DEMO_DOC_NUMBER, "secret-query"]) {
      assert.ok(!log.lines.join("").includes(value));
    }
  });

  it("limits repeated attempts per agency and lifts the limit after the window", async () => {
    now += 15 * 60_000;
    const facility = await auth.findFacility(DEMO_FACILITIES[0].id);
    const input = { facility, docNumber: DEMO_DOC_NUMBER, password: password(), ip: "127.0.0.1" };
    for (let count = 0; count < 8; count += 1) assert.equal((await auth.signIn(input)).status, "invalid");
    assert.equal((await auth.signIn({ ...input, password: passwords[0], ip: "127.0.0.2" })).status, "limited");
    await logIn(1);
    now += 15 * 60_000;
    await logIn(0);
  });
});

it("supports password spaces and Unicode without trimming and uses different salts", async () => {
  const value = " " + "🔑".repeat(62) + " ";
  const first = await hashParticipantPassword(value);
  assert.notEqual(first, await hashParticipantPassword(value));
  assert.equal(await verifyParticipantPassword(value, first), true);
  assert.equal(await verifyParticipantPassword(value.trim(), first), false);
  assert.equal(await verifyParticipantPassword(value, null), false);
  await assert.rejects(hashParticipantPassword("1234567"), /length/);
  await assert.rejects(hashParticipantPassword("a".repeat(65)), /length/);
});

it("keeps optional demo passwords out of serialized config and refuses shared or production passwords", () => {
  const secret = password();
  assert.ok(!JSON.stringify(testConfig({ DEMO_SAGUARO_PASSWORD: secret })).includes(secret));
  assert.throws(() => testConfig({ DEMO_SAGUARO_PASSWORD: secret, DEMO_JUNIPER_PASSWORD: secret }), /different/);
  assert.throws(() => testConfig({
    NODE_ENV: "production", DATABASE_URL: "postgresql://user@localhost/unused", DEMO_SAGUARO_PASSWORD: secret,
  }), (error) => /local demo/.test(error.message) && !error.message.includes(secret));
});
