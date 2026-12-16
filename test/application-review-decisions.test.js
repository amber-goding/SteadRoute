// DOC review decisions on participant applications already in the facility queue, through the participant-visible
// outcomes and corrections (PRD sections 3, 6, 11 to 13 and 23; AC05 to AC07; wireframes 11 and 12). Each case uses ONE
// disposable fictional database (PGlite by default). The world is test/application-review-fixture.js: Canyon Path's first
// form (published by a reviewer who didn't write it), Participant A (Saguaro) taking an application through the real
// participant routes, and a Saguaro supervisor and COIII enrolled through the existing local demo workflow, with the
// hosted DOC address serving in-process on 127.0.0.1 in the presenter-authorized workstation browser. Application review
// authority is granted through the real supervisor coverage page.
//
// LABELED TEST FIXTURES: see the fixture file (participant passwords; facility and capability settings; the independence
// policy and a participant's current facility written directly; the explicit fixture clock). On PGlite there is one
// connection, so "simultaneous" requests are serialized by the engine: the row locks, the compare-and-set writes and the
// database constraints are verified, not multi-connection contention. A lock wait is simulated by a labeled client wrapper
// that runs a hook just before a chosen lock query. Nothing connects to a hosted service and nothing is sent to anyone.
// An application includes no documents (scanning and attachments are not built).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { demoDocAccount } from "../src/auth/professional-enrollment.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { applicationStage, STAGE_LABELS } from "../src/participant/application-drafts.js";
import { StaffProblem, createStaffWorkspaces } from "../src/staff/workspaces.js";
import { tableCounts, save } from "./application-drafts-fixture.js";
import { QUESTIONS, addQuestion, assertStatus, openForm, publishForm, questionsOf, saveQuestion, startForm, submitForm } from "./application-forms-fixture.js";
import {
  A, B, CITY, DAY, DOC_SESSION, HOUR, MARKER, MESQUITE, MINUTE, REASON, SAGUARO, accessEvents, approve, authorizeApplicationReview, changesPath,
  colleague, completeDraft, confirmInformation, coiiiAssignment, countChanges, coverageAction, decide, decideToken, draftOf, escapeRe, itemPath, mesquiteTeam,
  participantAt, position, queuedApplication, recordingClient, reviewPath, reviewState, setClock, startCorrection, station, stepPath, submit, scene,
  text, waitingClient,
} from "./application-review-fixture.js";

import { actionToken } from "../src/auth/browser-tokens.js";
import { reviewDueAt } from "../src/inquiries/consent.js";

it("reminds and escalates an application at its business-day boundaries and respects independent review when claiming",async t=>{
  const s = await scene(t);
  const { item } = await queuedApplication(s);
  await authorizeApplicationReview(s,s.officerId);
  const owner = await coiiiAssignment(s,s.officerId);
  const path = "/staff/queue/"+SAGUARO;
  const claim = b => b.post(path+"/handoff/application/"+item.id,{
    csrf:actionToken("handoff-queue-"+SAGUARO+"-application-"+item.id+"-0",b.cookie(DOC_SESSION)),
    owner,revision:"0",reason:"Review coverage",
  });
  const first = await station(s,s.officer);
  assert.doesNotMatch((await first.get(path)).html,/one business day has passed/);
  setClock(s,+reviewDueAt(item.submittedAt,{businessDays:1}));
  const reviewer = await station(s,s.officer);
  assert.match((await reviewer.get(path)).html,/one business day has passed/);
  await s.db.facility.update({where:{id:SAGUARO},data:{independentApplicationReview:true}});
  assert.equal((await claim(reviewer)).status,403);
  await s.db.facility.update({where:{id:SAGUARO},data:{independentApplicationReview:false}});
  assert.equal((await claim(reviewer)).status,200);
  setClock(s,+item.reviewDueAt);
  const sup = await station(s,s.supervisor);
  const coverage = await sup.get("/staff/coverage/"+SAGUARO);
  assert.match(coverage.html,/supervisor follow-up needed/);
  assert.ok(!coverage.html.includes(MARKER));
});

const OUTCOME_CASES = [
  { outcome: "approve", status: "APPROVED_FOR_DELIVERY", label: "Approved for delivery", stage: "Delivered · Awaiting the program's acknowledgment", page: /Delivered · Awaiting the program's acknowledgment[\s\S]*Approval for delivery is not delivery[\s\S]*Delivered to the program on .* The program hasn't acknowledged receipt yet/ },
  { outcome: "return", status: "RETURNED_FOR_CORRECTION", label: "Returned for correction", stage: "Returned for correction", page: /Returned for correction[\s\S]*kept exactly as you approved it/ },
  { outcome: "reject", status: "REJECTED", label: "Rejected", stage: "Not approved in DOC review", page: /Not approved in DOC review/ },
];
const refusedAs = (kind, pattern) => (error) => error instanceof StaffProblem && error.kind === kind && (!pattern || pattern.test(error.message));
const rejects = (promise, pattern = /.+/) => assert.rejects(promise, (error) => pattern.test(String(error.message ?? error)));
const FIRST_LOCK = "FROM accounts AS account JOIN participant_profiles AS profile";
const AUTHORIZATION_LOCK = "FROM application_review_authorizations";
const LAST_LOCK = "FROM facilities AS facility JOIN agencies";
// The hosted DOC rules, composed as src/services.js composes them for the DOC address.
const stafferOn = (s, db) => createStaffWorkspaces({ db, passwordOnlyAccount: demoDocAccount, requireWorkstationGrant: true, clock: () => s.w.now() });

describe("application review helpers (units)", () => {
  it("names each participant-visible stage after a DOC decision, and never calls approval for delivery a delivery", () => {
    const at = new Date("2026-12-01T12:00:00Z");
    const stage = (status, review) => applicationStage({ status, review: { status: review, expiresAt: at }, expiresAt: at, consent: null }, at);
    assert.equal(stage("SUBMITTED", "AWAITING_REVIEW"), "submitted");
    assert.equal(stage("SUBMITTED", "APPROVED_FOR_DELIVERY"), "review-approved");
    assert.equal(stage("SUBMITTED", "REJECTED"), "rejected");
    assert.equal(stage("SUBMITTED", "RETURNED_FOR_CORRECTION"), "returned");
    assert.equal(stage("RETURNED", "RETURNED_FOR_CORRECTION"), "returned");
    assert.match(STAGE_LABELS["review-approved"], /Approved in DOC review/);
    assert.ok(!/deliver(ed)?\b/i.test(STAGE_LABELS["review-approved"]) || /not/i.test(STAGE_LABELS["review-approved"]));
  });
});

describe("DOC review decisions on applications in the facility queue", () => {
  for (const c of OUTCOME_CASES) {
    it(`records "${c.label}" once, after the original consent deadline, with logged access, a delivery only for approval, and the outcome shown to the participant`, async (t) => {
      const s = await scene(t);
      const { p, draftId, consent, item } = await queuedApplication(s);
      const granted = await authorizeApplicationReview(s, s.officerId);
      assert.match(text(granted.html), /can now review participant applications in DOC review at this facility\./);
      const authorization = await s.db.applicationReviewAuthorization.findFirst({ where: { accountId: s.officerId } });
      assert.deepEqual([authorization.grantedById, authorization.revokedAt], [s.supervisorId, null]);
      assert.equal(await s.db.inquiryReviewAuthorization.count(), 0, "application review authority is not question review authority");

      // Long after the original 24-hour consent window: the timely queue entry can still be reviewed.
      setClock(s, +consent.expiresAt + 2 * DAY);
      const b = await station(s, s.officer);
      const queue = await b.get(`/staff/queue/${SAGUARO}`);
      assert.match(queue.html, new RegExp(`href="${itemPath(item.id)}">Open application review`));
      assert.ok(!queue.html.includes(MARKER), "the queue never shows the answers");
      assert.equal((await accessEvents(s)).length, 0, "listing the queue opens nothing");

      // Opening the review shows the exact submitted version and logs one access, without content.
      const page = await b.get(itemPath(item.id));
      assert.equal(page.status, 200);
      const pageText = text(page.html);
      for (const expected of ["Review a participant application", "Canyon Path Residence", "Application form version 1", "None. This application includes no documents.", CITY,
        "Within a month", "Assisted review permitted.", "That was you", "Opening, claiming and staff changes don't restart this deadline."]) {
        assert.ok(pageText.includes(expected), expected);
      }
      const [opened] = await accessEvents(s);
      assert.deepEqual([opened.actorId, opened.permissionGroup, opened.assignmentId, opened.facilityId, opened.recordType, opened.recordId, opened.action, +opened.occurredAt],
        [s.officerId, "COIII", await coiiiAssignment(s, s.officerId), SAGUARO, "APPLICATION_REVIEW_ITEM", item.id, "OPENED_FOR_REVIEW", +s.w.now()]);
      assert.ok(!JSON.stringify(opened).includes(MARKER), "the access log holds no content");

      // The decision.
      const before = await tableCounts(s.db);
      const draftBefore = await draftOf(s, draftId);
      const consentBefore = await s.db.participantApplicationConsent.findUnique({ where: { id: consent.id } });
      const answersBefore = await s.db.participantApplicationAnswer.findMany({ where: { draftId }, orderBy: { id: "asc" } });
      const decidedAt = s.w.now();
      const done = await decide(b, item.id, { outcome: c.outcome });
      assert.equal(done.status, 200, text(done.html).slice(0, 400));
      assert.match(text(done.html), new RegExp(`Decision recorded for Fictional Participant A's application: ${c.label}, at .* The participant can see the outcome and your reason\\.`));
      // Approval for delivery is distinct from delivery: the notice says what really happened. Return and rejection send nothing.
      assert.match(text(done.html), c.status === "APPROVED_FOR_DELIVERY" ? /It was delivered to the program's inbox at .* The program has not acknowledged it yet\./ : /nothing has been sent to the program\./i);
      // Exactly one decision row. An approval also creates its one delivery, one attempt and the program's inbox snapshot (the
      // delivery's own tests are in test/provider-delivery.test.js); no other kind of change, and no new draft.
      assert.deepEqual(countChanges(before, await tableCounts(s.db)), c.status === "APPROVED_FOR_DELIVERY" ? { application_review_decisions: 1, ...{ provider_delivery_attempts: 1, provider_deliveries: 1, provider_inbox_items: 1 } } : { application_review_decisions: 1 });
      const decision = await s.db.applicationReviewDecision.findUnique({ where: { reviewItemId: item.id } });
      assert.deepEqual([decision.outcome, decision.reason, decision.reviewerId, decision.reviewerAssignmentId, decision.reviewAuthorizationId, decision.facilityId,
        decision.independentReviewRequired, decision.reviewerSubmitted, +decision.decidedAt],
        [c.status, REASON, s.officerId, await coiiiAssignment(s, s.officerId), authorization.id, SAGUARO, false, true, +decidedAt]);
      const after = await s.db.applicationReviewItem.findUnique({ where: { id: item.id } });
      assert.deepEqual({ ...after, status: "-" }, { ...item, status: "-" }, "the submitted version, attribution and review clock are unchanged");
      assert.equal(after.status, c.status);
      const draftAfter = await draftOf(s, draftId);
      if (c.status === "RETURNED_FOR_CORRECTION") {
        assert.deepEqual([draftAfter.status, draftAfter.revision], ["RETURNED", draftBefore.revision + 1]);
        assert.deepEqual({ ...draftAfter, status: "-", revision: 0 }, { ...draftBefore, status: "-", revision: 0 }, "the submitted information is untouched");
      } else {
        assert.deepEqual(draftAfter, draftBefore, "the participant's application row is untouched");
      }
      assert.deepEqual(await s.db.participantApplicationConsent.findUnique({ where: { id: consent.id } }), consentBefore, "the consumed consent is untouched");
      assert.equal(consentBefore.status, "CONSUMED");
      assert.deepEqual(await s.db.participantApplicationAnswer.findMany({ where: { draftId }, orderBy: { id: "asc" } }), answersBefore, "the answers are never rewritten");

      // The queue moves it to recently decided; reopening shows the record with no form; a second decision is refused.
      assert.match(text(done.html), /No applications are awaiting DOC review\./);
      assert.match(text(done.html), new RegExp(`Recently decided applications Fictional Participant A · DOC 000417A ${c.label} .* by Fictional Application Review Officer`));
      const reopened = await b.get(itemPath(item.id));
      assert.match(text(reopened.html), new RegExp(`Review decision Outcome ${c.label} Reason ${escapeRe(REASON)} Reviewer Fictional Application Review Officer`));
      assert.ok(!reopened.html.includes("/decide\""), "no decision form");
      assert.equal((await accessEvents(s)).length, 2, "each opening is logged");
      const state = await reviewState(s);
      const again = await decide(b, item.id, { outcome: "reject" });
      assert.equal(again.status, 409);
      assert.match(text(again.html), /Your decision was not recorded/);
      assert.equal(await reviewState(s), state);

      // The participant sees the outcome and the reason; the reviewer's identity and any delivery are not shown.
      const participant = await participantAt(s); // the earlier session ended while the clock moved on
      const workspace = text((await participant.get("/participant")).html);
      assert.ok(workspace.includes(c.stage), c.stage);
      assert.ok(workspace.includes(REASON), "the reason is shown in the workspace");
      const own = await participant.get(reviewPath(draftId));
      assert.equal(own.status, 200);
      const ownText = text(own.html);
      assert.match(ownText, c.page);
      assert.ok(ownText.includes(REASON) && ownText.includes(CITY));
      assert.ok(!ownText.includes("Fictional Application Review Officer"), "the participant isn't shown the reviewer's identity");
      assert.ok(!own.html.includes(`href="${changesPath(draftId)}"`) && !own.html.includes(">Approve this version<"), "no change or approval controls on a reviewed application");
    });
  }

  it("returns an application for correction; a correction is a new draft needing fresh confirmation, approval, COIII submission and review, with the earlier version and decision kept", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const first = await queuedApplication(s);
    setClock(s, +s.w.now() + 3 * HOUR);
    const b = await station(s, s.officer);
    assert.equal((await b.get(itemPath(first.item.id))).status, 200);
    assert.equal((await decide(b, first.item.id, { outcome: "return" })).status, 200);
    const returnedDraft = await draftOf(s, first.draftId);
    assert.equal(returnedDraft.status, "RETURNED");
    const kept = await reviewState(s);
    const p = await participantAt(s); // the first session ended while the clock moved on

    // The returned version can't be re-submitted, re-approved or changed: the old approval is spent and the version is final.
    const stale = await submit(b, first.consent.id);
    assert.ok([404, 409, 403].includes(stale.status), `stale submission status ${stale.status}`);
    const own = await p.get(reviewPath(first.draftId));
    assert.match(text(own.html), /Returned for correction[\s\S]*Reason:/);
    assert.match(own.html, /Start a correction<\/button>/);
    assert.ok([403, 404, 409].includes((await approve(p, first.draftId, { review: own })).status));
    assert.ok([403, 404, 409].includes((await save(s, p, first.draftId, { 1: "Yuma" }).catch(() => ({ status: 409 }))).status));
    assert.equal(await reviewState(s), kept, "every refused request left the returned version exactly as it was");

    // A forged token starts nothing.
    assert.equal((await startCorrection(p, first.draftId, "forged")).status, 403);
    assert.equal(await s.db.participantApplicationDraft.count({ where: { correctsDraftId: { not: null } } }), 0);

    // Start the correction: a NEW draft with copies of the answers and information, unconfirmed and unapproved.
    const started = await startCorrection(p, first.draftId);
    assert.ok([200, 303].includes(started.status), text(started.html).slice(0, 400));
    const correction = await s.db.participantApplicationDraft.findFirst({ where: { correctsDraftId: first.draftId } });
    assert.deepEqual([correction.status, correction.accountId, correction.programLocationId, correction.formVersionId, correction.infoConfirmedRevision],
      ["DRAFT", A.id, returnedDraft.programLocationId, returnedDraft.formVersionId, null]);
    const copy = (rows) => rows.map((r) => [r.questionId, r.answerText, r.answerNumber]);
    assert.deepEqual(copy(await s.db.participantApplicationAnswer.findMany({ where: { draftId: correction.id }, orderBy: { questionId: "asc" } })),
      copy(await s.db.participantApplicationAnswer.findMany({ where: { draftId: first.draftId }, orderBy: { questionId: "asc" } })));
    assert.deepEqual(await draftOf(s, first.draftId), returnedDraft, "the returned version is untouched by starting a correction");
    // Once only: the same request again opens the existing correction.
    const again = await startCorrection(p, first.draftId);
    assert.equal(again.status, 303);
    assert.ok(again.location.endsWith(`/participant/applications/${correction.id}`));
    assert.equal(await s.db.participantApplicationDraft.count({ where: { correctsDraftId: first.draftId } }), 1);

    // Approval needs the information confirmed again; nothing is approved until then.
    const notYet = await approve(p, correction.id);
    assert.ok(notYet.status >= 400 && notYet.status < 500, `unconfirmed correction approval status ${notYet.status}`);
    assert.equal(await s.db.participantApplicationConsent.count({ where: { draftId: correction.id } }), 0);
    assert.equal((await save(s, p, correction.id, { 1: `Needles ${MARKER}` })).status, 200);
    assert.equal((await confirmInformation(p, correction.id)).status, 200);
    assert.ok(text((await p.get(`/participant/applications/${correction.id}`)).html).includes("This is a correction"));
    setClock(s, +s.w.now() + 2 * DAY);
    const second = await queuedApplication(s, { p: await participantAt(s), draftId: correction.id });
    assert.notEqual(second.consent.id, first.consent.id, "a fresh approval, never the spent one");
    assert.notEqual(second.consent.contentDigest, first.consent.contentDigest, "the corrected content is what was approved");
    assert.deepEqual([second.consent.status, second.item.draftId === correction.id, second.item.id === first.item.id], ["CONSUMED", true, false]);
    assert.ok(+second.item.submittedAt > +first.item.submittedAt && +second.item.reviewDueAt > +first.item.reviewDueAt, "a new review interval starts at the new queue entry");
    assert.equal(+(await s.db.applicationReviewItem.findUnique({ where: { id: first.item.id } })).reviewDueAt, +first.item.reviewDueAt, "the earlier deadline is kept");

    // The reviewer sees a corrected version with the earlier reason, and approves it for delivery.
    const b2 = await station(s, s.officer);
    assert.match(text((await b2.get(`/staff/queue/${SAGUARO}`)).html), /Awaiting DOC review Unassigned · Corrected version/);
    const reviewerPage = text((await b2.get(itemPath(second.item.id))).html);
    assert.ok(reviewerPage.includes(`Needles ${MARKER}`) && !reviewerPage.includes(CITY), "the reviewer reads the corrected answers");
    assert.match(reviewerPage, /This is a corrected version\. The earlier version was returned for correction on .* Reason given: Fictional reason/);
    assert.equal((await decide(b2, second.item.id, { outcome: "approve", reason: "Fictional reason: the corrected answers are complete." })).status, 200);

    // The participant sees the approval for delivery (not delivery) and both versions with their decisions.
    const pFinal = await participantAt(s);
    const final = text((await pFinal.get(reviewPath(correction.id))).html);
    assert.match(final, /Approval for delivery is not delivery[\s\S]*Delivered to the program on .* The program hasn't acknowledged receipt yet\./);
    assert.match(final, /Earlier versions[\s\S]*Returned for correction/);
    const oldPage = text((await pFinal.get(reviewPath(first.draftId))).html);
    assert.match(oldPage, /Returned for correction[\s\S]*Open your correction/);
    assert.ok(oldPage.includes(CITY) && !oldPage.includes(`Needles ${MARKER}`), "the earlier version still shows exactly what was approved then");
    assert.equal(await s.db.applicationReviewDecision.count(), 2);
    assert.equal((await s.db.applicationReviewDecision.findUnique({ where: { reviewItemId: first.item.id } })).reason, REASON, "the first decision is kept");
  });

  it("isolates every direct request: no application authority (including question-review and delegation authority), other facilities, supervisors, unknown IDs, forged tokens and other participants", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await queuedApplication(s);
    const mesquite = await mesquiteTeam(s);
    const state = await reviewState(s);
    const probe = async (b, path = itemPath(item.id), facility = SAGUARO) => ({ get: await b.get(path), post: await decide(b, item.id, {}, facility) });
    const closed = (r) => { assert.equal(r.get.status, 403); assert.equal(r.post.status, 403); assert.ok(!r.get.html.includes(CITY) && !r.get.html.includes(MARKER)); };

    // A COIII without the authority, one with the permission-management delegation, one with QUESTION review authority only.
    closed(await probe(await station(s, s.officer)));
    const officerAssignment = await coiiiAssignment(s, s.officerId);
    assert.equal((await coverageAction(s, "delegate", officerAssignment, "Fictional: permission management.")).status, 200);
    closed(await probe(await station(s, s.officer)));
    assert.equal((await coverageAction(s, "authorize-review", officerAssignment, "Fictional: question review authority only.")).status, 200);
    closed(await probe(await station(s, s.officer)));
    assert.equal(await s.db.applicationReviewAuthorization.count(), 0);
    const queueText = text((await (await station(s, s.officer)).get(`/staff/queue/${SAGUARO}`)).html);
    assert.match(queueText, /Opening an application for review needs application review authority from a facility supervisor\./);

    // Supervisors, and a COIII of another facility who holds their own authority.
    closed(await probe(await station(s, s.supervisor)));
    await authorizeApplicationReview(s, mesquite.officerId, { supervisor: mesquite.supervisor, facility: MESQUITE });
    const foreign = await station(s, mesquite.officer);
    closed(await probe(foreign));
    assert.equal((await foreign.get(itemPath(item.id, MESQUITE))).status, 403);
    assert.ok(!text((await foreign.get(`/staff/queue/${MESQUITE}`)).html).includes("DOC 000417A"), "another facility's queue shows no Saguaro participant");

    // Supervisors can't grant across facilities or on their own assignment.
    assert.equal((await coverageAction(s, "authorize-application-review", await coiiiAssignment(s, mesquite.officerId, MESQUITE))).status, 403);
    const selfRow = await s.db.accessAssignment.findFirst({ where: { accountId: s.supervisorId, facilityId: SAGUARO, permissionGroup: "SUPERVISOR" } });
    assert.equal((await coverageAction(s, "authorize-application-review", selfRow.id)).status, 403);

    // Unknown and malformed IDs, and another record's ID in the item position.
    await authorizeApplicationReview(s, s.officerId);
    const b = await station(s, s.officer);
    const consentId = (await s.db.participantApplicationConsent.findFirst()).id;
    for (const path of [itemPath("00000000-0000-4000-8000-000000000000"), itemPath("not-an-id"), itemPath(draftId), itemPath(consentId)]) assert.equal((await b.get(path)).status, 403, path);
    // A forged token, and one made for another action, refuse the decision before anything is read.
    assert.equal((await b.post(`${itemPath(item.id)}/decide`, { csrf: "forged", outcome: "return", reason: REASON, confirm: "yes" })).status, 403);
    const wrong = await b.post(`${itemPath(item.id)}/decide`, { csrf: decideToken(b, "other-id"), outcome: "return", reason: REASON, confirm: "yes" });
    assert.equal(wrong.status, 403);
    // A participant's own browser holds no staff session.
    const participant = await participantAt(s);
    assert.notEqual((await participant.get(itemPath(item.id))).status, 200);
    assert.equal((await accessEvents(s)).length, 0, "nothing was opened, so nothing was logged");
    assert.equal(await reviewState(s), state, "every refused request changed nothing");
    assert.equal((await b.get(itemPath(item.id))).status, 200, "control: the authorized reviewer opens it");
    assert.equal((await accessEvents(s)).length, 1);
  });

  it("loses application review authority at once: revocation and a transfer refuse the read and the decision; the receiving facility's reviewer decides with the original deadline", async (t) => {
    const s = await scene(t);
    const { item } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    const assignment = await coiiiAssignment(s, s.officerId);
    const state = await reviewState(s);

    assert.equal((await coverageAction(s, "revoke-application-review", assignment, "Fictional: review duties moved.")).status, 200);
    let b = await station(s, s.officer);
    assert.equal((await b.get(itemPath(item.id))).status, 403);
    assert.equal((await decide(b, item.id)).status, 403);
    assert.match(text((await (await station(s, s.supervisor)).get(`/staff/coverage/${SAGUARO}`)).html), /Revoked by Fictional Application Review Supervisor[\s\S]*Fictional: review duties moved\./);
    assert.equal(await reviewState(s), state);

    // The assignment ends (a labeled fixture): refused even with the authority restored.
    await authorizeApplicationReview(s, s.officerId);
    await s.db.accessAssignment.update({ where: { id: assignment }, data: { effectiveUntil: new Date(+s.w.now() - MINUTE) } });
    b = await station(s, s.officer).catch(() => null);
    if (b) assert.notEqual((await b.get(itemPath(item.id))).status, 200);
    await s.db.accessAssignment.update({ where: { id: assignment }, data: { effectiveUntil: null } });

    // The participant transfers to Mesquite (labeled fixture): Saguaro is refused; Mesquite's authorized reviewer decides.
    const mesquite = await mesquiteTeam(s);
    await authorizeApplicationReview(s, mesquite.officerId, { supervisor: mesquite.supervisor, facility: MESQUITE });
    await s.db.participantProfile.update({ where: { id: A.profile }, data: { currentFacilityId: MESQUITE } });
    b = await station(s, s.officer);
    assert.equal((await b.get(itemPath(item.id))).status, 403);
    assert.equal((await decide(b, item.id)).status, 403);
    assert.ok(!text((await b.get(`/staff/queue/${SAGUARO}`)).html).includes("DOC 000417A"), "the old facility's routine access ends");
    const m = await station(s, mesquite.officer);
    assert.match(text((await m.get(`/staff/queue/${MESQUITE}`)).html), /Fictional Participant A · DOC 000417A Awaiting DOC review/);
    assert.equal((await m.get(itemPath(item.id, MESQUITE))).status, 200);
    const done = await decide(m, item.id, { outcome: "approve" }, MESQUITE);
    assert.equal(done.status, 200, text(done.html).slice(0, 300));
    const decision = await s.db.applicationReviewDecision.findUnique({ where: { reviewItemId: item.id } });
    assert.deepEqual([decision.facilityId, decision.reviewerId, decision.reviewerSubmitted], [MESQUITE, mesquite.officerId, false]);
    const after = await s.db.applicationReviewItem.findUnique({ where: { id: item.id } });
    assert.deepEqual([+after.reviewDueAt, +after.submittedAt, after.submittedFacilityId], [+item.reviewDueAt, +item.submittedAt, SAGUARO], "the original clock and attribution are kept");
  });

  it("applies the facility's independence policy: the default records the overlap; when required, only a different reviewer reads or decides, and otherwise the item stays pending", async (t) => {
    const s = await scene(t);
    const { item } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentApplicationReview: true } });
    const state = await reviewState(s);

    const b = await station(s, s.officer);
    const barred = await b.get(itemPath(item.id));
    assert.equal(barred.status, 200);
    assert.match(text(barred.html), /independent reviewer/i);
    assert.ok(!barred.html.includes(CITY) && !barred.html.includes("Application form version 1"), "no content");
    assert.ok(!barred.html.includes("/decide\""), "no decision form");
    const blocked = await decide(b, item.id);
    assert.equal(blocked.status, 409);
    assert.equal((await accessEvents(s)).length, 0);
    assert.equal(await reviewState(s), state);
    const queue = text((await b.get(`/staff/queue/${SAGUARO}`)).html);
    assert.match(queue, /This facility requires an independent reviewer, and you entered this application into review\./);
    assert.match(queue, /No eligible application reviewer is available at this facility now, so it stays pending\./);
    assert.equal((await s.db.applicationReviewItem.findUnique({ where: { id: item.id } })).status, "AWAITING_REVIEW", "no auto-decision, no bypass");

    // A different authorized reviewer reads and decides; the policy and the absence of overlap are recorded.
    const other = await colleague(s, "second");
    await authorizeApplicationReview(s, other.accountId);
    assert.ok(!text((await (await station(s, s.officer)).get(`/staff/queue/${SAGUARO}`)).html).includes("stays pending"), "another eligible reviewer exists");
    const o = await station(s, other);
    assert.equal((await o.get(itemPath(item.id))).status, 200);
    assert.equal((await decide(o, item.id, { outcome: "reject" })).status, 200);
    const decision = await s.db.applicationReviewDecision.findUnique({ where: { reviewItemId: item.id } });
    assert.deepEqual([decision.independentReviewRequired, decision.reviewerSubmitted, decision.reviewerId], [true, false, other.accountId]);
  });

  it("lets exactly one of competing decisions win: simultaneous reviewers and repeated clicks record one decision, and the others are told", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await queuedApplication(s);
    const other = await colleague(s, "rival");
    await authorizeApplicationReview(s, s.officerId);
    await authorizeApplicationReview(s, other.accountId);
    const [b1, b2] = [await station(s, s.officer), await station(s, other)];
    const results = await Promise.all([decide(b1, item.id, { outcome: "return" }), decide(b2, item.id, { outcome: "reject" }), decide(b1, item.id, { outcome: "approve" })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal(await s.db.applicationReviewDecision.count(), 1);
    assert.match(text(results.find((r) => r.status === 409).html), /Your decision was not recorded/);
    const decision = await s.db.applicationReviewDecision.findFirst();
    assert.equal((await draftOf(s, draftId)).status, decision.outcome === "RETURNED_FOR_CORRECTION" ? "RETURNED" : "SUBMITTED", "the participant's row follows the one decision");
    assert.equal((await s.db.applicationReviewItem.findUnique({ where: { id: item.id } })).status, decision.outcome);
    const state = await reviewState(s);
    assert.equal((await decide(decision.reviewerId === s.officerId ? b1 : b2, item.id, { outcome: "approve" })).status, 409);
    assert.equal(await reviewState(s), state);
  });

  it("rechecks after every lock wait: revocation, transfer, a newly required independent reviewer and session expiry during the wait record nothing", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    const waiting = waitingClient(s.db);
    const staff = stafferOn(s, waiting.client);
    let b = await station(s, s.officer);
    const attempt = (outcome = "return") => staff.decideApplication({ token: b.cookie(DOC_SESSION), facilityId: SAGUARO, itemId: item.id, outcome, reason: REASON, confirmed: true });
    const state = await reviewState(s);

    waiting.arm(LAST_LOCK, (tx) => tx.$executeRaw`UPDATE participant_profiles SET current_facility_id = ${MESQUITE}::uuid WHERE id = ${A.profile}::uuid`);
    await assert.rejects(attempt(), refusedAs("denied"));
    assert.ok(waiting.fired());
    assert.equal(await reviewState(s), state);
    await s.db.participantProfile.update({ where: { id: A.profile }, data: { currentFacilityId: SAGUARO } });

    waiting.arm(LAST_LOCK, (tx) => tx.$executeRaw`UPDATE facilities SET independent_application_review = true WHERE id = ${SAGUARO}::uuid`);
    await assert.rejects(attempt(), (error) => error instanceof StaffProblem && ["changed", "denied"].includes(error.kind));
    assert.ok(waiting.fired());
    assert.equal(await reviewState(s), state);
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentApplicationReview: false } });

    waiting.arm(AUTHORIZATION_LOCK, (tx) => tx.$executeRaw`
      UPDATE application_review_authorizations SET revoked_at = ${s.w.now()}, revoked_by_id = ${s.supervisorId}::uuid, revocation_reason = 'Fictional: revoked during the wait.'
      WHERE account_id = ${s.officerId}::uuid AND revoked_at IS NULL`);
    await assert.rejects(attempt(), refusedAs("denied"));
    assert.ok(waiting.fired());
    assert.equal(await reviewState(s), state);
    assert.equal(await s.db.applicationReviewAuthorization.count({ where: { accountId: s.officerId, revokedAt: null } }), 1, "the stand-in revocation rolled back with the refused call");

    // The idle limit passes while it waits: refused, and the session is ended.
    b = await station(s, s.officer);
    waiting.arm(LAST_LOCK, () => s.w.advance(16 * MINUTE));
    await assert.rejects(attempt(), refusedAs("session"));
    assert.equal(await reviewState(s), state);
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0, "the session that no longer verified was ended");

    // Control: a wait inside every limit records the decision, stamped with the reading taken after the wait.
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    waiting.arm(LAST_LOCK, () => s.w.advance(5 * MINUTE));
    const result = await attempt("approve");
    assert.equal(+result.decidedAt, waitedUntil);
    assert.equal(+(await s.db.applicationReviewDecision.findUnique({ where: { reviewItemId: item.id } })).decidedAt, waitedUntil);
    assert.equal((await draftOf(s, draftId)).status, "SUBMITTED");
  });

  it("reads the submitted version at one locked reading: a transfer, revocation, policy change, grant revocation or idle expiry before the content read returns no content and logs nothing", async (t) => {
    const s = await scene(t);
    const { item } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    const waiting = waitingClient(s.db);
    const staff = stafferOn(s, waiting.client);
    let b = await station(s, s.officer);
    const open = () => staff.applicationReviewPage(b.cookie(DOC_SESSION), SAGUARO, item.id);
    const noRead = async () => {
      assert.ok(waiting.fired(), "the hook ran");
      assert.equal((await accessEvents(s)).length, 0, "no access event");
    };

    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`UPDATE participant_profiles SET current_facility_id = ${MESQUITE}::uuid WHERE id = ${A.profile}::uuid`);
    await assert.rejects(open(), refusedAs("denied"));
    await noRead();
    await s.db.participantProfile.update({ where: { id: A.profile }, data: { currentFacilityId: SAGUARO } });

    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`
      UPDATE application_review_authorizations SET revoked_at = ${s.w.now()}, revoked_by_id = ${s.supervisorId}::uuid, revocation_reason = 'Fictional: revoked in the gap.'
      WHERE account_id = ${s.officerId}::uuid AND revoked_at IS NULL`);
    await assert.rejects(open(), refusedAs("denied"));
    await noRead();

    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`UPDATE facilities SET independent_application_review = true WHERE id = ${SAGUARO}::uuid`);
    const barred = await open();
    assert.ok(barred.blocked, "the reviewer who entered it into review is told");
    assert.ok(!JSON.stringify(barred).includes(MARKER), "no answers");
    await noRead();
    await s.db.facility.update({ where: { id: SAGUARO }, data: { independentApplicationReview: false } });

    waiting.arm(FIRST_LOCK, (tx) => tx.$executeRaw`DELETE FROM hosted_workstation_grants`);
    await assert.rejects(open(), refusedAs("session"));
    await noRead();

    b = await station(s, s.officer);
    waiting.arm(LAST_LOCK, () => s.w.advance(16 * MINUTE));
    await assert.rejects(open(), refusedAs("session"));
    await noRead();
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(b.cookie(DOC_SESSION)) } }), 0, "the session that no longer verified was ended");

    // Control: a wait inside every limit reads the content and logs one event, stamped with the post-wait reading.
    b = await station(s, s.officer);
    const waitedUntil = +s.w.now() + 5 * MINUTE;
    waiting.arm(LAST_LOCK, () => s.w.advance(5 * MINUTE));
    const page = await open();
    assert.equal(page.item.exact, true);
    assert.ok(page.item.answers.some((a) => a.answer === CITY));
    const logged = await accessEvents(s);
    assert.deepEqual([logged.length, +logged[0].occurredAt, logged[0].recordId], [1, waitedUntil, item.id]);
  });

  it("takes the review locks in a fixed order, the workstation grant before the session, with one lock each", async (t) => {
    const s = await scene(t);
    const { item } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    const recording = recordingClient(s.db);
    const staff = stafferOn(s, recording.client);
    const b = await station(s, s.officer);
    const token = b.cookie(DOC_SESSION);
    const GRANT = "FROM hosted_workstation_grants WHERE token_hash = ? FOR SHARE";
    const SESSION = "FROM professional_sessions WHERE token_hash = ? FOR SHARE";
    const ordered = (log, needles) => {
      const at = needles.map((needle) => position(log, needle));
      assert.ok(at.every((n) => n >= 0) && at.every((n, i) => i === 0 || n > at[i - 1]), `order ${at} for ${needles.join(" | ")}\n${log.join("\n")}`);
    };

    recording.clear();
    await staff.applicationReviewPage(token, SAGUARO, item.id);
    ordered(recording.log, [FIRST_LOCK, AUTHORIZATION_LOCK, LAST_LOCK, GRANT, SESSION]);

    recording.clear();
    await staff.decideApplication({ token, facilityId: SAGUARO, itemId: item.id, outcome: "return", reason: REASON, confirmed: true });
    ordered(recording.log, [FIRST_LOCK, "FROM participant_application_drafts", "FROM application_review_items", AUTHORIZATION_LOCK, LAST_LOCK, GRANT, SESSION]);
    assert.equal(recording.log.filter((sql) => sql.includes(GRANT)).length, 1, "one grant lock");
    assert.equal(recording.log.filter((sql) => sql.includes(SESSION)).length, 1, "one session lock");
  });

  it("needs a reason for every outcome, the confirmation and a real outcome, shows the typed values again, and offers no way to rewrite the participant's answers", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    const b = await station(s, s.officer);
    const state = await reviewState(s);
    for (const outcome of ["approve", "return", "reject"]) {
      const result = await decide(b, item.id, { outcome, reason: "   ", confirm: null });
      assert.equal(result.status, 400, outcome);
      assert.match(text(result.html), /There is a problem with this decision Nothing was recorded\./);
    }
    assert.equal((await decide(b, item.id, { outcome: "delete", reason: "x".repeat(1001) })).status, 400);
    const typed = await decide(b, item.id, { outcome: "return", reason: `Typed ${MARKER}`, confirm: null });
    assert.match(typed.html, new RegExp(`<textarea[^>]*>Typed ${MARKER}</textarea>`));
    assert.match(typed.html, /<option value="return" selected>/);
    assert.equal((await decide(b, item.id, { outcome: "return", reason: "Bad\u0007control" })).status, 400);
    assert.equal(await reviewState(s), state, "a refused decision records nothing");
    const page = await b.get(itemPath(item.id));
    assert.equal((page.html.match(/<input[^>]*type="text"/g) ?? []).length, 0, "no answer inputs");
    assert.ok((await s.db.participantApplicationAnswer.findMany({ where: { draftId } })).some((a) => a.answerText === CITY), "the answers remain as approved");
  });

  it("keeps private drafts out of review: an unsubmitted or approved application can't be opened through any review URL, and no log, queue or error holds content", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const p = await participantAt(s);
    const draftId = await completeDraft(s, p, { city: `Draft ${MARKER}` });
    const b = await station(s, s.officer);
    assert.ok(!(await b.get(`/staff/queue/${SAGUARO}`)).html.includes(MARKER));
    assert.equal((await approve(p, draftId)).status, 200);
    assert.ok(!(await b.get(`/staff/queue/${SAGUARO}`)).html.includes(MARKER), "an approved application's answers appear only after submission and only to a reviewer");
    const consent = await s.db.participantApplicationConsent.findFirst({ where: { draftId } });
    for (const id of [draftId, consent.id]) {
      assert.equal((await b.get(itemPath(id))).status, 403);
      assert.equal((await decide(b, id)).status, 403);
    }
    const submitted = await submit(await station(s, s.officer), consent.id);
    assert.equal(submitted.status, 200);
    assert.ok(!submitted.html.includes(MARKER), "queue after submission shows no answers");
    assert.ok(!(await (await station(s, s.officer)).get(stepPath(consent.id))).html.includes(MARKER));
    const item = await s.db.applicationReviewItem.findUnique({ where: { draftId } });
    const page = await (await station(s, s.officer)).get(itemPath(item.id));
    assert.ok(page.html.includes(`Draft ${MARKER}`) && (await accessEvents(s)).length === 1);
    assert.ok(!JSON.stringify(await accessEvents(s)).includes(MARKER));
    const denied = await (await station(s, s.supervisor)).get(itemPath(item.id));
    assert.equal(denied.status, 403);
    assert.ok(!denied.html.includes(MARKER));
    assert.equal(await s.db.applicationReviewItem.count({ where: { accountId: B.id } }), 0);
  });

  it("holds the rules in the database: one decision, a real reason, current-facility authority, the recorded policy, an unchanged submitted version and an append-only history", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    const authorization = await s.db.applicationReviewAuthorization.findFirst({ where: { accountId: s.officerId } });
    const assignmentId = await coiiiAssignment(s, s.officerId);
    const base = (over = {}) => ({
      reviewItemId: item.id, outcome: "RETURNED_FOR_CORRECTION", reason: "Fictional reason.", reviewerId: s.officerId, reviewerAssignmentId: assignmentId,
      reviewAuthorizationId: authorization.id, facilityId: SAGUARO, independentReviewRequired: false, reviewerSubmitted: true, decidedAt: s.w.now(), ...over,
    });
    const revision = async () => (await draftOf(s, draftId)).revision;

    // A submitted application can't change or be returned without a recorded return decision.
    await rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "RETURNED", revision: (await revision()) + 1 } }));
    await rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { infoDestination: "Elsewhere", revision: (await revision()) + 1 } }));
    await rejects(s.db.participantApplicationAnswer.updateMany({ where: { draftId }, data: { answerText: "Changed" } }));
    // Decision rules.
    for (const reason of ["", " leading", "trailing ", "x".repeat(1001), "bell\u0007"]) await rejects(s.db.applicationReviewDecision.create({ data: base({ reason }) }));
    await rejects(s.db.applicationReviewDecision.create({ data: base({ outcome: "AWAITING_REVIEW" }) }));
    await rejects(s.db.applicationReviewDecision.create({ data: base({ reviewerSubmitted: false }) }));
    await rejects(s.db.applicationReviewDecision.create({ data: base({ independentReviewRequired: true }) }));
    await rejects(s.db.applicationReviewDecision.create({ data: base({ decidedAt: new Date(+item.submittedAt - 1000) }) }));
    await rejects(s.db.applicationReviewDecision.create({ data: base({ facilityId: MESQUITE }) }));
    assert.equal(await s.db.applicationReviewDecision.count(), 0);
    // An item's status never moves without its decision, and its version and clock never change.
    await rejects(s.db.applicationReviewItem.update({ where: { id: item.id }, data: { status: "REJECTED" } }));
    await rejects(s.db.applicationReviewItem.update({ where: { id: item.id }, data: { reviewDueAt: new Date(+item.reviewDueAt + DAY) } }));
    await rejects(s.db.applicationReviewItem.delete({ where: { id: item.id } }));
    // Record one through the application; then the record is immutable and there is no second.
    const b = await station(s, s.officer);
    assert.equal((await decide(b, item.id, { outcome: "approve" })).status, 200);
    const decision = await s.db.applicationReviewDecision.findFirst();
    await rejects(s.db.applicationReviewDecision.create({ data: base({ outcome: "REJECTED" }) }));
    await rejects(s.db.applicationReviewDecision.update({ where: { id: decision.id }, data: { reason: "Changed." } }));
    await rejects(s.db.applicationReviewDecision.delete({ where: { id: decision.id } }));
    await rejects(s.db.applicationReviewItem.update({ where: { id: item.id }, data: { status: "AWAITING_REVIEW" } }));
    await rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "RETURNED", revision: (await revision()) + 1 } }));
    // Authorizations: one open per assignment, never deleted, revoked only by a supervisor, COIII only.
    await rejects(s.db.applicationReviewAuthorization.create({ data: { assignmentId, facilityId: SAGUARO, accountId: s.officerId, grantedById: s.supervisorId, grantedAt: s.w.now(), grantReason: "Again" } }));
    await rejects(s.db.applicationReviewAuthorization.delete({ where: { id: authorization.id } }));
    await rejects(s.db.applicationReviewAuthorization.update({ where: { id: authorization.id }, data: { revokedAt: s.w.now(), revokedById: s.officerId, revocationReason: "Self" } }));
    const supervisorRow = await s.db.accessAssignment.findFirst({ where: { accountId: s.supervisorId, permissionGroup: "SUPERVISOR" } });
    await rejects(s.db.applicationReviewAuthorization.create({ data: { assignmentId: supervisorRow.id, facilityId: SAGUARO, accountId: s.supervisorId, grantedById: s.officerId, grantedAt: s.w.now(), grantReason: "x" } }));
    // Only a RETURNED version can be corrected: this one was approved for delivery.
    const row = await draftOf(s, draftId);
    await rejects(s.db.participantApplicationDraft.create({ data: { accountId: A.id, programLocationId: row.programLocationId, formVersionId: row.formVersionId, revision: 1, createdAt: s.w.now(), lastEditedAt: s.w.now(), correctsDraftId: draftId } }));
  });

  it("holds the return lifecycle in the database: a returned version never changes, and a correction is accepted only for it, once", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    assert.equal((await decide(await station(s, s.officer), item.id, { outcome: "return" })).status, 200);
    const returned = await draftOf(s, draftId);
    await rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "DRAFT", revision: returned.revision + 1 } }));
    await rejects(s.db.participantApplicationDraft.delete({ where: { id: draftId } }));
    const make = (over = {}) => ({ accountId: A.id, programLocationId: returned.programLocationId, formVersionId: returned.formVersionId, revision: 1, createdAt: s.w.now(), lastEditedAt: s.w.now(), correctsDraftId: draftId, ...over });
    await rejects(s.db.participantApplicationDraft.create({ data: make({ accountId: B.id }) }));
    await rejects(s.db.participantApplicationDraft.create({ data: make({ correctsDraftId: "00000000-0000-4000-8000-000000000000" }) }));
    const created = await s.db.participantApplicationDraft.create({ data: make() });
    assert.equal(created.status, "DRAFT");
    await rejects(s.db.participantApplicationDraft.create({ data: make() }));
    await rejects(s.db.participantApplicationDraft.update({ where: { id: created.id }, data: { correctsDraftId: null, revision: 2 } }));
    assert.equal((await s.db.applicationReviewItem.findUnique({ where: { id: item.id } })).status, "RETURNED_FOR_CORRECTION");
    assert.equal(await s.db.applicationReviewDecision.count({ where: { reviewItemId: item.id } }), 1);
  });

  it("refuses a correction when the program published a newer form version, naming why and keeping the returned version", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const { p, item, draftId } = await queuedApplication(s);
    assert.equal((await decide(await station(s, s.officer), item.id, { outcome: "return" })).status, 200);
    assertStatus(await startForm(s.w, s.people.editor), 200, "start version 2");
    const draftV2 = await openForm(s.w);
    const [firstQuestion] = await questionsOf(s.w, draftV2.id);
    assertStatus(await saveQuestion(s.w, s.people.editor, firstQuestion.id, { ...QUESTIONS.text, prompt: "Which town will you work in?" }), 200, "reword");
    assertStatus(await addQuestion(s.w, s.people.editor, { type: "YES_NO_UNSURE", prompt: "Do you have a state ID?" }), 200, "add");
    assertStatus(await submitForm(s.w, s.people.editor), 200, "submit version 2");
    assertStatus(await publishForm(s.w, s.people.reviewer, draftV2.id), 200, "publish version 2");
    const before = await reviewState(s);
    const result = await startCorrection(p, draftId);
    assert.equal(result.status, 409);
    assert.match(text(result.html), /The program published a newer version of its application form\. A correction stays on version 1, and moving it to the newer version isn't available in SteadRoute yet, so no correction was started\./);
    assert.equal(await reviewState(s), before);
  });

  it("keeps an overdue item pending: overdue is shown, nothing is decided or delivered automatically, and a late review still records its decision", async (t) => {
    const s = await scene(t);
    const { item } = await queuedApplication(s);
    await authorizeApplicationReview(s, s.officerId);
    setClock(s, +item.reviewDueAt + 3 * DAY);
    const b = await station(s, s.officer);
    assert.match(text((await b.get(`/staff/queue/${SAGUARO}`)).html), /Awaiting DOC review Unassigned · Past due/);
    assert.equal((await s.db.applicationReviewItem.findUnique({ where: { id: item.id } })).status, "AWAITING_REVIEW");
    assert.match(text((await b.get(itemPath(item.id))).html), /Past due\./);
    const before = await tableCounts(s.db);
    assert.equal((await decide(b, item.id, { outcome: "return" })).status, 200);
    assert.deepEqual(countChanges(before, await tableCounts(s.db)), { application_review_decisions: 1 });
    assert.ok(text((await (await participantAt(s)).get("/participant")).html).includes("Returned for correction"));
  });
});
