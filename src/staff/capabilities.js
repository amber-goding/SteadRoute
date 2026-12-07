import { StaffProblem, changed, denied, holds, idPattern, reasonText } from "./common.js";
import { BLOCKERS, effectiveSubmission } from "../capabilities/effective.js";

// Participant inquiry and application permissions (PRD sections 3 and 6), managed by a COIII whom a
// supervisor has delegated. Every call runs inside the caller's verified-actor transaction (see
// workspaces.js): the session, account, COIII assignment, delegation and the participant's CURRENT
// facility are re-read there, never taken from the page. Nothing here reads drafts, applications,
// messages or attachments, and enabling a permission grants no consent, review authority, provider
// participation or permission to deliver.

const KINDS = {
  inquiries: { label: "New inquiries", flag: "inquiriesEnabled", previous: "previousInquiriesEnabled" },
  applications: { label: "New applications", flag: "applicationsEnabled", previous: "previousApplicationsEnabled" },
};
const LOOKUP_MAX = 20;

const scopeWhere = (actorId, now) => ({
  accountId: actorId, permissionGroup: "COIII", scopeType: "FACILITY", status: "ACTIVE", grantedAt: { lte: now },
  AND: [
    { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
    { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
  ],
  facility: { status: "ACTIVE", agency: { status: "ACTIVE" } },
  capabilityDelegations: { some: { revokedAt: null } },
});

// The COIII facility assignments that carry an open delegation right now. A COIII assignment without one,
// a supervisor or an administrator never appears here.
export async function delegatedFacilities(tx, actor, now) {
  const rows = await tx.accessAssignment.findMany({
    where: scopeWhere(actor.id, now), select: { facility: { select: { id: true, name: true } } },
  });
  const byId = new Map(rows.map((row) => [row.facility.id, row.facility]));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// Authority to manage capabilities at one facility: the actor's own current COIII assignment there AND an
// open delegation on that exact assignment. Anything else is the same uniform denial.
async function requireManager(tx, actor, facilityId, now) {
  if (!idPattern.test(facilityId) || !holds(actor, "COIII", facilityId)) throw denied();
  const assignment = await tx.accessAssignment.findFirst({
    where: { ...scopeWhere(actor.id, now), facilityId }, select: { id: true, facility: { select: { id: true, name: true } } },
  });
  if (!assignment) throw denied();
  return assignment.facility;
}

function clean(value, min, max) {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return text.length >= min && text.length <= max && !/[\x00-\x1f\x7f]/.test(text) ? text : "";
}

// The participant must currently be at this facility and be a fictional participant account. A participant
// who moved, a missing participant and a participant elsewhere all look the same.
async function requireParticipant(tx, facilityId, profileId) {
  if (!idPattern.test(profileId)) throw denied();
  const profile = await tx.participantProfile.findUnique({
    where: { id: profileId },
    select: {
      id: true, currentFacilityId: true,
      account: { select: { displayName: true, docNumber: true, status: true, category: true, isFictional: true } },
      primaryCoiii: { select: { displayName: true } },
    },
  });
  if (!profile || profile.currentFacilityId !== facilityId || profile.account.category !== "PARTICIPANT" || !profile.account.isFictional) throw denied();
  return profile;
}

const currentRecord = (tx, profileId, facilityId) => tx.participantCapability.findUnique({
  where: { participantProfileId_facilityId: { participantProfileId: profileId, facilityId } },
});

function describe(facility, account, capability) {
  const effective = effectiveSubmission({ facility, account, capability });
  return Object.entries(KINDS).map(([kind, meta]) => ({
    kind, label: meta.label, ...effective[kind], blockerText: effective[kind].blockers.map((code) => BLOCKERS[code]),
  }));
}

const settingsOf = (facility) => ({
  id: facility.id, status: facility.status, agencyStatus: facility.agency.status,
  inquiriesEnabled: facility.inquiriesEnabled, applicationsEnabled: facility.applicationsEnabled,
});

// Recent delegation and revocation records for a supervisor's own facility.
export async function delegationHistory(tx, facilityId) {
  const rows = await tx.capabilityDelegation.findMany({
    where: { facilityId }, orderBy: [{ delegatedAt: "desc" }, { id: "desc" }], take: 10,
    select: {
      delegatedAt: true, delegationReason: true, revokedAt: true, revocationReason: true,
      account: { select: { displayName: true } }, delegatedBy: { select: { displayName: true } }, revokedBy: { select: { displayName: true } },
    },
  });
  return rows.flatMap((row) => [
    ...(row.revokedAt ? [{ kind: "revoked", at: row.revokedAt, by: row.revokedBy.displayName, who: row.account.displayName, reason: row.revocationReason }] : []),
    { kind: "delegated", at: row.delegatedAt, by: row.delegatedBy.displayName, who: row.account.displayName, reason: row.delegationReason },
  ]).sort((a, b) => b.at - a.at);
}

export function createCapabilityManagement({ read, atomic }) {
  return {
    // A search of the manager's own facility only, by name or DOC number. The criteria never leave the
    // request body. Routine fields only: name, DOC number, primary COIII and account status (PRD section 6).
    async lookupParticipants(token, facilityId, rawQuery) {
      return read(token, async (tx, actor, now) => {
        const facility = await requireManager(tx, actor, facilityId, now);
        const query = clean(rawQuery, 2, 64);
        if (!query) throw new StaffProblem("invalid", "Check the search.", { query: "Enter at least 2 characters of a name or DOC number, on one line." });
        const rows = await tx.participantProfile.findMany({
          where: {
            currentFacilityId: facilityId,
            account: { category: "PARTICIPANT", isFictional: true, OR: [{ docNumber: { equals: query, mode: "insensitive" } }, { displayName: { contains: query, mode: "insensitive" } }] },
          },
          select: { id: true, account: { select: { displayName: true, docNumber: true, status: true } }, primaryCoiii: { select: { displayName: true } } },
          orderBy: [{ account: { displayName: "asc" } }, { id: "asc" }], take: LOOKUP_MAX + 1,
        });
        return {
          facility, name: actor.displayName, query, more: rows.length > LOOKUP_MAX,
          results: rows.slice(0, LOOKUP_MAX).map((row) => ({
            id: row.id, name: row.account.displayName, docNumber: row.account.docNumber, status: row.account.status,
            primaryCoiii: row.primaryCoiii?.displayName ?? null,
          })),
        };
      });
    },

    async facilityPage(token, facilityId) {
      return read(token, async (tx, actor, now) => ({ facility: await requireManager(tx, actor, facilityId, now), name: actor.displayName }));
    },

    async participantCapabilities(token, facilityId, profileId) {
      return read(token, async (tx, actor, now) => {
        await requireManager(tx, actor, facilityId, now);
        const profile = await requireParticipant(tx, facilityId, profileId);
        const facility = await tx.facility.findUnique({
          where: { id: facilityId },
          select: { id: true, name: true, status: true, inquiriesEnabled: true, applicationsEnabled: true, agency: { select: { status: true } } },
        });
        const capability = await currentRecord(tx, profileId, facilityId);
        const history = capability ? await tx.participantCapabilityChange.findMany({
          where: { capabilityId: capability.id }, orderBy: [{ revision: "desc" }], take: 10,
          select: {
            revision: true, changedAt: true, reason: true, changedBy: { select: { displayName: true } },
            inquiriesEnabled: true, applicationsEnabled: true, previousInquiriesEnabled: true, previousApplicationsEnabled: true,
          },
        }) : [];
        return {
          name: actor.displayName, facility: { id: facility.id, name: facility.name },
          participant: { id: profile.id, name: profile.account.displayName, docNumber: profile.account.docNumber, status: profile.account.status, primaryCoiii: profile.primaryCoiii?.displayName ?? null },
          revision: capability?.revision ?? 0,
          lastChange: capability?.lastChangedAt ? { at: capability.lastChangedAt } : null,
          permissions: describe(settingsOf(facility), profile.account, capability),
          history: history.map((entry) => ({
            revision: entry.revision, at: entry.changedAt, reason: entry.reason, by: entry.changedBy.displayName,
            changes: Object.values(KINDS).filter((meta) => entry[meta.flag] !== entry[meta.previous]).map((meta) => ({ label: meta.label, from: entry[meta.previous], to: entry[meta.flag] })),
          })),
        };
      });
    },

    // Sets ONE permission for a participant currently at this facility. The other permission and every other
    // record are left exactly as they were. `revision` is what the staff member saw; a newer decision wins.
    async setCapability({ token, facilityId, profileId, kind, enabled, reason, revision }) {
      if (!Object.hasOwn(KINDS, kind) || typeof enabled !== "boolean") throw denied();
      const meta = KINDS[kind];
      return atomic(token, async (tx, actor, now) => {
        await requireManager(tx, actor, facilityId, now);
        const profile = await requireParticipant(tx, facilityId, profileId);
        const text = reasonText(reason);
        if (!text) throw new StaffProblem("invalid", "Check the highlighted field.", { reason: "Enter a reason of up to 500 characters on one line." });
        const stale = () => changed("This participant's permissions changed after you opened the page. Check the current settings below; nothing was saved.");
        if (!/^\d{1,9}$/.test(String(revision))) throw stale();
        const seen = Number(revision);
        const record = await currentRecord(tx, profileId, facilityId);
        const current = record?.revision ?? 0;
        if (seen !== current) throw stale();
        if ((record?.[meta.flag] ?? false) === enabled) throw changed(`${meta.label} ${enabled ? "are" : "were"} already ${enabled ? "on" : "off"}. Nothing was saved.`);
        if (enabled && profile.account.status !== "ACTIVE") {
          throw new StaffProblem("invalid", "This permission can't be turned on.", { state: "The participant's account is not active, so new submissions can't be turned on." });
        }
        const next = { inquiriesEnabled: record?.inquiriesEnabled ?? false, applicationsEnabled: record?.applicationsEnabled ?? false, [meta.flag]: enabled };
        const nextRevision = current + 1;
        let capabilityId = record?.id;
        if (record) {
          const { count } = await tx.participantCapability.updateMany({
            where: { id: record.id, revision: current },
            data: { [meta.flag]: enabled, revision: nextRevision, lastChangedById: actor.id, lastChangedAt: now },
          });
          if (count !== 1) throw stale();
        } else {
          capabilityId = (await tx.participantCapability.create({ data: {
            participantProfileId: profileId, facilityId, ...next, revision: nextRevision, lastChangedById: actor.id, lastChangedAt: now,
          } })).id;
        }
        await tx.participantCapabilityChange.create({ data: {
          capabilityId, inquiriesEnabled: next.inquiriesEnabled, applicationsEnabled: next.applicationsEnabled,
          previousInquiriesEnabled: record?.inquiriesEnabled ?? false, previousApplicationsEnabled: record?.applicationsEnabled ?? false,
          revision: nextRevision, changedById: actor.id, changedAt: now, reason: text,
        } });
        const facility = await tx.facility.findUnique({
          where: { id: facilityId },
          select: { id: true, status: true, inquiriesEnabled: true, applicationsEnabled: true, agency: { select: { status: true } } },
        });
        const after = describe(settingsOf(facility), profile.account, { ...next, facilityId });
        return { kind, label: meta.label, enabled, name: profile.account.displayName, effective: after.find((item) => item.kind === kind) };
      });
    },

    // A supervisor delegates capability management to one COIII assignment at their own facility, or revokes
    // it. Only the facility's supervisor can act, never on their own assignment, and only a COIII facility
    // assignment at that facility can carry it. Suspending or revoking the assignment stops use at once;
    // the delegation row is kept as history either way.
    async changeDelegation({ token, facilityId, assignmentId, action, reason }) {
      if (!idPattern.test(facilityId) || !idPattern.test(assignmentId) || !["delegate", "revoke"].includes(action)) throw denied();
      return atomic(token, async (tx, actor, now) => {
        const target = await tx.accessAssignment.findUnique({
          where: { id: assignmentId },
          select: {
            id: true, accountId: true, permissionGroup: true, scopeType: true, facilityId: true, status: true,
            effectiveFrom: true, effectiveUntil: true, grantedAt: true,
            account: { select: { id: true, displayName: true, status: true, isFictional: true, category: true } },
            facility: { select: { status: true, agency: { select: { status: true } } } },
            capabilityDelegations: { where: { revokedAt: null }, select: { id: true } },
          },
        });
        const eligible = target && target.permissionGroup === "COIII" && target.scopeType === "FACILITY" && target.facilityId === facilityId &&
          target.account.isFictional && target.account.category === "PROFESSIONAL" &&
          holds(actor, "SUPERVISOR", facilityId) && target.accountId !== actor.id;
        if (!eligible) throw denied();
        const text = reasonText(reason);
        if (!text) throw new StaffProblem("invalid", "Check the highlighted field.", { reason: "Enter a reason of up to 500 characters on one line." });
        const open = target.capabilityDelegations[0];
        const name = target.account.displayName;
        if (action === "delegate") {
          if (open) throw changed("This COIII is already authorized to manage participant capabilities.");
          const live = target.status === "ACTIVE" && target.grantedAt && target.grantedAt <= now && (!target.effectiveFrom || target.effectiveFrom <= now) &&
            (!target.effectiveUntil || target.effectiveUntil > now) && target.account.status === "ACTIVE" &&
            target.facility.status === "ACTIVE" && target.facility.agency.status === "ACTIVE";
          if (!live) throw changed("This COIII assignment isn't active, so it can't be delegated now.");
          await tx.capabilityDelegation.create({ data: {
            assignmentId: target.id, facilityId, accountId: target.accountId, delegatedById: actor.id, delegatedAt: now, delegationReason: text,
          } });
          return { delegated: true, name };
        }
        if (!open) throw changed("This COIII is not currently authorized to manage participant capabilities.");
        const { count } = await tx.capabilityDelegation.updateMany({
          where: { id: open.id, revokedAt: null }, data: { revokedById: actor.id, revokedAt: now, revocationReason: text },
        });
        if (count !== 1) throw changed();
        return { delegated: false, name };
      });
    },
  };
}
