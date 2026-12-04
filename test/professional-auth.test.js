import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createAuthenticator } from "../src/auth/authenticator.js";
import { createDemoParticipantStore } from "../src/auth/demo-store.js";
import { CHALLENGE_MS, PROFESSIONAL_IDLE_MS, PROFESSIONAL_ABSOLUTE_MS } from "../src/auth/professional-auth.js";
import { authenticatorCode, demoProfessionalFixture, DEMO_PROFESSIONAL_EMAIL } from "./professional-fixtures.js";
import { captureLogger, startTestServer, testConfig } from "./helpers.js";

const password = () => `fictional office ${randomBytes(14).toString("hex")}`;
const setCookie = (res, name) => res.headers.getSetCookie().find((cookie) => cookie.startsWith(name + "="));
const csrf = (html) => html.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];

async function fixture() {
  let time = Date.parse("2026-12-04T15:00:00Z");
  const clock = () => new Date(time);
  const passphrase = password();
  const { consumeAttempt } = await createDemoParticipantStore();
  const { auth, key, store } = await demoProfessionalFixture(consumeAttempt, passphrase, clock);
  const principal = await store.findAccount(DEMO_PROFESSIONAL_EMAIL, clock());
  const start = (password = passphrase, email = DEMO_PROFESSIONAL_EMAIL) => auth.start({ email, password, ip: "example" });
  const factor = (token, code, method = "authenticator") => auth.verifyFactor({ token, code, method });
  async function setup() {
    const challenge = await start();
    assert.equal(challenge.status, "ok");
    const { setupKey } = await auth.inspectChallenge(challenge.token);
    const result = await factor(challenge.token, authenticatorCode(setupKey, clock()));
    assert.equal(result.status, "ok");
    return { ...result, setupKey };
  }
  return { auth, store, key, principal, clock, passphrase, start, factor, setup, advance: (ms) => { time += ms; } };
}

it("requires an active verified professional and an active role, and limits password guessing", async () => {
  const f = await fixture();
  assert.equal((await f.start("inadequate")).status, "invalid");
  assert.equal((await f.start(f.passphrase, "unknown@example.com")).status, "invalid");
  f.principal.status = "PENDING";
  assert.equal((await f.start()).status, "invalid");
  f.principal.status = "ACTIVE";
  f.principal.emailVerifiedAt = null;
  assert.equal((await f.start()).status, "invalid");
  f.principal.emailVerifiedAt = f.clock();
  f.principal.assignments = [];
  assert.equal((await f.start()).status, "invalid");
  for (let i = 0; i < 5; i += 1) assert.equal((await f.start(password())).status, "invalid");
  assert.equal((await f.start()).status, "limited");
});

it("requires an authenticator for a provider before creating a professional session", async () => {
  const f = await fixture();
  f.principal.id = "fictional-provider";
  f.principal.assignments = [{ permissionGroup: "INTAKE_STAFF", scopeType: "PROGRAM", programId: "fictional-program" }];
  const attempt = await f.start();
  assert.equal(attempt.status, "ok");
  assert.equal(await f.auth.readSession(attempt.token), null);
  const { setupKey } = await f.auth.inspectChallenge(attempt.token);
  const completed = await f.factor(attempt.token, authenticatorCode(setupKey, f.clock()));
  assert.equal((await f.auth.readSession(completed.token)).accountId, "fictional-provider");
});

it("expires incomplete sign-ins and stops a challenge after five wrong codes", async () => {
  const f = await fixture();
  const first = await f.start();
  assert.equal(await f.auth.readSession(first.token), null);
  const { setupKey } = await f.auth.inspectChallenge(first.token);
  for (let i = 0; i < 4; i += 1) assert.equal((await f.factor(first.token, "invalid")).status, "invalid");
  assert.equal((await f.factor(first.token, "invalid")).status, "expired");
  assert.equal((await f.factor(first.token, authenticatorCode(setupKey, f.clock()))).status, "expired");
  const second = await f.start();
  f.advance(CHALLENGE_MS - 1);
  assert.ok(await f.auth.inspectChallenge(second.token));
  f.advance(1);
  assert.equal(await f.auth.inspectChallenge(second.token), null);
  assert.equal((await f.factor(second.token, authenticatorCode(setupKey, f.clock()))).status, "expired");
});

it("confirms an encrypted key, enforces one-time authenticator and recovery use, and closes old challenges", async () => {
  const f = await fixture();
  const stale = await f.start();
  const setup = await f.setup();
  assert.equal(await f.auth.inspectChallenge(stale.token), null);
  assert.equal(setup.recoveryCodes.length, 8);
  assert.equal(new Set(setup.recoveryCodes).size, 8);
  const sealed = f.principal.credential.authenticatorCiphertext;
  assert.notEqual(sealed, setup.setupKey);
  assert.throws(() => createAuthenticator(f.key).setupKey("other-account", sealed));

  const first = await f.start();
  assert.equal((await f.auth.inspectChallenge(first.token)).setupKey, null);
  const setupOtp = authenticatorCode(setup.setupKey, f.clock());
  assert.equal((await f.factor(first.token, setupOtp)).status, "invalid");
  f.advance(30_000);
  const second = await f.start();
  const freshOtp = authenticatorCode(setup.setupKey, f.clock());
  const confirmations = await Promise.all([f.factor(first.token, freshOtp), f.factor(second.token, freshOtp)]);
  assert.deepEqual(confirmations.map((r) => r.status).sort(), ["invalid", "ok"]);
  const winner = confirmations.find((r) => r.status === "ok");
  assert.deepEqual(winner.recoveryCodes, []);
  const third = await f.start();
  const fourth = await f.start();
  const recover = (token, code) => f.factor(token, code, "recovery");
  const code = setup.recoveryCodes[0];
  const outcomes = await Promise.all([recover(third.token, code), recover(fourth.token, code)]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), ["invalid", "ok"]);
  assert.equal((await recover("invalid-token", setup.recoveryCodes[1])).status, "expired");
});

it("uses exact idle and absolute limits and never extends the session on a read", async () => {
  const f = await fixture();
  const { token, setupKey } = await f.setup();
  f.advance(PROFESSIONAL_IDLE_MS - 1);
  assert.equal((await f.auth.readSession(token)).expiresIn, 1);
  f.advance(1);
  assert.equal(await f.auth.continueSession(token), false);
  assert.equal(await f.auth.readSession(token), null);

  const challenge = await f.start();
  const { status, token: second } = await f.factor(challenge.token, authenticatorCode(setupKey, f.clock()));
  assert.equal(status, "ok");
  for (let minutes = 14; minutes < 8 * 60; minutes += 14) {
    f.advance(14 * 60_000);
    assert.equal(await f.auth.continueSession(second), true);
  }
  const minutesRemainder = PROFESSIONAL_ABSOLUTE_MS / 60_000 % 14;
  f.advance(minutesRemainder * 60_000 - 1);
  assert.equal((await f.auth.readSession(second)).expiresIn, 1);
  f.advance(1);
  assert.equal(await f.auth.readSession(second), null);
});

it("refreshes role coverage on each request and revokes the session when the account is suspended", async () => {
  const f = await fixture();
  const { token } = await f.setup();
  f.principal.assignments.push({ permissionGroup: "SUPERVISOR", scopeType: "FACILITY", facilityId: "other-facility" });
  f.principal.assignments.shift();
  const remaining = await f.auth.readSession(token);
  assert.deepEqual(remaining.assignments.map((grant) => grant.permissionGroup), ["SUPERVISOR"]);
  f.principal.status = "SUSPENDED";
  assert.equal(await f.auth.readSession(token), null);
  f.principal.status = "ACTIVE";
  assert.equal(await f.auth.readSession(token), null);
});

it("binds the password challenge and protected staff actions to cookies and keeps credentials out of URLs and logs", async () => {
  const f = await fixture();
  const log = captureLogger();
  const server = await startTestServer({ professionalAuth: f.auth, logger: log.logger });
  async function request(path, { fields, cookie } = {}) {
    return fetch(server.baseUrl + path, {
      method: fields ? "POST" : "GET",
      headers: cookie ? { Cookie: cookie } : undefined,
      body: fields ? new URLSearchParams(fields) : undefined, redirect: "manual",
    });
  }
  try {
    const login = await request("/professional/sign-in");
    assert.equal(login.headers.get("cache-control"), "no-store");
    const fields = { csrf: csrf(await login.text()), email: DEMO_PROFESSIONAL_EMAIL, password: f.passphrase };
    assert.equal((await request("/professional/sign-in", { fields })).status, 403);
    const started = await request("/professional/sign-in", {
      fields, cookie: setCookie(login, "steadroute-professional-login").split(";")[0],
    });
    assert.equal(started.status, 303);
    assert.equal(setCookie(started, "steadroute-professional"), undefined);
    const challenge = setCookie(started, "steadroute-professional-challenge").split(";")[0];
    const workspace = await request("/professional", { cookie: challenge });
    assert.doesNotMatch(await workspace.text(), /Signed in as/);
    const factorPage = await request("/professional/factor", { cookie: challenge });
    const html = await factorPage.text();
    const key = html.match(/id="authenticator-setup-key">([A-Z2-7]+)</)[1];
    const code = authenticatorCode(key, f.clock());
    const factor = { csrf: csrf(html), code, method: "authenticator" };
    assert.equal((await request("/professional/factor", { fields: factor })).status, 401);
    const success = await request("/professional/factor", { fields: factor, cookie: challenge });
    assert.equal(success.status, 200);
    assert.equal(success.headers.get("cache-control"), "no-store");
    const cookieHeader = setCookie(success, "steadroute-professional");
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Strict/i);
    assert.doesNotMatch(cookieHeader, /Max-Age|Expires/i);
    const cookie = cookieHeader.split(";")[0];
    const recoveryHtml = await success.text();
    const recovery = recoveryHtml.match(/<li><code>([^<]+)</)[1];
    assert.equal((await request("/professional/factor", { fields: factor, cookie: challenge })).status, 401);
    const protectedPage = await request("/professional", { cookie });
    const protectedHtml = await protectedPage.text();
    assert.match(protectedHtml, /Professional workspace/);
    assert.ok(!protectedHtml.includes(recovery));
    const signOutCsrf = csrf(protectedHtml.split('action="/professional/sign-out"')[1]);
    assert.equal((await request("/professional/sign-out", { fields: { csrf: "invalid" }, cookie })).status, 403);
    assert.equal((await request("/professional/sign-out", { fields: { csrf: signOutCsrf }, cookie })).status, 303);
    assert.equal((await request("/professional", { cookie })).status, 401);
    for (const secret of [f.passphrase, key, recovery, cookie.split("=")[1], DEMO_PROFESSIONAL_EMAIL]) {
      assert.ok(!log.lines.join("").includes(secret) && !success.url.includes(secret));
    }
  } finally {
    await server.close();
  }
});

it("keeps the database MFA encryption key out of exported config and rejects weak keys", () => {
  const key = randomBytes(32).toString("base64url");
  const env = { CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://user@localhost/unused" };
  assert.ok(!JSON.stringify(testConfig({ ...env, PROFESSIONAL_MFA_KEY: key })).includes(key));
  assert.throws(() => testConfig({ ...env, PROFESSIONAL_MFA_KEY: "weak" }), /random 32-byte key/);
  assert.throws(() => testConfig({ DEMO_ENROLLMENT_STAFF_PASSWORD: "password1234" }), /less common/);
});
