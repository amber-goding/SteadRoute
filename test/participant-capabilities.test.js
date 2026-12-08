import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { newToken } from "../src/auth/secrets.js";
import { loadSubmissionPermissions } from "../src/capabilities/effective.js";
import { StaffProblem } from "../src/staff/workspaces.js";
import { startTestServer, testConfig } from "./helpers.js";
import { address, facilityKey, keyFor, web } from "./enrollment-fixture.js";

// Participant inquiry and application permission management in the fictional enrollment demo
// (PRD sections 3, 6, 12 and 17). The demo sets Saguaro's facility inquiries ON and applications OFF, and
// Mesquite's both ON. Participant A (Saguaro) starts with inquiries ON; B (Mesquite) with both OFF and an
// untouched record; C (Saguaro) has a pending account and no record.
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const A = ids.accounts.participantA;
const B = ids.accounts.participantB;
const C = ids.accounts.participantC;
const ADMIN = ids.accounts.administrator;
const REASON = "Fictional: reviewed with the participant";

const grantOf = (w, email, group) => w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: email }, permissionGroup: group } });
const profileOf = (w, accountId) => w.db.participantProfile.findUnique({ where: { accountId } });
const recordOf = (w, profile, facilityId = SAGUARO) => w.db.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: profile.id, facilityId } } });
const historyOf = (w, capabilityId) => w.db.participantCapabilityChange.findMany({ where: { capabilityId }, orderBy: { revision: "asc" } });
const state = (record) => record && [record.inquiriesEnabled, record.applicationsEnabled, record.revision];

const delegate = (w, session, grant, extra = {}, facility = SAGUARO) => w.post(w.inside, `/staff/coverage/${facility}/assignments/${grant.id}/delegate`, session,
  { csrf: w.token("delegate", grant.id, session), reason: "Fictional: completed permission training", ...extra });
const revokeDelegation = (w, session, grant, extra = {}, facility = SAGUARO) => w.post(w.inside, `/staff/coverage/${facility}/assignments/${grant.id}/revoke-delegation`, session,
  { csrf: w.token("revoke-delegation", grant.id, session), reason: "Fictional: no longer needed", ...extra });
const setPermission = (w, session, profile, kind, set, revision, extra = {}, facility = SAGUARO) => w.post(w.inside, `/staff/capabilities/${facility}/participants/${profile.id}/${kind}`, session,
  { csrf: w.token(kind, profile.id, session), set, revision: String(revision), reason: REASON, ...extra });
const lookup = (w, session, q, extra = {}, facility = SAGUARO) => w.post(w.inside, `/staff/capabilities/${facility}/lookup`, session,
  { csrf: w.token("lookup", facility, session), q, ...extra });
const pageOf = (w, session, profile, facility = SAGUARO) => w.get(w.inside, `/staff/capabilities/${facility}/participants/${profile.id}`, session);
const section = (html, kind) => html.slice(html.indexOf(`id="permission-${kind}"`), html.indexOf("</section>", html.indexOf(`id="permission-${kind}"`)));

async function team(w, { delegated = true } = {}) {
  const supervisor = await w.onboard(w.admin.session, address("sup.saguaro"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Saguaro Supervisor");
  const officer = await w.onboard(supervisor.session, address("officer.saguaro"), facilityKey("COIII", "saguaro"), "Fictional Saguaro Officer");
  const grant = await grantOf(w, officer.email, "COIII");
  if (delegated) assert.equal((await delegate(w, supervisor.session, grant)).status, 200);
  return { supervisor, officer, grant, profile: await profileOf(w, A) };
}
async function mesquiteTeam(w) {
  const supervisor = await w.onboard(w.admin.session, address("sup.mesquite"), facilityKey("SUPERVISOR", "mesquite"), "Fictional Mesquite Supervisor");
  const officer = await w.onboard(supervisor.session, address("officer.mesquite"), facilityKey("COIII", "mesquite"), "Fictional Mesquite Officer");
  const grant = await grantOf(w, officer.email, "COIII");
  assert.equal((await delegate(w, supervisor.session, grant, {}, MESQUITE)).status, 200);
  return { supervisor, officer, grant };
}

it("lets a supervisor delegate to an in-scope COIII, who then changes inquiry and application permissions independently", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant, profile } = await team(w, { delegated: false });
  const seeded = await recordOf(w, profile);
  assert.deepEqual(state(seeded), [true, false, 1]);

  // Before delegation the COIII assignment alone opens nothing here, and the COIII still goes straight to the queue.
  assert.equal((await w.get(w.inside, `/staff/capabilities/${SAGUARO}`, officer.session)).status, 403);
  assert.equal((await w.get(w.inside, "/staff/capabilities", officer.session)).status, 403);
  assert.equal((await w.get(w.inside, "/professional", officer.session)).headers.get("location"), `/staff/queue/${SAGUARO}`);
  assert.ok(!(await (await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).text()).includes("/staff/capabilities/"));

  // The supervisor authorizes with a reason; the coverage page shows who, when and why.
  const noReason = await delegate(w, supervisor.session, grant, { reason: "  " });
  assert.equal(noReason.status, 400);
  const invalid = await noReason.text();
  assert.match(invalid, /Enter a reason/);
  assert.ok(invalid.includes('<details class="disclosure" open>'));
  assert.equal(await w.db.capabilityDelegation.count(), 0);
  const done = await delegate(w, supervisor.session, grant);
  assert.equal(done.status, 200);
  const coverage = await done.text();
  assert.match(coverage, /Fictional Saguaro Officer can now manage participant inquiry and application permissions/);
  assert.match(coverage, /not review authority/);
  assert.match(coverage, /Authorized to manage participant permissions/);
  assert.match(coverage, /Authorized .* by Fictional Saguaro Supervisor\. Reason: Fictional: completed permission training/);
  const delegation = await w.db.capabilityDelegation.findFirst();
  assert.deepEqual([delegation.assignmentId, delegation.facilityId, delegation.accountId, delegation.delegatedById, delegation.delegationReason, delegation.revokedAt],
    [grant.id, SAGUARO, grant.accountId, (await grantOf(w, supervisor.email, "SUPERVISOR")).accountId, "Fictional: completed permission training", null]);
  // The delegation does not touch the assignment, add an assignment or change any permission group.
  assert.equal((await w.db.accessAssignment.findUnique({ where: { id: grant.id } })).status, "ACTIVE");
  assert.deepEqual((await w.db.accessAssignment.findMany({ where: { accountId: grant.accountId } })).map((row) => row.permissionGroup), ["COIII"]);

  // The delegated COIII now has the workspace in their list and a link from the queue.
  const home = await w.get(w.inside, "/professional", officer.session);
  assert.equal(home.status, 200);
  const chooser = await home.text();
  assert.ok(chooser.includes(`/staff/capabilities/${SAGUARO}`) && chooser.includes(`/staff/queue/${SAGUARO}`));
  assert.ok((await (await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).text()).includes(`/staff/capabilities/${SAGUARO}`));
  assert.equal((await w.get(w.inside, "/staff/capabilities", officer.session)).headers.get("location"), `/staff/capabilities/${SAGUARO}`);

  // Lookup is limited to this facility and to the routine fields.
  const found = await lookup(w, officer.session, "participant");
  assert.equal(found.status, 200);
  const results = await found.text();
  assert.ok(results.includes("Fictional Participant A") && results.includes("000417A") && results.includes("Fictional COIII, Saguaro"));
  assert.ok(results.includes("Fictional Participant C") && results.includes("A0007733"));
  assert.ok(!results.includes("Fictional Participant B") && !results.includes("0090215") && !results.includes("Mesquite"));
  for (const hidden of ["Alex", "2027-03", "release date", "@fictional", "000417A@", "preferred"]) assert.ok(!results.toLowerCase().includes(hidden.toLowerCase()), hidden);
  assert.match(await (await lookup(w, officer.session, "000417a")).text(), /Fictional Participant A/);
  assert.match(await (await lookup(w, officer.session, "0090215")).text(), /No participant at this facility matches/);
  assert.match(await (await lookup(w, officer.session, "00041")).text(), /No participant at this facility matches/);
  const tooShort = await lookup(w, officer.session, "A");
  assert.equal(tooShort.status, 400);
  assert.match(await tooShort.text(), /Enter at least 2 characters/);
  assert.equal((await lookup(w, officer.session, "x".repeat(65))).status, 400);

  // Participant page: inquiries and applications are shown separately with the facility settings and effect.
  const page = await (await pageOf(w, officer.session, profile)).text();
  const inquiries = section(page, "inquiries");
  const applications = section(page, "applications");
  assert.match(inquiries, /This participant's permission<\/dt>\s*<dd><span class="status">On/);
  assert.match(inquiries, /Facility setting<\/dt>\s*<dd><span class="status">On/);
  assert.match(inquiries, /<strong>Available<\/strong>/);
  assert.match(applications, /This participant's permission<\/dt>\s*<dd><span class="status status--suspended">Off/);
  assert.match(applications, /Facility setting<\/dt>\s*<dd><span class="status status--suspended">Off/);
  assert.match(applications, /<strong>Not available<\/strong>[\s\S]*The facility setting is off/);
  assert.match(page, /Turning a permission on is not consent/);
  assert.match(page, /DOC number 000417A/);

  // Turning applications on is saved but cannot beat the disabled facility setting; inquiries are untouched.
  const on = await setPermission(w, officer.session, profile, "applications", "on", 1);
  assert.equal(on.status, 200);
  const onHtml = await on.text();
  assert.match(onHtml, /New applications turned on for Fictional Participant A\. It is saved, but new applications are still not available: The facility setting is off/);
  assert.match(section(onHtml, "applications"), /This participant's permission<\/dt>\s*<dd><span class="status">On[\s\S]*<strong>Not available<\/strong>[\s\S]*cannot override the facility setting/);
  assert.deepEqual(state(await recordOf(w, profile)), [true, true, 2]);
  // Turning inquiries off leaves applications on.
  const off = await setPermission(w, officer.session, profile, "inquiries", "off", 2);
  assert.equal(off.status, 200);
  assert.match(await off.text(), /New inquiries turned off for Fictional Participant A\. Drafts and any permitted existing responses or withdrawal are not affected/);
  const record = await recordOf(w, profile);
  assert.deepEqual(state(record), [false, true, 3]);
  assert.equal(record.lastChangedById, grant.accountId);
  assert.equal(record.id, seeded.id);

  // The record, its history and the recorded values agree: actor, time, reason, before and after.
  const history = await historyOf(w, record.id);
  assert.deepEqual(history.map((h) => [h.revision, h.previousInquiriesEnabled, h.previousApplicationsEnabled, h.inquiriesEnabled, h.applicationsEnabled]),
    [[1, false, false, true, false], [2, true, false, true, true], [3, true, true, false, true]]);
  assert.deepEqual(history.slice(1).map((h) => [h.changedById, h.reason]), [[grant.accountId, REASON], [grant.accountId, REASON]]);
  assert.equal(history[0].changedById, ids.accounts.coiiiSaguaro);
  assert.deepEqual(history.map((h) => +h.changedAt), history.map((h) => +h.changedAt).sort((a, b) => a - b));
  assert.equal(+record.lastChangedAt, +history[2].changedAt);
  const refreshed = await (await pageOf(w, officer.session, profile)).text();
  assert.match(refreshed, /Fictional Saguaro Officer ·[\s\S]*New inquiries: On to Off[\s\S]*Reason: Fictional: reviewed with the participant/);
  assert.match(refreshed, /New applications: Off to On/);
  // Delegation attributed to the supervisor never appears as a permission change by the COIII's supervisor.
  assert.equal(await w.db.participantCapabilityChange.count({ where: { changedById: delegation.delegatedById } }), 0);

  // Missing records default to disabled; the first change creates the current-facility record at revision 1.
  await w.db.account.update({ where: { id: C }, data: { status: "ACTIVE", activatedAt: new Date("2026-12-01T00:00:00Z") } });
  const pending = await profileOf(w, C);
  assert.equal(await recordOf(w, pending), null);
  const missing = section(await (await pageOf(w, officer.session, pending)).text(), "inquiries");
  assert.match(missing, /Off<\/span> · nothing set at this facility yet/);
  assert.match(missing, /No permission has been set at this facility yet/);
  assert.equal((await setPermission(w, officer.session, pending, "inquiries", "off", 0)).status, 409);
  assert.equal(await recordOf(w, pending), null);
  assert.equal((await setPermission(w, officer.session, pending, "inquiries", "on", 0)).status, 200);
  const created = await recordOf(w, pending);
  assert.deepEqual([state(created), created.applicationsEnabled, created.lastChangedById], [[true, false, 1], false, grant.accountId]);
  assert.deepEqual((await historyOf(w, created.id)).map((h) => [h.revision, h.previousInquiriesEnabled, h.previousApplicationsEnabled, h.inquiriesEnabled, h.applicationsEnabled]), [[1, false, false, true, false]]);
});

it("will not turn a permission on for a participant whose account is not active, and still lets staff turn one off", async (t) => {
  const w = await web(t);
  const { officer } = await team(w);
  const pending = await profileOf(w, C);
  const refused = await setPermission(w, officer.session, pending, "inquiries", "on", 0);
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /account is not active, so new submissions can&#39;t be turned on/);
  assert.equal(await recordOf(w, pending), null);
  // A suspended participant with an enabled record can always be turned off.
  const profile = await profileOf(w, A);
  await w.db.account.update({ where: { id: A }, data: { status: "SUSPENDED" } });
  assert.match(await (await pageOf(w, officer.session, profile)).text(), /Account suspended/);
  assert.equal((await setPermission(w, officer.session, profile, "inquiries", "off", 1)).status, 200);
  assert.deepEqual(state(await recordOf(w, profile)), [false, false, 2]);
  assert.equal((await setPermission(w, officer.session, profile, "applications", "on", 2)).status, 400);
  assert.deepEqual(state(await recordOf(w, profile)), [false, false, 2]);
});

it("refuses undelegated COIIIs, supervisors, administrators, other facilities, providers, participants, forged credentials and outside connections, including direct requests", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant, profile } = await team(w, { delegated: false });
  const { officer: mesquiteOfficer } = await mesquiteTeam(w);
  const reviewer = await w.onboard(w.admin.session, address("reviewer.staff"), "DESIGNATED_REVIEWER");
  const manager = await w.onboard(reviewer.session, address("manager.staff"), keyFor("PROVIDER_MANAGER"));
  const before = { records: await w.db.participantCapability.findMany({ orderBy: { id: "asc" } }), changes: await w.db.participantCapabilityChange.count() };
  const denied = async (response) => { assert.equal(response.status, 403); assert.match(await response.text(), /isn't available/); };

  const attempts = async (actor, facility = SAGUARO) => {
    await denied(await w.get(w.inside, `/staff/capabilities/${facility}`, actor.session));
    await denied(await w.get(w.inside, `/staff/capabilities/${facility}/participants/${profile.id}`, actor.session));
    await denied(await lookup(w, actor.session, "participant", {}, facility));
    for (const kind of ["inquiries", "applications"]) await denied(await setPermission(w, actor.session, profile, kind, "on", 1, {}, facility));
  };
  // The COIII assignment alone, a supervisor, an administrator, the independent operator and provider or reviewer credentials.
  for (const actor of [officer, supervisor, w.admin, reviewer, manager]) await attempts(actor);
  const operator = await w.login(address("operator"), w.operatorPassword);
  await attempts(operator);
  // A delegated COIII at another facility has no authority over this facility's participant, by either URL.
  await attempts(mesquiteOfficer);
  await denied(await pageOf(w, mesquiteOfficer.session, profile, MESQUITE));
  await denied(await setPermission(w, mesquiteOfficer.session, profile, "inquiries", "off", 1, {}, MESQUITE));
  // Malformed and unknown identifiers.
  await denied(await w.get(w.inside, "/staff/capabilities/not-a-facility", officer.session));
  await denied(await w.get(w.inside, `/staff/capabilities/${newToken().slice(0, 8)}-0000-4000-8000-000000000000`, officer.session));

  // After delegation the same COIII works, and a supervisor still does not.
  assert.equal((await delegate(w, supervisor.session, grant)).status, 200);
  assert.equal((await pageOf(w, officer.session, profile)).status, 200);
  await attempts(supervisor);
  // The delegated COIII cannot reach another facility's participant, nor reuse the Saguaro URL for one.
  const mesquiteProfile = await profileOf(w, B);
  await denied(await pageOf(w, officer.session, mesquiteProfile));
  await denied(await pageOf(w, officer.session, mesquiteProfile, MESQUITE));
  await denied(await setPermission(w, officer.session, mesquiteProfile, "inquiries", "on", 0));
  await denied(await setPermission(w, officer.session, mesquiteProfile, "inquiries", "on", 0, {}, MESQUITE));
  await denied(await w.get(w.inside, `/staff/capabilities/${SAGUARO}/participants/${newToken().slice(0, 8)}-0000-4000-8000-000000000000`, officer.session));
  assert.ok(!(await (await lookup(w, officer.session, "Participant B")).text()).includes("Fictional Participant B"));
  // A delegated COIII cannot delegate, suspend or otherwise use supervisor controls.
  await denied(await delegate(w, officer.session, grant));
  await denied(await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, officer.session,
    { csrf: w.token("suspend", grant.id, officer.session), reason: "Fictional: not allowed" }));
  assert.equal((await w.get(w.inside, `/staff/coverage/${SAGUARO}`, officer.session)).status, 403);

  // Participant, forged and absent credentials never open the workspace.
  assert.equal((await w.get(w.inside, `/staff/capabilities/${SAGUARO}`, newToken())).headers.get("location"), "/professional");
  assert.equal((await w.get(w.inside, `/staff/capabilities/${SAGUARO}`, undefined, { Cookie: `participant-steadroute-session=${newToken()}` })).headers.get("location"), "/professional");
  assert.equal((await w.get(w.inside, `/staff/capabilities/${SAGUARO}`)).headers.get("location"), "/professional");
  assert.equal((await w.post(w.inside, `/staff/capabilities/${SAGUARO}/participants/${profile.id}/inquiries`, undefined, { csrf: "x", set: "off", revision: "1", reason: REASON })).status, 401);

  // The same valid sessions are refused from an outside connection, even with a correct form token.
  const outside = async (path, session) => { const r = await w.get(w.outside, path, session); assert.equal(r.status, 403); assert.match(await r.text(), /DOC workstation required/); };
  await outside(`/staff/capabilities/${SAGUARO}`, officer.session);
  await outside(`/staff/capabilities/${SAGUARO}/participants/${profile.id}`, officer.session);
  const spoofed = { "X-Forwarded-For": "127.0.0.1", "X-Forwarded-Host": "localhost", "X-Workstation-Approved": "1" };
  assert.match(await (await w.get(w.outside, `/staff/capabilities/${SAGUARO}`, officer.session, spoofed)).text(), /DOC workstation required/);
  for (const post of [
    w.post(w.outside, `/staff/capabilities/${SAGUARO}/participants/${profile.id}/inquiries`, officer.session, { csrf: w.token("inquiries", profile.id, officer.session), set: "off", revision: "1", reason: REASON }),
    w.post(w.outside, `/staff/capabilities/${SAGUARO}/lookup`, officer.session, { csrf: w.token("lookup", SAGUARO, officer.session), q: "participant" }),
    w.post(w.outside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/revoke-delegation`, supervisor.session, { csrf: w.token("revoke-delegation", grant.id, supervisor.session), reason: REASON }),
  ]) assert.equal((await post).status, 403);
  assert.equal((await w.db.capabilityDelegation.findFirst()).revokedAt, null);

  // Nothing above changed a record, history or the outcome of the one valid page load.
  assert.deepEqual(await w.db.participantCapability.findMany({ orderBy: { id: "asc" } }), before.records);
  assert.equal(await w.db.participantCapabilityChange.count(), before.changes);
});

it("protects every form: tokens are per action, participant and session, and a GET never changes anything", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant, profile } = await team(w);
  const second = await w.onboard(supervisor.session, address("officer.second"), facilityKey("COIII", "saguaro"), "Fictional Second Officer");
  const path = `/staff/capabilities/${SAGUARO}/participants/${profile.id}/applications`;
  const body = { csrf: w.token("applications", profile.id, officer.session), set: "on", revision: "1", reason: REASON };
  const other = await profileOf(w, C);
  for (const bad of [
    { ...body, csrf: "" }, { set: "on", revision: "1", reason: REASON },
    { ...body, csrf: w.token("inquiries", profile.id, officer.session) }, { ...body, csrf: w.token("applications", other.id, officer.session) },
    { ...body, csrf: w.token("applications", profile.id, second.session) }, { ...body, csrf: w.token("applications", profile.id, supervisor.session) },
    { ...body, csrf: w.token("lookup", SAGUARO, officer.session) },
  ]) assert.equal((await w.post(w.inside, path, officer.session, bad)).status, 403);
  assert.equal((await w.get(w.inside, path, officer.session)).status, 403);
  assert.equal((await w.post(w.inside, `/staff/capabilities/${SAGUARO}/lookup`, officer.session, { csrf: w.token("lookup", MESQUITE, officer.session), q: "participant" })).status, 403);
  assert.equal((await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/revoke-delegation`, supervisor.session,
    { csrf: w.token("delegate", grant.id, supervisor.session), reason: REASON })).status, 403);
  assert.equal((await w.post(w.inside, `/staff/capabilities/${SAGUARO}/participants/${profile.id}/mood`, officer.session, body)).status, 403);
  // Extra fields (a spoofed facility, participant, kind or role) are refused outright, and an unknown value is denied.
  const extras = { ...body, facilityId: MESQUITE, participant: other.id, kind: "inquiries", role: "SUPERVISOR" };
  assert.equal((await w.post(w.inside, path, officer.session, extras)).status, 413);
  assert.equal((await w.post(w.inside, path, officer.session, { ...body, set: "maybe" })).status, 403);
  assert.equal((await w.post(w.inside, path, officer.session, { ...body, facilityId: MESQUITE })).status, 413);
  assert.deepEqual(state(await recordOf(w, profile)), [true, false, 1]);
  assert.equal(await recordOf(w, other), null);
  assert.equal(await w.db.participantCapabilityChange.count(), 1);
  assert.equal((await w.post(w.inside, path, officer.session, body)).status, 200);
});

it("takes effect on the next action when a delegation is revoked or the COIII assignment is suspended in a live session", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant, profile } = await team(w);
  assert.equal((await setPermission(w, officer.session, profile, "applications", "on", 1)).status, 200);

  // The supervisor revokes with a reason. The page that was open still renders its form, but nothing is accepted.
  const noReason = await revokeDelegation(w, supervisor.session, grant, { reason: "" });
  assert.equal(noReason.status, 400);
  assert.equal((await w.db.capabilityDelegation.findFirst()).revokedAt, null);
  const revoked = await revokeDelegation(w, supervisor.session, grant);
  assert.equal(revoked.status, 200);
  assert.match(await revoked.text(), /can no longer manage participant inquiry and application permissions\. Permissions already set for participants are unchanged/);
  const row = await w.db.capabilityDelegation.findFirst();
  assert.deepEqual([row.revokedById, row.revocationReason, row.delegationReason], [(await grantOf(w, supervisor.email, "SUPERVISOR")).accountId, "Fictional: no longer needed", "Fictional: completed permission training"]);
  assert.ok(row.revokedAt >= row.delegatedAt);
  for (const response of [await pageOf(w, officer.session, profile), await lookup(w, officer.session, "participant"), await setPermission(w, officer.session, profile, "inquiries", "off", 2)]) {
    assert.equal(response.status, 403);
  }
  assert.deepEqual(state(await recordOf(w, profile)), [true, true, 2]);
  // Only the delegation ended: the COIII assignment, queue and unrelated permission records are unchanged.
  assert.equal((await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session)).status, 200);
  assert.equal((await w.get(w.inside, "/professional", officer.session)).headers.get("location"), `/staff/queue/${SAGUARO}`);
  assert.equal((await w.db.accessAssignment.findUnique({ where: { id: grant.id } })).status, "ACTIVE");
  assert.match(await (await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).text(), /Revoked[\s\S]*Authorized/);
  // Revoking again, or with nothing to revoke, is a quiet "changed" answer.
  const again = await revokeDelegation(w, supervisor.session, grant);
  assert.equal(again.status, 409);
  assert.match(await again.text(), /not currently authorized/);

  // A new delegation is a new record; history keeps both, and the old revoked one grants nothing.
  assert.equal((await delegate(w, supervisor.session, grant)).status, 200);
  assert.equal((await delegate(w, supervisor.session, grant)).status, 409);
  assert.equal(await w.db.capabilityDelegation.count(), 2);
  assert.equal((await pageOf(w, officer.session, profile)).status, 200);

  // Suspending the COIII assignment blocks the next action. The session ends because it was their only assignment.
  const suspend = await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, supervisor.session,
    { csrf: w.token("suspend", grant.id, supervisor.session), reason: "Fictional: leave pending review" });
  assert.equal(suspend.status, 200);
  const suspendedPage = await suspend.text();
  assert.match(suspendedPage, /Not usable now: the assignment or account is not active/);
  assert.ok(!suspendedPage.includes("Authorize permission management for Fictional Saguaro Officer"));
  assert.equal((await setPermission(w, officer.session, profile, "inquiries", "off", 2)).status, 401);
  assert.equal((await pageOf(w, officer.session, profile)).headers.get("location"), "/professional");
  assert.deepEqual(state(await recordOf(w, profile)), [true, true, 2]);
  // The delegation record is kept while suspended and cannot be created for a suspended assignment.
  assert.equal(await w.db.capabilityDelegation.count({ where: { revokedAt: null } }), 1);
  assert.equal((await revokeDelegation(w, supervisor.session, grant, { reason: "Fictional: leave pending review" })).status, 200);
  assert.equal((await delegate(w, supervisor.session, grant)).status, 409);
  // After an explicit restoration the COIII signs in again; a revoked delegation does not return.
  assert.equal((await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/restore`, supervisor.session,
    { csrf: w.token("restore", grant.id, supervisor.session), reason: "Fictional: authority checked", authority: "yes" })).status, 200);
  const fresh = (await w.start(officer.email, officer.password)).token;
  assert.equal((await pageOf(w, fresh, profile)).status, 403);
  assert.equal((await delegate(w, supervisor.session, grant)).status, 200);
  assert.equal((await pageOf(w, fresh, profile)).status, 200);
  // A suspension followed by a restoration leaves an unrevoked delegation usable again, as the page warns.
  const live = await w.db.capabilityDelegation.findFirst({ where: { revokedAt: null } });
  assert.equal(live.assignmentId, grant.id);
});

it("enforces delegation scope: only the facility's supervisor, only a COIII assignment there, never oneself", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant } = await team(w, { delegated: false });
  const mesquite = await mesquiteTeam(w);
  const supervisorId = (await grantOf(w, supervisor.email, "SUPERVISOR")).accountId;
  const denied = async (response) => { assert.equal(response.status, 403); };
  // Another facility's supervisor, by either facility page, and the administrator.
  await denied(await delegate(w, mesquite.supervisor.session, grant, {}, MESQUITE));
  await denied(await delegate(w, mesquite.supervisor.session, grant, {}, SAGUARO));
  await denied(await delegate(w, supervisor.session, mesquite.grant, {}, SAGUARO));
  await denied(await delegate(w, supervisor.session, mesquite.grant, {}, MESQUITE));
  await denied(await delegate(w, w.admin.session, grant));
  // A supervisor assignment is never delegable, whoever asks, and a supervisor cannot delegate to themselves.
  const supervisorGrant = await grantOf(w, supervisor.email, "SUPERVISOR");
  await denied(await delegate(w, supervisor.session, supervisorGrant));
  await denied(await delegate(w, w.admin.session, supervisorGrant));
  const ownCoiii = await w.db.accessAssignment.create({ data: { status: "ACTIVE", grantedAt: new Date("2026-12-01T00:00:00Z"), grantSource: "ACCOUNT", grantedById: ADMIN,
    verificationReference: "Fictional test fixture", accountId: supervisorId, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: SAGUARO } });
  await denied(await delegate(w, supervisor.session, ownCoiii));
  assert.equal(await w.db.capabilityDelegation.count(), 1);   // Only the Mesquite delegation exists.
  // Another supervisor of the same facility may delegate to the supervisor's own COIII role, but not revoke their own.
  const colleague = await w.onboard(w.admin.session, address("sup.second"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Second Supervisor");
  assert.equal((await delegate(w, colleague.session, ownCoiii)).status, 200);
  await denied(await revokeDelegation(w, supervisor.session, ownCoiii));
  assert.equal((await revokeDelegation(w, colleague.session, ownCoiii)).status, 200);
  // A provider assignment id is not a COIII assignment.
  const reviewer = await w.onboard(w.admin.session, address("reviewer.staff"), "DESIGNATED_REVIEWER");
  await denied(await delegate(w, supervisor.session, await grantOf(w, reviewer.email, "DESIGNATED_REVIEWER")));
  await denied(await delegate(w, supervisor.session, { id: "not-an-id" }));
  // Inactive facility or account: the delegation cannot be created.
  await w.db.account.update({ where: { id: grant.accountId }, data: { status: "SUSPENDED" } });
  assert.equal((await delegate(w, supervisor.session, grant)).status, 409);
  await w.db.account.update({ where: { id: grant.accountId }, data: { status: "ACTIVE" } });
  assert.equal(await w.db.capabilityDelegation.count({ where: { accountId: grant.accountId } }), 0);
  assert.equal((await delegate(w, supervisor.session, grant)).status, 200);
  // The supervisor's coverage page never lists another facility's staff, and the delegated COIII shows only their own.
  const page = await (await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).text();
  assert.ok(!page.includes("Mesquite") && !page.includes("DOC number"));
  assert.ok(officer.session);
});

it("serializes competing and stale edits so a newer decision is never overwritten and history never duplicates", async (t) => {
  const w = await web(t);
  const { supervisor, officer, profile } = await team(w);
  const second = await w.onboard(supervisor.session, address("officer.second"), facilityKey("COIII", "saguaro"), "Fictional Second Officer");
  assert.equal((await delegate(w, supervisor.session, await grantOf(w, second.email, "COIII"))).status, 200);
  const call = (actor, kind, enabled, revision, p = profile) => w.staff.setCapability({ token: actor.session, facilityId: SAGUARO, profileId: p.id, kind, enabled, reason: REASON, revision });
  const settle = (results) => results.map((r) => (r.status === "fulfilled" ? "ok" : r.reason.kind)).sort();
  const record = await recordOf(w, profile);

  // Two staff members submit the same stale-or-fresh form at once: one winner, one revision, one history row.
  assert.deepEqual(settle(await Promise.allSettled([call(officer, "applications", true, 1), call(second, "applications", true, 1), call(officer, "applications", true, 1)])), ["changed", "changed", "ok"]);
  assert.deepEqual(state(await recordOf(w, profile)), [true, true, 2]);
  assert.equal((await historyOf(w, record.id)).length, 2);
  // Opposite kinds from the same revision: the second form is stale even though it touches the other permission.
  assert.deepEqual(settle(await Promise.allSettled([call(officer, "inquiries", false, 2), call(second, "applications", false, 2)])), ["changed", "ok"]);
  const afterRace = await recordOf(w, profile);
  assert.equal(afterRace.revision, 3);
  assert.equal([afterRace.inquiriesEnabled, afterRace.applicationsEnabled].filter(Boolean).length, 1);
  const raced = await historyOf(w, record.id);
  assert.deepEqual(raced.map((h) => h.revision), [1, 2, 3]);
  const last = raced.at(-1);
  assert.deepEqual([last.inquiriesEnabled, last.applicationsEnabled], [afterRace.inquiriesEnabled, afterRace.applicationsEnabled]);
  assert.equal(last.changedById, afterRace.lastChangedById);

  // A stale browser form: another staff member decides first; the old form is rejected and shows the newer value.
  const stale = { revision: 3, wanted: afterRace.inquiriesEnabled ? "off" : "on" };
  assert.equal((await setPermission(w, second.session, profile, "inquiries", stale.wanted, 3)).status, 200);
  const rejected = await setPermission(w, officer.session, profile, "inquiries", stale.wanted === "off" ? "on" : "off", stale.revision);
  assert.equal(rejected.status, 409);
  const rejectedHtml = await rejected.text();
  assert.match(rejectedHtml, /This change was not made/);
  assert.match(rejectedHtml, /changed after you opened the page/);
  assert.equal((await recordOf(w, profile)).revision, 4);
  assert.equal((await historyOf(w, record.id)).length, 4);
  // The same value from a fresh page is a no-op answer, not a duplicate history row.
  const noop = await setPermission(w, officer.session, profile, "inquiries", stale.wanted, 4);
  assert.equal(noop.status, 409);
  assert.match(await noop.text(), /already (on|off)/);
  assert.equal((await historyOf(w, record.id)).length, 4);
  // Bad revisions are stale, never a crash.
  for (const revision of ["", "-1", "1.5", "abc", "99999999999", "4 "]) assert.equal((await setPermission(w, officer.session, profile, "inquiries", "off", revision)).status, 409);

  // Two first-time changes for a missing record: one record, one history row.
  await w.db.account.update({ where: { id: C }, data: { status: "ACTIVE", activatedAt: new Date("2026-12-01T00:00:00Z") } });
  const fresh = await profileOf(w, C);
  assert.deepEqual(settle(await Promise.allSettled([call(officer, "inquiries", true, 0, fresh), call(second, "applications", true, 0, fresh)])), ["changed", "ok"]);
  const created = await recordOf(w, fresh);
  assert.equal(created.revision, 1);
  assert.equal(await w.db.participantCapability.count({ where: { participantProfileId: fresh.id } }), 1);
  assert.equal((await historyOf(w, created.id)).length, 1);
});

it("leaves the record and history consistent when a write fails partway", async (t) => {
  const w = await web(t);
  const { officer, profile } = await team(w);
  const record = await recordOf(w, profile);
  // A conflicting history row for the next revision makes the final insert fail after the record update.
  await w.db.participantCapabilityChange.create({ data: { capabilityId: record.id, revision: 2, inquiriesEnabled: true, applicationsEnabled: true,
    previousInquiriesEnabled: true, previousApplicationsEnabled: false, changedById: ids.accounts.coiiiSaguaro, changedAt: new Date("2026-12-01T00:00:00Z"), reason: "Fictional conflicting row" } });
  const before = { record: await recordOf(w, profile), history: await historyOf(w, record.id) };
  await assert.rejects(w.staff.setCapability({ token: officer.session, facilityId: SAGUARO, profileId: profile.id, kind: "applications", enabled: true, reason: REASON, revision: 1 }),
    (error) => error instanceof StaffProblem && error.kind === "changed");
  assert.deepEqual(await recordOf(w, profile), before.record);
  assert.deepEqual(await historyOf(w, record.id), before.history);
  assert.equal((await setPermission(w, officer.session, profile, "applications", "on", 1)).status, 409);
  assert.deepEqual(await recordOf(w, profile), before.record);
});

it("drops the old facility's scope when a participant's current facility changes, and never lets an old record authorize the new one", async (t) => {
  const w = await web(t);
  const { officer, profile } = await team(w);
  const mesquite = await mesquiteTeam(w);
  const saguaroRecord = await recordOf(w, profile);
  assert.equal((await pageOf(w, officer.session, profile)).status, 200);
  const staleForm = { csrf: w.token("inquiries", profile.id, officer.session), set: "off", revision: "1", reason: REASON };

  // The participant moves (the transfer workflow itself is not built; this sets only the outcome).
  await w.db.participantProfile.update({ where: { id: profile.id }, data: { currentFacilityId: MESQUITE } });
  const denied = async (response) => assert.equal(response.status, 403);
  await denied(await pageOf(w, officer.session, profile));
  await denied(await w.post(w.inside, `/staff/capabilities/${SAGUARO}/participants/${profile.id}/inquiries`, officer.session, staleForm));
  assert.ok(!(await (await lookup(w, officer.session, "Participant A")).text()).includes("Fictional Participant A"));
  assert.deepEqual(state(await recordOf(w, profile)), [true, false, 1]);
  assert.equal((await historyOf(w, saguaroRecord.id)).length, 1);
  // Saguaro's enabled record never authorizes Mesquite: with no Mesquite record, everything is off.
  const permissions = await w.db.$transaction((tx) => loadSubmissionPermissions(tx, profile.id));
  assert.equal(permissions.facility.id, MESQUITE);
  assert.equal(permissions.capability, null);
  for (const kind of ["inquiries", "applications"]) {
    assert.equal(permissions[kind].allowed, false);
    assert.ok(permissions[kind].blockers.includes("no-participant-record"));
    assert.equal(permissions[kind].participant, false);
  }
  // Mesquite's delegated COIII sees the participant as off with nothing set and can create the Mesquite record.
  const page = await (await pageOf(w, mesquite.officer.session, profile, MESQUITE)).text();
  assert.match(section(page, "inquiries"), /Off<\/span> · nothing set at this facility yet/);
  await denied(await pageOf(w, mesquite.officer.session, profile, SAGUARO));
  assert.equal((await setPermission(w, mesquite.officer.session, profile, "inquiries", "on", 0, {}, MESQUITE)).status, 200);
  const mesquiteRecord = await recordOf(w, profile, MESQUITE);
  assert.deepEqual(state(mesquiteRecord), [true, false, 1]);
  assert.notEqual(mesquiteRecord.id, saguaroRecord.id);
  assert.equal(mesquiteRecord.lastChangedById, mesquite.grant.accountId);
  // Saguaro's record and history are untouched and invisible to Mesquite.
  assert.deepEqual(state(await recordOf(w, profile)), [true, false, 1]);
  assert.ok(!(await (await pageOf(w, mesquite.officer.session, profile, MESQUITE)).text()).includes("Fictional Saguaro Officer"));
  const after = await w.db.$transaction((tx) => loadSubmissionPermissions(tx, profile.id));
  assert.deepEqual([after.inquiries.allowed, after.applications.allowed], [true, false]);
});

it("computes effective ability from the facility setting, the participant's own permission and status, never from either alone", async (t) => {
  const w = await web(t);
  const { profile } = await team(w);
  const effective = () => w.db.$transaction((tx) => loadSubmissionPermissions(tx, profile.id));
  const summary = (e) => [e.inquiries.allowed, e.applications.allowed];
  // Saguaro: facility inquiries on, applications off; participant inquiries on, applications off.
  let e = await effective();
  assert.deepEqual(summary(e), [true, false]);
  assert.deepEqual(e.applications.blockers, ["facility-setting-off", "participant-off"]);
  // An individual permission cannot override a disabled facility setting.
  await w.db.participantCapability.update({ where: { id: (await recordOf(w, profile)).id }, data: { applicationsEnabled: true } });
  e = await effective();
  assert.deepEqual([summary(e), e.applications.blockers], [[true, false], ["facility-setting-off"]]);
  // And a facility setting alone cannot enable a participant who is off.
  await w.db.facility.update({ where: { id: SAGUARO }, data: { applicationsEnabled: true } });
  assert.deepEqual(summary(await effective()), [true, true]);
  await w.db.participantCapability.update({ where: { id: (await recordOf(w, profile)).id }, data: { applicationsEnabled: false } });
  e = await effective();
  assert.deepEqual([summary(e), e.applications.blockers], [[true, false], ["participant-off"]]);
  // Each kind depends only on its own setting.
  await w.db.facility.update({ where: { id: SAGUARO }, data: { inquiriesEnabled: false } });
  assert.deepEqual(summary(await effective()), [false, false]);
  await w.db.facility.update({ where: { id: SAGUARO }, data: { inquiriesEnabled: true } });
  // Facility, agency and account status each block both kinds without touching the stored permissions.
  const stored = await recordOf(w, profile);
  for (const [label, change, undo, code] of [
    ["facility", () => w.db.facility.update({ where: { id: SAGUARO }, data: { status: "INACTIVE" } }), () => w.db.facility.update({ where: { id: SAGUARO }, data: { status: "ACTIVE" } }), "facility-inactive"],
    ["agency", () => w.db.agency.update({ where: { id: ids.agency }, data: { status: "INACTIVE" } }), () => w.db.agency.update({ where: { id: ids.agency }, data: { status: "ACTIVE" } }), "agency-inactive"],
    ["account", () => w.db.account.update({ where: { id: A }, data: { status: "SUSPENDED" } }), () => w.db.account.update({ where: { id: A }, data: { status: "ACTIVE" } }), "participant-account-inactive"],
  ]) {
    await change();
    e = await effective();
    assert.deepEqual([label, summary(e), e.inquiries.blockers.includes(code), e.applications.blockers.includes(code)], [label, [false, false], true, true]);
    await undo();
  }
  assert.deepEqual(await recordOf(w, profile), stored);
  assert.deepEqual(summary(await effective()), [true, false]);
  assert.equal(await w.db.$transaction((tx) => loadSubmissionPermissions(tx, "00000000-0000-4000-8000-000000000999")), null);
});

it("requires a real reason, keeps attribution when staff later lose access, and preserves unrelated records", async (t) => {
  const w = await web(t);
  const { supervisor, officer, grant, profile } = await team(w);
  const second = await w.onboard(supervisor.session, address("officer.second"), facilityKey("COIII", "saguaro"), "Fictional Second Officer");
  const secondGrant = await grantOf(w, second.email, "COIII");
  assert.equal((await delegate(w, supervisor.session, secondGrant)).status, 200);
  const unrelated = { b: await recordOf(w, await profileOf(w, B), MESQUITE), profile: await profileOf(w, A), other: await profileOf(w, C) };
  const snapshot = async () => ({ b: await recordOf(w, await profileOf(w, B), MESQUITE), profile: await profileOf(w, A), other: await profileOf(w, C), c: await w.db.participantCapability.count({ where: { participantProfileId: unrelated.other.id } }) });
  const before = await snapshot();

  // Missing, blank, over-long and multi-line reasons are refused with the typed value kept; 500 is accepted.
  const refuse = async (reason) => {
    const response = await setPermission(w, officer.session, profile, "applications", "on", 1, { reason });
    assert.equal(response.status, 400);
    const html = await response.text();
    assert.match(html, /Enter a reason of up to 500 characters on one line/);
    assert.match(html, /There is a problem with this change/);
    assert.ok(html.includes('aria-invalid="true"') && html.includes('<details class="disclosure" open>'));
    assert.deepEqual(state(await recordOf(w, profile)), [true, false, 1]);
    return html;
  };
  await refuse("");
  await refuse("   ");
  await refuse("x".repeat(501));
  await refuse("line one\nline two");
  await refuse("tab\tinside");
  assert.ok((await refuse("<b>x</b>\u0007")).length > 0);
  assert.equal((await w.post(w.inside, `/staff/capabilities/${SAGUARO}/participants/${profile.id}/applications`, officer.session,
    { csrf: w.token("applications", profile.id, officer.session), set: "on", revision: "1" })).status, 400);
  const typed = await (await setPermission(w, officer.session, profile, "applications", "on", 1, { reason: "   " })).text();
  assert.ok(typed.includes('name="revision" value="1"'));
  assert.equal(await w.db.participantCapabilityChange.count(), 1);
  const kept = await (await setPermission(w, officer.session, profile, "applications", "on", 1, { reason: "<b>x</b>" + " ".repeat(2) })).text();
  assert.equal(await w.db.participantCapabilityChange.count(), 2);
  assert.ok(kept.includes("New applications turned on"));
  assert.ok(!kept.includes("<b>x</b>"));
  assert.ok(kept.includes("&lt;b&gt;x&lt;/b&gt;"));
  assert.equal((await setPermission(w, second.session, profile, "inquiries", "off", 2, { reason: "y".repeat(500) })).status, 200);

  // History names each actor and reason exactly, and survives revocation and suspension of those staff.
  const record = await recordOf(w, profile);
  const rows = await historyOf(w, record.id);
  assert.deepEqual(rows.slice(1).map((h) => [h.revision, h.changedById, h.reason]), [[2, grant.accountId, "<b>x</b>"], [3, secondGrant.accountId, "y".repeat(500)]]);
  assert.deepEqual([record.lastChangedById, +record.lastChangedAt], [secondGrant.accountId, +rows[2].changedAt]);
  assert.equal((await revokeDelegation(w, supervisor.session, secondGrant)).status, 200);
  assert.equal((await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/suspend`, supervisor.session,
    { csrf: w.token("suspend", grant.id, supervisor.session), reason: "Fictional: leave pending review" })).status, 200);
  const third = await w.onboard(supervisor.session, address("officer.third"), facilityKey("COIII", "saguaro"), "Fictional Third Officer");
  assert.equal((await delegate(w, supervisor.session, await grantOf(w, third.email, "COIII"))).status, 200);
  const page = await (await pageOf(w, third.session, profile)).text();
  assert.match(page, /Fictional Saguaro Officer ·[\s\S]*Fictional Second Officer ·[\s\S]*Fictional Saguaro Officer ·|Fictional Second Officer ·[\s\S]*Fictional Saguaro Officer/);
  assert.match(page, /Reason: y{500}/);
  assert.ok(page.includes("Reason: &lt;b&gt;x&lt;/b&gt;"));
  assert.ok(page.indexOf("Fictional Second Officer") < page.indexOf("New applications: Off to On"), "newest change first");

  // Unrelated participants, facilities and records are exactly as they were, and one change touched one record.
  assert.deepEqual(await snapshot(), before);
  assert.equal(await w.db.participantCapabilityChange.count(), 3);
  assert.equal(await w.db.participantCapability.count(), 2);
  assert.equal(await w.db.capabilityDelegation.count(), 3);
});

it("shows only routine identity fields and keeps applicant content, drafts and logs out of every capability page", async (t) => {
  const w = await web(t);
  const { officer, supervisor, profile } = await team(w);
  const pages = [
    await (await w.get(w.inside, `/staff/capabilities/${SAGUARO}`, officer.session)).text(),
    await (await lookup(w, officer.session, "participant A")).text(),
    await (await pageOf(w, officer.session, profile)).text(),
    await (await w.get(w.inside, `/staff/coverage/${SAGUARO}`, supervisor.session)).text(),
  ];
  for (const page of pages) {
    for (const hidden of ["Alex", "2027-03", "release date", "preferred name", "password", "A0007733@", "organizationalEmail", "@fictional-demo.example", "Participant B", "0090215"]) {
      assert.ok(!page.toLowerCase().includes(hidden.toLowerCase()), hidden);
    }
  }
  assert.ok(pages[2].includes("DOC number 000417A") && pages[2].includes("Fictional COIII, Saguaro") && pages[2].includes("Account active"));
  // Application, draft, message, attachment and log paths stay closed to the delegated COIII.
  for (const path of ["/staff/applications", "/staff/drafts/1", "/staff/messages", "/staff/attachments/1", "/staff/participants", "/staff/access-log", `/staff/participants/${profile.id}`]) {
    assert.equal((await w.get(w.inside, path, officer.session)).status, 403, path);
  }
  assert.match(pages[2], /no access to drafts or applications/);
});

it("ends an expired session on reads and changes without saving anything", async (t) => {
  const w = await web(t);
  const { officer, supervisor, grant, profile } = await team(w);
  const before = await recordOf(w, profile);
  w.advance(16 * 60_000);
  const read = await pageOf(w, officer.session, profile);
  assert.equal(read.headers.get("location"), "/professional");
  const write = await setPermission(w, officer.session, profile, "applications", "on", 1);
  assert.equal(write.status, 401);
  assert.match(await write.text(), /Your session ended/);
  const search = await lookup(w, officer.session, "participant");
  assert.equal(search.status, 401);
  const lapsed = await revokeDelegation(w, supervisor.session, grant);
  assert.equal(lapsed.status, 401);
  assert.deepEqual(await recordOf(w, profile), before);
  assert.equal((await w.db.capabilityDelegation.findFirst()).revokedAt, null);
  assert.equal(await w.db.participantCapabilityChange.count(), 1);
});

it("keeps participant permission management closed in production and database configurations", async (t) => {
  const w = await web(t);
  const { officer, profile } = await team(w);
  for (const NODE_ENV of ["test", "production"]) {
    const config = testConfig({ NODE_ENV, CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://localhost/unused" });
    const server = await startTestServer({ professionalAuth: w.auth, professionalEnrollment: w.access, staffWorkspaces: w.staff, config, approvedDemoWorkstation: true });
    t.after(server.close);
    for (const path of [`/staff/capabilities/${SAGUARO}`, `/staff/capabilities/${SAGUARO}/participants/${profile.id}`]) {
      assert.equal((await w.get(server.baseUrl, path, officer.session)).status, 403);
    }
    assert.equal((await w.post(server.baseUrl, `/staff/capabilities/${SAGUARO}/participants/${profile.id}/inquiries`, officer.session,
      { csrf: w.token("inquiries", profile.id, officer.session), set: "off", revision: "1", reason: REASON })).status, 403);
  }
  assert.deepEqual(state(await recordOf(w, profile)), [true, false, 1]);
});
