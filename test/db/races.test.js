// Competing writes on real PostgreSQL over independent connections (deployment plan section 8, item 7).
//
// Each case builds the fictional enrollment demo in its own disposable schema of TEST_DATABASE_URL (see
// test/postgresql-harness.js) and drives the existing services and routes from two separate Prisma clients, each with
// its own connection pool. PGlite has a single connection and serializes everything, so these cases need PostgreSQL;
// without a usable TEST_DATABASE_URL every case reports an explicit skip. Every account and record is fictional.
import assert from "node:assert/strict";
import { describe, it as runnerIt } from "node:test";
import { ids } from "../../prisma/seed-data.js";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { AccessProblem } from "../../src/auth/professional-enrollment.js";
import { tokenDigest } from "../../src/auth/secrets.js";
import { StaffProblem } from "../../src/staff/common.js";
import { address, facilityKey, phrase, setup, web } from "../enrollment-fixture.js";
import { authenticatorCode } from "../professional-fixtures.js";
import { createPostgresqlDatabase, testDatabaseTarget } from "../postgresql-harness.js";
import { team } from "../provider-draft-fixture.js";
import {
  LOCATION, openRow, publishChanges, publishedRow, returnChanges, reviewTeam, saveDraft, startDraft, submissionsOf, submitted, withdraw,
} from "../provider-review-fixture.js";

const { url, skip } = testDatabaseTarget();
const database = url ? createPostgresqlDatabase(url, { label: "races" }) : null;
const SAGUARO = ids.facilities.saguaro;
const REASON = "Fictional: reviewed with the participant";
// Skip each case individually (not the whole suite) so the runner's summary counts every database check that did not run.
const it = (name, fn) => runnerIt(name, { skip }, fn);

async function connected(t) {
  const w = await web(t, { database, independent: true });
  assert.equal(w.engine, "postgresql");
  assert.notEqual(w.independent.db, w.db, "two separate Prisma clients");
  return w;
}
const accountOf = async (w, person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
const count = (w, delegate, where) => w.db[delegate].count({ where });
const settle = (results) => results.map((r) => (r.status === "fulfilled" ? "ok" : r.reason.kind ?? r.reason.constructor.name)).sort();

describe("provider listing races on independent connections", () => {
  it("lets exactly one of three saves from the same draft revision win, with the winner's values and one edit record", async (t) => {
    const w = await connected(t);
    const { editor, editor2 } = await team(w);
    assert.equal((await startDraft(w, editor)).status, 200);
    const revision = (await openRow(w)).revision;
    const attempts = [[w, editor, "Fictional overview A"], [w.independent, editor2, "Fictional overview B"], [w.independent, editor, "Fictional overview C"]];
    const results = await Promise.all(attempts.map(([via, actor, summary]) => saveDraft(via, actor, { summary }, { revision })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    const [, winner, summary] = attempts[results.findIndex((r) => r.status === 200)];
    const row = await openRow(w);
    assert.equal(row.revision, revision + 1, "one revision step");
    assert.equal(row.summary, summary, "the stored value is the winner's");
    assert.equal(row.lastEditedById, await accountOf(w, winner));
    const edits = await w.db.listingDraftEdit.findMany({ where: { listingVersionId: row.id } });
    assert.deepEqual(edits.map((e) => [e.fieldKey, e.revision, e.editorId]), [["summary", revision + 1, await accountOf(w, winner)]]);
  });

  it("lets a withdrawal and a publication of one submission produce exactly one outcome", async (t) => {
    const w = await connected(t);
    const people = await reviewTeam(w);
    const row = await submitted(w, people);
    const [a, b] = await Promise.all([withdraw(w, people.editor), publishChanges(w.independent, people.reviewer, row.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const version = await w.db.listingVersion.findUnique({ where: { id: row.id } });
    const submissions = await submissionsOf(w, row.id);
    const events = await w.db.listingLifecycleEvent.findMany({ where: { listingVersionId: row.id } });
    assert.equal(submissions.length, 1);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
    if (a.status === 200) {
      assert.deepEqual([version.status, version.revision, submissions[0].outcome, events.length, await count(w, "listingReviewCheck")], ["DRAFT", 3, "WITHDRAWN", 1, 0]);
      assert.notEqual((await publishedRow(w)).id, row.id);
    } else {
      assert.deepEqual([version.status, submissions[0].outcome, events.length, await count(w, "listingReviewCheck")], ["PUBLISHED", "PUBLISHED", 0, 6]);
      assert.equal((await publishedRow(w)).id, row.id);
    }
  });

  it("lets two reviewers publishing one submission produce one publication and one set of review checks", async (t) => {
    const w = await connected(t);
    const people = await reviewTeam(w);
    const row = await submitted(w, people);
    const results = await Promise.all([publishChanges(w, people.reviewer, row.id), publishChanges(w.independent, people.reviewer2, row.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const [submission] = await submissionsOf(w, row.id);
    const winner = [people.reviewer, people.reviewer2][results.findIndex((r) => r.status === 200)];
    assert.deepEqual([submission.outcome, submission.decidedById], ["PUBLISHED", await accountOf(w, winner)]);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "SUPERSEDED" }), 2);
    const checks = await w.db.listingReviewCheck.findMany({ where: { submissionId: submission.id } });
    assert.equal(checks.length, 6);
    assert.ok(checks.every((c) => c.reviewerId === submission.decidedById), "no check from the losing reviewer");
  });

  it("lets a publication and a request for changes by two reviewers produce one decision", async (t) => {
    const w = await connected(t);
    const people = await reviewTeam(w);
    const row = await submitted(w, people);
    const [a, b] = await Promise.all([publishChanges(w, people.reviewer, row.id), returnChanges(w.independent, people.reviewer2, row.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const [submission, ...rest] = await submissionsOf(w, row.id);
    assert.deepEqual(rest, []);
    const version = await w.db.listingVersion.findUnique({ where: { id: row.id } });
    if (a.status === 200) {
      assert.deepEqual([submission.outcome, version.status, await count(w, "listingReviewCheck")], ["PUBLISHED", "PUBLISHED", 6]);
    } else {
      assert.deepEqual([submission.outcome, version.status, await count(w, "listingReviewCheck")], ["CHANGES_REQUESTED", "DRAFT", 0]);
    }
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
  });
});

describe("professional access races on independent connections", () => {
  async function pair(t) {
    const f = await setup(t, { database });
    const other = await f.demo.connect();
    assert.notEqual(other.db, f.db);
    return { f, other };
  }

  it("redeems a single-use enrollment link once: one account, one credential, the winner's passphrase", async (t) => {
    const { f, other } = await pair(t);
    const email = address("race.redeem");
    await f.access.enrollment({ session: f.admin.session, email, choice: "DESIGNATED_REVIEWER", name: "Fictional Race Reviewer", ip: "local" });
    const { token, id } = f.messages.at(-1);
    const passwords = [phrase(), phrase()];
    const redeem = (service, password) => service.redeem({ token, password, confirmation: password, ip: "local" });
    const results = await Promise.allSettled([redeem(f.access, passwords[0]), redeem(other.professionalEnrollment, passwords[1])]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    const loser = results.find((r) => r.status === "rejected").reason;
    assert.ok(loser instanceof AccessProblem, String(loser));
    const winnerPassword = passwords[results.findIndex((r) => r.status === "fulfilled")];
    const accounts = await f.db.account.findMany({ where: { organizationalEmail: email }, include: { professionalCredential: true } });
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].professionalCredential.revision, 1, "the credential was written once");
    const row = await f.db.professionalAccessCase.findUnique({ where: { id } });
    assert.deepEqual([row.status, row.tokenHash, row.subjectId], ["REVIEW", null, accounts[0].id]);
    await f.approve(f.admin.session, id);
    assert.equal((await f.start(email, passwords.find((p) => p !== winnerPassword))).status, "invalid");
    assert.ok((await f.login(email, winnerPassword)).session);
  });

  it("accepts one authenticator step and one recovery code once across two connections", async (t) => {
    const { f, other } = await pair(t);
    const reviewer = await f.onboard(f.admin.session, address("race.factor"), "DESIGNATED_REVIEWER", "Fictional Factor Reviewer");
    const accountId = (await f.db.account.findUnique({ where: { organizationalEmail: reviewer.email } })).id;
    const sessions = () => f.db.professionalSession.count({ where: { accountId } });
    const before = await sessions();
    f.advance(30_000);
    const begin = (auth) => auth.start({ email: reviewer.email, password: reviewer.password, ip: "fictional" });
    const [a, b] = [await begin(f.auth), await begin(other.professionalAuth)];
    const code = authenticatorCode(reviewer.key, f.now());
    const confirmations = await Promise.all([
      f.auth.verifyFactor({ token: a.token, code, method: "authenticator" }),
      other.professionalAuth.verifyFactor({ token: b.token, code, method: "authenticator" }),
    ]);
    assert.deepEqual(confirmations.map((r) => r.status).sort(), ["invalid", "ok"]);
    const credential = await f.db.professionalCredential.findUnique({ where: { accountId } });
    assert.equal(credential.lastTotpStep, Math.floor(+f.now() / 30_000));
    assert.equal(await sessions(), before + 1, "one new session");

    const [c, d] = [await begin(f.auth), await begin(other.professionalAuth)];
    const recovery = reviewer.recoveryCodes[0];
    const recovered = await Promise.all([
      f.auth.verifyFactor({ token: c.token, code: recovery, method: "recovery" }),
      other.professionalAuth.verifyFactor({ token: d.token, code: recovery, method: "recovery" }),
    ]);
    assert.deepEqual(recovered.map((r) => r.status).sort(), ["invalid", "ok"]);
    const codes = await f.db.professionalRecoveryCode.findMany({ where: { accountId } });
    assert.equal(codes.filter((row) => row.usedAt !== null).length, 1);
    assert.equal(await sessions(), before + 2);
  });

  it("allows exactly the attempt limit when two connections consume one bucket at once", async (t) => {
    const { f, other } = await pair(t);
    const stores = [createDatabaseParticipantStore(async () => f.db), createDatabaseParticipantStore(async () => other.db)];
    const key = tokenDigest("fictional-race-bucket");
    const windowStart = new Date("2026-12-05T19:00:00Z");
    const outcomes = await Promise.all(Array.from({ length: 12 }, (_, index) => stores[index % 2].consumeAttempt(key, windowStart, 8)));
    assert.equal(outcomes.filter(Boolean).length, 8);
    const rows = await f.db.participantSignInAttempt.findMany({ where: { key } });
    assert.deepEqual(rows.map((row) => row.attempts), [8], "one bucket row, never past the limit");
    assert.equal(await stores[1].consumeAttempt(key, windowStart, 8), false);
  });
});

describe("participant capability races on independent connections", () => {
  const grantOf = (w, email) => w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: email }, permissionGroup: "COIII" } });
  const recordOf = (w, profileId) => w.db.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: profileId, facilityId: SAGUARO } } });
  const historyOf = (w, capabilityId) => w.db.participantCapabilityChange.findMany({ where: { capabilityId }, orderBy: { revision: "asc" } });
  const delegate = (w, session, grant) => w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/delegate`, session,
    { csrf: w.token("delegate", grant.id, session), reason: "Fictional: completed permission training" });

  async function officers(w) {
    const supervisor = await w.onboard(w.admin.session, address("sup.race"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Race Supervisor");
    const officer = await w.onboard(supervisor.session, address("officer.race"), facilityKey("COIII", "saguaro"), "Fictional Race Officer");
    const second = await w.onboard(supervisor.session, address("officer2.race"), facilityKey("COIII", "saguaro"), "Fictional Second Race Officer");
    for (const person of [officer, second]) assert.equal((await delegate(w, supervisor.session, await grantOf(w, person.email))).status, 200);
    return { officer, second };
  }

  it("serializes competing and stale permission changes so one revision and one history row result", async (t) => {
    const w = await connected(t);
    const { officer, second } = await officers(w);
    const profile = await w.db.participantProfile.findUnique({ where: { accountId: ids.accounts.participantA } });
    const call = (via, actor, kind, enabled, revision, profileId = profile.id) =>
      via.staff.setCapability({ token: actor.session, facilityId: SAGUARO, profileId, kind, enabled, reason: REASON, revision });
    const record = await recordOf(w, profile.id);
    assert.equal(record.revision, 1);

    assert.deepEqual(settle(await Promise.allSettled([
      call(w, officer, "applications", true, 1), call(w.independent, second, "applications", true, 1), call(w.independent, officer, "applications", true, 1),
    ])), ["changed", "changed", "ok"]);
    const afterSame = await recordOf(w, profile.id);
    assert.deepEqual([afterSame.inquiriesEnabled, afterSame.applicationsEnabled, afterSame.revision], [true, true, 2]);
    assert.deepEqual((await historyOf(w, record.id)).map((h) => h.revision), [1, 2]);

    // Opposite permissions from the same revision: the second form is stale even though it touches the other value.
    assert.deepEqual(settle(await Promise.allSettled([call(w, officer, "inquiries", false, 2), call(w.independent, second, "applications", false, 2)])), ["changed", "ok"]);
    const afterStale = await recordOf(w, profile.id);
    assert.equal(afterStale.revision, 3);
    assert.equal([afterStale.inquiriesEnabled, afterStale.applicationsEnabled].filter(Boolean).length, 1, "exactly one of the two changes was made");
    const history = await historyOf(w, record.id);
    assert.deepEqual(history.map((h) => h.revision), [1, 2, 3]);
    const last = history.at(-1);
    assert.deepEqual([last.inquiriesEnabled, last.applicationsEnabled, last.changedById], [afterStale.inquiriesEnabled, afterStale.applicationsEnabled, afterStale.lastChangedById]);
    assert.deepEqual([last.previousInquiriesEnabled, last.previousApplicationsEnabled], [true, true]);

    // Two first changes for a participant without a record: one record and one history row.
    await w.db.account.update({ where: { id: ids.accounts.participantC }, data: { status: "ACTIVE", activatedAt: new Date("2026-12-01T00:00:00Z") } });
    const fresh = await w.db.participantProfile.findUnique({ where: { accountId: ids.accounts.participantC } });
    assert.deepEqual(settle(await Promise.allSettled([call(w, officer, "inquiries", true, 0, fresh.id), call(w.independent, second, "applications", true, 0, fresh.id)])), ["changed", "ok"]);
    const created = await recordOf(w, fresh.id);
    assert.equal(created.revision, 1);
    assert.equal(await w.db.participantCapability.count({ where: { participantProfileId: fresh.id } }), 1);
    assert.equal((await historyOf(w, created.id)).length, 1);
  });
});

// A transaction wrapper for the second connection: each attempt takes its snapshot, then `interfere` commits a
// conflicting write over the first connection before the service's own work runs, so PostgreSQL raises a real
// serialization failure (40001, Prisma P2034) on every attempt. The services and their retry loops are unchanged.
function interfering(interfere) {
  const seen = { attempts: 0 };
  const wrap = (client) => new Proxy(client, {
    get(target, prop) {
      if (prop === "$transaction") {
        return (work, options) => target.$transaction(async (tx) => {
          seen.attempts += 1;
          await tx.$queryRaw`SELECT 1`; // the transaction snapshot starts with its first statement
          await interfere();
          return work(tx);
        }, options);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { wrap, seen };
}

describe("Serializable conflict exhaustion on real PostgreSQL", () => {
  it("ends an enrollment approval as 'The request changed' after three conflicts, with nothing written", async (t) => {
    const f = await setup(t, { database });
    const pending = await f.invite(f.admin.session, address("conflict.review"), "DESIGNATED_REVIEWER", "Fictional Conflict Reviewer");
    const { wrap, seen } = interfering(() => f.db.$executeRaw`UPDATE professional_access_cases SET status = status WHERE id = ${pending.id}::uuid`);
    const other = await f.demo.connect(wrap);
    const subject = (await f.db.professionalAccessCase.findUnique({ where: { id: pending.id } })).subjectId;
    const assignments = await f.db.accessAssignment.count();
    await assert.rejects(
      other.professionalEnrollment.review({ session: f.admin.session, id: pending.id, decision: "approve", ...f.evidence }),
      (error) => error instanceof AccessProblem && error.message === "The request changed. Check its current status.",
    );
    assert.equal(seen.attempts, 3, "the first attempt and two retries");
    const row = await f.db.professionalAccessCase.findUnique({ where: { id: pending.id } });
    assert.deepEqual([row.status, row.reviewerId, row.evidence], ["REVIEW", null, null]);
    assert.equal(await f.db.accessAssignment.count(), assignments, "no grant was created");
    assert.equal((await f.db.account.findUnique({ where: { id: subject } })).status, "PENDING");
    // The same request succeeds once nothing interferes.
    await f.access.review({ session: f.admin.session, id: pending.id, decision: "approve", ...f.evidence });
    assert.equal((await f.db.professionalAccessCase.findUnique({ where: { id: pending.id } })).status, "DONE");
  });

  it("ends a staff permission change as 'The request changed' after three conflicts, leaving the record and history unchanged", async (t) => {
    const w = await web(t, { database });
    const supervisor = await w.onboard(w.admin.session, address("sup.conflict"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Conflict Supervisor");
    const officer = await w.onboard(supervisor.session, address("officer.conflict"), facilityKey("COIII", "saguaro"), "Fictional Conflict Officer");
    const grant = await w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: officer.email }, permissionGroup: "COIII" } });
    assert.equal((await w.post(w.inside, `/staff/coverage/${SAGUARO}/assignments/${grant.id}/delegate`, supervisor.session,
      { csrf: w.token("delegate", grant.id, supervisor.session), reason: "Fictional: completed permission training" })).status, 200);
    const profile = await w.db.participantProfile.findUnique({ where: { accountId: ids.accounts.participantA } });
    const record = await w.db.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: profile.id, facilityId: SAGUARO } } });
    const { wrap, seen } = interfering(() => w.db.$executeRaw`UPDATE participant_capabilities SET revision = revision WHERE id = ${record.id}::uuid`);
    const other = await w.demo.connect(wrap);
    const change = (staff) => staff.setCapability({ token: officer.session, facilityId: SAGUARO, profileId: profile.id, kind: "applications", enabled: true, reason: REASON, revision: record.revision });
    await assert.rejects(change(other.staffWorkspaces),
      (error) => error instanceof StaffProblem && error.kind === "changed" && error.message === "The request changed. Check its current status.");
    assert.equal(seen.attempts, 3);
    const after = await w.db.participantCapability.findUnique({ where: { id: record.id } });
    assert.deepEqual([after.applicationsEnabled, after.revision, after.lastChangedAt?.toISOString()], [record.applicationsEnabled, record.revision, record.lastChangedAt?.toISOString()]);
    assert.equal(await w.db.participantCapabilityChange.count({ where: { capabilityId: record.id } }), record.revision);
    assert.ok(await w.auth.readSession(officer.session), "a conflict does not end the session");
    await change(w.staff);
    assert.equal((await w.db.participantCapability.findUnique({ where: { id: record.id } })).revision, record.revision + 1);
  });
});
