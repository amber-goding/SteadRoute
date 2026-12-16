import { changed, denied, idPattern, reasonText } from "./common.js";
import { participantAt } from "./inquiry-submissions.js";
import { liveCoiii } from "./review-authority.js";
import { lockReviewScope as lockApplication } from "./application-reviews.js";
import { lockReviewScope as lockQuestion } from "./inquiry-reviews.js";
import { reviewDueAt } from "../inquiries/consent.js";

const kinds = {
  application: { table: "applicationReviewItem", key: "applicationId", grants: "applicationReviewAuthorizations", independent: "independentApplicationReview", lock: lockApplication },
  question: { table: "inquiryReviewItem", key: "inquiryId", grants: "reviewAuthorizations", independent: "independentInquiryReview", lock: lockQuestion },
};

const active = facilityId => ({ status: "AWAITING_REVIEW", withdrawal: { is: null }, account: participantAt(facilityId) });
const select = {
  id:true, accountId:true, submittedById:true, submittedAt:true, reviewDueAt:true,
  handoffs:{ orderBy:{ revision:"desc" }, select:{
    revision:true, ownerRevision:true, ownerId:true, authorizationId:true, occurredAt:true,
    owner:{ select:{ accountId:true, facilityId:true, account:{ select:{ displayName:true } } } },
  } },
};
async function candidates(tx, facilityId, now, spec) {
  return tx.accessAssignment.findMany({
    where: { ...liveCoiii(undefined,facilityId,now), [spec.grants]:{ some:{ revokedAt:null } } },
    select: { id:true,accountId:true,_count:{select:{changes:true}},account:{select:{displayName:true}},
      [spec.grants]:{where:{revokedAt:null},take:1,select:{id:true}} },
  });
}
function eligible(rows,task,spec,policy) {
  return rows.filter(r => !policy[spec.independent] || task.submittedById !== r.accountId);
}
const policyFields = { independentApplicationReview:true, independentInquiryReview:true };

// Supervisors get work references and deadlines only. No participant identifiers, text or answers.
export async function reviewWork(tx,actor,facilityId,now,supervisor = false) {
  const policy = await tx.facility.findUniqueOrThrow({where:{id:facilityId},select:policyFields});
  const work = [];
  for (const [kind,spec] of Object.entries(kinds)) {
    const tasks = await tx[spec.table].findMany({where:active(facilityId),select});
    if (!tasks.length) continue;
    const pool = await candidates(tx,facilityId,now,spec);
    for (const task of tasks) {
      const available = eligible(pool,task,spec,policy);
      const latest = task.handoffs[0];
      const owner = available.find(r => r.id === latest?.ownerId && r[spec.grants][0].id === latest.authorizationId && r._count.changes === latest.ownerRevision);
      const choices = available.filter(r => r.id !== owner?.id && (supervisor || r.accountId === actor.id));
      work.push({
        kind, id:task.id, revision:latest?.revision ?? 0, dueAt:task.reviewDueAt,
        owner:owner?.account.displayName ?? "Unassigned",
        alert:now >= task.reviewDueAt ? "Past due" : now >= reviewDueAt(task.submittedAt,{businessDays:1}) ? "Review reminder" : null,
        moved:!supervisor && latest && owner?.accountId !== actor.id && task.handoffs.some(h => h.owner.accountId === actor.id && h.owner.facilityId === facilityId),
        choices:choices.map(r => ({id:r.id,name:r.account.displayName})),
      });
    }
  }
  return work.sort((a,b) => a.dueAt - b.dueAt);
}

export function handoffService(atomic) {
  return ({ token, facilityId, kind, id, body, supervisor }) => {
    if (!Object.hasOwn(kinds,kind) || ![facilityId,id,body.owner].every(x=>idPattern.test(x))) throw denied();
    const spec = kinds[kind];
    const role = supervisor ? "SUPERVISOR" : "COIII";
    const grant = actor => actor.assignments.find(g => g.permissionGroup===role && g.scopeType==="FACILITY" && g.facilityId===facilityId);
    return atomic(token,async (tx,initial,at,recheck) => {
      const first = grant(initial);
      if (!first) throw denied();
      const where = { id,...active(facilityId) };
      const task = await tx[spec.table].findFirst({where,select:{accountId:true}});
      if (!task) throw denied();
      await spec.lock(tx,{participantId:task.accountId,actorId:initial.id,itemId:id,facilityId,token});
      await tx.$queryRaw`SELECT id FROM access_assignments WHERE facility_id=${facilityId}::uuid AND id IN (${first.id}::uuid,${body.owner}::uuid) FOR SHARE`;
      if (kind === "application") await tx.$queryRaw`SELECT id FROM application_review_authorizations WHERE assignment_id=${body.owner}::uuid FOR SHARE`;
      else await tx.$queryRaw`SELECT id FROM inquiry_review_authorizations WHERE assignment_id=${body.owner}::uuid FOR SHARE`;
      const {actor,now} = await recheck();
      if (grant(actor)?.id !== first.id) throw denied();
      const current = await tx[spec.table].findFirst({where,select});
      if (!current) throw denied();
      const policy = await tx.facility.findUniqueOrThrow({where:{id:facilityId},select:policyFields});
      const target = eligible(await candidates(tx,facilityId,now,spec),current,spec,policy).find(r=>r.id===body.owner);
      if (!target || (!supervisor && target.accountId !== actor.id)) throw denied();
      const last = current.handoffs[0];
      const revision = last?.revision ?? 0;
      const authorizationId = target[spec.grants][0].id;
      if (body.revision!==String(revision) || (last?.ownerId===target.id && last.authorizationId===authorizationId && last.ownerRevision===target._count.changes)) throw changed("The owner changed. Check the current assignment.");
      const reason = reasonText(body.reason);
      if (!reason) throw changed("Enter a short handoff reason without personal details.");
      await tx.reviewHandoff.create({ data:{[spec.key]:id, ownerId:target.id,ownerRevision:target._count.changes,actorId:first.id,authorizationId,reason,revision:revision+1,occurredAt:now} });
    });
  };
}
