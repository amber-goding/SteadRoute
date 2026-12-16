import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { newToken } from "../src/auth/secrets.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { providerInteractions, programRepresentatives } from "../src/provider/representation.js";
import { StaffProblem } from "../src/provider/workspaces.js";
import { startTestServer, testConfig } from "./helpers.js";
import { address, facilityKey, web } from "./enrollment-fixture.js";

// Provider workspaces and colleague access in the fictional enrollment demo (PRD sections 3, 5 and 8, AC10).
// The database is PGlite through Prisma and the real migrations: one connection, so simultaneous requests are
// serialized by this engine rather than racing between connections.
const CANYON = ids.programs.canyon;
const DESERT = ids.programs.desert;
const ADMIN = ids.accounts.administrator;
const keyOf = (role, program = CANYON) => `${role}-${program}`;
const FIXTURE = { status: "ACTIVE", grantedAt: new Date("2026-12-01T00:00:00Z"), grantSource: "ACCOUNT", grantedById: ADMIN, verificationReference: "Fictional test fixture" };
const plain = (html) => html.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const settle = (results) => results.map((r) => (r.status === "fulfilled" ? "ok" : r.reason.kind)).sort();

const grantOf = (w, email, group, extra = {}) => w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: email }, permissionGroup: group, ...extra } });
const reload = (w, id) => w.db.accessAssignment.findUnique({ where: { id } });
const historyOf = (w, assignmentId) => w.db.accessAssignmentChange.findMany({ where: { assignmentId }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
async function versionOf(w, assignmentId) {
  const last = (await historyOf(w, assignmentId)).at(-1);
  return last?.id ?? "none";
}
const suspensionPath = (program, assignment) => `/provider/programs/${program}/colleagues/${assignment.id}/suspend`;
async function suspension(w, actor, program, assignment, extra = {}) {
  return w.post(w.inside, suspensionPath(program, assignment), actor.session, {
    csrf: w.ptoken("suspend", assignment.id, actor.session), reason: "Fictional: leave pending review", version: await versionOf(w, assignment.id), ...extra,
  });
}
async function restoration(w, actor, assignment, extra = {}) {
  return w.post(w.inside, `/provider/restorations/${assignment.id}/restore`, actor.session, {
    csrf: w.ptoken("restore", assignment.id, actor.session), reason: "Fictional: authority checked", authority: "yes", version: await versionOf(w, assignment.id), ...extra,
  });
}
const page = async (w, path, actor, origin = w.inside) => {
  const response = await w.get(origin, path, actor.session);
  return { status: response.status, location: response.headers.get("location"), html: response.status === 303 ? "" : plain(await response.text()) };
};

// A reviewer verifies a provider manager; managers invite editors and intake staff, a reviewer verifies them
// and the inviting manager grants the role. This is the existing enrollment flow, unchanged.
async function enrollManager(w, reviewer, email, program = CANYON, name = "Fictional Provider Manager") {
  return w.onboard(reviewer.session, email, keyOf("PROVIDER_MANAGER", program), name);
}
async function enrollColleague(w, manager, reviewer, email, role, program = CANYON, name = "Fictional Provider Colleague") {
  const pending = await w.invite(manager.session, email, keyOf(role, program), name);
  await w.approve(reviewer.session, pending.id);
  await w.approve(manager.session, pending.id);
  return { ...pending, ...await w.login(email, pending.password) };
}
it("scopes submission settings, rejects stale versions and preserves personal permissions", async t => {
  const w = await web(t);
  const { manager, editor, intake } = await team(w);
  const supervisor = await w.onboard(w.admin.session,address("supervisor.channels"),facilityKey("SUPERVISOR","saguaro"),"Fictional Supervisor");
  const before = await w.db.participantCapability.findMany({ orderBy: {id:"asc"} });
  for (const facility of [false,true]) {
    const actor = facility ? supervisor : manager;
    const id = facility ? ids.facilities.saguaro : ids.programLocations.canyon;
    const parent = facility ? "/staff/coverage/" + id : "/provider/programs/" + CANYON;
    const action = parent + "/channels" + (facility ? "" : "/" + id);
    const current = await page(w,parent,actor);
    assert.equal(current.status,200);
    assert.ok(current.html.includes(action));
    const csrf = current.html.split('action="' + action + '"')[1].match(/name="csrf" value="([^"]+)"/)[1];
    const table = facility ? w.db.facility : w.db.programLocation;
    const original = await table.findUniqueOrThrow({where:{id}});
    const data = { csrf, revision:"0", applications:original.applicationsEnabled ? "off":"on",questions:original.inquiriesEnabled ? "on":"off", reason:"Fictional intake readiness check" };
    const post = (who,body) => w.post(w.inside,action,who.session,body);
    for (const other of [intake,editor,facility ? manager : supervisor]) {
      const forged = { ...data, csrf: (facility ? w.token : w.ptoken)("channels",id+"-0",other.session) };
      assert.equal((await post(other,forged)).status,403);
    }
    assert.equal((await post(actor,{...data,reason:" "})).status,409);
    const result = await post(actor,data);
    assert.equal(result.status,200,facility ? "supervisor" : "manager");
    assert.equal((await post(actor,data)).status,409);
    const after = await table.findUniqueOrThrow({where:{id}});
    assert.equal(after.applicationsEnabled,!original.applicationsEnabled);
    assert.equal(after.inquiriesEnabled,original.inquiriesEnabled);
    assert.equal(after.channelRevision,1);
  }
  assert.equal(await w.db.channelChange.count(),2);
  assert.deepEqual(await w.db.participantCapability.findMany({ orderBy:{id:"asc"} }),before);
});

async function team(w) {
  const reviewer = await w.onboard(w.admin.session, address("reviewer.provider"), "DESIGNATED_REVIEWER", "Fictional Provider Reviewer");
  const manager = await enrollManager(w, reviewer, address("manager.one"), CANYON, "Fictional Manager One");
  const editor = await enrollColleague(w, manager, reviewer, address("editor.one"), "LISTING_EDITOR", CANYON, "Fictional Editor One");
  const intake = await enrollColleague(w, manager, reviewer, address("intake.one"), "INTAKE_STAFF", CANYON, "Fictional Intake One");
  return { reviewer, manager, editor, intake };
}
// The seeded fictional providers (managers, editors and intake staff) cannot sign in, but they count as
// representatives. Tests that need an exact representative count set every seeded provider assignment aside first.
async function setSeededProvidersAside(w) {
  await w.db.accessAssignment.updateMany({ where: { permissionGroup: { in: ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"] }, status: "ACTIVE" },
    data: { status: "SUSPENDED", suspendedAt: new Date("2026-12-01T00:00:00Z"), suspendedById: ADMIN, suspensionReason: "Fictional test fixture" } });
}
const interactions = (w, locationId = ids.programLocations.canyon) => w.db.$transaction((tx) => providerInteractions(tx, locationId, w.now()));

it("shows a manager their programs and colleague controls, an editor only listing work and intake staff only intake work", async (t) => {
  const w = await web(t);
  const { manager, editor, intake } = await team(w);

  const home = await page(w, "/professional", manager);
  assert.equal(home.status, 200);
  assert.ok(home.html.includes(`/provider/programs/${CANYON}`) && !home.html.includes(DESERT));

  const overview = await page(w, `/provider/programs/${CANYON}`, manager);
  assert.equal(overview.status, 200);
  assert.ok(overview.html.includes("Canyon Path Residence") && overview.html.includes("Colleague access"));
  assert.ok(!overview.html.includes(`/provider/programs/${CANYON}/intake`) && !overview.html.includes(`/provider/programs/${CANYON}/listing`));
  const colleagues = await page(w, `/provider/programs/${CANYON}/colleagues`, manager);
  assert.equal(colleagues.status, 200);
  for (const text of ["Fictional Editor One", "Fictional Intake One", "Listing editor", "Intake staff", "Suspend access", "A manager role alone gives no intake or applicant access"]) assert.ok(colleagues.html.includes(text), text);
  assert.ok(colleagues.html.includes("/professional/access/manage"));
  // A manager role alone grants no listing or intake access.
  for (const path of ["listing", "intake"]) assert.equal((await page(w, `/provider/programs/${CANYON}/${path}`, manager)).status, 403);

  // A listing editor goes straight to the one program and sees only listing work.
  assert.equal((await page(w, "/professional", editor)).location, `/provider/programs/${CANYON}`);
  const editorOverview = await page(w, `/provider/programs/${CANYON}`, editor);
  assert.ok(editorOverview.html.includes(`/provider/programs/${CANYON}/listing`));
  assert.ok(!editorOverview.html.includes(`/provider/programs/${CANYON}/intake`) && !editorOverview.html.includes(`/provider/programs/${CANYON}/colleagues`));
  const listing = await page(w, `/provider/programs/${CANYON}/listing`, editor);
  assert.equal(listing.status, 200);
  for (const text of ["A draft is not published", "Published version", "Last confirmed", "no access to applications"]) assert.ok(listing.html.includes(text), text);
  for (const path of ["intake", "colleagues"]) assert.equal((await page(w, `/provider/programs/${CANYON}/${path}`, editor)).status, 403);

  // Intake staff see only intake work, with an honest empty state and no listing detail.
  assert.equal((await page(w, "/professional", intake)).location, `/provider/programs/${CANYON}`);
  const work = await page(w, `/provider/programs/${CANYON}/intake`, intake);
  assert.equal(work.status, 200);
  for (const text of ["Delivered applications: 0", "Open the inbox", "Provider interactions"]) assert.ok(work.html.includes(text), text);
  assert.ok(!work.html.includes("Last confirmed"));
  for (const path of ["listing", "colleagues"]) assert.equal((await page(w, `/provider/programs/${CANYON}/${path}`, intake)).status, 403);
  // Provider roles open no facility, supervisor or applicant area.
  for (const actor of [manager, editor, intake]) {
    for (const path of [`/staff/queue/${ids.facilities.saguaro}`, `/staff/coverage/${ids.facilities.saguaro}`, "/staff/supervisors", "/provider/restorations", "/provider/applications", `/provider/programs/${CANYON}/applications`]) {
      assert.equal((await page(w, path, actor)).status, 403, path);
    }
  }
});

it("offers only authorized destinations when an account holds several assignments", async (t) => {
  const w = await web(t);
  const { reviewer, manager } = await team(w);
  const annex = await w.db.program.create({ data: { organizationId: ids.organizations.canyon, name: "Canyon Path Annex (fictional)", category: "TRANSITIONAL_HOUSING" } });

  // One account: manager at Canyon, intake staff at Desert, nothing at Riverbend or Mesa.
  const multi = await enrollManager(w, reviewer, address("manager.multi"), CANYON, "Fictional Multi Role");
  const account = (await grantOf(w, multi.email, "PROVIDER_MANAGER")).accountId;
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: account, permissionGroup: "INTAKE_STAFF", scopeType: "PROGRAM", programId: DESERT } });
  const chooser = await page(w, "/provider", multi);
  assert.equal(chooser.status, 200);
  assert.ok(chooser.html.includes(`/provider/programs/${CANYON}`) && chooser.html.includes(`/provider/programs/${DESERT}`));
  assert.ok(!chooser.html.includes(ids.programs.riverbend) && !chooser.html.includes(ids.programs.mesa) && !chooser.html.includes(annex.id));
  assert.equal((await page(w, `/provider/programs/${DESERT}/intake`, multi)).status, 200);
  assert.equal((await page(w, `/provider/programs/${DESERT}/colleagues`, multi)).status, 403);
  assert.equal((await page(w, `/provider/programs/${DESERT}/listing`, multi)).status, 403);
  assert.equal((await page(w, `/provider/programs/${CANYON}/intake`, multi)).status, 403);
  assert.equal((await page(w, `/provider/programs/${ids.programs.riverbend}`, multi)).status, 403);

  // A program-scoped manager covers one program; an organization-scoped one covers each program of the organization.
  assert.ok(!(await page(w, "/professional", manager)).html.includes(annex.id));
  assert.equal((await page(w, `/provider/programs/${annex.id}`, manager)).status, 403);
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: (await grantOf(w, manager.email, "PROVIDER_MANAGER")).accountId, permissionGroup: "PROVIDER_MANAGER", scopeType: "ORGANIZATION", organizationId: ids.organizations.canyon } });
  assert.equal((await page(w, `/provider/programs/${annex.id}/colleagues`, manager)).status, 200);
  assert.ok((await page(w, "/provider", manager)).html.includes(annex.id));

  // A suspended, expired or unverified assignment is never offered, and a suspended organization offers nothing.
  await w.db.accessAssignment.updateMany({ where: { accountId: account, programId: DESERT }, data: { status: "SUSPENDED", suspendedAt: w.now(), suspendedById: ADMIN, suspensionReason: "Fictional test fixture" } });
  assert.equal((await page(w, "/provider", multi)).location, `/provider/programs/${CANYON}`);
  assert.equal((await page(w, `/provider/programs/${DESERT}/intake`, multi)).status, 403);
  await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } });
  assert.equal((await page(w, `/provider/programs/${CANYON}`, multi)).status, 403);
  assert.equal((await page(w, "/provider", multi)).status, 403);
});

it("requires the exact role for each provider page within the program and honors explicitly combined roles", async (t) => {
  const w = await web(t);
  const { manager, editor, intake } = await team(w);
  const open = async (actor, program = CANYON) => Object.fromEntries(await Promise.all(["listing", "intake", "colleagues"].map(async (path) => [path, (await page(w, `/provider/programs/${program}/${path}`, actor)).status])));
  assert.deepEqual(await open(manager), { listing: 403, intake: 403, colleagues: 200 });
  assert.deepEqual(await open(editor), { listing: 200, intake: 403, colleagues: 403 });
  assert.deepEqual(await open(intake), { listing: 403, intake: 200, colleagues: 403 });

  // A role granted for one program does not carry to another, and an explicit combination adds exactly what it names.
  const managerAccount = (await grantOf(w, manager.email, "PROVIDER_MANAGER")).accountId;
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: managerAccount, permissionGroup: "INTAKE_STAFF", scopeType: "PROGRAM", programId: DESERT } });
  assert.deepEqual(await open(manager, DESERT), { listing: 403, intake: 200, colleagues: 403 });
  assert.deepEqual(await open(manager), { listing: 403, intake: 403, colleagues: 200 });
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: managerAccount, permissionGroup: "LISTING_EDITOR", scopeType: "PROGRAM", programId: CANYON } });
  assert.deepEqual(await open(manager), { listing: 200, intake: 403, colleagues: 200 });
  const overview = await page(w, `/provider/programs/${CANYON}`, manager);
  assert.ok(overview.html.includes(`/provider/programs/${CANYON}/listing`) && overview.html.includes("Colleague access") && !overview.html.includes(`/provider/programs/${CANYON}/intake`));
});

it("denies direct cross-program, cross-organization and spoofed requests and changes nothing", async (t) => {
  const w = await web(t);
  const { reviewer, manager, editor } = await team(w);
  const desertManager = await enrollManager(w, reviewer, address("desert.manager"), DESERT, "Fictional Desert Manager");
  const desertEditor = await enrollColleague(w, desertManager, reviewer, address("desert.editor"), "LISTING_EDITOR", DESERT, "Fictional Desert Editor");
  const desertGrant = await grantOf(w, desertEditor.email, "LISTING_EDITOR");
  const canyonGrant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const denied = async (response) => { assert.equal(response.status, 403); assert.match(await response.text(), /isn't available/); };

  for (const path of ["", "/listing", "/intake", "/colleagues"]) {
    await denied(await w.get(w.inside, `/provider/programs/${DESERT}${path}`, manager.session));
    await denied(await w.get(w.inside, `/provider/programs/${CANYON}${path}`, desertManager.session));
  }
  await denied(await w.get(w.inside, "/provider/programs/not-a-program", manager.session));
  await denied(await w.get(w.inside, `/provider/programs/${newToken().slice(0, 8)}-0000-4000-8000-000000000000`, manager.session));

  // Changes: another program's path, another program's assignment through one's own path, both together, spoofed fields.
  const attempts = [
    [manager, DESERT, desertGrant], [manager, CANYON, desertGrant], [desertManager, CANYON, canyonGrant], [desertManager, DESERT, canyonGrant],
  ];
  for (const [actor, program, target] of attempts) await denied(await suspension(w, actor, program, target));
  await denied(await suspension(w, manager, CANYON, desertGrant, { programId: DESERT, organizationId: ids.organizations.desert, role: "PROVIDER_MANAGER" }));
  // A form carrying more fields than it ever should is refused before anything is read.
  assert.equal((await suspension(w, manager, CANYON, canyonGrant, { a: "1", b: "2", c: "3", d: "4" })).status, 413);
  // An editor, intake staff and an administrator or reviewer cannot suspend anyone.
  const reviewerOnPage = await suspension(w, reviewer, CANYON, canyonGrant);
  await denied(reviewerOnPage);
  await denied(await suspension(w, editor, CANYON, canyonGrant));
  await denied(await suspension(w, w.admin, CANYON, canyonGrant));
  for (const target of [canyonGrant, desertGrant]) assert.equal((await reload(w, target.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);

  // Authority is the scope of the manager's own assignment. A program manager cannot act on organization-wide
  // assignments, but an organization manager covers the programs of that organization.
  const wholeOrganization = await w.db.accessAssignment.findFirst({ where: { accountId: ids.accounts.managerCanyon, permissionGroup: "PROVIDER_MANAGER" } });
  await denied(await suspension(w, manager, CANYON, wholeOrganization));
  assert.equal((await reload(w, wholeOrganization.id)).status, "ACTIVE");
  const colleagues = await page(w, `/provider/programs/${CANYON}/colleagues`, manager);
  assert.ok(colleagues.html.includes("Fictional Program Manager, Canyon Path") && colleagues.html.includes("Whole organization"));
  assert.ok(!colleagues.html.includes(`${wholeOrganization.id}/suspend`));
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: (await grantOf(w, manager.email, "PROVIDER_MANAGER")).accountId, permissionGroup: "PROVIDER_MANAGER", scopeType: "ORGANIZATION", organizationId: ids.organizations.canyon } });
  assert.equal((await suspension(w, manager, CANYON, canyonGrant)).status, 200);
  // The suspension reached only the one assignment. The other organization is untouched.
  assert.equal((await reload(w, desertGrant.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 1);

  // Nobody changes their own assignment, whatever other authority they hold.
  const own = await grantOf(w, manager.email, "PROVIDER_MANAGER", { scopeType: "PROGRAM" });
  await denied(await suspension(w, manager, CANYON, own));
  assert.equal((await reload(w, own.id)).status, "ACTIVE");

  // Credentials that are not provider sessions never open a provider page.
  assert.equal((await w.get(w.inside, `/provider/programs/${CANYON}`, newToken())).headers.get("location"), "/professional");
  assert.equal((await w.get(w.inside, `/provider/programs/${CANYON}`, undefined, { Cookie: `participant-steadroute-session=${newToken()}` })).headers.get("location"), "/professional");
  // The same valid sessions are refused from an outside connection, including changes with a correct token.
  for (const [actor, path] of [[manager, `/provider/programs/${CANYON}`], [manager, `/provider/programs/${CANYON}/colleagues`], [reviewer, "/provider/restorations"]]) {
    assert.equal((await w.get(w.outside, path, actor.session)).status, 403, path);
  }
  const outside = await w.post(w.outside, suspensionPath(CANYON, canyonGrant), manager.session,
    { csrf: w.ptoken("suspend", canyonGrant.id, manager.session), reason: "Fictional: outside", version: "none" });
  assert.equal(outside.status, 403);
});

it("suspends a colleague immediately in an active session, preserves unrelated roles and records attribution", async (t) => {
  const w = await web(t);
  const { manager, editor, intake } = await team(w);
  const editorGrant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const editorAccount = editorGrant.accountId;
  // The editor also holds intake work at the same program: suspending one assignment must leave the other alone.
  const second = await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: editorAccount, permissionGroup: "INTAKE_STAFF", scopeType: "PROGRAM", programId: CANYON } });
  assert.equal((await page(w, `/provider/programs/${CANYON}/listing`, editor)).status, 200);

  // Validation reports the problem and changes nothing.
  const blank = await suspension(w, manager, CANYON, editorGrant, { reason: "   " });
  assert.equal(blank.status, 400);
  assert.match(await blank.text(), /Enter a reason of up to 500 characters on one line/);
  assert.equal((await suspension(w, manager, CANYON, editorGrant, { reason: "x".repeat(501) })).status, 400);
  assert.equal((await suspension(w, manager, CANYON, editorGrant, { reason: "one\nline" })).status, 400);
  assert.equal((await reload(w, editorGrant.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);

  const done = await suspension(w, manager, CANYON, editorGrant);
  assert.equal(done.status, 200);
  assert.match(await done.text(), /Access suspended for Fictional Editor One \(Listing editor\)\. Their other assignments are unchanged\. Only a designated reviewer can restore it/);
  const row = await reload(w, editorGrant.id);
  assert.equal(row.status, "SUSPENDED");
  assert.equal(row.suspendedById, (await grantOf(w, manager.email, "PROVIDER_MANAGER")).accountId);
  assert.equal(row.suspensionReason, "Fictional: leave pending review");
  const [change] = await historyOf(w, editorGrant.id);
  assert.equal(change.action, "SUSPENDED");
  assert.equal(change.actorPermissionGroup, "PROVIDER_MANAGER");
  assert.equal(change.actorId, row.suspendedById);
  assert.equal(change.authorityConfirmed, false);

  // The edit takes effect at once, in the open session: listing access is gone, the other assignment still works.
  assert.equal((await page(w, `/provider/programs/${CANYON}/listing`, editor)).status, 403);
  assert.equal((await page(w, `/provider/programs/${CANYON}/intake`, editor)).status, 200);
  assert.equal((await reload(w, second.id)).status, "ACTIVE");
  const colleagues = (await page(w, `/provider/programs/${CANYON}/colleagues`, manager)).html;
  assert.ok(colleagues.includes("Suspended") && colleagues.includes("Only a designated reviewer can restore this access") && colleagues.includes("Reason: Fictional: leave pending review"));
  assert.ok(colleagues.includes("Recent access changes") && colleagues.includes("Fictional Manager One"));
  // A second suspension of the same assignment is a stale change.
  const again = await suspension(w, manager, CANYON, editorGrant);
  assert.equal(again.status, 409);
  assert.match(await again.text(), /no longer active/);

  // Intake staff whose only role is suspended lose the session at once and cannot sign in with provider access.
  const intakeGrant = await grantOf(w, intake.email, "INTAKE_STAFF");
  assert.equal((await suspension(w, manager, CANYON, intakeGrant)).status, 200);
  assert.equal((await w.get(w.inside, `/provider/programs/${CANYON}/intake`, intake.session)).headers.get("location"), "/professional");
  const posting = await w.post(w.inside, suspensionPath(CANYON, intakeGrant), intake.session, { csrf: w.ptoken("suspend", intakeGrant.id, intake.session), reason: "Fictional", version: "none" });
  assert.equal(posting.status, 401);
  assert.equal((await w.start(intake.email, intake.password)).status, "invalid");
});

it("requires a designated reviewer to restore, blocks self-restoration, and records the restoration", async (t) => {
  const w = await web(t);
  const { reviewer, manager, editor } = await team(w);
  const editorGrant = await grantOf(w, editor.email, "LISTING_EDITOR");
  assert.equal((await suspension(w, manager, CANYON, editorGrant)).status, 200);

  const denied = async (response) => { assert.equal(response.status, 403); assert.match(await response.text(), /isn't available/); };
  // The manager who suspended, a colleague, an administrator and a supervisor cannot restore.
  const supervisor = await w.onboard(w.admin.session, address("supervisor.restore"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Saguaro Supervisor");
  for (const actor of [manager, w.admin, supervisor]) {
    await denied(await restoration(w, actor, editorGrant));
    assert.equal((await page(w, "/provider/restorations", actor)).status, 403);
  }
  assert.equal((await reload(w, editorGrant.id)).status, "SUSPENDED");
  // Not by a replayed suspension path either.
  await denied(await w.post(w.inside, `/provider/programs/${CANYON}/colleagues/${editorGrant.id}/restore`, manager.session, { csrf: w.ptoken("restore", editorGrant.id, manager.session), reason: "Fictional", authority: "yes" }));

  const listPage = await page(w, "/provider/restorations", reviewer);
  assert.equal(listPage.status, 200);
  for (const text of ["Fictional Editor One", "Canyon Path Residence", "Suspended", "Fictional: leave pending review", "Restore access"]) assert.ok(listPage.html.includes(text), text);

  // Validation and stale forms change nothing.
  const missing = await restoration(w, reviewer, editorGrant, { reason: "", authority: "" });
  assert.equal(missing.status, 400);
  const text = plain(await missing.text());
  assert.ok(text.includes("Enter a reason") && text.includes("Confirm that you checked this person's current authority"));
  assert.equal((await restoration(w, reviewer, editorGrant, { authority: "" })).status, 400);
  const stale = await restoration(w, reviewer, editorGrant, { version: "none" });
  assert.equal(stale.status, 409);
  assert.match(await stale.text(), /changed after the page was loaded/);
  assert.equal((await reload(w, editorGrant.id)).status, "SUSPENDED");
  assert.equal(await w.db.accessAssignmentChange.count({ where: { action: "RESTORED" } }), 0);

  const ok = await restoration(w, reviewer, editorGrant);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /Access restored for Fictional Editor One \(Listing editor\)/);
  const restored = await reload(w, editorGrant.id);
  assert.equal(restored.status, "ACTIVE");
  assert.equal(restored.suspendedAt, null);
  assert.equal(restored.suspendedById, null);
  assert.equal(restored.suspensionReason, null);
  const history = await historyOf(w, editorGrant.id);
  assert.deepEqual(history.map((c) => [c.action, c.actorPermissionGroup, c.authorityConfirmed]), [["SUSPENDED", "PROVIDER_MANAGER", false], ["RESTORED", "DESIGNATED_REVIEWER", true]]);
  assert.equal(history[1].actorId, (await grantOf(w, reviewer.email, "DESIGNATED_REVIEWER")).accountId);
  // The person signs in again and has the listing responsibilities back, nothing more.
  const back = await w.login(editor.email, editor.password, editor.key);
  assert.equal((await page(w, `/provider/programs/${CANYON}/listing`, back)).status, 200);
  assert.equal((await page(w, `/provider/programs/${CANYON}/intake`, back)).status, 403);
  assert.equal((await restoration(w, reviewer, editorGrant)).status, 409);

  // A reviewer who is also suspended provider staff cannot restore their own access.
  const own = await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: (await grantOf(w, reviewer.email, "DESIGNATED_REVIEWER")).accountId,
    permissionGroup: "LISTING_EDITOR", scopeType: "PROGRAM", programId: CANYON,
    status: "SUSPENDED", suspendedAt: w.now(), suspendedById: ADMIN, suspensionReason: "Fictional test fixture" } });
  const reviewerPage = await page(w, "/provider/restorations", reviewer);
  assert.ok(reviewerPage.html.includes("You can't restore your own access"), "self restoration is explained");
  await denied(await restoration(w, reviewer, own));
  assert.equal((await reload(w, own.id)).status, "SUSPENDED");
  // A second reviewer can.
  const second = await w.onboard(w.admin.session, address("reviewer.second"), "DESIGNATED_REVIEWER", "Fictional Second Reviewer");
  assert.equal((await restoration(w, second, own)).status, 200);
  assert.equal((await reload(w, own.id)).status, "ACTIVE");
});

it("refuses a restoration the current account, organization or dates no longer support", async (t) => {
  const w = await web(t);
  const { reviewer, manager, editor } = await team(w);
  const grant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const accountId = grant.accountId;
  assert.equal((await suspension(w, manager, CANYON, grant)).status, 200);
  const refused = async (text) => {
    const response = await restoration(w, reviewer, grant);
    assert.equal(response.status, 409);
    assert.match(await response.text(), text);
    assert.equal((await reload(w, grant.id)).status, "SUSPENDED");
  };
  await w.db.account.update({ where: { id: accountId }, data: { status: "SUSPENDED" } });
  await refused(/account or organization is not active/);
  assert.match((await page(w, "/provider/restorations", reviewer)).html, /Can't be restored yet: The account is not active/);
  await w.db.account.update({ where: { id: accountId }, data: { status: "ACTIVE" } });
  await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } });
  await refused(/account or organization is not active/);
  await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "ACTIVE" } });
  await w.db.accessAssignment.update({ where: { id: grant.id }, data: { effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: new Date(+w.now() - 1000) } });
  await refused(/effective period has ended/);
  await w.db.accessAssignment.update({ where: { id: grant.id }, data: { effectiveUntil: null } });
  assert.equal((await restoration(w, reviewer, grant)).status, 200);
});

it("never restores suspended access by invitation, registration or a completed enrollment", async (t) => {
  const w = await web(t);
  const { reviewer, manager, editor } = await team(w);
  const grant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const accountId = grant.accountId;
  assert.equal((await suspension(w, manager, CANYON, grant)).status, 200);
  const messages = w.messages.length;
  const assignments = () => w.db.accessAssignment.count({ where: { accountId } });
  const before = await assignments();

  // The same address invited again, for the same or another role, by the manager or by public registration.
  for (const choice of [keyOf("LISTING_EDITOR"), keyOf("INTAKE_STAFF"), keyOf("PROVIDER_MANAGER")]) {
    if (choice !== keyOf("PROVIDER_MANAGER")) await w.access.enrollment({ session: manager.session, email: editor.email, choice, name: "Fictional Editor One", ip: "local" });
    await w.access.enrollment({ session: null, email: editor.email, choice, name: "Fictional Editor One", ip: "local" });
  }
  assert.equal(w.messages.length, messages, "no invitation message is sent for an existing account");
  assert.equal(await assignments(), before);
  assert.equal((await reload(w, grant.id)).status, "SUSPENDED");
  assert.equal(await w.db.professionalAccessCase.count({ where: { recipient: editor.email, status: { in: ["ISSUED", "REVIEW", "VERIFIED"] } } }), 0);

  // An invitation from a manager who has since lost authority cannot be completed by anyone.
  const colleague = await w.invite(manager.session, address("new.hire"), keyOf("INTAKE_STAFF"), "Fictional New Hire");
  await w.approve(reviewer.session, colleague.id);
  const second = await enrollManager(w, reviewer, address("manager.two"), CANYON, "Fictional Manager Two");
  const managerGrant = await grantOf(w, manager.email, "PROVIDER_MANAGER", { scopeType: "PROGRAM" });
  assert.equal((await suspension(w, second, CANYON, managerGrant)).status, 200);
  await assert.rejects(w.approve(manager.session, colleague.id));
  await assert.rejects(w.approve(second.session, colleague.id));
  assert.equal(await w.db.accessAssignment.count({ where: { account: { organizationalEmail: address("new.hire") } } }), 0);
  // The suspended manager keeps no authority and cannot invite.
  await w.access.enrollment({ session: manager.session, email: address("another.hire"), choice: keyOf("INTAKE_STAFF"), name: "Fictional Another Hire", ip: "local" }).catch(() => {});
  assert.equal(w.messages.filter((m) => m.recipient === address("another.hire")).length, 0);
});

it("requires independent verification and the manager's explicit grant for a colleague, in order", async (t) => {
  const w = await web(t);
  const { reviewer, manager } = await team(w);
  const email = address("careful.hire");
  const pending = await w.invite(manager.session, email, keyOf("INTAKE_STAFF"), "Fictional Careful Hire");
  const grants = () => w.db.accessAssignment.count({ where: { account: { organizationalEmail: email } } });
  // Accepting an invitation grants nothing, and the manager alone cannot skip verification.
  assert.equal(await grants(), 0);
  await assert.rejects(w.approve(manager.session, pending.id));
  assert.equal(await grants(), 0);
  // After the reviewer verifies the person, still no access until the manager grants it.
  await w.approve(reviewer.session, pending.id);
  assert.equal(await grants(), 0);
  assert.equal((await w.start(email, pending.password)).status, "invalid");
  // A manager of another program cannot grant it.
  const otherManager = await enrollManager(w, reviewer, address("manager.other"), DESERT, "Fictional Other Manager");
  await assert.rejects(w.approve(otherManager.session, pending.id));
  assert.equal(await grants(), 0);
  await w.approve(manager.session, pending.id);
  const grant = await grantOf(w, email, "INTAKE_STAFF");
  assert.equal(grant.status, "ACTIVE");
  assert.equal(grant.grantedById, (await grantOf(w, manager.email, "PROVIDER_MANAGER")).accountId);
  assert.equal(grant.programId, CANYON);
  const person = await w.login(email, pending.password);
  assert.equal((await page(w, `/provider/programs/${CANYON}/intake`, person)).status, 200);
});

it("derives active verified representation in any provider role and pauses provider interactions only when the last qualifying representative loses access", async (t) => {
  const w = await web(t);
  await setSeededProvidersAside(w);
  const { reviewer, manager, editor, intake } = await team(w);
  const managerGrant = await grantOf(w, manager.email, "PROVIDER_MANAGER");
  const editorGrant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const intakeGrant = await grantOf(w, intake.email, "INTAKE_STAFF");
  const grants = [managerGrant, editorGrant, intakeGrant];
  const snapshot = async () => ({
    listings: await w.db.listingVersion.findMany({ orderBy: { id: "asc" }, select: { id: true, status: true, publishedAt: true, lastValidConfirmationAt: true, unpublishedAt: true } }),
    participation: await w.db.programLocation.findMany({ orderBy: { id: "asc" }, select: { id: true, participationStatus: true, inquiriesEnabled: true, applicationsEnabled: true } }),
  });
  const before = await snapshot();
  const state = async () => (await interactions(w));
  // The reviewer's page lists a participating program with no qualifying representative left.
  const reviewerSeesPause = async () => (await page(w, "/provider/restorations", reviewer)).html.includes("Canyon Path Residence</strong>");
  const SUSPENDED = { status: "SUSPENDED", suspendedAt: w.now(), suspendedById: ADMIN, suspensionReason: "Fictional test fixture" };
  const ACTIVE = { status: "ACTIVE", suspendedAt: null, suspendedById: null, suspensionReason: null };
  const setGrants = (rows, data) => w.db.accessAssignment.updateMany({ where: { id: { in: rows.map((g) => g.id) } }, data });
  const setAccounts = (data) => w.db.account.updateMany({ where: { id: { in: grants.map((g) => g.accountId) } }, data });

  assert.deepEqual(await state(), { available: true, representatives: 3, blockers: [] });
  assert.equal(await reviewerSeesPause(), false);
  assert.ok((await page(w, `/provider/programs/${CANYON}`, editor)).html.includes('status--active">Available'));

  // Losing the last manager does not remove an active verified editor or intake representative, and each
  // remaining role keeps only its own permissions.
  await setGrants([managerGrant], SUSPENDED);
  assert.deepEqual(await state(), { available: true, representatives: 2, blockers: [] });
  assert.equal(await reviewerSeesPause(), false);
  assert.equal((await page(w, `/provider/programs/${CANYON}/listing`, editor)).status, 200);
  assert.equal((await page(w, `/provider/programs/${CANYON}/intake`, intake)).status, 200);
  for (const [actor, path] of [[editor, "intake"], [editor, "colleagues"], [intake, "listing"], [intake, "colleagues"]]) {
    assert.equal((await page(w, `/provider/programs/${CANYON}/${path}`, actor)).status, 403, path);
  }
  // The suspended manager held no other role, so their session ends rather than keeping any access.
  assert.equal((await page(w, `/provider/programs/${CANYON}/colleagues`, manager)).status, 303);
  // Either remaining role alone still represents the program.
  await setGrants([editorGrant], SUSPENDED);
  assert.deepEqual(await state(), { available: true, representatives: 1, blockers: [] });
  await setGrants([editorGrant], ACTIVE);
  await setGrants([intakeGrant], SUSPENDED);
  assert.deepEqual(await state(), { available: true, representatives: 1, blockers: [] });
  // Only when the final qualifying representative is gone do interactions pause.
  await setGrants([editorGrant], SUSPENDED);
  assert.deepEqual(await state(), { available: false, representatives: 0, blockers: ["no-representative"] });
  assert.equal(await reviewerSeesPause(), true);
  await setGrants(grants, ACTIVE);
  assert.deepEqual(await state(), { available: true, representatives: 3, blockers: [] });

  // Each requirement is checked for every role: when none of the three qualifies, interactions pause.
  const lose = async (name, change, undo) => {
    await change();
    assert.deepEqual(await state(), { available: false, representatives: 0, blockers: ["no-representative"] }, name);
    assert.equal(await reviewerSeesPause(), true, name);
    await undo();
    assert.equal((await state()).available, true, "restored: " + name);
    assert.equal(await reviewerSeesPause(), false, "restored: " + name);
  };
  await lose("suspended", () => setGrants(grants, SUSPENDED), () => setGrants(grants, ACTIVE));
  await lose("account suspended", () => setAccounts({ status: "SUSPENDED" }), () => setAccounts({ status: "ACTIVE" }));
  await lose("email not verified", () => setAccounts({ emailVerifiedAt: null }), () => setAccounts({ emailVerifiedAt: new Date("2026-12-05T00:00:00Z") }));
  await lose("organization inactive", () => w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } }),
    () => w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "ACTIVE" } }));
  await lose("effective period ended", () => setGrants(grants, { effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: new Date(+w.now() - 1000) }), () => setGrants(grants, { effectiveUntil: null }));
  await lose("no recorded verification", () => setGrants(grants, { verificationReference: null }), () => setGrants(grants, { verificationReference: "Fictional test fixture" }));
  await lose("not yet effective", () => setGrants(grants, { effectiveFrom: new Date(+w.now() + 3600_000) }), () => setGrants(grants, { effectiveFrom: null }));

  // A single editor who fails one requirement does not count, even next to colleagues who are gone.
  await setGrants([managerGrant, intakeGrant], SUSPENDED);
  await setGrants([editorGrant], { verificationReference: null });
  assert.equal((await state()).available, false);
  await setGrants([editorGrant], { verificationReference: "Fictional test fixture" });
  assert.deepEqual(await state(), { available: true, representatives: 1, blockers: [] });

  // An organization-scoped provider covers each of its programs; another organization's does not.
  await setGrants(grants, SUSPENDED);
  assert.equal((await state()).available, false);
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: ids.accounts.managerDesert, permissionGroup: "INTAKE_STAFF", scopeType: "ORGANIZATION", organizationId: ids.organizations.canyon } });
  assert.deepEqual(await state(), { available: true, representatives: 1, blockers: [] });
  assert.equal((await interactions(w, ids.programLocations.desert)).available, false, "another organization's representative does not represent Desert");

  // Pausing interactions leaves research visibility, freshness, participation settings and holds untouched.
  assert.deepEqual(await snapshot(), before);
  await w.db.accessAssignment.deleteMany({ where: { accountId: ids.accounts.managerDesert, organizationId: ids.organizations.canyon } });
  assert.equal((await state()).available, false);
  const server = await startTestServer({ catalog: createDatabaseCatalog(async () => w.db, { clock: () => new Date("2026-11-24T19:00:00.000Z") }) });
  t.after(server.close);
  const profile = await fetch(`${server.baseUrl}/programs/${ids.programLocations.canyon}`);
  assert.equal(profile.status, 200);
  assert.match(await profile.text(), /Canyon Path Residence/);
  assert.deepEqual(await snapshot(), before);

  // Participation settings still apply on top: research-only and paused locations are never available.
  await setGrants(grants, ACTIVE);
  assert.equal((await state()).available, true);
  await w.db.programLocation.update({ where: { id: ids.programLocations.canyon }, data: { participationStatus: "PAUSED" } });
  assert.deepEqual((await state()).blockers, ["participation-paused"]);
  // A research-only location has its question and application settings off (database CHECK).
  await w.db.programLocation.update({ where: { id: ids.programLocations.canyon }, data: { participationStatus: "RESEARCH_ONLY", inquiriesEnabled: false } });
  assert.deepEqual((await state()).blockers, ["not-participating"]);
  assert.equal(await interactions(w, "00000000-0000-4000-8000-00000000ffff"), null);
  const representatives = await w.db.$transaction((tx) => programRepresentatives(tx, { id: CANYON, organizationId: ids.organizations.canyon }, w.now()));
  assert.deepEqual(representatives.map((r) => r.roles).sort(), [["INTAKE_STAFF"], ["LISTING_EDITOR"], ["PROVIDER_MANAGER"]]);
});

it("loses the last representative by a manager's suspension and tells a reviewer which programs are paused", async (t) => {
  const w = await web(t);
  await setSeededProvidersAside(w);
  // Managers only, so that a manager's suspension is what decides representation here.
  const reviewer = await w.onboard(w.admin.session, address("reviewer.provider"), "DESIGNATED_REVIEWER", "Fictional Provider Reviewer");
  const manager = await enrollManager(w, reviewer, address("manager.one"), CANYON, "Fictional Manager One");
  const second = await enrollManager(w, reviewer, address("manager.second"), CANYON, "Fictional Manager Two");
  assert.equal((await interactions(w)).representatives, 2);
  const secondGrant = await grantOf(w, second.email, "PROVIDER_MANAGER");
  assert.equal((await suspension(w, manager, CANYON, secondGrant)).status, 200);
  assert.deepEqual(await interactions(w), { available: true, representatives: 1, blockers: [] });
  assert.ok(!(await page(w, "/provider/restorations", reviewer)).html.includes("Canyon Path Residence</strong>"));
  // The last representative cannot suspend themselves, and no manager can reach the remaining one.
  const lastGrant = await grantOf(w, manager.email, "PROVIDER_MANAGER");
  assert.equal((await suspension(w, manager, CANYON, lastGrant)).status, 403);
  assert.equal((await interactions(w)).available, true);
  // The reviewer's page reports a program with no active verified representative (here: set aside by the fixture).
  await w.db.accessAssignment.update({ where: { id: lastGrant.id }, data: { status: "SUSPENDED", suspendedAt: w.now(), suspendedById: ADMIN, suspensionReason: "Fictional test fixture" } });
  const reviewerPage = await page(w, "/provider/restorations", reviewer);
  assert.ok(reviewerPage.html.includes("Canyon Path Residence") && reviewerPage.html.includes("Provider interactions are paused"));
  assert.ok(reviewerPage.html.includes("The listing stays searchable"));
  assert.equal((await interactions(w)).available, false);
  // Restoring a representative restores availability, with no separate step.
  assert.equal((await restoration(w, reviewer, lastGrant)).status, 200);
  assert.equal((await interactions(w)).available, true);
});

it("protects every provider form with a token bound to the session, action and assignment, and handles expiry", async (t) => {
  const w = await web(t);
  const { manager, editor } = await team(w);
  const grant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const path = suspensionPath(CANYON, grant);
  const body = { csrf: w.ptoken("suspend", grant.id, manager.session), reason: "Fictional: form check", version: "none" };
  const other = await grantOf(w, manager.email, "PROVIDER_MANAGER", { scopeType: "PROGRAM" });
  for (const bad of [
    { ...body, csrf: "" }, { reason: body.reason, version: "none" }, { ...body, csrf: w.ptoken("restore", grant.id, manager.session) },
    { ...body, csrf: w.ptoken("suspend", grant.id, editor.session) }, { ...body, csrf: w.ptoken("suspend", other.id, manager.session) },
    { ...body, csrf: w.token("suspend", grant.id, manager.session) },
  ]) assert.equal((await w.post(w.inside, path, manager.session, bad)).status, 403);
  assert.equal((await w.get(w.inside, path, manager.session)).status, 403);
  assert.equal((await w.post(w.inside, path, undefined, body)).status, 401);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);

  w.advance(16 * 60_000);
  assert.equal((await w.get(w.inside, `/provider/programs/${CANYON}/colleagues`, manager.session)).headers.get("location"), "/professional");
  const ended = await w.post(w.inside, path, manager.session, body);
  assert.equal(ended.status, 401);
  assert.match(await ended.text(), /Your session ended/);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  assert.equal(await w.db.accessAssignmentChange.count(), 0);
});

it("serializes duplicate, competing and mutual changes so exactly one wins", async (t) => {
  const w = await web(t);
  await setSeededProvidersAside(w);
  const { reviewer, manager, editor } = await team(w);
  const second = await enrollManager(w, reviewer, address("manager.race"), CANYON, "Fictional Manager Race");
  const grant = await grantOf(w, editor.email, "LISTING_EDITOR");
  const call = (actor, target, reason = "Fictional: race") => w.provider.suspend({ token: actor.session, programId: CANYON, assignmentId: target.id, reason, version: "none" });

  assert.deepEqual(settle(await Promise.allSettled([call(manager, grant), call(second, grant), call(manager, grant)])), ["changed", "changed", "ok"]);
  assert.equal(await w.db.accessAssignmentChange.count({ where: { assignmentId: grant.id } }), 1);

  // Two managers suspend each other at the same moment: one change applies, then the other manager has lost
  // authority at the transaction that would have used it. A manager always remains.
  const a = await grantOf(w, manager.email, "PROVIDER_MANAGER");
  const b = await grantOf(w, second.email, "PROVIDER_MANAGER");
  const outcome = settle(await Promise.allSettled([call(manager, b), call(second, a)]));
  assert.equal(outcome[0] === "ok" && ["session", "denied", "changed"].includes(outcome[1]), true, outcome.join());
  const states = [(await reload(w, a.id)).status, (await reload(w, b.id)).status].sort();
  assert.deepEqual(states, ["ACTIVE", "SUSPENDED"]);
  // The surviving manager and the still-active intake colleague (the editor was suspended above) represent the program.
  assert.equal((await interactions(w)).representatives, 2);
  assert.equal(await w.db.accessAssignmentChange.count({ where: { assignmentId: { in: [a.id, b.id] } } }), 1);

  // Two reviewers restore the same suspension: one wins. A stale suspension version loses cleanly.
  const reviewerTwo = await w.onboard(w.admin.session, address("reviewer.race"), "DESIGNATED_REVIEWER", "Fictional Race Reviewer");
  const version = await versionOf(w, grant.id);
  const restore = (actor) => w.provider.restore({ token: actor.session, assignmentId: grant.id, reason: "Fictional: race", authorityConfirmed: true, version });
  assert.deepEqual(settle(await Promise.allSettled([restore(reviewer), restore(reviewerTwo)])), ["changed", "ok"]);
  assert.equal((await reload(w, grant.id)).status, "ACTIVE");
  await assert.rejects(call(manager, grant), (e) => e instanceof StaffProblem && ["changed", "session", "denied"].includes(e.kind));
  assert.equal((await historyOf(w, grant.id)).length, 2);
});

it("keeps provider workspaces closed in production and database configurations", async (t) => {
  const w = await web(t);
  const { reviewer, manager } = await team(w);
  for (const NODE_ENV of ["test", "production"]) {
    const config = testConfig({ NODE_ENV, CATALOG_SOURCE: "database", DATABASE_URL: "postgresql://localhost/unused" });
    const server = await startTestServer({ professionalAuth: w.auth, professionalEnrollment: w.access, staffWorkspaces: w.staff, providerWorkspaces: w.provider, config, approvedDemoWorkstation: true });
    t.after(server.close);
    for (const [path, actor] of [[`/provider/programs/${CANYON}`, manager], [`/provider/programs/${CANYON}/colleagues`, manager], ["/provider/restorations", reviewer], ["/provider", manager]]) {
      assert.equal((await w.get(server.baseUrl, path, actor.session)).status, 403, path);
    }
  }
});

it("keeps applicant content out of provider workspaces", async (t) => {
  const w = await web(t);
  const { manager, editor, intake } = await team(w);
  const hidden = ["000417A", "0090215", "A0007733", "Participant A", "Participant B", "DOC number", "Alex"];
  for (const [actor, paths] of [[manager, ["", "/colleagues"]], [editor, ["", "/listing"]], [intake, ["", "/intake"]]]) {
    for (const path of paths) {
      const { html } = await page(w, `/provider/programs/${CANYON}${path}`, actor);
      for (const secret of hidden) assert.ok(!html.includes(secret), secret);
    }
  }
});
