import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { newToken } from "../src/auth/secrets.js";
import { StaffProblem } from "../src/staff/workspaces.js";
import { startTestServer, testConfig } from "./helpers.js";
import { address, facilityKey, keyFor, setup } from "./enrollment-fixture.js";

// Facility-scoped COIII and supervisor workspaces in the fictional enrollment demo (PRD sections 3, 5, 6).
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const COOKIE = "demo-enroll-steadroute-professional";
const ADMIN = ids.accounts.administrator;
const FIXTURE_GRANT = { status: "ACTIVE", grantedAt: new Date("2026-12-01T00:00:00Z"), grantSource: "ACCOUNT", grantedById: ADMIN, verificationReference: "Fictional test fixture" };

async function web(t) {
  const f = await setup(t);
  const services = { professionalAuth: f.auth, professionalEnrollment: f.access, staffWorkspaces: f.staff };
  const inside = await startTestServer({ ...services, approvedDemoWorkstation: true });
  t.after(inside.close);
  const outside = await startTestServer(services);
  t.after(outside.close);
  const cookie = (token) => (token ? { Cookie: `${COOKIE}=${token}` } : {});
  return {
    ...f, inside: inside.baseUrl, outside: outside.baseUrl,
    get: (origin, path, token, headers = {}) => fetch(origin + path, { redirect: "manual", headers: { ...cookie(token), ...headers } }),
    post: (origin, path, token, body) => fetch(origin + path, { method: "POST", redirect: "manual", body: new URLSearchParams(body), headers: cookie(token) }),
    token: (action, id, session) => actionToken(`staff-${action}-${id}`, session),
  };
}
const grantOf = (w, email, group) => w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: email }, permissionGroup: group } });
const reload = (w, id) => w.db.accessAssignment.findUnique({ where: { id } });
async function saguaroTeam(w) {
  const supervisor = await w.onboard(w.admin.session, address("sup.saguaro"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Saguaro Supervisor");
  const officer = await w.onboard(supervisor.session, address("officer.saguaro"), facilityKey("COIII", "saguaro"), "Fictional Saguaro Officer");
  return { supervisor, officer, grant: await grantOf(w, officer.email, "COIII") };
}
// A form submission exactly as the page would send it.
const suspension = (w, session, grant, extra = {}) => w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, session,
  { csrf: w.token("suspend", grant.id, session), reason: "Fictional: leave pending review", ...extra });
const restoration = (w, session, grant, extra = {}) => w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/restore`, session,
  { csrf: w.token("restore", grant.id, session), reason: "Fictional: authority checked", authority: "yes", ...extra });

it("sends an approved COIII to their own facility queue, marks the fictional examples and shows an honest empty queue", async (t) => {
  const w = await web(t);
  const { supervisor, officer } = await saguaroTeam(w);
  const home = await w.get(w.inside, "/professional", officer.session);
  assert.equal(home.status, 303);
  assert.equal(home.headers.get("location"), `/staff/queue/${SAGUARO}`);
  assert.equal((await w.get(w.inside, "/staff/queue", officer.session)).headers.get("location"), `/staff/queue/${SAGUARO}`);
  const queue = await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session);
  const html = await queue.text();
  assert.equal(queue.status, 200);
  assert.equal(queue.headers.get("cache-control"), "no-store");
  for (const text of ["Saguaro Demonstration Facility (fictional)", "Application review", "Demonstration example", "Fictional demonstration"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("Mesquite"));

  const mesquiteSupervisor = await w.onboard(w.admin.session, address("sup.mesquite"), facilityKey("SUPERVISOR", "mesquite"));
  const mesquiteOfficer = await w.onboard(mesquiteSupervisor.session, address("officer.mesquite"), facilityKey("COIII", "mesquite"));
  const empty = await (await w.get(w.inside, `/staff/queue/${MESQUITE}`, mesquiteOfficer.session)).text();
  assert.match(empty, /No work items for this facility yet/);
  assert.ok(!empty.includes("Application review"));

  // A supervisor gets a workspace list, not the COIII queue.
  const chooser = await (await w.get(w.inside, "/professional", supervisor.session)).text();
  assert.ok(chooser.includes(`/staff/coverage/${SAGUARO}`) && chooser.includes("/professional/access/manage"));
  assert.ok(!chooser.includes("/staff/queue/") && !chooser.includes(MESQUITE));
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, supervisor.session)).status, 403);
});

it("offers only the facilities where the account currently holds the role", async (t) => {
  const w = await web(t);
  const { officer, grant } = await saguaroTeam(w);
  const second = await w.db.accessAssignment.create({ data: { ...FIXTURE_GRANT, accountId: grant.accountId, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: MESQUITE } });
  const page = await (await w.get(w.inside, "/staff/queue", officer.session)).text();
  assert.ok(page.includes(`/staff/queue/${SAGUARO}`) && page.includes(`/staff/queue/${MESQUITE}`));
  await w.db.accessAssignment.update({ where: { id: second.id }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedById: ADMIN, suspensionReason: "Fictional fixture" } });
  assert.equal((await w.get(w.inside, "/staff/queue", officer.session)).headers.get("location"), `/staff/queue/${SAGUARO}`);
  assert.equal((await w.get(w.inside, `/staff/queue/${MESQUITE}`, officer.session)).status, 403);
});

it("denies another facility's URLs and changes, spoofed scope, other roles, foreign credentials and outside connections", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant } = await saguaroTeam(w);
  const mesquiteSupervisor = await w.onboard(w.admin.session, address("sup.mesquite"), facilityKey("SUPERVISOR", "mesquite"));
  const mesquiteOfficer = await w.onboard(mesquiteSupervisor.session, address("officer.mesquite"), facilityKey("COIII", "mesquite"));
  const mesquiteGrant = await grantOf(w, mesquiteOfficer.email, "COIII");
  const reviewer = await w.onboard(w.admin.session, address("reviewer.staff"), "DESIGNATED_REVIEWER");
  const manager = await w.onboard(reviewer.session, address("manager.staff"), keyFor("PROVIDER_MANAGER"));

  const denied = async (response) => { assert.equal(response.status, 403); assert.match(await response.text(), /isn't available/); };
  // Direct URLs.
  await denied(await w.get(w.inside, `/staff/queue/${MESQUITE}`, officer.session));
  await denied(await w.get(w.inside, `/staff/coverage/${MESQUITE}`, supervisor.session));
  await denied(await w.get(w.inside, `/staff/queue/${SAGUARO}`, mesquiteOfficer.session));
  await denied(await w.get(w.inside, `/staff/coverage/${SAGUARO}`, officer.session));
  await denied(await w.get(w.inside, "/staff/supervisors", supervisor.session));
  await denied(await w.get(w.inside, "/staff/supervisors", reviewer.session));
  await denied(await w.get(w.inside, `/staff/queue/not-a-facility`, officer.session));
  await denied(await w.get(w.inside, `/staff/queue/${newToken().slice(0, 8)}-0000-4000-8000-000000000000`, officer.session));
  // Provider credentials hold no facility role.
  for (const path of [`/staff/queue/${SAGUARO}`, `/staff/coverage/${SAGUARO}`, "/staff/supervisors"]) await denied(await w.get(w.inside, path, manager.session));
  // Mutations: wrong facility path, wrong role, own-facility path against another facility's assignment, spoofed fields.
  const attempts = [
    [supervisor, `/staff/coverage/${MESQUITE}/assignments/${mesquiteGrant.id}/suspend`, mesquiteGrant],
    [supervisor, `/staff/coverage/${SAGUARO}/assignments/${mesquiteGrant.id}/suspend`, mesquiteGrant],
    [mesquiteSupervisor, `/staff/coverage/${MESQUITE}/assignments/${grant.id}/suspend`, grant],
    [mesquiteSupervisor, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, grant],
    [officer, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, grant],
    [manager, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, grant],
    [reviewer, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, grant],
  ];
  for (const [actor, path, target] of attempts) {
    await denied(await w.post(w.inside, path, actor.session, { csrf: w.token("suspend", target.id, actor.session), reason: "Fictional: not allowed" }));
  }
  await denied(await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${mesquiteGrant.id}/suspend`, supervisor.session,
    { csrf: w.token("suspend", mesquiteGrant.id, supervisor.session), reason: "Fictional: spoof", facilityId: MESQUITE, role: "SUPERVISOR" }));
  const supervisorGrant = await grantOf(w, supervisor.email, "SUPERVISOR");
  await denied(await w.post(w.inside, `/staff/supervisors/assignments/${supervisorGrant.id}/suspend`, supervisor.session,
    { csrf: w.token("suspend", supervisorGrant.id, supervisor.session), reason: "Fictional: spoof", administrator: "true", role: "ADMINISTRATOR" }));
  await denied(await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${supervisorGrant.id}/suspend`, mesquiteSupervisor.session,
    { csrf: w.token("suspend", supervisorGrant.id, mesquiteSupervisor.session), reason: "Fictional: not a COIII" }));
  for (const target of [grant, mesquiteGrant, supervisorGrant]) assert.equal((await reload(w, target.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);
  // Foreign or forged credentials never open a workspace.
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, newToken())).headers.get("location"), "/professional");
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, undefined, { Cookie: `participant-steadroute-session=${newToken()}` })).headers.get("location"), "/professional");
  // The same valid sessions are refused from an outside connection, including changes with a correct form token.
  for (const [actor, path] of [[officer, `/staff/queue/${SAGUARO}`], [supervisor, `/staff/coverage/${SAGUARO}`], [w.admin, "/staff/supervisors"]]) {
    const refused = await w.get(w.outside, path, actor.session);
    assert.equal(refused.status, 403);
    assert.match(await refused.text(), /DOC workstation required/);
    assert.equal((await w.get(w.inside, path, actor.session)).status, 200);
  }
  const spoofed = { "X-Forwarded-For": "127.0.0.1", "X-Forwarded-Host": "localhost", "X-Workstation-Approved": "1" };
  assert.match(await (await w.get(w.outside, `/staff/queue/${SAGUARO}`, officer.session, spoofed)).text(), /DOC workstation required/);
  const outsidePost = await w.post(w.outside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, supervisor.session,
    { csrf: w.token("suspend", grant.id, supervisor.session), reason: "Fictional: outside" });
  assert.equal(outsidePost.status, 403);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
});

it("suspends during a live session, denies the next request, preserves unrelated assignments and restores only on explicit confirmation", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant } = await saguaroTeam(w);
  const other = await w.db.accessAssignment.create({ data: { ...FIXTURE_GRANT, accountId: grant.accountId, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: MESQUITE } });
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).status, 200);

  const done = await suspension(w, supervisor.session, grant);
  assert.equal(done.status, 200);
  assert.match(await done.text(), /Access suspended for Fictional Saguaro Officer/);
  const record = await reload(w, grant.id);
  assert.deepEqual([record.status, record.suspendedById, record.suspensionReason], ["SUSPENDED", supervisor.accountId ?? record.suspendedById, "Fictional: leave pending review"]);
  assert.equal(record.suspendedById, (await grantOf(w, supervisor.email, "SUPERVISOR")).accountId);
  assert.ok(record.suspendedAt);
  // The live session's next protected request is denied for that facility. The unrelated assignment still works.
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).status, 403);
  assert.equal((await w.get(w.inside, `/staff/queue/${MESQUITE}`, officer.session)).status, 200);
  assert.equal((await w.get(w.inside, "/professional", officer.session)).headers.get("location"), `/staff/queue/${MESQUITE}`);
  assert.equal((await reload(w, other.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignment.count({ where: { accountId: grant.accountId, status: "ACTIVE" } }), 2 - 1);

  // Suspending again is a quiet "changed" answer, not a second record.
  const again = await suspension(w, supervisor.session, grant);
  assert.equal(again.status, 409);
  assert.match(await again.text(), /This change was not made/);

  // Restoration needs a reason and the explicit authority confirmation.
  const noConfirm = await restoration(w, supervisor.session, grant, { authority: "" });
  assert.equal(noConfirm.status, 400);
  assert.match(await noConfirm.text(), /Confirm that you checked this person&#39;s current authority/);
  const noReason = await restoration(w, supervisor.session, grant, { reason: "   " });
  assert.equal(noReason.status, 400);
  const html = await noReason.text();
  assert.match(html, /Enter a reason/);
  assert.ok(html.includes("<details class=\"disclosure\" open>"));
  assert.equal((await reload(w, grant.id)).status, "SUSPENDED");
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).status, 403);

  const restored = await restoration(w, supervisor.session, grant);
  assert.equal(restored.status, 200);
  assert.match(await restored.text(), /does not reclaim it/);
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).status, 200);
  const current = await reload(w, grant.id);
  assert.deepEqual([current.status, current.suspendedAt, current.suspendedById, current.suspensionReason], ["ACTIVE", null, null, null]);

  const history = await w.db.accessAssignmentChange.findMany({ where: { assignmentId: grant.id }, orderBy: { occurredAt: "asc" } });
  assert.deepEqual(history.map((c) => [c.action, c.actorPermissionGroup, c.authorityConfirmed, c.actorId === current.suspendedById]), [
    ["SUSPENDED", "SUPERVISOR", false, false], ["RESTORED", "SUPERVISOR", true, false]]);
  assert.deepEqual(history.map((c) => c.reason), ["Fictional: leave pending review", "Fictional: authority checked"]);
  const page = await (await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).text();
  assert.ok(page.includes("Restored") && page.includes("Suspended") && page.includes("Fictional: leave pending review"));
  assert.ok(!page.includes("Mesquite"));
});

it("ends a COIII's only assignment immediately and requires a fresh sign-in after restoration", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant } = await saguaroTeam(w);
  assert.equal((await suspension(w, supervisor.session, grant)).status, 200);
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).headers.get("location"), "/professional");
  assert.equal((await w.get(w.inside, "/professional", officer.session)).status, 401);
  assert.equal((await w.start(officer.email, officer.password)).status, "invalid");
  assert.equal((await restoration(w, supervisor.session, grant)).status, 200);
  assert.equal((await w.start(officer.email, officer.password)).passwordComplete, true);
});

it("rejects self changes and supervisor changes by a supervisor, and lets an administrator manage supervisors", async (t) => {
  const w = await web(t);
  const { supervisor } = await saguaroTeam(w);
  const ownCoiii = await w.db.accessAssignment.create({ data: { ...FIXTURE_GRANT, accountId: (await grantOf(w, supervisor.email, "SUPERVISOR")).accountId, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: SAGUARO } });
  assert.equal((await suspension(w, supervisor.session, ownCoiii)).status, 403);
  await w.db.accessAssignment.update({ where: { id: ownCoiii.id }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedById: ADMIN, suspensionReason: "Fictional fixture" } });
  assert.equal((await restoration(w, supervisor.session, ownCoiii)).status, 403);
  assert.equal((await reload(w, ownCoiii.id)).status, "SUSPENDED");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);
  const colleague = await w.onboard(w.admin.session, address("sup.second"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Second Supervisor");
  const colleagueGrant = await grantOf(w, colleague.email, "SUPERVISOR");
  assert.equal((await suspension(w, supervisor.session, colleagueGrant)).status, 403);

  // The administrator suspends the supervisor; the supervisor's next request is denied and they cannot restore themselves.
  const supervisorGrant = await grantOf(w, supervisor.email, "SUPERVISOR");
  const page = await (await w.get(w.inside, "/staff/supervisors", w.admin.session)).text();
  assert.ok(page.includes("Fictional Saguaro Supervisor") && page.includes("Fictional Supervisor, Mesquite"));
  const post = (action, extra = {}) => w.post(w.inside, `/staff/supervisors/assignments/${supervisorGrant.id}/${action}`, w.admin.session,
    { csrf: w.token(action, supervisorGrant.id, w.admin.session), reason: "Fictional: security review", ...extra });
  assert.equal((await post("suspend")).status, 200);
  assert.equal((await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).status, 303);
  assert.equal((await restoration(w, supervisor.session, supervisorGrant)).status, 401);
  assert.equal((await post("restore")).status, 400);
  assert.equal((await post("restore", { authority: "yes" })).status, 200);
  assert.equal((await w.start(supervisor.email, supervisor.password)).passwordComplete, true);
  const [first, second] = await w.db.accessAssignmentChange.findMany({ where: { assignmentId: supervisorGrant.id }, orderBy: { occurredAt: "asc" } });
  assert.deepEqual([first.actorPermissionGroup, first.action, second.action, second.authorityConfirmed], ["ADMINISTRATOR", "SUSPENDED", "RESTORED", true]);

  // The independent operator is also an administrator and keeps MFA.
  const operator = await w.login(address("operator"), w.operatorPassword);
  assert.ok(operator.key);
  assert.equal((await w.get(w.inside, "/staff/supervisors", operator.session)).status, 200);
});

it("applies a change only through the facility page that owns the assignment, even for a supervisor of both facilities", async (t) => {
  const w = await web(t);
  const { supervisor, grant } = await saguaroTeam(w);
  await w.db.accessAssignment.create({ data: { ...FIXTURE_GRANT, accountId: (await grantOf(w, supervisor.email, "SUPERVISOR")).accountId, permissionGroup: "SUPERVISOR", scopeType: "FACILITY", facilityId: MESQUITE } });
  const both = await (await w.get(w.inside, "/staff/coverage", supervisor.session)).text();
  assert.ok(both.includes(`/staff/coverage/${SAGUARO}`) && both.includes(`/staff/coverage/${MESQUITE}`));
  const wrongPage = await w.post(w.inside, `/staff/coverage/${MESQUITE}/assignments/${grant.id}/suspend`, supervisor.session,
    { csrf: w.token("suspend", grant.id, supervisor.session), reason: "Fictional: wrong facility page" });
  assert.equal(wrongPage.status, 403);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  assert.equal((await suspension(w, supervisor.session, grant)).status, 200);
  assert.equal((await reload(w, grant.id)).status, "SUSPENDED");
});

it("rechecks effective dates, account, facility and agency status and the sign-in method on every request", async (t) => {
  const w = await web(t);
  const { officer, grant } = await saguaroTeam(w);
  const second = await w.db.accessAssignment.create({ data: { ...FIXTURE_GRANT, accountId: grant.accountId, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: MESQUITE } });
  const open = async (facility) => (await w.get(w.inside, `/staff/queue/${facility}`, officer.session)).status;
  assert.deepEqual([await open(SAGUARO), await open(MESQUITE)], [200, 200]);
  const check = async (label, change, undo, facility, other) => {
    await change();
    assert.deepEqual([await open(facility), await open(other)], [403, 200], label);
    await undo();
    assert.equal(await open(facility), 200, `${label} restored`);
  };
  await check("expired assignment", () => w.db.accessAssignment.update({ where: { id: grant.id }, data: { effectiveUntil: new Date("2026-12-05T18:00:00Z") } }),
    () => w.db.accessAssignment.update({ where: { id: grant.id }, data: { effectiveUntil: null } }), SAGUARO, MESQUITE);
  await check("assignment not yet effective", () => w.db.accessAssignment.update({ where: { id: grant.id }, data: { effectiveFrom: new Date("2026-12-06T00:00:00Z") } }),
    () => w.db.accessAssignment.update({ where: { id: grant.id }, data: { effectiveFrom: null } }), SAGUARO, MESQUITE);
  await check("inactive facility", () => w.db.facility.update({ where: { id: SAGUARO }, data: { status: "INACTIVE" } }),
    () => w.db.facility.update({ where: { id: SAGUARO }, data: { status: "ACTIVE" } }), SAGUARO, MESQUITE);
  await check("revoked assignment", () => w.db.accessAssignment.update({ where: { id: second.id }, data: { status: "REVOKED", revokedAt: new Date(), revokedById: ADMIN, revocationReason: "Fictional fixture" } }),
    () => w.db.accessAssignment.update({ where: { id: second.id }, data: { status: "ACTIVE", revokedAt: null, revokedById: null, revocationReason: null } }), MESQUITE, SAGUARO);
  // Agency and account status end the whole session.
  await w.db.agency.update({ where: { id: ids.agency }, data: { status: "INACTIVE" } });
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).status, 303);
  await w.db.agency.update({ where: { id: ids.agency }, data: { status: "ACTIVE" } });
  assert.equal(await open(SAGUARO), 303);
  assert.equal((await w.start(officer.email, officer.password)).passwordComplete, true);
  const fresh = (await w.start(officer.email, officer.password)).token;
  await w.db.account.update({ where: { id: grant.accountId }, data: { status: "SUSPENDED" } });
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, fresh)).status, 303);
  await w.db.account.update({ where: { id: grant.accountId }, data: { status: "ACTIVE" } });
  // A COIII who also holds a role that needs MFA no longer qualifies for the password-only exception.
  const live = (await w.start(officer.email, officer.password)).token;
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, live)).status, 200);
  await w.db.accessAssignment.create({ data: { ...FIXTURE_GRANT, accountId: grant.accountId, permissionGroup: "DESIGNATED_REVIEWER", scopeType: "PLATFORM", grantedById: ids.accounts.supervisorSaguaro } });
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, live)).status, 303);
  assert.equal((await w.start(officer.email, officer.password)).passwordComplete, undefined);
});

it("handles an expired session on reads and changes and protects every form", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant } = await saguaroTeam(w);
  const path = `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`;
  const body = { csrf: w.token("suspend", grant.id, supervisor.session), reason: "Fictional: form check" };
  for (const bad of [
    { ...body, csrf: "" }, { reason: body.reason }, { ...body, csrf: w.token("restore", grant.id, supervisor.session) },
    { ...body, csrf: w.token("suspend", grant.id, officer.session) }, { ...body, csrf: w.token("suspend", ids.accounts.coiiiSaguaro, supervisor.session) },
  ]) assert.equal((await w.post(w.inside, path, supervisor.session, bad)).status, 403);
  assert.equal((await w.get(w.inside, path, supervisor.session)).status, 403);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  assert.equal((await w.post(w.inside, path, undefined, body)).status, 401);

  w.advance(16 * 60_000);
  assert.equal((await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).headers.get("location"), "/professional");
  const ended = await w.post(w.inside, path, supervisor.session, body);
  assert.equal(ended.status, 401);
  assert.match(await ended.text(), /Your session ended/);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);
});

it("serializes duplicate and competing changes so exactly one wins", async (t) => {
  const w = await web(t);
  const { supervisor, grant } = await saguaroTeam(w);
  const call = (action) => w.staff.change({ token: supervisor.session, scope: { facilityId: SAGUARO }, assignmentId: grant.id, action,
    reason: "Fictional: race", authorityConfirmed: action === "restore" });
  const settle = (results) => results.map((r) => (r.status === "fulfilled" ? "ok" : r.reason.kind)).sort();
  assert.deepEqual(settle(await Promise.allSettled([call("suspend"), call("suspend"), call("suspend")])), ["changed", "changed", "ok"]);
  assert.equal(await w.db.accessAssignmentChange.count({ where: { assignmentId: grant.id } }), 1);
  assert.deepEqual(settle(await Promise.allSettled([call("restore"), call("restore")])), ["changed", "ok"]);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  // A suspension racing a restoration of an active assignment: the result matches one serial order and
  // every recorded change corresponds to a change that actually happened.
  const raced = settle(await Promise.allSettled([call("suspend"), call("restore")])).join();
  assert.ok(["ok,ok", "changed,ok"].includes(raced), raced);
  assert.equal((await reload(w, grant.id)).status, raced === "ok,ok" ? "ACTIVE" : "SUSPENDED");
  assert.equal(await w.db.accessAssignmentChange.count({ where: { assignmentId: grant.id } }), raced === "ok,ok" ? 4 : 3);
  if (raced === "ok,ok") assert.equal((await w.db.accessAssignmentChange.findMany({ where: { assignmentId: grant.id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] })).at(-1).action, "RESTORED");
  else await w.db.accessAssignment.update({ where: { id: grant.id }, data: { status: "SUSPENDED" } });
  await assert.rejects(w.staff.change({ token: supervisor.session, scope: { facilityId: SAGUARO }, assignmentId: grant.id, action: "restore", reason: "x" }), (e) => e instanceof StaffProblem && e.kind === "invalid");
});

it("keeps applicant content, drafts, messages, attachments and oversight records outside supervisor and administrator workspaces", async (t) => {
  const w = await web(t);
  const { supervisor } = await saguaroTeam(w);
  for (const actor of [supervisor, w.admin]) {
    for (const path of ["/staff/applications", "/staff/drafts/1", "/staff/messages", "/staff/attachments/1", "/staff/participants", "/staff/access-log", "/staff/applications/" + SAGUARO]) {
      assert.equal((await w.get(w.inside, path, actor.session)).status, 403, path);
    }
  }
  const pages = [await (await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).text(), await (await w.get(w.inside, "/staff/supervisors", w.admin.session)).text()];
  for (const page of pages) for (const hidden of ["000417A", "0090215", "A0007733", "Participant A", "Participant B", "DOC number"]) assert.ok(!page.includes(hidden), hidden);
  assert.ok(pages[0].includes("does not grant access to applications, drafts, messages or attachments"));
});

it("keeps the facility workspaces closed in production and database configurations", async (t) => {
  const w = await web(t);
  const { supervisor, officer } = await saguaroTeam(w);
  for (const NODE_ENV of ["test", "production"]) {
    const config = testConfig({ NODE_ENV, CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://localhost/unused" });
    const server = await startTestServer({ professionalAuth: w.auth, professionalEnrollment: w.access, staffWorkspaces: w.staff, config, approvedDemoWorkstation: true });
    t.after(server.close);
    for (const [path, actor] of [[`/staff/queue/${SAGUARO}`, officer], [`/staff/coverage/${SAGUARO}`, supervisor], ["/staff/supervisors", w.admin]]) {
      assert.equal((await w.get(server.baseUrl, path, actor.session)).status, 403);
    }
  }
});
