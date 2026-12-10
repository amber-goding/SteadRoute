// Participant consent and COIII submission of a text-only question into DOC review (PRD sections 6, 12, 13 and 23;
// AC05, AC06, AC07; wireframes 05 and 09 to 11). Each case uses ONE disposable fictional database (PGlite by default,
// a disposable PostgreSQL schema with STEADROUTE_TEST_ENGINE=postgresql). A Saguaro supervisor and COIII are enrolled
// through the existing local demo workflow on that database; the hosted web address (participants) and the hosted DOC
// address (facility staff, in the presenter-authorized workstation browser) then serve in-process on 127.0.0.1 exactly
// as src/server.js builds them, after the real hosted startup guard. Participant A's password is a labeled test
// fixture. Time is the demo's explicit fixture clock (sessions, approvals, review clocks and listing freshness all read
// it). On PGlite there is one connection, so "simultaneous" requests are serialized by the engine: the row locks, the
// compare-and-set writes and the database constraints are what is verified, not multi-connection contention. A lock
// wait is simulated by a labeled client wrapper that moves the clock when a chosen lock query runs. Nothing connects
// to a hosted service, and nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import * as fixtures from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { demoDocAccount } from "../src/auth/professional-enrollment.js";
import { hashParticipantPassword, tokenDigest } from "../src/auth/secrets.js";
import { createDatabaseInquiryStore } from "../src/participant/inquiry-store.js";
import { CONSENT_WINDOW_MS, reviewDueAt } from "../src/inquiries/consent.js";
import { StaffProblem, createStaffWorkspaces } from "../src/staff/workspaces.js";
import { address, facilityKey, web } from "./enrollment-fixture.js";
import { plain } from "./provider-review-fixture.js";
import { captureLogger } from "./helpers.js";
import { browser, hostedSurface } from "./hosted-fixture.js";

const { ids } = fixtures;
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const CANYON = ids.programLocations.canyon;
const A = ids.accounts.participantA;
const B = ids.accounts.participantB;
const A_DOC = "000417A";
const A_PROFILE = fixtures.participantProfiles.find((p) => p.accountId === A).id;
const DOC_SESSION = "__Host-steadroute-doc-professional";
const PARTICIPANT_SESSION = "__Host-steadroute-participant";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// Distinctive fictional question text, searched for wherever it must not appear.
const MARKER = `fictional-consent-marker-${randomBytes(6).toString("hex")}`;
const QUESTION = `Can I keep my evening job while I live at the program? ${MARKER}`;

// A page's visible text: tags removed, entities decoded, white space collapsed.
const text = (html) => plain(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A hidden field of the form whose action starts with `action`.
const fieldIn = (html, action, name = "csrf") =>
  new RegExp(`<form[^>]*action="${escapeRe(action)}[^"]*"[^>]*>[\\s\\S]*?name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? null;
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";

// A Saguaro supervisor and COIII enrolled through the existing workflow, both hosted addresses, and Participant A's
// password (labeled fixture). Participant A is at Saguaro with question permission on (seed); Saguaro allows questions
// (demo setting); fictional Canyon Path takes questions (seed).
async function scene(t, { logger } = {}) {
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.consent"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Consent Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.consent"), facilityKey("COIII", "saguaro"), "Fictional Consent Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc", { logger });
  const main = await hostedSurface(t, w, "web", { logger });
  const password = `fictional passphrase ${randomBytes(9).toString("hex")}`;
  await w.db.participantCredential.create({ data: { accountId: A, passwordHash: await hashParticipantPassword(password) } });
  const officerId = (await w.db.account.findUnique({ where: { organizationalEmail: officer.email } })).id;
  return { w, db: w.db, supervisor, officer, officerId, doc, main, password };
}

// A Mesquite supervisor and COIII, for transfer and isolation cases.
async function mesquiteTeam(s) {
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.mesquite.consent"), facilityKey("SUPERVISOR", "mesquite"), "Fictional Mesquite Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.mesquite.consent"), facilityKey("COIII", "mesquite"), "Fictional Mesquite Officer");
  await s.w.approve(supervisor.session, officer.id);
  return { supervisor, officer };
}

// ---- Participant pages (hosted web address).
async function participantAt(s, facility = SAGUARO, p = browser(s.main.base)) {
  const page = await p.get(`/participant/sign-in/${facility}`);
  const result = await p.post(`/participant/sign-in/${facility}`, { csrf: csrfOf(page.html), docNumber: A_DOC, password: s.password });
  assert.equal(result.status, 303, "participant sign-in");
  return p;
}
async function saveDraft(s, p, { topic = "EMPLOYMENT", question = QUESTION } = {}) {
  const form = await p.get(`/participant/questions/new/${CANYON}`);
  assert.equal(form.status, 200, text(form.html).slice(0, 300));
  const action = `/participant/questions/new/${CANYON}`;
  const saved = await p.post(action, { csrf: fieldIn(form.html, action), topic, question });
  assert.equal(saved.status, 200, text(saved.html).slice(0, 300));
  return (await s.db.participantInquiryDraft.findFirst({ where: { accountId: A, status: "DRAFT" } })).id;
}
async function openReview(p, draftId) {
  const review = await p.get(`/participant/questions/${draftId}/review`);
  assert.equal(review.status, 200, text(review.html).slice(0, 300));
  return review;
}
async function approve(p, draftId, { confirm = "yes", review } = {}) {
  const page = review ?? await openReview(p, draftId);
  const action = `/participant/questions/${draftId}/review`;
  return p.post(action, { csrf: fieldIn(page.html, action), revision: fieldIn(page.html, action, "revision"), ...(confirm ? { confirm } : {}) });
}
const changesPath = (draftId) => `/participant/questions/${draftId}/changes`;
// The Make changes form exactly as the participant's question page shows it now (it names the approval shown).
async function changesForm(p, draftId) {
  const page = await p.get(`/participant/questions/${draftId}`);
  return { csrf: fieldIn(page.html, changesPath(draftId)), consent: fieldIn(page.html, changesPath(draftId), "consent") };
}
// A Make changes form for a named approval, tokened as its page would be (for a page that no longer shows the form).
const changesFormFor = (p, draftId, consentId) => ({ csrf: actionToken(`inquiry:changes:${draftId}:${consentId}`, p.cookie(PARTICIPANT_SESSION)), consent: consentId });
const makeChanges = async (p, draftId, form) => p.post(changesPath(draftId), form ?? await changesForm(p, draftId));

// A stand-in for waiting on another transaction (labeled test wrapper; PGlite has one connection, so nothing really
// contends): the same database, except that an armed hook runs once just before the first raw query whose SQL contains
// its text. The hook may move the fixture clock, as a lock wait would, or throw, as a serialization failure would.
function waitingClient(db) {
  let armed = null;
  const wrapTx = (tx) => new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === "$queryRaw" || prop === "$executeRaw") {
        return (strings, ...values) => {
          if (armed && strings.join("?").includes(armed.text)) { const { run } = armed; armed = null; run(); }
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
  return { client, arm: (text, run) => { armed = { text, run }; }, fired: () => armed === null };
}

// ---- Facility staff pages (hosted DOC address, presenter-authorized browser).
async function station(s, person, b = browser(s.doc.base)) {
  assert.equal((await b.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
  const page = await b.get("/professional/sign-in");
  const result = await b.post("/professional/sign-in", { csrf: csrfOf(page.html), email: person.email, password: person.password });
  assert.equal(result.status, 303, result.html);
  return b;
}
const submissionPath = (consentId, facility = SAGUARO) => `/staff/queue/${facility}/questions/${consentId}`;
const submitToken = (b, consentId) => actionToken(`staff-submit-question-${consentId}`, b.cookie(DOC_SESSION));
const submit = (b, consentId, facility = SAGUARO) => b.post(`${submissionPath(consentId, facility)}/submit`, { csrf: submitToken(b, consentId) });

// ---- Database views.
const draftOf = (s, id) => s.db.participantInquiryDraft.findUnique({ where: { id } });
const consentsOf = (s, draftId) => s.db.participantInquiryConsent.findMany({ where: { draftId }, orderBy: [{ approvedAt: "asc" }, { id: "asc" }] });
const openConsent = (s, draftId) => s.db.participantInquiryConsent.findFirst({ where: { draftId, status: "APPROVED" } });
const items = (s) => s.db.inquiryReviewItem.findMany({ orderBy: { submittedAt: "asc" } });
// Every question-related row, to show a refused action changed nothing.
const questionState = async (s) => JSON.stringify([
  await s.db.participantInquiryDraft.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantInquiryConsent.findMany({ orderBy: { id: "asc" } }),
  await items(s),
]);
// Row counts of every application table.
async function tableCounts(db) {
  const tables = await db.$queryRaw`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename`;
  const counts = {};
  for (const { name } of tables) counts[name] = Number((await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${name}"`))[0].n);
  return counts;
}
// Moves the shared fixture clock to an exact instant (never backwards).
function setClock(s, instant) {
  const delta = +instant - +s.w.now();
  assert.ok(delta >= 0, "the fixture clock only moves forward");
  s.w.advance(delta);
}

describe("participant consent and COIII submission into DOC review", () => {
  it("runs the journey: final review, explicit approval locks the version, a COIII submits it, the participant sees Awaiting DOC review, and nothing reaches a provider", async (t) => {
    const capture = captureLogger();
    const s = await scene(t, { logger: capture.logger });
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);

    // The saved draft offers final review; nothing staff can see exists yet.
    const edit = await p.get(`/participant/questions/${draftId}`);
    assert.match(edit.html, new RegExp(`href="/participant/questions/${draftId}/review">Review and approve</a>`));
    const b = await station(s, s.officer);
    let queue = await b.get(`/staff/queue/${SAGUARO}`);
    assert.equal(queue.status, 200);
    assert.match(text(queue.html), /No approved questions are waiting to be submitted\./);
    assert.match(text(queue.html), /No questions are awaiting DOC review\./);
    assert.ok(!queue.html.includes(MARKER) && !queue.html.includes("Employment rules"), "a private draft never reaches the queue");
    assert.equal((await b.get(submissionPath(draftId))).status, 403, "a draft ID is not an approval");

    // Final review (wireframe 09): exact recipient, topic and full question; approval does not send.
    const review = await openReview(p, draftId);
    const reviewText = text(review.html);
    for (const expected of ["Review before you approve", "Canyon Path Residence", "Canyon Path · Bullhead City, AZ", "Employment rules", QUESTION,
      "Approval does not send your question.", "You authorize this exact question to be submitted for DOC review within 24 hours."]) {
      assert.ok(reviewText.includes(expected), expected);
    }
    // The confirmation box is required.
    const unconfirmed = await approve(p, draftId, { confirm: null, review });
    assert.equal(unconfirmed.status, 400);
    assert.match(text(unconfirmed.html), /Check the box to confirm you reviewed this program, topic and question\./);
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
    const lockedDraft = await draftOf(s, draftId);
    assert.deepEqual([lockedDraft.status, lockedDraft.revision, consent.draftRevision], ["APPROVED", 2, 2]);
    assert.match(approvedText, /Staff must submit it for DOC review by: Dec 6, 2026, 12:\d\d PM MST/);
    // An edit form opened before approval can't change the locked text.
    const staleSave = await p.post(`/participant/questions/${draftId}`, { csrf: fieldIn(edit.html, `/participant/questions/${draftId}`), revision: "1", topic: "EMPLOYMENT", question: "Changed after approval" });
    assert.equal(staleSave.status, 409);
    assert.match(text(staleSave.html), /This question was approved, so your changes were not saved\./);
    assert.equal((await draftOf(s, draftId)).question, QUESTION);
    // The workspace and the program page show the stage.
    assert.match(text((await p.get("/participant")).html), /Canyon Path Residence · Employment rules Approved — awaiting staff submission/);
    assert.match(text((await p.get(`/programs/${CANYON}`)).html), /View your question ?: Canyon Path Residence Approved — awaiting staff submission\. Nothing has been sent yet\./);

    // The COIII queue lists the approval by participant, approval time and deadline only.
    queue = await b.get(`/staff/queue/${SAGUARO}`);
    const queueText = text(queue.html);
    assert.match(queueText, /Fictional Participant A · DOC 000417A Approved · Not submitted Task Submit question for DOC review/);
    assert.ok(!queue.html.includes(MARKER) && !queueText.includes("Canyon Path"), "the queue preview names no question text or recipient");
    // The submission step names the recipient and topic, never the question text.
    const step = await b.get(submissionPath(consent.id));
    assert.equal(step.status, 200);
    const stepText = text(step.html);
    for (const expected of ["Fictional Participant A · DOC 000417A", "Canyon Path Residence", "Employment rules", "Its text is read in DOC review, not at this step."]) assert.ok(stepText.includes(expected), expected);
    assert.ok(!step.html.includes(MARKER), "the submitting COIII does not see the question text");

    // Submission: one atomic change, attributed, with the review clock started at queue entry.
    s.w.advance(3 * MINUTE);
    const before = await tableCounts(s.db);
    const submittedAt = s.w.now();
    const done = await b.post(`${submissionPath(consent.id)}/submit`, { csrf: fieldIn(step.html, `${submissionPath(consent.id)}/submit`) });
    assert.equal(done.status, 200, text(done.html).slice(0, 400));
    assert.match(text(done.html), /Submitted Fictional Participant A's question for DOC review at .* The review clock started then, and review is due by .* Nothing has been sent to the program\./);
    const after = await tableCounts(s.db);
    const differing = Object.keys(after).filter((name) => after[name] !== before[name]);
    assert.deepEqual(differing, ["inquiry_review_items"], "submission adds one review item and no delivery, notification, message or other row");
    assert.equal(after.inquiry_review_items, before.inquiry_review_items + 1);
    const [item] = await items(s);
    const used = (await consentsOf(s, draftId))[0];
    assert.deepEqual([used.status, +used.endedAt], ["CONSUMED", +submittedAt]);
    assert.deepEqual(
      [item.consentId, item.draftId, item.accountId, item.programLocationId, item.topic, item.question, item.status, item.submittedById, item.submittedFacilityId, +item.submittedAt, +item.reviewDueAt],
      [consent.id, draftId, A, CANYON, "EMPLOYMENT", QUESTION, "AWAITING_REVIEW", s.officerId, SAGUARO, +submittedAt, +reviewDueAt(submittedAt)],
    );
    assert.deepEqual([(await draftOf(s, draftId)).status, (await draftOf(s, draftId)).revision], ["SUBMITTED", 3]);
    // The queue moves it to awaiting review, with its due time, still without the text.
    queue = await b.get(`/staff/queue/${SAGUARO}`);
    assert.match(text(queue.html), /Questions awaiting DOC review .*Fictional Participant A · DOC 000417A Awaiting DOC review Unassigned Task Review participant question Entered review .* by Fictional Consent Officer Due/);
    assert.match(text(queue.html), /No approved questions are waiting to be submitted\./);
    assert.ok(!queue.html.includes(MARKER));

    // The participant sees Awaiting DOC review, and the question no longer changes.
    const workspace = text((await p.get("/participant")).html);
    assert.match(workspace, /Canyon Path Residence · Employment rules Awaiting DOC review Canyon Path · Bullhead City, AZ Entered into DOC review .* It has not been sent to the program\./);
    const page = await p.get(`/participant/questions/${draftId}`);
    assert.match(text(page.html), /Awaiting DOC review An authorized COIII entered your question into DOC review on .* It has not been sent to the program\./);
    assert.ok(!page.html.includes("/changes"), "no Make changes once submitted");
    const late = await makeChanges(p, draftId, changesFormFor(p, draftId, consent.id));
    assert.equal(late.status, 409);
    assert.match(text(late.html), /already entered your question into DOC review, so it can't be changed here/);
    assert.equal((await draftOf(s, draftId)).status, "SUBMITTED");
    assert.match(text((await p.get(`/programs/${CANYON}`)).html), /View your question ?: Canyon Path Residence Awaiting DOC review\. It has not been sent to the program\./);
    // A new question to the same program opens this one instead.
    const again = await p.get(`/participant/questions/new/${CANYON}`);
    assert.deepEqual([again.status, again.location], [303, `/participant/questions/${draftId}`]);

    // Nothing reaches a provider: no provider-side code reads approvals or review items, and no message was queued.
    const providerFiles = ["src/provider", "src/routes"].flatMap((dir) => readdirSync(dir).map((name) => `${dir}/${name}`))
      .filter((path) => /provider|listing|representation|workspaces/.test(path) && !path.includes("staff"));
    for (const path of providerFiles) assert.doesNotMatch(readFileSync(path, "utf8"), /inquiryReviewItem|participantInquiry|inquiry_review_items|participant_inquiry/, path);
    assert.equal(after.demo_outbox_messages, before.demo_outbox_messages);
    // The question text never appears in a log line.
    assert.ok(!capture.lines.join("\n").includes(MARKER));
  });

  it("isolates every direct request: other facilities, other roles, other participants, unknown IDs and browsers without the workstation grant", async (t) => {
    const s = await scene(t);
    const mesquite = await mesquiteTeam(s);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const state = await questionState(s);

    // Another facility's COIII: neither facility's URL works, and a correctly tokened change is refused.
    const other = await station(s, mesquite.officer);
    for (const facility of [SAGUARO, MESQUITE]) {
      assert.equal((await other.get(submissionPath(consent.id, facility))).status, 403, facility);
      assert.equal((await submit(other, consent.id, facility)).status, 403, facility);
    }
    assert.equal((await other.get(`/staff/queue/${SAGUARO}`)).status, 403);
    assert.ok(!text((await other.get(`/staff/queue/${MESQUITE}`)).html).includes("Participant A"), "a participant elsewhere is not listed");
    // A supervisor is not a COIII here.
    const supervisor = await station(s, s.supervisor);
    assert.equal((await supervisor.get(submissionPath(consent.id))).status, 403);
    assert.equal((await submit(supervisor, consent.id)).status, 403);
    // The COIII's own session from a browser without the workstation grant (the grant moved to another browser).
    const officer = await station(s, s.officer);
    const stray = browser(s.doc.base);
    const outside = await stray.get(submissionPath(consent.id), { cookie: `${DOC_SESSION}=${officer.cookie(DOC_SESSION)}` });
    assert.notEqual(outside.status, 200);
    assert.ok(!outside.html.includes("Canyon Path"));
    // Malformed and unknown IDs look the same as another facility's approval.
    for (const id of ["not-an-id", "01a25e4b-0000-7000-8000-000000000000", draftId]) assert.equal((await officer.get(submissionPath(id))).status, 403, id);
    assert.equal((await officer.post(`${submissionPath("01a25e4b-0000-7000-8000-000000000000")}/submit`, { csrf: submitToken(officer, "01a25e4b-0000-7000-8000-000000000000") })).status, 403);
    // A token for another approval or action is refused.
    assert.equal((await officer.post(`${submissionPath(consent.id)}/submit`, { csrf: actionToken(`staff-submit-question-${draftId}`, officer.cookie(DOC_SESSION)) })).status, 403);
    // The participant routes are not served at the DOC address.
    const closed = await officer.get(`/participant/questions/${draftId}`);
    assert.ok([403, 404].includes(closed.status), String(closed.status));
    assert.ok(!closed.html.includes(MARKER));
    assert.equal(await questionState(s), state, "no refused request changed anything");

    // Another participant can neither see nor act on Participant A's question.
    const passwordB = `fictional passphrase ${randomBytes(9).toString("hex")}`;
    await s.db.participantCredential.create({ data: { accountId: B, passwordHash: await hashParticipantPassword(passwordB) } });
    const pb = browser(s.main.base);
    const pageB = await pb.get(`/participant/sign-in/${MESQUITE}`);
    assert.equal((await pb.post(`/participant/sign-in/${MESQUITE}`, { csrf: csrfOf(pageB.html), docNumber: "0090215", password: passwordB })).status, 303);
    assert.equal((await pb.get(`/participant/questions/${draftId}`)).status, 404);
    assert.equal((await pb.get(`/participant/questions/${draftId}/review`)).status, 404);
    assert.equal((await makeChanges(pb, draftId, changesFormFor(pb, draftId, consent.id))).status, 404);
    assert.equal((await pb.post(`/participant/questions/${draftId}/review`, { csrf: actionToken(`inquiry:approve:${draftId}`, pb.cookie(PARTICIPANT_SESSION)), revision: "2", confirm: "yes" })).status, 404);
    // Signed out, nothing is shown and changes are refused.
    const anonymous = browser(s.main.base);
    assert.ok(!(await anonymous.get(`/participant/questions/${draftId}/review`)).html.includes(MARKER));
    assert.equal((await anonymous.post(`/participant/questions/${draftId}/changes`, { csrf: "x" })).status, 401);
    assert.equal(await questionState(s), state);
  });

  it("enforces the exact 24-hour boundary, keeps the question for a fresh approval, and keeps a timely queue entry valid after the deadline", async (t) => {
    const s = await scene(t);
    let p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const first = await openConsent(s, draftId);
    let b = await station(s, s.officer);
    const firstToken = submitToken(b, first.id);

    // At exactly approval + 24 hours the approval can no longer be used.
    setClock(s, first.expiresAt);
    b = await station(s, s.officer);
    const step = await b.get(submissionPath(first.id));
    assert.equal(step.status, 200);
    assert.match(text(step.html), /The participant's approval expired at .* before it entered DOC review\. They can approve the question again\./);
    assert.ok(!step.html.includes("/submit"), "no submit button");
    assert.match(text((await b.get(`/staff/queue/${SAGUARO}`)).html), /Fictional Participant A · DOC 000417A Approval expired .* The participant needs to approve it again\. Nothing was sent\./);
    const state = await questionState(s);
    const refused = await submit(b, first.id);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /This question was not submitted The participant's approval expired at .* Nothing was submitted\./);
    assert.equal(await questionState(s), state);
    assert.equal(firstToken.length > 0, true);

    // The participant sees the expiry; the question is kept and can be approved again (fresh consent, same text).
    p = await participantAt(s);
    assert.match(text((await p.get("/participant")).html), /Approval expired · Not sent .* Your approval expired before staff submitted it\. Nothing was sent\./);
    const expiredPage = await p.get(`/participant/questions/${draftId}`);
    assert.match(text(expiredPage.html), /Approval expired · Not sent Your approval from .* expired at .* before staff submitted it\. Nothing was sent\./);
    assert.match(expiredPage.html, new RegExp(`href="/participant/questions/${draftId}/review">Review and approve again</a>`));
    const reapprovedAt = s.w.now();
    assert.equal((await approve(p, draftId)).status, 200);
    const [old, second] = await consentsOf(s, draftId);
    assert.deepEqual([old.id, old.status, +old.endedAt], [first.id, "EXPIRED", +reapprovedAt]);
    assert.deepEqual([second.status, +second.approvedAt, +second.expiresAt], ["APPROVED", +reapprovedAt, +reapprovedAt + CONSENT_WINDOW_MS]);
    assert.equal((await draftOf(s, draftId)).question, QUESTION);
    // The first approval stays unusable even from a page opened earlier.
    const stale = await submit(b, first.id);
    assert.equal(stale.status, 409);
    assert.match(text(stale.html), /This approval expired and is no longer in use\. Nothing was submitted\./);

    // One millisecond before the new deadline, submission succeeds.
    setClock(s, +second.expiresAt - 1);
    b = await station(s, s.officer);
    const done = await submit(b, second.id);
    assert.equal(done.status, 200, text(done.html).slice(0, 300));
    const [item] = await items(s);
    assert.equal(+item.submittedAt, +second.expiresAt - 1);
    const due = +item.reviewDueAt;

    // Long after the consent deadline, the timely queue entry is unchanged: consent consumed, item awaiting review.
    s.w.advance(3 * 24 * HOUR);
    b = await station(s, s.officer);
    assert.equal((await s.db.participantInquiryConsent.findUnique({ where: { id: second.id } })).status, "CONSUMED");
    const kept = await s.db.inquiryReviewItem.findUnique({ where: { id: item.id } });
    assert.deepEqual([kept.status, +kept.reviewDueAt, +kept.submittedAt], ["AWAITING_REVIEW", due, +second.expiresAt - 1]);
    assert.match(text((await b.get(`/staff/queue/${SAGUARO}`)).html), /Questions awaiting DOC review .*Fictional Participant A/);
    p = await participantAt(s);
    assert.match(text((await p.get("/participant")).html), /Awaiting DOC review/);
  });

  it("checks permission and program eligibility at submission, and preserves the original deadlines across a transfer", async (t) => {
    const s = await scene(t);
    const mesquite = await mesquiteTeam(s);
    let p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    let b = await station(s, s.officer);

    // Labeled fixtures (facility and program settings management are not built): each loss blocks submission.
    const blocked = async (pattern) => {
      const state = await questionState(s);
      const step = await b.get(submissionPath(consent.id));
      assert.match(text(step.html), pattern);
      assert.ok(!step.html.includes("/submit\""), "no submit form");
      const refused = await submit(b, consent.id);
      assert.equal(refused.status, 409);
      assert.match(text(refused.html), pattern);
      assert.equal(await questionState(s), state);
    };
    await s.db.facility.update({ where: { id: SAGUARO }, data: { inquiriesEnabled: false } });
    await blocked(/New questions are turned off at this facility\./);
    await s.db.facility.update({ where: { id: SAGUARO }, data: { inquiriesEnabled: true } });
    await s.db.programLocation.update({ where: { id: CANYON }, data: { inquiriesEnabled: false } });
    await blocked(/The program doesn't take questions through SteadRoute right now\./);
    await s.db.programLocation.update({ where: { id: CANYON }, data: { inquiriesEnabled: true } });
    await s.db.participantCapability.updateMany({ where: { participantProfileId: A_PROFILE, facilityId: SAGUARO }, data: { inquiriesEnabled: false } });
    await blocked(/This participant's question permission is off at this facility\./);
    await s.db.participantCapability.updateMany({ where: { participantProfileId: A_PROFILE, facilityId: SAGUARO }, data: { inquiriesEnabled: true } });
    await s.db.account.update({ where: { id: A }, data: { status: "SUSPENDED" } });
    await blocked(/The participant's account isn't active\./);
    await s.db.account.update({ where: { id: A }, data: { status: "ACTIVE" } });

    // Transfer before submission (labeled fixture: the transfer workflow is not built, so the participant's current
    // facility is moved directly, and Mesquite has no permission record for them yet, which is disabled).
    s.w.advance(30 * MINUTE);
    await s.db.participantProfile.update({ where: { id: A_PROFILE }, data: { currentFacilityId: MESQUITE } });
    b = await station(s, s.officer);
    assert.equal((await b.get(submissionPath(consent.id))).status, 403, "the originating facility's routine access ends");
    assert.equal((await submit(b, consent.id)).status, 403);
    assert.ok(!text((await b.get(`/staff/queue/${SAGUARO}`)).html).includes("Participant A"));
    const m = await station(s, mesquite.officer);
    const listed = text((await m.get(`/staff/queue/${MESQUITE}`)).html);
    assert.match(listed, /Fictional Participant A · DOC 000417A Approved · Not submitted/);
    const step = await m.get(submissionPath(consent.id, MESQUITE));
    assert.match(text(step.html), /This participant's question permission is off at this facility\./);
    assert.equal((await submit(m, consent.id, MESQUITE)).status, 409);
    // Re-enablement at the receiving facility (labeled fixture standing in for the capability workflow).
    await s.db.participantCapability.create({ data: { participantProfileId: A_PROFILE, facilityId: MESQUITE, inquiriesEnabled: true, applicationsEnabled: false, revision: 1, lastChangedById: ids.accounts.coiiiMesquite, lastChangedAt: s.w.now() } });
    // Even with every other gate open, the originating facility's COIII still cannot submit it.
    const before = await questionState(s);
    b = await station(s, s.officer);
    assert.equal((await submit(b, consent.id)).status, 403);
    assert.equal(await questionState(s), before);
    const m1 = await station(s, mesquite.officer);
    const done = await submit(m1, consent.id, MESQUITE);
    assert.equal(done.status, 200, text(done.html).slice(0, 300));
    const used = await s.db.participantInquiryConsent.findUnique({ where: { id: consent.id } });
    assert.deepEqual([+used.approvedAt, +used.expiresAt, used.status], [+consent.approvedAt, +consent.expiresAt, "CONSUMED"], "the original window was kept, not restarted");
    const [item] = await items(s);
    assert.equal(item.submittedFacilityId, MESQUITE);
    const due = +item.reviewDueAt;

    // Transfer after submission: the item moves to the receiving queue with its original review clock.
    await s.db.participantProfile.update({ where: { id: A_PROFILE }, data: { currentFacilityId: SAGUARO } });
    b = await station(s, s.officer);
    const saguaroQueue = text((await b.get(`/staff/queue/${SAGUARO}`)).html);
    assert.match(saguaroQueue, /Questions awaiting DOC review .*Fictional Participant A · DOC 000417A/);
    const moved = await s.db.inquiryReviewItem.findUnique({ where: { id: item.id } });
    assert.deepEqual([+moved.reviewDueAt, +moved.submittedAt, moved.submittedFacilityId], [due, +item.submittedAt, MESQUITE]);
    const m2 = await station(s, mesquite.officer);
    assert.ok(!text((await m2.get(`/staff/queue/${MESQUITE}`)).html).includes("Participant A"));
    p = await participantAt(s);
    assert.match(text((await p.get("/participant")).html), /Awaiting DOC review/);
  });

  it("consumes an approval once: duplicate and simultaneous submissions create one review item, and a colleague sees who submitted it", async (t) => {
    const s = await scene(t);
    const colleague = await s.w.invite(s.supervisor.session, address("officer2.consent"), facilityKey("COIII", "saguaro"), "Fictional Second Officer");
    await s.w.approve(s.supervisor.session, colleague.id);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const b = await station(s, s.officer);
    const results = await Promise.all([submit(b, consent.id), submit(b, consent.id), submit(b, consent.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    for (const refused of results.filter((r) => r.status === 409)) {
      assert.match(text(refused.html), /This question was already submitted for DOC review on .* by Fictional Consent Officer\. Nothing more was submitted\./);
    }
    assert.equal((await items(s)).length, 1);
    // A second authorized COIII at the facility (no reassignment) sees the outcome and cannot submit it again.
    const c = await station(s, colleague);
    const step = await c.get(submissionPath(consent.id));
    assert.match(text(step.html), /already submitted for DOC review on .* by Fictional Consent Officer/);
    assert.ok(!step.html.includes("/submit\""));
    assert.equal((await submit(c, consent.id)).status, 409);
    assert.equal((await items(s)).length, 1);
    assert.equal((await s.db.participantInquiryConsent.count({ where: { status: "CONSUMED" } })), 1);
  });

  it("resolves Make changes against submission: whichever completes first wins, and the other is refused and explained", async (t) => {
    const s = await scene(t);
    let p = await participantAt(s);
    const draftId = await saveDraft(s, p);

    // Make changes first: the approval is revoked, the COIII's earlier page can no longer submit it.
    assert.equal((await approve(p, draftId)).status, 200);
    const first = await openConsent(s, draftId);
    const b = await station(s, s.officer);
    const step = await b.get(submissionPath(first.id));
    const csrf = fieldIn(step.html, `${submissionPath(first.id)}/submit`);
    const reopened = await makeChanges(p, draftId);
    assert.equal(reopened.status, 200);
    assert.match(text(reopened.html), /Your approval was withdrawn\. Nothing was sent\. Edit your question, then review and approve it again\./);
    assert.deepEqual([(await draftOf(s, draftId)).status, (await s.db.participantInquiryConsent.findUnique({ where: { id: first.id } })).status], ["DRAFT", "REVOKED"]);
    const late = await b.post(`${submissionPath(first.id)}/submit`, { csrf });
    assert.equal(late.status, 409);
    assert.match(text(late.html), /The participant chose Make changes, so this approval can no longer be used\. Nothing was submitted\./);
    assert.equal((await items(s)).length, 0);
    // The participant edits; the changed text needs fresh consent, and the revoked approval stays unusable.
    const edit = await p.get(`/participant/questions/${draftId}`);
    const changed = `${QUESTION} Also, is there a curfew?`;
    const action = `/participant/questions/${draftId}`;
    assert.equal((await p.post(action, { csrf: fieldIn(edit.html, action), revision: fieldIn(edit.html, action, "revision"), topic: "EMPLOYMENT", question: changed })).status, 200);
    assert.equal(await openConsent(s, draftId), null, "editing never creates consent");
    assert.equal((await submit(b, first.id)).status, 409);
    assert.equal((await approve(p, draftId)).status, 200);
    const second = await openConsent(s, draftId);
    assert.notEqual(second.id, first.id);

    // Submission first: the participant's Make changes from an earlier page is refused and explained.
    const earlier = await changesForm(p, draftId);
    assert.equal(earlier.consent, second.id);
    const done = await submit(b, second.id);
    assert.equal(done.status, 200);
    const refused = await makeChanges(p, draftId, earlier);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /An authorized COIII already entered your question into DOC review, so it can't be changed here\./);
    const [item] = await items(s);
    assert.deepEqual([item.question, (await draftOf(s, draftId)).status], [changed, "SUBMITTED"]);
  });

  it("lets exactly one of a simultaneous Make changes and submission win", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const b = await station(s, s.officer);
    const form = await changesForm(p, draftId);
    const [changes, submitted] = await Promise.all([makeChanges(p, draftId, form), submit(b, consent.id)]);
    const used = await s.db.participantInquiryConsent.findUnique({ where: { id: consent.id } });
    const draft = await draftOf(s, draftId);
    const reviewItems = await items(s);
    if (submitted.status === 200) {
      assert.equal(changes.status, 409);
      assert.deepEqual([used.status, draft.status, reviewItems.length], ["CONSUMED", "SUBMITTED", 1]);
    } else {
      assert.deepEqual([changes.status, submitted.status], [200, 409]);
      assert.deepEqual([used.status, draft.status, reviewItems.length], ["REVOKED", "DRAFT", 0]);
    }
  });

  it("decides after every lock wait: the approval window, the staff session and the workstation grant are judged again at the decision", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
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
    // The hosted DOC rules, composed as src/services.js composes them for the DOC address.
    const staff = createStaffWorkspaces({ db: waiting, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const attempt = (token = b.cookie(DOC_SESSION)) => staff.submit({ token, facilityId: SAGUARO, consentId: consent.id });
    const refusedAs = (kind, pattern) => (error) => error instanceof StaffProblem && error.kind === kind && (!pattern || pattern.test(error.message));

    // The approval window passes while the submission waits.
    setClock(s, +consent.expiresAt - 1000);
    b = await station(s, s.officer);
    let state = await questionState(s);
    hook = () => s.w.advance(2000);
    await assert.rejects(attempt(), refusedAs("changed", /approval expired/));
    assert.equal(await questionState(s), state);

    // A fresh approval for the remaining cases.
    const p2 = await participantAt(s);
    assert.equal((await approve(p2, draftId)).status, 200);
    consent = await openConsent(s, draftId);

    // The staff session's 15-minute idle limit passes while it waits: refused, and the session is ended.
    b = await station(s, s.officer);
    state = await questionState(s);
    hook = () => s.w.advance(16 * MINUTE);
    const token = b.cookie(DOC_SESSION);
    await assert.rejects(attempt(token), refusedAs("session"));
    assert.equal(await s.db.professionalSession.count({ where: { accountId: s.officerId } }), 0, "the session that no longer verified was ended");
    assert.equal(await questionState(s), state);

    // The workstation grant ends while it waits (labeled fixture: the grant is set to end one second from now).
    b = await station(s, s.officer);
    await s.db.workstationGrant.updateMany({ data: { expiresAt: new Date(+s.w.now() + 1000) } });
    state = await questionState(s);
    hook = () => s.w.advance(2000);
    await assert.rejects(attempt(), refusedAs("session"));
    assert.equal(await questionState(s), state);

    // Control: a wait that ends inside every limit submits, stamped with the reading taken after the wait.
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    hook = () => s.w.advance(5 * MINUTE);
    const result = await attempt();
    assert.equal(+result.submittedAt, waitedUntil);
    const [item] = await items(s);
    assert.deepEqual([+item.submittedAt, +item.reviewDueAt], [waitedUntil, +reviewDueAt(new Date(waitedUntil))]);
  });

  it("holds the rules in the database: locked approved text, one open approval, the exact window, single consumption and an unchangeable submitted version", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const consent = await openConsent(s, draftId);
    const draft = await draftOf(s, draftId);
    const now = s.w.now();
    const valid = { draftId, accountId: A, programLocationId: CANYON, draftRevision: draft.revision, topic: draft.topic, contentDigest: consent.contentDigest, approvedAt: now, expiresAt: new Date(+now + CONSENT_WINDOW_MS) };

    // An approved question's text and topic never change, and it cannot be discarded.
    await assert.rejects(s.db.participantInquiryDraft.update({ where: { id: draftId }, data: { question: "Rewritten", revision: draft.revision + 1 } }), /approved question is locked/);
    await assert.rejects(s.db.participantInquiryDraft.update({ where: { id: draftId }, data: { status: "DISCARDED", discardedAt: now, revision: draft.revision + 1 } }), /status change is not allowed/);
    // One open approval per question; the window is exactly 24 hours; it must match the approved revision and owner.
    await assert.rejects(s.db.participantInquiryConsent.create({ data: valid }), (error) => error.code === "P2002");
    await s.db.participantInquiryConsent.update({ where: { id: consent.id }, data: { status: "REVOKED", endedAt: now } });
    await assert.rejects(s.db.participantInquiryConsent.create({ data: { ...valid, expiresAt: new Date(+now + CONSENT_WINDOW_MS + 1) } }), /window_check/);
    await assert.rejects(s.db.participantInquiryConsent.create({ data: { ...valid, draftRevision: draft.revision - 1 } }), /must match the participant's approved draft revision/);
    await assert.rejects(s.db.participantInquiryConsent.create({ data: { ...valid, accountId: B } }), /must match the participant's approved draft revision/);
    await assert.rejects(s.db.participantInquiryConsent.create({ data: { ...valid, topic: "COSTS" } }), /must match the participant's approved draft revision/);
    await assert.rejects(s.db.participantInquiryConsent.update({ where: { id: consent.id }, data: { topic: "COSTS" } }), /never changes/);
    // An ended approval never reopens; its facts never change; it is never deleted here.
    await assert.rejects(s.db.participantInquiryConsent.update({ where: { id: consent.id }, data: { status: "APPROVED", endedAt: null } }), /ended consent never changes/);
    await assert.rejects(s.db.participantInquiryConsent.delete({ where: { id: consent.id } }), /not deleted here/);
    const open = await s.db.participantInquiryConsent.create({ data: valid });
    await assert.rejects(s.db.participantInquiryConsent.update({ where: { id: open.id }, data: { expiresAt: new Date(+open.expiresAt + HOUR) } }), /never changes/);
    // Consumption must fall strictly inside the window; a review item needs a consumed approval for the exact version.
    await assert.rejects(s.db.participantInquiryConsent.update({ where: { id: open.id }, data: { status: "CONSUMED", endedAt: open.expiresAt } }), /consumed_check/);
    const item = { consentId: open.id, draftId, accountId: A, programLocationId: CANYON, topic: draft.topic, question: draft.question, submittedById: s.officerId, submittedFacilityId: SAGUARO, submittedAt: now, reviewDueAt: reviewDueAt(now) };
    await assert.rejects(s.db.inquiryReviewItem.create({ data: item }), /consumed inside the window/);

    // Through the real path, then: the submitted version, the question row and the approval are fixed.
    const b = await station(s, s.officer);
    assert.equal((await submit(b, open.id)).status, 200);
    const [submitted] = await items(s);
    await assert.rejects(s.db.inquiryReviewItem.update({ where: { id: submitted.id }, data: { reviewDueAt: new Date(+submitted.reviewDueAt + HOUR) } }), /never change/);
    await assert.rejects(s.db.inquiryReviewItem.delete({ where: { id: submitted.id } }), /never change/);
    await assert.rejects(s.db.inquiryReviewItem.create({ data: { ...item, submittedAt: s.w.now() } }), (error) => error.code === "P2002" || /consumed inside the window/.test(error.message));
    const final = await draftOf(s, draftId);
    await assert.rejects(s.db.participantInquiryDraft.update({ where: { id: draftId }, data: { status: "DRAFT", revision: final.revision + 1 } }), /submitted question never changes/);
  });

  it("never shows a later private draft on a revoked or replaced approval's staff page: topic A approved, revoked, private topic B saved, old page reopened", async (t) => {
    const s = await scene(t);
    let p = await participantAt(s);
    const draftId = await saveDraft(s, p, { topic: "EMPLOYMENT" });
    assert.equal((await approve(p, draftId)).status, 200);
    const approvalA = await openConsent(s, draftId);
    const b = await station(s, s.officer);
    const oldPage = await b.get(submissionPath(approvalA.id));
    assert.match(text(oldPage.html), /Topic Employment rules/, "while open, the approved topic is shown");
    const csrf = fieldIn(oldPage.html, submissionPath(approvalA.id) + "/submit");

    // Make changes, then save a private draft with topic B and new text. Nothing about it is approved.
    assert.equal((await makeChanges(p, draftId)).status, 200);
    const privateText = "Private second thoughts about costs " + randomBytes(5).toString("hex") + " (fictional)";
    const edit = await p.get("/participant/questions/" + draftId);
    const action = "/participant/questions/" + draftId;
    assert.equal((await p.post(action, { csrf: fieldIn(edit.html, action), revision: fieldIn(edit.html, action, "revision"), topic: "COSTS", question: privateText })).status, 200);
    assert.equal((await draftOf(s, draftId)).topic, "COSTS");

    const privateWords = ["Costs and payment", privateText, MARKER];
    const showsNothingPrivate = (html, label) => { for (const words of privateWords) assert.ok(!html.includes(words), label + ": " + words); };
    // Reopening the old staff page: closed status from the approval's own metadata only.
    const reopened = await b.get(submissionPath(approvalA.id));
    assert.equal(reopened.status, 200);
    const reopenedText = text(reopened.html);
    assert.match(reopenedText, /The participant chose Make changes, so this approval can no longer be used\. Nothing was submitted\./);
    assert.match(reopenedText, /Fictional Participant A · DOC 000417A .* Canyon Path Residence/);
    showsNothingPrivate(reopened.html, "reopened page");
    assert.ok(!reopenedText.includes("Employment rules"), "a revoked approval's page no longer shows even its approved topic");
    assert.ok(!reopened.html.includes("/submit\""), "no submit form");
    // Submitting from the old page: refused, and the refusal page shows nothing private either.
    const refused = await b.post(submissionPath(approvalA.id) + "/submit", { csrf });
    assert.equal(refused.status, 409);
    showsNothingPrivate(refused.html, "refusal page");
    showsNothingPrivate((await b.get("/staff/queue/" + SAGUARO)).html, "queue");

    // Approval B, then expiry and a fresh approval: the replaced approval's page also stays closed and private-free.
    p = await participantAt(s);
    assert.equal((await approve(p, draftId)).status, 200);
    const approvalB = await openConsent(s, draftId);
    assert.equal(approvalB.topic, "COSTS");
    setClock(s, approvalB.expiresAt);
    p = await participantAt(s);
    assert.equal((await approve(p, draftId)).status, 200);
    const b2 = await station(s, s.officer);
    const replaced = await b2.get(submissionPath(approvalB.id));
    assert.match(text(replaced.html), /This approval expired and is no longer in use\. Nothing was submitted\./);
    assert.ok(!replaced.html.includes("Costs and payment") && !replaced.html.includes(privateText));
    for (const old of [approvalA.id]) showsNothingPrivate((await b2.get(submissionPath(old))).html, "revoked page later");
  });

  it("binds Make changes to the approval the page showed: a stale tab for approval A cannot revoke approval B, while the current tab reopens B", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const approvalA = await openConsent(s, draftId);
    const staleTab = await changesForm(p, draftId);
    assert.equal(staleTab.consent, approvalA.id);
    // Another tab: Make changes on A, then approve again (B).
    assert.equal((await makeChanges(p, draftId)).status, 200);
    assert.equal((await approve(p, draftId)).status, 200);
    const approvalB = await openConsent(s, draftId);
    assert.notEqual(approvalB.id, approvalA.id);
    const before = await questionState(s);

    // The stale tab is refused under lock and explained; B stays approved and the question stays locked.
    const stale = await makeChanges(p, draftId, staleTab);
    assert.equal(stale.status, 409);
    assert.match(text(stale.html), /This question was approved again on another page, so nothing was changed\. Your current approval is shown below\./);
    assert.equal(await questionState(s), before);
    assert.deepEqual([(await openConsent(s, draftId)).id, (await draftOf(s, draftId)).status], [approvalB.id, "APPROVED"]);
    // A form naming B with A's token, or with no approval, is not verified.
    assert.equal((await makeChanges(p, draftId, { csrf: staleTab.csrf, consent: approvalB.id })).status, 403);
    assert.equal((await makeChanges(p, draftId, { csrf: staleTab.csrf })).status, 403);
    assert.equal(await questionState(s), before);

    // The current tab still reopens B for editing.
    const current = await changesForm(p, draftId);
    assert.equal(current.consent, approvalB.id);
    const reopened = await makeChanges(p, draftId, current);
    assert.equal(reopened.status, 200);
    assert.match(text(reopened.html), /Your approval was withdrawn\./);
    const revokedB = await s.db.participantInquiryConsent.findUnique({ where: { id: approvalB.id } });
    assert.deepEqual([revokedB.status, (await draftOf(s, draftId)).status], ["REVOKED", "DRAFT"]);
  });

  it("decides participant approval after every lock: expiry during the last lock wait, or on a retry, changes no consent, draft or session activity", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    const token = p.cookie(PARTICIPANT_SESSION);
    const tokenHash = tokenDigest(token);
    const waiting = waitingClient(s.db);
    let catalogShift = 0;
    // The participant store on the waiting client, with the fixture clocks it reads at its decision.
    const store = createDatabaseInquiryStore(async () => waiting.client);
    const clock = { now: () => s.w.now(), catalogNow: () => new Date(+s.w.now() + catalogShift) };
    const attempt = () => store.approve({ tokenHash, accountId: A, draftId, revision: 1, clock });
    const lastLock = "FROM participant_capabilities AS capability";
    const snapshot = async () => JSON.stringify([
      await s.db.participantInquiryDraft.findUnique({ where: { id: draftId } }),
      await s.db.participantInquiryConsent.findMany({ orderBy: { id: "asc" } }),
      (await s.db.participantSession.findUnique({ where: { tokenHash } })).lastActivityAt,
    ]);
    // Keeps the participant session fresh between cases without changing anything else.
    const refresh = async () => { await s.db.participantSession.update({ where: { tokenHash }, data: { lastActivityAt: s.w.now() } }); };

    // The session's 5-minute idle limit passes during the last lock wait.
    let before = await snapshot();
    waiting.arm(lastLock, () => s.w.advance(6 * MINUTE));
    assert.equal((await attempt()).status, "session");
    assert.ok(waiting.fired(), "the wait happened at the last lock");
    assert.equal(await snapshot(), before);

    // The listing passes day 60 during the wait (the fixtures were last confirmed Nov 19, 2026 at 17:00 UTC).
    await refresh();
    before = await snapshot();
    waiting.arm(lastLock, () => { catalogShift = Date.parse("2027-01-18T17:00:00.000Z") - +s.w.now(); });
    assert.equal((await attempt()).status, "unavailable");
    assert.equal(await snapshot(), before);
    catalogShift = 0;

    // The program's last verified representative's authority ends during the wait (labeled fixture dates).
    const canyonScope = { OR: [{ organizationId: ids.organizations.canyon }, { programId: ids.programs.canyon }] };
    await s.db.accessAssignment.updateMany({ where: canyonScope, data: { effectiveUntil: new Date(+s.w.now() + 1000) } });
    before = await snapshot();
    waiting.arm(lastLock, () => s.w.advance(2000));
    const unrepresented = await attempt();
    assert.deepEqual([unrepresented.status, unrepresented.reason], ["program", "no-representative"]);
    assert.equal(await snapshot(), before);
    await s.db.accessAssignment.updateMany({ where: canyonScope, data: { effectiveUntil: null } });

    // A serialization failure after the decision, with the session expiring meanwhile: the retry decides again.
    await refresh();
    before = await snapshot();
    waiting.arm("UPDATE participant_sessions SET last_activity_at", () => {
      s.w.advance(6 * MINUTE);
      throw Object.assign(new Error("Simulated serialization failure (labeled test)"), { code: "P2034" });
    });
    assert.equal((await attempt()).status, "session");
    assert.equal(await snapshot(), before, "the first attempt's writes were rolled back and the retry wrote nothing");

    // Control: a wait inside every limit approves, stamped with the reading taken after the wait.
    await refresh();
    const waitedUntil = +s.w.now() + 2 * MINUTE;
    waiting.arm(lastLock, () => s.w.advance(2 * MINUTE));
    const approved = await attempt();
    assert.equal(approved.status, "approved");
    const consent = await openConsent(s, draftId);
    assert.deepEqual([+consent.approvedAt, +consent.expiresAt], [waitedUntil, waitedUntil + CONSENT_WINDOW_MS]);
    assert.equal(+(await s.db.participantSession.findUnique({ where: { tokenHash } })).lastActivityAt, waitedUntil);
  });

  it("keeps a concurrent private edit out of the staff service: a revocation and private save between the staff reads never reach it, and the old approval can't be submitted", async (t) => {
    const s = await scene(t);
    const p = await participantAt(s);
    const draftId = await saveDraft(s, p);
    assert.equal((await approve(p, draftId)).status, 200);
    const approval = await openConsent(s, draftId);
    let b = await station(s, s.officer);
    const privateText = "Private edit saved mid-read " + randomBytes(5).toString("hex") + " (fictional)";

    // Labeled test wrapper around the staff service's database: it records every result the service receives from the
    // question table, and can run a hook right after the service reads the approval row, or just before a chosen raw
    // query. The hook writes, inside the staff transaction, exactly what the participant's committed Make changes and
    // private save would leave behind (a stand-in for a concurrent commit visible under Read Committed; PGlite has one
    // connection, so a real second transaction cannot interleave here).
    const draftResults = [];
    let afterConsentRead = null;
    let beforeRaw = null;
    const recordDraft = (delegate) => new Proxy(delegate, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (typeof value !== "function") return value;
        return async (...args) => { const result = await value.apply(target, args); draftResults.push(JSON.stringify(result ?? null)); return result; };
      },
    });
    const wrapTx = (tx) => new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (prop === "participantInquiryDraft") return recordDraft(value);
        if (prop === "participantInquiryConsent") {
          return new Proxy(value, { get(c, key) {
            const fn = Reflect.get(c, key);
            if (key !== "findUnique") return typeof fn === "function" ? fn.bind(c) : fn;
            return async (...args) => { const result = await fn.apply(c, args); if (afterConsentRead) { const run = afterConsentRead; afterConsentRead = null; await run(target); } return result; };
          } });
        }
        if (prop === "$queryRaw") {
          return async (strings, ...values) => {
            if (beforeRaw && strings.join("?").includes(beforeRaw.text)) { const { run } = beforeRaw; beforeRaw = null; await run(target); }
            return value.call(target, strings, ...values);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const watched = new Proxy(s.db, {
      get(target, prop) {
        if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const staff = createStaffWorkspaces({ db: watched, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });
    const leaked = () => draftResults.some((result) => result.includes(privateText) || result.includes(MARKER));
    // What the participant's Make changes and private save leave in the database (revision +1, then +1 for the save).
    const revokeAndEdit = async (tx, { revoke = true } = {}) => {
      if (revoke) await tx.$executeRaw`UPDATE participant_inquiry_consents SET status = 'REVOKED', ended_at = ${s.w.now()} WHERE id = ${approval.id}::uuid`;
      await tx.$executeRaw`UPDATE participant_inquiry_drafts SET status = 'DRAFT', revision = revision + 1 WHERE id = ${draftId}::uuid`;
      await tx.$executeRaw`UPDATE participant_inquiry_drafts SET topic = 'COSTS', question = ${privateText}, revision = revision + 1, last_edited_at = ${s.w.now()} WHERE id = ${draftId}::uuid`;
    };

    // 1. The staff page: the approval is read while still open, then the participant revokes and saves privately before
    // the page checks the version. The page reads no question topic or text at all, so nothing private reaches it.
    afterConsentRead = (tx) => revokeAndEdit(tx);
    const page = await staff.submissionPage(b.cookie(DOC_SESSION), SAGUARO, approval.id);
    assert.equal(afterConsentRead, null, "the edit happened between the page's reads");
    assert.ok(!leaked(), "no draft text or private topic reached the staff service");
    assert.ok(!JSON.stringify(page).includes(privateText) && !JSON.stringify(page).includes("Costs and payment"));
    assert.equal(page.canSubmit, false);
    assert.match(page.problems.join(" "), /The question changed after it was approved/);
    assert.equal((await draftOf(s, draftId)).question, privateText, "the simulated private save is what the database now holds");
    // The old approval cannot be submitted, and the reopened staff page is closed and private-free.
    b = await station(s, s.officer);
    const refused = await submit(b, approval.id);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /The participant chose Make changes, so this approval can no longer be used\. Nothing was submitted\./);
    assert.ok(!refused.html.includes(privateText) && !refused.html.includes("Costs and payment"));
    assert.equal((await items(s)).length, 0);

    // 2. Submission: the question row changes after the approval was read but before the version is fetched (the
    // approval row is left open, the worst case). The exact-revision fetch matches nothing, so the private text is
    // never fetched, the digest is never satisfied, and nothing is submitted.
    const p2 = await participantAt(s);
    const reset = await changesForm(p2, draftId);
    assert.equal(reset.csrf, null, "the question is a draft again");
    const edit = await p2.get("/participant/questions/" + draftId);
    const action = "/participant/questions/" + draftId;
    assert.equal((await p2.post(action, { csrf: fieldIn(edit.html, action), revision: fieldIn(edit.html, action, "revision"), topic: "EMPLOYMENT", question: QUESTION })).status, 200);
    assert.equal((await approve(p2, draftId)).status, 200);
    const second = await openConsent(s, draftId);
    b = await station(s, s.officer);
    draftResults.length = 0;
    beforeRaw = { text: "FROM participant_capabilities AS capability", run: (tx) => revokeAndEdit(tx, { revoke: false }) };
    await assert.rejects(staff.submit({ token: b.cookie(DOC_SESSION), facilityId: SAGUARO, consentId: second.id }),
      (error) => error instanceof StaffProblem && error.kind === "changed" && /The question changed after it was approved/.test(error.message));
    assert.equal(beforeRaw, null, "the edit happened before the version fetch");
    assert.ok(!leaked(), "the submission's version fetch never returned the private text");
    assert.deepEqual([(await items(s)).length, (await s.db.participantInquiryConsent.findUnique({ where: { id: second.id } })).status], [0, "APPROVED"]);
  });
});
