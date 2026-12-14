import { StaffProblem, changed, denied, holds, idPattern, reasonText } from "./common.js";
import { liveCoiii } from "./review-authority.js";
import { lockSession } from "./transaction.js";

// The required review permission for participant APPLICATIONS (PRD sections 3, 6 and 12). It follows the question review
// authority's pattern (src/staff/review-authority.js) and is a separate permission: a facility supervisor records it on
// one COIII facility assignment with a reason, and can revoke it with a reason. Question review authority, the
// capability-management delegation, a COIII assignment alone, a supervisor or an administrator never carries it, and
// submitting an application or owning a task grants none. It cannot be used while its assignment is suspended, outside
// its effective dates, or while the facility or agency is inactive; the row is kept either way. It grants no access to
// drafts.

// The actor's application review authority at one facility right now: their own current COIII assignment there carrying
// an open application review authorization. Returns { assignmentId, authorizationId } or null. Read inside the caller's
// verified-actor transaction, after any locks the caller needs.
export async function applicationReviewAuthority(tx, actor, facilityId, now) {
  if (!holds(actor, "COIII", facilityId)) return null;
  const assignment = await tx.accessAssignment.findFirst({
    where: { ...liveCoiii(actor.id, facilityId, now), applicationReviewAuthorizations: { some: { revokedAt: null } } },
    select: { id: true, applicationReviewAuthorizations: { where: { revokedAt: null }, select: { id: true }, take: 1 } },
    orderBy: { id: "asc" },
  });
  return assignment ? { assignmentId: assignment.id, authorizationId: assignment.applicationReviewAuthorizations[0].id } : null;
}

// Every account with usable application review authority at this facility now (for the queue's "no eligible reviewer" note).
export async function facilityApplicationReviewers(tx, facilityId, now) {
  // accountId undefined: any account (Prisma leaves an undefined filter out).
  const rows = await tx.accessAssignment.findMany({
    where: { ...liveCoiii(undefined, facilityId, now), applicationReviewAuthorizations: { some: { revokedAt: null } } },
    select: { accountId: true },
  });
  return new Set(rows.map((row) => row.accountId));
}

// Recent application review authorizations and revocations for a supervisor's own facility.
export async function applicationReviewAuthorityHistory(tx, facilityId) {
  const rows = await tx.applicationReviewAuthorization.findMany({
    where: { facilityId }, orderBy: [{ grantedAt: "desc" }, { id: "desc" }], take: 10,
    select: {
      grantedAt: true, grantReason: true, revokedAt: true, revocationReason: true,
      account: { select: { displayName: true } }, grantedBy: { select: { displayName: true } }, revokedBy: { select: { displayName: true } },
    },
  });
  return rows.flatMap((row) => [
    ...(row.revokedAt ? [{ kind: "revoked", at: row.revokedAt, by: row.revokedBy.displayName, who: row.account.displayName, reason: row.revocationReason }] : []),
    { kind: "authorized", at: row.grantedAt, by: row.grantedBy.displayName, who: row.account.displayName, reason: row.grantReason },
  ]).sort((a, b) => b.at - a.at);
}

export function createApplicationReviewAuthority({ atomic }) {
  return {
    // A supervisor authorizes or revokes application review for one COIII assignment at their own facility. Only that
    // facility's supervisor acts, never on their own assignment, and only a COIII facility assignment there can carry it.
    // Locks, in the question authority's order (the supervisor's own assignment, the target assignment and account, the
    // facility and agency, the target's application review authorizations FOR UPDATE, then the supervisor's workstation
    // grant and session), then re-reads the clock and re-verifies the session (recheck) and judges at that reading.
    async changeApplicationReviewAuthority({ token, facilityId, assignmentId, action, reason }) {
      if (!idPattern.test(facilityId) || !idPattern.test(assignmentId) || !["authorize", "revoke"].includes(action)) throw denied();
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        const targetOf = () => tx.accessAssignment.findUnique({
          where: { id: assignmentId },
          select: {
            id: true, accountId: true, permissionGroup: true, scopeType: true, facilityId: true,
            account: { select: { displayName: true, isFictional: true, category: true } },
            applicationReviewAuthorizations: { where: { revokedAt: null }, select: { id: true } },
          },
        });
        const eligibleFor = (target, actor) => target && target.permissionGroup === "COIII" && target.scopeType === "FACILITY" && target.facilityId === facilityId &&
          target.account.isFictional && target.account.category === "PROFESSIONAL" &&
          holds(actor, "SUPERVISOR", facilityId) && target.accountId !== actor.id;
        const first = await targetOf();
        if (!eligibleFor(first, firstActor)) throw denied();
        const text = reasonText(reason);
        if (!text) throw new StaffProblem("invalid", "Check the highlighted field.", { reason: "Enter a reason of up to 500 characters on one line." });

        // Locks (these may wait).
        await tx.$queryRaw`
          SELECT id FROM access_assignments
          WHERE account_id = ${firstActor.id}::uuid AND facility_id = ${facilityId}::uuid AND permission_group = 'SUPERVISOR' AND scope_type = 'FACILITY'
          FOR SHARE`;
        await tx.$queryRaw`
          SELECT assignment.id FROM access_assignments AS assignment JOIN accounts AS account ON account.id = assignment.account_id
          WHERE assignment.id = ${assignmentId}::uuid FOR SHARE OF assignment, account`;
        await tx.$queryRaw`
          SELECT facility.id FROM facilities AS facility JOIN agencies AS agency ON agency.id = facility.agency_id
          WHERE facility.id = ${facilityId}::uuid FOR SHARE OF facility, agency`;
        await tx.$queryRaw`SELECT id FROM application_review_authorizations WHERE assignment_id = ${assignmentId}::uuid FOR UPDATE`;
        await lockSession(tx, token);

        // The decision, at a reading taken after every lock was granted, with the session and workstation verified again.
        const { actor, now } = await recheck();
        const target = await targetOf();
        if (!eligibleFor(target, actor)) throw denied();
        const open = target.applicationReviewAuthorizations[0];
        const name = target.account.displayName;
        if (action === "authorize") {
          if (open) throw changed("This COIII already has application review authority.");
          const live = await tx.accessAssignment.count({ where: { id: target.id, ...liveCoiii(target.accountId, facilityId, now) } });
          if (live !== 1) throw changed("This COIII assignment isn't active, so review authority can't be given now.");
          await tx.applicationReviewAuthorization.create({ data: {
            assignmentId: target.id, facilityId, accountId: target.accountId, grantedById: actor.id, grantedAt: now, grantReason: text,
          } });
          return { authorized: true, name };
        }
        if (!open) throw changed("This COIII doesn't currently have application review authority.");
        const { count } = await tx.applicationReviewAuthorization.updateMany({
          where: { id: open.id, revokedAt: null }, data: { revokedById: actor.id, revokedAt: now, revocationReason: text },
        });
        if (count !== 1) throw changed();
        return { authorized: false, name };
      });
    },
  };
}
