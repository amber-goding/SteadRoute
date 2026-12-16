import { fixedTerms, offerEvents } from "../delivery/offers.js";
import { changed, denied, idPattern, reasonText } from "./common.js";
import { participantAt } from "./inquiry-submissions.js";
import { reviewAuthority } from "./review-authority.js";
import { applicationReviewAuthority } from "./application-review-authority.js";
import { lockReviewScope as lockInquiry } from "./inquiry-reviews.js";
import { lockReviewScope as lockApplication } from "./application-reviews.js";
import { programRepresentatives } from "../provider/representation.js";

const scope = (facilityId) => ({ account: { ...participantAt(facilityId), status: "ACTIVE" } });
const summary = {
  id: true, inboxItemId: true, queuedAt: true, dueAt: true, outcome: true,
  inboxItem: { select: {
    accountId: true, kind: true, account: { select: { displayName: true, docNumber: true } },
    programLocation: { select: { participationStatus: true, program: { select: { id: true, name: true, organizationId: true } } } },
  } },
};
export async function facilityReplies(tx, actor, facilityId, now, notices = false) {
  const kinds = [];
  if (await reviewAuthority(tx, actor, facilityId, now)) kinds.push("INQUIRY");
  if (await applicationReviewAuthority(tx, actor, facilityId, now)) kinds.push("APPLICATION");
  if (!kinds.length) return [];
  if (notices) return tx.deliveryWithdrawal.findMany({
    where: { inboxItem: { ...scope(facilityId), kind: { in: kinds } } },
    orderBy: [{ dueAt: "asc" }, { inboxItemId: "asc" }],
    select: { inboxItemId: true, closedAt: true, requestedAt: true, dueAt: true, deliveredAt: true, acknowledgedAt: true, inboxItem: summary.inboxItem },
  });
  return tx.providerReply.findMany({
    where: { outcome: null, inboxItem: { ...scope(facilityId), kind: { in: kinds } } },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }], select: summary,
  });
}

// The sender is a provider. A reviewer must never decide their own message, even with a second role.
export function createReplyReviews(atomic) {
  return {
    reviewWithdrawal({ token, facilityId, id, body }) {
      if (![facilityId, id].every(x => idPattern.test(x))) throw denied();
      return atomic(token, async (tx, initial, at, recheck) => {
        const where = { inboxItemId: id, inboxItem: scope(facilityId) };
        const first = await tx.deliveryWithdrawal.findFirst({ where, select: { inboxItem: { select: { ...summary.inboxItem.select, delivery: { select: { applicationReviewItem: { select: { draftId: true } } } } } } } });
        if (!first) throw denied();
        const application = first.inboxItem.kind === "APPLICATION";
        const authority = application ? applicationReviewAuthority : reviewAuthority;
        if (!await authority(tx, initial, facilityId, at)) throw denied();
        const draftId = first.inboxItem.delivery.applicationReviewItem?.draftId;
        await (application ? lockApplication : lockInquiry)(tx, { participantId: first.inboxItem.accountId, draftId, actorId: initial.id, facilityId, token });
        await tx.$queryRaw`SELECT id FROM provider_inbox_items WHERE id=${id}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT inbox_item_id FROM delivery_withdrawals WHERE inbox_item_id=${id}::uuid FOR UPDATE`;
        const { actor, now } = await recheck();
        const grant = await authority(tx, actor, facilityId, now);
        if (!grant || !await tx.deliveryWithdrawal.count({ where })) throw denied();
        const reviewReason = reasonText(body.reason);
        if (!reviewReason || body.confirm !== "yes") throw changed("Confirm the withdrawal notice and record a review reason.");
        if (body.action === "close") {
          if (body.participant !== "yes" || body.program !== "yes") throw changed("Confirm coordination with both the participant and the program.");
          const closed = await tx.deliveryWithdrawal.updateMany({
            where: { inboxItemId: id, acknowledgedAt: { not: null }, closedAt: null },
            data: { closedAt: now, closedById: grant.assignmentId, closureNote: reviewReason },
          });
          if (!closed.count) throw changed("Check the acknowledgment and closure status before continuing.");
          if (application) {
            if (!draftId) throw denied();
            await tx.participantApplicationDraft.update({ where: { id: draftId }, data: { closedAt: now } });
          }
          return;
        }
        const updated = await tx.deliveryWithdrawal.updateMany({ where: { inboxItemId: id, deliveredAt: null },
          data: { reviewerId: grant.assignmentId, reviewedAt: now, reviewReason, deliveredAt: now } });
        if (!updated.count) throw changed("That withdrawal notice was already delivered.");
      });
    },
    reviewReply({ token, facilityId, id, decision = null }) {
      if (![facilityId, id].every(x => idPattern.test(x))) throw denied();
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        const where = { id, inboxItem: scope(facilityId) };
        const first = await tx.providerReply.findFirst({ where, select: summary });
        if (!first) throw denied();
        const application = first.inboxItem.kind === "APPLICATION";
        const authority = application ? applicationReviewAuthority : reviewAuthority;
        if (!await authority(tx, firstActor, facilityId, firstNow)) throw denied();
        await tx.$queryRaw`SELECT id FROM provider_inbox_items WHERE id=${first.inboxItemId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM provider_replies WHERE id = ${id}::uuid FOR UPDATE`;
        await (application ? lockApplication : lockInquiry)(tx, { participantId: first.inboxItem.accountId, actorId: firstActor.id, facilityId, token });
        const { actor, now } = await recheck();
        const grant = await authority(tx, actor, facilityId, now);
        if (!grant) throw denied();
        const reply = await tx.providerReply.findFirst({ where, select: { ...summary, sender: { select: { accountId: true } } } });
        if (!reply || reply.sender.accountId === actor.id) throw denied();
        if (decision?.outcome === "Approved" && await tx.deliveryWithdrawal.count({ where: { inboxItemId: first.inboxItemId } })) throw changed("Withdrawal requested. This response can no longer be delivered.");
        if (reply.outcome) throw changed("Another reviewer has already decided this response.");
        const access = { replyId: id, assignmentId: grant.assignmentId };
        if (!decision) {
          await tx.providerReplyOpen.create({ data: { ...access, openedAt: now } });
          const content = await tx.providerReply.findUniqueOrThrow({ where: { id }, select: fixedTerms });
          return { reply, content };
        }
        if (!await tx.providerReplyOpen.count({ where: access })) throw denied();
        const { outcome } = decision;
        const reason = reasonText(decision.reason);
        if (!reason || !["Approved", "Returned", "Rejected"].includes(outcome) || decision.confirm !== "yes") {
          throw changed("Select an outcome, enter a reason of 1 to 500 characters and confirm the review.");
        }
        const approved = outcome === "Approved";
        const place = reply.inboxItem.programLocation;
        if (approved && (place.participationStatus !== "PARTICIPATING" ||
          !(await programRepresentatives(tx, place.program, now)).some(person => person.accountId === reply.sender.accountId && person.roles.includes("INTAKE_STAFF")))) {
          throw changed("The sender no longer has active intake access or the program is paused. Check access before approving.");
        }
        const version = await tx.providerReply.findUniqueOrThrow({ where: { id }, select: { inboxItemId: true, category: true, deadline: true } });
        if (approved && version.category === "Offer" && version.deadline && version.deadline <= now) throw changed("This offer deadline has passed. Return it for an updated offer.");
        if (approved && offerEvents.includes(version.category)) {
          // A replacement changes the active version. Coordination always rechecks the latest delivered version.
          if (await tx.offerResponse.count({ where: { offer: { inboxItemId: version.inboxItemId }, outcome: null } })) {
            throw changed("Review the outstanding participant response before changing the offer.");
          }
        }
        const result = await tx.providerReply.updateMany({ where: { id, outcome: null }, data: {
          outcome, reason, reviewerAssignmentId: grant.assignmentId, decidedAt: now, deliveredAt: approved ? now : null,
        } });
        if (!result.count) throw changed();
        return { outcome };
      });
    },
  };
}
