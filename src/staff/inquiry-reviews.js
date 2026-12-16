// DOC review decisions on participant questions already in the facility queue (PRD sections 3, 6, 12 and 13; AC07;
// wireframes 11 and 12).
//
// Who may review: a COIII whose current assignment at the participant's CURRENT facility carries an open review
// authorization from that facility's supervisor (src/staff/review-authority.js). Submitting the question, owning a task,
// a supervisor or administrator role, or the capability-management delegation never grants it. Under the facility's
// independence policy (facilities.independent_inquiry_review) the COIII who entered the question into review cannot
// review it; with the default policy they may. Both rules apply to opening the question and to deciding it.
//
// What a reviewer reads is the fixed submitted version on the review item (topic and text), never the participant's
// question row, so a private draft can never reach this page. Each opening of that content writes one access-log row
// (actor, permission and assignment used, facility, record, action, time; no content) in the same transaction as the
// read, so content is never shown without its log row. A reviewer who is not eligible sees no content and logs nothing.
//
// The scope (lockReviewScope): the participant's account and profile (their current facility), the review item (for a
// decision), the reviewer's COIII assignment and review authorization, the facility and agency (status and policy), and
// the reviewer's session and workstation grant. Opening the content and deciding both take these locks first, then read
// the clock again and re-verify the session and workstation (recheck), and judge at that one reading, with every row it
// depends on held: the participant's current facility, reviewer authority and independence. Under PostgreSQL's default
// Read Committed isolation, a transfer, revocation, suspension, policy change, sign-out or grant revocation therefore
// either committed before the locks were granted (and the recheck sees it, so nothing is read or logged) or waits until
// this transaction ends. The earlier checks only choose between the denial, the barred page and the locked path.
//
// A decision (approve for delivery, return for correction, reject) needs a reason and the reviewer's confirmation of
// the checks. After the locks and recheck it also requires the item to be still awaiting review. It records exactly one
// decision row and moves the item's status to that outcome, once. The submitted version, the consumed consent, the
// queue-entry time and the due time are never touched. An approval for delivery also creates the item's one delivery in
// the same transaction (src/delivery/service.js); delivery itself is a separate step that rechecks everything later. A
// question the participant withdrew before any decision can no longer be read or decided.
import { dateTime } from "../catalog/format.js";
import { topicLabel } from "../participant/inquiry-drafts.js";
import { StaffProblem, changed, denied, holds, idPattern } from "./common.js";
import { participantAt, recipientFields, recipientOf } from "./inquiry-submissions.js";
import { facilityReviewers, reviewAuthority } from "./review-authority.js";
import { lockSession } from "./transaction.js";
import { createDeliveryFor, reopenDelivery } from "../delivery/service.js";
import { deliveryState, reasonText } from "../delivery/rules.js";

// Locks (these may wait), always in this order: the participant's account and profile, the review item (a decision
// only, FOR UPDATE), the reviewer's own COIII assignment here and its review authorization, the facility and agency,
// then the reviewer's session and workstation grant. The caller calls recheck() afterwards and judges everything again.
export async function lockReviewScope(tx, { participantId, itemId = null, actorId, facilityId, token }) {
  await tx.$queryRaw`
    SELECT account.id FROM accounts AS account JOIN participant_profiles AS profile ON profile.account_id = account.id
    WHERE account.id = ${participantId}::uuid FOR SHARE OF account, profile`;
  if (itemId) await tx.$queryRaw`SELECT id FROM inquiry_review_items WHERE id = ${itemId}::uuid FOR UPDATE`;
  await tx.$queryRaw`
    SELECT id FROM access_assignments
    WHERE account_id = ${actorId}::uuid AND facility_id = ${facilityId}::uuid AND permission_group = 'COIII' AND scope_type = 'FACILITY'
    FOR SHARE`;
  await tx.$queryRaw`
    SELECT id FROM inquiry_review_authorizations
    WHERE account_id = ${actorId}::uuid AND facility_id = ${facilityId}::uuid
    FOR SHARE`;
  await tx.$queryRaw`
    SELECT facility.id FROM facilities AS facility JOIN agencies AS agency ON agency.id = facility.agency_id
    WHERE facility.id = ${facilityId}::uuid FOR SHARE OF facility, agency`;
  await lockSession(tx, token);
}

export const OUTCOMES = Object.freeze({
  approve: "APPROVED_FOR_DELIVERY",
  return: "RETURNED_FOR_CORRECTION",
  reject: "REJECTED",
});
export const OUTCOME_LABELS = Object.freeze({
  APPROVED_FOR_DELIVERY: "Approved for delivery",
  RETURNED_FOR_CORRECTION: "Returned for correction",
  REJECTED: "Rejected",
});
export const REASON_MAX = 1000;
// Control characters other than line feed and tab (the database CHECK refuses the same set).
const CONTROL = /[\u0001-\u0008\u000B-\u001F\u007F]/;

// The decision form's reason: line breaks normalized, trimmed. `typed` is what to show again; `clean` is storable or "".
export function readReason(value) {
  const typed = (typeof value === "string" ? value : "").replace(/\r\n?/g, "\n").slice(0, REASON_MAX + 200);
  const text = typed.trim();
  return { typed, clean: text.length >= 1 && text.length <= REASON_MAX && !CONTROL.test(text) ? text : "" };
}

// What may be read about an item before eligibility is established: scope, attribution and times. No topic or text.
const scopeFields = {
  id: true, accountId: true, status: true, submittedById: true, submittedAt: true, reviewDueAt: true,
  account: { select: { displayName: true, docNumber: true, category: true, isFictional: true, participantProfile: { select: { currentFacilityId: true } } } },
  submittedBy: { select: { displayName: true } },
};
// The fixed submitted version and its consent, read only for an eligible reviewer, after the access is logged.
const contentFields = {
  topic: true, question: true,
  programLocation: { select: recipientFields },
  consent: { select: { approvedAt: true, expiresAt: true, endedAt: true } },
  decision: { select: { outcome: true, reason: true, decidedAt: true, reviewerSubmitted: true, independentReviewRequired: true, reviewer: { select: { displayName: true } } } },
};

const atFacility = (item, facilityId) => item.account.category === "PARTICIPANT" && item.account.isFictional &&
  item.account.participantProfile?.currentFacilityId === facilityId;

const INDEPENDENT_MESSAGE = "This facility requires an independent reviewer. You entered this question into DOC review, so a different authorized reviewer must review it.";

// Whether this actor may review this item now, at this facility. Read inside the caller's transaction (after its locks).
async function eligibility(tx, actor, facilityId, item, now) {
  const authority = await reviewAuthority(tx, actor, facilityId, now);
  if (!authority) return { ok: false, key: "no-authority" };
  const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { independentInquiryReview: true } });
  const reviewerSubmitted = item.submittedById === actor.id;
  const independent = facility?.independentInquiryReview === true;
  if (independent && reviewerSubmitted) return { ok: false, key: "independent", independent, reviewerSubmitted };
  return { ok: true, authority, independent, reviewerSubmitted };
}

const decisionView = (decision) => decision && {
  outcome: decision.outcome, label: OUTCOME_LABELS[decision.outcome], reason: decision.reason, decidedAt: decision.decidedAt,
  reviewer: decision.reviewer.displayName, reviewerSubmitted: decision.reviewerSubmitted, independentReviewRequired: decision.independentReviewRequired,
};

// The queue's review sections for one facility (participants currently there), read inside the caller's transaction.
// Previews only: participant, task, entry, due time and status; never the topic or text.
export async function facilityReviews(tx, actor, facilityId, now) {
  const [authority, facility, reviewers, awaiting, decided] = await Promise.all([
    reviewAuthority(tx, actor, facilityId, now),
    tx.facility.findUnique({ where: { id: facilityId }, select: { independentInquiryReview: true } }),
    facilityReviewers(tx, facilityId, now),
    tx.inquiryReviewItem.findMany({
      where: { status: "AWAITING_REVIEW", account: participantAt(facilityId), withdrawal: { is: null } },
      orderBy: [{ reviewDueAt: "asc" }, { id: "asc" }],
      select: { id: true, submittedAt: true, reviewDueAt: true, submittedById: true, account: { select: { displayName: true, docNumber: true } }, submittedBy: { select: { displayName: true } } },
    }),
    tx.inquiryReviewItem.findMany({
      where: { OR: [{ status: { not: "AWAITING_REVIEW" } }, { withdrawal: { isNot: null } }], account: participantAt(facilityId) },
      orderBy: [{ decision: { decidedAt: "desc" } }, { id: "desc" }], take: 10,
      select: {
        id: true, submittedById: true, account: { select: { displayName: true, docNumber: true } },
        decision: { select: { outcome: true, decidedAt: true, reviewer: { select: { displayName: true } } } },
        withdrawal: { select: { withdrawnAt: true } },
        delivery: { select: { status: true, holdReason: true, deliveredAt: true, nextAttemptAt: true, attempts: true, inboxItem: { select: { acknowledgment: { select: { acknowledgedAt: true } } } } } },
      },
    }),
  ]);
  const independent = facility?.independentInquiryReview === true;
  const blockedForMe = (item) => independent && item.submittedById === actor.id;
  return {
    canReview: !!authority, independentReview: independent,
    reviewQuestions: awaiting.map((item) => {
      const others = [...reviewers].some((id) => id !== item.submittedById);
      return {
        id: item.id, name: item.account.displayName, docNumber: item.account.docNumber, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt,
        submittedBy: item.submittedBy.displayName, overdue: +now > +item.reviewDueAt,
        canOpen: !!authority && !blockedForMe(item),
        needsOther: !!authority && blockedForMe(item),
        noEligibleReviewer: independent ? !others : reviewers.size === 0,
      };
    }),
    decidedQuestions: decided.map((item) => deliveryRow(item, { authority, blockedForMe })),
  };
}

// One row of the queue's decided list (see src/staff/application-reviews.js): the decision and where its delivery stands,
// or the participant's withdrawal.
const deliveryRow = (item, { authority, blockedForMe }) => {
  const ack = item.delivery?.inboxItem?.acknowledgment ?? null;
  const state = item.delivery ? deliveryState(item.delivery, ack) : null;
  return {
    id: item.id, name: item.account.displayName, docNumber: item.account.docNumber,
    outcome: !item.withdrawal ? OUTCOME_LABELS[item.decision.outcome] : item.decision ? `${OUTCOME_LABELS[item.decision.outcome]} · Withdrawn by the participant` : "Withdrawn by the participant",
    decidedAt: item.decision?.decidedAt ?? item.withdrawal?.withdrawnAt ?? null, reviewer: item.decision?.reviewer.displayName ?? null,
    canOpen: !!authority && !blockedForMe(item) && !item.withdrawal,
    delivery: state && {
      key: state.key, label: state.label, deliveredAt: item.delivery.deliveredAt, acknowledgedAt: ack?.acknowledgedAt ?? null, nextAttemptAt: item.delivery.nextAttemptAt,
      reason: item.delivery.holdReason ? reasonText(item.delivery.holdReason, "staff") : null,
      canRetry: !!authority && ["HELD", "FAILED"].includes(item.delivery.status),
    },
    withdrawnAt: item.withdrawal?.withdrawnAt ?? null,
  };
};

export function createInquiryReviews({ read, atomic, delivery }) {
  async function facilityOf(tx, actor, facilityId) {
    if (!holds(actor, "COIII", facilityId)) throw denied();
    const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, name: true, independentInquiryReview: true } });
    if (!facility) throw denied();
    return facility;
  }

  async function scopedItem(tx, facilityId, itemId) {
    const item = await tx.inquiryReviewItem.findUnique({ where: { id: itemId }, select: scopeFields });
    if (!item || !atFacility(item, facilityId)) throw denied();
    return item;
  }

  // The page, for an eligible reviewer: logs the access, then reads the fixed submitted version.
  async function openForReview(tx, actor, facility, item, check, now) {
    // A participant who withdrew (before a decision, or after approval but before delivery) took the question back: its content
    // is not shown and nothing is logged as opened. Who decided what, and the delivery's state, stay visible.
    const withdrawal = await tx.participantWithdrawal.findUnique({ where: { inquiryReviewItemId: item.id }, select: { withdrawnAt: true } });
    if (withdrawal) {
      const decision = await tx.inquiryReviewDecision.findUnique({
        where: { reviewItemId: item.id },
        select: { outcome: true, reason: true, decidedAt: true, reviewerSubmitted: true, independentReviewRequired: true, reviewer: { select: { displayName: true } } },
      });
      const stage = decision ? `after it was decided (${OUTCOME_LABELS[decision.outcome]}), before it was delivered` : "before it was decided";
      return {
        facility: { id: facility.id, name: facility.name }, name: actor.displayName,
        blocked: `The participant withdrew this question on ${dateTime(withdrawal.withdrawnAt)}, ${stage}. Its content isn't shown and it can't be decided or delivered.`,
        item: {
          id: item.id, participant: { name: item.account.displayName, docNumber: item.account.docNumber }, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt,
          withdrawnAt: withdrawal.withdrawnAt, decision: decisionView(decision), delivery: await deliveryFacts(tx, item.id),
        },
      };
    }
    await tx.sensitiveAccessEvent.create({ data: {
      actorId: actor.id, permissionGroup: "COIII", assignmentId: check.authority.assignmentId, facilityId: facility.id,
      recordType: "INQUIRY_REVIEW_ITEM", recordId: item.id, action: "OPENED_FOR_REVIEW", occurredAt: now,
    } });
    const content = await tx.inquiryReviewItem.findUnique({ where: { id: item.id }, select: contentFields });
    return {
      facility: { id: facility.id, name: facility.name }, name: actor.displayName, blocked: null,
      item: {
        id: item.id, participant: { name: item.account.displayName, docNumber: item.account.docNumber },
        recipient: recipientOf(content.programLocation), topic: topicLabel(content.topic), question: content.question,
        approvedAt: content.consent.approvedAt, consentExpiresAt: content.consent.expiresAt,
        submittedAt: item.submittedAt, submittedBy: item.submittedBy.displayName, reviewDueAt: item.reviewDueAt, overdue: +now > +item.reviewDueAt,
        reviewerSubmitted: check.reviewerSubmitted, independentReview: check.independent,
        decision: decisionView(content.decision),
        delivery: await deliveryFacts(tx, item.id),
      },
    };
  }

  // Where an approved question's delivery stands, for the review page (no content): the state, its times and the reason.
  async function deliveryFacts(tx, itemId) {
    const row = await tx.providerDelivery.findUnique({
      where: { inquiryReviewItemId: itemId },
      select: { status: true, holdReason: true, deliveredAt: true, nextAttemptAt: true, attempts: true, inboxItem: { select: { acknowledgment: { select: { acknowledgedAt: true } } } } },
    });
    if (!row) return null;
    const ack = row.inboxItem?.acknowledgment ?? null;
    return { ...deliveryState(row, ack), deliveredAt: row.deliveredAt, acknowledgedAt: ack?.acknowledgedAt ?? null, nextAttemptAt: row.nextAttemptAt, attempts: row.attempts, reason: row.holdReason ? reasonText(row.holdReason, "staff") : null, canRetry: ["HELD", "FAILED"].includes(row.status) };
  }

  const service = {
    // The review page (wireframe 12). A COIII here without review authority gets the uniform denial. A reviewer barred
    // by the independence policy sees why, with no question content, and nothing is logged. Content is read and logged
    // only after the review scope is locked and every check is made again at one fresh reading (see the header).
    async reviewPage(token, facilityId, itemId) {
      if (!idPattern.test(facilityId) || !idPattern.test(itemId)) throw denied();
      return read(token, async (tx, firstActor, firstNow, recheck) => {
        const barred = (facility, actor, item) => ({
          facility: { id: facility.id, name: facility.name }, name: actor.displayName, blocked: INDEPENDENT_MESSAGE,
          item: { id: item.id, participant: { name: item.account.displayName, docNumber: item.account.docNumber }, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt, decision: null },
        });
        // A first look, which only chooses the path: denial, the barred page (no content), or the locked read.
        const firstFacility = await facilityOf(tx, firstActor, facilityId);
        const first = await scopedItem(tx, facilityId, itemId);
        const firstCheck = await eligibility(tx, firstActor, facilityId, first, firstNow);
        if (firstCheck.key === "no-authority") throw denied();
        if (firstCheck.key === "independent") return barred(firstFacility, firstActor, first);

        await lockReviewScope(tx, { participantId: first.accountId, actorId: firstActor.id, facilityId, token });
        const { actor, now } = await recheck();
        const facility = await facilityOf(tx, actor, facilityId);
        const item = await scopedItem(tx, facilityId, itemId);
        const check = await eligibility(tx, actor, facilityId, item, now);
        if (check.key === "no-authority") throw denied();
        if (check.key === "independent") return barred(facility, actor, item);
        return openForReview(tx, actor, facility, item, check, now);
      });
    },

    // Records the decision and, for an approval for delivery, its delivery (see decide).
    async decideRecorded({ token, facilityId, itemId, outcome, reason, confirmed }) {
      if (!idPattern.test(facilityId) || !idPattern.test(itemId)) throw denied();
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        // Who may act at all, before anything about the form is judged: an ineligible reviewer gets a denial, not
        // field errors.
        await facilityOf(tx, firstActor, facilityId);
        const first = await scopedItem(tx, facilityId, itemId);
        const firstCheck = await eligibility(tx, firstActor, facilityId, first, firstNow);
        if (firstCheck.key === "no-authority") throw denied();
        if (firstCheck.key === "independent") throw changed(`${INDEPENDENT_MESSAGE} Your decision was not recorded.`);

        const fields = {};
        const status = Object.hasOwn(OUTCOMES, outcome) ? OUTCOMES[outcome] : null;
        if (!status) fields.outcome = "Choose an outcome.";
        const { clean } = readReason(reason);
        if (!clean) fields.reason = `Enter a reason of up to ${REASON_MAX} characters. The participant sees it.`;
        if (confirmed !== true) fields.confirm = "Confirm that you checked authority, exact-version consent, required content and applicable communication rules.";
        if (Object.keys(fields).length) throw new StaffProblem("invalid", "Check the highlighted fields.", fields);

        await lockReviewScope(tx, { participantId: first.accountId, itemId, actorId: firstActor.id, facilityId, token });

        // The decision, at a reading taken after every lock was granted, with the session and workstation verified again.
        const { actor, now } = await recheck();
        await facilityOf(tx, actor, facilityId);
        const item = await scopedItem(tx, facilityId, itemId);
        const check = await eligibility(tx, actor, facilityId, item, now);
        if (check.key === "no-authority") throw denied();
        if (check.key === "independent") throw changed(`${INDEPENDENT_MESSAGE} Your decision was not recorded.`);
        if (await tx.participantWithdrawal.findUnique({ where: { inquiryReviewItemId: itemId }, select: { id: true } })) {
          throw changed("The participant withdrew this question, so it can't be decided. Nothing was recorded.");
        }
        if (item.status !== "AWAITING_REVIEW") {
          const done = await tx.inquiryReviewDecision.findUnique({ where: { reviewItemId: itemId }, select: { outcome: true, decidedAt: true, reviewer: { select: { displayName: true } } } });
          throw changed(`This question was already decided: ${OUTCOME_LABELS[done.outcome]} by ${done.reviewer.displayName} on ${dateTime(done.decidedAt)}. Your decision was not recorded.`);
        }

        await tx.inquiryReviewDecision.create({ data: {
          reviewItemId: itemId, outcome: status, reason: clean, reviewerId: actor.id, reviewerAssignmentId: check.authority.assignmentId,
          reviewAuthorizationId: check.authority.authorizationId, facilityId, independentReviewRequired: check.independent,
          reviewerSubmitted: check.reviewerSubmitted, decidedAt: now,
        } });
        const moved = await tx.inquiryReviewItem.updateMany({ where: { id: itemId, status: "AWAITING_REVIEW" }, data: { status } });
        if (moved.count !== 1) throw changed("This question changed while your decision was being recorded. Nothing was recorded.");
        // Approval for delivery carries its own delivery, created in this transaction (due now). Delivery itself is a
        // separate step, attempted after this commit.
        let deliveryId = null;
        if (status === "APPROVED_FOR_DELIVERY") {
          const consent = await tx.inquiryReviewItem.findUnique({ where: { id: itemId }, select: { consent: { select: { contentDigest: true } } } });
          deliveryId = await createDeliveryFor(tx, {
            kind: "INQUIRY", itemId, accountId: item.accountId, programLocationId: (await tx.inquiryReviewItem.findUnique({ where: { id: itemId }, select: { programLocationId: true } })).programLocationId,
            contentDigest: consent.consent.contentDigest, now,
          });
        }
        return { name: item.account.displayName, outcome: status, label: OUTCOME_LABELS[status], decidedAt: now, deliveryId };
      });
    },

    // A reviewer with question review authority asks for another round of delivery attempts for a held or failed item.
    async retryQuestionDelivery({ token, facilityId, itemId }) {
      if (!idPattern.test(facilityId) || !idPattern.test(itemId)) throw denied();
      const result = await atomic(token, async (tx, firstActor, firstNow, recheck) => {
        await facilityOf(tx, firstActor, facilityId);
        const first = await scopedItem(tx, facilityId, itemId);
        if ((await eligibility(tx, firstActor, facilityId, first, firstNow)).key === "no-authority") throw denied();
        await lockReviewScope(tx, { participantId: first.accountId, itemId, actorId: firstActor.id, facilityId, token });
        const { actor, now } = await recheck();
        await facilityOf(tx, actor, facilityId);
        const item = await scopedItem(tx, facilityId, itemId);
        if ((await eligibility(tx, actor, facilityId, item, now)).key === "no-authority") throw denied();
        const reopened = await reopenDelivery(tx, { kind: "INQUIRY", itemId, now });
        if (!reopened) throw changed("This delivery isn't held or failed any more, so there is nothing to retry. Check its current status.");
        return { name: item.account.displayName, deliveryId: reopened, actorId: actor.id };
      });
      const attempt = await delivery.attempt(result.deliveryId, { trigger: "RETRY_REQUESTED", actorId: result.actorId });
      return { name: result.name, attempt };
    },
  };
  const { decideRecorded, ...exposed } = service;
  return {
    ...exposed,
    // Records one decision. `outcome` is approve, return or reject; `confirmed` is the checks box. The first delivery
    // attempt for an approval runs after the decision commits, as its own step, and never changes the decision.
    async decide(input) {
      const decided = await decideRecorded(input);
      if (decided.deliveryId) decided.delivery = await delivery.attempt(decided.deliveryId);
      return decided;
    },
  };
}
