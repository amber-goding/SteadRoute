// Shared rules for delivering a DOC-approved application or question to its program's inbox (PRD sections 9, 12, 13, 15
// and 23). Pure facts: the two kinds, the retry schedule, the reasons a delivery is held or failed (each with wording
// for the participant, for DOC staff and for nobody else), and how the delivered content is fixed and verified.
//
// Four things stay distinct, and no surface may blur them: DOC approval for delivery (a reviewer's decision), delivery
// (the exact consented version copied into the program's inbox, with its actual time), the program's acknowledgment
// (receipt only, by intake staff), and any response (admission, offers and replies are not built).
import { applicationDigest } from "../applications/consent.js";
import { contentDigest } from "../inquiries/consent.js";
import { PLANNING_KEYS } from "../participant/planning-fields.js";

export const KINDS = Object.freeze(["APPLICATION", "INQUIRY"]);
export const KIND_LABELS = Object.freeze({ APPLICATION: "Application", INQUIRY: "Question" });

// The retry schedule (assumptions, adjustable after testing; PRD section 13 sets no delivery interval):
// - a hold (a condition outside the delivery, such as the program pausing) is looked at again every 15 minutes and
//   delivers by itself once the condition clears. Holds never use up the error rounds and never expire the participant's
//   consent, which stays valid through delays because the item entered review in time (PRD section 12);
// - an error (the delivery step itself failed) is retried after 1, 5, 15 and 60 minutes. The fifth error in a round
//   marks the delivery FAILED, which stays visible to DOC staff and the participant until a DOC reviewer asks for another
//   round or the participant withdraws.
export const HOLD_RETRY_MS = 15 * 60 * 1000;
export const ERROR_BACKOFF_MS = Object.freeze([60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000]);
export const MAX_ERRORS = ERROR_BACKOFF_MS.length + 1;

// Why a delivery is held or failed. `participant` is plain wording the participant reads; `staff` is for DOC staff. Neither
// names a person, an account or any content. Codes are stored (hold_reason, at most 40 characters).
export const REASONS = Object.freeze({
  "participant-inactive": {
    participant: "Your account isn't active right now.",
    staff: "The participant's account is not active.",
  },
  "facility-inactive": {
    participant: "Your facility isn't active right now.",
    staff: "The facility or its agency is not active.",
  },
  "participant-permission-off": {
    participant: "Your facility's permission for this isn't turned on for you right now. Ask a COIII.",
    staff: "The participant's permission to send this kind of item is off at their current facility. A COIII who manages permissions can turn it on.",
  },
  "listing-unavailable": {
    participant: "The program's listing isn't shown right now, so it can't receive this yet.",
    staff: "The program's listing is not shown (for example, its confirmation is overdue or it was unpublished).",
  },
  "program-not-participating": {
    participant: "The program isn't set up to receive this through SteadRoute right now.",
    staff: "The program is a research listing or has paused participation.",
  },
  "channel-closed": {
    participant: "The program has turned off this kind of item in SteadRoute for now.",
    staff: "The program turned off applications or questions in SteadRoute.",
  },
  "no-representative": {
    participant: "No one at the program can receive items through SteadRoute right now.",
    staff: "No active verified representative remains for the program.",
  },
  "no-intake-staff": {
    participant: "No one at the program who handles intake can receive items right now.",
    staff: "No one with current intake access is authorized for the program.",
  },
  "version-changed": {
    participant: "Something didn't match the version you approved, so it was not delivered.",
    staff: "The stored version no longer matches the digest the participant consented to. Nothing was delivered, and retrying cannot fix it.",
  },
  error: {
    participant: "SteadRoute couldn't finish delivery. It tried again, and DOC staff can see this.",
    staff: "The delivery step failed. It was retried on a schedule and the round's attempts are used up.",
  },
});
export const reasonText = (code, who) => REASONS[code]?.[who] ?? REASONS.error[who];

// The delivery's status in the participant's words, with the time that goes with it. `delivery` is the row, `ack` the
// program's acknowledgment (or null). Returns { key, label }.
export function deliveryState(delivery, ack = null) {
  if (!delivery) return { key: "approved", label: "Approved in DOC review" };
  if (delivery.status === "CANCELLED") return { key: "withdrawn", label: "Withdrawn before delivery" };
  if (delivery.status === "DELIVERED") return ack ? { key: "acknowledged", label: "Delivered · Program acknowledged receipt" } : { key: "delivered", label: "Delivered · Awaiting the program's acknowledgment" };
  if (delivery.status === "HELD") return { key: "held", label: "Approved in DOC review · Delivery on hold" };
  if (delivery.status === "FAILED") return { key: "failed", label: "Approved in DOC review · Delivery needs attention" };
  return { key: "pending", label: "Approved in DOC review · Delivery pending" };
}

// The Prisma select for what a participant may know about their own item's delivery: its status, times and hold reason
// (never who at the program handled it, or anything DOC reviewers wrote about it).
import { fixedTerms, participantResponses } from "./offers.js";
export const PARTICIPANT_DELIVERY_SELECT = {
  withdrawal: { select: { withdrawnAt: true, stage: true } },
  delivery: { select: { status: true, holdReason: true, deliveredAt: true, nextAttemptAt: true, inboxItem: { select: { id: true, withdrawal: { select: { requestedAt: true, closedAt: true, deliveredAt: true, acknowledgedAt: true } }, replies: {
    where: { outcome: "Approved", deliveredAt: { not: null } }, orderBy: { sequence: "asc" },
    select: { id: true, ...fixedTerms, deliveredAt: true, responses: participantResponses, reminders: { orderBy: { hours: "asc" }, take: 1, select: { hours: true } } },
  }, acknowledgment: { select: { acknowledgedAt: true } } } } } },
};

// A participant's view of one review item's delivery, from the item as read with PARTICIPANT_DELIVERY_SELECT plus status.
// Null before DOC review approves it for delivery. A withdrawn item shows the withdrawal whatever else happened.
export function participantDelivery(review) {
  if (!review) return null;
  if (review.withdrawal) {
    return { key: "withdrawn", label: "Withdrawn by you · Not delivered", withdrawnAt: review.withdrawal.withdrawnAt, deliveredAt: null, acknowledgedAt: null, nextAttemptAt: null, reason: null, canWithdraw: false };
  }
  if (review.status !== "APPROVED_FOR_DELIVERY") return null;
  const ack = review.delivery?.inboxItem?.acknowledgment ?? null;
  const state = deliveryState(review.delivery, ack);
  const { id: inboxId, withdrawal: request } = review.delivery?.inboxItem ?? {};
  return {
    ...state, ...(review.delivery?.inboxItem?.replies?.length ? { label: "Program response · " + review.delivery.inboxItem.replies.at(-1).category } : {}),
    replies: review.delivery?.inboxItem?.replies ?? [], withdrawnAt: null, deliveredAt: review.delivery?.deliveredAt ?? null, acknowledgedAt: ack?.acknowledgedAt ?? null,
    nextAttemptAt: ["HELD", "PENDING"].includes(review.delivery?.status) ? review.delivery.nextAttemptAt : null,
    reason: review.delivery?.holdReason ? reasonText(review.delivery.holdReason, "participant") : null,
    inboxId, request,
    ...(request ? { label: request.closedAt ? "Withdrawal complete" : request.acknowledgedAt ? "Withdrawal acknowledged" : request.deliveredAt ? "Withdrawal delivered" : "Withdrawal requested" } : {}),
    canWithdraw: (Boolean(inboxId) && !request) || ["approved", "pending", "held", "failed"].includes(state.key),
  };
}

const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);

// The exact application a program receives, as stored in provider_inbox_items.content: the confirmed information, the
// release date with its certainty, and every question as asked (prompt, type, whether required, unit) with the answer.
// Built from the loaded submitted version (src/participant/application-store.js loadSubmittedVersion).
export function applicationContent(version) {
  return {
    formVersionNumber: version.version.versionNumber,
    information: Object.fromEntries(PLANNING_KEYS.map((key) => [key, version.info.values[key] ?? null])),
    release: { date: day(version.info.release.date), certainty: version.info.release.certainty ?? null },
    answers: version.questions.map((q, index) => ({
      questionId: q.id, position: index + 1, prompt: q.prompt, questionType: q.questionType, required: q.required, numberUnit: q.numberUnit ?? null,
      value: version.saved.get(q.id) ?? null,
    })),
  };
}
export const inquiryContent = ({ topic, question }) => ({ topic, question });

// How the program is told who an item is from. Only identity the participant approved with the exact version: the
// preferred name they chose to include in an application's confirmed information (it is inside the consented digest). The
// account's display name, the DOC record's name and anything edited since are never read. When no name was approved (an
// application that left it out, or a question, which carries no identity at all) the reference is neutral.
export function applicantLabel(kind, content) {
  const name = kind === "APPLICATION" ? content?.information?.preferredName : null;
  const text = typeof name === "string" ? name.trim() : "";
  if (text) return text;
  return kind === "APPLICATION" ? "Applicant (no name given)" : "Participant (no name given)";
}

// The digest of what the program received, recomputed from the stored snapshot with the same function the participant's
// approval used. The program's page shows content only when this equals the delivery's digest.
export function snapshotDigest(item) {
  if (item.kind === "INQUIRY") return contentDigest({ programLocationId: item.programLocationId, topic: item.content.topic, question: item.content.question });
  const { information, release, answers } = item.content;
  return applicationDigest({
    programLocationId: item.programLocationId, formVersionId: item.formVersionId,
    info: { values: information, release: { date: release.date ? new Date(release.date) : null, certainty: release.certainty } },
    answers: new Map(answers.filter((a) => a.value !== null && a.value !== undefined).map((a) => [a.questionId, a.value])),
  });
}
