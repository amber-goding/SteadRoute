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
  id: true, queuedAt: true, dueAt: true, outcome: true,
  inboxItem: { select: {
    accountId: true, kind: true, account: { select: { displayName: true, docNumber: true } },
    programLocation: { select: { participationStatus: true, program: { select: { id: true, name: true, organizationId: true } } } },
  } },
};
export async function facilityReplies(tx, actor, facilityId, now) {
  const kinds = [];
  if (await reviewAuthority(tx, actor, facilityId, now)) kinds.push("INQUIRY");
  if (await applicationReviewAuthority(tx, actor, facilityId, now)) kinds.push("APPLICATION");
  if (!kinds.length) return [];
  return tx.providerReply.findMany({
    where: { outcome: null, inboxItem: { ...scope(facilityId), kind: { in: kinds } } },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }], select: summary,
  });
}

// The sender is a provider. A reviewer must never decide their own message, even with a second role.
export function createReplyReviews(atomic) {
  return {
    reviewReply({ token, facilityId, id, decision = null }) {
      if (![facilityId, id].every(x => idPattern.test(x))) throw denied();
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        const where = { id, inboxItem: scope(facilityId) };
        const first = await tx.providerReply.findFirst({ where, select: summary });
        if (!first) throw denied();
        const application = first.inboxItem.kind === "APPLICATION";
        const authority = application ? applicationReviewAuthority : reviewAuthority;
        if (!await authority(tx, firstActor, facilityId, firstNow)) throw denied();
        await tx.$queryRaw`SELECT id FROM provider_replies WHERE id = ${id}::uuid FOR UPDATE`;
        await (application ? lockApplication : lockInquiry)(tx, { participantId: first.inboxItem.accountId, actorId: firstActor.id, facilityId, token });
        const { actor, now } = await recheck();
        const grant = await authority(tx, actor, facilityId, now);
        if (!grant) throw denied();
        const reply = await tx.providerReply.findFirst({ where, select: { ...summary, sender: { select: { accountId: true } } } });
        if (!reply || reply.sender.accountId === actor.id) throw denied();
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
