// Durable delivery of DOC-approved applications and questions to their program's inbox (PRD sections 9, 12, 13, 15 and 23;
// AC06, AC13). Approval for delivery (a DOC reviewer's decision) writes exactly one provider_deliveries row in the same
// transaction, so an approval always has a delivery to carry it out. This module carries it out, any number of times,
// safely.
//
// One attempt (`attempt`) runs in one transaction. It locks, in the order the participant's own approval, withdrawal and
// DOC review use (account and profile, the application or question row, then the delivery row), and only then reads the
// clocks and decides, so the participant's withdrawal and a delivery attempt always see each other: whichever takes the
// lock first wins and the other sees the result. After every lock it rechecks, at one reading:
//   - the delivery is still undelivered, not withdrawn, due, and its item still approved for delivery;
//   - the exact version: the stored application (still locked as submitted) or question matches the digest the
//     participant consented to, and nothing else is ever delivered;
//   - the participant's account and their permission at their current facility (a changed permission holds delivery, it
//     does not erase it), and the facility and agency being active;
//   - the program: listing shown (overdue or unpublished listings hold undelivered items, PRD section 9), participating and
//     not paused, the channel on, an active verified representative, and someone with current intake access.
// Consent is NOT re-timed: the item entered DOC review inside the original 24 hours, so approval stays valid through any
// review and delivery delay (PRD section 12). A stale approval, a withdrawn item, a changed version or a delivered item
// never delivers.
//
// A passing attempt copies the exact consented content into provider_inbox_items (the program reads only that, never a
// draft, the live profile or another application), records the actual delivery time and an attempt row, and marks the
// delivery DELIVERED, all at once. The inbox item is unique per delivery and the database refuses a second one, so a
// repeated or concurrent attempt cannot deliver twice. A blocking condition holds the delivery (visible, retried every 15
// minutes, delivers by itself when the condition clears). An unexpected error rolls the attempt back and is recorded in
// a fresh transaction with its backoff; the fifth error in a round marks the delivery FAILED, which a DOC reviewer can
// reopen. Nothing here sends mail or contacts anyone outside the application.
//
// Withdrawal before delivery (`withdrawBeforeDelivery`) is the participant's own act: inside their locked transaction it
// records the withdrawal and cancels the undelivered delivery, so nothing is ever transmitted afterwards.
import { applicationDigest } from "../applications/consent.js";
import { contentDigest } from "../inquiries/consent.js";
import { publishedListingWhere } from "../catalog/database-catalog.js";
import { applicationPermissionBlockers, loadSubmittedVersion } from "../participant/application-store.js";
import { permissionBlockers } from "../participant/inquiry-store.js";
import { programRepresentatives, providerInteractions } from "../provider/representation.js";
import { idPattern } from "../staff/common.js";
import { ERROR_BACKOFF_MS, HOLD_RETRY_MS, MAX_ERRORS, applicantLabel, applicationContent, inquiryContent } from "./rules.js";

const SPEC = Object.freeze({
  APPLICATION: { field: "applicationReviewItemId", itemModel: "applicationReviewItem", draftTable: "participant_application_drafts", itemTable: "application_review_items", channel: "applications" },
  INQUIRY: { field: "inquiryReviewItemId", itemModel: "inquiryReviewItem", draftTable: "participant_inquiry_drafts", itemTable: "inquiry_review_items", channel: "inquiries" },
});
export const itemFieldOf = (kind) => SPEC[kind].field;

// Creates the one delivery for an item just approved for delivery. Called inside the deciding transaction, after the
// decision row and the item's status change; the database refuses it for any other item. Due at once (the caller then
// makes the first attempt; if the process stops first, the retry schedule picks it up).
export async function createDeliveryFor(tx, { kind, itemId, accountId, programLocationId, contentDigest: digest, now }) {
  const row = await tx.providerDelivery.create({
    data: { kind, [SPEC[kind].field]: itemId, accountId, programLocationId, contentDigest: digest, status: "PENDING", nextAttemptAt: now, createdAt: now },
    select: { id: true },
  });
  return row.id;
}

// The participant's permission blockers as a delivery hold code, or null.
function permissionHold(blockers) {
  if (blockers.includes("participant-account-inactive")) return "participant-inactive";
  if (blockers.includes("facility-inactive") || blockers.includes("agency-inactive")) return "facility-inactive";
  return blockers.length ? "participant-permission-off" : null;
}

// The program side, read inside the caller's transaction after its locks. The program-location row is share-locked, so a
// channel or participation change waits for this decision or is ordered before it. Returns a hold code or null.
async function programHold(tx, kind, programLocationId, now, catalogNow) {
  const places = await tx.$queryRaw`
    SELECT id, participation_status::text AS status, applications_enabled AS applications, inquiries_enabled AS inquiries
    FROM program_locations WHERE id = ${programLocationId}::uuid
    FOR SHARE
  `;
  if (places.length !== 1) return "listing-unavailable";
  const listing = await tx.listingVersion.findFirst({ where: { ...publishedListingWhere(catalogNow), programLocationId }, select: { listingType: true } });
  if (!listing) return "listing-unavailable";
  const [place] = places;
  if (listing.listingType === "RESEARCH" || place.status !== "PARTICIPATING") return "program-not-participating";
  if (!place[SPEC[kind].channel]) return "channel-closed";
  const interactions = await providerInteractions(tx, programLocationId, now);
  if (!interactions?.available) return "no-representative";
  const location = await tx.programLocation.findUnique({ where: { id: programLocationId }, select: { program: { select: { id: true, organizationId: true } } } });
  const representatives = await programRepresentatives(tx, location.program, now);
  if (!representatives.some((r) => r.roles.includes("INTAKE_STAFF"))) return "no-intake-staff";
  return null;
}

export function createDeliveryService({ db, clock = () => new Date(), catalogClock = clock }) {
  if (!db) throw new Error("Delivery needs a database client.");

  // Records one attempt and moves the delivery. `delivery` is the row as read under its lock.
  async function settle(tx, delivery, { trigger, actorId, now, outcome, reason = null, status, nextAttemptAt = null, failures }) {
    const number = delivery.attempts + 1;
    await tx.providerDeliveryAttempt.create({ data: { deliveryId: delivery.id, attemptNumber: number, trigger, actorId, outcome, reason, occurredAt: now } });
    await tx.providerDelivery.update({
      where: { id: delivery.id },
      data: {
        status, attempts: number, failures, lastAttemptAt: now, nextAttemptAt,
        holdReason: status === "HELD" || status === "FAILED" ? reason : null,
        ...(status === "DELIVERED" ? { deliveredAt: now } : {}),
      },
    });
  }

  async function run(tx, deliveryId, { trigger, actorId, onlyIfDue }) {
    const first = await tx.providerDelivery.findUnique({
      where: { id: deliveryId }, select: { id: true, kind: true, accountId: true, programLocationId: true, applicationReviewItemId: true, inquiryReviewItemId: true },
    });
    if (!first) return { status: "missing" };
    const spec = SPEC[first.kind];
    const itemId = first[spec.field];
    const named = await tx[spec.itemModel].findUnique({ where: { id: itemId }, select: { draftId: true } });

    // Locks (these may wait), in the order the participant's own actions, withdrawal and DOC review use (account and
    // profile, the application or question row, the review item, the delivery), then the rows the eligibility checks
    // read: the program-location row, the participant's capability rows and the program's provider assignments. Every
    // one is held BEFORE the clock is read, so a wait on any of them can never leave the decision with an earlier time.
    await tx.$queryRaw`
      SELECT account.id FROM accounts AS account JOIN participant_profiles AS profile ON profile.account_id = account.id
      WHERE account.id = ${first.accountId}::uuid FOR SHARE OF account, profile`;
    if (first.kind === "APPLICATION") await tx.$queryRaw`SELECT id FROM participant_application_drafts WHERE id = ${named.draftId}::uuid FOR UPDATE`;
    else await tx.$queryRaw`SELECT id FROM participant_inquiry_drafts WHERE id = ${named.draftId}::uuid FOR UPDATE`;
    await tx.$queryRawUnsafe(`SELECT id FROM ${spec.itemTable} WHERE id = $1::uuid FOR UPDATE`, itemId);
    await tx.$queryRaw`SELECT id FROM provider_deliveries WHERE id = ${deliveryId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM program_locations WHERE id = ${first.programLocationId}::uuid FOR SHARE`;
    await tx.$queryRaw`
      SELECT capability.id FROM participant_capabilities AS capability JOIN participant_profiles AS profile ON profile.id = capability.participant_profile_id
      WHERE profile.account_id = ${first.accountId}::uuid FOR SHARE OF capability`;
    await tx.$queryRaw`
      SELECT assignment.id FROM access_assignments AS assignment
      JOIN program_locations AS place ON place.id = ${first.programLocationId}::uuid
      JOIN programs AS program ON program.id = place.program_id
      WHERE (assignment.scope_type = 'PROGRAM' AND assignment.program_id = program.id)
         OR (assignment.scope_type = 'ORGANIZATION' AND assignment.organization_id = program.organization_id)
      FOR SHARE OF assignment`;

    // The decision, at a reading taken after every lock was granted.
    const now = clock();
    const catalogNow = catalogClock();
    const delivery = await tx.providerDelivery.findUnique({ where: { id: deliveryId } });
    if (delivery.status === "DELIVERED") return { status: "delivered", already: true, deliveredAt: delivery.deliveredAt };
    if (delivery.status === "CANCELLED") return { status: "withdrawn", already: true };
    if (delivery.status === "FAILED") return { status: "failed", already: true };
    if (onlyIfDue && +delivery.nextAttemptAt > +now) return { status: "not-due", nextAttemptAt: delivery.nextAttemptAt };
    if (await tx.participantWithdrawal.findUnique({ where: { [spec.field]: itemId }, select: { id: true } })) return { status: "withdrawn" };
    const item = await tx[spec.itemModel].findUnique({ where: { id: itemId } });
    if (item.status !== "APPROVED_FOR_DELIVERY") return { status: "not-approved" };

    const record = (patch) => settle(tx, delivery, { trigger, actorId, now, ...patch });

    // The exact version the participant consented to, still in place.
    let content;
    let formVersionId = null;
    if (first.kind === "APPLICATION") {
      const version = await loadSubmittedVersion(tx, item);
      const exact = !!version && version.status === "SUBMITTED" && applicationDigest({
        programLocationId: version.programLocationId, formVersionId: version.formVersionId, info: version.info, answers: version.saved,
      }) === delivery.contentDigest;
      if (!exact) {
        await record({ outcome: "ERROR", reason: "version-changed", status: "FAILED", failures: delivery.failures + 1 });
        return { status: "failed", reason: "version-changed" };
      }
      content = applicationContent(version);
      formVersionId = item.formVersionId;
    } else {
      const exact = contentDigest({ programLocationId: item.programLocationId, topic: item.topic, question: item.question }) === delivery.contentDigest
        && item.programLocationId === delivery.programLocationId;
      if (!exact) {
        await record({ outcome: "ERROR", reason: "version-changed", status: "FAILED", failures: delivery.failures + 1 });
        return { status: "failed", reason: "version-changed" };
      }
      content = inquiryContent(item);
    }

    // Holds: a condition outside the delivery blocks it now. Never an error, never ends consent.
    const blockers = first.kind === "APPLICATION" ? await applicationPermissionBlockers(tx, delivery.accountId) : await permissionBlockers(tx, delivery.accountId);
    const hold = permissionHold(blockers) ?? await programHold(tx, first.kind, delivery.programLocationId, now, catalogNow);
    if (hold) {
      await record({ outcome: "HELD", reason: hold, status: "HELD", nextAttemptAt: new Date(+now + HOLD_RETRY_MS), failures: 0 });
      return { status: "held", reason: hold };
    }

    // Delivered: the exact consented content, with the actual time, once.
    const inbox = await tx.providerInboxItem.create({
      data: {
        deliveryId, kind: first.kind, accountId: delivery.accountId, programLocationId: delivery.programLocationId, formVersionId,
        applicantName: applicantLabel(first.kind, content), contentDigest: delivery.contentDigest, content, deliveredAt: now,
      },
      select: { id: true },
    });
    await record({ outcome: "DELIVERED", status: "DELIVERED", failures: 0 });
    return { status: "delivered", deliveredAt: now, inboxItemId: inbox.id };
  }

  // An attempt that failed unexpectedly rolled back; this records it (in its own transaction) and schedules the next one.
  async function recordError(deliveryId, { trigger, actorId }) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM provider_deliveries WHERE id = ${deliveryId}::uuid FOR UPDATE`;
        const delivery = await tx.providerDelivery.findUnique({ where: { id: deliveryId } });
        if (!delivery || !["PENDING", "HELD"].includes(delivery.status)) return { status: delivery?.status.toLowerCase() ?? "missing", already: true };
        const now = clock();
        const failures = delivery.failures + 1;
        const failed = failures >= MAX_ERRORS;
        await settle(tx, delivery, {
          trigger, actorId, now, outcome: "ERROR", reason: "error", status: failed ? "FAILED" : "PENDING",
          nextAttemptAt: failed ? null : new Date(+now + ERROR_BACKOFF_MS[failures - 1]), failures,
        });
        return { status: failed ? "failed" : "retry-scheduled", reason: "error" };
      });
    } catch {
      // Even recording failed (the database is unreachable). The delivery is untouched and still due, so the schedule
      // picks it up again; nothing is claimed as delivered.
      return { status: "error-unrecorded" };
    }
  }

  // One delivery attempt for one delivery, now. Idempotent: a delivered, withdrawn or failed delivery answers with its
  // state and changes nothing; a delivery that is not due yet is left alone unless the caller asks regardless.
  async function attempt(deliveryId, { trigger = "AUTOMATIC", actorId = null, onlyIfDue = true } = {}) {
    if (typeof deliveryId !== "string" || !idPattern.test(deliveryId)) return { status: "missing" };
    try {
      return await db.$transaction((tx) => run(tx, deliveryId, { trigger, actorId, onlyIfDue }));
    } catch {
      return recordError(deliveryId, { trigger, actorId });
    }
  }

  return {
    attempt,

    // The delivery step's scheduled sweep: every pending or held delivery whose time has come, oldest first, one at a time.
    // Safe to run in several places at once (each attempt takes the delivery's lock and rechecks).
    async deliverDue({ limit = 25 } = {}) {
      const now = clock();
      const due = await db.providerDelivery.findMany({
        where: { status: { in: ["PENDING", "HELD"] }, nextAttemptAt: { lte: now } }, orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: limit, select: { id: true },
      });
      const tally = { due: due.length, delivered: 0, held: 0, errors: 0, other: 0 };
      for (const { id } of due) {
        const result = await attempt(id);
        if (result.status === "delivered") tally.delivered++;
        else if (result.status === "held") tally.held++;
        else if (["retry-scheduled", "failed", "error-unrecorded"].includes(result.status)) tally.errors++;
        else tally.other++;
      }
      return tally;
    },
  };
}

// A DOC reviewer's request for another round (HELD or FAILED to PENDING, due now, errors reset). Called inside the
// reviewer's transaction after its locks; returns the delivery id when it was reopened, or null when it is no longer held
// or failed (delivered, withdrawn or already pending). The attempt that follows records who asked.
export async function reopenDelivery(tx, { kind, itemId, now }) {
  const delivery = await tx.providerDelivery.findUnique({ where: { [SPEC[kind].field]: itemId }, select: { id: true } });
  if (!delivery) return null;
  const moved = await tx.providerDelivery.updateMany({
    where: { id: delivery.id, status: { in: ["HELD", "FAILED"] } }, data: { status: "PENDING", nextAttemptAt: now, holdReason: null, failures: 0 },
  });
  return moved.count === 1 ? delivery.id : null;
}

import { reviewDueAt as withdrawalDue } from "../inquiries/consent.js";
// The participant's withdrawal of one of their own items BEFORE delivery. The caller holds the participant's account and
// profile and the application or question row locked (as their own approval does) and has proven the item is theirs.
// Here: the item, then its delivery, are locked in DOC review's order, and only then `readNow()` is called: it takes
// the clock reading and re-proves the participant's session at it (returning the time, or null when the session has ended,
// which answers { status: "session" } with nothing recorded). So a wait on either lock can never leave the decision with a
// reading or a session check from before it. Returns { status }:
//   "withdrawn" (recorded; an undelivered delivery is cancelled in the same transaction), "already" (an earlier
//   withdrawal), "delivered" (delivered since page load; require explicit request), "decided" (DOC
//   review returned or rejected it, so there is nothing to withdraw) or "missing".
export async function withdrawBeforeDelivery(tx, { kind, draftId, accountId, readNow, inboxId }) {
  const spec = SPEC[kind];
  const named = await tx[spec.itemModel].findFirst({ where: { draftId, accountId }, select: { id: true } });
  if (!named) return { status: "missing" };
  await tx.$queryRawUnsafe(`SELECT id FROM ${spec.itemTable} WHERE id = $1::uuid FOR UPDATE`, named.id);
  const delivery = await tx.providerDelivery.findUnique({ where: { [spec.field]: named.id }, select: { id: true } });
  if (delivery) await tx.$queryRaw`SELECT id FROM provider_deliveries WHERE id = ${delivery.id}::uuid FOR UPDATE`;
  const [received] = delivery && inboxId ? await tx.$queryRaw`SELECT id FROM provider_inbox_items WHERE delivery_id=${delivery.id}::uuid AND account_id=${accountId}::uuid FOR UPDATE` : [];
  const now = await readNow();
  if (!now) return { status: "session" };
  const item = await tx[spec.itemModel].findUnique({ where: { id: named.id }, select: { status: true } });
  const earlier = await tx.participantWithdrawal.findUnique({ where: { [spec.field]: named.id }, select: { withdrawnAt: true } });
  if (earlier) return { status: "already", withdrawnAt: earlier.withdrawnAt };
  const current = delivery ? await tx.providerDelivery.findUnique({ where: { id: delivery.id }, select: { status: true, deliveredAt: true } }) : null;
  if (inboxId) {
    if (current?.status !== "DELIVERED" || received?.id !== inboxId) return { status: "missing" };
    await tx.deliveryWithdrawal.upsert({
      where: { inboxItemId: inboxId }, update: {},
      create: { inboxItemId: inboxId, requestedAt: now, dueAt: withdrawalDue(now) },
    });
    return { status: "requested" };
  }
  if (current?.status === "DELIVERED") return { status: "delivered", deliveredAt: current.deliveredAt };
  if (!["AWAITING_REVIEW", "APPROVED_FOR_DELIVERY"].includes(item.status)) return { status: "decided", outcome: item.status };
  const stage = item.status === "AWAITING_REVIEW" ? "BEFORE_REVIEW_DECISION" : "BEFORE_DELIVERY";
  await tx.participantWithdrawal.create({ data: { kind, [spec.field]: named.id, accountId, stage, withdrawnAt: now } });
  if (delivery) {
    await tx.providerDelivery.update({ where: { id: delivery.id }, data: { status: "CANCELLED", cancelledAt: now, nextAttemptAt: null, holdReason: null } });
  }
  return { status: "withdrawn", stage, withdrawnAt: now };
}
