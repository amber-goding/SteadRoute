import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as fixtures from "../prisma/seed-data.js";
import { applyFixtures } from "../prisma/seed-apply.js";
import { applyMigrations } from "../scripts/lib/migrations.js";
import { createPgliteDatabase } from "../scripts/lib/professional-demo.js";
import { ADMINISTRATOR_EMAIL, HOSTED_BASELINE_REFERENCE, InitializationRefused, initializeHostedDemo, reportLines } from "../scripts/lib/hosted-init.js";
import { runCommand } from "../scripts/lib/hosted-init-command.js";
import { freshnessExpiresAt } from "../src/catalog/freshness.js";
import { loadConfig } from "../src/config.js";
import { hostedTestEnv } from "./helpers.js";
import { demoDocAccount } from "../src/auth/professional-enrollment.js";
import { createDatabaseServices, facilityChoiceKey } from "../src/services.js";
import { readEnrollmentChoices } from "../src/hosted/services.js";
import { authenticatorCode } from "./professional-fixtures.js";
import { fixtureDatabase, selectedEngine } from "./postgresql-harness.js";
import { browser, formValue, hostedSurface, recordMigrationHistory } from "./hosted-fixture.js";

// Deployment plan H4 (D2, D7): the manual, guarded initialization of the hosted fictional demonstration database.
// Each case uses ONE disposable fictional database (PGlite by default; a disposable PostgreSQL schema with
// STEADROUTE_TEST_ENGINE=postgresql), migrated with the checked-in migrations, with Prisma's migration history recorded
// as a labeled test fixture. Time is an explicit fixture clock, set after the seed's own listings would already have
// expired (January 18, 2027), so a stale baseline cannot pass. The hosted web and DOC compositions serve in-process on
// 127.0.0.1 exactly as src/server.js builds them. Nothing connects to a hosted service and no message is sent.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUN_AT = "2027-03-10T15:30:00.000Z";
const PASSPHRASE = "fictional h4 administrator passphrase";
const WEB_SESSION = "__Host-steadroute-professional";
const PROGRAMS = ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"];
const { ids } = fixtures;
const versionId = (n) => fixtures.seedId(13, n);
const engine = selectedEngine();

async function database(t, { history = true } = {}) {
  const store = await (fixtureDatabase() ?? createPgliteDatabase)();
  t.after(store.close);
  await applyMigrations(store.exec);
  if (history) await recordMigrationHistory(store.db);
  let time = Date.parse(RUN_AT);
  return { store, db: store.db, now: () => new Date(time), advance: (ms) => { time += ms; }, at: (iso) => { time = Date.parse(iso); } };
}

// Every row of every table in the current schema, as sorted JSON text: equal snapshots mean nothing was written.
async function snapshot(db) {
  const tables = await db.$queryRaw`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename`;
  const out = {};
  for (const { name } of tables) out[name] = (await db.$queryRawUnsafe(`SELECT to_jsonb(t)::text AS row FROM "${name}" t`)).map((r) => r.row).sort();
  return out;
}

// A passphrase source that records whether it was asked.
function passphrase(value = PASSPHRASE) {
  const reader = async () => { reader.calls += 1; return value; };
  reader.calls = 0;
  return reader;
}
const neverAsked = async () => { throw new Error("The passphrase must not be asked for."); };

const initialize = (w, options = {}) => initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: passphrase(), ...options });

async function signIn(b, email, password) {
  const page = await b.get("/professional/sign-in");
  return b.post("/professional/sign-in", { csrf: /name="csrf" value="([^"]+)"/.exec(page.html)?.[1] ?? "none", email, password });
}
const setupKeyOf = (html) => /<code id="authenticator-setup-key">([^<]+)<\/code>/.exec(html)?.[1]?.replaceAll(" ", "") ?? null;

describe("hosted fictional demo initialization", () => {
  it("creates a fresh, verified baseline with coherent simulated dates, the facility settings, pending Participant C and one administrator credential", async (t) => {
    const w = await database(t);
    const reader = passphrase();
    const report = await initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: reader });
    assert.equal(report.status, "initialized");
    assert.equal(report.written, true);
    assert.deepEqual(report.problems, []);
    assert.equal(reader.calls, 1);
    // 108 whole days from the seed's "as of" instant (November 21, 2026 16:00 UTC) to the run, which is 30 minutes
    // short of the 109th day.
    assert.equal(report.offsetDays, 108);

    // Simulated dates keep the seed's spacing and times of day, and end before the run.
    const version = (n) => w.db.listingVersion.findUnique({ where: { id: versionId(n) } });
    const canyon = await version(2);
    const desert = await version(4);
    const canyonEarlier = await version(1);
    assert.equal(canyon.reviewedAt.toISOString(), "2027-03-07T17:00:00.000Z");
    assert.equal(canyon.lastValidConfirmationAt.toISOString(), "2027-03-07T17:00:00.000Z");
    // Desert Crossing: reviewed and published 14 days before its later valid confirmation, as in the seed.
    assert.equal(desert.reviewedAt.toISOString(), "2027-02-21T17:00:00.000Z");
    assert.equal(desert.publishedAt.toISOString(), "2027-02-21T17:00:00.000Z");
    assert.equal(desert.lastValidConfirmationAt.toISOString(), "2027-03-07T17:00:00.000Z");
    assert.equal(canyonEarlier.status, "SUPERSEDED");
    assert.equal(canyonEarlier.reviewedAt.toISOString(), "2027-01-17T17:00:00.000Z");
    const rates = await w.db.sourceEvidence.findUnique({ where: { id: fixtures.seedId(14, 2) } });
    assert.equal(rates.retrievedAt.toISOString(), "2027-03-06T18:00:00.000Z", "retrieved the day before its review");
    const desertSupport = await w.db.listingReentryFact.findFirst({ where: { listingVersionId: versionId(4) } });
    assert.equal(desertSupport.supportDatedAt.toISOString(), "2027-02-21T17:00:00.000Z");
    const adminGrant = await w.db.accessAssignment.findFirst({ where: { grantSource: "SETUP_COMMAND" } });
    assert.equal(adminGrant.grantedAt.toISOString(), "2026-08-17T16:00:00.000Z");
    const coiiiGrant = await w.db.accessAssignment.findUnique({ where: { id: fixtures.seedId(4, 1) } });
    assert.equal(coiiiGrant.grantedAt.toISOString(), "2027-02-19T16:00:00.000Z");
    const alex = await w.db.participantProfile.findUnique({ where: { accountId: ids.accounts.participantA } });
    assert.equal(alex.releaseDate.toISOString().slice(0, 10), "2027-07-01", "the estimated release stays in the future");
    // The seed's own listings would have expired before this run; the baseline's have 57 days left.
    assert.ok(+freshnessExpiresAt(fixtures.listingVersions[1]) < +w.now());
    assert.equal(report.earliestExpiry.toISOString(), "2027-05-06T17:00:00.000Z");
    assert.equal(report.publishedFixtureListings, 4);
    assert.equal(report.freshFixtureListings, 4);

    // Exact contents: the fixtures, all fictional, and the administrator's password credential only.
    assert.equal(await w.db.account.count(), fixtures.accounts.length);
    assert.equal(await w.db.listingVersion.count(), fixtures.listingVersions.length);
    assert.equal(await w.db.accessAssignment.count(), fixtures.accessAssignments.length);
    for (const delegate of ["agency", "facility", "account", "organization", "location"]) {
      assert.equal(await w.db[delegate].count({ where: { isFictional: false } }), 0, delegate);
    }
    const setupGrants = await w.db.accessAssignment.findMany({ where: { grantSource: "SETUP_COMMAND" } });
    assert.deepEqual(setupGrants.map((a) => [a.accountId, a.permissionGroup, a.status, a.grantedById, a.verificationReference]),
      [[ids.accounts.administrator, "ADMINISTRATOR", "ACTIVE", null, HOSTED_BASELINE_REFERENCE]]);
    const credentials = await w.db.professionalCredential.findMany();
    assert.equal(credentials.length, 1);
    assert.equal(credentials[0].accountId, ids.accounts.administrator);
    assert.deepEqual([credentials[0].authenticatorCiphertext, credentials[0].confirmedAt], [null, null], "the authenticator is set up through hosted web sign-in");
    assert.ok(!credentials[0].passwordHash.includes(PASSPHRASE));
    for (const delegate of ["professionalRecoveryCode", "professionalChallenge", "professionalSession", "workstationGrant", "professionalAccessCase", "participantCredential", "participantAccessCode"]) {
      assert.equal(await w.db[delegate].count(), 0, delegate);
    }

    // Facility settings and Participant C.
    const facility = (id) => w.db.facility.findUnique({ where: { id }, select: { inquiriesEnabled: true, applicationsEnabled: true } });
    assert.deepEqual(await facility(ids.facilities.saguaro), { inquiriesEnabled: true, applicationsEnabled: false });
    assert.deepEqual(await facility(ids.facilities.mesquite), { inquiriesEnabled: true, applicationsEnabled: true });
    const c = await w.db.account.findUnique({ where: { id: ids.accounts.participantC } });
    assert.deepEqual([c.status, c.activatedAt, c.docNumber], ["PENDING", null, "A0007733"]);

    // The report never carries the passphrase or its hash.
    const printed = reportLines(report).join("\n");
    assert.match(printed, /Verification passed/);
    assert.match(printed, /Saguaro|SAGUARO/);
    assert.ok(!printed.includes(PASSPHRASE) && !printed.includes(credentials[0].passwordHash));

    // The real hosted startup guard accepts the baseline, and web serves its four fictional listings.
    const web = await hostedSurface(t, w, "web");
    const results = await web.send("/search");
    assert.equal(results.status, 200);
    const html = await results.text();
    for (const name of PROGRAMS) assert.match(html, new RegExp(name));
  });

  it("keeps the normal day-60 expiry, and a repeat run after expiry refreshes nothing", async (t) => {
    const w = await database(t);
    await initialize(w);
    const web = await hostedSurface(t, w, "web");
    const listed = async () => {
      const html = await (await web.send("/search")).text();
      return PROGRAMS.filter((name) => html.includes(name));
    };
    w.at("2027-05-06T16:59:59.999Z");
    assert.deepEqual(await listed(), PROGRAMS, "one millisecond before day 60");
    assert.equal((await web.send(`/programs/${ids.programLocations.canyon}`)).status, 200);
    w.at("2027-05-06T17:00:00.000Z");
    assert.deepEqual(await listed(), [], "unpublished from search at day 60");
    assert.equal((await web.send(`/programs/${ids.programLocations.canyon}`)).status, 404);
    assert.equal((await web.services.catalog.listPublished()).length, 0);

    const before = await snapshot(w.db);
    const again = await initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: neverAsked });
    assert.equal(again.status, "verified");
    assert.equal(again.written, false);
    assert.deepEqual(again.problems, []);
    assert.equal(again.freshFixtureListings, 0);
    assert.deepEqual(await snapshot(w.db), before, "no date was moved");
    assert.deepEqual(await listed(), []);
  });

  it("lets the administrator set up real MFA through hosted web sign-in; a repeat run after rehearsal changes writes nothing and adds no grant", async (t) => {
    const w = await database(t);
    await initialize(w);
    const web = await hostedSurface(t, w, "web");
    const doc = await hostedSurface(t, w, "doc");

    // Hosted web sign-in: password, then authenticator setup with a real TOTP code, then recovery codes and a session.
    const admin = browser(web.base);
    const started = await signIn(admin, ADMINISTRATOR_EMAIL, PASSPHRASE);
    assert.equal(started.status, 303);
    assert.equal(started.location, "/professional/factor");
    const factor = await admin.get("/professional/factor");
    assert.match(factor.html, /<h1>Set up your authenticator<\/h1>/);
    const key = setupKeyOf(factor.html);
    assert.ok(key);
    const confirmed = await admin.post("/professional/factor", { csrf: formValue(factor.html, "/professional/factor"), method: "authenticator", code: authenticatorCode(key, w.now()) });
    assert.equal(confirmed.status, 200);
    assert.match(confirmed.html, /Save your recovery codes/);
    const session = admin.cookie(WEB_SESSION);
    assert.ok(session);
    assert.equal((await admin.get("/professional")).status, 200);
    const credential = await w.db.professionalCredential.findUnique({ where: { accountId: ids.accounts.administrator } });
    assert.ok(credential.confirmedAt && credential.authenticatorCiphertext);
    // The administrator is not DOC staff: refused in the authorized DOC browser, with no challenge.
    const station = browser(doc.base);
    assert.equal((await station.post("/workstation/authorize", { secret: doc.secret })).status, 303);
    assert.equal((await signIn(station, ADMINISTRATOR_EMAIL, PASSPHRASE)).status, 401);

    // Rehearsal changes.
    // 1. Ordinary enrollment and approval: the administrator invites a Saguaro supervisor, who redeems the invitation;
    //    the administrator approves. The hosted web rules apply; only the delivery function is a labeled test lane
    //    for this initialization check; the same journey through the presenter mailbox and ordinary screens is in
    //    test/hosted-mailbox.test.js.
    const messages = [];
    const lane = createDatabaseServices({ getClient: async () => w.db, db: w.db, clock: w.now, mfaKey: Buffer.from(web.config.professionalMfaKey, "base64url"),
      refuseAccount: demoDocAccount, enrollment: { deliver: async (m) => { messages.push(m); }, choices: await readEnrollmentChoices(w.db), operatorId: null } });
    const supervisor = { email: "supervisor.h4@fictional-demo.example", password: "fictional h4 supervisor passphrase" };
    await lane.professionalEnrollment.enrollment({ session, email: supervisor.email, choice: facilityChoiceKey("SUPERVISOR", ids.facilities.saguaro), name: "Fictional H4 Supervisor", ip: "fictional" });
    const invitation = messages.at(-1);
    assert.equal(await lane.professionalEnrollment.redeem({ token: invitation.token, password: supervisor.password, confirmation: supervisor.password, ip: "fictional" }), true);
    await lane.professionalEnrollment.review({ session, id: invitation.id, decision: "approve", evidence: "Fictional facility roster checked", contact: "Fictional facility office" });
    const supervisorGrant = await w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: supervisor.email } } });
    assert.deepEqual([supervisorGrant.permissionGroup, supervisorGrant.status, supervisorGrant.grantSource, supervisorGrant.grantedById],
      ["SUPERVISOR", "ACTIVE", "ACCOUNT", ids.accounts.administrator]);
    // The new supervisor signs in phone-free at the hosted DOC address and opens Saguaro's coverage, not Mesquite's.
    assert.equal((await station.post("/workstation/authorize", { secret: doc.secret })).status, 303);
    assert.equal((await signIn(station, supervisor.email, supervisor.password)).location, "/professional");
    assert.equal((await station.get(`/staff/coverage/${ids.facilities.saguaro}`)).status, 200);
    assert.equal((await station.get(`/staff/coverage/${ids.facilities.mesquite}`)).status, 403);
    // 2. Participant C's staff-assisted activation through the participant enrollment service (standing in for the H6
    //    DOC console, which test/hosted-participant-access.test.js covers), issued by the seeded Saguaro COIII's current
    //    assignment, then redeemed with C's own password.
    const facility = { id: ids.facilities.saguaro, agency: { id: ids.agency } };
    const issued = await web.services.participantEnrollment.issue({ staffId: ids.accounts.coiiiSaguaro, facility, docNumber: "A0007733", purpose: "ACTIVATION", identityVerified: true });
    assert.equal(issued.status, "ok");
    const redeemed = await web.services.participantEnrollment.redeem({ facility, purpose: "ACTIVATION", docNumber: "A0007733", code: issued.code, password: "fictional c passphrase", confirmation: "fictional c passphrase", ip: "fictional" });
    assert.equal(redeemed.status, "ok");
    // 3. Labeled direct change: facility settings management is not built, so this stands in for a later edit.
    await w.db.facility.update({ where: { id: ids.facilities.mesquite }, data: { applicationsEnabled: false } });

    // Twenty days later, the command runs again. It never asks for the passphrase and writes nothing.
    w.advance(20 * 24 * 60 * 60_000);
    const before = await snapshot(w.db);
    const again = await initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: neverAsked });
    assert.equal(again.status, "verified");
    assert.equal(again.written, false);
    assert.deepEqual(again.problems, []);
    assert.equal(again.offsetDays, 108, "the original simulated dates are recognized, not recomputed");
    assert.match(again.administrator, /authenticator confirmed/);
    assert.equal(again.participantC, "ACTIVE");
    assert.ok(again.facilities.includes("MESQUITE: inquiries on, applications off"), "the rehearsal's setting is kept");
    assert.deepEqual(await snapshot(w.db), before, "credentials, recovery codes, sessions, enrollment, activation and dates are unchanged");
    const check = await initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: neverAsked, check: true });
    assert.equal(check.status, "verified");
    assert.deepEqual(await snapshot(w.db), before);
    assert.equal(await w.db.accessAssignment.count({ where: { grantSource: "SETUP_COMMAND" } }), 1);
    assert.equal(await w.db.accessAssignment.count({ where: { accountId: ids.accounts.administrator } }), 1, "no duplicate administrator grant");
    assert.equal(await w.db.professionalCredential.count({ where: { accountId: ids.accounts.administrator } }), 1);

    // The administrator still signs in with the same passphrase and authenticator; another passphrase is refused.
    const later = browser(web.base);
    assert.equal((await signIn(later, ADMINISTRATOR_EMAIL, "a different fictional passphrase")).status, 401);
    assert.equal((await signIn(later, ADMINISTRATOR_EMAIL, PASSPHRASE)).location, "/professional/factor");
    const step = await later.get("/professional/factor");
    assert.equal(setupKeyOf(step.html), null, "no new setup key: the authenticator is already confirmed");
    const verified = await later.post("/professional/factor", { csrf: formValue(step.html, "/professional/factor"), method: "authenticator", code: authenticatorCode(key, w.now()) });
    assert.equal(verified.status, 303);
    assert.ok(later.cookie(WEB_SESSION));
  });

  it("refuses unsafe or unexpected targets before writing anything", async (t) => {
    const cases = [
      { name: "no migration history", history: false, expect: /schema is not current \(\d+ checked-in migration\(s\) not applied\)/ },
      { name: "a failed migration", prepare: (db) => db.$executeRawUnsafe(`UPDATE "_prisma_migrations" SET finished_at = NULL WHERE migration_name = (SELECT max(migration_name) FROM "_prisma_migrations")`), expect: /1 failed or unfinished migration/ },
      { name: "a record not marked fictional (labeled direct row)", prepare: (db) => db.agency.create({ data: { code: "NOT-FICTIONAL", name: "Unmarked test agency", status: "ACTIVE", isFictional: false } }), expect: /not marked fictional \(agencies: 1/ },
      { name: "the development seed", prepare: (db) => db.$transaction((tx) => applyFixtures(tx, fixtures), { timeout: 30000 }), expect: /setup-command administrator grant that this command did not record/ },
      { name: "an unrelated fictional row", prepare: (db) => db.agency.create({ data: { code: "OTHER", name: "Other fictional agency", status: "ACTIVE", isFictional: true } }), expect: /already holds rows \(1 table\(s\): agencies\)/ },
      { name: "a short passphrase", password: "too short", expect: /12 to 64 characters/ },
      { name: "a common passphrase", password: "password1234", expect: /too common/ },
      { name: "no passphrase source", password: null, expect: /needs the administrator passphrase/ },
    ];
    for (const c of cases) {
      await t.test(c.name, async (t) => {
        const w = await database(t, { history: c.history ?? true });
        await c.prepare?.(w.db);
        const before = await snapshot(w.db);
        const reader = c.password === undefined ? passphrase() : c.password === null ? undefined : passphrase(c.password);
        await assert.rejects(initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: reader }), (e) => e instanceof InitializationRefused && c.expect.test(e.message) && /Nothing was written|Apply the migrations|Only a dedicated/.test(e.message));
        if (c.password === undefined) assert.equal(reader.calls, 0, "the passphrase is not asked for an unsafe target");
        assert.deepEqual(await snapshot(w.db), before);
      });
    }
  });

  it("serializes two concurrent runs on separate connections: one creates the baseline, the other writes nothing", { skip: engine === "pglite" && "PGlite has a single connection; this race runs only with STEADROUTE_TEST_ENGINE=postgresql." }, async (t) => {
    const w = await database(t);
    const second = await w.store.connect();
    const results = await Promise.allSettled([initialize(w), initializeHostedDemo({ db: second, clock: w.now, readAdminPassword: passphrase("another fictional passphrase") })]);
    const created = results.filter((r) => r.status === "fulfilled" && r.value.status === "initialized");
    assert.equal(created.length, 1);
    for (const r of results.filter((x) => x !== created[0])) {
      assert.ok(r.status === "rejected" ? r.reason instanceof InitializationRefused : r.value.status === "verified");
    }
    assert.equal(await w.db.accessAssignment.count({ where: { grantSource: "SETUP_COMMAND" } }), 1);
    assert.equal(await w.db.professionalCredential.count(), 1);
    assert.equal(await w.db.account.count(), fixtures.accounts.length);
  });

  it("writes fixtures insert-only for initialization, while the development seed keeps its upserts", async (t) => {
    const w = await database(t);
    // Another writer's committed row that holds a fixture ID (a labeled direct row).
    const other = { id: ids.agency, code: "OTHER-WRITER", name: "Other writer's agency (fictional)", status: "ACTIVE", isFictional: true };
    await w.db.agency.create({ data: other });
    const before = await snapshot(w.db);
    await assert.rejects(w.db.$transaction((tx) => applyFixtures(tx, fixtures, { insertOnly: true }), { timeout: 30000 }), (e) => e?.code === "P2002");
    assert.deepEqual(await snapshot(w.db), before, "the other writer's row is untouched and nothing else was written");

    // The development seed's default is unchanged: upsert by fixed ID, so a second run updates the same rows.
    await w.db.$transaction((tx) => applyFixtures(tx, fixtures), { timeout: 30000 });
    assert.equal((await w.db.agency.findUnique({ where: { id: ids.agency } })).code, fixtures.agencies[0].code);
    await w.db.$transaction((tx) => applyFixtures(tx, fixtures), { timeout: 30000 });
    assert.equal(await w.db.account.count(), fixtures.accounts.length);
  });

  it("rolls the whole initialization back when a fixture ID already exists at insert time", async (t) => {
    const w = await database(t);
    const before = await snapshot(w.db);
    // PGlite has one connection, so a second writer cannot run beside this transaction. This labeled fixture makes the
    // fixture-ID row appear inside the transaction after its fresh check, just before the baseline's first insert of
    // that table. An upsert would accept it and initialize anyway; the insert must fail and roll everything back.
    let injected = 0;
    const bind = (target, name) => {
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    };
    const withConflict = (tx) => new Proxy(tx, { get(target, name) {
      if (name !== "agency") return bind(target, name);
      const delegate = target.agency;
      return new Proxy(delegate, { get(d, method) {
        if (method !== "create") return bind(d, method);
        return async (args) => {
          if (injected++ === 0) await delegate.create({ data: { ...args.data, code: "OTHER-WRITER", name: "Other writer's agency (fictional)" } });
          return delegate.create(args);
        };
      } });
    } });
    const db = new Proxy(w.db, { get(target, name) {
      if (name !== "$transaction") return bind(target, name);
      return (work, options) => target.$transaction((tx) => work(withConflict(tx)), options);
    } });
    await assert.rejects(initializeHostedDemo({ db, clock: w.now, readAdminPassword: passphrase() }),
      (e) => e instanceof InitializationRefused && /Another writer created a record with one of the baseline's IDs[\s\S]*rolled back, so nothing was written/.test(e.message));
    assert.equal(injected, 1, "one baseline insert met the conflicting row, and it failed");
    assert.deepEqual(await snapshot(w.db), before, "no baseline row and no credential remain");
  });

  it("leaves another writer's concurrently committed fixture-ID row as it is and writes nothing", { skip: engine === "pglite" && "PGlite has a single connection; this race runs only with STEADROUTE_TEST_ENGINE=postgresql." }, async (t) => {
    const w = await database(t);
    const second = await w.store.connect();
    const other = { id: ids.agency, code: "OTHER-WRITER", name: "Other writer's agency (fictional)", status: "ACTIVE", isFictional: true };
    const backendPid = async (tx) => Number((await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid);
    // The initializer's own database process: a labeled observer on its one transaction reads that connection's
    // backend process ID before the initializer's work starts in it. It writes nothing and changes no statement.
    let initializerPid = null;
    const observed = new Proxy(w.db, { get(target, name) {
      const value = Reflect.get(target, name);
      if (name !== "$transaction") return typeof value === "function" ? value.bind(target) : value;
      return (work, options) => target.$transaction(async (tx) => {
        initializerPid = await backendPid(tx);
        return work(tx);
      }, options);
    } });
    // Waits until PostgreSQL reports that THIS initializer's process is blocked by THIS writer's process
    // (pg_blocking_pids). Locks held or awaited by any other session, test or schema cannot satisfy it.
    const blockedByWriter = async (writerPid) => {
      for (let i = 0; i < 200; i += 1) {
        if (initializerPid !== null) {
          const [{ blocked }] = await w.store.query("SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked", [writerPid, initializerPid]);
          if (blocked) return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("This initialization was never blocked by this writer's uncommitted row.");
    };
    // The other writer inserts the agency's fixture ID and holds its transaction open. Initialization starts, finds the
    // database fresh (the row is not committed yet), and waits on that ID at its first insert. Only once that wait on
    // the writer is confirmed does the writer commit.
    let inserted;
    const ready = new Promise((resolve) => { inserted = resolve; });
    const writer = second.$transaction(async (tx) => {
      const writerPid = await backendPid(tx);
      await tx.agency.create({ data: other });
      inserted();
      await blockedByWriter(writerPid);
    }, { timeout: 30000 });
    await ready;
    const run = initializeHostedDemo({ db: observed, clock: w.now, readAdminPassword: passphrase() });
    // Both are settled, so neither outcome is left unobserved if the other fails.
    const [written, initialized] = await Promise.allSettled([writer, run]);
    assert.equal(written.status, "fulfilled", written.reason?.message);
    assert.equal(initialized.status, "rejected", "initialization must not succeed over the writer's row");
    assert.ok(initialized.reason instanceof InitializationRefused && /Another writer created a record/.test(initialized.reason.message), initialized.reason?.message);
    assert.equal(typeof initializerPid, "number");
    const agencies = await w.db.agency.findMany();
    assert.deepEqual(agencies.map((a) => [a.id, a.code, a.name]), [[other.id, other.code, other.name]], "the other writer's row is preserved");
    assert.equal(await w.db.account.count(), 0);
    assert.equal(await w.db.accessAssignment.count(), 0);
    assert.equal(await w.db.professionalCredential.count(), 0);
  });
});

// The command line: everything it refuses happens before any database connection. Runs from an empty temporary
// directory unless noted, with a scrubbed environment; nothing here reaches a database.
function run(args, { env = {}, input = "", cwd } = {}) {
  const base = { ...process.env };
  for (const name of ["DATABASE_URL", "MIGRATION_DATABASE_URL", "TEST_DATABASE_URL", "DEPLOYMENT_PROFILE", "NODE_ENV"]) delete base[name];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...base, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr, all: stdout + stderr }));
    child.stdin.end(input);
  });
}

describe("hosted demo initialization command", () => {
  const script = path.join(ROOT, "scripts", "hosted-demo-init.js");
  const SECRET = "Fictional-Secret-Passphrase-77";
  const HOSTED = { DEPLOYMENT_PROFILE: "hosted-fictional-demo" };

  it("refuses unsafe arguments and targets without repeating secrets, and does not read .env", async (t) => {
    const empty = await mkdtemp(path.join(os.tmpdir(), "steadroute-h4-"));
    t.after(() => rm(empty, { recursive: true, force: true }));
    const remote = (query) => `postgresql://demo:${SECRET}@db.steadroute.invalid:5432/steadroute_demo${query}`;
    const cases = [
      { name: "a passphrase-like option", args: [`--password=${SECRET}`, "--target", "steadroute_demo"], env: { ...HOSTED, DATABASE_URL: remote("?sslmode=verify-full") }, expect: /argument 1 is not recognized \(its text is not shown\)/ },
      { name: "a positional value", args: ["--target", "steadroute_demo", SECRET], env: { ...HOSTED, DATABASE_URL: remote("?sslmode=verify-full") }, expect: /argument 3 is not recognized/ },
      { name: "no target", args: [], env: { ...HOSTED, DATABASE_URL: remote("?sslmode=verify-full") }, expect: /name the target database with --target/ },
      { name: "no hosted profile", args: ["--target", "steadroute_demo"], env: { DATABASE_URL: remote("?sslmode=verify-full") }, expect: /DEPLOYMENT_PROFILE=hosted-fictional-demo/ },
      { name: "a mismatched target", args: ["--target", "other_database"], env: { ...HOSTED, DATABASE_URL: remote("?sslmode=verify-full") }, expect: /--target does not match/ },
      { name: "a remote database without verify-full", args: ["--target", "steadroute_demo"], env: { ...HOSTED, DATABASE_URL: remote("?sslmode=require") }, expect: /sslmode=verify-full/ },
      { name: "a loopback URL whose host query sends the connection elsewhere", args: ["--target", "steadroute_demo"], env: { ...HOSTED, DATABASE_URL: `postgresql://demo:${SECRET}@127.0.0.1:5432/steadroute_demo?host=db.steadroute.invalid` }, expect: /exactly one sslmode=verify-full/ },
      { name: "the .env.example placeholder", args: ["--target", "DATABASE"], env: { ...HOSTED, DATABASE_URL: "postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=verify-full" }, expect: /no real host/ },
      // Run from the project root, where an untracked .env may exist: the command still sees no DATABASE_URL.
      { name: "no DATABASE_URL in the environment", args: ["--target", "steadroute_demo"], env: HOSTED, cwd: ROOT, expect: /DATABASE_URL is not set in this command's environment\. This command does not read \.env\./ },
    ];
    for (const c of cases) {
      const result = await run([script, ...c.args], { env: c.env, cwd: c.cwd ?? empty, input: `${SECRET}\n` });
      assert.equal(result.code, 2, `${c.name}: ${result.all}`);
      assert.match(result.stderr, c.expect, c.name);
      assert.match(result.stderr, /Nothing was written/, c.name);
      assert.ok(!result.all.includes(SECRET), `${c.name}: the secret is not repeated`);
    }
  });

  it("reports an unreachable database by error name only, with no connection detail or passphrase", async (t) => {
    const empty = await mkdtemp(path.join(os.tmpdir(), "steadroute-h4-"));
    t.after(() => rm(empty, { recursive: true, force: true }));
    // Port 1 on this computer: nothing listens, so the connection is refused locally.
    const result = await run([script, "--target", "steadroute_demo"], { env: { ...HOSTED, DATABASE_URL: `postgresql://demo:${SECRET}@127.0.0.1:1/steadroute_demo` }, cwd: empty, input: `${SECRET}\n` });
    assert.equal(result.code, 1, result.all);
    assert.match(result.stdout, /Target database: steadroute_demo\./);
    assert.match(result.stderr, /could not complete \(/);
    assert.ok(!result.all.includes(SECRET));
    assert.ok(!result.all.includes("127.0.0.1:1"));
  });

  it("applies the hosted profile's own database TLS rule, refusing before any connection is opened", async () => {
    const remote = "postgresql://demo:fictional@db.steadroute.invalid:5432/steadroute_demo";
    const loopback = "postgresql://demo:fictional@127.0.0.1:5432/steadroute_demo";
    const refused = [
      `${remote}`, `${remote}?sslmode=require`, `${remote}?sslmode=verify-ca`, `${remote}?sslmode=disable`, `${remote}?sslmode=VERIFY-FULL`,
      `${remote}?sslmode=verify-full&sslmode=disable`, `${remote}?sslmode=disable&sslmode=verify-full`, `${remote}?sslmode=verify-full&sslmode=verify-full`,
      // Host overrides: the driver connects to the query's host, so a loopback URL host no longer counts.
      `${loopback}?host=db.steadroute.invalid`, `${loopback}?hostaddr=203.0.113.10`, `${loopback}?host=db.steadroute.invalid&sslmode=require`,
      "postgresql://demo:fictional@localhost/steadroute_demo?host=%2Ftmp",
    ];
    const accepted = [`${remote}?sslmode=verify-full`, `${remote}?sslmode=verify-full&connect_timeout=5`, loopback, `${loopback}?sslmode=disable`,
      `${loopback}?host=db.steadroute.invalid&sslmode=verify-full`];
    for (const url of [...refused, ...accepted]) {
      const connections = [];
      const stderr = { text: "", write(chunk) { this.text += chunk; return true; } };
      const code = await runCommand({ argv: ["--target", "steadroute_demo"], env: { DEPLOYMENT_PROFILE: "hosted-fictional-demo", DATABASE_URL: url },
        stdin: Readable.from([]), stdout: { write: () => true }, stderr,
        connect: async () => { connections.push(url); throw Object.assign(new Error("labeled test stand-in: no database is dialed"), { code: "TEST_NO_DATABASE" }); } });
      // The hosted profile's configuration check, on the same URL.
      let profileRefuses = false;
      try {
        loadConfig(hostedTestEnv("web", { DATABASE_URL: url }));
      } catch (error) {
        profileRefuses = /sslmode=verify-full/.test(error.message);
      }
      if (refused.includes(url)) {
        assert.equal(code, 2, url);
        assert.match(stderr.text, /exactly one sslmode=verify-full[\s\S]*Nothing was written/, url);
        assert.deepEqual(connections, [], `${url}: refused before connecting`);
        assert.equal(profileRefuses, true, `${url}: the hosted profile refuses it too`);
      } else {
        assert.equal(code, 1, url);
        assert.match(stderr.text, /could not complete \(Error, TEST_NO_DATABASE\)/, url);
        assert.deepEqual(connections, [url], `${url}: passes the target rules and reaches the connection step`);
        assert.equal(profileRefuses, false, `${url}: the hosted profile accepts it too`);
      }
    }
  });

  it("in process, on a disposable database: --check writes nothing, a fresh run reads the passphrase from piped input, and a repeat run never reads input", async (t) => {
    const w = await database(t);
    const output = () => {
      const sink = { text: "", write(chunk) { sink.text += chunk; return true; } };
      return sink;
    };
    // An input stream that records whether anything read it.
    const untouched = () => {
      const stream = new Readable({ read() { stream.touched = true; this.push(null); } });
      stream.touched = false;
      return stream;
    };
    // A loopback URL passes the command's target rules; `connect` hands over the test database instead of dialing it.
    const command = (argv, stdin) => {
      const stdout = output();
      const stderr = output();
      return runCommand({ argv, env: { DEPLOYMENT_PROFILE: "hosted-fictional-demo", DATABASE_URL: "postgresql://demo:fictional@127.0.0.1:5432/steadroute_demo" },
        stdin, stdout, stderr, connect: async () => w.db, clock: w.now }).then((code) => ({ code, stdout: stdout.text, stderr: stderr.text }));
    };

    const check = await command(["--target", "steadroute_demo", "--check"], untouched());
    assert.equal(check.code, 0, check.stderr);
    assert.match(check.stdout, /check only[\s\S]*empty \(\d+ application tables\)\. Running without --check will create the baseline\. Nothing was written\./);
    assert.equal(await w.db.account.count(), 0);

    const created = await command(["--target=steadroute_demo"], Readable.from([`${PASSPHRASE}\r\n`, "ignored second line\n"]));
    assert.equal(created.code, 0, created.stderr);
    assert.match(created.stdout, /Created the hosted fictional baseline[\s\S]*moved by 108 day\(s\)[\s\S]*Verification passed\./);
    assert.ok(!(created.stdout + created.stderr).includes(PASSPHRASE));
    const web = await hostedSurface(t, w, "web");
    assert.equal((await signIn(browser(web.base), ADMINISTRATOR_EMAIL, PASSPHRASE)).location, "/professional/factor", "the piped line, without its line ending, is the passphrase");

    const before = await snapshot(w.db);
    const input = untouched();
    const again = await command(["--target", "steadroute_demo"], input);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /already holds the hosted fictional baseline\. Nothing was written/);
    assert.equal(input.touched, false, "the passphrase is not read on a repeat run");
    assert.deepEqual(await snapshot(w.db), before);
  });

  it("leaves the development seed's production refusal in place", async (t) => {
    const empty = await mkdtemp(path.join(os.tmpdir(), "steadroute-h4-"));
    t.after(() => rm(empty, { recursive: true, force: true }));
    const result = await run([path.join(ROOT, "prisma", "seed.js")], { env: { NODE_ENV: "production", DATABASE_URL: "postgresql://demo:x@127.0.0.1:1/steadroute_demo" }, cwd: empty });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Seed refused: NODE_ENV is production/);
  });
});
