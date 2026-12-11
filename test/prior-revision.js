// Prior-revision upgrade rehearsal (deployment plan section 8, item 8).
//
// Records are created by the application workflows of a pinned earlier revision, the later migrations are applied,
// and the same records are then reopened and used through the current services:
//   1. An isolated checkout of PRIOR_REVISION is written to a new temporary directory from Git's object store with
//      read-only commands (`git ls-tree`, `git cat-file --batch`). Nothing in this repository or its Git data changes.
//      The checkout links this repository's node_modules (the pinned revision declares the same dependency versions)
//      and generates its own Prisma client from its own schema into the checkout.
//   2. On a new database, the pinned revision's migrations, seed fixtures, services, routes, MFA and test helpers create
//      fictional records: enrollment with MFA, supervisor delegation and a capability change, a provider listing change
//      published through review, and a second change returned once and resubmitted (left pending).
//   3. The later migrations from this repository are applied. Every earlier row must keep its earlier column values.
//   4. The current services reopen the same records: people sign in again with their earlier passwords and
//      authenticator secrets; the pending submission is withdrawn and the draft is published through current review;
//      the officer changes the earlier capability record at its next revision.
// The services, routes, migrations, seed data and helpers of each step come from that step's revision. Only the
// wiring that hands them a database client (unchanged between the pinned revision and HEAD) is supplied here, as in
// scripts/lib/professional-demo.js. Every account and record is fictional.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// "Add reviewed publication of provider listing changes": the last revision before the listing lifecycle, reentry
// proposal and waiting-period proposal migrations (four later migrations, three of which drop and re-add
// listing_submissions CHECKs and one of which adds CHECKs to existing listing_wait_periods rows).
export const PRIOR_REVISION = "abc148d4d26b8e419f910f342789b06d5599429f";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const COOKIE = "demo-enroll-steadroute-professional";
const START = Date.parse("2026-12-05T19:00:00Z");

const git = (args, options = {}) => spawnSync("git", args, { cwd: ROOT, maxBuffer: 256 * 1024 * 1024, ...options });

// False, or the reason the rehearsal cannot run (for example a shallow clone without the pinned revision).
export function priorRevisionSkip() {
  const found = git(["cat-file", "-e", `${PRIOR_REVISION}^{commit}`]);
  if (found.error) return "Git is not available, so the pinned prior revision could not be checked out; this rehearsal did not run.";
  if (found.status !== 0) return `The pinned prior revision ${PRIOR_REVISION.slice(0, 7)} is not in this clone; this rehearsal did not run.`;
  return false;
}

// Writes the pinned revision's tracked files to a new temporary directory and generates its Prisma client there.
export function checkoutRevision(sha = PRIOR_REVISION) {
  const dir = mkdtempSync(path.join(tmpdir(), "steadroute-prior-"));
  const root = path.join(dir, "checkout");
  const link = path.join(root, "node_modules");
  const cleanup = () => {
    // Remove the link itself first, so a recursive removal can never reach this repository's node_modules.
    if (existsSync(link) || (() => { try { return lstatSync(link).isSymbolicLink(); } catch { return false; } })()) unlinkSync(link);
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const tree = git(["ls-tree", "-r", "-z", sha]);
    assert.equal(tree.status, 0, "git ls-tree failed for the pinned revision");
    const files = tree.stdout.toString("utf8").split("\0").filter(Boolean).map((entry) => {
      const [meta, file] = entry.split("\t");
      const [mode, type, object] = meta.split(" ");
      return { mode, type, object, file };
    }).filter((entry) => entry.type === "blob" && entry.mode !== "120000");
    const batch = git(["cat-file", "--batch"], { input: files.map((f) => f.object).join("\n") + "\n" });
    assert.equal(batch.status, 0, "git cat-file failed for the pinned revision");
    let offset = 0;
    for (const entry of files) {
      const newline = batch.stdout.indexOf(0x0a, offset);
      const [object, , size] = batch.stdout.subarray(offset, newline).toString("utf8").split(" ");
      assert.equal(object, entry.object);
      const start = newline + 1;
      const target = path.join(root, ...entry.file.split("/"));
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, batch.stdout.subarray(start, start + Number(size)));
      offset = start + Number(size) + 1;
    }
    symlinkSync(path.join(ROOT, "node_modules"), link, process.platform === "win32" ? "junction" : "dir");
    // The pinned revision's own `prisma generate`, into the checkout only. No database URL and no update check.
    const { DATABASE_URL: _app, TEST_DATABASE_URL: _test, ...env } = process.env;
    const generated = spawnSync(process.execPath, [path.join(ROOT, "node_modules", "prisma", "build", "index.js"), "generate"],
      { cwd: root, env: { ...env, CHECKPOINT_DISABLE: "1" }, encoding: "utf8", timeout: 120000 });
    assert.equal(generated.status, 0, `prisma generate for the pinned revision failed:\n${(generated.stdout + generated.stderr).slice(-2000)}`);
    assert.ok(existsSync(path.join(root, "src", "generated", "prisma", "client.ts")), "the pinned revision's client was generated in the checkout");
    return { root, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

// The modules of one revision, loaded from its own source tree.
export async function loadRevision(root) {
  const load = (file) => import(pathToFileURL(path.join(root, file)).href);
  const [client, fixtures, seed, store, professionalStore, auth, enrollment, secrets, staff, provider, tokens, helpers, mfa, review, drafts, catalog] = await Promise.all([
    load("src/generated/prisma/client.ts"), load("prisma/seed-data.js"), load("prisma/seed-apply.js"), load("src/auth/database-store.js"),
    load("src/auth/professional-database.js"), load("src/auth/professional-auth.js"), load("src/auth/professional-enrollment.js"),
    load("src/auth/secrets.js"), load("src/staff/workspaces.js"), load("src/provider/workspaces.js"), load("src/auth/browser-tokens.js"),
    load("test/helpers.js"), load("test/professional-fixtures.js"), load("test/provider-review-fixture.js"), load("test/provider-draft-fixture.js"),
    load("src/catalog/database-catalog.js"),
  ]);
  const migrationsDir = path.join(root, "prisma", "migrations");
  const migrations = readdirSync(migrationsDir).filter((name) => /^\d{14}_/.test(name)).sort()
    .map((name) => ({ name, sql: readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8") }));
  return { root, PrismaClient: client.PrismaClient, fixtures, applyFixtures: seed.applyFixtures, store, professionalStore, auth, enrollment,
    secrets, staff, provider, tokens, helpers, mfa, review, drafts, catalog, migrations };
}

// The role choices the earlier revisions' enrollment demo offered, facility keys by code (the current list in
// src/services.js keys facilities by ID). The earlier revision's services are driven with their own list.
function choicesFrom(fixtures) {
  const choices = [];
  for (const role of ["DESIGNATED_REVIEWER", "SENSITIVE_QUESTION_REVIEWER"]) {
    choices.push({ key: role, label: role === "DESIGNATED_REVIEWER" ? "Platform reviewer" : "Sensitive-question reviewer", role, scopeId: null, scopeType: "PLATFORM" });
  }
  for (const facility of fixtures.facilities) {
    for (const role of ["SUPERVISOR", "COIII"]) choices.push({ key: `${role}-${facility.code}`, role, label: `${role} · ${facility.name}`, scopeType: "FACILITY", scopeId: facility.id });
  }
  for (const program of fixtures.programs) {
    for (const role of ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"]) choices.push({
      key: `${role}-${program.id}`, role, label: `${role.replaceAll("_", " ").toLowerCase()} · ${program.name}`,
      scopeType: "PROGRAM", scopeId: program.id, organizationId: program.organizationId,
    });
  }
  return choices;
}

// One revision's services on a database client, wired as the enrollment demo wires them, behind an approved-workstation
// listener, with helpers shaped like test/enrollment-fixture.js so that revision's own test helpers can drive it.
async function workstation(t, m, { db, key, clock, messages, adminPassword }) {
  const { consumeAttempt } = m.store.createDatabaseParticipantStore(async () => db);
  const passwordOnlyAccount = m.enrollment.passwordOnlyDemoAccounts({ administratorId: m.fixtures.ids.accounts.administrator });
  const services = {
    professionalAuth: m.auth.createProfessionalAuth(m.professionalStore.createProfessionalDatabaseStore(async () => db, consumeAttempt),
      { key, isDemo: true, passwordOnlyAccount, clock: clock.date }),
    professionalEnrollment: m.enrollment.createProfessionalEnrollment({ db, deliver: (message) => messages.push(message), choices: choicesFrom(m.fixtures),
      operatorId: null, consumeAttempt, passwordOnlyAccount, clock: clock.date }),
    staffWorkspaces: m.staff.createStaffWorkspaces({ db, passwordOnlyAccount, clock: clock.date }),
    providerWorkspaces: m.provider.createProviderWorkspaces({ db, passwordOnlyAccount, clock: clock.date }),
  };
  const server = await m.helpers.startTestServer({ ...services, approvedDemoWorkstation: true });
  t.after(server.close);
  const auth = services.professionalAuth;
  const access = services.professionalEnrollment;
  const start = (email, password) => auth.start({ email, password, ip: "fictional" });
  async function login(email, password, setupKey) {
    clock.advance(30_000);
    const begun = await start(email, password);
    assert.equal(begun.status, "ok", `sign-in for ${email}`);
    if (begun.passwordComplete) return { session: begun.token };
    const keyInUse = setupKey ?? (await auth.inspectChallenge(begun.token)).setupKey;
    const result = await auth.verifyFactor({ token: begun.token, code: m.mfa.authenticatorCode(keyInUse, clock.now()), method: "authenticator" });
    assert.equal(result.status, "ok", `authenticator for ${email}`);
    return { session: result.token, key: keyInUse };
  }
  const evidence = { evidence: "Fictional organization record verified", contact: "Fictional independently listed office" };
  async function invite(session, email, choice, name = "Fictional professional") {
    const password = randomBytes(18).toString("hex");
    await access.enrollment({ session, email, choice, name, ip: "local" });
    const { token, id } = messages.at(-1);
    assert.equal(await access.redeem({ token, password, confirmation: password, ip: "local" }), true);
    return { password, id, email };
  }
  const approve = (session, id) => access.review({ session, id, decision: "approve", ...evidence });
  async function onboard(session, email, choice, name) {
    const pending = await invite(session, email, choice, name);
    await approve(session, pending.id);
    return { ...pending, ...await login(email, pending.password) };
  }
  const cookie = (token) => (token ? { Cookie: `${COOKIE}=${token}` } : {});
  const w = {
    db, ...services, staff: services.staffWorkspaces, inside: server.baseUrl, messages, login, invite, approve, onboard,
    now: clock.now, advance: clock.advance,
    get: (origin, route, token, headers = {}) => fetch(origin + route, { redirect: "manual", headers: { ...cookie(token), ...headers } }),
    post: (origin, route, token, body) => fetch(origin + route, { method: "POST", redirect: "manual", body: new URLSearchParams(body), headers: cookie(token) }),
    token: (action, id, session) => m.tokens.actionToken(`staff-${action}-${id}`, session),
    ptoken: (action, id, session) => m.tokens.actionToken(`provider-${action}-${id}`, session),
  };
  if (adminPassword) w.admin = await login("administrator@fictional-demo.example", adminPassword);
  return w;
}

const ok = (result, label) => assert.equal(result.status, 200, `${label}: ${result.status} ${String(result.html ?? "").slice(0, 300)}`);

// Every row of every table, as JSON of the given columns (all columns when omitted), sorted, per table.
async function snapshot(store, columnsByTable) {
  const tables = columnsByTable ? Object.keys(columnsByTable) : (await store.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' ORDER BY 1",
  )).map((row) => row.table_name);
  const out = {};
  for (const table of tables) {
    const rows = await store.query(`SELECT * FROM "${table}"`);
    const columns = columnsByTable?.[table] ?? (await store.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position", [table],
    )).map((row) => row.column_name);
    out[table] = { columns, rows: rows.map((row) => JSON.stringify(columns.map((column) => row[column]), (_, value) => (typeof value === "bigint" ? `${value}` : value))).sort() };
  }
  return out;
}

// The rehearsal on a database factory (PGlite or a disposable PostgreSQL schema).
export async function rehearsePriorRevision(t, database) {
  const checkout = checkoutRevision();
  t.after(checkout.cleanup);
  const [prior, current] = [await loadRevision(checkout.root), await loadRevision(ROOT)];
  const store = await database();
  t.after(store.close);
  let time = START;
  const clock = { now: () => new Date(time), date: () => new Date(time), advance: (ms) => { time += ms; } };
  const key = randomBytes(32);
  const messages = [];
  const { ids } = prior.fixtures;
  const SAGUARO = ids.facilities.saguaro;

  // The earlier migrations are exactly the start of today's list, byte for byte (line endings aside).
  const later = current.migrations.slice(prior.migrations.length);
  const lf = (text) => text.replaceAll("\r\n", "\n");
  assert.deepEqual(prior.migrations.map((m) => m.name), current.migrations.slice(0, prior.migrations.length).map((m) => m.name));
  for (const [index, migration] of prior.migrations.entries()) assert.equal(lf(migration.sql), lf(current.migrations[index].sql), `${migration.name} changed since the pinned revision`);
  assert.deepEqual(later.map((m) => m.name), ["20261212120000_listing_lifecycle_statuses", "20261212120100_listing_draft_lifecycle",
    "20261213120000_listing_reentry_proposals", "20261214120000_listing_wait_proposals", "20261215120000_hosted_workstation_grants",
    "20261216120000_hosted_presenter_mailbox", "20261217120000_participant_inquiry_drafts",
    "20261218120000_inquiry_consent_statuses", "20261218120100_inquiry_consent_review_queue",
    "20261219120000_inquiry_review_outcomes", "20261219120100_inquiry_review_decisions",
    "20261220120000_first_listing_publication", "20261220120100_first_listing_review_repairs", "20261221120000_application_forms",
    "20261222120000_participant_application_drafts", "20261223120000_participant_planning_information"]);

  // The two module sets really are different revisions: the lifecycle workflow and its table exist only in the current one.
  assert.equal(prior.review.withdraw, undefined, "the pinned revision's helpers have no withdrawal");
  assert.equal(typeof current.review.withdraw, "function");
  assert.notEqual(prior.PrismaClient, current.PrismaClient);

  // ---- The pinned revision: schema, seed and workflows.
  for (const migration of prior.migrations) await store.exec(migration.sql);
  const priorDb = store.client(prior.PrismaClient);
  assert.equal(priorDb.listingLifecycleEvent, undefined, "the pinned revision's client predates listing_lifecycle_events");
  await priorDb.$transaction((tx) => prior.applyFixtures(tx, prior.fixtures), { timeout: 60000 });
  await priorDb.facility.update({ where: { id: SAGUARO }, data: { inquiriesEnabled: true, applicationsEnabled: false } });
  await priorDb.facility.update({ where: { id: ids.facilities.mesquite }, data: { inquiriesEnabled: true, applicationsEnabled: true } });
  const adminPassword = randomBytes(18).toString("hex");
  await priorDb.professionalCredential.create({ data: { accountId: ids.accounts.administrator, passwordHash: await prior.secrets.hashParticipantPassword(adminPassword) } });
  const w = await workstation(t, prior, { db: priorDb, key, clock, messages, adminPassword });
  const H = prior.review;
  const address = (name) => `${name}@fictional-demo.example`;

  const people = await H.reviewTeam(w);
  const published = await H.submitted(w, people);
  ok(await H.publishChanges(w, people.reviewer, published.id), "earlier revision: publish the first change");
  ok(await H.startDraft(w, people.editor), "earlier revision: start the second change");
  ok(await H.saveDraft(w, people.editor, { ...H.COST, recurringAmount: "195" }), "earlier revision: save");
  ok(await H.submit(w, people.editor), "earlier revision: submit");
  const pending = await H.openRow(w);
  ok(await H.returnChanges(w, people.reviewer2, pending.id), "earlier revision: return for changes");
  ok(await H.submit(w, people.editor, { groups: [] }), "earlier revision: resubmit");

  const supervisor = await w.onboard(w.admin.session, address("sup.prior"), "SUPERVISOR-SAGUARO", "Fictional Prior Supervisor");
  const officer = await w.onboard(supervisor.session, address("officer.prior"), "COIII-SAGUARO", "Fictional Prior Officer");
  const grant = await priorDb.accessAssignment.findFirst({ where: { account: { organizationalEmail: officer.email }, permissionGroup: "COIII" } });
  const delegated = await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/delegate`, supervisor.session,
    { csrf: w.token("delegate", grant.id, supervisor.session), reason: "Fictional: completed permission training" });
  assert.equal(delegated.status, 200, "earlier revision: delegation");
  const profile = await priorDb.participantProfile.findUnique({ where: { accountId: ids.accounts.participantA } });
  const capability = await priorDb.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: profile.id, facilityId: SAGUARO } } });
  await w.staff.setCapability({ token: officer.session, facilityId: SAGUARO, profileId: profile.id, kind: "applications", enabled: true,
    reason: "Fictional: reviewed with the participant", revision: capability.revision });

  // What the earlier workflows recorded.
  const outcomes = async (db, versionId) => (await db.listingSubmission.findMany({ where: { listingVersionId: versionId }, orderBy: { submittedRevision: "asc" } })).map((s) => s.outcome);
  assert.deepEqual(await outcomes(priorDb, published.id), ["PUBLISHED"]);
  assert.deepEqual(await outcomes(priorDb, pending.id), ["CHANGES_REQUESTED", "PENDING"]);
  assert.equal((await priorDb.listingVersion.findUnique({ where: { id: published.id } })).status, "PUBLISHED");
  assert.equal(await priorDb.capabilityDelegation.count({ where: { assignmentId: grant.id, revokedAt: null } }), 1);
  const capabilityBefore = await priorDb.participantCapability.findUnique({ where: { id: capability.id } });
  assert.equal(capabilityBefore.revision, capability.revision + 1);

  // ---- The later migrations, over the records the earlier workflows created.
  const before = await snapshot(store);
  assert.ok(!("listing_lifecycle_events" in before), "the snapshot is of the earlier schema");
  for (const [table, minimum] of [["listing_submissions", 3], ["listing_review_checks", 6], ["listing_draft_edits", 2], ["professional_credentials", 9],
    ["professional_sessions", 9], ["capability_delegations", 1], ["participant_capability_changes", 2], ["professional_access_cases", 8]]) {
    assert.ok(before[table].rows.length >= minimum, `${table} holds the earlier workflows' records (${before[table].rows.length})`);
  }
  for (const migration of later) await store.exec(migration.sql);
  const columns = Object.fromEntries(Object.entries(before).map(([table, value]) => [table, value.columns]));
  const after = await snapshot(store, columns);
  for (const [table, value] of Object.entries(before)) assert.deepEqual(after[table].rows, value.rows, `${table}: every earlier row keeps its earlier values`);
  const unvalidated = await store.query("SELECT conname FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND NOT convalidated");
  assert.deepEqual(unvalidated, [], "every constraint validated against the existing rows");

  // ---- The current services reopen the same records.
  const db = store.db;
  const now = await workstation(t, current, { db, key, clock, messages });
  const C = current.review;
  const editor = { ...people.editor, ...await now.login(people.editor.email, people.editor.password, people.editor.key) };
  const reviewer = { ...people.reviewer, ...await now.login(people.reviewer.email, people.reviewer.password, people.reviewer.key) };
  const officerNow = { ...officer, ...await now.login(officer.email, officer.password) };

  // The submission left pending by the earlier revision is withdrawn with the current lifecycle workflow.
  ok(await C.withdraw(now, editor), "current: withdraw the earlier pending submission");
  const withdrawn = await db.listingVersion.findUnique({ where: { id: pending.id } });
  assert.deepEqual([withdrawn.status, withdrawn.revision], ["DRAFT", pending.revision + 2]);
  assert.deepEqual(await outcomes(db, pending.id), ["CHANGES_REQUESTED", "WITHDRAWN"]);
  const events = await db.listingLifecycleEvent.findMany({ where: { listingVersionId: pending.id } });
  assert.deepEqual(events.map((e) => [e.action, e.actorId]), [["WITHDRAWN", (await db.account.findUnique({ where: { organizationalEmail: editor.email } })).id]]);
  // The current review page shows the earlier decision.
  const history = await C.review(now, reviewer, pending.id);
  assert.equal(history.status, 200);
  assert.ok(history.html.includes("Please confirm the weekly amount with the office."), "the earlier reviewer's reason is shown");

  // The same draft is edited, submitted and published through the current review, replacing the earlier publication.
  ok(await C.saveDraft(now, editor, { ...C.COST, recurringAmount: "205" }), "current: save");
  ok(await C.submit(now, editor), "current: submit");
  ok(await C.publishChanges(now, reviewer, pending.id), "current: publish");
  assert.deepEqual(await outcomes(db, pending.id), ["CHANGES_REQUESTED", "WITHDRAWN", "PUBLISHED"]);
  assert.equal((await db.listingVersion.findUnique({ where: { id: published.id } })).status, "SUPERSEDED");
  const listings = await current.catalog.createDatabaseCatalog(async () => db, { clock: clock.now }).listPublished();
  const canyon = listings.find((listing) => listing.programLocationId === ids.programLocations.canyon);
  assert.deepEqual([canyon.listingVersionId, canyon.recurringCost.maxCents], [pending.id, 20500]);

  // The officer's earlier delegation still authorizes the current capability service, at the earlier record's next revision.
  const change = (revision) => now.staff.setCapability({ token: officerNow.session, facilityId: SAGUARO, profileId: profile.id, kind: "inquiries",
    enabled: !capabilityBefore.inquiriesEnabled, reason: "Fictional: reviewed again with the participant", revision });
  await assert.rejects(change(capabilityBefore.revision - 1), (error) => error.kind === "changed");
  await change(capabilityBefore.revision);
  const record = await db.participantCapability.findUnique({ where: { id: capability.id } });
  assert.equal(record.revision, capabilityBefore.revision + 1);
  const changes = await db.participantCapabilityChange.findMany({ where: { capabilityId: capability.id }, orderBy: { revision: "asc" } });
  assert.deepEqual(changes.map((c) => c.revision), Array.from({ length: record.revision }, (_, index) => index + 1));
  const last = changes.at(-1);
  assert.deepEqual([last.previousInquiriesEnabled, last.previousApplicationsEnabled, last.inquiriesEnabled, last.applicationsEnabled],
    [capabilityBefore.inquiriesEnabled, capabilityBefore.applicationsEnabled, record.inquiriesEnabled, record.applicationsEnabled]);
  return { prior: PRIOR_REVISION, later: later.map((m) => m.name) };
}
