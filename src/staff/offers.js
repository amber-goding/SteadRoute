import { applicationReviewAuthority } from "./application-review-authority.js";
import { lockReviewScope } from "./application-reviews.js";
import { changed, denied, idPattern, reasonText } from "./common.js";
import { participantAt } from "./inquiry-submissions.js";
import { currentOffer, fixedTerms } from "../delivery/offers.js";
import { providerInteractions } from "../provider/representation.js";

const participantScope = facilityId => ({ offer: { inboxItem: { account: { ...participantAt(facilityId), status: "ACTIVE" } } } });
const overview = {
  id: true, dueAt: true, outcome: true, offerId: true,
  offer: { select: { inboxItemId: true, inboxItem: { select: { accountId: true, programLocationId: true,
    account: { select: { displayName: true, docNumber: true } },
    programLocation: { select: { program: { select: { name: true } } } },
  } } } },
  placements: { orderBy: { revision: "desc" }, take: 1, select: { revision: true, transport: true, assignment: { select: { account: { select: { displayName: true } } } } } },
};

export async function offerQueue(tx, actor, facilityId, now) {
  if (!await applicationReviewAuthority(tx, actor, facilityId, now)) return [];
  return tx.offerResponse.findMany({
    where: { ...participantScope(facilityId), OR: [{ outcome: null }, { outcome: "Approved", kind: "Proceed" }] },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }], select: overview,
  });
}

export function offerService(atomic) {
  return {
    offerTask({ token, facilityId, id, action, body }) {
      if (![facilityId, id].every(x => idPattern.test(x))) throw denied();
      return atomic(token, async (tx, initial, at, recheck) => {
        if (!await applicationReviewAuthority(tx, initial, facilityId, at)) throw denied();
        const where = { id, ...participantScope(facilityId) };
        const first = await tx.offerResponse.findFirst({ where, select: overview });
        if (!first) throw denied();
        await tx.$queryRaw`SELECT id FROM provider_inbox_items WHERE id=${first.offer.inboxItemId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM provider_replies WHERE inbox_item_id=${first.offer.inboxItemId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM offer_responses WHERE id=${id}::uuid FOR UPDATE`;
        await lockReviewScope(tx, { participantId: first.offer.inboxItem.accountId, actorId: initial.id, facilityId, token });
        const { actor, now } = await recheck();
        const grant = await applicationReviewAuthority(tx, actor, facilityId, now);
        if (!grant) throw denied();
        const task = await tx.offerResponse.findFirst({ where, select: overview });
        if (!task) throw denied();
        const access = { responseId: id, assignmentId: grant.assignmentId };
        if (!action) await tx.offerResponseOpen.create({ data: { ...access, openedAt: now } });
        else if (!await tx.offerResponseOpen.count({ where: access })) throw denied();
        const response = await tx.offerResponse.findUniqueOrThrow({ where: { id }, select: {
          respondedAt: true, kind: true, question: true, deliveredAt: true,
          offer: { select: fixedTerms },
          placements: { orderBy: { revision: "desc" }, take: 1 },
        } });
        const active = await currentOffer(tx, task.offer.inboxItemId);
        const withdrawing = await tx.deliveryWithdrawal.count({ where: { inboxItemId: task.offer.inboxItemId } });
        const current = active?.id === task.offerId && (!withdrawing || response.placements.length > 0);
        const expired = !!active?.deadline && active.deadline <= now;
        const prior = response.placements[0];
        if (!action) return { task, response, current, expired, prior };
        if (body.confirm !== "yes") throw changed("Confirm the action first.");
        if (action === "decide") {
          const reason = reasonText(body.reason);
          const { outcome } = body;
          if (task.outcome || !reason || !["Approved", "Returned", "Rejected"].includes(outcome)) throw changed("Check the decision and reason. Each response can be reviewed once.");
          const approve = outcome === "Approved";
          if (approve && (!current || !(await providerInteractions(tx, task.offer.inboxItem.programLocationId, now))?.available)) throw changed("This offer is no longer current or communication is paused.");
          await tx.offerResponse.update({ where: { id }, data: { reviewerId: grant.assignmentId, decidedAt: now, outcome, reason, deliveredAt: approve ? now : null } });
          return approve ? "Response delivered to intake." : "Review recorded. No response was delivered to intake.";
        }
        if (action !== "placement" || task.outcome !== "Approved" || response.kind !== "Proceed") throw denied();
        if (!current || (!prior && expired)) throw changed("Obtain a current offer and renewed participant agreement before confirming placement.");
        if (body.revision !== String(prior?.revision ?? 0)) throw changed("The transportation plan changed. Open it again.");
        if (!prior && (body.participant !== "yes" || body.provider !== "yes" || body.external !== "yes")) throw changed("Coordination and applicable external authorizations must be complete.");
        const authorization = prior?.authorization ?? reasonText(body.authorization);
        const arrangements = reasonText(body.arrangements);
        const cost = reasonText(body.cost);
        const arrival = reasonText(body.arrival);
        const { transport } = body;
        if (!authorization || !arrangements || !cost || cost.length > 120 || !arrival || arrival.length > 300 ||
          !["Pending", "Arranged", "Completed"].includes(transport) || (prior?.transport === "Completed" && transport !== "Completed")) {
          throw changed("Complete the authorization, transportation, cost and arrival details.");
        }
        await tx.placementEvent.create({ data: { ...access, revision: (prior?.revision ?? 0) + 1, recordedAt: now, authorization, arrangements, transport, cost, arrival } });
        return prior ? "Transportation updated. You now own this coordination task." : "Placement coordination recorded. This does not authorize release.";
      });
    },
  };
}
