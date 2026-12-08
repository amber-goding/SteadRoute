import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as fixtures from "../prisma/seed-data.js";
import { createLogger } from "../src/logger.js";
import { checkedInMigrationNames, createHostedHealthChecks, hostedStartupProblems } from "../src/hosted/checks.js";
import { HOSTED_DELIVERY_UNAVAILABLE, createHostedServices, readEnrollmentChoices } from "../src/hosted/services.js";
import { NO_PASSWORD_ONLY, createDatabaseServices, enrollmentChoices, facilityChoiceKey } from "../src/services.js";
import { AccessProblem, passwordOnlyDemoAccounts } from "../src/auth/professional-enrollment.js";
import { StaffProblem } from "../src/staff/workspaces.js";
import { CHOICE, CONDITIONS, supportName } from "../src/provider/listing-reentry.js";
import { allChecks, grantEditor, LOCATION, openRow, phoenixDay, plain, reviewTeam, saveDraft, startDraft, submit } from "./provider-review-fixture.js";
import { address, facilityKey, phrase, setup, web } from "./enrollment-fixture.js";
import { hostedTestEnv, startTestServer, testConfig } from "./helpers.js";

// Deployment plan H2: one shared builder (src/services.js) composes every database-backed service, for the hosted
// entry (src/hosted/services.js) and the local professional demo (scripts/lib/professional-demo.js). Each case uses
// ONE disposable database: PGlite by default, or a disposable PostgreSQL schema when STEADROUTE_TEST_ENGINE=postgresql
// (test/postgresql-harness.js). The local demo, built by the shared builder, enrolls fictional people through the
// existing authorized workflows; a hosted composition built by createHostedServices on the SAME database client then
// serves the hosted web or DOC surface in-process. Everything is fictional. Nothing connects to a hosted service.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAGUARO = fixtures.ids.facilities.saguaro;
const MESQUITE = fixtures.ids.facilities.mesquite;
const CANYON = fixtures.ids.programs.canyon;
const WORDING = "Accepts people returning from incarceration";
const TOKEN_CONDITION = "ZZ-H2-PROPOSED-CONDITION";
const TOKEN_SUPPORT = "ZZ-H2-PROPOSED-SUPPORT";
const silent = createLogger({ silent: true });
const PASSING = async () => ({ status: "pass" });

// The migration history Prisma would have written. The local demo applies the checked-in migrations itself, so the
// test records that history (a labeled test fixture) before running the real hosted startup guard.
async function recordMigrationHistory(db) {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL,
    "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
  const [{ count }] = await db.$queryRawUnsafe('SELECT count(*)::int AS count FROM "_prisma_migrations"');
  if (count > 0) return;
  for (const name of checkedInMigrationNames()) {
    await db.$executeRawUnsafe(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
      VALUES (gen_random_uuid()::text, $1, now(), $2, 1)`, "0".repeat(64), name);
  }
}

// The hosted composition exactly as src/server.js builds it after its startup guards, on the local demo's database and
// on the demo's explicit fixture clock (so sessions are judged at the same instant on both).
async function hosted(t, w, surface) {
  const config = testConfig(hostedTestEnv(surface));
  const getClient = async () => w.db;
  await recordMigrationHistory(w.db);
  assert.deepEqual(await hostedStartupProblems(getClient, { logger: silent }), [], "the shared fictional database passes the real hosted startup guard");
  const services = await createHostedServices({ config, getClient, db: w.db, logger: silent, clock: () => w.now() });
  const server = await startTestServer({ config, checkDatabase: PASSING, checkHosted: createHostedHealthChecks(getClient, { logger: silent }), ...services });
  t.after(server.close);
  const send = (pathname, { method = "GET", cookie, body } = {}) => fetch(server.baseUrl + pathname, {
    method, redirect: "manual", ...(body && { body: new URLSearchParams(body) }), headers: cookie ? { Cookie: cookie } : {},
  });
  return { config, services, base: server.baseUrl, send };
}
// A professional session presented the way a browser would carry it on either address: the hosted production cookie
// name and the local demo's cookie name.
const sessionCookies = (token) => `__Host-steadroute-professional=${token}; demo-enroll-steadroute-professional=${token}`;

// The reentry section of the draft form (a typed policy proposal) as a browser would post it.
const proposal = (w) => ({
  [CHOICE]: "ACCEPTS_WITH_CONDITIONS", [CONDITIONS]: TOKEN_CONDITION,
  [supportName("type")]: "PROVIDER_CONFIRMATION", [supportName("title")]: TOKEN_SUPPORT, [supportName("url")]: "", [supportName("date")]: phoenixDay(w.now()),
});
const ok = (result, label) => assert.equal(result.status, 200, `${label}: ${result.html.slice(0, 300)}`);

describe("the shared builder on one database", () => {
  it("keeps a provider's fictional policy proposal private until a different reviewer publishes it, then shows it in participant search on the hosted web address", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const web_ = await hosted(t, w, "web");
    const publicText = async () => {
      const pages = [`/programs/${LOCATION}`, "/search", `/compare?ids=${LOCATION}`];
      return (await Promise.all(pages.map(async (p) => {
        const response = await web_.send(p);
        assert.equal(response.status, 200, p);
        return plain(await response.text());
      }))).join("\n");
    };
    const profileText = async () => JSON.stringify(await web_.services.catalog.getProfile(LOCATION));

    const before = await publicText();
    assert.ok(before.includes(WORDING) && before.includes("Fictional demonstration"), "the hosted web address shows the published wording under the fictional banner");
    for (const token of [TOKEN_CONDITION, TOKEN_SUPPORT]) assert.equal(before.includes(token), false);

    // The first reviewer also holds a listing editor role for this program, proposes the policy and submits it, through
    // the existing provider routes (local demo, same builder, same database).
    await grantEditor(w, people.reviewer);
    ok(await startDraft(w, people.reviewer), "start");
    ok(await saveDraft(w, people.reviewer, proposal(w)), "save");
    ok(await submit(w, people.reviewer, { groups: [] }), "submit");
    const draft = await openRow(w);
    const pending = await w.db.listingSubmission.findFirst({ where: { listingVersionId: draft.id, outcome: "PENDING" } });
    for (const stage of ["submitted (public pages)", "submitted (service catalog)"]) {
      const text = stage.includes("service") ? await profileText() : await publicText();
      for (const token of [TOKEN_CONDITION, TOKEN_SUPPORT]) assert.equal(text.includes(token), false, `${stage}: ${token}`);
    }

    // Through the HOSTED composition's reviewer workspace (MFA sessions only): the proposer cannot publish their own
    // proposal; a different designated reviewer can.
    const decision = { versionId: draft.id, submissionId: pending.id, revision: String(pending.submittedRevision), body: allChecks() };
    const queue = await web_.services.providerWorkspaces.reviews(people.reviewer2.session);
    assert.ok(JSON.stringify(queue).includes(draft.id), "the second reviewer's hosted queue lists the submission");
    await assert.rejects(web_.services.providerWorkspaces.publish({ token: people.reviewer.session, ...decision }),
      (error) => error instanceof StaffProblem && /another designated reviewer must decide/.test(error.message));
    await assert.rejects(web_.services.providerWorkspaces.publish({ token: people.editor.session, ...decision }),
      (error) => error instanceof StaffProblem && error.kind === "denied", "a listing editor is not a reviewer");
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: draft.id } })).status, "IN_REVIEW");
    assert.equal((await publicText()).includes(TOKEN_CONDITION), false, "still private after the refused attempts");

    const result = await web_.services.providerWorkspaces.publish({ token: people.reviewer2.session, ...decision });
    assert.equal(result.reentry.statement, `${WORDING}, depending on these conditions: ${TOKEN_CONDITION}`);
    const after = await publicText();
    assert.ok(after.includes(`${WORDING}, depending on these conditions: ${TOKEN_CONDITION}`), "participant search and the profile show the published policy");
    assert.ok((await profileText()).includes(TOKEN_CONDITION), "the hosted composition's catalog reads the published version");
    assert.equal(after.includes(TOKEN_SUPPORT), false, "the support record stays private after publication");
    // The local demo's catalog (same builder) reads the same published row.
    assert.ok(JSON.stringify(await w.demo.catalog.getProfile(LOCATION)).includes(TOKEN_CONDITION));
  });

  it("keeps facility scope through the existing authorized workflow, while the hosted DOC and web addresses stay closed to staff", async (t) => {
    const w = await web(t);
    // Administrator invites a Saguaro supervisor; the supervisor invites a Saguaro COIII (local approved workstation).
    const supervisor = await w.onboard(w.admin.session, address("sup.h2"), facilityKey("SUPERVISOR", "saguaro"), "Fictional H2 Supervisor");
    const officer = await w.onboard(supervisor.session, address("officer.h2"), facilityKey("COIII", "saguaro"), "Fictional H2 Officer");
    const own = await w.get(w.inside, `/staff/queue/${SAGUARO}`, officer.session);
    assert.equal(own.status, 200);
    assert.equal((await own.text()).includes("Mesquite"), false);
    assert.equal((await w.get(w.inside, `/staff/queue/${MESQUITE}`, officer.session)).status, 403, "another facility's queue is refused");
    assert.deepEqual((await w.staff.destinations(officer.session)).queues.map((f) => f.id), [SAGUARO], "service level: only the held facility");

    const doc = await hosted(t, w, "doc");
    const web_ = await hosted(t, w, "web");
    const counts = async () => JSON.stringify({ challenges: await w.db.professionalChallenge.count(), sessions: await w.db.professionalSession.count() });
    const before = await counts();
    const staffPaths = ["/staff", `/staff/queue/${SAGUARO}`, `/staff/coverage/${SAGUARO}`, "/professional", "/professional/sign-in", "/professional/access", "/professional/access/manage", "/demo-staff", "/provider"];
    for (const origin of [doc, web_]) {
      for (const p of staffPaths) {
        const response = await origin.send(p, { cookie: sessionCookies(officer.session) });
        assert.equal(response.status, 403, `${origin.config.hostedSurface} ${p}`);
        assert.equal(response.headers.get("set-cookie"), null, `${origin.config.hostedSurface} ${p}`);
      }
      // The COIII's correct password on either address: no challenge, no session, no authenticator setup.
      const signIn = await origin.send("/professional/sign-in", { method: "POST", body: { email: officer.email, password: officer.password } });
      assert.equal(signIn.status, 403);
      assert.equal(signIn.headers.get("set-cookie"), null);
    }
    assert.equal(await counts(), before, "no challenge or session was created on either hosted address");
    const entry = await doc.send("/");
    assert.equal(entry.status, 200);
    assert.match(plain(await entry.text()), /Simulated approved DOC workstation/);

    // Service level: the hosted composition carries no password-only exception, so the COIII's local workstation
    // session is refused (and ended, failing closed) even when presented straight to the service.
    await assert.rejects(doc.services.staffWorkspaces.destinations(officer.session), (error) => error instanceof StaffProblem && error.kind === "session");
    const officerId = (await w.db.account.findUnique({ where: { organizationalEmail: officer.email } })).id;
    assert.equal(await w.db.professionalSession.count({ where: { accountId: officerId } }), 0);
  });

  it("composes enrollment honestly: no fake delivery, no carried-over local exception, choices read from the database", async (t) => {
    const w = await web(t);
    const { services } = await hosted(t, w, "web");
    const sorted = (choices) => [...choices].sort((a, b) => a.key.localeCompare(b.key));
    assert.deepEqual(sorted(await readEnrollmentChoices(w.db)), sorted(enrollmentChoices(fixtures)), "database choices match the fixture choices the local demo uses");

    // A public provider request is issued, then revoked when delivery refuses; no usable token remains.
    const email = address("manager.h2");
    await assert.rejects(services.professionalEnrollment.enrollment({ session: null, email, name: "Fictional H2 Manager", choice: `PROVIDER_MANAGER-${CANYON}`, ip: "fictional" }),
      (error) => error instanceof AccessProblem);
    const cases = await w.db.professionalAccessCase.findMany({ where: { recipient: email } });
    assert.deepEqual(cases.map((c) => [c.status, c.tokenHash]), [["REVOKED", null]]);
    assert.match(HOSTED_DELIVERY_UNAVAILABLE, /presenter mailbox/);

    // The designated local administrator's password-only session does not authorize anything in the hosted composition.
    const before = await w.db.professionalAccessCase.count();
    await assert.rejects(services.professionalEnrollment.enrollment({ session: w.admin.session, email: address("sup2.h2"), name: "Fictional", choice: facilityKey("SUPERVISOR", "saguaro"), ip: "fictional" }),
      (error) => error instanceof AccessProblem);
    assert.equal(await w.db.professionalAccessCase.count(), before);
    for (const flag of ["isDemo", "workstationOnly", "mixedWorkstation"]) assert.equal(services.professionalAuth[flag], false, flag);
  });
});

describe("facility enrollment choices across agencies", () => {
  // The visible options of the invitation form (value and text), as a browser would read them.
  const optionsOf = (html) => [...html.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map(([, value, text]) => ({ value, text: plain(text) }));
  const formCookie = (response) => /steadroute-enrollment-form=([^;]+)/.exec(response.headers.get("set-cookie") ?? "")?.[1];

  it("names each facility option's unique agency code, keys it by facility ID, records the exact facility selected and keeps the first facility's supervisor out", async (t) => {
    const f = await setup(t);
    // A second fictional agency with the SAME display name as the seeded agency and a distinct code, whose facility has
    // the SAME name and code as the seeded Saguaro facility.
    const seededAgency = await f.db.agency.findUnique({ where: { id: fixtures.ids.agency } });
    const seededFacility = await f.db.facility.findUnique({ where: { id: SAGUARO } });
    const agency = await f.db.agency.create({ data: { code: "SECOND-DEMO-AGENCY", name: seededAgency.name, status: "ACTIVE", isFictional: true } });
    const twin = await f.db.facility.create({ data: { agencyId: agency.id, code: seededFacility.code, name: seededFacility.name,
      city: "Tucson", state: "AZ", status: "ACTIVE", isFictional: true } });
    assert.equal(seededAgency.code, "DEMO-AGENCY");
    const choices = await readEnrollmentChoices(f.db);
    assert.equal(new Set(choices.map((c) => c.key)).size, choices.length, "every key is unique");
    for (const role of ["SUPERVISOR", "COIII"]) {
      const same = choices.filter((c) => c.role === role && c.label.includes(`facility code ${seededFacility.code}`));
      assert.deepEqual(same.map((c) => c.key).sort(), [facilityChoiceKey(role, SAGUARO), facilityChoiceKey(role, twin.id)].sort(), role);
      assert.equal(new Set(same.map((c) => c.label)).size, 2, `${role}: the labels differ`);
      for (const c of same) assert.ok(c.label.includes(seededAgency.name), `${role}: both name the shared agency display name`);
    }

    // The enrollment service on the same database with the database's choices. DOC staff sign in on the local approved
    // workstation (the local demo exception), as in the local demo; hosted enrollment routes stay closed.
    const messages = [];
    const { professionalEnrollment: access } = createDatabaseServices({ getClient: async () => f.db, db: f.db, clock: () => f.now(), mfaKey: randomBytes(32),
      passwordOnlyAccount: passwordOnlyDemoAccounts({ administratorId: fixtures.ids.accounts.administrator }), enrollment: { deliver: (m) => messages.push(m), choices } });
    // The local approved-workstation pages (local demo configuration), serving that service.
    const station = await startTestServer({ professionalAuth: f.auth, professionalEnrollment: access, approvedDemoWorkstation: true });
    t.after(station.close);
    const sessionCookie = (session) => `demo-enroll-steadroute-professional=${session}`;
    async function form(session) {
      const response = await fetch(station.baseUrl + "/professional/access/manage", { redirect: "manual", headers: { Cookie: sessionCookie(session) } });
      assert.equal(response.status, 200);
      // Only the invitation form: the page also has recovery and decision forms.
      const html = /<form method="post" action="\/professional\/access\/invite">[\s\S]*?<\/form>/.exec(await response.text())?.[0] ?? "";
      return { browser: formCookie(response), csrf: /name="csrf" value="([^"]+)"/.exec(html)?.[1], options: optionsOf(html) };
    }
    const invite = (session, page, value, email) => fetch(station.baseUrl + "/professional/access/invite", {
      method: "POST", redirect: "manual", headers: { Cookie: `${sessionCookie(session)}; steadroute-enrollment-form=${page.browser}` },
      body: new URLSearchParams({ csrf: page.csrf, choice: value, email, name: "Fictional invited professional" }),
    });
    const caseOf = (id) => f.db.professionalAccessCase.findUnique({ where: { id } });
    const grantOf = (email) => f.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: email } } });
    async function redeemed(message) {
      const password = phrase();
      assert.equal(await access.redeem({ token: message.token, password, confirmation: password, ip: "local" }), true);
      return { id: message.id, email: message.recipient, password };
    }
    const approve = (session, id) => access.review({ session, id, decision: "approve", ...f.evidence });

    // The administrator's visible options tell the two identically named facilities apart by agency code.
    const adminForm = await form(f.admin.session);
    const shown = adminForm.options.filter((o) => o.text.startsWith(`SUPERVISOR · ${seededFacility.name} (facility code ${seededFacility.code};`));
    assert.equal(shown.length, 2);
    const firstOption = shown.find((o) => o.text.includes("agency code DEMO-AGENCY)"));
    const secondOption = shown.find((o) => o.text.includes("agency code SECOND-DEMO-AGENCY)"));
    assert.deepEqual([firstOption?.value, secondOption?.value], [facilityChoiceKey("SUPERVISOR", SAGUARO), facilityChoiceKey("SUPERVISOR", twin.id)],
      "each visible agency code belongs to the facility its value names");
    assert.notEqual(firstOption.text, secondOption.text);

    // Selecting the second option records the second facility's exact ID, on the case and on the approved assignment.
    const issued = await invite(f.admin.session, adminForm, secondOption.value, address("sup.twin"));
    assert.equal(issued.status, 200);
    const twinSupervisor = await redeemed(messages.at(-1));
    assert.equal(twinSupervisor.email, address("sup.twin"));
    assert.deepEqual(await caseOf(twinSupervisor.id).then((c) => [c.permissionGroup, c.scopeId]), ["SUPERVISOR", twin.id]);
    await approve(f.admin.session, twinSupervisor.id);
    assert.deepEqual(await grantOf(twinSupervisor.email).then((g) => [g.permissionGroup, g.scopeType, g.facilityId]), ["SUPERVISOR", "FACILITY", twin.id]);

    // A supervisor of the first facility (through the local demo's own enrollment) sees only their facility's COIII
    // option and cannot invite for, or approve at, the second facility.
    const first = await f.onboard(f.admin.session, address("sup.first"), facilityKey("SUPERVISOR", "saguaro"), "Fictional First Supervisor");
    assert.equal((await grantOf(first.email)).facilityId, SAGUARO);
    const firstForm = await form(first.session);
    assert.deepEqual(firstForm.options.map((o) => o.value), [facilityChoiceKey("COIII", SAGUARO)]);
    assert.ok(firstForm.options[0].text.includes("agency code DEMO-AGENCY)"));
    const casesBefore = await f.db.professionalAccessCase.count();
    const refused = await invite(first.session, firstForm, facilityChoiceKey("COIII", twin.id), address("officer.twin"));
    assert.notEqual(refused.status, 200, "a submitted value for the second facility is refused");
    await assert.rejects(access.enrollment({ session: first.session, email: address("officer.twin"), name: "Fictional", choice: facilityChoiceKey("COIII", twin.id), ip: "local" }),
      (error) => error instanceof AccessProblem);
    assert.equal(await f.db.professionalAccessCase.count(), casesBefore, "no invitation for the second facility");
    assert.equal((await invite(first.session, firstForm, firstForm.options[0].value, address("officer.first"))).status, 200);
    assert.equal((await caseOf(messages.at(-1).id)).scopeId, SAGUARO);

    const twinSession = (await f.login(twinSupervisor.email, twinSupervisor.password)).session;
    await access.enrollment({ session: twinSession, email: address("officer.twin2"), name: "Fictional", choice: facilityChoiceKey("COIII", twin.id), ip: "local" });
    const twinOfficer = await redeemed(messages.at(-1));
    const pending = JSON.stringify(await caseOf(twinOfficer.id));
    await assert.rejects(approve(first.session, twinOfficer.id), (error) => error instanceof AccessProblem);
    assert.equal(JSON.stringify(await caseOf(twinOfficer.id)), pending, "the refused approval changed nothing");
    assert.equal(await grantOf(twinOfficer.email), null);
    await approve(twinSession, twinOfficer.id);
    assert.deepEqual(await grantOf(twinOfficer.email).then((g) => [g.permissionGroup, g.facilityId]), ["COIII", twin.id]);
  });

  it("refuses a choice list whose keys repeat, and a facility without its agency's name and code", () => {
    const agencies = [{ id: "a1", code: "AGENCY-ONE", name: "Agency one (fictional)" }];
    const facility = { id: "f1", agencyId: "a1", code: "SAME", name: "Facility (fictional)" };
    assert.match(enrollmentChoices({ agencies, facilities: [facility], programs: [] }).find((c) => c.role === "COIII").label, /agency code AGENCY-ONE\)$/);
    assert.throws(() => enrollmentChoices({ agencies, facilities: [facility, { ...facility }], programs: [] }), /unique/);
    assert.throws(() => enrollmentChoices({ agencies: [], facilities: [facility], programs: [] }), /agency/);
    assert.throws(() => enrollmentChoices({ agencies: [{ id: "a1", name: "Agency one (fictional)" }], facilities: [facility], programs: [] }), /agency's name and code/);
  });
});

describe("composition rules", () => {
  it("refuses to build the hosted composition outside the hosted profile or without a resolved client", async () => {
    const db = {};
    await assert.rejects(createHostedServices({ config: testConfig(), getClient: async () => db, db, logger: silent }), /hosted fictional demonstration profile/);
    await assert.rejects(createHostedServices({ config: testConfig(hostedTestEnv("web")), getClient: async () => db, logger: silent }), /resolved database client/);
  });

  it("builds the standard set without workspaces or enrollment, and never a password-only exception by default", () => {
    const standard = createDatabaseServices({ getClient: async () => { throw new Error("not used"); }, mfaKey: Buffer.alloc(32, 7) });
    assert.equal(standard.professionalEnrollment, null);
    assert.equal(standard.staffWorkspaces, null);
    assert.equal(standard.providerWorkspaces, null);
    assert.equal(standard.savedPrograms, null);
    assert.equal(standard.professionalAuth.isDemo, false);
    assert.equal(standard.professionalAuth.mixedWorkstation, false);
    assert.equal(NO_PASSWORD_ONLY({ isFictional: true, assignments: [{ permissionGroup: "COIII", scopeType: "FACILITY" }] }), false);
    assert.throws(() => createDatabaseServices({ getClient: async () => ({}), passwordOnlyAccount: () => true }), /sign-in key/);
    assert.throws(() => createDatabaseServices({ getClient: async () => ({}), db: {}, mfaKey: Buffer.alloc(32, 7), enrollment: { choices: [] } }), /delivery function/);
  });

  it("keeps PGlite, fixtures, seeds, in-memory demo stores and the local mailbox out of the hosted runtime's imports", () => {
    // Every module the hosted composition and the shared builder load statically or dynamically, transitively.
    const seen = new Set();
    const bare = new Set();
    const visit = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8");
      for (const [, spec] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)) {
        if (spec.startsWith(".")) visit(path.resolve(path.dirname(file), spec));
        else bare.add(spec);
      }
    };
    visit(path.join(ROOT, "src/hosted/services.js"));
    visit(path.join(ROOT, "src/hosted/checks.js"));
    const files = [...seen].map((file) => path.relative(ROOT, file).replaceAll("\\", "/"));
    assert.ok(files.includes("src/services.js") && files.includes("src/staff/workspaces.js") && files.includes("src/provider/workspaces.js"));
    for (const file of files) {
      assert.ok(file.startsWith("src/"), `outside src: ${file}`);
      assert.doesNotMatch(file, /demo-store|professional-demo|demo-catalog|demo-staff|seed/, file);
    }
    for (const spec of bare) assert.doesNotMatch(spec, /pglite|^pg$/, spec);

    // The entry's own static imports carry none of them either (its demo-catalog branch imports them dynamically, and
    // configuration refuses that branch in the hosted profile).
    const entry = readFileSync(path.join(ROOT, "src/server.js"), "utf8");
    const statics = [...entry.matchAll(/^import .* from ["']([^"']+)["'];$/gm)].map((m) => m[1]);
    for (const spec of statics) assert.doesNotMatch(spec, /pglite|demo|seed|scripts\//, spec);
    assert.match(entry, /import\("\.\/hosted\/services\.js"\)/);
  });
});
