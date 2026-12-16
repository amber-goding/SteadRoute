// DOC review decisions on participant questions already in the facility queue (PRD sections 3, 6, 12 and 13; AC07;
// wireframes 11 and 12). Each case uses ONE disposable fictional database (PGlite by default, a disposable PostgreSQL
// schema with STEADROUTE_TEST_ENGINE=postgresql). A Saguaro supervisor and COIII are enrolled through the existing
// local demo workflow; the hosted web address (participants) and the hosted DOC address (facility staff, in the
// presenter-authorized workstation browser) then serve in-process on 127.0.0.1 exactly as src/server.js builds them.
// Participant A's password is a labeled test fixture. Time is the demo's explicit fixture clock. On PGlite there is one
// connection, so "simultaneous" requests are serialized by the engine: the row locks, the compare-and-set writes and
// the database constraints are what is verified, not multi-connection contention. A lock wait is simulated by a
// labeled client wrapper that runs a hook just before a chosen lock query: it may move the clock, or write inside the
// same transaction as a stand-in for another transaction that committed before the lock was granted. Facility policy,
// assignment end dates and transfers are set directly as labeled fixtures where their workflows are not built. Nothing
// connects to a hosted service, and nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import * as fixtures from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { demoDocAccount } from "../src/auth/professional-enrollment.js";
import { hashParticipantPassword, tokenDigest } from "../src/auth/secrets.js";
import { StaffProblem, createStaffWorkspaces } from "../src/staff/workspaces.js";
import { WORKSTATION_COOKIE } from "../src/hosted/workstation.js";
import { address, facilityKey, web } from "./enrollment-fixture.js";
import { plain } from "./provider-review-fixture.js";
import { browser, hostedSurface } from "./hosted-fixture.js";
import { selectedEngine } from "./postgresql-harness.js";
import { passwordOnlyDemoAccounts } from "../src/auth/professional-enrollment.js";

const { ids } = fixtures;
const ENGINE = selectedEngine();
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const CANYON = ids.programLocations.canyon;
const DESERT = ids.programLocations.desert;
const A = ids.accounts.participantA;
const B = ids.accounts.participantB;
const A_DOC = "000417A";
const A_PROFILE = fixtures.participantProfiles.find((p) => p.accountId === A).id;
const DOC_SESSION = "__Host-steadroute-doc-professional";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Distinctive fictional text, searched for wherever it must not appear.
const MARKER = `fictional-review-marker-${randomBytes(6).toString("hex")}`;
const QUESTION = `Can I keep my evening job while I live at the program? ${MARKER}`;
const PRIVATE_MARKER = `fictional-private-draft-${randomBytes(6).toString("hex")}`;
const REASON = "Fictional reason: please name the employer's shift hours so the program can answer.";

const text = (html) => plain(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fieldIn = (html, action, name = "csrf") =>
  new RegExp(`<form[^>]*action="${escapeRe(action)}[^"]*"[^>]*>[\\s\\S]*?name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? null;
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";

// ---- Scene: a Saguaro supervisor and COIII, both hosted addresses, Participant A's password (labeled fixture).
// `independent` (PostgreSQL only): `s.w.independent.db` is a second, independent connection to the same data.
async function scene(t, { independent = false } = {}) {
  const w = await web(t, { independent });
  const supervisor = await w.onboard(w.admin.session, address("sup.review"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Review Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.review"), facilityKey("COIII", "saguaro"), "Fictional Review Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc");
  const main = await hostedSurface(t, w, "web");
  const password = `fictional passphrase ${randomBytes(9).toString("hex")}`;
  await w.db.participantCredential.create({ data: { accountId: A, passwordHash: await hashParticipantPassword(password) } });
  const accountOf = async (person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
  return { w, db: w.db, supervisor, officer, officerId: await accountOf(officer), supervisorId: await accountOf(supervisor), doc, main, password, accountOf };
}
// Another Saguaro COIII (no reassignment of anything).
async function colleague(s, name = "colleague") {
  const person = await s.w.invite(s.supervisor.session, address(`${name}.review`), facilityKey("COIII", "saguaro"), `Fictional ${name} Officer`);
  await s.w.approve(s.supervisor.session, person.id);
  return { ...person, accountId: await s.accountOf(person) };
}
async function mesquiteTeam(s) {
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.mesquite.review"), facilityKey("SUPERVISOR", "mesquite"), "Fictional Mesquite Review Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.mesquite.review"), facilityKey("COIII", "mesquite"), "Fictional Mesquite Review Officer");
  await s.w.approve(supervisor.session, officer.id);
  return { supervisor, officer, officerId: await s.accountOf(officer) };
}
const coiiiAssignment = async (s, accountId, facilityId = SAGUARO) =>
  (await s.db.accessAssignment.findFirst({ where: { accountId, facilityId, permissionGroup: "COIII" } })).id;

// ---- Browsers.
async function participantAt(s, facility = SAGUARO, p = browser(s.main.base)) {
  const page = await p.get(`/participant/sign-in/${facility}`);
  assert.equal((await p.post(`/participant/sign-in/${facility}`, { csrf: csrfOf(page.html), docNumber: A_DOC, password: s.password })).status, 303);
  return p;
}
// Signs a person in at the DOC address, in a new browser. Authorizing a browser cancels any earlier browser's grant (and
// authorization is rate-limited), so every staff browser in a case shares one presenter-authorized grant, as people
// taking turns at one authorized workstation would. A new grant is made only when the last is over an hour old (the
// grant lasts two hours on the fixture clock). `shareWith` shares a given browser's grant instead.
async function station(s, person, { shareWith } = {}) {
  const b = browser(s.doc.base);
  if (!shareWith && (!s.grant || +s.w.now() - s.grant.at > HOUR)) {
    const holder = browser(s.doc.base);
    assert.equal((await holder.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
    s.grant = { at: +s.w.now(), cookie: holder.cookie(WORKSTATION_COOKIE) };
  }
  b.jar.set(WORKSTATION_COOKIE, shareWith ? shareWith.cookie(WORKSTATION_COOKIE) : s.grant.cookie);
  const page = await b.get("/professional/sign-in");
  assert.equal((await b.post("/professional/sign-in", { csrf: csrfOf(page.html), email: person.email, password: person.password })).status, 303);
  return b;
}

// ---- The question's journey into the queue: Participant A saves, approves; the Saguaro COIII submits.
async function queued(s, { programLocationId = CANYON, submitter = s.officer } = {}) {
  const p = await participantAt(s);
  const form = await p.get(`/participant/questions/new/${programLocationId}`);
  const start = `/participant/questions/new/${programLocationId}`;
  assert.equal((await p.post(start, { csrf: fieldIn(form.html, start), topic: "EMPLOYMENT", question: QUESTION })).status, 200);
  const draft = await s.db.participantInquiryDraft.findFirst({ where: { accountId: A, programLocationId, status: "DRAFT" } });
  const reviewPage = await p.get(`/participant/questions/${draft.id}/review`);
  const action = `/participant/questions/${draft.id}/review`;
  assert.equal((await p.post(action, { csrf: fieldIn(reviewPage.html, action), revision: fieldIn(reviewPage.html, action, "revision"), confirm: "yes" })).status, 200);
  const consent = await s.db.participantInquiryConsent.findFirst({ where: { draftId: draft.id, status: "APPROVED" } });
  const b = await station(s, submitter);
  const submitted = await b.post(`/staff/queue/${SAGUARO}/questions/${consent.id}/submit`, { csrf: actionToken(`staff-submit-question-${consent.id}`, b.cookie(DOC_SESSION)) });
  assert.equal(submitted.status, 200, text(submitted.html).slice(0, 300));
  const item = await s.db.inquiryReviewItem.findUnique({ where: { draftId: draft.id } });
  return { draftId: draft.id, consent: await s.db.participantInquiryConsent.findUnique({ where: { id: consent.id } }), item };
}

// ---- Supervisor actions on the coverage page (hosted DOC address).
async function coverageAction(s, action, assignmentId, reason = "Fictional: authorized facility reviewer.", supervisor = s.supervisor, facility = SAGUARO) {
  const b = await station(s, supervisor);
  return b.post(`/staff/coverage/${facility}/assignments/${assignmentId}/${action}`, { csrf: actionToken(`staff-${action}-${assignmentId}`, b.cookie(DOC_SESSION)), reason });
}
async function authorizeReview(s, accountId, options = {}) {
  const result = await coverageAction(s, "authorize-review", await coiiiAssignment(s, accountId, options.facility ?? SAGUARO), undefined, options.supervisor, options.facility);
  assert.equal(result.status, 200, text(result.html).slice(0, 300));
  return result;
}

// ---- Review requests.
const reviewPath = (itemId, facility = SAGUARO) => `/staff/queue/${facility}/reviews/${itemId}`;
const decideToken = (b, itemId) => actionToken(`staff-decide-review-${itemId}`, b.cookie(DOC_SESSION));
const decide = (b, itemId, { outcome = "return", reason = REASON, confirm = "yes" } = {}, facility = SAGUARO) =>
  b.post(`${reviewPath(itemId, facility)}/decide`, { csrf: decideToken(b, itemId), outcome, reason, ...(confirm ? { confirm } : {}) });

// ---- Database views.
const events = (s) => s.db.sensitiveAccessEvent.findMany({ orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
const reviewState = async (s) => JSON.stringify([
  await s.db.participantInquiryDraft.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantInquiryConsent.findMany({ orderBy: { id: "asc" } }),
  await s.db.inquiryReviewItem.findMany({ orderBy: { id: "asc" } }),
  await s.db.inquiryReviewDecision.findMany({ orderBy: { id: "asc" } }),
]);
async function tableCounts(db) {
  const tables = await db.$queryRaw`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename`;
  const counts = {};
  for (const { name } of tables) counts[name] = Number((await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${name}"`))[0].n);
  return counts;
}
const countChanges = (before, after) => Object.fromEntries(Object.keys(after).filter((k) => after[k] !== before[k]).map((k) => [k, after[k] - before[k]]));
function setClock(s, instant) {
  const delta = +instant - +s.w.now();
  assert.ok(delta >= 0, "the fixture clock only moves forward");
  s.w.advance(delta);
}

// A stand-in for waiting on another transaction (labeled test wrapper; PGlite has one connection, so nothing really
// contends): the same database, except that an armed hook runs once just before the first raw query whose SQL contains
// its text. The hook receives the transaction, so it can move the clock (as a lock wait would) or write inside the
// same transaction (as another transaction that committed before the lock was granted would appear).
function waitingClient(db) {
  let armed = null;
  const wrapTx = (tx) => new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === "$queryRaw" || prop === "$executeRaw") {
        return async (strings, ...values) => {
          if (armed && strings.join("?").includes(armed.text)) { const { run } = armed; armed = null; await run(target); }
          return value.call(target, strings, ...values);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const client = new Proxy(db, {
    get(target, prop) {
      if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { client, arm: (match, run) => { armed = { text: match, run }; }, fired: () => armed === null };
}

// Records the SQL text of every raw query (locks are raw queries), in order. Labeled test wrapper; it changes nothing.
function recordingClient(db) {
  const log = [];
  const wrapTx = (tx) => new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === "$queryRaw" || prop === "$executeRaw") return (strings, ...values) => { log.push(strings.join("?").replace(/\s+/g, " ")); return value.call(target, strings, ...values); };
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const client = new Proxy(db, {
    get(target, prop) {
      if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { client, log, clear: () => { log.length = 0; } };
}
const GRANT_LOCK = "FROM hosted_workstation_grants WHERE token_hash = ? FOR SHARE";
const SESSION_LOCK = "FROM professional_sessions WHERE token_hash = ? FOR SHARE";
const position = (log, text) => log.findIndex((sql) => sql.includes(text));

const OUTCOME_CASES = [
  { outcome: "approve", status: "APPROVED_FOR_DELIVERY", label: "Approved for delivery", stage: "Delivered · Awaiting the program's acknowledgment",
    page: /DOC review approved your question for delivery on .* Approval for delivery isn't delivery[\s\S]*Delivered to the program on .* The program hasn't acknowledged receipt yet\.[\s\S]*Reviewer's reason/ },
  { outcome: "return", status: "RETURNED_FOR_CORRECTION", label: "Returned for correction", stage: "Returned for correction · Not sent",
    page: /DOC review returned your question for correction on .* Nothing was sent to the program\. Reviewer's reason .* Your submitted question below is kept exactly as it was\. A corrected question needs your fresh approval before staff can submit it again\./ },
  { outcome: "reject", status: "REJECTED", label: "Rejected", stage: "Not approved in DOC review · Not sent",
    page: /DOC review didn't approve your question on .* Nothing was sent to the program\. Reviewer's reason .* Your submitted question below is kept exactly as it was\./ },
];

describe("DOC review decisions on questions in the facility queue", () => {
  for (const c of OUTCOME_CASES) {
    it(`records "${c.label}" once, after the original consent deadline, with logged access, a delivery only for approval, and the outcome shown to the participant`, async (t) => {
      const s = await scene(t);
      const { draftId, consent, item } = await queued(s);
      // The supervisor gives the COIII question review authority on the coverage page.
      const granted = await authorizeReview(s, s.officerId);
      assert.match(text(granted.html), /Fictional Review Officer can now review participant questions in DOC review at this facility\./);
      const authorization = await s.db.inquiryReviewAuthorization.findFirst({ where: { accountId: s.officerId } });
      assert.deepEqual([authorization.grantedById, authorization.revokedAt], [s.supervisorId, null]);

      // Long after the original 24-hour consent window: the timely queue entry can still be reviewed.
      setClock(s, +consent.expiresAt + 2 * DAY);
      const b = await station(s, s.officer);
      const queue = await b.get(`/staff/queue/${SAGUARO}`);
      assert.match(queue.html, new RegExp(`href="${reviewPath(item.id)}">Open review`));
      assert.ok(!queue.html.includes(MARKER), "the queue never shows the question");
      assert.equal((await events(s)).length, 0, "listing the queue opens nothing");

      // Opening the review shows the exact submitted version and logs one access, without content.
      const page = await b.get(reviewPath(item.id));
      assert.equal(page.status, 200);
      const pageText = text(page.html);
      for (const expected of ["Review a participant question", QUESTION, "Employment rules", "Canyon Path Residence", "Facility policy: Assisted review permitted.",
        "Entered into review by Fictional Review Officer. That was you", "Opening, claiming and staff changes don't restart this deadline."]) {
        assert.ok(pageText.includes(expected), expected);
      }
      const [opened] = await events(s);
      assert.deepEqual([opened.actorId, opened.permissionGroup, opened.assignmentId, opened.facilityId, opened.recordType, opened.recordId, opened.action, +opened.occurredAt],
        [s.officerId, "COIII", await coiiiAssignment(s, s.officerId), SAGUARO, "INQUIRY_REVIEW_ITEM", item.id, "OPENED_FOR_REVIEW", +s.w.now()]);
      assert.ok(!JSON.stringify(opened).includes(MARKER), "the access log holds no content");

      // The decision.
      const before = await tableCounts(s.db);
      const [draftBefore, consentBefore] = [await s.db.participantInquiryDraft.findUnique({ where: { id: draftId } }), await s.db.participantInquiryConsent.findUnique({ where: { id: consent.id } })];
      const decidedAt = s.w.now();
      const done = await decide(b, item.id, { outcome: c.outcome });
      assert.equal(done.status, 200, text(done.html).slice(0, 400));
      assert.match(text(done.html), new RegExp(`Decision recorded for Fictional Participant A's question: ${c.label}, at .* The participant can see the outcome and your reason\\. ${c.status === "APPROVED_FOR_DELIVERY" ? "It was delivered to the program's inbox at .* The program has not acknowledged it yet\\." : "Nothing has been sent to the program\\."}`));
      // Exactly one decision row, and the item's status. An approval also creates its one delivery, one attempt and the program's
      // inbox snapshot (test/provider-delivery.test.js); no other kind of change.
      assert.deepEqual(countChanges(before, await tableCounts(s.db)), c.status === "APPROVED_FOR_DELIVERY" ? { inquiry_review_decisions: 1, provider_delivery_attempts: 1, provider_deliveries: 1, provider_inbox_items: 1 } : { inquiry_review_decisions: 1 });
      const decision = await s.db.inquiryReviewDecision.findUnique({ where: { reviewItemId: item.id } });
      assert.deepEqual([decision.outcome, decision.reason, decision.reviewerId, decision.reviewerAssignmentId, decision.reviewAuthorizationId, decision.facilityId,
        decision.independentReviewRequired, decision.reviewerSubmitted, +decision.decidedAt],
        [c.status, REASON, s.officerId, await coiiiAssignment(s, s.officerId), authorization.id, SAGUARO, false, true, +decidedAt]);
      const after = await s.db.inquiryReviewItem.findUnique({ where: { id: item.id } });
      assert.deepEqual({ ...after, status: "-" }, { ...item, status: "-" }, "the submitted version, attribution and review clock are unchanged");
      assert.equal(after.status, c.status);
      assert.deepEqual(await s.db.participantInquiryDraft.findUnique({ where: { id: draftId } }), draftBefore, "the participant's question row is untouched");
      assert.deepEqual(await s.db.participantInquiryConsent.findUnique({ where: { id: consent.id } }), consentBefore, "the consumed consent is untouched");
      assert.equal(consentBefore.status, "CONSUMED");

      // The queue moves it to recently decided; reopening shows the record with no form; a second decision is refused.
      const queueAfter = text(done.html);
      assert.match(queueAfter, /No questions are awaiting DOC review\./);
      assert.match(queueAfter, new RegExp(`Recently decided questions Fictional Participant A · DOC 000417A ${c.label} .* by Fictional Review Officer`));
      const reopened = await b.get(reviewPath(item.id));
      assert.match(text(reopened.html), new RegExp(`Review decision Outcome ${c.label} Reason ${escapeRe(REASON)} Reviewer Fictional Review Officer .* Overlap The reviewer also entered this question into review\\.`));
      assert.ok(!reopened.html.includes("/decide\""), "no decision form");
      assert.equal((await events(s)).length, 2, "each opening is logged");
      const state = await reviewState(s);
      const again = await decide(b, item.id, { outcome: "reject" });
      assert.equal(again.status, 409);
      assert.match(text(again.html), new RegExp(`Your decision was not recorded This question was already decided: ${c.label} by Fictional Review Officer on .*\\.`));
      assert.equal(await reviewState(s), state);

      // The participant sees the outcome and the reason, and the question stays as submitted.
      const p = await participantAt(s);
      const workspace = text((await p.get("/participant")).html);
      assert.ok(workspace.includes(c.stage), c.stage);
      assert.ok(workspace.includes(`Reviewer's reason: ${REASON}`));
      const own = await p.get(`/participant/questions/${draftId}`);
      const ownText = text(own.html);
      assert.match(ownText, c.page);
      assert.ok(ownText.includes(REASON) && ownText.includes(QUESTION));
      assert.ok(!ownText.includes("Fictional Review Officer"), "the participant isn't shown the reviewer's identity");
      assert.ok(!own.html.includes("/changes\""), "no Make changes on a reviewed question");
      assert.equal((await p.get(`/participant/questions/${draftId}/review`)).status, 303, "the final review page is closed");
      if (c.status === "APPROVED_FOR_DELIVERY") assert.ok(!ownText.includes("fresh approval"));
    });
  }

  it("isolates every direct request: no review authority, other facilities, other roles, unknown IDs, other tokens, other participants and private drafts", async (t) => {
    const s = await scene(t);
    const mesquite = await mesquiteTeam(s);
    // A private draft to another program (labeled fixture: Desert takes questions for this case only). It must never
    // reach a staff page.
    await s.db.programLocation.update({ where: { id: DESERT }, data: { inquiriesEnabled: true } });
    const { item, draftId, consent } = await queued(s);
    const pp = await participantAt(s);
    const privateForm = await pp.get(`/participant/questions/new/${DESERT}`);
    const desertStart = `/participant/questions/new/${DESERT}`;
    assert.equal(privateForm.status, 200, text(privateForm.html).slice(0, 300));
    assert.equal((await pp.post(desertStart, { csrf: fieldIn(privateForm.html, desertStart), topic: "COSTS", question: `What does it cost? ${PRIVATE_MARKER}` })).status, 200);
    assert.equal(await s.db.participantInquiryDraft.count({ where: { question: { contains: PRIVATE_MARKER }, status: "DRAFT" } }), 1);
    const baseline = await reviewState(s);

    // The submitting COIII without review authority: the uniform denial; nothing logged.
    const officer = await station(s, s.officer);
    assert.match(text((await officer.get(`/staff/queue/${SAGUARO}`)).html), /Opening a question for review needs question review authority from a facility supervisor\./);
    assert.ok(!(await officer.get(`/staff/queue/${SAGUARO}`)).html.includes(`${reviewPath(item.id)}"`));
    assert.equal((await officer.get(reviewPath(item.id))).status, 403);
    assert.equal((await decide(officer, item.id)).status, 403);
    // Even a malformed form gets the denial, not field errors.
    assert.equal((await decide(officer, item.id, { outcome: "", reason: "", confirm: "" })).status, 403);
    // The capability-management delegation is not review authority.
    const assignment = await coiiiAssignment(s, s.officerId);
    assert.equal((await coverageAction(s, "delegate", assignment, "Fictional: manages permissions.")).status, 200);
    assert.equal((await (await station(s, s.officer)).get(reviewPath(item.id))).status, 403);

    // Another facility's authorized reviewer: neither facility's URL works.
    await authorizeReview(s, mesquite.officerId, { supervisor: mesquite.supervisor, facility: MESQUITE });
    const other = await station(s, mesquite.officer);
    for (const facility of [SAGUARO, MESQUITE]) {
      assert.equal((await other.get(reviewPath(item.id, facility))).status, 403, facility);
      assert.equal((await decide(other, item.id, {}, facility)).status, 403, facility);
    }
    assert.ok(!text((await other.get(`/staff/queue/${MESQUITE}`)).html).includes("Participant A"));
    // A supervisor (and an administrator) is not a reviewer.
    const supervisor = await station(s, s.supervisor);
    assert.equal((await supervisor.get(reviewPath(item.id))).status, 403);
    assert.equal((await decide(supervisor, item.id)).status, 403);
    assert.equal((await events(s)).length, 0, "no refused request logged an opening");
    assert.equal(await reviewState(s), baseline);

    // With review authority: unknown, malformed, draft and consent IDs look the same as another facility's item.
    await authorizeReview(s, s.officerId);
    const reviewer = await station(s, s.officer);
    for (const id of ["not-an-id", "01a25e4b-0000-7000-8000-000000000000", draftId, consent.id]) assert.equal((await reviewer.get(reviewPath(id))).status, 403, id);
    assert.equal((await reviewer.get(reviewPath(item.id, MESQUITE))).status, 403, "the URL's facility must be the participant's current facility");
    // A token for another item or action is refused.
    assert.equal((await reviewer.post(`${reviewPath(item.id)}/decide`, { csrf: actionToken(`staff-decide-review-${draftId}`, reviewer.cookie(DOC_SESSION)), outcome: "approve", reason: REASON, confirm: "yes" })).status, 403);
    assert.equal((await reviewer.post(`${reviewPath(item.id)}/decide`, { csrf: actionToken(`staff-submit-question-${item.id}`, reviewer.cookie(DOC_SESSION)), outcome: "approve", reason: REASON, confirm: "yes" })).status, 403);
    // The reviewer's own session from a browser without the workstation grant.
    const stray = browser(s.doc.base);
    const outside = await stray.get(reviewPath(item.id), { cookie: `${DOC_SESSION}=${reviewer.cookie(DOC_SESSION)}` });
    assert.notEqual(outside.status, 200);
    assert.ok(!outside.html.includes(MARKER));
    assert.equal(await reviewState(s), baseline);

    // Field errors for an authorized reviewer: nothing recorded, the typed reason is kept.
    const invalid = await decide(reviewer, item.id, { outcome: "", reason: "   ", confirm: "" });
    assert.equal(invalid.status, 400);
    assert.match(text(invalid.html), /There is a problem with this decision Nothing was recorded\. Choose an outcome\. Enter a reason of up to 1000 characters\. The participant sees it\. Confirm that you checked/);
    const tooLong = await decide(reviewer, item.id, { outcome: "approve", reason: "x".repeat(1001) });
    assert.equal(tooLong.status, 400);
    assert.equal((await decide(reviewer, item.id, { outcome: "veto" })).status, 400);
    assert.equal(await reviewState(s), baseline);

    // The review page and queue never show the private draft, whatever the reviewer opens.
    const page = await reviewer.get(reviewPath(item.id));
    assert.ok(page.html.includes(MARKER), "the submitted version is shown to the authorized reviewer");
    for (const html of [page.html, (await reviewer.get(`/staff/queue/${SAGUARO}`)).html]) assert.ok(!html.includes(PRIVATE_MARKER), "a private draft never reaches a staff page");

    // Another participant can't see Participant A's decision.
    assert.equal((await decide(reviewer, item.id, { outcome: "reject" })).status, 200);
    const passwordB = `fictional passphrase ${randomBytes(9).toString("hex")}`;
    await s.db.participantCredential.create({ data: { accountId: B, passwordHash: await hashParticipantPassword(passwordB) } });
    const pb = browser(s.main.base);
    const pageB = await pb.get(`/participant/sign-in/${MESQUITE}`);
    assert.equal((await pb.post(`/participant/sign-in/${MESQUITE}`, { csrf: csrfOf(pageB.html), docNumber: "0090215", password: passwordB })).status, 303);
    const seenByB = await pb.get(`/participant/questions/${draftId}`);
    assert.equal(seenByB.status, 404);
    assert.ok(!seenByB.html.includes(REASON) && !text((await pb.get("/participant")).html).includes(REASON));
    // The review routes are not served at the participant address.
    const closed = await pb.get(reviewPath(item.id));
    assert.notEqual(closed.status, 200);
    assert.ok(!closed.html.includes(MARKER));
  });

  it("loses review authority at once: revocation, suspension, the assignment's end and a transfer all refuse the read and the decision; the receiving facility's reviewer decides with the original clock", async (t) => {
    const s = await scene(t);
    const mesquite = await mesquiteTeam(s);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const assignment = await coiiiAssignment(s, s.officerId);
    let b = await station(s, s.officer);
    assert.equal((await b.get(reviewPath(item.id))).status, 200);
    const state = await reviewState(s);

    // Revocation on the coverage page: the open page's form no longer works.
    const revoked = await coverageAction(s, "revoke-review", assignment, "Fictional: reassigned to other duties.");
    assert.match(text(revoked.html), /Fictional Review Officer can no longer review participant questions\./);
    assert.equal((await b.get(reviewPath(item.id))).status, 403);
    assert.equal((await decide(b, item.id)).status, 403);
    assert.equal(await reviewState(s), state);
    // History keeps both records, and a later authorization is a new row.
    await authorizeReview(s, s.officerId);
    assert.equal(await s.db.inquiryReviewAuthorization.count({ where: { accountId: s.officerId } }), 2);
    b = await station(s, s.officer);
    assert.equal((await b.get(reviewPath(item.id))).status, 200);

    // Suspension of the COIII assignment: the authorization stays on record but cannot be used.
    assert.equal((await coverageAction(s, "suspend", assignment, "Fictional: suspended pending review.")).status, 200);
    // Their only assignment is suspended, so the session no longer verifies: it is ended (a redirect to sign in).
    const suspendedRead = await b.get(reviewPath(item.id));
    assert.ok([303, 403].includes(suspendedRead.status), String(suspendedRead.status));
    assert.ok(!suspendedRead.html.includes(MARKER));
    assert.ok([401, 403].includes((await decide(b, item.id)).status));
    assert.equal(await reviewState(s), state);
    assert.equal(await s.db.inquiryReviewAuthorization.count({ where: { accountId: s.officerId, revokedAt: null } }), 1);
    const supervisorPage = await (await station(s, s.supervisor)).get(`/staff/coverage/${SAGUARO}`);
    assert.match(text(supervisorPage.html), /Authorized to review participant questions .* Not usable now: the assignment or account is not active\./);
    const restoreAt = await station(s, s.supervisor);
    assert.equal((await restoreAt.post(`/staff/coverage/${SAGUARO}/assignments/${assignment}/restore`, { csrf: actionToken(`staff-restore-${assignment}`, restoreAt.cookie(DOC_SESSION)), reason: "Fictional: cleared.", authority: "yes" })).status, 200);
    b = await station(s, s.officer);
    assert.equal((await b.get(reviewPath(item.id))).status, 200, "restoration makes the unrevoked authorization usable again");

    // The assignment's effective period ends (labeled fixture: end dates are set by enrollment, not built here).
    b = await station(s, s.officer);
    await s.db.accessAssignment.update({ where: { id: assignment }, data: { effectiveUntil: new Date(+s.w.now() + MINUTE) } });
    s.w.advance(2 * MINUTE);
    const ended = await b.get(reviewPath(item.id));
    assert.notEqual(ended.status, 200);
    assert.ok(!ended.html.includes(MARKER));
    assert.notEqual((await decide(b, item.id)).status, 200);
    await s.db.accessAssignment.update({ where: { id: assignment }, data: { effectiveUntil: null } });
    assert.equal(await reviewState(s), state);

    // Transfer (labeled fixture: the transfer workflow is not built): the originating facility's reviewers lose it, and
    // an authorized reviewer at the receiving facility decides it with the original queue-entry and due times.
    await s.db.participantProfile.update({ where: { id: A_PROFILE }, data: { currentFacilityId: MESQUITE } });
    b = await station(s, s.officer);
    assert.equal((await b.get(reviewPath(item.id))).status, 403);
    assert.equal((await decide(b, item.id)).status, 403);
    assert.ok(!text((await b.get(`/staff/queue/${SAGUARO}`)).html).includes("Participant A"));
    const m = await station(s, mesquite.officer);
    assert.equal((await m.get(reviewPath(item.id, MESQUITE))).status, 403, "the receiving facility's COIII needs review authority too");
    await authorizeReview(s, mesquite.officerId, { supervisor: mesquite.supervisor, facility: MESQUITE });
    const m2 = await station(s, mesquite.officer);
    assert.match(text((await m2.get(`/staff/queue/${MESQUITE}`)).html), /Questions awaiting DOC review .*Fictional Participant A · DOC 000417A/);
    assert.equal((await decide(m2, item.id, { outcome: "approve" }, MESQUITE)).status, 200);
    const decision = await s.db.inquiryReviewDecision.findUnique({ where: { reviewItemId: item.id } });
    assert.deepEqual([decision.reviewerId, decision.facilityId, decision.reviewerSubmitted], [mesquite.officerId, MESQUITE, false]);
    const moved = await s.db.inquiryReviewItem.findUnique({ where: { id: item.id } });
    assert.deepEqual([+moved.submittedAt, +moved.reviewDueAt, moved.submittedFacilityId], [+item.submittedAt, +item.reviewDueAt, SAGUARO], "the original clock and attribution are kept");
  });

  it("decides after every lock wait: revocation, transfer, a newly required independent reviewer and session expiry during the wait record nothing", async (t) => {
    const s = await scene(t);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const waiting = waitingClient(s.db);
    // The hosted DOC rules, composed as src/services.js composes them for the DOC address.
    const staff = createStaffWorkspaces({ db: waiting.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    let b = await station(s, s.officer);
    const attempt = () => staff.decide({ token: b.cookie(DOC_SESSION), facilityId: SAGUARO, itemId: item.id, outcome: "return", reason: REASON, confirmed: true });
    const refusedAs = (kind, pattern) => (error) => error instanceof StaffProblem && error.kind === kind && (!pattern || pattern.test(error.message));
    const state = await reviewState(s);
    const LAST_LOCK = "FROM facilities AS facility JOIN agencies";

    // Revoked by another transaction that committed while this one waited (stand-in: written in this transaction just
    // before the review authorization lock).
    waiting.arm("FROM inquiry_review_authorizations", (tx) => tx.$executeRaw`
      UPDATE inquiry_review_authorizations SET revoked_at = ${s.w.now()}, revoked_by_id = ${s.supervisorId}::uuid, revocation_reason = 'Fictional: revoked during the wait.'
      WHERE account_id = ${s.officerId}::uuid AND revoked_at IS NULL`);
    await assert.rejects(attempt(), refusedAs("denied"));
    assert.ok(waiting.fired());
    assert.equal(await reviewState(s), state);

    // The participant transferred while it waited (stand-in, as above, before the last lock).
    waiting.arm(LAST_LOCK, (tx) => tx.$executeRaw`UPDATE participant_profiles SET current_facility_id = ${MESQUITE}::uuid WHERE id = ${A_PROFILE}::uuid`);
    await assert.rejects(attempt(), refusedAs("denied"));
    assert.equal(await reviewState(s), state);

    // The facility began requiring an independent reviewer while it waited; this reviewer submitted the question.
    waiting.arm(LAST_LOCK, (tx) => tx.$executeRaw`UPDATE facilities SET independent_inquiry_review = true WHERE id = ${SAGUARO}::uuid`);
    await assert.rejects(attempt(), refusedAs("changed", /independent reviewer/));
    assert.equal(await reviewState(s), state);

    // The staff session's idle limit passed while it waited: refused, and the session is ended.
    b = await station(s, s.officer);
    waiting.arm(LAST_LOCK, () => s.w.advance(16 * MINUTE));
    await assert.rejects(attempt(), refusedAs("session"));
    assert.equal(await reviewState(s), state);

    // Control: a wait inside every limit records the decision, stamped with the reading taken after the wait.
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    waiting.arm(LAST_LOCK, () => s.w.advance(5 * MINUTE));
    const result = await attempt();
    assert.equal(+result.decidedAt, waitedUntil);
    assert.equal(+(await s.db.inquiryReviewDecision.findUnique({ where: { reviewItemId: item.id } })).decidedAt, waitedUntil);
  });

  it("applies the facility's independence policy: by default the submitter may review (overlap recorded); when required, only a different reviewer reads or decides", async (t) => {
    const s = await scene(t);
    const second = await colleague(s);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);

    // Independent review required (labeled fixture: facility policy configuration is not built).
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentInquiryReview: true } });
    let b = await station(s, s.officer);
    const queue = text((await b.get(`/staff/queue/${SAGUARO}`)).html);
    assert.match(queue, /Facility policy: independent reviewer required\./);
    assert.match(queue, /This facility requires an independent reviewer, and you entered this question into review\. Another authorized reviewer reviews it\./);
    assert.match(queue, /No eligible reviewer is available at this facility now, so it stays pending\./);
    const blocked = await b.get(reviewPath(item.id));
    assert.equal(blocked.status, 200);
    assert.match(text(blocked.html), /This facility requires an independent reviewer\. You entered this question into DOC review, so a different authorized reviewer must review it\./);
    assert.ok(!blocked.html.includes(MARKER), "no content for a barred reviewer");
    assert.equal((await events(s)).length, 0, "nothing logged as opened");
    const state = await reviewState(s);
    const refused = await decide(b, item.id);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /a different authorized reviewer must review it\. Your decision was not recorded\./);
    assert.equal(await reviewState(s), state);
    // The supervisor's page shows the policy.
    assert.match(text((await (await station(s, s.supervisor)).get(`/staff/coverage/${SAGUARO}`)).html), /Facility policy: independent reviewer required\./);

    // A different authorized reviewer reads and decides; the decision records the policy and no overlap.
    const c = await station(s, second);
    assert.equal((await c.get(reviewPath(item.id))).status, 403, "a colleague without review authority can't");
    await authorizeReview(s, second.accountId);
    b = await station(s, s.officer);
    assert.ok(!text((await b.get(`/staff/queue/${SAGUARO}`)).html).includes("No eligible reviewer is available"));
    const c2 = await station(s, second);
    const page = await c2.get(reviewPath(item.id));
    assert.match(text(page.html), /Entered into review by Fictional Review Officer\. .*Facility policy: Independent reviewer required\./);
    assert.equal((await decide(c2, item.id, { outcome: "approve" })).status, 200);
    const decision = await s.db.inquiryReviewDecision.findUnique({ where: { reviewItemId: item.id } });
    assert.deepEqual([decision.reviewerId, decision.independentReviewRequired, decision.reviewerSubmitted], [second.accountId, true, false]);
    // After the decision the submitter still can't open the decided record under this policy.
    b = await station(s, s.officer);
    assert.ok(!(await b.get(reviewPath(item.id))).html.includes(MARKER));
  });

  it("claims a review once, permits scoped takeover and supervisor reassignment without sharing content or changing the deadline", async t => {
    const s = await scene(t);
    const second = await colleague(s);
    const {item} = await queued(s);
    const mine = await coiiiAssignment(s,s.officerId);
    const theirs = await coiiiAssignment(s,second.accountId);
    await authorizeReview(s,s.officerId);
    const b = await station(s,s.officer);
    const c = await station(s,second,{shareWith:b});
    const supervisor = await station(s,s.supervisor,{shareWith:b});
    const assign = (client,owner,revision,area="queue") => client.post(`/staff/${area}/${SAGUARO}/handoff/question/${item.id}`, {
      csrf:actionToken(`handoff-${area}-${SAGUARO}-question-${item.id}-${revision}`,client.cookie(DOC_SESSION)),
      reason:"Shift coverage",owner,revision:String(revision),
    });
    assert.equal((await assign(c,theirs,0)).status,403);
    await authorizeReview(s,second.accountId);
    assert.equal((await assign(b,theirs,0)).status,403);
    const queue = "/staff/queue/"+SAGUARO;
    assert.match((await b.get(queue)).html,/Claim review/);
    const claims = await Promise.all([assign(b,mine,0),assign(b,mine,0)]);
    assert.deepEqual(claims.map(x=>x.status).sort(),[200,409]);
    assert.equal((await assign(c,theirs,1)).status,200);
    assert.match((await b.get(queue)).html,/task has moved from you/);
    const coverage = await supervisor.get("/staff/coverage/"+SAGUARO);
    assert.match(coverage.html,/Assign review/);
    assert.ok(!coverage.html.includes("000417A"));
    assert.equal((await assign(supervisor,mine,2,"coverage")).status,200);
    assert.equal(await s.db.reviewHandoff.count(),3);
    assert.equal((await coverageAction(s,"suspend",mine,"Shift interruption")).status,200);
    const restoreAt = await station(s,s.supervisor);
    assert.equal((await restoreAt.post(`/staff/coverage/${SAGUARO}/assignments/${mine}/restore`, { csrf: actionToken(`staff-restore-${mine}`, restoreAt.cookie(DOC_SESSION)),reason:"Returned to duty",authority:"yes" })).status,200);
    assert.match(text((await c.get(queue)).html), /Awaiting DOC review Unassigned/);
    assert.equal(+(await s.db.inquiryReviewItem.findUniqueOrThrow({where:{id:item.id}})).reviewDueAt,+item.reviewDueAt);
    assert.equal((await decide(c,item.id,{outcome:"return"})).status,200);
    assert.equal((await assign(c,theirs,3)).status,403);
  });

  it("lets exactly one of competing decisions win: simultaneous reviewers and repeated clicks record one decision", async (t) => {
    const s = await scene(t);
    const second = await colleague(s);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    await authorizeReview(s, second.accountId);
    const b = await station(s, s.officer);
    const c = await station(s, second, { shareWith: b });
    const results = await Promise.all([
      decide(b, item.id, { outcome: "approve" }), decide(c, item.id, { outcome: "reject" }), decide(b, item.id, { outcome: "return" }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    const decision = await s.db.inquiryReviewDecision.findUnique({ where: { reviewItemId: item.id } });
    for (const refused of results.filter((r) => r.status === 409)) assert.match(text(refused.html), /This question was already decided: .* Your decision was not recorded\./);
    assert.equal(await s.db.inquiryReviewDecision.count(), 1);
    assert.equal((await s.db.inquiryReviewItem.findUnique({ where: { id: item.id } })).status, decision.outcome);
    // Claiming or ownership plays no part: the colleague who did not submit could equally have won.
    assert.ok([s.officerId, second.accountId].includes(decision.reviewerId));
  });

  it("reads submitted text only at one locked reading: a transfer, revocation, policy change, idle expiry or grant revocation before the content read returns no text and logs nothing", async (t) => {
    const s = await scene(t);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const waiting = waitingClient(s.db);
    // The hosted DOC rules, composed as src/services.js composes them for the DOC address.
    const staff = createStaffWorkspaces({ db: waiting.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    let b = await station(s, s.officer);
    const open = () => staff.reviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id);
    const refusedAs = (kind) => (error) => error instanceof StaffProblem && error.kind === kind;
    // Each hook runs inside the read's transaction after its first checks passed and before the content read: a stand-in
    // for another transaction that committed in that gap (labeled wrapper). The read's transaction is rolled back with
    // the refusal, so the stand-in write is undone as well.
    const FIRST_LOCK = "FROM accounts AS account JOIN participant_profiles AS profile";
    const noRead = async () => {
      assert.ok(waiting.fired(), "the hook ran");
      assert.equal((await events(s)).length, 0, "no access event");
    };

    // A transfer to Mesquite.
    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`UPDATE participant_profiles SET current_facility_id = ${MESQUITE}::uuid WHERE id = ${A_PROFILE}::uuid`);
    await assert.rejects(open(), refusedAs("denied"));
    await noRead();

    // The reviewer's authorization is revoked.
    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`
      UPDATE inquiry_review_authorizations SET revoked_at = ${s.w.now()}, revoked_by_id = ${s.supervisorId}::uuid, revocation_reason = 'Fictional: revoked in the gap.'
      WHERE account_id = ${s.officerId}::uuid AND revoked_at IS NULL`);
    await assert.rejects(open(), refusedAs("denied"));
    await noRead();

    // The facility starts requiring an independent reviewer, and this reviewer submitted it: the barred page, no text.
    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`UPDATE facilities SET independent_inquiry_review = true WHERE id = ${SAGUARO}::uuid`);
    const barred = await open();
    assert.match(barred.blocked, /requires an independent reviewer/);
    assert.ok(!JSON.stringify(barred).includes(MARKER), "no question text");
    await noRead();
    // That read returned normally, so its transaction (and the stand-in policy write) committed: reset it.
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentInquiryReview: false } });

    // The workstation grant is revoked (which removes its sessions).
    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`DELETE FROM hosted_workstation_grants`);
    await assert.rejects(open(), refusedAs("session"));
    await noRead();

    // The staff session's idle limit passes while the read waits for its locks.
    b = await station(s, s.officer);
    waiting.arm("FROM professional_sessions WHERE token_hash", () => s.w.advance(16 * MINUTE));
    await assert.rejects(open(), refusedAs("session"));
    await noRead();
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0, "the session that no longer verified was ended");

    // Control: a wait inside every limit reads the text and logs one event, stamped with the post-wait reading.
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    waiting.arm(FIRST_LOCK, () => s.w.advance(5 * MINUTE));
    const page = await open();
    assert.equal(page.item.question, QUESTION);
    const logged = await events(s);
    assert.deepEqual([logged.length, +logged[0].occurredAt, logged[0].recordId], [1, waitedUntil, item.id]);
  });

  it("rechecks supervisor grant and revoke after lock waits and on retries: expiry, lost authority, a changed target and a concurrent revocation leave the permission history unchanged", async (t) => {
    const s = await scene(t);
    const assignment = await coiiiAssignment(s, s.officerId);
    const supervisorAssignment = (await s.db.accessAssignment.findFirst({ where: { accountId: s.supervisorId, permissionGroup: "SUPERVISOR" } })).id;
    const waiting = waitingClient(s.db);
    const staff = createStaffWorkspaces({ db: waiting.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    let sb = await station(s, s.supervisor);
    const change = (action) => staff.changeReviewAuthority({ token: sb.cookie(DOC_SESSION), facilityId: SAGUARO, assignmentId: assignment, action, reason: "Fictional: reviewer change." });
    const refusedAs = (kind, pattern) => (error) => error instanceof StaffProblem && error.kind === kind && (!pattern || pattern.test(error.message));
    const history = async () => JSON.stringify([
      await s.db.inquiryReviewAuthorization.findMany({ orderBy: { id: "asc" } }),
      await s.db.accessAssignmentChange.findMany({ orderBy: { id: "asc" } }),
    ]);
    const AUTHORIZATION_LOCK = "FROM inquiry_review_authorizations WHERE assignment_id";
    let before = await history();

    // The supervisor's idle limit passes during the wait: refused, the session ended, and no history written.
    waiting.arm(AUTHORIZATION_LOCK, () => s.w.advance(16 * MINUTE));
    await assert.rejects(change("authorize"), refusedAs("session"));
    assert.ok(waiting.fired());
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(sb.cookie(DOC_SESSION)) } }), 0, "the session that no longer verified was ended");
    assert.equal(await history(), before);

    // The supervisor's own assignment ends during the wait (labeled fixture: its end date is set one minute ahead).
    sb = await station(s, s.supervisor);
    await s.db.accessAssignment.update({ where: { id: supervisorAssignment }, data: { effectiveUntil: new Date(+s.w.now() + MINUTE) } });
    before = await history();
    waiting.arm(AUTHORIZATION_LOCK, () => s.w.advance(2 * MINUTE));
    await assert.rejects(change("authorize"), (error) => error instanceof StaffProblem && ["denied", "session"].includes(error.kind));
    assert.equal(await history(), before);
    await s.db.accessAssignment.update({ where: { id: supervisorAssignment }, data: { effectiveUntil: null } });

    // The target COIII assignment ends during the wait (labeled fixture, as above).
    sb = await station(s, s.supervisor);
    await s.db.accessAssignment.update({ where: { id: assignment }, data: { effectiveUntil: new Date(+s.w.now() + MINUTE) } });
    before = await history();
    waiting.arm(AUTHORIZATION_LOCK, () => s.w.advance(2 * MINUTE));
    await assert.rejects(change("authorize"), refusedAs("changed", /isn't active/));
    assert.equal(await history(), before);
    await s.db.accessAssignment.update({ where: { id: assignment }, data: { effectiveUntil: null } });

    // A serialization failure, retried after the idle limit passed: the retry checks the session again and refuses.
    sb = await station(s, s.supervisor);
    before = await history();
    waiting.arm(AUTHORIZATION_LOCK, () => {
      s.w.advance(16 * MINUTE);
      throw Object.assign(new Error("Simulated serialization failure (labeled test wrapper)."), { code: "P2034" });
    });
    await assert.rejects(change("authorize"), refusedAs("session"));
    assert.ok(waiting.fired());
    assert.equal(await history(), before);

    // Control: a wait inside every limit authorizes, stamped with the post-wait reading and the rechecked supervisor.
    sb = await station(s, s.supervisor);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    waiting.arm(AUTHORIZATION_LOCK, () => s.w.advance(5 * MINUTE));
    assert.deepEqual(await change("authorize"), { authorized: true, name: "Fictional Review Officer" });
    const granted = await s.db.inquiryReviewAuthorization.findFirst({ where: { assignmentId: assignment } });
    assert.deepEqual([+granted.grantedAt, granted.grantedById], [waitedUntil, s.supervisorId]);

    // Revocation: another supervisor's revocation committed during the wait (stand-in written in this transaction just
    // before the authorization lock; rolled back with the refusal).
    sb = await station(s, s.supervisor);
    before = await history();
    waiting.arm(AUTHORIZATION_LOCK, (tx) => tx.$executeRaw`
      UPDATE inquiry_review_authorizations SET revoked_at = ${s.w.now()}, revoked_by_id = ${s.supervisorId}::uuid, revocation_reason = 'Fictional: revoked by another transaction.'
      WHERE assignment_id = ${assignment}::uuid AND revoked_at IS NULL`);
    await assert.rejects(change("revoke"), refusedAs("changed", /doesn't currently have/));
    assert.equal(await history(), before);
    // The supervisor's idle limit passes during a revocation's wait.
    waiting.arm(AUTHORIZATION_LOCK, () => s.w.advance(16 * MINUTE));
    await assert.rejects(change("revoke"), refusedAs("session"));
    assert.equal(await history(), before);
    // Control: the revocation carries the post-wait reading.
    sb = await station(s, s.supervisor);
    const revokedAt = +s.w.now() + 2 * MINUTE;
    waiting.arm(AUTHORIZATION_LOCK, () => s.w.advance(2 * MINUTE));
    assert.deepEqual(await change("revoke"), { authorized: false, name: "Fictional Review Officer" });
    const revoked = await s.db.inquiryReviewAuthorization.findUnique({ where: { id: granted.id } });
    assert.deepEqual([+revoked.revokedAt, revoked.revokedById], [revokedAt, s.supervisorId]);
  });

  it("locks the workstation grant before the session (as grant revocation and replacement do), and a local session without a grant locks only its own row", async (t) => {
    const s = await scene(t);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const rec = recordingClient(s.db);
    const staff = createStaffWorkspaces({ db: rec.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const grantBeforeSession = (label) => {
      const grant = position(rec.log, GRANT_LOCK);
      const session = position(rec.log, SESSION_LOCK);
      assert.ok(grant >= 0 && session >= 0, `${label}: both locks taken: ${JSON.stringify(rec.log)}`);
      assert.ok(grant < session, `${label}: grant lock (${grant}) before session lock (${session})`);
      assert.equal(rec.log.filter((sql) => sql.includes(SESSION_LOCK)).length, 1, `${label}: one session lock`);
    };

    // The hosted DOC address: the logged read, a decision and a supervisor's grant all take grant, then session.
    let b = await station(s, s.officer);
    const page = await staff.reviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id);
    assert.equal(page.item.question, QUESTION);
    grantBeforeSession("review read");
    const second = await colleague(s);
    const sb = await station(s, s.supervisor);
    rec.clear();
    await staff.changeReviewAuthority({ token: sb.cookie(DOC_SESSION), facilityId: SAGUARO, assignmentId: await coiiiAssignment(s, second.accountId), action: "authorize", reason: "Fictional: second reviewer." });
    grantBeforeSession("supervisor grant");
    b = await station(s, s.officer);
    rec.clear();
    await staff.decide({ token: b.cookie(DOC_SESSION), facilityId: SAGUARO, itemId: item.id, outcome: "reject", reason: REASON, confirmed: true });
    grantBeforeSession("decision");

    // The local fictional demo (no workstation grant): the COIII's local session locks only its own row, and still
    // passes the final recheck.
    const local = await s.w.login(s.officer.email, s.officer.password);
    assert.equal((await s.db.professionalSession.findUnique({ where: { tokenHash: tokenDigest(local.session) } })).workstationGrantHash, null);
    const localStaff = createStaffWorkspaces({ db: rec.client, passwordOnlyAccount: passwordOnlyDemoAccounts({ administratorId: ids.accounts.administrator }), clock: () => s.w.now() });
    rec.clear();
    const localPage = await localStaff.reviewPage(local.session, SAGUARO, item.id);
    assert.equal(localPage.item.question, QUESTION);
    assert.equal(position(rec.log, GRANT_LOCK), -1, "no grant to lock");
    assert.equal(rec.log.filter((sql) => sql.includes(SESSION_LOCK)).length, 1);
  });

  it("refuses when revocation wins before the locks, or the session no longer names the locked grant: no text, no access event, the session ended", async (t) => {
    const s = await scene(t);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const waiting = waitingClient(s.db);
    const staff = createStaffWorkspaces({ db: waiting.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const refusedSession = (error) => error instanceof StaffProblem && error.kind === "session";

    // Revocation (stand-in: the grant deleted in this transaction just before the grant lock, as a revocation that
    // committed first would appear; the cascade removes its sessions).
    let b = await station(s, s.officer);
    waiting.arm(GRANT_LOCK, (tx) => tx.$executeRaw`DELETE FROM hosted_workstation_grants`);
    await assert.rejects(staff.reviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id), refusedSession);
    assert.ok(waiting.fired());
    assert.equal((await events(s)).length, 0);
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0, "the session was ended");

    // The session row names a different grant by the time it is locked (stand-in: repointed in this transaction).
    s.grant = null;
    b = await station(s, s.officer);
    waiting.arm(SESSION_LOCK, async (tx) => {
      const other = "f".repeat(64);
      await tx.$executeRaw`INSERT INTO hosted_workstation_grants (token_hash, created_at, expires_at) VALUES (${other}, ${s.w.now()}, ${new Date(+s.w.now() + HOUR)})`;
      await tx.$executeRaw`UPDATE professional_sessions SET workstation_grant_hash = ${other} WHERE token_hash = ${tokenDigest(b.cookie(DOC_SESSION))}`;
    });
    await assert.rejects(staff.reviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id), refusedSession);
    assert.ok(waiting.fired());
    assert.equal((await events(s)).length, 0);
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0, "the session was ended");

    // A supervisor's grant: revocation wins before the locks; no permission history is written.
    s.grant = null;
    const sb = await station(s, s.supervisor);
    const before = JSON.stringify(await s.db.inquiryReviewAuthorization.findMany({ orderBy: { id: "asc" } }));
    waiting.arm(GRANT_LOCK, (tx) => tx.$executeRaw`DELETE FROM hosted_workstation_grants`);
    await assert.rejects(staff.changeReviewAuthority({ token: sb.cookie(DOC_SESSION), facilityId: SAGUARO, assignmentId: await coiiiAssignment(s, s.officerId), action: "revoke", reason: "Fictional: revoke." }), refusedSession);
    assert.equal(JSON.stringify(await s.db.inquiryReviewAuthorization.findMany({ orderBy: { id: "asc" } })), before);
  });

  it("orders against a real grant revocation on a second connection: revocation first refuses the read; the read first finishes, then revocation proceeds; no deadlock", { skip: ENGINE === "pglite" && "PGlite has a single connection; this race runs only with STEADROUTE_TEST_ENGINE=postgresql and TEST_DATABASE_URL." }, async (t) => {
    const s = await scene(t, { independent: true });
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const other = s.w.independent.db;
    const gate = () => { let open; const promise = new Promise((resolve) => { open = resolve; }); return { promise, open }; };
    const settled = (promise) => { const state = { done: false }; promise.then(() => { state.done = true; }, () => { state.done = true; }); return state; };
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // The presenter's revocation, as src/hosted/workstation.js does it, held open on the second connection.
    const revocation = (held) => other.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE hosted_workstation_grants IN SHARE ROW EXCLUSIVE MODE`;
      const count = await tx.$executeRaw`DELETE FROM hosted_workstation_grants`;
      held.locked.open();
      await held.release.promise;
      return count;
    }, { timeout: 20000 });

    // Revocation first: it holds the deleted grant; the read waits at the grant lock, then is refused.
    let b = await station(s, s.officer);
    const staff = createStaffWorkspaces({ db: s.db, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const first = { locked: gate(), release: gate() };
    const revoking = revocation(first);
    await first.locked.promise;
    const read = staff.reviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id);
    const readState = settled(read);
    await pause(400);
    assert.equal(readState.done, false, "the read waits for the revocation");
    first.release.open();
    assert.equal(await revoking, 1);
    await assert.rejects(read, (error) => error instanceof StaffProblem && error.kind === "session");
    assert.equal((await events(s)).length, 0, "no access event");

    // Read first: it holds the grant (paused between the grant and session locks); revocation waits, the read
    // finishes with one event, then revocation removes the grant and its session.
    s.grant = null;
    b = await station(s, s.officer);
    const waiting = waitingClient(s.db);
    const paused = { reached: gate(), resume: gate() };
    waiting.arm(SESSION_LOCK, async () => { paused.reached.open(); await paused.resume.promise; });
    const staffWaiting = createStaffWorkspaces({ db: waiting.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const reading = staffWaiting.reviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id);
    await paused.reached.promise;
    const second = { locked: gate(), release: gate() };
    second.release.open();
    const revokingLater = revocation(second);
    const revokeState = settled(revokingLater);
    await pause(400);
    assert.equal(revokeState.done, false, "revocation waits for the read's grant lock");
    paused.resume.open();
    const page = await reading;
    assert.equal(page.item.question, QUESTION);
    assert.equal(await revokingLater, 1, "revocation then completes, with no deadlock");
    assert.equal((await events(s)).length, 1);
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0);
  });

  it("holds the rules in the database: one decision, a real reason, current-facility authority, the recorded policy, an unchanged submitted version and an append-only log", async (t) => {
    const s = await scene(t);
    const second = await colleague(s);
    const { item } = await queued(s);
    await authorizeReview(s, s.officerId);
    const assignment = await coiiiAssignment(s, s.officerId);
    const authorization = await s.db.inquiryReviewAuthorization.findFirst({ where: { accountId: s.officerId } });
    const now = s.w.now();
    const valid = { reviewItemId: item.id, outcome: "REJECTED", reason: REASON, reviewerId: s.officerId, reviewerAssignmentId: assignment,
      reviewAuthorizationId: authorization.id, facilityId: SAGUARO, independentReviewRequired: false, reviewerSubmitted: true, decidedAt: now };
    const refused = async (work, pattern) => assert.rejects(s.db.$transaction(work), (error) => pattern.test(String(error.message ?? error)), String(pattern));

    // Decisions.
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, outcome: "AWAITING_REVIEW" } }), /inquiry_review_decisions_outcome_check/);
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, reason: " padded " } }), /inquiry_review_decisions_reason_check/);
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, reviewerSubmitted: false } }), /overlap with submission must be recorded exactly/);
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, decidedAt: new Date(+item.submittedAt - 1) } }), /a decision follows queue entry/);
    const secondAssignment = await coiiiAssignment(s, second.accountId);
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, reviewerId: second.accountId, reviewerAssignmentId: secondAssignment, reviewerSubmitted: false } }), /needs open review authority/);
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentInquiryReview: true } });
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid } }), /independence policy must be recorded exactly/);
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, independentReviewRequired: true } }), /inquiry_review_decisions_independence_check/);
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentInquiryReview: false } });
    await s.db.participantProfile.update({ where: { id: A_PROFILE }, data: { currentFacilityId: MESQUITE } });
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid } }), /participant's current facility/);
    await s.db.participantProfile.update({ where: { id: A_PROFILE }, data: { currentFacilityId: SAGUARO } });
    // The item's status moves only to its recorded decision's outcome.
    await refused((tx) => tx.inquiryReviewItem.update({ where: { id: item.id }, data: { status: "REJECTED" } }), /status changes only once, to the outcome of its recorded decision/);
    await s.db.$transaction(async (tx) => {
      await tx.inquiryReviewDecision.create({ data: valid });
      await tx.inquiryReviewItem.update({ where: { id: item.id }, data: { status: "REJECTED" } });
    });
    await refused((tx) => tx.inquiryReviewDecision.create({ data: { ...valid, outcome: "APPROVED_FOR_DELIVERY" } }), /inquiry_review_decisions_review_item_id_key|must be awaiting review/);
    await refused((tx) => tx.inquiryReviewDecision.updateMany({ data: { reason: "Changed." } }), /a recorded decision never changes/);
    await refused((tx) => tx.inquiryReviewDecision.deleteMany({}), /a recorded decision never changes/);
    await refused((tx) => tx.inquiryReviewItem.update({ where: { id: item.id }, data: { status: "APPROVED_FOR_DELIVERY" } }), /status changes only once/);
    await refused((tx) => tx.inquiryReviewItem.update({ where: { id: item.id }, data: { question: "Rewritten." } }), /a submitted version and its review clock never change/);
    await refused((tx) => tx.inquiryReviewItem.update({ where: { id: item.id }, data: { reviewDueAt: new Date(+item.reviewDueAt + DAY) } }), /never change/);
    await refused((tx) => tx.inquiryReviewItem.deleteMany({}), /never change/);

    // Review authorizations.
    await refused((tx) => tx.inquiryReviewAuthorization.create({ data: { assignmentId: secondAssignment, facilityId: SAGUARO, accountId: second.accountId, grantedById: s.officerId, grantedAt: now, grantReason: "x" } }), /only an active supervisor of the facility grants/);
    const supervisorAssignment = (await s.db.accessAssignment.findFirst({ where: { accountId: s.supervisorId, permissionGroup: "SUPERVISOR" } }));
    await refused((tx) => tx.inquiryReviewAuthorization.create({ data: { assignmentId: supervisorAssignment.id, facilityId: SAGUARO, accountId: s.supervisorId, grantedById: s.officerId, grantedAt: now, grantReason: "x" } }), /require a COIII facility assignment/);
    await refused((tx) => tx.inquiryReviewAuthorization.create({ data: { assignmentId: assignment, facilityId: SAGUARO, accountId: s.officerId, grantedById: s.supervisorId, grantedAt: now, grantReason: "Second open." } }), /inquiry_review_authorizations_one_open|Unique constraint failed/);
    await refused((tx) => tx.inquiryReviewAuthorization.update({ where: { id: authorization.id }, data: { grantReason: "Rewritten." } }), /append-only/);
    await refused((tx) => tx.inquiryReviewAuthorization.update({ where: { id: authorization.id }, data: { revokedAt: now, revokedById: s.officerId, revocationReason: "x" } }), /only an active supervisor of the facility revokes/);
    await refused((tx) => tx.inquiryReviewAuthorization.deleteMany({}), /append-only/);

    // The access log.
    await (await station(s, s.officer)).get(reviewPath(item.id));
    assert.equal((await events(s)).length, 1);
    await refused((tx) => tx.sensitiveAccessEvent.updateMany({ data: { occurredAt: now } }), /append-only/);
    await refused((tx) => tx.sensitiveAccessEvent.deleteMany({}), /append-only/);
  });
});
