import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createDemoParticipantStore, DEMO_ACTIVATION_DOC_NUMBER, DEMO_DOC_NUMBER, DEMO_ENROLLMENT_STAFF_ID, DEMO_FACILITIES } from "../src/auth/demo-store.js";
import { createParticipantAuth } from "../src/auth/participant-auth.js";
import { CODE_LIFETIMES, createParticipantEnrollment } from "../src/auth/participant-enrollment.js";
import { participantPasswordProblem } from "../src/auth/password-policy.js";
import { captureLogger, rawGet, startTestServer, testConfig } from "./helpers.js";
import { demoProfessionalFixture, DEMO_PROFESSIONAL_EMAIL } from "./professional-fixtures.js";

const passphrase = () => `fictional river ${randomBytes(14).toString("hex")}`;
const readCsrf = (html) => html.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];
const readCookie = (response, name) => response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`) && !value.startsWith(`${name}=;`))?.split(";")[0];
const publicPath = (action, facility = 0) => `/participant/${action}/${DEMO_FACILITIES[facility].id}`;

async function demo(passwords) {
  let now = Date.parse("2026-12-03T12:00:00Z");
  const store = await createDemoParticipantStore(passwords);
  const clock = () => new Date(now);
  const auth = createParticipantAuth(store, { isDemo: true, clock });
  const enrollment = createParticipantEnrollment(store, { clock });
  const first = await auth.findFacility(DEMO_FACILITIES[0].id);
  const second = await auth.findFacility(DEMO_FACILITIES[1].id);
  const newPassword = passphrase();
  const defaultIssue = { staffId: DEMO_ENROLLMENT_STAFF_ID, facility: first, docNumber: DEMO_ACTIVATION_DOC_NUMBER, purpose: "ACTIVATION", identityVerified: true };
  const defaultRedeem = { facility: first, docNumber: DEMO_ACTIVATION_DOC_NUMBER, purpose: "ACTIVATION", password: newPassword, confirmation: newPassword, ip: "local" };
  return {
    auth, enrollment, store, first, second, newPassword, clock, advance: (ms) => { now += ms; },
    issue: (options) => enrollment.issue({ ...defaultIssue, ...options }),
    redeem: (code, options) => enrollment.redeem({ ...defaultRedeem, code, ...options }),
  };
}

it("enforces staff authority, facility identity verification and participant account state", async () => {
  const f = await demo();
  assert.equal((await f.issue({ staffId: "participant-claiming-staff" })).status, "refused");
  assert.equal((await f.issue({ identityVerified: false })).status, "refused");
  assert.equal((await f.issue({ facility: f.second, docNumber: DEMO_DOC_NUMBER })).status, "refused");
  assert.equal((await f.issue({ purpose: "RESET" })).status, "unavailable");
  const { code } = await f.issue();
  assert.equal((await f.redeem(code, { facility: f.second })).status, "invalid");
  assert.equal((await f.redeem(code, { purpose: "RESET" })).status, "invalid");
  assert.equal((await f.redeem(code.toLowerCase().replaceAll("-", " "))).status, "ok");
  assert.equal((await f.issue()).status, "unavailable");
});

it("expires activation at 24 hours and reset at 15 minutes with exact boundaries", async () => {
  const f = await demo();
  const { code: oldActivation } = await f.issue();
  f.advance(CODE_LIFETIMES.ACTIVATION);
  assert.equal((await f.redeem(oldActivation)).status, "invalid");
  const { code } = await f.issue();
  f.advance(CODE_LIFETIMES.ACTIVATION - 1);
  assert.equal((await f.redeem(code)).status, "ok");
  const { code: oldReset } = await f.issue({ purpose: "RESET" });
  f.advance(CODE_LIFETIMES.RESET);
  assert.equal((await f.redeem(oldReset, { purpose: "RESET" })).status, "invalid");
  const { code: freshReset } = await f.issue({ purpose: "RESET" });
  f.advance(CODE_LIFETIMES.RESET - 1);
  assert.equal((await f.redeem(freshReset, { purpose: "RESET" })).status, "ok");
});

it("replaces codes, closes a code on exactly the fifth incorrect attempt, and permits a fresh code", async () => {
  const f = await demo();
  const first = await f.issue();
  const second = await f.issue();
  assert.equal((await f.redeem(first.code)).status, "invalid");
  for (let i = 0; i < 3; i += 1) assert.equal((await f.redeem("incorrect")).status, "invalid");
  assert.equal((await f.redeem(second.code)).status, "ok");

  const reset = await f.issue({ purpose: "RESET" });
  for (let i = 0; i < 5; i += 1) assert.equal((await f.redeem("incorrect", { purpose: "RESET" })).status, "invalid");
  assert.equal((await f.redeem(reset.code, { purpose: "RESET" })).status, "invalid");
  assert.equal((await f.auth.signIn({ facility: f.first, docNumber: DEMO_ACTIVATION_DOC_NUMBER, password: f.newPassword, ip: "local" })).status, "ok");
  const fresh = await f.issue({ purpose: "RESET" });
  assert.equal((await f.redeem(fresh.code, { purpose: "RESET" })).status, "ok");
});

it("consumes a code once under concurrent submissions and protects the winning password", async () => {
  const f = await demo();
  const { code } = await f.issue();
  const second = passphrase();
  const attempts = await Promise.all([f.redeem(code), f.redeem(code, { password: second, confirmation: second })]);
  assert.deepEqual(attempts.map(({ status }) => status).sort(), ["invalid", "ok"]);
  const tryLogin = (password) => f.auth.signIn({ facility: f.first, docNumber: DEMO_ACTIVATION_DOC_NUMBER, password, ip: "local" });
  const winner = attempts[0].status === "ok" ? f.newPassword : second;
  const loser = winner === second ? f.newPassword : second;
  assert.equal((await tryLogin(winner)).status, "ok");
  assert.equal((await tryLogin(loser)).status, "invalid");
});

it("blocks common and compromised passwords locally without consuming the code", async () => {
  const f = await demo();
  const { code } = await f.issue();
  for (const example of ["Password123", "  123456789  ", "qwertyuiop", "iloveyou", "steadROUTE"]) {
    const reply = await f.redeem(code, { password: example, confirmation: example });
    assert.equal(reply.status, "password", example);
    assert.match(reply.problem, /less common/);
  }
  assert.equal((await f.redeem(code, { confirmation: "different" })).status, "password");
  assert.equal((await f.redeem(code)).status, "ok");
  assert.equal(participantPasswordProblem("🔑".repeat(64), "🔑".repeat(64), "0010B"), null);
});

it("runs the normal HTTP staff and participant flows without exposing credentials in URLs or logs", async () => {
  const f = await demo();
  const staffPassword = passphrase();
  const { auth: professionalAuth } = await demoProfessionalFixture(f.store.consumeAttempt, staffPassword, f.clock, { workstationOnly: true });
  const logs = captureLogger();
  const server = await startTestServer({ participantAuth: f.auth, participantEnrollment: f.enrollment, professionalAuth, logger: logs.logger, approvedDemoWorkstation: true });
  const get = (path, headers) => fetch(server.baseUrl + path, { headers });
  const post = (path, fields, cookie, headers) => fetch(server.baseUrl + path, {
    method: "POST", headers: { ...headers, ...(cookie && { Cookie: cookie }) }, body: new URLSearchParams(fields), redirect: "manual",
  });
  async function readForm(path, name) {
    const page = await get(path);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    return { cookie: readCookie(page, name), csrf: readCsrf(await page.text()) };
  }
  async function logIn(password) {
    const path = publicPath("sign-in");
    const form = await readForm(path, "steadroute-participant-login");
    return post(path, { csrf: form.csrf, docNumber: DEMO_ACTIVATION_DOC_NUMBER, password }, form.cookie);
  }
  try {
    assert.equal((await post("/demo-staff/access-codes", { purpose: "ACTIVATION" }, null, { "x-role": "COIII" })).status, 403);
    assert.equal((await rawGet(server.port, "/demo-staff", { Host: "nonlocal.example" })).status, 403);
    const staffForm = await readForm("/professional/sign-in", "demo-doc-steadroute-professional-login");
    const fields = { csrf: staffForm.csrf, email: DEMO_PROFESSIONAL_EMAIL, password: staffPassword };
    assert.equal((await post("/professional/sign-in", { ...fields, password: f.newPassword }, staffForm.cookie)).status, 401);
    const staffLogin = await post("/professional/sign-in", fields, staffForm.cookie);
    assert.equal(staffLogin.status, 303);
    assert.equal(staffLogin.headers.get("location"), "/staff/queue");
    const staffCookie = readCookie(staffLogin, "demo-doc-steadroute-professional");
    assert.ok(staffCookie);
    const console = await get("/demo-staff", { Cookie: staffCookie });
    const csrf = readCsrf(await console.text());
    async function getCode(purpose) {
      const fields = { csrf, docNumber: DEMO_ACTIVATION_DOC_NUMBER, purpose };
      assert.equal((await post("/demo-staff/access-codes", fields, staffCookie)).status, 403);
      const result = await post("/demo-staff/access-codes", { ...fields, identityVerified: "yes" }, staffCookie);
      assert.equal(result.status, 200);
      assert.equal(result.headers.get("cache-control"), "no-store");
      const code = (await result.text()).match(/id="issued-code">([^<]+)</)?.[1];
      assert.ok(code);
      assert.ok(!result.url.includes(code));
      return code;
    }
    assert.equal((await logIn(f.newPassword)).status, 401);
    const activation = await getCode("ACTIVATION");
    const path = publicPath("activate");
    const form = await readForm(path, "steadroute-participant-login");
    const enrollmentFields = { csrf: form.csrf, docNumber: DEMO_ACTIVATION_DOC_NUMBER, code: activation, password: f.newPassword, confirmation: f.newPassword };
    assert.equal((await post(path, enrollmentFields)).status, 403);
    const accepted = await post(path, enrollmentFields, form.cookie);
    assert.equal(accepted.status, 200);
    assert.match(await accepted.text(), /Participant account activated/);
    assert.equal((await post(path, enrollmentFields, form.cookie)).status, 400);
    const sessions = await Promise.all([logIn(f.newPassword), logIn(f.newPassword)]);
    for (const session of sessions) assert.equal(session.status, 303);
    const cookies = sessions.map((response) => readCookie(response, "steadroute-participant"));
    const replacementPassword = passphrase();
    const reset = await getCode("RESET");
    const resetPath = publicPath("reset");
    const resetForm = await readForm(resetPath, "steadroute-participant-login");
    const resetFields = { ...enrollmentFields, csrf: resetForm.csrf, code: reset, password: replacementPassword, confirmation: replacementPassword };
    assert.equal((await post(path, resetFields, resetForm.cookie)).status, 403);
    for (const cookie of cookies) assert.equal((await get("/participant", { Cookie: cookie })).status, 200);
    const resetResult = await post(resetPath, resetFields, resetForm.cookie);
    assert.equal(resetResult.status, 200);
    assert.match(await resetResult.text(), /Your previous sessions have ended/);
    for (const cookie of cookies) assert.equal((await get("/participant", { Cookie: cookie })).status, 401);
    assert.equal((await logIn(f.newPassword)).status, 401);
    assert.equal((await logIn(replacementPassword)).status, 303);
    for (const secret of [activation, reset, f.newPassword, replacementPassword, staffPassword, DEMO_ACTIVATION_DOC_NUMBER]) {
      assert.ok(!logs.lines.join("").includes(secret));
    }
  } finally {
    await server.close();
  }
});

it("requires loopback demo configuration and never serializes the staff passphrase", () => {
  const password = passphrase();
  assert.ok(!JSON.stringify(testConfig({ DEMO_ENROLLMENT_STAFF_PASSWORD: password })).includes(password));
  assert.throws(() => testConfig({ DEMO_ENROLLMENT_STAFF_PASSWORD: password, HOST: "0.0.0.0" }), /local loopback/);
  assert.throws(() => testConfig({ DEMO_ENROLLMENT_STAFF_PASSWORD: password, NODE_ENV: "production", DATABASE_URL: "postgresql://user@localhost/unused" }), /demo catalog/);
  assert.throws(() => testConfig({ DEMO_ENROLLMENT_STAFF_PASSWORD: password, DEMO_SAGUARO_PASSWORD: password }), /must differ/);
});
