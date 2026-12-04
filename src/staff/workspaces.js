import { verifiedActor } from "../auth/professional-actor.js";
import { isToken, tokenDigest } from "../auth/secrets.js";
import { demoDocAccount } from "../auth/professional-enrollment.js";
import { examplesForFacility } from "./queue-examples.js";

// kind: "session" (no current session), "denied" (not authorized; one uniform answer, so a response
// never confirms that another facility's record exists), "invalid" (fix the form) or "changed"
// (the record moved on; check its current status).
export class StaffProblem extends Error {
  constructor(kind, message, fields = {}) {
    super(message);
    this.kind = kind;
    this.fields = fields;
  }
}

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const enrollmentRoles = ["ADMINISTRATOR", "SUPERVISOR", "DESIGNATED_REVIEWER", "PROVIDER_MANAGER"];
const roleLabel = { COIII: "COIII", SUPERVISOR: "Facility supervisor" };
const denied = () => new StaffProblem("denied", "This workspace isn't available.");
const changed = (message = "This assignment changed. Check its current status.") => new StaffProblem("changed", message);

function holds(actor, group, facilityId) {
  return actor.assignments.some((g) => g.permissionGroup === group && g.scopeType === "FACILITY" && g.facilityId === facilityId);
}
const isAdministrator = (actor) => actor.assignments.some((g) => g.permissionGroup === "ADMINISTRATOR");
const facilitiesFor = (actor, group) => [...new Set(actor.assignments
  .filter((g) => g.permissionGroup === group && g.scopeType === "FACILITY").map((g) => g.facilityId))];

function reasonText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length >= 1 && text.length <= 500 && !/[\x00-\x1f\x7f]/.test(text) ? text : "";
}

function stateOf(row, now) {
  if (row.status === "SUSPENDED") return { key: "suspended", label: "Suspended" };
  if (row.effectiveFrom && row.effectiveFrom > now) return { key: "pending", label: "Not yet effective" };
  if (row.effectiveUntil && row.effectiveUntil <= now) return { key: "expired", label: "Expired" };
  return { key: "active", label: "Active" };
}

const assignmentFields = {
  id: true, permissionGroup: true, status: true, effectiveFrom: true, effectiveUntil: true, grantedAt: true,
  suspendedAt: true, suspensionReason: true,
  suspendedBy: { select: { displayName: true } },
  account: { select: { id: true, displayName: true, status: true } },
  facility: { select: { name: true } },
};

// Facility-scoped COIII and supervisor workspaces. Every call re-reads the signed-in account inside a
// transaction (verifiedActor) and checks the actor's own current assignments; nothing from the browser
// grants a scope. No applicant, draft, message or attachment content is read here.
export function createStaffWorkspaces({ db, passwordOnlyAccount = demoDocAccount, clock = () => new Date() }) {
  // A session that no longer verifies (expired, account or assignment no longer active, sign-in method no
  // longer allowed) is ended, so it cannot silently resume if authority later returns. Sign in again.
  async function endSession(token) {
    if (isToken(token)) await db.professionalSession.deleteMany({ where: { tokenHash: tokenDigest(token) } });
  }

  async function run(token, work, options) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.$transaction(async (tx) => {
          const now = clock();
          const actor = await verifiedActor(tx, token, now, passwordOnlyAccount);
          if (!actor) throw new StaffProblem("session", "Your session ended.");
          return work(tx, actor, now);
        }, options);
      } catch (error) {
        if (error instanceof StaffProblem && error.kind === "session") await endSession(token);
        if (error.code === "P2034" && attempt < 2) continue;
        if (["P2034", "P2002"].includes(error.code)) throw changed("The request changed. Check its current status.");
        throw error;
      }
    }
  }
  const read = (token, work) => run(token, work);
  const atomic = (token, work) => run(token, work, { isolationLevel: "Serializable" });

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
    // The workspaces this account's current assignments authorize. A facility appears only when held.
    async destinations(token) {
      return read(token, async (tx, actor) => {
        const names = async (ids) => ids.length
          ? tx.facility.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
        return {
          queues: await names(facilitiesFor(actor, "COIII")),
          coverage: await names(facilitiesFor(actor, "SUPERVISOR")),
          supervisorAccess: isAdministrator(actor),
          enrollment: actor.assignments.some((g) => enrollmentRoles.includes(g.permissionGroup)),
        };
      });
    },

    async queue(token, facilityId) {
      if (!idPattern.test(facilityId)) throw denied();
      return read(token, async (tx, actor) => {
        if (!holds(actor, "COIII", facilityId)) throw denied();
        const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, code: true, name: true } });
        if (!facility) throw denied();
        return { facility: { id: facility.id, name: facility.name }, items: examplesForFacility(facility.code), name: actor.displayName };
      });
    },

    async coverage(token, facilityId) {
      if (!idPattern.test(facilityId)) throw denied();
      return read(token, async (tx, actor, now) => {
        if (!holds(actor, "SUPERVISOR", facilityId)) throw denied();
        const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, name: true } });
        if (!facility) throw denied();
        const rows = await tx.accessAssignment.findMany({
          where: { facilityId, permissionGroup: { in: ["COIII", "SUPERVISOR"] }, status: { in: ["ACTIVE", "SUSPENDED"] } },
          select: assignmentFields, orderBy: [{ account: { displayName: "asc" } }, { id: "asc" }],
        });
        const staff = rows.map((raw) => row(raw, now, actor, { manages: raw.permissionGroup === "COIII" }));
        return {
          facility, name: actor.displayName,
          coiiis: staff.filter((item) => item.group === "COIII"), supervisors: staff.filter((item) => item.group === "SUPERVISOR"),
          changes: await recentChanges(tx, { facilityId, permissionGroup: "COIII" }),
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
