// Participant consent and COIII submission of an application into DOC review (PRD sections 6, 11 to 13 and 23; AC05, AC06;
// wireframes 09 to 12). Each case uses ONE disposable fictional database (PGlite by default). The application world is the
// one in test/application-drafts-fixture.js (Canyon Path's first form, published by a reviewer who didn't write it).
// Participant A (Saguaro) completes the application through the real participant routes. A Saguaro supervisor and COIII
// are enrolled through the existing local demo workflow, and the hosted DOC address serves in-process on 127.0.0.1 in the
// presenter-authorized workstation browser, exactly as src/server.js builds it.
//
// LABELED TEST FIXTURES: participant passwords; facility, program and capability settings written directly (their
// management screens are tested elsewhere or not built); a participant's current facility moved directly (the transfer
// workflow is not built); the explicit fixture clock. On PGlite there is one connection, so "simultaneous" requests are
// serialized by the engine: the row locks, compare-and-set writes and database constraints are verified, not
// multi-connection contention. A lock wait is simulated by a labeled client wrapper that moves the clock when the last
// lock query runs. Nothing connects to a hosted service and nothing is sent to anyone. Documents and scanning don't
// exist: an application includes none.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import * as fixtures from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { demoDocAccount, passwordOnlyDemoAccounts } from "../src/auth/professional-enrollment.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { SUPPORTED_QUESTION_TYPES, applicationDigest, incompleteReasons, unsupportedRequirements } from "../src/applications/consent.js";
import { CONSENT_WINDOW_MS, reviewDueAt } from "../src/inquiries/consent.js";
import { PLANNING_FIELDS } from "../src/participant/planning-fields.js";
import { StaffProblem, createStaffWorkspaces } from "../src/staff/workspaces.js";
import { address, facilityKey } from "./enrollment-fixture.js";
import { plain } from "./provider-review-fixture.js";
import { assertStatus, publishForm, questionsOf, saveQuestion, startForm, submitForm, openForm } from "./application-forms-fixture.js";
import {
  A, B, CANYON, PARTICIPANT_SESSION, answersOf, applicationScene, draftPath, fieldIn, participantAt, save, startDraft, tableCounts, text,
} from "./application-drafts-fixture.js";
import { browser, hostedSurface } from "./hosted-fixture.js";

const { ids } = fixtures;
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const DOC_SESSION = "__Host-steadroute-doc-professional";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MARKER = `fictional-application-marker-${randomBytes(6).toString("hex")}`;
const CITY = `Kingman ${MARKER}`;
const WINDOW = "Within a month";
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";

const infoPath = (id) => `${draftPath(id)}/information`;
const reviewPath = (id) => `${draftPath(id)}/review`;
const changesPath = (id) => `${draftPath(id)}/changes`;

// ---- The world: the application scene plus Saguaro's supervisor and COIII and the hosted DOC address.
async function scene(t, { logger } = {}) {
  const s = await applicationScene(t, { logger });
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.apply"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Application Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.apply"), facilityKey("COIII", "saguaro"), "Fictional Application Officer");
  await s.w.approve(supervisor.session, officer.id);
  s.doc = await hostedSurface(t, s.w, "doc", { logger });
  s.supervisor = supervisor;
  s.officer = officer;
  s.officerId = (await s.db.account.findUnique({ where: { organizationalEmail: officer.email } })).id;
  return s;
}
async function mesquiteTeam(s) {
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.mesquite.apply"), facilityKey("SUPERVISOR", "mesquite"), "Fictional Mesquite Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.mesquite.apply"), facilityKey("COIII", "mesquite"), "Fictional Mesquite Officer");
  await s.w.approve(supervisor.session, officer.id);
  return { supervisor, officer };
}

// ---- Participant side.
async function startedDraft(s, p) {
  const result = await startDraft(p);
  assert.equal(result.status, 200, text(result.html).slice(0, 300));
  return (await s.db.participantApplicationDraft.findFirst({ where: { accountId: A.id, status: { in: ["DRAFT", "APPROVED", "SUBMITTED"] } } })).id;
}
// Your information, as the page builds it, with `confirm` ticked.
async function confirmInformation(p, draftId, { confirm = true } = {}) {
  const shown = await p.get(infoPath(draftId));
  assert.equal(shown.status, 200, text(shown.html).slice(0, 300));
  const action = infoPath(draftId);
  const pairs = [["csrf", fieldIn(shown.html, action) ?? "none"], ["revision", fieldIn(shown.html, action, "revision") ?? ""], ["profileRevision", fieldIn(shown.html, action, "profileRevision") ?? ""]];
  for (const f of PLANNING_FIELDS) {
    const typed = new RegExp(`name="${f.key}" type="text"[^>]*value="([^"]*)"`).exec(shown.html)?.[1];
    const checked = new RegExp(`name="${f.key}" value="([^"]*)" checked`).exec(shown.html)?.[1];
    pairs.push([f.key, plain(typed ?? checked ?? "")]);
  }
  pairs.push(["release", /name="release" value="(\w+)" checked/.exec(shown.html)?.[1] ?? "none"]);
  if (confirm) pairs.push(["confirm", "yes"]);
  return p.post(action, pairs);
}
// A complete application: required questions answered and information confirmed.
async function completeDraft(s, p, { city = CITY } = {}) {
  const draftId = await startedDraft(s, p);
  assert.equal((await save(s, p, draftId, { 1: city, 2: WINDOW, 4: "6" })).status, 200);
  assert.equal((await confirmInformation(p, draftId)).status, 200);
  return draftId;
}
async function approve(p, draftId, { confirm = "yes", review } = {}) {
  const page = review ?? await p.get(reviewPath(draftId));
  assert.equal(page.status, 200, text(page.html).slice(0, 300));
  return p.post(reviewPath(draftId), { csrf: fieldIn(page.html, reviewPath(draftId)) ?? "none", revision: fieldIn(page.html, reviewPath(draftId), "revision") ?? "", ...(confirm ? { confirm } : {}) });
}
const changesFormFor = (p, draftId, consentId) => ({ csrf: actionToken(`application:changes:${draftId}:${consentId}`, p.cookie(PARTICIPANT_SESSION)), consent: consentId });
async function changesForm(p, draftId) {
  const page = await p.get(reviewPath(draftId));
  return { csrf: fieldIn(page.html, changesPath(draftId)), consent: fieldIn(page.html, changesPath(draftId), "consent") };
}
const makeChanges = async (p, draftId, form) => p.post(changesPath(draftId), form ?? await changesForm(p, draftId));

// ---- Facility staff side (hosted DOC address, presenter-authorized browser).
async function station(s, person, b = browser(s.doc.base)) {
  assert.equal((await b.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
  const page = await b.get("/professional/sign-in");
  const result = await b.post("/professional/sign-in", { csrf: csrfOf(page.html), email: person.email, password: person.password });
  assert.equal(result.status, 303, result.html);
  return b;
}
const stepPath = (consentId, facility = SAGUARO) => `/staff/queue/${facility}/applications/${consentId}`;
const submitToken = (b, consentId) => actionToken(`staff-submit-application-${consentId}`, b.cookie(DOC_SESSION));
const submit = (b, consentId, facility = SAGUARO) => b.post(`${stepPath(consentId, facility)}/submit`, { csrf: submitToken(b, consentId) });

// ---- Database views.
const draftOf = (s, id) => s.db.participantApplicationDraft.findUnique({ where: { id } });
const consentsOf = (s, draftId) => s.db.participantApplicationConsent.findMany({ where: { draftId }, orderBy: [{ approvedAt: "asc" }, { id: "asc" }] });
const openConsent = (s, draftId) => s.db.participantApplicationConsent.findFirst({ where: { draftId, status: "APPROVED" } });
const items = (s) => s.db.applicationReviewItem.findMany({ orderBy: { submittedAt: "asc" } });
const eventsOf = (s, draftId) => s.db.applicationEvent.findMany({ where: { draftId }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
// Every application row and the consent and review tables, to show a refused action changed nothing.
const applicationState = async (s) => JSON.stringify([
  await s.db.participantApplicationDraft.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantApplicationAnswer.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantApplicationConsent.findMany({ orderBy: { id: "asc" } }),
  await items(s),
  await s.db.applicationEvent.findMany({ orderBy: { id: "asc" } }),
]);
function setClock(s, instant) {
  const delta = +instant - +s.w.now();
  assert.ok(delta >= 0, "the fixture clock only moves forward");
  s.w.advance(delta);
}
// Labeled fixtures for losses the participant and staff can't cause here.
const setPermission = (s, on, who = A) => s.db.participantCapability.updateMany({ where: { participantProfileId: who.profile, facilityId: who.facility }, data: { applicationsEnabled: on } });
const setProgram = (s, on) => s.db.programLocation.update({ where: { id: CANYON }, data: { applicationsEnabled: on } });
// Publishes a second version of the first form, as its editors and a different reviewer would.
async function publishVersionTwo(s) {
  assertStatus(await startForm(s.w, s.people.editor), 200, "start version 2");
  const draftV2 = await openForm(s.w);
  const [first] = await questionsOf(s.w, draftV2.id);
  assertStatus(await saveQuestion(s.w, s.people.editor, first.id, { type: first.questionType, prompt: "Which town will you work in?", required: first.required, choices: first.choices }), 200, "reword");
  assertStatus(await submitForm(s.w, s.people.editor), 200, "submit version 2");
  assertStatus(await publishForm(s.w, s.people.reviewer, draftV2.id), 200, "publish version 2");
}

// Labeled test wrappers around the database client (PGlite has one connection, so nothing really contends).
// waitingClient: an armed hook runs once, inside the submission's transaction, just before the first raw query whose SQL
// contains its text. It may move the clock (as a lock wait would) or write in the same transaction (as another transaction
// that committed before the lock was granted would appear). recordingClient: records the SQL of every raw query, in order.
function wrapClient(db, wrapTx) {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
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
  return { client: wrapClient(db, wrapTx), arm: (match, run) => { armed = { text: match, run }; }, fired: () => armed === null };
}
function recordingClient(db) {
  const log = [];
  const wrapTx = (tx) => new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === "$queryRaw" || prop === "$executeRaw") return (strings, ...values) => { log.push(strings.join("?").replace(/\s+/g, " ")); return value.call(target, strings, ...values); };
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { client: wrapClient(db, wrapTx), log, clear: () => { log.length = 0; } };
}
const GRANT_LOCK = "FROM hosted_workstation_grants WHERE token_hash = ? FOR SHARE";
const SESSION_LOCK = "FROM professional_sessions WHERE token_hash = ? FOR SHARE";
const CAPABILITY_LOCK = "FROM participant_capabilities AS capability";
const position = (log, text) => log.findIndex((sql) => sql.includes(text));

describe("application consent helpers (units)", () => {
  it("lists exactly the question types the form builder offers, and blocks any other as an unsupported document requirement", () => {
    assert.deepEqual([...SUPPORTED_QUESTION_TYPES].sort(), ["NUMBER", "SHORT_TEXT", "SINGLE_CHOICE", "YES_NO_UNSURE"]);
    assert.deepEqual(unsupportedRequirements([{ questionType: "SHORT_TEXT" }, { questionType: "NUMBER" }]), []);
    assert.deepEqual(unsupportedRequirements([{ questionType: "SHORT_TEXT" }, { questionType: "DOCUMENT_UPLOAD" }]).map((q) => q.questionType), ["DOCUMENT_UPLOAD"]);
    const questions = [{ id: "q1", questionType: "SHORT_TEXT", required: true, prompt: "Where?" }, { id: "q2", questionType: "DOCUMENT_UPLOAD", required: false, prompt: "ID" }];
    const draft = { info: { confirmedRevision: null }, questions, saved: new Map() };
    assert.deepEqual(incompleteReasons(draft).map((r) => r.key), ["information", "question-q1", "documents"]);
    const done = { info: { confirmedRevision: 3 }, questions: questions.slice(0, 1), saved: new Map([["q1", { text: "Kingman" }]]) };
    assert.deepEqual(incompleteReasons(done), [], "a complete application with no unsupported requirement has nothing missing");
  });
  it("digests the exact recipient, form version, information, answers and attachments, and changes with any of them", () => {
    const info = { values: { preferredName: "Alex", destination: null }, release: { date: null, certainty: null } };
    const base = { programLocationId: "p1", formVersionId: "f1", info, answers: new Map([["q1", "Kingman"]]), attachments: [] };
    const digest = applicationDigest(base);
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.equal(applicationDigest({ ...base }), digest);
    assert.equal(applicationDigest({ ...base, answers: new Map([["q2", null], ["q1", "Kingman"]]) }), digest, "an unanswered question and row order don't matter");
    for (const changed of [
      { programLocationId: "p2" }, { formVersionId: "f2" }, { info: { ...info, values: { ...info.values, preferredName: "Sam" } } }, { info: { ...info, release: { date: "2027-03-15", certainty: "ESTIMATED" } } },
      { answers: new Map([["q1", "Yuma"]]) }, { attachments: [{ id: "a1" }] },
    ]) assert.notEqual(applicationDigest({ ...base, ...changed }), digest, JSON.stringify(Object.keys(changed)));
  });
});

describe("participant consent and COIII submission of an application into DOC review", () => {
  it("runs the journey: review, explicit approval locks the version, a COIII submits it, the participant sees Awaiting DOC review, and nothing reaches a provider", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    const b = await station(s, s.officer);

    // Review (wireframe 09): the exact recipient, information and answers, with the approval form. Nothing staff-visible exists yet.
    let queue = await b.get(`/staff/queue/${SAGUARO}`);
    assert.equal(queue.status, 200);
    assert.match(text(queue.html), /No approved applications are waiting to be submitted\./);
    assert.match(text(queue.html), /No applications are awaiting DOC review\./);
    assert.ok(!queue.html.includes(MARKER), "a private draft never reaches the queue");
    const review = await p.get(reviewPath(draftId));
    const reviewText = text(review.html);
    for (const expected of ["Review your application", "Canyon Path Residence", "Application form version 1", "Documents None.", "Nothing is missing. You can approve this version below.",
      CITY, WINDOW, "Approval locks this exact version. It does not send the application."]) assert.ok(reviewText.includes(expected), expected);
    assert.match(review.html, /<button class="button button--primary" type="submit">Approve this version<\/button>/);

    // The confirmation box is required.
    const unconfirmed = await approve(p, draftId, { confirm: null, review });
    assert.equal(unconfirmed.status, 400);
    assert.match(text(unconfirmed.html), /Check the box to confirm you reviewed the recipient, your information and your answers\./);
    assert.equal((await consentsOf(s, draftId)).length, 0);

    // Approval locks the exact saved version and shows the original 24-hour deadline.
    const approvedAt = s.w.now();
    const approved = await approve(p, draftId, { review });
    assert.equal(approved.status, 200, text(approved.html).slice(0, 400));
    const approvedText = text(approved.html);
    assert.match(approvedText, /Approved — awaiting staff submission/);
    assert.match(approvedText, /This version is locked\. It has not entered DOC review or been sent\./);
    const [consent] = await consentsOf(s, draftId);
    assert.deepEqual([consent.status, +consent.approvedAt, +consent.expiresAt, consent.method], ["APPROVED", +approvedAt, +approvedAt + CONSENT_WINDOW_MS, "DIGITAL"]);
    const locked = await draftOf(s, draftId);
    assert.deepEqual([locked.status, consent.draftRevision, locked.revision], ["APPROVED", locked.revision, locked.revision]);
    assert.match(approvedText, /Staff must enter it into DOC review by: Dec 6, 2026, \d+:\d\d [AP]M MST/);
    assert.match(approved.html, /<button class="button button--secondary" type="submit">Make changes<\/button>/);
    assert.deepEqual((await eventsOf(s, draftId)).map((e) => [e.kind, e.actorId, e.facilityId]), [["APPROVED", A.id, null]]);

    // The locked pages refuse edits, from a page opened before approval or after.
    const answersBefore = JSON.stringify(await answersOf(s, draftId));
    const staleAnswers = await save(s, p, draftId, { 1: "Changed after approval" }, { page: { html: review.html } });
    assert.equal(staleAnswers.status, 409);
    assert.match(text(staleAnswers.html), /This application is approved and locked, so your answers were not saved\. Choose Make changes first/);
    assert.equal(JSON.stringify(await answersOf(s, draftId)), answersBefore, "the approved answers are unchanged");
    const staleInfo = await p.post(infoPath(draftId), { csrf: actionToken(`application:information:${draftId}`, p.cookie(PARTICIPANT_SESSION)), revision: "1", destination: "Changed after approval" });
    assert.ok([409, 403].includes(staleInfo.status), String(staleInfo.status));
    assert.ok(!(await draftOf(s, draftId)).infoDestination?.includes("Changed after approval"));
    const lockedEdit = await p.get(draftPath(draftId));
    assert.equal(lockedEdit.status, 303, "the edit page sends an approved application to its review");
    assert.equal((await p.get(infoPath(draftId))).status, 303);
    assert.match(text((await p.get("/participant")).html), /Canyon Path Residence.*Approved — awaiting staff submission/);
    assert.match(text((await p.get(`/programs/${CANYON}`)).html), /Approved — awaiting staff submission/);

    // The COIII queue lists the approval by participant, approval time and deadline only.
    queue = await b.get(`/staff/queue/${SAGUARO}`);
    const queueText = text(queue.html);
    assert.match(queueText, /Fictional Participant A · DOC 000417A Approved · Not submitted Task Submit application for DOC review/);
    assert.ok(!queue.html.includes(MARKER) && !queueText.includes("Canyon Path"), "the queue preview names no answer or recipient");
    const step = await b.get(stepPath(consent.id));
    assert.equal(step.status, 200);
    const stepText = text(step.html);
    for (const expected of ["Fictional Participant A · DOC 000417A", "Canyon Path Residence", "Version 1", "None included", "Their answers are read in DOC review, not at this step."]) assert.ok(stepText.includes(expected), expected);
    assert.ok(!step.html.includes(MARKER) && !stepText.includes(WINDOW), "the submitting COIII does not see the answers");
    assert.equal((await b.get(stepPath(draftId))).status, 403, "a draft ID is not an approval");

    // Submission: one atomic change, attributed, with the review clock started at queue entry.
    s.w.advance(3 * MINUTE);
    const before = await tableCounts(s.db);
    const submittedAt = s.w.now();
    const done = await b.post(`${stepPath(consent.id)}/submit`, { csrf: fieldIn(step.html, `${stepPath(consent.id)}/submit`) });
    assert.equal(done.status, 200, text(done.html).slice(0, 400));
    assert.match(text(done.html), /Submitted Fictional Participant A's application for DOC review at .* The review clock started then, and review is due by .* Nothing has been sent to the program\./);
    const after = await tableCounts(s.db);
    assert.deepEqual(Object.keys(after).filter((name) => after[name] !== before[name]).sort(), ["application_events", "application_review_items"],
      "submission adds one review item and one event, and no delivery, notification, message or other row");
    const [item] = await items(s);
    const used = (await consentsOf(s, draftId))[0];
    assert.deepEqual([used.status, +used.endedAt], ["CONSUMED", +submittedAt]);
    assert.deepEqual(
      [item.consentId, item.draftId, item.accountId, item.programLocationId, item.formVersionId, item.status, item.submittedById, item.submittedFacilityId, +item.submittedAt, +item.reviewDueAt],
      [consent.id, draftId, A.id, CANYON, s.v1.id, "AWAITING_REVIEW", s.officerId, SAGUARO, +submittedAt, +reviewDueAt(submittedAt)],
    );
    const submitted = await draftOf(s, draftId);
    assert.deepEqual([submitted.status, submitted.revision], ["SUBMITTED", locked.revision + 1]);
    assert.deepEqual((await eventsOf(s, draftId)).map((e) => [e.kind, e.actorId, e.facilityId]), [["APPROVED", A.id, null], ["SUBMITTED", s.officerId, SAGUARO]]);
    // The queue moves it to awaiting review, still without content. A second visit to the step says it is done.
    queue = await b.get(`/staff/queue/${SAGUARO}`);
    assert.match(text(queue.html), /Applications awaiting DOC review .*Fictional Participant A · DOC 000417A Awaiting DOC review .*Task Review participant application/);
    assert.ok(!queue.html.includes(MARKER));
    assert.match(text((await b.get(stepPath(consent.id))).html), /already submitted for DOC review/);
    // The participant sees the stage; nothing can be edited, approved again or changed; no provider-side row exists.
    const participantView = text((await p.get("/participant")).html);
    assert.match(participantView, /Canyon Path Residence.*Awaiting DOC review/);
    const final = await p.get(reviewPath(draftId));
    assert.match(text(final.html), /Application awaiting DOC review .*It has not been sent to the program\./);
    assert.ok(!/<button[^>]*>(Approve this version|Make changes)<\/button>/.test(final.html));
    assert.equal((await makeChanges(p, draftId, changesFormFor(p, draftId, consent.id))).status, 409);
    assert.equal(await s.db.programLocation.count({ where: { id: CANYON } }), 1);
    for (const name of Object.keys(after)) assert.ok(!/delivery|notification|message|outbox/i.test(name) || after[name] === before[name], name);
  });

  it("blocks incomplete, unconfirmed, unauthorized, ineligible, stale and superseded applications at approval, and shows why", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await startedDraft(s, p);
    const state = await applicationState(s);

    // Nothing answered and the information unconfirmed: the review lists both and offers no approval.
    const empty = await p.get(reviewPath(draftId));
    assert.equal(empty.status, 200);
    const emptyText = text(empty.html);
    assert.match(emptyText, /What's still needed .*confirm you reviewed it for this application/i);
    assert.match(emptyText, /Required questions? .*unanswered|answer .*required|Answer/i);
    assert.ok(!/Approve this version<\/button>/.test(empty.html), "no approval form while incomplete");
    // A posted approval anyway is refused by the service, with the page still showing what's missing.
    const forced = await p.post(reviewPath(draftId), { csrf: actionToken(`application:approve:${draftId}`, p.cookie(PARTICIPANT_SESSION)), revision: String((await draftOf(s, draftId)).revision), confirm: "yes" });
    assert.equal(forced.status, 409);
    assert.match(text(forced.html), /isn't complete, so it was not approved/);
    assert.equal(await applicationState(s), state, "a refused approval changes nothing");

    // Answers saved but the information still unconfirmed.
    assert.equal((await save(s, p, draftId, { 1: CITY, 2: WINDOW })).status, 200);
    const unconfirmed = await p.post(reviewPath(draftId), { csrf: actionToken(`application:approve:${draftId}`, p.cookie(PARTICIPANT_SESSION)), revision: String((await draftOf(s, draftId)).revision), confirm: "yes" });
    assert.equal(unconfirmed.status, 409);
    assert.equal((await consentsOf(s, draftId)).length, 0);
    assert.equal((await confirmInformation(p, draftId)).status, 200);

    // The permission, the program and the form each block approval, with a plain reason, and a restored one allows it.
    const ready = await p.get(reviewPath(draftId));
    assert.match(text(ready.html), /Nothing is missing\. You can approve this version below\./);
    await setPermission(s, false);
    const noPermission = await approve(p, draftId, { review: ready });
    assert.equal(noPermission.status, 403);
    assert.match(text(noPermission.html), /Your application was not approved\./);
    await setPermission(s, true);
    await setProgram(s, false);
    const paused = await approve(p, draftId, { review: ready });
    assert.equal(paused.status, 403);
    await setProgram(s, true);
    assert.equal((await consentsOf(s, draftId)).length, 0);
    assert.equal((await draftOf(s, draftId)).status, "DRAFT");

    // A page opened before another save is stale: its revision no longer matches, and nothing is approved.
    assert.equal((await save(s, p, draftId, { 4: "8" })).status, 200);
    const stale = await approve(p, draftId, { review: ready });
    assert.equal(stale.status, 409);
    assert.match(text(stale.html), /changed on another page, so it was not approved/);
    assert.equal((await draftOf(s, draftId)).status, "DRAFT");

    // A newer published form version supersedes the draft's: approval is blocked with an explanation.
    await publishVersionTwo(s);
    const superseded = await p.get(reviewPath(draftId));
    assert.match(text(superseded.html), /published (a )?newer version|version 2/i);
    const refused = await p.post(reviewPath(draftId), { csrf: actionToken(`application:approve:${draftId}`, p.cookie(PARTICIPANT_SESSION)), revision: String((await draftOf(s, draftId)).revision), confirm: "yes" });
    assert.equal(refused.status, 409);
    assert.equal((await consentsOf(s, draftId)).length, 0);
    assert.equal((await draftOf(s, draftId)).status, "DRAFT");

    // Another participant can neither see nor approve it; the signed-out browser gets nothing.
    const pb = await participantAt(s, B);
    assert.equal((await pb.get(reviewPath(draftId))).status, 404);
    assert.equal((await pb.post(reviewPath(draftId), { csrf: actionToken(`application:approve:${draftId}`, pb.cookie(PARTICIPANT_SESSION)), revision: "2", confirm: "yes" })).status, 404);
    const anonymous = browser(s.main.base);
    assert.ok(!(await anonymous.get(reviewPath(draftId))).html.includes(MARKER));
    assert.equal((await anonymous.post(changesPath(draftId), { csrf: "x" })).status, 401);
    // The participant's own session ending blocks approval too.
    s.w.advance(6 * MINUTE);
    const ended = await p.post(reviewPath(draftId), { csrf: actionToken(`application:approve:${draftId}`, p.cookie(PARTICIPANT_SESSION)), revision: "1", confirm: "yes" });
    assert.ok([401, 303].includes(ended.status), String(ended.status));
    assert.equal((await consentsOf(s, draftId)).length, 0);
  });

  it("restores editing with Make changes, binds it to the approval shown, and refuses it after submission", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const first = await openConsent(s, draftId);

    // A stale tab for an earlier approval can't revoke a newer one.
    const staleForm = changesFormFor(p, draftId, first.id);
    assert.equal((await makeChanges(p, draftId)).status, 200);
    assert.equal((await draftOf(s, draftId)).status, "DRAFT");
    const revoked = (await consentsOf(s, draftId))[0];
    assert.deepEqual([revoked.status, revoked.endedAt !== null], ["REVOKED", true]);
    // Editing is restored: the answers save again, the page is the edit page, and the approval can't be used by staff.
    const edit = await p.get(draftPath(draftId));
    assert.equal(edit.status, 200);
    assert.equal((await save(s, p, draftId, { 1: "Yuma" })).status, 200);
    const b = await station(s, s.officer);
    assert.equal((await submit(b, first.id)).status, 409, "a revoked approval can't be submitted");
    assert.match(text((await b.get(stepPath(first.id))).html), /chose Make changes, so this approval can no longer be used/);
    assert.ok(!text((await b.get(stepPath(first.id))).html).includes("Yuma"), "the revoked step shows no private edit");
    // Approve the new version; the stale tab's token for the first approval changes nothing.
    assert.equal((await confirmInformation(p, draftId)).status, 200);
    assert.equal((await approve(p, draftId)).status, 200);
    const second = await openConsent(s, draftId);
    assert.notEqual(second.id, first.id);
    const staleTry = await makeChanges(p, draftId, staleForm);
    assert.equal(staleTry.status, 409);
    assert.equal((await openConsent(s, draftId)).id, second.id, "the newer approval is kept");
    assert.equal((await draftOf(s, draftId)).status, "APPROVED");
    assert.deepEqual((await eventsOf(s, draftId)).map((e) => e.kind), ["APPROVED", "CHANGES_MADE", "APPROVED"]);

    // After a COIII submits, Make changes is refused and the submitted version stays.
    assert.equal((await submit(b, second.id)).status, 200);
    const afterSubmit = await applicationState(s);
    assert.equal((await makeChanges(p, draftId, changesFormFor(p, draftId, second.id))).status, 409);
    assert.equal(await applicationState(s), afterSubmit);
  });

  it("enforces the exact 24-hour boundary, clears an expired approval, and keeps a timely queue entry valid after the deadline", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    let b = await station(s, s.officer);

    // One millisecond before the deadline the approval is usable; at the deadline it is not.
    setClock(s, +consent.expiresAt - 5 * MINUTE);
    b = await station(s, s.officer);
    assert.match(text((await b.get(`/staff/queue/${SAGUARO}`)).html), /Approved · Not submitted/);
    setClock(s, +consent.expiresAt);
    b = await station(s, s.officer);
    const state = await applicationState(s);
    const expiredStep = await b.get(stepPath(consent.id));
    assert.match(text(expiredStep.html), /approval expired at .*They can approve the application again\./);
    assert.ok(!/Submit for DOC review<\/button>/.test(expiredStep.html));
    const refused = await submit(b, consent.id);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /Nothing was submitted\./);
    assert.equal(await applicationState(s), state);

    // The participant sees the expiry, nothing was sent, and can approve again for a fresh 24 hours.
    const p2 = await participantAt(s);
    const expired = await p2.get(reviewPath(draftId));
    assert.match(text(expired.html), /Approval expired · Not sent/);
    assert.match(text(expired.html), /Nothing was sent\./);
    assert.match(text((await p2.get("/participant")).html), /Approval expired/);
    const again = await approve(p2, draftId, { review: expired });
    assert.equal(again.status, 200, text(again.html).slice(0, 300));
    const consents = await consentsOf(s, draftId);
    assert.deepEqual(consents.map((c) => c.status), ["EXPIRED", "APPROVED"]);
    assert.ok(+consents[1].approvedAt === +s.w.now() && +consents[1].expiresAt === +s.w.now() + CONSENT_WINDOW_MS);

    // Timely entry: submitted inside the window, the application stays valid through review long after the deadline.
    s.w.advance(HOUR);
    b = await station(s, s.officer);
    assert.equal((await submit(b, consents[1].id)).status, 200);
    setClock(s, +consents[1].expiresAt + 3 * 24 * HOUR);
    const p3 = await participantAt(s);
    assert.match(text((await p3.get(reviewPath(draftId))).html), /Application awaiting DOC review/);
    const [item] = await items(s);
    assert.ok(+item.submittedAt < +consents[1].expiresAt && item.status === "AWAITING_REVIEW");
  });

  it("rechecks authority, facility, participant permission, program eligibility and the form at submission, and keeps the original deadline across a transfer", async (t) => {
    const s = await scene(t);
    const mesquite = await mesquiteTeam(s);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    let b = await station(s, s.officer);

    // Another facility's COIII, a supervisor, a browser without the workstation grant and other IDs: a uniform denial.
    const other = await station(s, mesquite.officer);
    for (const facility of [SAGUARO, MESQUITE]) {
      assert.equal((await other.get(stepPath(consent.id, facility))).status, 403, facility);
      assert.equal((await submit(other, consent.id, facility)).status, 403, facility);
    }
    const supervisor = await station(s, s.supervisor);
    assert.equal((await supervisor.get(stepPath(consent.id))).status, 403);
    assert.equal((await submit(supervisor, consent.id)).status, 403);
    const stray = browser(s.doc.base);
    const outside = await stray.get(stepPath(consent.id), { cookie: `${DOC_SESSION}=${b.cookie(DOC_SESSION)}` });
    assert.notEqual(outside.status, 200);
    for (const id of ["not-an-id", "01a25e4b-0000-7000-8000-000000000000", draftId]) assert.equal((await b.get(stepPath(id))).status, 403, id);
    assert.equal((await b.post(`${stepPath(consent.id)}/submit`, { csrf: actionToken(`staff-submit-application-${draftId}`, b.cookie(DOC_SESSION)) })).status, 403, "a token for another approval");
    assert.ok(!text((await other.get(`/staff/queue/${MESQUITE}`)).html).includes("Participant A"));
    b = await station(s, s.officer); // the workstation grant belongs to one browser at a time

    // Each loss blocks submission with a plain reason; restoring it allows submission again.
    const blocked = async (pattern) => {
      const state = await applicationState(s);
      const step = await b.get(stepPath(consent.id));
      assert.match(text(step.html), pattern);
      assert.ok(!/Submit for DOC review<\/button>/.test(step.html), "no submit button");
      const refused = await submit(b, consent.id);
      assert.equal(refused.status, 409);
      assert.match(text(refused.html), pattern);
      assert.equal(await applicationState(s), state);
    };
    await s.db.facility.update({ where: { id: SAGUARO }, data: { applicationsEnabled: false } });
    await blocked(/New applications are turned off at this facility\./);
    await s.db.facility.update({ where: { id: SAGUARO }, data: { applicationsEnabled: true } });
    await setProgram(s, false);
    await blocked(/The program doesn't take applications through SteadRoute right now\./);
    await setProgram(s, true);
    await setPermission(s, false);
    await blocked(/This participant's application permission is off at this facility\./);
    await setPermission(s, true);
    await s.db.account.update({ where: { id: A.id }, data: { status: "SUSPENDED" } });
    await blocked(/The participant's account isn't active\./);
    await s.db.account.update({ where: { id: A.id }, data: { status: "ACTIVE" } });
    // Transfer before submission (labeled fixture: the transfer workflow is not built).
    s.w.advance(30 * MINUTE);
    await s.db.participantProfile.update({ where: { id: A.profile }, data: { currentFacilityId: MESQUITE } });
    b = await station(s, s.officer);
    assert.equal((await b.get(stepPath(consent.id))).status, 403, "the originating facility's routine access ends");
    assert.equal((await submit(b, consent.id)).status, 403);
    const m = await station(s, mesquite.officer);
    assert.match(text((await m.get(`/staff/queue/${MESQUITE}`)).html), /Fictional Participant A · DOC 000417A Approved · Not submitted/);
    assert.match(text((await m.get(stepPath(consent.id, MESQUITE))).html), /application permission is off at this facility/);
    assert.equal((await submit(m, consent.id, MESQUITE)).status, 409);
    await s.db.participantCapability.create({ data: { participantProfileId: A.profile, facilityId: MESQUITE, inquiriesEnabled: false, applicationsEnabled: true, revision: 1, lastChangedById: ids.accounts.coiiiMesquite, lastChangedAt: s.w.now() } });
    await s.db.facility.update({ where: { id: MESQUITE }, data: { applicationsEnabled: true } });
    const m1 = await station(s, mesquite.officer);
    const done = await submit(m1, consent.id, MESQUITE);
    assert.equal(done.status, 200, text(done.html).slice(0, 300));
    const used = await s.db.participantApplicationConsent.findUnique({ where: { id: consent.id } });
    assert.deepEqual([+used.approvedAt, +used.expiresAt, used.status], [+consent.approvedAt, +consent.expiresAt, "CONSUMED"], "the original window was kept, not restarted");
    const [item] = await items(s);
    assert.equal(item.submittedFacilityId, MESQUITE);
    // Transfer after submission: the item moves to the receiving queue with its original review clock.
    const due = +item.reviewDueAt;
    await s.db.participantProfile.update({ where: { id: A.profile }, data: { currentFacilityId: SAGUARO } });
    b = await station(s, s.officer);
    assert.match(text((await b.get(`/staff/queue/${SAGUARO}`)).html), /Applications awaiting DOC review .*Fictional Participant A · DOC 000417A/);
    assert.equal(+(await s.db.applicationReviewItem.findUnique({ where: { id: item.id } })).reviewDueAt, due);
  });

  it("blocks submission when the program publishes a newer form version after approval, and names why", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    await publishVersionTwo(s);
    const b = await station(s, s.officer);
    const state = await applicationState(s);
    const step = await b.get(stepPath(consent.id));
    assert.match(text(step.html), /published a newer version of its application form/);
    assert.ok(!/Submit for DOC review<\/button>/.test(step.html));
    const refused = await submit(b, consent.id);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /Nothing was submitted\./);
    assert.equal(await applicationState(s), state);
    assert.equal((await draftOf(s, draftId)).status, "APPROVED");
  });

  it("consumes an approval once: duplicate and simultaneous submissions create one review item, and Make changes and submission cannot both win", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const colleague = await s.w.invite(s.supervisor.session, address("officer2.apply"), facilityKey("COIII", "saguaro"), "Fictional Second Officer");
    await s.w.approve(s.supervisor.session, colleague.id);
    const b1 = await station(s, s.officer);

    // Two submissions at once (the same COIII's two tabs): exactly one succeeds.
    const results = await Promise.all([submit(b1, consent.id), submit(b1, consent.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.ok(results.some((r) => r.status === 200));
    assert.equal((await items(s)).length, 1);
    assert.equal((await eventsOf(s, draftId)).filter((e) => e.kind === "SUBMITTED").length, 1);
    // A repeated submission, a replayed form and a later visit never add another, and say who submitted it.
    const repeat = await submit(b1, consent.id);
    assert.equal(repeat.status, 409);
    assert.match(text(repeat.html), /already submitted for DOC review on .* by Fictional Application Officer\. Nothing more was submitted\./);
    assert.equal((await items(s)).length, 1);
    // A colleague at the facility sees who submitted it, and can't submit it again.
    const b2 = await station(s, colleague);
    assert.match(text((await b2.get(stepPath(consent.id))).html), /already submitted for DOC review on .* by Fictional Application Officer/);
    assert.equal((await submit(b2, consent.id)).status, 409);
    assert.equal((await s.db.participantApplicationConsent.count({ where: { draftId, status: "CONSUMED" } })), 1);

    // Make changes against submission, in each order, on a fresh application with a new participant approval.
    const second = await scene(t);
    const p2 = await participantAt(second);
    const draft2 = await completeDraft(second, p2);
    assert.equal((await approve(p2, draft2)).status, 200);
    const c2 = await openConsent(second, draft2);
    const staff2 = await station(second, second.officer);
    // Make changes first: submission is refused.
    assert.equal((await makeChanges(p2, draft2)).status, 200);
    assert.equal((await submit(staff2, c2.id)).status, 409);
    assert.equal((await items(second)).length, 0);
    // Approve again, then submission first: Make changes is refused and the submitted version stays.
    assert.equal((await confirmInformation(p2, draft2)).status, 200);
    assert.equal((await approve(p2, draft2)).status, 200);
    const c3 = await openConsent(second, draft2);
    assert.equal((await submit(staff2, c3.id)).status, 200);
    assert.equal((await makeChanges(p2, draft2, changesFormFor(p2, draft2, c3.id))).status, 409);
    assert.equal((await draftOf(second, draft2)).status, "SUBMITTED");
    assert.equal((await items(second)).length, 1);

    // Simultaneously: whichever is serialized first wins and the other is refused; never both.
    const third = await scene(t);
    const p3 = await participantAt(third);
    const draft3 = await completeDraft(third, p3);
    assert.equal((await approve(p3, draft3)).status, 200);
    const c4 = await openConsent(third, draft3);
    const staff3 = await station(third, third.officer);
    const [changed, submitted] = await Promise.all([makeChanges(p3, draft3, changesFormFor(p3, draft3, c4.id)), submit(staff3, c4.id)]);
    const status = (await draftOf(third, draft3)).status;
    assert.ok(status === "DRAFT" || status === "SUBMITTED", status);
    assert.equal((await items(third)).length, status === "SUBMITTED" ? 1 : 0);
    assert.equal([changed.status, submitted.status].filter((v) => v === 200).length, 1, "exactly one of the two succeeded");
  });

  it("judges the window, the staff session and the workstation grant again at the decision, after every lock wait", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    let consent = await openConsent(s, draftId);
    let b = await station(s, s.officer);
    // A stand-in for waiting on another transaction (labeled test wrapper): the same database, except that `hook` runs
    // once just before the submission's last lock query (the participant's capability row).
    let hook = null;
    const wrapTx = (tx) => new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (prop === "$queryRaw") {
          return (strings, ...values) => {
            if (hook && strings.join("?").includes("FROM participant_capabilities AS capability")) { const run = hook; hook = null; run(); }
            return value.call(target, strings, ...values);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const waiting = new Proxy(s.db, {
      get(target, prop) {
        if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const staff = createStaffWorkspaces({ db: waiting, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const attempt = (token = b.cookie(DOC_SESSION)) => staff.submitApplication({ token, facilityId: SAGUARO, consentId: consent.id });
    const refusedAs = (kind, pattern) => (error) => error instanceof StaffProblem && error.kind === kind && (!pattern || pattern.test(error.message));

    // The approval window passes while the submission waits.
    setClock(s, +consent.expiresAt - 1000);
    b = await station(s, s.officer);
    let state = await applicationState(s);
    hook = () => s.w.advance(2000);
    await assert.rejects(attempt(), refusedAs("changed", /approval expired/));
    assert.equal(await applicationState(s), state);

    // A fresh approval for the remaining cases.
    const p2 = await participantAt(s);
    assert.equal((await approve(p2, draftId)).status, 200);
    consent = await openConsent(s, draftId);

    // The staff session's idle limit passes while it waits: refused, and the session is ended.
    b = await station(s, s.officer);
    state = await applicationState(s);
    hook = () => s.w.advance(16 * MINUTE);
    const token = b.cookie(DOC_SESSION);
    await assert.rejects(attempt(token), refusedAs("session"));
    assert.equal(await s.db.professionalSession.count({ where: { accountId: s.officerId } }), 0, "the session that no longer verified was ended");
    assert.equal(await applicationState(s), state);

    // The workstation grant ends while it waits (labeled fixture: the grant is set to end one second from now).
    b = await station(s, s.officer);
    await s.db.workstationGrant.updateMany({ data: { expiresAt: new Date(+s.w.now() + 1000) } });
    state = await applicationState(s);
    hook = () => s.w.advance(2000);
    await assert.rejects(attempt(), refusedAs("session"));
    assert.equal(await applicationState(s), state);

    // Control: a wait that ends inside every limit submits, stamped with the reading taken after the wait.
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    hook = () => s.w.advance(5 * MINUTE);
    const result = await attempt();
    assert.equal(+result.submittedAt, waitedUntil);
    const [item] = await items(s);
    assert.deepEqual([+item.submittedAt, +item.reviewDueAt], [waitedUntil, +reviewDueAt(new Date(waitedUntil))]);
  });

  it("locks the workstation grant, then the session, after every other lock and before the final recheck; a local session without a grant locks only its own row", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const rec = recordingClient(s.db);
    const staff = createStaffWorkspaces({ db: rec.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const b = await station(s, s.officer);
    rec.clear();
    await staff.submitApplication({ token: b.cookie(DOC_SESSION), facilityId: SAGUARO, consentId: consent.id });
    const grant = position(rec.log, GRANT_LOCK);
    const session = position(rec.log, SESSION_LOCK);
    const capability = position(rec.log, CAPABILITY_LOCK);
    assert.ok(grant >= 0 && session >= 0 && capability >= 0, `all three locks taken: ${JSON.stringify(rec.log)}`);
    assert.ok(capability < grant && grant < session, `the grant lock (${grant}) comes after the other locks (${capability}) and before the session lock (${session})`);
    assert.equal(rec.log.filter((sql) => sql.includes(SESSION_LOCK)).length, 1, "one session lock");
    assert.equal(rec.log.filter((sql) => sql.includes(GRANT_LOCK)).length, 1, "one grant lock");
    assert.equal((await items(s)).length, 1);

    // The local fictional demo (no workstation grant): the COIII's local session locks only its own row and still submits.
    assert.equal((await makeChanges(p, draftId, changesFormFor(p, draftId, consent.id))).status, 409, "the submitted application stays submitted");
    const s2 = await scene(t);
    const p2 = await participantAt(s2);
    const draft2 = await completeDraft(s2, p2);
    assert.equal((await approve(p2, draft2)).status, 200);
    const consent2 = await openConsent(s2, draft2);
    const local = await s2.w.login(s2.officer.email, s2.officer.password);
    assert.equal((await s2.db.professionalSession.findUnique({ where: { tokenHash: tokenDigest(local.session) } })).workstationGrantHash, null);
    const rec2 = recordingClient(s2.db);
    const localStaff = createStaffWorkspaces({ db: rec2.client, passwordOnlyAccount: passwordOnlyDemoAccounts({ administratorId: ids.accounts.administrator }), clock: () => s2.w.now() });
    await localStaff.submitApplication({ token: local.session, facilityId: SAGUARO, consentId: consent2.id });
    assert.equal(position(rec2.log, GRANT_LOCK), -1, "no grant to lock");
    assert.equal(rec2.log.filter((sql) => sql.includes(SESSION_LOCK)).length, 1);
    assert.equal((await items(s2)).length, 1);
  });

  it("refuses at the session and grant locks: revocation or replacement before the locks, expiry while waiting, and the approval window, with nothing submitted", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    let consent = await openConsent(s, draftId);
    const waiting = waitingClient(s.db);
    const staff = createStaffWorkspaces({ db: waiting.client, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const refusedAs = (kind, pattern) => (error) => error instanceof StaffProblem && error.kind === kind && (!pattern || pattern.test(error.message));
    const attempt = (b) => staff.submitApplication({ token: b.cookie(DOC_SESSION), facilityId: SAGUARO, consentId: consent.id });
    const sessionEnded = async (b) => assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0, "the session that no longer verified was ended");

    // Grant revocation wins before the grant lock (stand-in: the grant is deleted in this transaction, and the cascade
    // removes its sessions): refused, nothing written, the session ended.
    let b = await station(s, s.officer);
    let state = await applicationState(s);
    waiting.arm(GRANT_LOCK, (tx) => tx.$executeRaw`DELETE FROM hosted_workstation_grants`);
    await assert.rejects(attempt(b), refusedAs("session"));
    assert.ok(waiting.fired(), "the hook ran");
    await sessionEnded(b);
    assert.equal(await applicationState(s), state);

    // The session names a different grant by the time it is locked (stand-in: repointed in this transaction).
    b = await station(s, s.officer);
    waiting.arm(SESSION_LOCK, async (tx) => {
      const other = "f".repeat(64);
      await tx.$executeRaw`INSERT INTO hosted_workstation_grants (token_hash, created_at, expires_at) VALUES (${other}, ${s.w.now()}, ${new Date(+s.w.now() + HOUR)})`;
      await tx.$executeRaw`UPDATE professional_sessions SET workstation_grant_hash = ${other} WHERE token_hash = ${tokenDigest(b.cookie(DOC_SESSION))}`;
    });
    await assert.rejects(attempt(b), refusedAs("session"));
    assert.ok(waiting.fired());
    await sessionEnded(b);
    assert.equal(await applicationState(s), state);

    // The session's idle limit passes while it waits for the grant lock, and while it waits for the session lock.
    for (const lock of [GRANT_LOCK, SESSION_LOCK]) {
      b = await station(s, s.officer);
      waiting.arm(lock, () => s.w.advance(16 * MINUTE));
      await assert.rejects(attempt(b), refusedAs("session"), lock);
      assert.ok(waiting.fired(), lock);
      await sessionEnded(b);
      assert.equal(await applicationState(s), state, lock);
    }

    // The approval window passes while it waits for the session lock: judged at the final reading, nothing submitted.
    setClock(s, +consent.expiresAt - 1000);
    b = await station(s, s.officer);
    state = await applicationState(s);
    waiting.arm(SESSION_LOCK, () => s.w.advance(2000));
    await assert.rejects(attempt(b), refusedAs("changed", /approval expired/));
    assert.ok(waiting.fired());
    assert.equal(await applicationState(s), state);

    // Control: a fresh approval and a wait inside every limit submits, stamped with the reading taken after the wait.
    const p2 = await participantAt(s);
    assert.equal((await approve(p2, draftId)).status, 200);
    consent = await openConsent(s, draftId);
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    waiting.arm(SESSION_LOCK, () => s.w.advance(5 * MINUTE));
    const result = await attempt(b);
    assert.equal(+result.submittedAt, waitedUntil);
    assert.equal((await items(s)).length, 1);
  });

  it("holds the rules in the database: locked approved content, one open approval, the exact window, single consumption and an unchangeable submitted version", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await startedDraft(s, p);
    // A direct write can't approve a draft whose information isn't confirmed, or whose required question is unanswered.
    const draft0 = await draftOf(s, draftId);
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "APPROVED", revision: draft0.revision + 1 } }), /approved only after the participant confirmed/);
    assert.equal((await save(s, p, draftId, { 1: CITY, 4: "6" })).status, 200);
    assert.equal((await confirmInformation(p, draftId)).status, 200);
    const draft1 = await draftOf(s, draftId);
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "APPROVED", revision: draft1.revision + 1 } }), /every required question has an answer/);
    assert.equal((await save(s, p, draftId, { 2: WINDOW })).status, 200);
    assert.equal((await confirmInformation(p, draftId)).status, 200);
    const answer = (await answersOf(s, draftId))[0];
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const draft = await draftOf(s, draftId);
    const now = s.w.now();
    const valid = { draftId, accountId: A.id, programLocationId: CANYON, formVersionId: s.v1.id, draftRevision: draft.revision, contentDigest: consent.contentDigest, approvedAt: now, expiresAt: new Date(+now + CONSENT_WINDOW_MS) };

    // Approved answers and information never change, and the application can't be discarded or skip a status.
    await assert.rejects(s.db.participantApplicationAnswer.update({ where: { id: answer.id }, data: { answerText: "Rewritten" } }), /change only while their application is a DRAFT/);
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { infoDestination: "Rewritten", revision: draft.revision + 1 } }), /approved application is locked/);
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { formVersionId: (await s.db.applicationFormVersion.findFirst({ where: { id: { not: s.v1.id } } }))?.id ?? s.v1.id, programLocationId: ids.programLocations.desert, revision: draft.revision + 1 } }), /keeps its participant, program-location, form version/);
    // One open approval per application; the window is exactly 24 hours; it must match the approved revision and owner.
    await assert.rejects(s.db.participantApplicationConsent.create({ data: valid }), (error) => error.code === "P2002");
    await s.db.participantApplicationConsent.update({ where: { id: consent.id }, data: { status: "REVOKED", endedAt: now } });
    await assert.rejects(s.db.participantApplicationConsent.create({ data: { ...valid, expiresAt: new Date(+now + CONSENT_WINDOW_MS + 1) } }), /window_check/);
    await assert.rejects(s.db.participantApplicationConsent.create({ data: { ...valid, draftRevision: draft.revision - 1 } }), /must match the participant's approved application revision/);
    await assert.rejects(s.db.participantApplicationConsent.create({ data: { ...valid, accountId: B.id } }), /must match the participant's approved application revision/);
    await assert.rejects(s.db.participantApplicationConsent.update({ where: { id: consent.id }, data: { contentDigest: "0".repeat(64) } }), /never changes/);
    await assert.rejects(s.db.participantApplicationConsent.update({ where: { id: consent.id }, data: { status: "APPROVED", endedAt: null } }), /ended consent never changes/);
    await assert.rejects(s.db.participantApplicationConsent.delete({ where: { id: consent.id } }), /not deleted here/);
    const open = await s.db.participantApplicationConsent.create({ data: valid });
    await assert.rejects(s.db.participantApplicationConsent.update({ where: { id: open.id }, data: { expiresAt: new Date(+open.expiresAt + HOUR) } }), /never changes/);
    // Consumption must fall strictly inside the window; a review item needs a consumed approval for the exact version.
    await assert.rejects(s.db.participantApplicationConsent.update({ where: { id: open.id }, data: { status: "CONSUMED", endedAt: open.expiresAt } }), /consumed_check/);
    const reviewItem = { consentId: open.id, draftId, accountId: A.id, programLocationId: CANYON, formVersionId: s.v1.id, submittedById: s.officerId, submittedFacilityId: SAGUARO, submittedAt: now, reviewDueAt: reviewDueAt(now) };
    await assert.rejects(s.db.applicationReviewItem.create({ data: reviewItem }), /consumed inside the window/);
    // A participant can't write the submission event, and events can't be rewritten.
    await assert.rejects(s.db.applicationEvent.create({ data: { draftId, consentId: open.id, accountId: A.id, actorId: A.id, facilityId: SAGUARO, kind: "SUBMITTED", occurredAt: now } }), /only facility staff enter an application into review/);

    // Through the real path, then: the submitted version, the application row and the approval are fixed.
    const b = await station(s, s.officer);
    assert.equal((await submit(b, open.id)).status, 200);
    const [submitted] = await items(s);
    await assert.rejects(s.db.applicationReviewItem.update({ where: { id: submitted.id }, data: { reviewDueAt: new Date(+submitted.reviewDueAt + HOUR) } }), /never change/);
    await assert.rejects(s.db.applicationReviewItem.delete({ where: { id: submitted.id } }), /never change/);
    await assert.rejects(s.db.applicationReviewItem.create({ data: { ...reviewItem, submittedAt: s.w.now() } }), (error) => error.code === "P2002" || /consumed inside the window/.test(error.message));
    const final = await draftOf(s, draftId);
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "DRAFT", revision: final.revision + 1 } }), /submitted application never changes/);
    const [event] = await eventsOf(s, draftId);
    await assert.rejects(s.db.applicationEvent.update({ where: { id: event.id }, data: { occurredAt: new Date(+event.occurredAt + HOUR) } }), /append-only/);
    await assert.rejects(s.db.applicationEvent.delete({ where: { id: event.id } }), /append-only/);
  });

  it("keeps private answers and information out of staff pages, URLs and logs, and never lets a draft appear in the queue", async (t) => {
    const logs = [];
    const logger = { info: (...a) => logs.push(a.join(" ")), warn: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")), log: (...a) => logs.push(a.join(" ")) };
    const s = await scene(t, { logger });
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p);
    const b = await station(s, s.officer);
    const seen = [];
    const visit = async (path) => { const r = await b.get(path); seen.push(path, r.html); return r; };
    await visit(`/staff/queue/${SAGUARO}`);
    await visit("/professional");
    assert.equal((await b.get(stepPath(draftId))).status, 403, "a private draft has no staff step");
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    await visit(`/staff/queue/${SAGUARO}`);
    await visit(stepPath(consent.id));
    assert.equal((await submit(b, consent.id)).status, 200);
    await visit(`/staff/queue/${SAGUARO}`);
    await visit(stepPath(consent.id));
    for (const shown of seen) assert.ok(!shown.includes(MARKER) && !shown.includes(WINDOW), "no answer on any staff page or path");
    assert.ok(!logs.some((line) => line.includes(MARKER) || line.includes(WINDOW)), "no answer in the logs");
    // Every event row and consent row holds identifiers and times only.
    const stored = JSON.stringify([await s.db.applicationEvent.findMany(), await s.db.participantApplicationConsent.findMany(), await items(s)]);
    assert.ok(!stored.includes(MARKER) && !stored.includes(WINDOW), "the consent, review and event rows hold no content");
    // The participant's own pages do show it.
    assert.ok(text((await p.get(reviewPath(draftId))).html).includes(CITY));
  });
});
