import { channelFields, channelSettings } from "./channel-settings.js";
import { postOfferReminders } from "../delivery/offers.js";
import { offerQueue, offerService } from "./offers.js";
import { createReplyReviews, facilityReplies } from "./reply-reviews.js";
import { reviewWork, handoffService } from "./review-handoffs.js";
import { StaffProblem, changed, denied, holds, idPattern, reasonText, stateOf } from "./common.js";
import { createRunner } from "./transaction.js";
import { createCapabilityManagement, delegatedFacilities, delegationHistory } from "./capabilities.js";
import { createInquirySubmissions, facilityInquiries } from "./inquiry-submissions.js";
import { createApplicationSubmissions, facilityApplications } from "./application-submissions.js";
import { createInquiryReviews, facilityReviews } from "./inquiry-reviews.js";
import { createDeliveryService } from "../delivery/service.js";
import { createReviewAuthority, reviewAuthorityHistory } from "./review-authority.js";
import { createApplicationReviews, facilityApplicationReviews } from "./application-reviews.js";
import { applicationReviewAuthorityHistory, createApplicationReviewAuthority } from "./application-review-authority.js";

export { StaffProblem };

const enrollmentRoles = ["ADMINISTRATOR", "SUPERVISOR", "DESIGNATED_REVIEWER", "PROVIDER_MANAGER"];
const roleLabel = { COIII: "COIII", SUPERVISOR: "Facility supervisor" };
const isAdministrator = (actor) => actor.assignments.some((g) => g.permissionGroup === "ADMINISTRATOR");
const facilitiesFor = (actor, group) => [...new Set(actor.assignments
  .filter((g) => g.permissionGroup === group && g.scopeType === "FACILITY").map((g) => g.facilityId))];

const assignmentFields = {
  id: true, permissionGroup: true, status: true, effectiveFrom: true, effectiveUntil: true, grantedAt: true,
  suspendedAt: true, suspensionReason: true,
  suspendedBy: { select: { displayName: true } },
  account: { select: { id: true, displayName: true, status: true } },
  facility: { select: { name: true } },
  capabilityDelegations: {
    where: { revokedAt: null }, take: 1,
    select: { delegatedAt: true, delegationReason: true, delegatedBy: { select: { displayName: true } } },
  },
  reviewAuthorizations: {
    where: { revokedAt: null }, take: 1,
    select: { grantedAt: true, grantReason: true, grantedBy: { select: { displayName: true } } },
  },
  applicationReviewAuthorizations: {
    where: { revokedAt: null }, take: 1,
    select: { grantedAt: true, grantReason: true, grantedBy: { select: { displayName: true } } },
  },
};

// Facility-scoped COIII and supervisor workspaces. Every call re-reads the signed-in account inside a
// transaction (verifiedActor) and checks the actor's own current assignments; nothing from the browser
// grants a scope. No applicant, draft, message or attachment content is read here: the queue lists
// participant-approved questions and applications awaiting submission, and questions and applications in DOC review, by
// participant, time, deadline and status only (src/staff/inquiry-submissions.js, src/staff/application-submissions.js,
// src/staff/inquiry-reviews.js). Only the review page, for an
// authorized reviewer, reads a submitted question, and each such read is logged. `catalogClock` judges listing freshness at
// submission; it is the same clock except in tests that move the catalog separately.
export function createStaffWorkspaces({ db, passwordOnlyAccount, requireWorkstationGrant = false, clock = () => new Date(), catalogClock = clock }) {
  const { read, atomic } = createRunner({ db, passwordOnlyAccount, requireWorkstationGrant, clock });
  // Approved applications and questions are delivered to the program's inbox by this service (src/delivery/service.js).
  const delivery = createDeliveryService({ db, clock, catalogClock });

  // Capability-management delegation applies to COIII rows only. A delegation stays on record while its
  // assignment is suspended but cannot be used then; the supervisor can still revoke it.
  function delegationOf(raw, state, { manages, self, accountActive }) {
    if (raw.permissionGroup !== "COIII") return { delegation: null, canDelegate: false, canRevokeDelegation: false };
    const open = raw.capabilityDelegations[0] ?? null;
    return {
      delegation: open && { at: open.delegatedAt, by: open.delegatedBy.displayName, reason: open.delegationReason, usable: state.key === "active" && accountActive },
      canDelegate: manages && !self && !open && state.key === "active" && accountActive,
      canRevokeDelegation: manages && !self && !!open,
    };
  }

  // Question review authority (src/staff/review-authority.js), COIII rows only. Like the delegation, it stays on
  // record while its assignment is suspended but cannot be used then; the supervisor can still revoke it.
  function reviewOf(raw, state, { manages, self, accountActive }) {
    if (raw.permissionGroup !== "COIII") return { review: null, canAuthorizeReview: false, canRevokeReview: false };
    const open = raw.reviewAuthorizations[0] ?? null;
    return {
      review: open && { at: open.grantedAt, by: open.grantedBy.displayName, reason: open.grantReason, usable: state.key === "active" && accountActive },
      canAuthorizeReview: manages && !self && !open && state.key === "active" && accountActive,
      canRevokeReview: manages && !self && !!open,
    };
  }

  // Application review authority (src/staff/application-review-authority.js): a separate permission from question review,
  // COIII rows only, on record while its assignment is suspended but unusable then; the supervisor can still revoke it.
  function applicationReviewOf(raw, state, { manages, self, accountActive }) {
    if (raw.permissionGroup !== "COIII") return { applicationReview: null, canAuthorizeApplicationReview: false, canRevokeApplicationReview: false };
    const open = raw.applicationReviewAuthorizations[0] ?? null;
    return {
      applicationReview: open && { at: open.grantedAt, by: open.grantedBy.displayName, reason: open.grantReason, usable: state.key === "active" && accountActive },
      canAuthorizeApplicationReview: manages && !self && !open && state.key === "active" && accountActive,
      canRevokeApplicationReview: manages && !self && !!open,
    };
  }

  function row(raw, now, actor, { manages }) {
    const state = stateOf(raw, now);
    const self = raw.account.id === actor.id;
    const accountActive = raw.account.status === "ACTIVE";
    return {
      id: raw.id, name: raw.account.displayName, role: roleLabel[raw.permissionGroup], group: raw.permissionGroup,
      facilityName: raw.facility?.name ?? null, state, grantedAt: raw.grantedAt, effectiveUntil: raw.effectiveUntil,
      suspendedAt: raw.suspendedAt, suspendedBy: raw.suspendedBy?.displayName ?? null, suspensionReason: raw.suspensionReason,
      accountNote: accountActive ? null : "Account " + raw.account.status.toLowerCase(), self,
      canSuspend: manages && !self && raw.status === "ACTIVE",
      canRestore: manages && !self && raw.status === "SUSPENDED" && accountActive,
      ...delegationOf(raw, state, { manages, self, accountActive }),
      ...reviewOf(raw, state, { manages, self, accountActive }),
      ...applicationReviewOf(raw, state, { manages, self, accountActive }),
    };
  }

  const recentChanges = (tx, where) => tx.accessAssignmentChange.findMany({
    where: { assignment: where }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 10,
    select: {
      action: true, reason: true, occurredAt: true, actor: { select: { displayName: true } },
      assignment: { select: { permissionGroup: true, account: { select: { displayName: true } } } },
    },
  });

  return {
    ...createCapabilityManagement({ read, atomic }),
    ...createInquirySubmissions({ read, atomic, catalogClock }),
    ...createApplicationSubmissions({ read, atomic, catalogClock }),
    ...createInquiryReviews({ read, atomic, delivery }),
    ...createApplicationReviews({ read, atomic, delivery }),
    ...createReplyReviews(atomic),
    ...offerService(atomic),
    handoff: handoffService(atomic),
    // The scheduled sweep: attempts every delivery that is due (new, held and waiting, or backing off after an error).
    async deliverDue(options) {
      const counts = await delivery.deliverDue(options);
      await postOfferReminders(db, clock());
      return counts;
    },
    ...createReviewAuthority({ atomic }),
    ...createApplicationReviewAuthority({ atomic }),

    // The workspaces this account's current assignments authorize. A facility appears only when held.
    async destinations(token) {
      return read(token, async (tx, actor, now) => {
        const names = async (ids) => ids.length
          ? tx.facility.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
        return {
          queues: await names(facilitiesFor(actor, "COIII")),
          coverage: await names(facilitiesFor(actor, "SUPERVISOR")),
          capabilities: await delegatedFacilities(tx, actor, now),
          supervisorAccess: isAdministrator(actor),
          enrollment: actor.assignments.some((g) => enrollmentRoles.includes(g.permissionGroup)),
        };
      });
    },

    async queue(token, facilityId) {
      if (!idPattern.test(facilityId)) throw denied();
      return read(token, async (tx, actor, now) => {
        if (!holds(actor, "COIII", facilityId)) throw denied();
        const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, code: true, name: true } });
        if (!facility) throw denied();
        const manager = (await delegatedFacilities(tx, actor, now)).some((item) => item.id === facilityId);
        return {
          facility: { id: facility.id, name: facility.name }, workload: await reviewWork(tx, actor, facilityId, now), name: actor.displayName, canManageCapabilities: manager,
          ...await facilityInquiries(tx, facilityId, now),
          ...await facilityApplications(tx, facilityId, now),
          ...await facilityReviews(tx, actor, facilityId, now),
          ...await facilityApplicationReviews(tx, actor, facilityId, now),
          offers: await offerQueue(tx, actor, facilityId, now),
          withdrawals: await facilityReplies(tx, actor, facilityId, now, true),
          replies: await facilityReplies(tx, actor, facilityId, now),
        };
      });
    },

    // The participant access console (hosted DOC address, H6): only a COIII currently assigned to this facility. Returns
    // the facility in the shape participant code issuing takes; issuing re-checks the session and assignment itself.
    async participantAccess(token, facilityId) {
      if (!idPattern.test(facilityId)) throw denied();
      return read(token, async (tx, actor) => {
        if (!holds(actor, "COIII", facilityId)) throw denied();
        const facility = await tx.facility.findUnique({
          where: { id: facilityId }, select: { id: true, name: true, status: true, agency: { select: { id: true, name: true, status: true } } },
        });
        if (!facility) throw denied();
        return { facility, name: actor.displayName };
      });
    },

    saveChannels: channelSettings(atomic, true),
    async coverage(token, facilityId) {
      if (!idPattern.test(facilityId)) throw denied();
      return read(token, async (tx, actor, now) => {
        if (!holds(actor, "SUPERVISOR", facilityId)) throw denied();
        const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, name: true, ...channelFields, independentInquiryReview: true, independentApplicationReview: true } });
        if (!facility) throw denied();
        const rows = await tx.accessAssignment.findMany({
          where: { facilityId, permissionGroup: { in: ["COIII", "SUPERVISOR"] }, status: { in: ["ACTIVE", "SUSPENDED"] } },
          select: assignmentFields, orderBy: [{ account: { displayName: "asc" } }, { id: "asc" }],
        });
        const staff = rows.map((raw) => row(raw, now, actor, { manages: raw.permissionGroup === "COIII" }));
        return {
          facility, name: actor.displayName,
          workload: await reviewWork(tx, actor, facilityId, now, true),
          coiiis: staff.filter((item) => item.group === "COIII"), supervisors: staff.filter((item) => item.group === "SUPERVISOR"),
          changes: await recentChanges(tx, { facilityId, permissionGroup: "COIII" }),
          delegationChanges: await delegationHistory(tx, facilityId),
          reviewAuthorityChanges: await reviewAuthorityHistory(tx, facilityId),
          applicationReviewAuthorityChanges: await applicationReviewAuthorityHistory(tx, facilityId),
        };
      });
    },

    async supervisors(token) {
      return read(token, async (tx, actor, now) => {
        if (!isAdministrator(actor)) throw denied();
        const rows = await tx.accessAssignment.findMany({
          where: { permissionGroup: "SUPERVISOR", status: { in: ["ACTIVE", "SUSPENDED"] } },
          select: assignmentFields, orderBy: [{ facility: { name: "asc" } }, { account: { displayName: "asc" } }, { id: "asc" }],
        });
        return {
          name: actor.displayName, supervisors: rows.map((raw) => row(raw, now, actor, { manages: true })),
          changes: await recentChanges(tx, { permissionGroup: "SUPERVISOR" }),
        };
      });
    },

    // scope: { facilityId } for a supervisor changing a COIII, { administrator: true } for an administrator
    // changing a supervisor. The assignment, its facility and the authority are all re-read here.
    async change({ token, scope, assignmentId, action, reason, authorityConfirmed }) {
      if (!idPattern.test(assignmentId) || !["suspend", "restore"].includes(action)) throw denied();
      return atomic(token, async (tx, actor, now) => {
        const target = await tx.accessAssignment.findUnique({
          where: { id: assignmentId },
          select: {
            id: true, accountId: true, permissionGroup: true, scopeType: true, facilityId: true, status: true,
            account: { select: { id: true, displayName: true, status: true, isFictional: true, category: true } },
            facility: { select: { status: true, agency: { select: { status: true } } } },
          },
        });
        let authority = null;
        if (target?.scopeType === "FACILITY" && target.account.isFictional && target.account.category === "PROFESSIONAL") {
          if (target.permissionGroup === "COIII" && scope?.facilityId === target.facilityId && holds(actor, "SUPERVISOR", target.facilityId)) authority = "SUPERVISOR";
          if (target.permissionGroup === "SUPERVISOR" && scope?.administrator === true && isAdministrator(actor)) authority = "ADMINISTRATOR";
        }
        // Nobody acts on their own assignment, whatever other authority they hold.
        if (!authority || target.accountId === actor.id) throw denied();

        const restoring = action === "restore";
        const fields = {};
        const text = reasonText(reason);
        if (!text) fields.reason = "Enter a reason of up to 500 characters on one line.";
        if (restoring && authorityConfirmed !== true) fields.authority = "Confirm that you checked this person's current authority.";
        if (Object.keys(fields).length) throw new StaffProblem("invalid", "Check the highlighted fields.", fields);

        const from = restoring ? "SUSPENDED" : "ACTIVE";
        if (target.status !== from) throw changed(restoring ? "This assignment is not suspended." : "This assignment is no longer active.");
        if (restoring && (target.account.status !== "ACTIVE" || target.facility?.status !== "ACTIVE" || target.facility.agency.status !== "ACTIVE")) {
          throw changed("Access can't be restored while the account, facility or agency is not active.");
        }
        const { count } = await tx.accessAssignment.updateMany({
          where: { id: target.id, status: from },
          data: restoring
            ? { status: "ACTIVE", suspendedAt: null, suspendedById: null, suspensionReason: null }
            : { status: "SUSPENDED", suspendedAt: now, suspendedById: actor.id, suspensionReason: text },
        });
        if (count !== 1) throw changed();
        await tx.accessAssignmentChange.create({ data: {
          assignmentId: target.id, action: restoring ? "RESTORED" : "SUSPENDED", actorId: actor.id, actorPermissionGroup: authority,
          reason: text, authorityConfirmed: restoring, occurredAt: now,
        } });
        return { restored: restoring, name: target.account.displayName, role: roleLabel[target.permissionGroup] };
      });
    },
  };
}
