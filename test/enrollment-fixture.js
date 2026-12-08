import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createEnrollmentDemo } from "../scripts/lib/professional-demo.js";
import { authenticatorCode } from "./professional-fixtures.js";
import { ids } from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { startTestServer } from "./helpers.js";
import { facilityChoiceKey } from "../src/services.js";
import { fixtureDatabase } from "./postgresql-harness.js";

export const phrase = () => randomBytes(18).toString("hex");
export const address = (name) => name + "@fictional-demo.example";
export const keyFor = (role) => role + "-" + ids.programs.canyon;
// The enrollment choice for a role at a seeded facility ("saguaro" or "mesquite"), keyed by the facility's ID.
export const facilityKey = (role, facility) => facilityChoiceKey(role, ids.facilities[facility]);
// The fictional enrollment demo on a new database: PGlite by default, a disposable PostgreSQL schema when
// STEADROUTE_TEST_ENGINE=postgresql (see test/postgresql-harness.js), or the factory a test passes in `database`.
export async function setup(t, { database = fixtureDatabase() } = {}) {
  let time = Date.parse("2026-12-05T19:00:00Z");
  const messages = [];
  const adminPassword = phrase();
  const operatorPassword = phrase();
  const demo = await createEnrollmentDemo({ adminPassword, operatorPassword, clock: () => new Date(time), deliver: (m) => messages.push(m), database });
  t.after(demo.close);
  const { professionalAuth: auth, professionalEnrollment: access, staffWorkspaces: staff, providerWorkspaces: provider, db } = demo;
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
  async function invite(session, email, choice, name = "Fictional professional") {
    const password = phrase();
    await access.enrollment({ session, email, choice, name, ip: "local" });
    const { token, id } = messages.at(-1);
    assert.equal(await submit(token, password), true);
    assert.equal((await start(email, password)).status, "invalid");
    return { password, id, email };
  }
  const approve = (session, id, extra = {}) => access.review({ session, id, decision: "approve", ...evidence, ...extra });
  async function onboard(session, email, choice, name) {
    const pending = await invite(session, email, choice, name);
    await approve(session, pending.id);
    return { ...pending, ...await login(email, pending.password) };
  }
  return { auth, access, staff, provider, db, demo, engine: demo.engine, admin, adminPassword, operatorPassword, messages, start, login, invite, approve, onboard, submit, evidence, now: () => new Date(time), advance: (n) => { time += n; } };
}

const COOKIE = "demo-enroll-steadroute-professional";
// The fictional enrollment demo behind an approved-workstation listener and an outside listener, with helpers
// that send a path or form exactly as a browser would. With `independent: true` (PostgreSQL only), `w.independent`
// is the same helper object whose approved-workstation listener and services (auth, access, staff, provider, db) use
// a second, independent database connection, so two requests can race on separate connections: pass it wherever a
// helper takes `w`.
export async function web(t, { database, independent = false } = {}) {
  const f = await setup(t, database ? { database } : undefined);
  const services = { professionalAuth: f.auth, professionalEnrollment: f.access, staffWorkspaces: f.staff, providerWorkspaces: f.provider };
  const inside = await startTestServer({ ...services, approvedDemoWorkstation: true });
  t.after(inside.close);
  const outside = await startTestServer(services);
  t.after(outside.close);
  const cookie = (token) => (token ? { Cookie: `${COOKIE}=${token}` } : {});
  let second = null;
  if (independent) {
    const other = await f.demo.connect();
    const server = await startTestServer({ professionalAuth: other.professionalAuth, professionalEnrollment: other.professionalEnrollment,
      staffWorkspaces: other.staffWorkspaces, providerWorkspaces: other.providerWorkspaces, approvedDemoWorkstation: true });
    t.after(server.close);
    second = { inside: server.baseUrl, db: other.db, auth: other.professionalAuth, access: other.professionalEnrollment, staff: other.staffWorkspaces, provider: other.providerWorkspaces };
  }
  const w = {
    ...f, inside: inside.baseUrl, outside: outside.baseUrl,
    get: (origin, path, token, headers = {}) => fetch(origin + path, { redirect: "manual", headers: { ...cookie(token), ...headers } }),
    post: (origin, path, token, body) => fetch(origin + path, { method: "POST", redirect: "manual", body: new URLSearchParams(body), headers: cookie(token) }),
    token: (action, id, session) => actionToken(`staff-${action}-${id}`, session),
    ptoken: (action, id, session) => actionToken(`provider-${action}-${id}`, session),
  };
  // Helpers given w.independent send requests (and service calls) over the second connection; their database reads
  // use that connection too.
  if (second) w.independent = { ...w, ...second };
  return w;
}
