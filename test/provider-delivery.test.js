// Provider delivery and the intake inbox (PRD sections 3, 9, 11 to 15, 23 and 24; wireframes 11 to 13). Each case uses ONE
// disposable fictional database (PGlite by default) with the application-review scene: a Saguaro supervisor and COIII, the
// Canyon Path provider team (manager, editor, intake) enrolled through the real flow, the hosted web address
// (participants) and the hosted DOC address (staff). Participants take real routes from a draft to approval, a COIII's
// submission and DOC approval; delivery, holds, retries, withdrawal and the program's inbox are exercised end to end.
// LABELED FIXTURES: participant passwords; facility, program and capability settings written directly (their management
// screens are tested elsewhere); a second program's intake assignment; a temporary database trigger that makes the inbox
// insert fail (a genuine database error, dropped again) to exercise retry and failure; the explicit fixture clock.
// On PGlite there is one connection, so "simultaneous" calls are serialized by the engine: the row locks, the compare-and-set
// writes and the database constraints are what is verified, not multi-connection contention. Nothing connects to a hosted
// service and nothing is sent to anyone.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { postOfferReminders } from "../src/delivery/offers.js";
import { createDeliveryService } from "../src/delivery/service.js";
import { createDatabaseApplicationStore } from "../src/participant/application-store.js";
import { createDatabaseInquiryStore } from "../src/participant/inquiry-store.js";
import { createProviderWorkspaces } from "../src/provider/workspaces.js";
import { demoDocAccount } from "../src/auth/professional-enrollment.js";
import {
  A, B, CANYON as CANYON_LOCATION, DOC_SESSION, MARKER, CITY, MINUTE, HOUR, DAY, PARTICIPANT_SESSION, REASON, WINDOW,
  accessEvents, authorizeApplicationReview, colleague, confirmInformation, coverageAction, decide, itemPath, queuedApplication, scene, setClock, startedDraft, station, text, waitingClient,
} from "./application-review-fixture.js";
import { participantAt as participantBrowser, save } from "./application-drafts-fixture.js";
import { FIXTURE, page, send } from "./provider-review-fixture.js";

const CANYON_PROGRAM = ids.programs.canyon;
const DESERT_PROGRAM = ids.programs.desert;
const DESERT_LOCATION = ids.programLocations.desert;
const SAGUARO = ids.facilities.saguaro;
const QUESTION = `Can I keep my evening job while I live at the program? ${MARKER}`;
const INBOX = (program = CANYON_PROGRAM) => `/provider/programs/${program}/inbox`;
const ITEM = (id, program = CANYON_PROGRAM) => `${INBOX(program)}/${id}`;

const deliveryOf = (s, field, itemId) => s.db.providerDelivery.findUnique({ where: { [field]: itemId }, include: { attemptRecords: { orderBy: { attemptNumber: "asc" } } } });
const inboxOf = (s, deliveryId) => s.db.providerInboxItem.findUnique({ where: { deliveryId }, include: { acknowledgment: true } });
const service = (s) => createDeliveryService({ db: s.db, clock: () => s.w.now() });
const intakeAssignment = (s, person = s.people.intake) => s.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: person.email }, permissionGroup: "INTAKE_STAFF" } });

// The participant approves (through the real routes), a COIII submits, and a reviewer decides. `approve: false` stops
// after submission so a test can change conditions before the decision.
import { receiptReminder } from "../src/provider/inbox.js";
it("bases intake reminders on the current unacknowledged delivery and Phoenix business days",()=>{
  const row = {deliveredAt:new Date("2026-12-04T15:00:00Z")};
  const due = new Date("2026-12-12T00:00:00Z");
  assert.equal(receiptReminder(row,new Date(+due-1)),false);
  assert.equal(receiptReminder(row,due),true);
  row.acknowledgment = {acknowledgedAt:due};
  assert.equal(receiptReminder(row,due),false);
  row.withdrawal = {deliveredAt:new Date("2026-12-11T15:00:00Z")};
  assert.equal(receiptReminder(row,due),false);
  assert.equal(receiptReminder(row,new Date("2026-12-19T00:00:00Z")),true);
});

async function approvedApplication(s, { decideNow = true, city } = {}) {
  await authorizeApplicationReview(s, s.officerId);
  const queued = await queuedApplication(s, { city });
  const b = await station(s, s.officer);
  const result = decideNow ? await decide(b, queued.item.id, { outcome: "approve" }) : null;
  if (result) assert.equal(result.status, 200, text(result.html).slice(0, 400));
  return { ...queued, b, result };
}

// A question to Canyon through the real routes: saved, approved, submitted by the COIII.
async function queuedQuestion(s, { programLocationId = CANYON_LOCATION, submitter = s.officer } = {}) {
  const p = await participantBrowser(s);
  const start = `/participant/questions/new/${programLocationId}`;
  const form = await p.get(start);
  const field = (html, action, name = "csrf") => new RegExp(`<form[^>]*action="${action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^"]*"[^>]*>[\\s\\S]*?name="${name}" value="([^"]+)"`).exec(html)?.[1];
  assert.equal((await p.post(start, { csrf: field(form.html, start), topic: "EMPLOYMENT", question: QUESTION })).status, 200);
  const draft = await s.db.participantInquiryDraft.findFirst({ where: { accountId: A.id, programLocationId, status: "DRAFT" } });
  const review = await p.get(`/participant/questions/${draft.id}/review`);
  const action = `/participant/questions/${draft.id}/review`;
  assert.equal((await p.post(action, { csrf: field(review.html, action), revision: field(review.html, action, "revision"), confirm: "yes" })).status, 200);
  const consent = await s.db.participantInquiryConsent.findFirst({ where: { draftId: draft.id, status: "APPROVED" } });
  const b = await station(s, submitter);
  const submitted = await b.post(`/staff/queue/${SAGUARO}/questions/${consent.id}/submit`, { csrf: actionToken(`staff-submit-question-${consent.id}`, b.cookie(DOC_SESSION)) });
  assert.equal(submitted.status, 200, text(submitted.html).slice(0, 300));
  return { p, draftId: draft.id, consent, item: await s.db.inquiryReviewItem.findUnique({ where: { draftId: draft.id } }) };
}
const decideQuestion = (b, itemId, outcome = "approve") =>
  b.post(`/staff/queue/${SAGUARO}/reviews/${itemId}/decide`, { csrf: actionToken(`staff-decide-review-${itemId}`, b.cookie(DOC_SESSION)), outcome, reason: REASON, confirm: "yes" });
async function authorizeQuestionReview(s) {
  const assignment = await s.db.accessAssignment.findFirst({ where: { accountId: s.officerId, facilityId: SAGUARO, permissionGroup: "COIII" } });
  assert.equal((await coverageAction(s, "authorize-review", assignment.id)).status, 200);
}
const retryApplication = (b, itemId) =>
  b.post(`/staff/queue/${SAGUARO}/application-reviews/${itemId}/retry-delivery`, { csrf: actionToken(`staff-retry-delivery-${itemId}`, b.cookie(DOC_SESSION)) });
const participantText = async (p, path = "/participant") => text((await p.get(path)).html);
const acknowledge = (s, actor, itemId, program = CANYON_PROGRAM) =>
  send(s.w, `${INBOX(program)}/${itemId}/acknowledge`, actor, { csrf: s.w.ptoken("acknowledge", itemId, actor.session) });

describe("provider delivery and the intake inbox (fictional accounts)", () => {
  it("delivers exactly the approved version once, shows it to the program's intake staff with logged access, and records acknowledgment separately", async (t) => {
    const s = await scene(t);
    const { item, consent, draftId, result } = await approvedApplication(s);
    // DOC approval, delivery and acknowledgment are distinct: the decision notice says what really happened.
    assert.match(text(result.html), /Approved for delivery[\s\S]*It was delivered to the program's inbox at .* The program has not acknowledged it yet\./);
    const delivery = await deliveryOf(s, "applicationReviewItemId", item.id);
    assert.deepEqual([delivery.status, delivery.attempts, delivery.failures, delivery.contentDigest, +delivery.deliveredAt], ["DELIVERED", 1, 0, consent.contentDigest, +s.w.now()]);
    assert.deepEqual(delivery.attemptRecords.map((a) => [a.outcome, a.trigger, a.actorId]), [["DELIVERED", "AUTOMATIC", null]]);
    const inbox = await inboxOf(s, delivery.id);
    assert.deepEqual([inbox.kind, inbox.accountId, inbox.programLocationId, inbox.contentDigest, inbox.applicantName, +inbox.deliveredAt, inbox.acknowledgment],
      ["APPLICATION", A.id, CANYON_LOCATION, consent.contentDigest, "Applicant (no name given)", +s.w.now(), null]);

    // The program sees the list (counts, kinds apart, statuses) without content, and nothing is logged for a list.
    const list = await page(s.w, INBOX(), s.people.intake);
    assert.equal(list.status, 200);
    const listText = text(list.html);
    assert.match(listText, /Applications[\s\S]*1 delivered · 1 awaiting acknowledgment[\s\S]*Applicant \(no name given\)[\s\S]*Awaiting acknowledgment/);
    assert.ok(!listText.includes("Fictional Participant A"), "the account's name was never approved for the program, so it isn't shown");
    assert.match(listText, /Questions[\s\S]*0 delivered · 0 awaiting acknowledgment/);
    assert.ok(!listText.includes(CITY), "the list shows no answers");
    assert.equal((await accessEvents(s)).filter((e) => e.recordType === "PROVIDER_INBOX_ITEM").length, 0);

    // Receipt can't be acknowledged before the item was opened and read.
    const early = await acknowledge(s, s.people.intake, inbox.id);
    assert.equal(early.status, 409);
    assert.match(text(early.html), /Open and read the delivered item before acknowledging receipt/);
    assert.equal(await s.db.providerReceiptAcknowledgment.count(), 0);

    // Opening shows exactly the delivered version and logs the access (no content in the log).
    const opened = await page(s.w, ITEM(inbox.id), s.people.intake);
    assert.equal(opened.status, 200);
    const openedText = text(opened.html);
    for (const expected of ["Delivered application", "Applicant (no name given)", CITY, WINDOW, "Only the approved delivered version is available", "Acknowledge receipt"]) {
      assert.ok(openedText.includes(expected), expected);
    }
    for (const hidden of ["Fictional Participant A", "000417A", REASON, "Fictional Application Review Officer", "Fictional Application Review Supervisor"]) {
      assert.ok(!openedText.includes(hidden), `the program never sees: ${hidden}`);
    }
    const events = (await accessEvents(s)).filter((e) => e.recordType === "PROVIDER_INBOX_ITEM");
    const assignment = await intakeAssignment(s);
    assert.equal(events.length, 1);
    assert.deepEqual([events[0].actorId, events[0].permissionGroup, events[0].assignmentId, events[0].facilityId, events[0].recordId, events[0].action, +events[0].occurredAt],
      [assignment.accountId, "INTAKE_STAFF", assignment.id, null, inbox.id, "OPENED_BY_PROVIDER", +s.w.now()]);
    assert.ok(!JSON.stringify(events).includes(MARKER), "the access log holds no content");

    // The participant sees Delivered, awaiting acknowledgment, with the actual time; DOC sees the same.
    const p = await participantBrowser(s);
    const workspace = await participantText(p);
    assert.match(workspace, /Delivered · Awaiting the program's acknowledgment/);
    assert.match(workspace, /Delivered to the program on .* The program hasn't acknowledged receipt yet\./);
    assert.match(text((await (await station(s, s.officer)).get(`/staff/queue/${SAGUARO}`)).html), /Delivery: Delivered · Awaiting the program's acknowledgment · Delivered /);

    // Acknowledgment: once, with the time and who recorded it. It is not a reply or a decision.
    s.w.advance(5 * MINUTE);
    const acknowledged = await acknowledge(s, s.people.intake, inbox.id);
    assert.equal(acknowledged.status, 200, text(acknowledged.html).slice(0, 300));
    assert.match(text(acknowledged.html), /acknowledged at .* It is not a reply, an admission decision or an offer\./);
    const ack = await s.db.providerReceiptAcknowledgment.findUnique({ where: { inboxItemId: inbox.id } });
    assert.deepEqual([ack.acknowledgedById, ack.assignmentId, +ack.acknowledgedAt], [assignment.accountId, assignment.id, +s.w.now()]);
    const again = await acknowledge(s, s.people.intake, inbox.id);
    assert.equal(again.status, 200);
    assert.match(text(again.html), /already acknowledged/);
    assert.equal(await s.db.providerReceiptAcknowledgment.count(), 1);
    assert.equal(+(await s.db.providerReceiptAcknowledgment.findUnique({ where: { inboxItemId: inbox.id } })).acknowledgedAt, +ack.acknowledgedAt, "the first time stands");
    // (A participant session ends after five idle minutes, so they sign in again.)
    const again2 = await participantBrowser(s);
    assert.match(await participantText(again2), /Delivered · Program acknowledged receipt/);
    assert.match(await participantText(again2, `/participant/applications/${draftId}/review`), /acknowledged receipt on /);
    assert.match(text((await (await station(s, s.officer)).get(`/staff/queue/${SAGUARO}`)).html), /Delivered · Program acknowledged receipt · Delivered .* · Acknowledged /);
    // Nothing else was created: no reply, admission decision or offer exists to be created.
    assert.equal(await s.db.providerDelivery.count(), 1);
  });

  it("keeps applications and questions apart, and keeps each program's records to its own intake staff", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    await authorizeQuestionReview(s);
    // The editor also holds intake for Desert (a labeled fixture), where a question is delivered.
    const editorId = (await s.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: s.people.editor.email } } })).accountId;
    await s.db.accessAssignment.create({ data: { ...FIXTURE, accountId: editorId, permissionGroup: "INTAKE_STAFF", scopeType: "PROGRAM", programId: DESERT_PROGRAM } });
    await s.db.programLocation.update({ where: { id: DESERT_LOCATION }, data: { inquiriesEnabled: true } });
    const application = await queuedApplication(s);
    const canyonQuestion = await queuedQuestion(s);
    const desertQuestion = await queuedQuestion(s, { programLocationId: DESERT_LOCATION });
    const b = await station(s, s.officer);
    for (const status of [(await decide(b, application.item.id, { outcome: "approve" })).status, (await decideQuestion(b, canyonQuestion.item.id)).status, (await decideQuestion(b, desertQuestion.item.id)).status]) assert.equal(status, 200);
    const canyonInquiry = await inboxOf(s, (await deliveryOf(s, "inquiryReviewItemId", canyonQuestion.item.id)).id);
    const desertInquiry = await inboxOf(s, (await deliveryOf(s, "inquiryReviewItemId", desertQuestion.item.id)).id);
    assert.deepEqual([canyonInquiry.kind, desertInquiry.kind, desertInquiry.programLocationId], ["INQUIRY", "INQUIRY", DESERT_LOCATION]);

    // Canyon's inbox: one application and one question, in separate sections with their own counts; never Desert's.
    const list = text((await page(s.w, INBOX(), s.people.intake)).html);
    assert.match(list, /Applications[\s\S]*1 delivered · 1 awaiting acknowledgment[\s\S]*Questions[\s\S]*1 delivered · 1 awaiting acknowledgment/);
    const opened = text((await page(s.w, ITEM(canyonInquiry.id), s.people.intake)).html);
    for (const expected of ["Delivered question", QUESTION, "Employment"]) assert.ok(opened.includes(expected), expected);
    // Another program's record is not found under this program, whoever asks and whatever URL is typed.
    assert.equal((await page(s.w, ITEM(desertInquiry.id, CANYON_PROGRAM), s.people.intake)).status, 403);
    assert.equal((await page(s.w, ITEM(desertInquiry.id, DESERT_PROGRAM), s.people.intake)).status, 403, "Canyon intake holds nothing for Desert");
    assert.equal((await page(s.w, INBOX(DESERT_PROGRAM), s.people.intake)).status, 403);
    assert.equal((await page(s.w, ITEM(canyonInquiry.id, DESERT_PROGRAM), s.people.editor)).status, 403, "a Desert intake grant doesn't open a Canyon record under Desert's URL");
    assert.equal((await page(s.w, ITEM(canyonInquiry.id, CANYON_PROGRAM), s.people.editor)).status, 403, "and a Canyon editor isn't Canyon intake");
    assert.equal((await acknowledge(s, s.people.intake, desertInquiry.id)).status, 403, "acknowledging another program's item is refused");
    assert.equal((await acknowledge(s, s.people.intake, desertInquiry.id, DESERT_PROGRAM)).status, 403);
    const desert = await page(s.w, INBOX(DESERT_PROGRAM), s.people.editor);
    assert.equal(desert.status, 200);
    assert.match(text(desert.html), /Questions[\s\S]*1 delivered/);
    assert.ok(text(desert.html).includes("Participant (no name given)") && !text(desert.html).includes("Fictional Participant A"), "Desert sees a neutral reference for its own question, not the account's name");
    assert.ok(!text(desert.html).includes(CITY), "and none of Canyon's application");
    const events = (await accessEvents(s)).filter((e) => e.recordType === "PROVIDER_INBOX_ITEM");
    assert.deepEqual(events.map((e) => e.recordId), [canyonInquiry.id], "refused requests log nothing");
  });

  it("refuses manager, editor, suspended and revoked access, and a revocation that lands between the first look and the read", async (t) => {
    const s = await scene(t);
    const { item } = await approvedApplication(s);
    const inbox = await inboxOf(s, (await deliveryOf(s, "applicationReviewItemId", item.id)).id);
    // Manager and editor access alone is insufficient, on the list, the item and the action.
    for (const actor of [s.people.manager, s.people.editor]) {
      assert.equal((await page(s.w, INBOX(), actor)).status, 403);
      assert.equal((await page(s.w, ITEM(inbox.id), actor)).status, 403);
      assert.equal((await acknowledge(s, actor, inbox.id)).status, 403);
    }
    // Their overview doesn't offer an Inbox either; the intake person's does.
    assert.ok(!(await page(s.w, `/provider/programs/${CANYON_PROGRAM}`, s.people.manager)).html.includes("/inbox"), "no Inbox link without intake access");
    assert.match(text((await page(s.w, `/provider/programs/${CANYON_PROGRAM}`, s.people.intake)).html), /Inbox Delivered applications and questions: 1 application and 0 questions awaiting acknowledgment/);
    assert.equal((await accessEvents(s)).filter((e) => e.recordType === "PROVIDER_INBOX_ITEM").length, 0);

    // Open once, then suspend the assignment: every later read and action is refused at once.
    assert.equal((await page(s.w, ITEM(inbox.id), s.people.intake)).status, 200);
    const assignment = await intakeAssignment(s);
    await s.db.accessAssignment.update({ where: { id: assignment.id }, data: { status: "SUSPENDED", suspendedAt: s.w.now(), suspendedById: ids.accounts.administrator, suspensionReason: "Fictional test fixture" } });
    // With no current assignment at all the session itself no longer verifies: a redirect to sign-in, never content.
    for (const path of [INBOX(), ITEM(inbox.id)]) {
      const refused = await page(s.w, path, s.people.intake);
      assert.ok([303, 403].includes(refused.status) && refused.html === "" || refused.status === 403, `${path} answered ${refused.status}`);
    }
    assert.ok([401, 403].includes((await acknowledge(s, s.people.intake, inbox.id)).status));
    assert.equal(await s.db.providerReceiptAcknowledgment.count(), 0);
    assert.equal((await accessEvents(s)).filter((e) => e.recordType === "PROVIDER_INBOX_ITEM").length, 1, "only the one open before the suspension is logged");
    // Restored by a fixture write (the restoration workflow is tested elsewhere): the ended session stays ended, and a new
    // sign-in has access again, because access is derived at each request.
    await s.db.accessAssignment.update({ where: { id: assignment.id }, data: { status: "ACTIVE", suspendedAt: null, suspendedById: null, suspensionReason: null } });
    const stillEnded = await page(s.w, ITEM(inbox.id), s.people.intake);
    assert.ok(stillEnded.status === 303 && stillEnded.html === "", "an ended session doesn't silently resume");
    const renewed = { ...s.people.intake, ...await s.w.login(s.people.intake.email, s.people.intake.password, s.people.intake.key) };
    assert.equal((await page(s.w, ITEM(inbox.id), renewed)).status, 200);

    // A suspension that commits after the first look but before the locks are granted is seen at the recheck: nothing is
    // read or logged. (Labeled client wrapper: the write happens inside the call's transaction, just before the lock query.)
    s.w.advance(MINUTE);
    const events = (await accessEvents(s)).length;
    let armed = true;
    const wrapTx = (tx) => new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (prop === "$queryRaw") {
          return async (strings, ...values) => {
            if (armed && strings.join("?").includes("permission_group = 'INTAKE_STAFF' FOR SHARE")) {
              armed = false;
              await target.accessAssignment.update({ where: { id: assignment.id }, data: { status: "SUSPENDED", suspendedAt: s.w.now(), suspendedById: ids.accounts.administrator, suspensionReason: "Fictional test fixture" } });
            }
            return value.call(target, strings, ...values);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const racing = new Proxy(s.db, {
      get(target, prop) {
        if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const provider = createProviderWorkspaces({ db: racing, passwordOnlyAccount: demoDocAccount, clock: () => s.w.now() });
    await assert.rejects(provider.inboxItem(renewed.session, CANYON_PROGRAM, inbox.id), (error) => ["denied", "session"].includes(error.kind));
    assert.equal(armed, false, "the revocation really happened between the first look and the locks");
    assert.equal((await accessEvents(s)).length, events, "nothing was logged for the refused read");
  });

  const HOLDS = [
    { name: "the program turned applications off", reason: "channel-closed", set: (s) => s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } }), clear: (s) => s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } }),
      participant: /The program has turned off this kind of item in SteadRoute for now\./ },
    { name: "the program paused participation", reason: "program-not-participating", set: (s) => s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { participationStatus: "PAUSED" } }), clear: (s) => s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { participationStatus: "PARTICIPATING" } }),
      participant: /The program isn't set up to receive this through SteadRoute right now\./ },
    { name: "the participant's application permission was turned off", reason: "participant-permission-off",
      set: (s) => s.db.participantCapability.updateMany({ where: { participantProfileId: A.profile, facilityId: A.facility }, data: { applicationsEnabled: false } }),
      clear: (s) => s.db.participantCapability.updateMany({ where: { participantProfileId: A.profile, facilityId: A.facility }, data: { applicationsEnabled: true } }),
      participant: /Your facility's permission for this isn't turned on for you right now\. Ask a COIII\./ },
    { name: "no one at the program can take intake", reason: "no-intake-staff",
      set: async (s) => { s.suspended = await s.db.accessAssignment.findMany({ where: { permissionGroup: "INTAKE_STAFF", status: "ACTIVE" }, select: { id: true } }); await s.db.accessAssignment.updateMany({ where: { id: { in: s.suspended.map((a) => a.id) } }, data: { status: "SUSPENDED", suspendedAt: s.w.now(), suspendedById: ids.accounts.administrator, suspensionReason: "Fictional test fixture" } }); },
      clear: (s) => s.db.accessAssignment.updateMany({ where: { id: { in: s.suspended.map((a) => a.id) } }, data: { status: "ACTIVE", suspendedAt: null, suspendedById: null, suspensionReason: null } }),
      participant: /No one at the program who handles intake can receive items right now\./ },
  ];
  for (const hold of HOLDS) {
    it(`holds delivery when ${hold.name}, shows it to everyone concerned, and delivers on its own once it clears, long after the original 24 hours`, async (t) => {
      const s = await scene(t);
      await authorizeApplicationReview(s, s.officerId);
      const queued = await queuedApplication(s);
      await hold.set(s);
      const b = await station(s, s.officer);
      const decided = await decide(b, queued.item.id, { outcome: "approve" });
      assert.equal(decided.status, 200);
      assert.match(text(decided.html), /Approved for delivery[\s\S]*Delivery is on hold: /);
      let delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
      assert.deepEqual([delivery.status, delivery.holdReason, delivery.deliveredAt, +delivery.nextAttemptAt], ["HELD", hold.reason, null, +s.w.now() + 15 * MINUTE]);
      assert.deepEqual(delivery.attemptRecords.map((a) => [a.outcome, a.reason]), [["HELD", hold.reason]]);
      assert.equal(await s.db.providerInboxItem.count(), 0, "nothing reached the program");
      // The participant sees a hold with its reason, not delivery; DOC sees it with a retry control.
      const p = await participantBrowser(s);
      const own = await participantText(p, `/participant/applications/${queued.draftId}/review`);
      assert.match(own, /Approved in DOC review · Delivery on hold|Delivery on hold/);
      assert.match(own, /Delivery is on hold\./);
      assert.match(own, hold.participant);
      assert.match(own, /Your approval isn't ended by the wait\./);
      const queue = text((await (await station(s, s.officer)).get(`/staff/queue/${SAGUARO}`)).html);
      assert.match(queue, /Delivery: Approved in DOC review · Delivery on hold/);
      assert.match(queue, /Request another delivery attempt/);
      // The provider sees nothing yet, and the sweep doesn't act before it's due.
      if (hold.reason !== "no-intake-staff") assert.match(text((await page(s.w, INBOX(), s.people.intake)).html), /Applications[\s\S]*0 delivered/);
      assert.deepEqual(await s.w.staff.deliverDue(), { due: 0, delivered: 0, held: 0, errors: 0, other: 0 });
      // The condition clears; a day or more later (past the 24-hour consent window) the sweep delivers the same approved version.
      await hold.clear(s);
      setClock(s, +delivery.nextAttemptAt + 3 * DAY);
      assert.deepEqual(await s.w.staff.deliverDue(), { due: 1, delivered: 1, held: 0, errors: 0, other: 0 });
      delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
      assert.deepEqual([delivery.status, delivery.holdReason, +delivery.deliveredAt, delivery.attemptRecords.map((a) => a.outcome)], ["DELIVERED", null, +s.w.now(), ["HELD", "DELIVERED"]]);
      assert.equal((await inboxOf(s, delivery.id)).contentDigest, queued.consent.contentDigest, "the exact consented version, unchanged");
      assert.deepEqual(await s.w.staff.deliverDue(), { due: 0, delivered: 0, held: 0, errors: 0, other: 0 }, "delivered once");
      assert.equal(await s.db.providerInboxItem.count(), 1);
    });
  }

  it("lets an authorized reviewer request another round for a held delivery, and refuses anyone without review authority", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const queued = await queuedApplication(s);
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    // A colleague COIII with no application review authority can't retry.
    const other = await colleague(s, "plain");
    const ob = await station(s, other);
    assert.equal((await retryApplication(ob, queued.item.id)).status, 403);
    // The reviewer retries while the condition still holds: the delivery stays held, with a recorded attempt by them.
    const still = await retryApplication(b, queued.item.id);
    assert.equal(still.status, 200);
    assert.match(text(still.html), /Another delivery attempt for Fictional Participant A's application: Delivery is on hold/);
    // Clear the condition and retry: delivered at once, without waiting for the schedule.
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
    s.w.advance(MINUTE);
    const done = await retryApplication(b, queued.item.id);
    assert.match(text(done.html), /It was delivered to the program's inbox at /);
    const delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.equal(delivery.status, "DELIVERED");
    assert.deepEqual(delivery.attemptRecords.map((a) => [a.outcome, a.trigger, a.actorId]), [["HELD", "AUTOMATIC", null], ["HELD", "RETRY_REQUESTED", s.officerId], ["DELIVERED", "RETRY_REQUESTED", s.officerId]]);
    // A delivered item has nothing to retry.
    const again = await retryApplication(b, queued.item.id);
    assert.equal(again.status, 409);
    assert.equal((await s.db.providerDelivery.findUnique({ where: { id: delivery.id } })).attempts, 3);
  });

  it("retries a real database failure with backoff, then shows a visible failure, and a reviewer's retry delivers it once the fault is gone", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const queued = await queuedApplication(s);
    // A genuine database error on the program's inbox write (a temporary trigger, dropped below), not a simulated service.
    await s.db.$executeRawUnsafe(`CREATE FUNCTION fixture_refuse_inbox() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fixture: inbox write refused'; END $$ LANGUAGE plpgsql`);
    await s.db.$executeRawUnsafe(`CREATE TRIGGER fixture_refuse_inbox BEFORE INSERT ON provider_inbox_items FOR EACH ROW EXECUTE FUNCTION fixture_refuse_inbox()`);
    const b = await station(s, s.officer);
    const decided = await decide(b, queued.item.id, { outcome: "approve" });
    assert.equal(decided.status, 200, "the decision stands even though delivery hit an error");
    assert.match(text(decided.html), /Delivery hit a problem and was not completed\. SteadRoute will try again\. It has not been delivered\./);
    const backoff = [MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE];
    let delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.deepEqual([delivery.status, delivery.failures, delivery.attempts, +delivery.nextAttemptAt], ["PENDING", 1, 1, +s.w.now() + backoff[0]]);
    assert.equal(await s.db.providerInboxItem.count(), 0);
    for (let round = 1; round <= 4; round++) {
      assert.deepEqual(await s.w.staff.deliverDue(), { due: 0, delivered: 0, held: 0, errors: 0, other: 0 }, "not before its time");
      setClock(s, +delivery.nextAttemptAt);
      const tally = await s.w.staff.deliverDue();
      assert.equal(tally.errors, 1);
      delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
      if (round < 4) assert.deepEqual([delivery.status, delivery.failures, +delivery.nextAttemptAt], ["PENDING", round + 1, +s.w.now() + backoff[round]]);
    }
    assert.deepEqual([delivery.status, delivery.failures, delivery.holdReason, delivery.nextAttemptAt, delivery.attemptRecords.length], ["FAILED", 5, "error", null, 5]);
    assert.ok(delivery.attemptRecords.every((a) => a.outcome === "ERROR"));
    assert.deepEqual(await s.w.staff.deliverDue(), { due: 0, delivered: 0, held: 0, errors: 0, other: 0 }, "a failed delivery stops retrying by itself");
    // Everyone sees it: not delivered, and what to do.
    const p = await participantBrowser(s);
    assert.match(await participantText(p), /Delivery needs attention/);
    const queue = text((await (await station(s, s.officer)).get(`/staff/queue/${SAGUARO}`)).html);
    assert.match(queue, /Delivery: Approved in DOC review · Delivery needs attention/);
    assert.match(queue, /Request another delivery attempt/);
    // The fault is gone; a reviewer's request makes a fresh round and it is delivered, once.
    await s.db.$executeRawUnsafe("DROP TRIGGER fixture_refuse_inbox ON provider_inbox_items");
    await s.db.$executeRawUnsafe("DROP FUNCTION fixture_refuse_inbox()");
    const retried = await retryApplication(await station(s, s.officer), queued.item.id);
    assert.match(text(retried.html), /It was delivered to the program's inbox at /);
    delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.deepEqual([delivery.status, delivery.failures, delivery.attemptRecords.length, delivery.attemptRecords.at(-1).trigger], ["DELIVERED", 0, 6, "RETRY_REQUESTED"]);
    assert.equal(await s.db.providerInboxItem.count(), 1);
  });

  it("never delivers twice: repeated and simultaneous attempts, and the database itself, allow one delivery and one inbox record", async (t) => {
    const s = await scene(t);
    const { item } = await approvedApplication(s);
    const delivery = await deliveryOf(s, "applicationReviewItemId", item.id);
    const svc = service(s);
    const results = await Promise.all([svc.attempt(delivery.id), svc.attempt(delivery.id, { onlyIfDue: false }), s.w.staff.deliverDue()]);
    assert.equal(results[0].status, "delivered");
    assert.equal(results[0].already, true);
    assert.equal(await s.db.providerInboxItem.count(), 1);
    assert.equal(await s.db.providerDeliveryAttempt.count(), 1, "no attempt is recorded for an already delivered item");
    // The database refuses a second delivery for the item and a second inbox record for the delivery.
    await assert.rejects(s.db.providerDelivery.create({ data: { kind: "APPLICATION", applicationReviewItemId: item.id, accountId: A.id, programLocationId: CANYON_LOCATION, contentDigest: delivery.contentDigest, nextAttemptAt: s.w.now() } }));
    await assert.rejects(s.db.providerInboxItem.create({ data: { deliveryId: delivery.id, kind: "APPLICATION", accountId: A.id, programLocationId: CANYON_LOCATION, formVersionId: item.formVersionId, applicantName: "x", contentDigest: delivery.contentDigest, content: {}, deliveredAt: s.w.now() } }));
    // A delivered item can't be un-delivered, cancelled or changed by hand.
    await assert.rejects(s.db.providerDelivery.update({ where: { id: delivery.id }, data: { status: "PENDING" } }));
    await assert.rejects(s.db.providerInboxItem.update({ where: { deliveryId: delivery.id }, data: { contentDigest: "0".repeat(64) } }));
    await assert.rejects(s.db.providerInboxItem.delete({ where: { deliveryId: delivery.id } }));
    assert.equal(await s.db.providerInboxItem.count(), 1);
  });

  it("lets the participant withdraw before delivery: before a decision, while held, and never after delivery; competing actions have one winner", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const p = await participantBrowser(s);
    const withdraw = (draftId, token) => p.post(`/participant/applications/${draftId}/withdraw`, { csrf: token ?? actionToken(`application:withdraw:${draftId}`, p.cookie(PARTICIPANT_SESSION)) });

    // 1) Withdrawn while awaiting DOC review: the reviewer can't read or decide it, and nothing is ever delivered.
    const first = await queuedApplication(s, { p });
    assert.match(await participantText(p, `/participant/applications/${first.draftId}/review`), /Withdraw this application/);
    assert.equal((await withdraw(first.draftId, "forged")).status, 403);
    assert.equal(await s.db.participantWithdrawal.count(), 0, "a forged token withdraws nothing");
    const done = await withdraw(first.draftId);
    assert.equal(done.status, 200, text(done.html).slice(0, 300));
    assert.match(text(done.html), /You withdrew this application on .* It was not delivered to the program, and it won't be\./);
    const withdrawal = await s.db.participantWithdrawal.findUnique({ where: { applicationReviewItemId: first.item.id } });
    assert.deepEqual([withdrawal.stage, withdrawal.accountId, +withdrawal.withdrawnAt], ["BEFORE_REVIEW_DECISION", A.id, +s.w.now()]);
    assert.match(await participantText(p), /Withdrawn by you · Not delivered/);
    const b = await station(s, s.officer);
    const queue = text((await b.get(`/staff/queue/${SAGUARO}`)).html);
    assert.ok(!queue.includes("Awaiting DOC review Unassigned"), "a withdrawn application leaves the review queue");
    assert.match(queue, /The participant withdrew this on /);
    const blocked = text((await b.get(itemPath(first.item.id))).html);
    assert.match(blocked, /The participant withdrew this application on .*, before it was decided\. Its content isn't shown and it can't be decided or delivered\./);
    assert.ok(!blocked.includes(CITY), "no content is shown");
    assert.equal((await accessEvents(s)).length, 0, "and nothing is logged as opened");
    const refused = await decide(b, first.item.id, { outcome: "approve" });
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /The participant withdrew this application, so it can't be decided\. Nothing was recorded\./);
    assert.equal(await s.db.applicationReviewDecision.count(), 0);
    assert.equal(await s.db.providerDelivery.count(), 0);
    assert.equal((await withdraw(first.draftId)).status, 200, "withdrawing again is harmless");
    assert.equal(await s.db.participantWithdrawal.count(), 1);
  });

  it("cancels a held delivery on withdrawal, and refuses withdrawal after delivery or after a decision, leaving every record unchanged", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const p = await participantBrowser(s);
    const withdraw = (draftId) => p.post(`/participant/applications/${draftId}/withdraw`, { csrf: actionToken(`application:withdraw:${draftId}`, p.cookie(PARTICIPANT_SESSION)) });
    const queued = await queuedApplication(s, { p });
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    let delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.equal(delivery.status, "HELD");
    assert.match(await participantText(p, `/participant/applications/${queued.draftId}/review`), /Withdraw this application/);
    const done = await withdraw(queued.draftId);
    assert.equal(done.status, 200);
    delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.deepEqual([delivery.status, +delivery.cancelledAt, delivery.nextAttemptAt, delivery.holdReason], ["CANCELLED", +s.w.now(), null, null]);
    assert.equal((await s.db.participantWithdrawal.findUnique({ where: { applicationReviewItemId: queued.item.id } })).stage, "BEFORE_DELIVERY");
    // The condition clears and time passes: nothing is delivered after withdrawal, by the schedule or a retry.
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
    setClock(s, +s.w.now() + DAY);
    assert.deepEqual(await s.w.staff.deliverDue(), { due: 0, delivered: 0, held: 0, errors: 0, other: 0 });
    assert.equal((await service(s).attempt(delivery.id, { onlyIfDue: false })).status, "withdrawn");
    assert.equal((await retryApplication(await station(s, s.officer), queued.item.id)).status, 409);
    assert.equal(await s.db.providerInboxItem.count(), 0);
    assert.match(await participantText(await participantBrowser(s)), /Withdrawn by you · Not delivered/);
    // The database itself refuses to deliver a cancelled delivery or a withdrawn item.
    await assert.rejects(s.db.providerInboxItem.create({ data: { deliveryId: delivery.id, kind: "APPLICATION", accountId: A.id, programLocationId: CANYON_LOCATION, formVersionId: queued.item.formVersionId, applicantName: "x", contentDigest: delivery.contentDigest, content: {}, deliveredAt: s.w.now() } }));
    assert.equal((await s.db.providerDelivery.findUnique({ where: { id: delivery.id } })).status, "CANCELLED");
  });

  it("refuses withdrawal once the item is delivered", async (t) => {
    const s = await scene(t);
    const { item, draftId } = await approvedApplication(s);
    const p = await participantBrowser(s);
    const page1 = await participantText(p, `/participant/applications/${draftId}/review`);
    assert.ok(!page1.includes("Withdraw this application"), "no withdraw control once delivered");
    const before = await s.db.providerDelivery.findUnique({ where: { applicationReviewItemId: item.id } });
    const result = await p.post(`/participant/applications/${draftId}/withdraw`, { csrf: actionToken(`application:withdraw:${draftId}`, p.cookie(PARTICIPANT_SESSION)) });
    assert.equal(result.status, 409);
    assert.match(text(result.html), /was delivered to the program on .*, so you must confirm a separate withdrawal request below\./);
    assert.equal(await s.db.participantWithdrawal.count(), 0);
    assert.deepEqual(await s.db.providerDelivery.findUnique({ where: { applicationReviewItemId: item.id } }), before);
    // Another participant can't withdraw it either: it isn't theirs, so it isn't found.
    const pb = await participantBrowser(s, B);
    assert.equal((await pb.post(`/participant/applications/${draftId}/withdraw`, { csrf: "x" })).status, 404);
    assert.equal(await s.db.participantWithdrawal.count(), 0);
  });

  it("withdraws a question before delivery, and a question approved for delivery is delivered with the question exactly as approved", async (t) => {
    const s = await scene(t);
    await authorizeQuestionReview(s);
    const first = await queuedQuestion(s);
    const p = first.p;
    const done = await p.post(`/participant/questions/${first.draftId}/withdraw`, { csrf: actionToken(`inquiry:withdraw:${first.draftId}`, p.cookie(PARTICIPANT_SESSION)) });
    assert.equal(done.status, 200, text(done.html).slice(0, 300));
    assert.match(text(done.html), /You withdrew this question on .* It was not delivered to the program, and it won't be\./);
    const b = await station(s, s.officer);
    const refused = await decideQuestion(b, first.item.id);
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /The participant withdrew this question, so it can't be decided\./);
    assert.equal(await s.db.providerDelivery.count(), 0);
    const blocked = text((await b.get(`/staff/queue/${SAGUARO}/reviews/${first.item.id}`)).html);
    assert.match(blocked, /The participant withdrew this question on /);
    assert.ok(!blocked.includes(QUESTION));
    assert.equal((await accessEvents(s)).length, 0);
  });

  it("delivers only the exact approved version: an answer changed after DOC approval fails visibly with nothing delivered", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const queued = await queuedApplication(s);
    // DOC review itself refuses a version that no longer matches the consent (the review tests cover that). Here the delivery is
    // held when approved, and the answer is changed after the decision, before the delivery step runs.
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    assert.equal((await deliveryOf(s, "applicationReviewItemId", queued.item.id)).status, "HELD");
    // LABELED FIXTURE: tamper with the submitted answer (triggers bypassed for this write only).
    await s.db.$executeRawUnsafe("SET session_replication_role = replica");
    await s.db.participantApplicationAnswer.updateMany({ where: { draftId: queued.draftId, answerText: { contains: MARKER } }, data: { answerText: "Fictional: a different city" } });
    await s.db.$executeRawUnsafe("SET session_replication_role = origin");
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
    s.w.advance(16 * MINUTE);
    assert.equal((await s.w.staff.deliverDue()).errors, 1);
    const delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.deepEqual([delivery.status, delivery.holdReason, delivery.attemptRecords.map((a) => [a.outcome, a.reason])], ["FAILED", "version-changed", [["HELD", "channel-closed"], ["ERROR", "version-changed"]]]);
    assert.equal(await s.db.providerInboxItem.count(), 0, "a version that isn't the one consented to is never delivered");
    const p = await participantBrowser(s);
    assert.match(await participantText(p), /Delivery needs attention[\s\S]*didn't match the version you approved, so it was not delivered/);
  });

  it("withholds a delivered copy that no longer matches what the participant approved, and logs nothing", async (t) => {
    const s = await scene(t);
    const { item } = await approvedApplication(s);
    const inbox = await inboxOf(s, (await deliveryOf(s, "applicationReviewItemId", item.id)).id);
    // LABELED FIXTURE: the immutability trigger is bypassed for this one write, as a database fault or manual edit would.
    await s.db.$executeRawUnsafe("SET session_replication_role = replica");
    await s.db.$executeRawUnsafe(`UPDATE provider_inbox_items SET content = jsonb_set(content, '{answers,0,value}', '"Fictional: tampered answer"') WHERE id = '${inbox.id}'`);
    await s.db.$executeRawUnsafe("SET session_replication_role = origin");
    const opened = await page(s.w, ITEM(inbox.id), s.people.intake);
    assert.equal(opened.status, 200);
    const shown = text(opened.html);
    assert.match(shown, /no longer matches the version the participant approved, so it isn't shown/);
    assert.ok(!shown.includes("tampered") && !shown.includes(CITY));
    assert.ok(!shown.includes("Acknowledge receipt"));
    assert.equal((await accessEvents(s)).filter((e) => e.recordType === "PROVIDER_INBOX_ITEM").length, 0);
  });

  // ---- Review findings: exact identity, withdrawn content and the order of locks and the clock.
  const APPROVED_NAME = "Pat Example (fictional)";
  const RENAMED = "Fictional Renamed Account";
  const LATER_NAME = "Fictional Later Preferred Name";
  const NEUTRAL_APPLICATION = "Applicant (no name given)";
  const NEUTRAL_QUESTION = "Participant (no name given)";
  const withdrawVia = (p, kind, draftId) => p.post(`/participant/${kind}/${draftId}/withdraw`, { csrf: actionToken(`${kind === "applications" ? "application" : "inquiry"}:withdraw:${draftId}`, p.cookie(PARTICIPANT_SESSION)) });
  const queueLink = (html, kind, id) => html.includes(`href="/staff/queue/${SAGUARO}/${kind}/${id}"`);

  it("tells the program only the name the participant approved: not the account's name, current or earlier, and not a later profile change", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const p = await participantBrowser(s);
    const draftId = await startedDraft(s, p);
    assert.equal((await save(s, p, draftId, { 1: CITY, 2: WINDOW, 4: "6" })).status, 200);
    // LABELED FIXTURE: the preferred name the participant chose to include, written to the draft's information as typing it on
    // Your information would (one revision on), then confirmed through the real page. It is inside the digest the approval covers.
    await s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { infoPreferredName: APPROVED_NAME, revision: { increment: 1 } } });
    assert.equal((await confirmInformation(p, draftId)).status, 200);
    assert.equal((await s.db.participantApplicationDraft.findUnique({ where: { id: draftId } })).infoPreferredName, APPROVED_NAME);
    const queued = await queuedApplication(s, { p, draftId });
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    let delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.equal(delivery.status, "HELD");
    // After approval and before delivery the account's name and the live profile's preferred name both change.
    await s.db.account.update({ where: { id: A.id }, data: { displayName: RENAMED } });
    await s.db.participantProfile.update({ where: { id: A.profile }, data: { preferredName: LATER_NAME } });
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
    setClock(s, +delivery.nextAttemptAt);
    assert.equal((await s.w.staff.deliverDue()).delivered, 1);
    delivery = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    const inbox = await inboxOf(s, delivery.id);
    assert.equal(inbox.applicantName, APPROVED_NAME);
    assert.equal(inbox.content.information.preferredName, APPROVED_NAME, "the name is part of the approved, digest-covered snapshot");
    assert.equal(inbox.contentDigest, queued.consent.contentDigest, "the consent record is exactly what it was");

    // (The program's session ended while the delivery waited, so intake staff sign in again.)
    const intake = { ...s.people.intake, ...await s.w.login(s.people.intake.email, s.people.intake.password, s.people.intake.key) };
    const list = text((await page(s.w, INBOX(), intake)).html);
    assert.ok(list.includes(APPROVED_NAME));
    const opened = text((await page(s.w, ITEM(inbox.id), intake)).html);
    assert.ok(opened.includes(APPROVED_NAME) && opened.includes(CITY));
    const acknowledged = text((await acknowledge(s, intake, inbox.id)).html);
    assert.ok(acknowledged.includes(APPROVED_NAME));
    for (const shown of [list, opened, acknowledged]) {
      for (const never of ["Fictional Participant A", RENAMED, LATER_NAME]) assert.ok(!shown.includes(never), `the program never sees: ${never}`);
    }
  });

  it("uses a neutral reference when no name was approved, for applications and questions, and ignores a stored name that was never approved", async (t) => {
    const s = await scene(t);
    await authorizeQuestionReview(s);
    const application = await approvedApplication(s, { decideNow: false });
    const question = await queuedQuestion(s);
    // The account's name changes before either is delivered.
    await s.db.account.update({ where: { id: A.id }, data: { displayName: RENAMED } });
    assert.equal((await decide(application.b, application.item.id, { outcome: "approve" })).status, 200);
    assert.equal((await decideQuestion(await station(s, s.officer), question.item.id)).status, 200);
    const applicationInbox = await inboxOf(s, (await deliveryOf(s, "applicationReviewItemId", application.item.id)).id);
    const questionInbox = await inboxOf(s, (await deliveryOf(s, "inquiryReviewItemId", question.item.id)).id);
    assert.deepEqual([applicationInbox.applicantName, questionInbox.applicantName], [NEUTRAL_APPLICATION, NEUTRAL_QUESTION]);
    // LABELED FIXTURE: a row delivered under an earlier rule, holding the account's name. The column is never read.
    await s.db.$executeRawUnsafe("SET session_replication_role = replica");
    await s.db.$executeRawUnsafe(`UPDATE provider_inbox_items SET applicant_name = 'Fictional Participant A' WHERE id = '${applicationInbox.id}'`);
    await s.db.$executeRawUnsafe("SET session_replication_role = origin");
    const list = text((await page(s.w, INBOX(), s.people.intake)).html);
    assert.ok(list.includes(NEUTRAL_APPLICATION) && list.includes(NEUTRAL_QUESTION));
    const pages = [list];
    for (const id of [applicationInbox.id, questionInbox.id]) {
      pages.push(text((await page(s.w, ITEM(id), s.people.intake)).html));
      pages.push(text((await acknowledge(s, s.people.intake, id)).html));
    }
    for (const shown of pages) for (const never of ["Fictional Participant A", RENAMED]) assert.ok(!shown.includes(never), `the program never sees: ${never}`);
  });

  it("blocks the content of a withdrawn application approved for delivery and held, while status and decision history stay visible; direct routes and actions agree", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const queued = await queuedApplication(s);
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    assert.equal((await deliveryOf(s, "applicationReviewItemId", queued.item.id)).status, "HELD");
    // Before withdrawal the reviewer can open it (its content is what DOC decided on).
    assert.ok(queueLink((await b.get(`/staff/queue/${SAGUARO}`)).html, "application-reviews", queued.item.id), "an undecided-by-withdrawal item keeps its link");
    assert.ok(text((await b.get(itemPath(queued.item.id))).html).includes(CITY));
    const opensBefore = (await accessEvents(s)).length;

    assert.equal((await withdrawVia(queued.p, "applications", queued.draftId)).status, 200);
    const queue = (await b.get(`/staff/queue/${SAGUARO}`)).html;
    assert.ok(!queueLink(queue, "application-reviews", queued.item.id), "no link opens a withdrawn application");
    assert.match(text(queue), /Approved for delivery · Withdrawn by the participant/);
    assert.match(text(queue), /Delivery: Withdrawn before delivery/);
    const direct = text((await b.get(itemPath(queued.item.id))).html);
    assert.match(direct, /The participant withdrew this application on .*, after it was decided \(Approved for delivery\), before it was delivered\. Its content isn't shown and it can't be decided or delivered\./);
    assert.match(direct, /Withdrawn by the participant[\s\S]*Review decision[\s\S]*Approved for delivery[\s\S]*Fictional Application Review Officer[\s\S]*Delivery[\s\S]*Withdrawn before delivery/);
    assert.ok(direct.includes(REASON), "the recorded decision history stays");
    for (const content of [CITY, WINDOW, "Participant's information", "Answers to the program's questions"]) assert.ok(!direct.includes(content), `withdrawn content isn't shown: ${content}`);
    assert.equal((await accessEvents(s)).length, opensBefore, "and nothing was logged as opened");
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 409);
    assert.equal((await retryApplication(b, queued.item.id)).status, 409);
    assert.equal(await s.db.providerInboxItem.count(), 0);
  });

  it("blocks the content of a withdrawn application whose delivery failed, and of a withdrawn held question", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    await authorizeQuestionReview(s);
    const queued = await queuedApplication(s);
    const question = await queuedQuestion(s);
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false, inquiriesEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    assert.equal((await decideQuestion(b, question.item.id)).status, 200);
    // The application's stored answer changes after approval (LABELED FIXTURE, as in the exact-version test): its delivery FAILS.
    await s.db.$executeRawUnsafe("SET session_replication_role = replica");
    await s.db.participantApplicationAnswer.updateMany({ where: { draftId: queued.draftId, answerText: { contains: MARKER } }, data: { answerText: "Fictional: a different city" } });
    await s.db.$executeRawUnsafe("SET session_replication_role = origin");
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
    s.w.advance(16 * MINUTE);
    await s.w.staff.deliverDue();
    assert.equal((await deliveryOf(s, "applicationReviewItemId", queued.item.id)).status, "FAILED");
    assert.equal((await deliveryOf(s, "inquiryReviewItemId", question.item.id)).status, "HELD");

    const p = await participantBrowser(s);
    assert.equal((await withdrawVia(p, "applications", queued.draftId)).status, 200);
    assert.equal((await withdrawVia(p, "questions", question.draftId)).status, 200);
    assert.deepEqual((await s.db.providerDelivery.findMany({ orderBy: { kind: "asc" } })).map((d) => d.status), ["CANCELLED", "CANCELLED"]);
    const station2 = await station(s, s.officer);
    const queue = (await station2.get(`/staff/queue/${SAGUARO}`)).html;
    assert.ok(!queueLink(queue, "application-reviews", queued.item.id) && !queueLink(queue, "reviews", question.item.id));
    const opens = (await accessEvents(s)).length;
    const application = text((await station2.get(itemPath(queued.item.id))).html);
    assert.match(application, /withdrew this application on .*after it was decided \(Approved for delivery\), before it was delivered\./);
    assert.ok(!application.includes("Fictional: a different city") && !application.includes(WINDOW));
    const inquiry = text((await station2.get(`/staff/queue/${SAGUARO}/reviews/${question.item.id}`)).html);
    assert.match(inquiry, /withdrew this question on .*after it was decided \(Approved for delivery\), before it was delivered\. Its content isn't shown/);
    assert.ok(!inquiry.includes(QUESTION), "the withdrawn question is not shown");
    assert.match(inquiry, /Review decision[\s\S]*Approved for delivery/);
    assert.equal((await accessEvents(s)).length, opens, "and nothing was logged as opened");
    assert.equal((await decideQuestion(station2, question.item.id)).status, 409);
  });

  it("delivery decides on a reading taken after its locks: a listing that goes stale while it waits holds the delivery", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    const queued = await queuedApplication(s);
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    const held = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.equal(held.status, "HELD");
    // LABELED FIXTURE: the listing's last valid confirmation is set so it stops being shown 40 minutes from now (day 60).
    await s.db.listingVersion.updateMany({ where: { programLocationId: CANYON_LOCATION, status: "PUBLISHED" }, data: { lastValidConfirmationAt: new Date(+s.w.now() - 60 * DAY + 40 * MINUTE) } });
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
    s.w.advance(16 * MINUTE);
    // A lock wait (labeled client wrapper) outlasts the listing's freshness: the reading is taken after it, so the hold stands.
    const waiting = waitingClient(s.db);
    const delayed = createDeliveryService({ db: waiting.client, clock: () => s.w.now() });
    waiting.arm("FROM program_locations", () => s.w.advance(30 * MINUTE));
    const result = await delayed.attempt(held.id);
    assert.ok(waiting.fired(), "the wait happened");
    assert.deepEqual([result.status, result.reason], ["held", "listing-unavailable"]);
    assert.equal(await s.db.providerInboxItem.count(), 0, "nothing was delivered on a time read before the wait");
    const after = await deliveryOf(s, "applicationReviewItemId", queued.item.id);
    assert.deepEqual([after.status, after.holdReason, +after.nextAttemptAt], ["HELD", "listing-unavailable", +s.w.now() + 15 * MINUTE]);
  });

  it("withdrawal checks the participant's session after its item and delivery locks: expiry while waiting records nothing", async (t) => {
    const s = await scene(t);
    await authorizeApplicationReview(s, s.officerId);
    await authorizeQuestionReview(s);
    const queued = await queuedApplication(s);
    const question = await queuedQuestion(s);
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false, inquiriesEnabled: false } });
    const b = await station(s, s.officer);
    assert.equal((await decide(b, queued.item.id, { outcome: "approve" })).status, 200);
    assert.equal((await decideQuestion(b, question.item.id)).status, 200);
    const waiting = waitingClient(s.db);
    const clock = { now: () => s.w.now(), catalogNow: () => s.w.now() };
    const stores = [
      ["application", createDatabaseApplicationStore(async () => waiting.client), queued.draftId, "applicationReviewItemId", queued.item.id],
      ["question", createDatabaseInquiryStore(async () => waiting.client), question.draftId, "inquiryReviewItemId", question.item.id],
    ];
    for (const [name, store, draftId, field, itemId] of stores) {
      const signedIn = await participantBrowser(s);
      const tokenHash = tokenDigest(signedIn.cookie(PARTICIPANT_SESSION));
      // The participant's idle limit (five minutes) passes while the withdrawal waits for the delivery's lock.
      waiting.arm("FROM provider_deliveries", () => s.w.advance(6 * MINUTE));
      const refused = await store.withdraw({ tokenHash, accountId: A.id, draftId, clock });
      assert.ok(waiting.fired(), `${name}: the wait happened`);
      assert.equal(refused.status, "session", name);
      assert.equal(await s.db.participantWithdrawal.count({ where: { [field]: itemId } }), 0, `${name}: nothing was recorded`);
      assert.equal((await s.db.providerDelivery.findUnique({ where: { [field]: itemId } })).status, "HELD", `${name}: the delivery is untouched`);
      // A live session at the decision withdraws it (the control).
      const live = await participantBrowser(s);
      const done = await store.withdraw({ tokenHash: tokenDigest(live.cookie(PARTICIPANT_SESSION)), accountId: A.id, draftId, clock });
      assert.equal(done.status, "withdrawn", name);
      assert.equal((await s.db.providerDelivery.findUnique({ where: { [field]: itemId } })).status, "CANCELLED", name);
    }
  });
});

describe("program responses through DOC review", () => {
  for (const application of [true, false]) it("gates, reviews and delivers a " + (application ? "waitlist update" : "question reply"), async t => {
    const s = await scene(t);
    let q;
    if (application) q = await approvedApplication(s);
    else {
      await authorizeQuestionReview(s);
      q = await queuedQuestion(s);
      q.b = await station(s, s.officer);
      await decideQuestion(q.b, q.item.id);
    }
    const delivery = await deliveryOf(s, application ? "applicationReviewItemId" : "inquiryReviewItemId", q.item.id);
    const inbox = await inboxOf(s, delivery.id);
    const actor = s.people.intake;
    const message = "Please check the schedule next Monday. <b>Safe</b>";
    const respond = (seq, who = actor, category = application ? "Waitlisted" : "Reply") =>
      send(s.w, ITEM(inbox.id) + "/reply", who, { csrf: s.w.ptoken("reply", inbox.id + "-" + seq, who.session), sequence: String(seq), category, body: message, confirm: "yes" });
    assert.equal((await respond(1)).status, 403);
    await page(s.w, ITEM(inbox.id), actor);
    await acknowledge(s, actor, inbox.id);
    assert.match((await page(s.w, ITEM(inbox.id), actor)).html, /Send for DOC review/);
    assert.equal((await respond(1, s.people.manager)).status, 403);
    if (!application) assert.equal((await respond(1, actor, "Waitlisted")).status, 409);
    const sent = await respond(1);
    assert.equal(sent.status, 303, text(sent.html).slice(0, 200));
    assert.equal((await respond(1)).status, 409);
    const queue = "/staff/queue/" + SAGUARO;
    const check = async (outcome) => {
      const current = await s.db.providerReply.findFirstOrThrow({ where: { outcome: null } });
      const path = queue + "/responses/" + current.id;
      const decideReply = () => q.b.post(path, { csrf: actionToken("staff-reply-" + SAGUARO + "-" + current.id, q.b.cookie(DOC_SESSION)), outcome, reason: "Checked participant and program", confirm: "yes" });
      const list = await q.b.get(queue);
      assert.ok(list.html.includes(path), text(list.html).slice(0,300));
      assert.ok(!list.html.includes("next Monday"));
      assert.ok(!(await participantText(q.p)).includes("next Monday"));
      assert.equal((await decideReply()).status, 403);
      const open = await q.b.get(path);
      assert.equal(open.status, 200);
      assert.match(open.html, /next Monday.*&lt;b&gt;/);
      assert.equal((await decideReply()).status, 200);
      assert.equal((await decideReply()).status, 409);
    };
    await check("Returned");
    assert.ok(!(await participantText(q.p)).includes("next Monday"));
    assert.equal((await respond(1)).status, 409);
    assert.equal((await respond(2)).status, 303);
    await check("Approved");
    const visible = await q.p.get("/participant");
    assert.match(visible.html, /next Monday.*&lt;b&gt;/);
    assert.ok(!visible.html.includes("Checked participant and program"));
    assert.equal(await s.db.providerReplyOpen.count(), 2);
  });
});
describe("withdrawal after delivery", () => {
  for (const application of [true,false]) it("requires fresh intent, reviewed notice and separate receipt for " + (application ? "application" : "question"), async t => {
    const s = await scene(t);
    if (!application) await authorizeQuestionReview(s);
    const q = application ? await approvedApplication(s) : await queuedQuestion(s);
    const { p, draftId, item } = q;
    const b = q.b ?? await station(s, s.officer);
    if (!application) await decideQuestion(b, item.id);
    const delivered = await deliveryOf(s, application ? "applicationReviewItemId" : "inquiryReviewItemId", item.id);
    const inbox = await inboxOf(s, delivered.id);
    const actor = s.people.intake;
    const base = (application ? "/participant/applications/" : "/participant/questions/") + draftId;
    const url = application ? base + "/review" : base;
    const csrf = actionToken((application ? "application" : "inquiry") + ":withdraw:" + draftId + ":" + inbox.id, p.cookie(PARTICIPANT_SESSION));
    assert.ok((await p.get(url)).html.includes(csrf));
    const request = confirm => p.post(base + "/withdraw", { csrf, inboxId: inbox.id, confirm });
    assert.equal((await request("no")).status,403);
    assert.equal(await s.db.deliveryWithdrawal.count(),0);
    assert.match((await request("yes")).html,/Withdrawal requested/);
    await request("yes");
    assert.equal(await s.db.deliveryWithdrawal.count(),1);
    assert.ok(!(await page(s.w, ITEM(inbox.id), actor)).html.includes("Acknowledge withdrawal"));
    const queue = "/staff/queue/" + SAGUARO;
    const path = queue + "/withdrawals/" + inbox.id;
    assert.ok((await b.get(queue)).html.includes(path));
    const review = () => b.post(path, { csrf: actionToken("staff-withdrawal-" + SAGUARO + "-" + inbox.id,b.cookie(DOC_SESSION)), confirm:"yes", reason:"Internal review only" });
    assert.equal((await review()).status,200);
    assert.equal((await review()).status,409);
    const opened = await page(s.w, ITEM(inbox.id), actor);
    assert.ok(opened.html.includes("Acknowledge withdrawal"),text(opened.html).slice(0,200));
    assert.ok(!opened.html.includes("Internal review only"));
    const stamp = (await s.db.deliveryWithdrawal.findFirstOrThrow()).deliveredAt.toISOString();
    const receipt = () => send(s.w, ITEM(inbox.id) + "/withdrawal", actor, { stamp, csrf:s.w.ptoken("withdrawal",inbox.id + "-" + stamp,actor.session) });
    assert.equal((await receipt()).status,303);
    assert.equal((await receipt()).status,403);
    assert.match((await p.get(url)).html,/Withdrawal acknowledged/);
    const close = program => b.post(path, { csrf: actionToken("staff-close-" + SAGUARO + "-" + inbox.id,b.cookie(DOC_SESSION)), action:"close", participant:"yes", program, confirm:"yes", reason:"Private closure record" });
    assert.equal((await close("no")).status,409);
    assert.equal((await close("yes")).status,200);
    assert.equal((await close("yes")).status,409);
    const finished = await p.get(url);
    assert.match(text(finished.html),/Withdrawal complete/);
    assert.ok(!finished.html.includes("Private closure record"));
    if (application) {
      const previous = await s.db.participantApplicationDraft.findUniqueOrThrow({ where: { id: draftId } });
      assert.ok(previous.closedAt);
      const next = await s.db.participantApplicationDraft.create({ data: { accountId: previous.accountId, programLocationId: previous.programLocationId, formVersionId: previous.formVersionId, createdAt: previous.closedAt, lastEditedAt: previous.closedAt } });
      assert.notEqual(next.id, draftId);
    }
  });
});

describe("versioned housing offers", () => {
  for (const kind of ["Proceed", "Decline", "Question"]) it("reviews " + kind + " on the exact offer and protects placement", async t => {
    const s = await scene(t);
    const { b, p, draftId, item } = await approvedApplication(s);
    const delivered = await deliveryOf(s, "applicationReviewItemId", item.id);
    const inbox = await inboxOf(s, delivered.id);
    const actor = s.people.intake;
    await page(s.w, ITEM(inbox.id), actor);
    await acknowledge(s, actor, inbox.id);
    const queue = "/staff/queue/" + SAGUARO;
    const offer = async seq => {
      const sent = await send(s.w, ITEM(inbox.id) + "/reply", actor, {
        csrf: s.w.ptoken("reply", inbox.id + "-" + seq, actor.session), sequence: String(seq),
        category: "Offer", body: "$175 each week", conditions: "Intake meeting", arrival: "Front office at 10", deadline: "2030-09-11T12:00", confirm: "yes",
      });
      assert.equal(sent.status,303,text(sent.html).slice(0,250));
      const r = await s.db.providerReply.findFirstOrThrow({ where: { outcome: null } });
      const path = queue + "/responses/" + r.id;
      assert.match((await b.get(path)).html, /Front office at 10/);
      assert.equal((await b.post(path, { csrf: actionToken("staff-reply-" + SAGUARO + "-" + r.id, b.cookie(DOC_SESSION)), outcome: "Approved", reason: "Reviewed terms", confirm: "yes" })).status,200);
      return r.id;
    };
    const base = "/participant/applications/" + draftId;
    const answer = (id, revision = "0") => p.post(base + "/offer", { csrf: actionToken("application:offer:" + draftId + ":" + id + ":" + revision, p.cookie(PARTICIPANT_SESSION)), offerId: id, revision, kind, question: kind === "Question" ? "Will the bus stop nearby?" : "", confirm: "yes" });
    const first = await offer(1);
    const review = await p.get(base + "/review");
    assert.match(review.html, /Record response for review/);
    const id = await offer(2);
    if (kind === "Question") {
      const end = Date.parse("2030-09-11T12:00-07:00");
      for (const [hours, expected] of [[49,0],[48,1],[48,0],[24,1],[0,1],[0,0]]) {
        assert.equal(await postOfferReminders(s.db, new Date(end - hours * HOUR)), expected);
      }
      assert.equal(await s.db.offerReminder.count({ where: { offerId:first } }),0);
    }
    assert.equal((await answer(first)).status,409);
    await s.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
    const acted = await answer(id);
    assert.equal(acted.status,303,text(acted.html).slice(0,260));
    assert.equal((await answer(id)).status,409);
    assert.doesNotMatch((await page(s.w,ITEM(inbox.id),actor)).html,/Participant chose/);
    const r = await s.db.offerResponse.findFirstOrThrow();
    const path = queue + "/offers/" + r.id;
    const post = (action, fields) => b.post(path + "/" + action, { csrf: actionToken("staff-offer-" + action + "-" + SAGUARO + "-" + r.id,b.cookie(DOC_SESSION)),confirm:"yes",...fields });
    assert.ok((await b.get(queue)).html.includes(path));
    assert.equal((await b.get(path)).status,200);
    const plan = { participant:"yes",provider:"yes",external:"yes",authorization:"External step documented privately",transport:"Pending",cost:"Unconfirmed",arrival:"10 am",arrangements:"Confirm a ride",revision:"0" };
    assert.equal((await post("placement",plan)).status,403);
    assert.equal((await post("decide",{outcome:"Approved",reason:"Reviewed obligations"})).status,200);
    assert.ok((await page(s.w,ITEM(inbox.id),actor)).html.includes("Participant chose " + kind));
    assert.equal(await s.db.placementEvent.count(),0);
    if (kind !== "Proceed") {
      assert.equal((await post("placement",plan)).status,403);
      return;
    }
    assert.match((await b.get(path)).html,/Record coordinated placement/);
    assert.equal((await post("placement",{...plan,external:"no"})).status,409);
    assert.equal((await post("placement",plan)).status,200);
    assert.equal((await post("placement",plan)).status,409);
    const visible = await participantText(p);
    assert.match(visible,/Transportation: Pending/);
    assert.ok(!visible.includes(plan.authorization));
    assert.equal((await post("placement",{...plan,transport:"Arranged",revision:"1"})).status,200);
    assert.match(await participantText(p),/Transportation: Arranged/);
  });
});
