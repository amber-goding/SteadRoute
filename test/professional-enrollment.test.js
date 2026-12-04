import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createEnrollmentDemo } from "../scripts/lib/professional-demo.js";
import { authenticatorCode } from "./professional-fixtures.js";
import { ids } from "../prisma/seed-data.js";
import { startTestServer } from "./helpers.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PROJECT_ROOT } from "../src/config.js";
import { createDatabaseParticipantStore } from "../src/auth/database-store.js";
import { createProfessionalAuth } from "../src/auth/professional-auth.js";
import { createProfessionalDatabaseStore } from "../src/auth/professional-database.js";
import { passwordOnlyDemoAccounts } from "../src/auth/professional-enrollment.js";
import { hashParticipantPassword, newToken, tokenDigest } from "../src/auth/secrets.js";
import { testConfig } from "./helpers.js";

const phrase = () => randomBytes(18).toString("hex");
const address = (name) => name + "@fictional-demo.example";
const keyFor = (role) => role + "-" + ids.programs.canyon;
async function setup(t) {
  let time = Date.parse("2026-12-05T19:00:00Z");
  const messages = [];
  const adminPassword = phrase();
  const operatorPassword = phrase();
  const demo = await createEnrollmentDemo({ adminPassword, operatorPassword, clock: () => new Date(time), deliver: (m) => messages.push(m) });
  t.after(demo.close);
  const { professionalAuth: auth, professionalEnrollment: access, db } = demo;
  const start = (email, password) => auth.start({ email, password, ip: "fictional" });
  async function login(email, password, key) {
    time += 30000;
    const begun = await start(email, password);
    assert.equal(begun.status, "ok");
    if (begun.passwordComplete) return { session: begun.token };
    const challenge = await auth.inspectChallenge(begun.token);
    const setupKey = key ?? challenge.setupKey;
    const result = await auth.verifyFactor({ token: begun.token, code: authenticatorCode(setupKey, time), method: "authenticator" });
    assert.equal(result.status, "ok");
    return { session: result.token, key: setupKey, recoveryCodes: result.recoveryCodes };
  }
  const admin = await login(address("administrator"), adminPassword);
  const submit = async (token, password) => access.redeem({ token, password, confirmation: password, ip: "local" });
  const evidence = { evidence: "Fictional organization record verified", contact: "Fictional independently listed office" };
  async function invite(session, email, choice) {
    const password = phrase();
    await access.enrollment({ session, email, choice, name: "Fictional professional", ip: "local" });
    const { token, id } = messages.at(-1);
    assert.equal(await submit(token, password), true);
    assert.equal((await start(email, password)).status, "invalid");
    return { password, id, email };
  }
  const approve = (session, id, extra = {}) => access.review({ session, id, decision: "approve", ...evidence, ...extra });
  async function onboard(session, email, choice) {
    const pending = await invite(session, email, choice);
    await approve(session, pending.id);
    return { ...pending, ...await login(email, pending.password) };
  }
  return { auth, access, db, admin, adminPassword, operatorPassword, messages, start, login, invite, approve, onboard, submit, evidence, advance: (n) => { time += n; } };
}

it("requires recipient proof, current inviter authority and an explicit scoped grant", async (t) => {
  const f = await setup(t);
  const supervisor = await f.onboard(f.admin.session, address("supervisor.new"), "SUPERVISOR-SAGUARO");
  assert.equal(supervisor.key, undefined);
  const person = await f.invite(supervisor.session, address("officer.new"), "COIII-SAGUARO");
  assert.equal((await f.access.list(f.admin.session)).cases.some((c) => c.id === person.id), false);
  await assert.rejects(f.approve(f.admin.session, person.id));
  await assert.rejects(f.access.enrollment({ session: supervisor.session, email: address("officer.other"), choice: "COIII-MESQUITE", name: "Other", ip: "local" }));
  const grant = await f.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: supervisor.email } } });
  await f.db.accessAssignment.update({ where: { id: grant.id }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedById: ids.accounts.administrator, suspensionReason: "test" } });
  await assert.rejects(f.approve(supervisor.session, person.id));
  await assert.rejects(f.access.enrollment({ email: address("public.reviewer"), name: "Public", choice: "DESIGNATED_REVIEWER", ip: "local" }));
});

it("gives invited and registered providers the same evidence checks, independent exception review and scoped manager grant", async (t) => {
  const f = await setup(t);
  const first = await f.onboard(f.admin.session, address("reviewer.one"), "DESIGNATED_REVIEWER");
  const second = await f.onboard(f.admin.session, address("reviewer.two"), "DESIGNATED_REVIEWER");
  const manager = await f.onboard(first.session, address("manager.new"), keyFor("PROVIDER_MANAGER"));
  for (const [index, session] of [undefined, manager.session].entries()) {
    const p = await f.invite(session, address("applicant" + index), keyFor("LISTING_EDITOR"));
    await assert.rejects(f.approve(manager.session, p.id));
    await assert.rejects(f.approve(first.session, p.id, { contact: "" }));
    await f.approve(first.session, p.id, { decision: "exception", exception: "Alternate fictional records checked" });
    await assert.rejects(f.approve(first.session, p.id));
    await f.approve(second.session, p.id);
    assert.equal((await f.start(p.email, p.password)).status, "invalid");
    await f.approve(manager.session, p.id);
    const user = await f.login(p.email, p.password);
    const current = await f.auth.readSession(user.session);
    assert.deepEqual(current.assignments.map((g) => [g.permissionGroup, g.programId]), [["LISTING_EDITOR", ids.programs.canyon]]);
    assert.equal((await f.access.list(user.session)).cases.length, 0);
  }
});

it("replaces reset links, enforces the 15-minute boundary and preserves MFA while ending sessions, pending sign-ins and old passwords", async (t) => {
  const f = await setup(t);
  const email = address("operator");
  const operator = await f.login(email, f.operatorPassword);
  const reset = () => f.access.reset({ email, ip: "local" });
  await f.access.reset({ email: address("absent"), ip: "local" });
  assert.equal(f.messages.length, 0);
  await reset();
  const old = f.messages.at(-1);
  await reset();
  await assert.rejects(f.submit(old.token, phrase()));
  f.advance(900000);
  await assert.rejects(f.submit(f.messages.at(-1).token, phrase()));
  const inFlight = await f.start(email, f.operatorPassword);
  await reset();
  const token = f.messages.at(-1).token;
  const password = phrase();
  f.advance(899999);
  const results = await Promise.allSettled([f.submit(token, password), f.submit(token, password)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(await f.auth.readSession(operator.session), null);
  assert.equal(await f.auth.inspectChallenge(inFlight.token), null);
  assert.equal((await f.start(email, f.operatorPassword)).status, "invalid");
  const begun = await f.start(email, password);
  assert.equal(begun.passwordComplete, undefined);
  assert.equal((await f.auth.inspectChallenge(begun.token)).setupKey, null);
  assert.equal((await f.auth.verifyFactor({ token: begun.token, method: "recovery", code: operator.recoveryCodes[0] })).status, "ok");
});

it("requires a separate verified operator for administrator email recovery and has no factor to retire for the designated administrator", async (t) => {
  const f = await setup(t);
  const email = address("administrator");
  const operator = await f.login(address("operator"), f.operatorPassword);
  const recover = (session, purpose, replacement) => f.access.recover({ session, purpose, email, replacement, ...f.evidence });
  await assert.rejects(recover(f.admin.session, "EMAIL", address("self.change")));
  await assert.rejects(recover(operator.session, "FACTOR"));
  const nextEmail = address("replacement");
  await recover(operator.session, "EMAIL", nextEmail);
  assert.equal((await f.start(nextEmail, f.adminPassword)).status, "invalid");
  assert.ok(await f.auth.readSession(f.admin.session));
  const nextPassword = phrase();
  await f.submit(f.messages.at(-1).token, nextPassword);
  assert.equal((await f.start(email, f.adminPassword)).status, "invalid");
  assert.equal(await f.auth.readSession(f.admin.session), null);
  const final = await f.login(nextEmail, nextPassword);
  assert.equal((await f.auth.readSession(final.session)).accountId, ids.accounts.administrator);
});

it("retires a recovered account's authenticator, recovery codes, sessions and password until fresh setup", async (t) => {
  const f = await setup(t);
  const reviewer = await f.onboard(f.admin.session, address("reviewer.lost"), "DESIGNATED_REVIEWER");
  const { id: accountId } = await f.db.account.findUnique({ where: { organizationalEmail: reviewer.email } });
  const oldChallenge = await f.start(reviewer.email, reviewer.password);
  await f.access.recover({ session: f.admin.session, purpose: "FACTOR", email: reviewer.email, ...f.evidence });
  assert.equal(await f.auth.readSession(reviewer.session), null);
  assert.equal(await f.auth.inspectChallenge(oldChallenge.token), null);
  assert.equal(await f.db.professionalRecoveryCode.count({ where: { accountId } }), 0);
  assert.equal((await f.start(reviewer.email, reviewer.password)).status, "invalid");
  const password = phrase();
  await f.submit(f.messages.at(-1).token, password);
  const pending = await f.start(reviewer.email, password);
  assert.ok((await f.auth.inspectChallenge(pending.token)).setupKey);
  assert.equal((await f.auth.verifyFactor({ token: pending.token, method: "recovery", code: reviewer.recoveryCodes[0] })).status, "invalid");
  const restored = await f.login(reviewer.email, password);
  assert.notEqual(restored.key, reviewer.key);
});

it("honors revoked and expired invitations and refuses recovery after suspension", async (t) => {
  const f = await setup(t);
  const invite = () => f.access.enrollment({ session: f.admin.session, email: address("invited"), name: "Invitee", choice: "DESIGNATED_REVIEWER", ip: "local" });
  await invite();
  const { id, token } = f.messages.at(-1);
  await f.access.review({ session: f.admin.session, id, decision: "revoke" });
  await assert.rejects(f.submit(token, phrase()));
  await invite();
  f.advance(86400000);
  await assert.rejects(f.submit(f.messages.at(-1).token, phrase()));
  const operator = await f.login(address("operator"), f.operatorPassword);
  await f.access.recover({ session: operator.session, email: address("administrator"), replacement: address("new.admin"), purpose: "EMAIL", ...f.evidence });
  await f.db.account.update({ where: { id: ids.accounts.administrator }, data: { status: "SUSPENDED" } });
  await assert.rejects(f.submit(f.messages.at(-1).token, phrase()));
});

it("limits reset attempts with equal public outcomes and requires current recovery authority for the same facility", async (t) => {
  const f = await setup(t);
  const s = await f.onboard(f.admin.session, address("saguaro.supervisor"), "SUPERVISOR-SAGUARO");
  const m = await f.onboard(f.admin.session, address("mesquite.supervisor"), "SUPERVISOR-MESQUITE");
  const officer = await f.onboard(s.session, address("saguaro.officer"), "COIII-SAGUARO");
  const input = { email: officer.email, replacement: address("officer.replacement"), purpose: "EMAIL", ...f.evidence };
  await assert.rejects(f.access.recover({ ...input, session: m.session }));
  await f.access.recover({ ...input, session: s.session });
  const claim = f.messages.at(-1).token;
  await f.db.account.update({ where: { organizationalEmail: s.email }, data: { status: "SUSPENDED" } });
  await assert.rejects(f.submit(claim, phrase()));
  const before = f.messages.length;
  for (let i = 0; i < 10; i++) {
    assert.equal(await f.access.reset({ email: officer.email, ip: "new" }), undefined);
    assert.equal(await f.access.reset({ email: address("absent"), ip: "new" }), undefined);
  }
  assert.equal(f.messages.length - before, 8);
});

it("keeps enrollment management and mutations behind the workstation, session and form checks", async (t) => {
  const f = await setup(t);
  const services = { professionalAuth: f.auth, professionalEnrollment: f.access };
  const inside = await startTestServer({ ...services, approvedDemoWorkstation: true });
  t.after(inside.close);
  const outside = await startTestServer(services);
  t.after(outside.close);
  const path = "/professional/access";
  const cookie = "demo-enroll-steadroute-professional=" + f.admin.session;
  assert.equal((await fetch(inside.baseUrl + path + "/manage")).status, 403);
  assert.equal((await fetch(outside.baseUrl + path + "/manage", { headers: { Cookie: cookie } })).status, 403);
  const panel = await fetch(inside.baseUrl + path + "/manage", { headers: { Cookie: cookie } });
  assert.equal(panel.status, 200);
  assert.equal(panel.headers.get("cache-control"), "no-store");
  const post = (origin, suffix, body, cookies) => fetch(origin + path + suffix, {
    method: "POST", body: new URLSearchParams(body), headers: { Cookie: cookies },
  });
  const fields = { name: "Fictional reviewer", email: address("reviewer.new"), choice: "DESIGNATED_REVIEWER" };
  assert.equal((await post(inside.baseUrl, "/invite", fields, cookie)).status, 403);
  const accessPage = await fetch(inside.baseUrl + path);
  const formCookie = accessPage.headers.getSetCookie()[0].split(";")[0];
  const formToken = formCookie.split("=")[1];
  assert.equal((await post(outside.baseUrl, "/invite", { ...fields, csrf: actionToken("professional-access-invite", formToken) }, cookie + "; " + formCookie)).status, 403);
  assert.equal((await post(inside.baseUrl, "/invite", { ...fields, csrf: actionToken("professional-access-invite", formToken) }, formCookie)).status, 403);
  assert.equal(f.messages.length, 0);
  const reset = (email) => post(inside.baseUrl, "/reset", { email, csrf: actionToken("professional-access-reset", formToken) }, formCookie);
  const existing = await reset(address("administrator"));
  const absent = await reset(address("absent"));
  assert.equal(existing.status, absent.status);
  assert.equal(await existing.text(), await absent.text());
  assert.equal(f.messages.length, 1);
});

// Local-demo exception (PRD section 5): the seeded fictional administrator needs only a password
// at the approved demo workstation. Every other professional account keeps MFA.
async function secondAdministrator(f) {
  const password = phrase();
  const now = new Date("2026-12-01T00:00:00Z");
  await f.db.account.create({ data: { displayName: "Second fictional administrator", category: "PROFESSIONAL", isFictional: true,
    status: "ACTIVE", emailVerifiedAt: now, activatedAt: now, organizationalEmail: address("second.admin"),
    professionalCredential: { create: { passwordHash: await hashParticipantPassword(password) } },
    accessAssignments: { create: { permissionGroup: "ADMINISTRATOR", scopeType: "PLATFORM", status: "ACTIVE", grantedAt: now,
      grantSource: "ACCOUNT", grantedById: ids.accounts.administrator, verificationReference: "Fictional test fixture" } } } });
  return { email: address("second.admin"), password };
}

it("signs in only the server-designated administrator with a password, then manages enrollment", async (t) => {
  const f = await setup(t);
  const begun = await f.start(address("administrator"), f.adminPassword);
  assert.equal(begun.passwordComplete, true);
  assert.equal(await f.auth.inspectChallenge(begun.token), null);
  assert.equal((await f.db.professionalCredential.findUnique({ where: { accountId: ids.accounts.administrator } })).confirmedAt, null);
  assert.equal((await f.auth.readSession(begun.token)).accountId, ids.accounts.administrator);
  const supervisor = await f.onboard(f.admin.session, address("new.supervisor"), "SUPERVISOR-SAGUARO");
  assert.equal(supervisor.key, undefined);
  assert.deepEqual((await f.auth.readSession(supervisor.session)).assignments.map((g) => g.permissionGroup), ["SUPERVISOR"]);
});

it("keeps MFA for a second administrator, the operator, reviewers and providers, and ends the exception when roles change", async (t) => {
  const f = await setup(t);
  const second = await secondAdministrator(f);
  for (const [email, password] of [[second.email, second.password], [address("operator"), f.operatorPassword]]) {
    const result = await f.start(email, password);
    assert.equal(result.status, "ok");
    assert.equal(result.passwordComplete, undefined);
    assert.ok((await f.auth.inspectChallenge(result.token)).setupKey);
  }
  const reviewer = await f.onboard(f.admin.session, address("reviewer.mfa"), "DESIGNATED_REVIEWER");
  const manager = await f.onboard(reviewer.session, address("manager.mfa"), keyFor("PROVIDER_MANAGER"));
  for (const person of [reviewer, manager]) {
    assert.ok(person.key);
    const result = await f.start(person.email, person.password);
    assert.equal(result.passwordComplete, undefined);
    assert.equal((await f.auth.inspectChallenge(result.token)).setupKey, null);
  }
  // A workstation-style session row for an account outside the exception is rejected on read and on use.
  const operatorId = (await f.db.account.findUnique({ where: { organizationalEmail: address("operator") } })).id;
  const { revision } = await f.db.professionalCredential.findUnique({ where: { accountId: operatorId } });
  const forged = newToken();
  await f.db.professionalSession.create({ data: { tokenHash: tokenDigest(forged), accountId: operatorId, revision, workstationOnly: true,
    createdAt: new Date(Date.parse("2026-12-05T19:00:10Z")), lastActivityAt: new Date(Date.parse("2026-12-05T19:00:20Z")) } });
  await assert.rejects(f.access.list(forged));
  assert.equal(await f.auth.readSession(forged), null);
  // The designated account qualifies only while every current assignment is platform administrator.
  await f.db.accessAssignment.create({ data: { accountId: ids.accounts.administrator, permissionGroup: "DESIGNATED_REVIEWER", scopeType: "PLATFORM",
    status: "ACTIVE", grantedAt: new Date("2026-12-01T00:00:00Z"), grantSource: "ACCOUNT", grantedById: operatorId, verificationReference: "Fictional test fixture" } });
  await assert.rejects(f.access.list(f.admin.session));
  assert.equal(await f.auth.readSession(f.admin.session), null);
  assert.equal((await f.start(address("administrator"), f.adminPassword)).passwordComplete, undefined);
});

it("completes password resets for the designated administrator and an approved supervisor, ending sessions and reused links", async (t) => {
  const f = await setup(t);
  const supervisor = await f.onboard(f.admin.session, address("reset.supervisor"), "SUPERVISOR-SAGUARO");
  async function resetPassword(email, previous, session) {
    await f.access.reset({ email, ip: "local" });
    const { token } = f.messages.at(-1);
    const password = phrase();
    await f.submit(token, password);
    assert.equal(await f.auth.readSession(session), null);
    assert.equal((await f.start(email, previous)).status, "invalid");
    await assert.rejects(f.submit(token, phrase()));
    const next = await f.start(email, password);
    assert.equal(next.passwordComplete, true);
    assert.ok(await f.auth.readSession(next.token));
    return password;
  }
  await resetPassword(supervisor.email, supervisor.password, supervisor.session);
  await resetPassword(address("administrator"), f.adminPassword, f.admin.session);
});

it("ignores browser-supplied roles, fields and headers and denies outside access with a valid administrator session", async (t) => {
  const f = await setup(t);
  const services = { professionalAuth: f.auth, professionalEnrollment: f.access };
  const inside = await startTestServer({ ...services, approvedDemoWorkstation: true });
  t.after(inside.close);
  const outside = await startTestServer(services);
  t.after(outside.close);
  const sessionName = "demo-enroll-steadroute-professional";
  const signIn = async (origin, email, password, extra = {}, headers = {}) => {
    const page = await fetch(origin + "/professional/sign-in", { headers });
    const login = page.headers.getSetCookie()[0]?.split(";")[0];
    const body = new URLSearchParams({ email, password, csrf: actionToken("professional-password", login?.split("=")[1] ?? ""), ...extra });
    return fetch(origin + "/professional/sign-in", { method: "POST", body, redirect: "manual", headers: { Cookie: login ?? "", ...headers } });
  };
  const claims = { "X-Forwarded-For": "127.0.0.1", "X-Forwarded-Host": "localhost", "X-Demo-Administrator": "true",
    "X-Workstation-Approved": "1", "X-User-Role": "ADMINISTRATOR" };
  const second = await secondAdministrator(f);
  for (const [email, password] of [[second.email, second.password], [address("operator"), f.operatorPassword]]) {
    for (const extra of [{}, { role: "ADMINISTRATOR" }, { workstation: "approved" }, { passwordOnly: "true" }, { designated: "1" }]) {
      const result = await signIn(inside.baseUrl, email, password, extra, claims);
      assert.equal(result.status, 303);
      assert.equal(result.headers.get("location"), "/professional/factor");
      assert.ok(!result.headers.getSetCookie().some((c) => c.startsWith(sessionName + "=")));
    }
  }
  const granted = await signIn(inside.baseUrl, address("administrator"), f.adminPassword);
  assert.equal(granted.headers.get("location"), "/professional");
  const cookie = granted.headers.getSetCookie().find((c) => c.startsWith(sessionName + "=")).split(";")[0];
  const open = (origin, path, headers = {}) => fetch(origin + path, { headers: { Cookie: cookie, ...headers } });
  for (const path of ["/professional", "/professional/access/manage"]) {
    assert.equal((await open(inside.baseUrl, path)).status, 200);
    assert.equal((await open(outside.baseUrl, path, claims)).status, 403);
  }
  assert.equal((await signIn(outside.baseUrl, address("administrator"), f.adminPassword)).status, 403);
  assert.equal(await f.auth.readSession(cookie.split("=")[1]).then(Boolean), true);
});

it("makes the exception unavailable in production, database mode and normal database authentication", async (t) => {
  const f = await setup(t);
  const passwordOnlyAccount = passwordOnlyDemoAccounts({ administratorId: ids.accounts.administrator });
  const { consumeAttempt } = createDatabaseParticipantStore(async () => f.db);
  const store = createProfessionalDatabaseStore(async () => f.db, consumeAttempt);
  assert.throws(() => createProfessionalAuth(store, { key: randomBytes(32), passwordOnlyAccount }), /local fictional workstation/);
  const normal = createProfessionalAuth(store, { key: randomBytes(32), clock: () => new Date("2026-12-05T19:05:00Z") });
  const begun = await normal.start({ email: address("administrator"), password: f.adminPassword, ip: "database-mode" });
  assert.equal(begun.status, "ok");
  assert.equal(begun.passwordComplete, undefined);
  assert.ok((await normal.inspectChallenge(begun.token)).setupKey);
  assert.equal(await normal.readSession(f.admin.session), null);
  const again = await f.start(address("administrator"), f.adminPassword);
  for (const NODE_ENV of ["test", "production"]) {
    const config = testConfig({ NODE_ENV, CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://localhost/unused" });
    const server = await startTestServer({ professionalAuth: f.auth, professionalEnrollment: f.access, config, approvedDemoWorkstation: true });
    t.after(server.close);
    for (const path of ["/professional/sign-in", "/professional", "/professional/access/manage"]) {
      assert.equal((await fetch(server.baseUrl + path, { headers: { Cookie: "demo-enroll-steadroute-professional=" + again.token } })).status, 403);
    }
  }
  await assert.rejects(promisify(execFile)(process.execPath, ["scripts/professional-demo.js"], { cwd: PROJECT_ROOT,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? "", NODE_ENV: "production", DEMO_PROFESSIONAL_ADMIN_PASSWORD: phrase() } }),
  (error) => error.code !== 0 && /only in development/.test(error.stderr));
});
