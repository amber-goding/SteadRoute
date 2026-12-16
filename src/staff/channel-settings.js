import { changed, denied, idPattern, reasonText } from "./common.js";
import { lockSession } from "./transaction.js";
import { coversProgram, providerGrants } from "../provider/representation.js";

// Configuration only for the fictional service. Neither switch grants a participant
// permission, makes a listing public, publishes a form or approves transmission.
export const channelFields = {
  inquiriesEnabled: true, applicationsEnabled: true, channelRevision: true,
};

export function channelSettings(atomic, facility) {
  return ({ token, programId, id, body }) => {
    if (!idPattern.test(id) || (!facility && !idPattern.test(programId))) throw denied();
    return atomic(token, async (tx, initial, at, recheck) => {
      const target = facility ? tx.facility : tx.programLocation;
      const where = facility ? { id, isFictional: true } : { id, programId, participationStatus: "PARTICIPATING", program: { organization: { isFictional: true } } };
      async function authorize(actor, now) {
        if (!actor.isFictional) throw denied();
        if (facility) {
          const assignment = actor.assignments.find(g => g.permissionGroup === "SUPERVISOR" && g.scopeType === "FACILITY" && g.facilityId === id);
          if (!assignment?.id) throw denied();
          return assignment.id;
        }
        const program = await tx.program.findUnique({ where: { id: programId }, select: { id: true, organizationId: true } });
        const grant = program && (await providerGrants(tx, actor.id, now)).find(g => g.permissionGroup === "PROVIDER_MANAGER" && coversProgram(g, program));
        if (!grant) throw denied();
        return grant.id;
      }
      const assignmentId = await authorize(initial, at);
      if (!await target.count({ where })) throw denied();
      await tx.$queryRaw`SELECT id FROM access_assignments WHERE id=${assignmentId}::uuid FOR SHARE`;
      if (facility) {
        await tx.$queryRaw`SELECT f.id FROM facilities f JOIN agencies a ON f.agency_id=a.id WHERE f.id=${id}::uuid FOR UPDATE OF f FOR SHARE OF a`;
      } else {
        await tx.$queryRaw`SELECT l.id FROM program_locations l JOIN programs p ON p.id=l.program_id JOIN organizations o ON o.id=p.organization_id WHERE l.id=${id}::uuid FOR UPDATE OF l FOR SHARE OF p,o`;
      }
      await lockSession(tx,token);
      const { actor, now } = await recheck();
      if (await authorize(actor, now) !== assignmentId) throw denied();
      const row = await target.findFirst({ where, select: channelFields });
      if (!row) throw denied();
      if (String(row.channelRevision) !== body.revision) throw changed("Settings changed. Check the current choices and try again.");
      const reason = reasonText(body.reason);
      if (!reason || ![body.questions,body.applications].every(value => ["on","off"].includes(value))) throw changed("Choose both settings and give a reason of up to 500 characters.");
      const questions = body.questions === "on";
      const applications = body.applications === "on";
      if (row.inquiriesEnabled === questions && row.applicationsEnabled === applications) throw changed("Both choices are already in effect.");
      const revision = row.channelRevision + 1;
      const result = await target.updateMany({ where: { ...where, channelRevision: row.channelRevision }, data: {
        inquiriesEnabled: questions, applicationsEnabled: applications, channelRevision: revision,
      } });
      if (!result.count) throw changed("The settings changed. Review them again.");
      await tx.channelChange.create({ data: {
        [facility ? "facilityId" : "programLocationId"]: id, assignmentId, revision, changedAt: now, reason,
        priorQuestions: row.inquiriesEnabled, priorApplications: row.applicationsEnabled, questions, applications,
      } });
    });
  };
}
