// DOC review decisions on participant applications already in the facility queue (PRD sections 3, 6, 11, 12 and 13; AC05,
// AC06; wireframes 11 and 12). It follows the question review design (src/staff/inquiry-reviews.js) with its own
// permission, policy and tables, so nothing about question review is widened.
//
// Who may review: a COIII whose current assignment at the participant's CURRENT facility carries an open APPLICATION
// review authorization from that facility's supervisor (src/staff/application-review-authority.js). Question review
// authority, submitting the application, owning a task, a supervisor or administrator role, or the capability-management
// delegation never grants it. Under the facility's application independence policy (facilities.independent_application_
// review) the COIII who entered the application into review cannot review it; with the default policy they may, and the
// overlap is recorded with the decision. Both rules apply to opening the application and to deciding it.
//
// What a reviewer reads is the exact submitted version: the application row the review item names (still locked as
// SUBMITTED, or RETURNED after a return), on the item's recipient and form version, with its saved information and
// answers. A DRAFT or APPROVED row can never match, so a participant's private draft cannot reach this page. The content
// digest the participant approved is recomputed and compared first; a version that does not match is not shown and cannot
// be decided. Each opening of that content writes one access-log row (actor, permission and assignment used, facility,
// record, action, time; no content) in the same transaction as the read, so content is never shown without its log row.
// A reviewer who is not eligible sees no content and logs nothing.
//
// The scope (lockReviewScope), always in this order: the participant's account and profile (their current facility), the
// application row and the review item (a decision only, FOR UPDATE; the participant's own approval, Make changes and
// correction and staff submission lock the application row before anything else, too), the reviewer's COIII assignment and
// application review authorization, the facility and agency (status and policy), then the reviewer's workstation grant and
// session (lockSession: grant first, then session). The caller then calls recheck(), which reads the clock again and
// verifies the session, account, assignments and workstation grant at that reading, and judges everything at it, with
// every row it depends on held. Under PostgreSQL's default Read Committed isolation a transfer, revocation, suspension,
// policy change, sign-out or grant revocation therefore either committed before the locks were granted (and the recheck
// sees it, so nothing is read or logged) or waits until this transaction ends. The earlier look only chooses between the
// denial, the barred page and the locked path.
//
// A decision (approve for delivery, return for correction, reject) needs a reason and the reviewer's confirmation of the
// checks. After the locks and recheck it also requires the item to be still awaiting review and the submitted version to
// still match the participant's approval. It records exactly one decision row and moves the item's status to that outcome,
// once. A return also moves the participant's application row from SUBMITTED to RETURNED in the same transaction (the
// database refuses that move without a recorded return decision); the submitted answers are never edited. Approval for
// delivery and rejection leave the application row SUBMITTED. The submitted version, the consumed consent, the queue-entry
// time and the due time are never touched, and nothing is delivered, notified or made readable to a provider.
import { dateTime } from "../catalog/format.js";
import { applicationDigest } from "../applications/consent.js";
import { answerText } from "../participant/application-answers.js";
import { loadSubmittedVersion } from "../participant/application-store.js";
import { PLANNING_FIELDS, planningText, releaseText } from "../participant/planning-fields.js";
import { StaffProblem, changed, denied, holds, idPattern } from "./common.js";
import { OUTCOME_LABELS, OUTCOMES, REASON_MAX, readReason } from "./inquiry-reviews.js";
import { participantAt, recipientFields, recipientOf } from "./inquiry-submissions.js";
import { applicationReviewAuthority, facilityApplicationReviewers } from "./application-review-authority.js";
import { lockSession } from "./transaction.js";
import { createDeliveryFor, reopenDelivery } from "../delivery/service.js";
import { deliveryState, reasonText } from "../delivery/rules.js";

export { OUTCOME_LABELS, OUTCOMES, REASON_MAX, readReason };

// Locks (these may wait), always in this order. The caller calls recheck() afterwards and judges everything again.
export async function lockReviewScope(tx, { participantId, draftId = null, itemId = null, actorId, facilityId, token }) {
  await tx.$queryRaw`
    SELECT account.id FROM accounts AS account JOIN participant_profiles AS profile ON profile.account_id = account.id
    WHERE account.id = ${participantId}::uuid FOR SHARE OF account, profile`;
  if (draftId) await tx.$queryRaw`SELECT id FROM participant_application_drafts WHERE id = ${draftId}::uuid FOR UPDATE`;
  if (itemId) await tx.$queryRaw`SELECT id FROM application_review_items WHERE id = ${itemId}::uuid FOR UPDATE`;
  await tx.$queryRaw`
    SELECT id FROM access_assignments
    WHERE account_id = ${actorId}::uuid AND facility_id = ${facilityId}::uuid AND permission_group = 'COIII' AND scope_type = 'FACILITY'
    FOR SHARE`;
  await tx.$queryRaw`
    SELECT id FROM application_review_authorizations
    WHERE account_id = ${actorId}::uuid AND facility_id = ${facilityId}::uuid
    FOR SHARE`;
  await tx.$queryRaw`
    SELECT facility.id FROM facilities AS facility JOIN agencies AS agency ON agency.id = facility.agency_id
    WHERE facility.id = ${facilityId}::uuid FOR SHARE OF facility, agency`;
  await lockSession(tx, token);
}

// What may be read about an item before eligibility is established: scope, attribution and times. No answers or information.
const scopeFields = {
  id: true, accountId: true, draftId: true, programLocationId: true, formVersionId: true, status: true, submittedById: true, submittedAt: true, reviewDueAt: true,
  account: { select: { displayName: true, docNumber: true, category: true, isFictional: true, participantProfile: { select: { currentFacilityId: true } } } },
  submittedBy: { select: { displayName: true } },
};
// The consent and recipient facts and any recorded decision, read only for an eligible reviewer, after the access is logged.
const contentFields = {
  programLocation: { select: recipientFields },
  formVersion: { select: { versionNumber: true } },
  consent: { select: { approvedAt: true, expiresAt: true, contentDigest: true } },
  decision: { select: { outcome: true, reason: true, decidedAt: true, reviewerSubmitted: true, independentReviewRequired: true, reviewer: { select: { displayName: true } } } },
};

const atFacility = (item, facilityId) => item.account.category === "PARTICIPANT" && item.account.isFictional &&
  item.account.participantProfile?.currentFacilityId === facilityId;

const INDEPENDENT_MESSAGE = "This facility requires an independent reviewer. You entered this application into DOC review, so a different authorized reviewer must review it.";

// Whether this actor may review this item now, at this facility. Read inside the caller's transaction (after its locks).
async function eligibility(tx, actor, facilityId, item, now) {
  const authority = await applicationReviewAuthority(tx, actor, facilityId, now);
  if (!authority) return { ok: false, key: "no-authority" };
  const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { independentApplicationReview: true } });
  const reviewerSubmitted = item.submittedById === actor.id;
  const independent = facility?.independentApplicationReview === true;
  if (independent && reviewerSubmitted) return { ok: false, key: "independent", independent, reviewerSubmitted };
  return { ok: true, authority, independent, reviewerSubmitted };
}

const decisionView = (decision) => decision && {
  outcome: decision.outcome, label: OUTCOME_LABELS[decision.outcome], reason: decision.reason, decidedAt: decision.decidedAt,
  reviewer: decision.reviewer.displayName, reviewerSubmitted: decision.reviewerSubmitted, independentReviewRequired: decision.independentReviewRequired,
};

// The submitted version as the reviewer reads it, in page order. Information fields with no value show as "Not filled in".
const informationOf = (info) => [
  ...PLANNING_FIELDS.map((f) => ({ key: f.key, label: f.label, text: planningText(f, info.values[f.key]) })),
  { key: "release", label: "Release date", text: releaseText(info.release.date, info.release.certainty) },
];
const answersOf = (version) => version.questions.map((q, index) => ({
  number: index + 1, prompt: q.prompt, required: q.required, answer: answerText(q, version.saved.get(q.id)),
}));

// Whether the version read is exactly what the participant approved: the same recipient, form version, information and
// answers as the digest recorded with the consent.
const matchesApproval = (version, consent) => !!version && applicationDigest({
  programLocationId: version.programLocationId, formVersionId: version.formVersionId, info: version.info, answers: version.saved,
}) === consent.contentDigest;

// The queue's application review sections for one facility (participants currently there), read inside the caller's
// transaction. Previews only: participant, task, entry, due time and status; never the information or answers.
export async function facilityApplicationReviews(tx, actor, facilityId, now) {
  const [authority, facility, reviewers, awaiting, decided] = await Promise.all([
    applicationReviewAuthority(tx, actor, facilityId, now),
    tx.facility.findUnique({ where: { id: facilityId }, select: { independentApplicationReview: true } }),
    facilityApplicationReviewers(tx, facilityId, now),
    tx.applicationReviewItem.findMany({
      where: { status: "AWAITING_REVIEW", account: participantAt(facilityId), withdrawal: { is: null } },
      orderBy: [{ reviewDueAt: "asc" }, { id: "asc" }],
      select: {
        id: true, submittedAt: true, reviewDueAt: true, submittedById: true, account: { select: { displayName: true, docNumber: true } },
        submittedBy: { select: { displayName: true } }, draft: { select: { correctsDraftId: true } },
      },
    }),
    tx.applicationReviewItem.findMany({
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
  const independent = facility?.independentApplicationReview === true;
  const blockedForMe = (item) => independent && item.submittedById === actor.id;
  return {
    canReviewApplications: !!authority, independentApplicationReview: independent,
    reviewApplications: awaiting.map((item) => {
      const others = [...reviewers].some((id) => id !== item.submittedById);
      return {
        id: item.id, name: item.account.displayName, docNumber: item.account.docNumber, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt,
        submittedBy: item.submittedBy.displayName, overdue: +now > +item.reviewDueAt, resubmission: item.draft.correctsDraftId !== null,
        canOpen: !!authority && !blockedForMe(item),
        needsOther: !!authority && blockedForMe(item),
        noEligibleReviewer: independent ? !others : reviewers.size === 0,
      };
    }),
    decidedApplications: decided.map((item) => deliveryRow(item, { authority, blockedForMe })),
  };
}

// One row of the queue's decided list: the decision (if any) and, for an item approved for delivery, where its delivery
// stands in plain words (pending, held with the reason, failed, delivered or acknowledged, with times), or the
// participant's withdrawal. A reviewer who may act on a held or failed delivery gets the retry control.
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

export function createApplicationReviews({ read, atomic, delivery }) {
  async function facilityOf(tx, actor, facilityId) {
    if (!holds(actor, "COIII", facilityId)) throw denied();
    const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, name: true } });
    if (!facility) throw denied();
    return facility;
  }

  async function scopedItem(tx, facilityId, itemId) {
    const item = await tx.applicationReviewItem.findUnique({ where: { id: itemId }, select: scopeFields });
    if (!item || !atFacility(item, facilityId)) throw denied();
    return item;
  }

  // The page, for an eligible reviewer: logs the access, then reads the exact submitted version.
  async function openForReview(tx, actor, facility, item, check, now) {
    // A participant who withdrew (before a decision, or after approval but before delivery) took the application back: its content
    // is not shown and nothing is logged as opened. Who decided what, and the delivery's state, stay visible.
    const withdrawal = await tx.participantWithdrawal.findUnique({ where: { applicationReviewItemId: item.id }, select: { withdrawnAt: true } });
    if (withdrawal) {
      const decision = await tx.applicationReviewDecision.findUnique({
        where: { reviewItemId: item.id },
        select: { outcome: true, reason: true, decidedAt: true, reviewerSubmitted: true, independentReviewRequired: true, reviewer: { select: { displayName: true } } },
      });
      const stage = decision ? `after it was decided (${OUTCOME_LABELS[decision.outcome]}), before it was delivered` : "before it was decided";
      return {
        facility: { id: facility.id, name: facility.name }, name: actor.displayName,
        blocked: `The participant withdrew this application on ${dateTime(withdrawal.withdrawnAt)}, ${stage}. Its content isn't shown and it can't be decided or delivered.`,
        item: {
          id: item.id, participant: { name: item.account.displayName, docNumber: item.account.docNumber }, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt,
          withdrawnAt: withdrawal.withdrawnAt, decision: decisionView(decision), delivery: await deliveryFacts(tx, item.id),
        },
      };
    }
    await tx.sensitiveAccessEvent.create({ data: {
      actorId: actor.id, permissionGroup: "COIII", assignmentId: check.authority.assignmentId, facilityId: facility.id,
      recordType: "APPLICATION_REVIEW_ITEM", recordId: item.id, action: "OPENED_FOR_REVIEW", occurredAt: now,
    } });
    const content = await tx.applicationReviewItem.findUnique({ where: { id: item.id }, select: contentFields });
    const version = await loadSubmittedVersion(tx, item);
    const exact = matchesApproval(version, content.consent);
    const earlier = exact && version.correctsDraftId
      ? await tx.applicationReviewDecision.findFirst({
        where: { reviewItem: { draftId: version.correctsDraftId } }, select: { outcome: true, reason: true, decidedAt: true },
      })
      : null;
    return {
      facility: { id: facility.id, name: facility.name }, name: actor.displayName, blocked: null,
      item: {
        id: item.id, participant: { name: item.account.displayName, docNumber: item.account.docNumber },
        recipient: recipientOf(content.programLocation), formVersion: content.formVersion.versionNumber,
        // A version that doesn't match the digest the participant approved is never shown, and can't be decided.
        exact, information: exact ? informationOf(version.info) : [], answers: exact ? answersOf(version) : [],
        approvedAt: content.consent.approvedAt, consentExpiresAt: content.consent.expiresAt,
        submittedAt: item.submittedAt, submittedBy: item.submittedBy.displayName, reviewDueAt: item.reviewDueAt, overdue: +now > +item.reviewDueAt,
        reviewerSubmitted: check.reviewerSubmitted, independentReview: check.independent,
        decision: decisionView(content.decision),
        earlierReturn: earlier && { reason: earlier.reason, decidedAt: earlier.decidedAt },
        delivery: await deliveryFacts(tx, item.id),
      },
    };
  }

  // Where an approved item's delivery stands, for the review page (no content): the state, its times and the reason.
  async function deliveryFacts(tx, itemId) {
    const row = await tx.providerDelivery.findUnique({
      where: { applicationReviewItemId: itemId },
      select: { status: true, holdReason: true, deliveredAt: true, nextAttemptAt: true, attempts: true, inboxItem: { select: { acknowledgment: { select: { acknowledgedAt: true } } } } },
    });
    if (!row) return null;
    const ack = row.inboxItem?.acknowledgment ?? null;
    return { ...deliveryState(row, ack), deliveredAt: row.deliveredAt, acknowledgedAt: ack?.acknowledgedAt ?? null, nextAttemptAt: row.nextAttemptAt, attempts: row.attempts, reason: row.holdReason ? reasonText(row.holdReason, "staff") : null, canRetry: ["HELD", "FAILED"].includes(row.status) };
  }

  const service = {
    // The review page (wireframe 12). A COIII here without application review authority gets the uniform denial. A
    // reviewer barred by the independence policy sees why, with no content, and nothing is logged. Content is read and
    // logged only after the review scope is locked and every check is made again at one fresh reading (see the header).
    async applicationReviewPage(token, facilityId, itemId) {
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

    // Records one decision. `outcome` is approve, return or reject; `confirmed` is the checks box.
    // Records the decision and, for an approval for delivery, its delivery (see decideApplication).
    async decideApplicationRecorded({ token, facilityId, itemId, outcome, reason, confirmed }) {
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

        await lockReviewScope(tx, { participantId: first.accountId, draftId: first.draftId, itemId, actorId: firstActor.id, facilityId, token });

        // The decision, at a reading taken after every lock was granted, with the session and workstation verified again.
        const { actor, now } = await recheck();
        await facilityOf(tx, actor, facilityId);
        const item = await scopedItem(tx, facilityId, itemId);
        const check = await eligibility(tx, actor, facilityId, item, now);
        if (check.key === "no-authority") throw denied();
        if (check.key === "independent") throw changed(`${INDEPENDENT_MESSAGE} Your decision was not recorded.`);
        if (await tx.participantWithdrawal.findUnique({ where: { applicationReviewItemId: itemId }, select: { id: true } })) {
          throw changed("The participant withdrew this application, so it can't be decided. Nothing was recorded.");
        }
        if (item.status !== "AWAITING_REVIEW") {
          const done = await tx.applicationReviewDecision.findUnique({ where: { reviewItemId: itemId }, select: { outcome: true, decidedAt: true, reviewer: { select: { displayName: true } } } });
          throw changed(`This application was already decided: ${OUTCOME_LABELS[done.outcome]} by ${done.reviewer.displayName} on ${dateTime(done.decidedAt)}. Your decision was not recorded.`);
        }
        // The exact version the participant approved, still in place.
        const consent = await tx.applicationReviewItem.findUnique({ where: { id: itemId }, select: { consent: { select: { contentDigest: true } } } });
        const version = await loadSubmittedVersion(tx, item);
        if (!matchesApproval(version, consent.consent) || version.status !== "SUBMITTED") {
          throw changed("The submitted version doesn't match what the participant approved, so a decision can't be recorded. Nothing was recorded.");
        }

        await tx.applicationReviewDecision.create({ data: {
          reviewItemId: itemId, outcome: status, reason: clean, reviewerId: actor.id, reviewerAssignmentId: check.authority.assignmentId,
          reviewAuthorizationId: check.authority.authorizationId, facilityId, independentReviewRequired: check.independent,
          reviewerSubmitted: check.reviewerSubmitted, decidedAt: now,
        } });
        const moved = await tx.applicationReviewItem.updateMany({ where: { id: itemId, status: "AWAITING_REVIEW" }, data: { status } });
        if (moved.count !== 1) throw changed("This application changed while your decision was being recorded. Nothing was recorded.");
        if (status === "RETURNED_FOR_CORRECTION") {
          // The participant's application row stays exactly as submitted; only its status and revision move, so the
          // participant can correct a new draft from it. The database refuses this without the recorded return decision.
          const returned = await tx.participantApplicationDraft.updateMany({
            where: { id: item.draftId, status: "SUBMITTED", revision: version.revision }, data: { status: "RETURNED", revision: version.revision + 1 },
          });
          if (returned.count !== 1) throw changed("This application changed while your decision was being recorded. Nothing was recorded.");
        }
        // Approval for delivery carries its own delivery, created in this transaction (due now). Delivery itself is a
        // separate step, attempted after this commit and rechecking everything at that moment.
        let deliveryId = null;
        if (status === "APPROVED_FOR_DELIVERY") {
          deliveryId = await createDeliveryFor(tx, {
            kind: "APPLICATION", itemId, accountId: item.accountId, programLocationId: item.programLocationId, contentDigest: consent.consent.contentDigest, now,
          });
        }
        return { name: item.account.displayName, outcome: status, label: OUTCOME_LABELS[status], decidedAt: now, deliveryId };
      });
    },

    // A reviewer with application review authority at the participant's current facility asks for another round of
    // delivery attempts for an item that is held or failed. It changes nothing else: the consent, the exact version and
    // every recheck at delivery are unchanged, so a condition that still blocks delivery holds it again.
    async retryApplicationDelivery({ token, facilityId, itemId }) {
      if (!idPattern.test(facilityId) || !idPattern.test(itemId)) throw denied();
      const result = await atomic(token, async (tx, firstActor, firstNow, recheck) => {
        await facilityOf(tx, firstActor, facilityId);
        const first = await scopedItem(tx, facilityId, itemId);
        if ((await eligibility(tx, firstActor, facilityId, first, firstNow)).key === "no-authority") throw denied();
        await lockReviewScope(tx, { participantId: first.accountId, draftId: first.draftId, itemId, actorId: firstActor.id, facilityId, token });
        const { actor, now } = await recheck();
        await facilityOf(tx, actor, facilityId);
        const item = await scopedItem(tx, facilityId, itemId);
        if ((await eligibility(tx, actor, facilityId, item, now)).key === "no-authority") throw denied();
        const reopened = await reopenDelivery(tx, { kind: "APPLICATION", itemId, now });
        if (!reopened) throw changed("This delivery isn't held or failed any more, so there is nothing to retry. Check its current status.");
        return { name: item.account.displayName, deliveryId: reopened, actorId: actor.id };
      });
      const attempt = await delivery.attempt(result.deliveryId, { trigger: "RETRY_REQUESTED", actorId: result.actorId });
      return { name: result.name, attempt };
    },
  };
  const { decideApplicationRecorded, ...exposed } = service;
  return {
    ...exposed,
    // Records one decision. `outcome` is approve, return or reject; `confirmed` is the checks box. The first delivery
    // attempt for an approval runs after the decision commits, as its own step, and its result is reported as it is:
    // delivered, held (with the reason) or scheduled for a retry. It never changes the decision.
    async decideApplication(input) {
      const decided = await decideApplicationRecorded(input);
      if (decided.deliveryId) decided.delivery = await delivery.attempt(decided.deliveryId);
      return decided;
    },
  };
}
