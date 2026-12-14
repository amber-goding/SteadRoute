// Facility submission of a participant-approved application into DOC review (PRD sections 3, 6, 11, 12, 13 and 23; AC05,
// AC06; wireframes 11 and 12).
//
// Any authorized COIII covering the participant's CURRENT facility may enter the participant's unchanged approved
// version into facility review within the original 24 hours after approval. No reassignment or ownership is needed,
// and the capability-management delegation is not involved. Every call runs inside the caller's verified-actor
// transaction (src/staff/transaction.js): the session, account, assignments, sign-in method and (hosted DOC address)
// workstation grant are re-read there, and scope comes only from the actor's own assignments and the participant's
// current facility, never from the page.
//
// What staff see at this step is limited to what submission needs: the participant's name and DOC number (routine
// facility lookup fields), the recipient program and location, the application form version, the approval time and the
// original deadline. Answers and the participant's information are not shown here; they are read in DOC review (a later
// step), so there is no sensitive-record access to log at this one. Private drafts never appear: only applications the
// participant explicitly approved are listed. A participant at another facility, an unknown approval and another
// facility's URL all get the same uniform denial.
//
// Submission locks, in the order the participant's own approval and Make changes use, the participant's account and
// profile, the application row and its approval, then the COIII's own assignment, the facility and agency, the
// program-location, its published form version and the participant's capability, and last the COIII's workstation grant
// and session (lockSession: grant first, then session, as grant revocation does). Only after every lock is held does it
// read the clock again and re-verify the session and workstation (recheck), then decide at that reading: the COIII's
// coverage of the participant's current facility, the approval still open and inside its window, the exact approved
// revision, form version and content digest, a complete application, the participant's application permission, the
// program's eligibility and the form version still being the published one. It then consumes the approval once, marks
// the application SUBMITTED, creates exactly one review item holding the submitting COIII and facility and the review
// clock (queue entry time and the two-business-day due time), and appends the SUBMITTED event. Nothing is delivered,
// notified or made readable to a provider.
import { dateTime } from "../catalog/format.js";
import { applicationDigest, consentUsable, incompleteReasons, reviewDueAt } from "../applications/consent.js";
import { applicationPermissionBlockers, applicationProgramProblem, loadApprovedVersion } from "../participant/application-store.js";
import { changed, denied, holds, idPattern } from "./common.js";
import { participantAt, recipientFields, recipientOf } from "./inquiry-submissions.js";
import { lockSession } from "./transaction.js";

// What this step may read about an approval: its own fixed facts, the participant's routine identifiers and current
// facility, the recipient and form version number, and (once consumed) its review item's times and submitter. It never
// selects the participant's application row, answers or information.
const consentFields = {
  id: true, draftId: true, accountId: true, programLocationId: true, formVersionId: true, draftRevision: true, contentDigest: true, status: true,
  approvedAt: true, expiresAt: true, endedAt: true,
  account: { select: { displayName: true, docNumber: true, category: true, isFictional: true, participantProfile: { select: { currentFacilityId: true } } } },
  programLocation: { select: recipientFields },
  formVersion: { select: { versionNumber: true } },
  reviewItem: { select: { submittedAt: true, reviewDueAt: true, submittedBy: { select: { displayName: true } } } },
};

// The staff page's check that the exact approved version is still in place, read as a count over the application row's
// own columns (never its answers or information). An approved application's content cannot change without leaving
// APPROVED, which advances its revision, so the same revision and status mean the same content.
const exactApprovedVersion = (consent) => ({
  id: consent.draftId, status: "APPROVED", revision: consent.draftRevision, programLocationId: consent.programLocationId, formVersionId: consent.formVersionId,
});
const approvedVersionInPlace = async (tx, consent) => (await tx.participantApplicationDraft.count({ where: exactApprovedVersion(consent) })) === 1;

const atFacility = (consent, facilityId) => consent.account.category === "PARTICIPANT" && consent.account.isFictional &&
  consent.account.participantProfile?.currentFacilityId === facilityId;

const PROGRAM_PROBLEMS = Object.freeze({
  unavailable: "The program's listing isn't shown right now, so it can't take applications.",
  research: "The program is a research listing and doesn't take applications through SteadRoute.",
  paused: "The program has paused new applications in SteadRoute.",
  closed: "The program doesn't take applications through SteadRoute right now.",
  "no-representative": "No one at the program can receive applications through SteadRoute right now.",
  "no-form": "The program doesn't have a published application form right now.",
});

function permissionProblem(blockers) {
  if (blockers.includes("participant-account-inactive")) return "The participant's account isn't active.";
  if (blockers.includes("facility-inactive") || blockers.includes("agency-inactive")) return "The facility isn't active.";
  if (blockers.includes("facility-setting-off")) return "New applications are turned off at this facility.";
  return "This participant's application permission is off at this facility. A COIII who manages participant permissions can turn it on.";
}

// The approval's stage for this page and the reason it can't be submitted now, if any.
function closedState(consent) {
  if (consent.status === "CONSUMED") {
    const item = consent.reviewItem;
    return { key: "submitted", message: `This application was already submitted for DOC review on ${dateTime(item.submittedAt)} by ${item.submittedBy.displayName}. Nothing more was submitted.` };
  }
  if (consent.status === "REVOKED") return { key: "revoked", message: "The participant chose Make changes, so this approval can no longer be used. Nothing was submitted." };
  if (consent.status === "EXPIRED") return { key: "replaced", message: "This approval expired and is no longer in use. Nothing was submitted. Check the queue for the participant's current approval." };
  return null;
}

// What blocks submission now, in plain wording (empty when it can be submitted). Read inside the caller's transaction.
// `version`: for the page, whether the exact approved version is still in place (a text-free count); for submission,
// the exact approved version loaded under the locks (or null), whose content digest and completeness are checked.
async function openProblems(tx, consent, version, { now, catalogNow }) {
  const problems = [];
  if (!consentUsable(consent, now)) problems.push(`The participant's approval expired at ${dateTime(consent.expiresAt)}, before it entered DOC review. They can approve the application again.`);
  const inPlace = typeof version === "boolean" ? version : !!version
    && applicationDigest({ programLocationId: version.programLocationId, formVersionId: version.formVersionId, info: version.info, answers: version.saved }) === consent.contentDigest;
  if (!inPlace) problems.push("The application changed after it was approved, so this approval can't be used.");
  if (version && typeof version !== "boolean" && incompleteReasons(version).length) problems.push("The application isn't complete, so it can't be submitted.");
  const blockers = await applicationPermissionBlockers(tx, consent.accountId);
  if (blockers.length) problems.push(permissionProblem(blockers));
  const program = await applicationProgramProblem(tx, consent.programLocationId, { now, catalogNow });
  if (program.problem) problems.push(PROGRAM_PROBLEMS[program.problem] ?? PROGRAM_PROBLEMS.unavailable);
  else if (program.formVersionId !== consent.formVersionId) problems.push("The program published a newer version of its application form after the participant approved this one, so it can't be submitted. The participant can't move it to the newer version yet.");
  return problems;
}

// The page's facts. A revoked or replaced approval no longer authorizes anything, so its page shows only that it is
// closed, with the participant, recipient and times.
function describe(consent) {
  const ended = consent.status === "REVOKED" || consent.status === "EXPIRED";
  return {
    id: consent.id, participant: { name: consent.account.displayName, docNumber: consent.account.docNumber },
    recipient: recipientOf(consent.programLocation), formVersion: ended ? null : consent.formVersion.versionNumber,
    approvedAt: consent.approvedAt, expiresAt: consent.expiresAt,
  };
}

// The application sections of one facility's queue, read inside the caller's transaction, for participants currently at
// this facility only: approved applications awaiting submission, and applications awaiting DOC review. Names, DOC
// numbers, times and status only: no answers, no information, and nothing from an application never approved.
export async function facilityApplications(tx, facilityId, now) {
  const [approved, inReview] = await Promise.all([
    tx.participantApplicationConsent.findMany({
      where: { status: "APPROVED", account: participantAt(facilityId) },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      select: { id: true, approvedAt: true, expiresAt: true, account: { select: { displayName: true, docNumber: true } } },
    }),
    tx.applicationReviewItem.findMany({
      where: { status: "AWAITING_REVIEW", account: participantAt(facilityId) },
      orderBy: [{ reviewDueAt: "asc" }, { id: "asc" }],
      select: { id: true, submittedAt: true, reviewDueAt: true, account: { select: { displayName: true, docNumber: true } }, submittedBy: { select: { displayName: true } } },
    }),
  ]);
  return {
    approvedApplications: approved.map((c) => ({
      id: c.id, name: c.account.displayName, docNumber: c.account.docNumber, approvedAt: c.approvedAt, expiresAt: c.expiresAt, usable: consentUsable(c, now),
    })),
    reviewApplications: inReview.map((r) => ({
      id: r.id, name: r.account.displayName, docNumber: r.account.docNumber, submittedAt: r.submittedAt, reviewDueAt: r.reviewDueAt,
      submittedBy: r.submittedBy.displayName, overdue: +r.reviewDueAt <= +now,
    })),
  };
}

export function createApplicationSubmissions({ read, atomic, catalogClock }) {
  if (typeof catalogClock !== "function") throw new Error("Application submission needs the catalog clock for listing freshness.");

  async function facilityOf(tx, actor, facilityId) {
    if (!holds(actor, "COIII", facilityId)) throw denied();
    const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, name: true } });
    if (!facility) throw denied();
    return facility;
  }

  return {
    // The submission step for one approval (wireframe 12, submission part only).
    async applicationSubmissionPage(token, facilityId, consentId) {
      if (!idPattern.test(facilityId) || !idPattern.test(consentId)) throw denied();
      return read(token, async (tx, actor, now) => {
        const facility = await facilityOf(tx, actor, facilityId);
        const consent = await tx.participantApplicationConsent.findUnique({ where: { id: consentId }, select: consentFields });
        if (!consent || !atFacility(consent, facilityId)) throw denied();
        const closed = closedState(consent);
        const problems = closed ? [] : await openProblems(tx, consent, await approvedVersionInPlace(tx, consent), { now, catalogNow: catalogClock() });
        return { facility, name: actor.displayName, item: describe(consent), closed, problems, canSubmit: !closed && problems.length === 0 };
      });
    },

    // Enters the unchanged approved version into facility review. Returns the participant's name and the review clock.
    async submitApplication({ token, facilityId, consentId }) {
      if (!idPattern.test(facilityId) || !idPattern.test(consentId)) throw denied();
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        if (!holds(firstActor, "COIII", facilityId)) throw denied();
        const target = await tx.participantApplicationConsent.findUnique({ where: { id: consentId }, select: { draftId: true, accountId: true, programLocationId: true } });
        if (!target) throw denied();
        // Locks (these may wait), in the participant's order: account and profile, the application row, its approval.
        await tx.$queryRaw`
          SELECT account.id FROM accounts AS account JOIN participant_profiles AS profile ON profile.account_id = account.id
          WHERE account.id = ${target.accountId}::uuid FOR SHARE OF account, profile`;
        await tx.$queryRaw`SELECT id FROM participant_application_drafts WHERE id = ${target.draftId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM participant_application_consents WHERE id = ${consentId}::uuid FOR UPDATE`;
        // Then the COIII's own assignment here, the facility and agency, the program-location, its published form
        // version and the capability.
        await tx.$queryRaw`
          SELECT id FROM access_assignments
          WHERE account_id = ${firstActor.id}::uuid AND facility_id = ${facilityId}::uuid AND permission_group = 'COIII' AND scope_type = 'FACILITY'
          FOR SHARE`;
        await tx.$queryRaw`
          SELECT facility.id FROM facilities AS facility JOIN agencies AS agency ON agency.id = facility.agency_id
          WHERE facility.id = ${facilityId}::uuid FOR SHARE OF facility, agency`;
        await tx.$queryRaw`SELECT id FROM program_locations WHERE id = ${target.programLocationId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM application_form_versions WHERE program_location_id = ${target.programLocationId}::uuid AND status = 'PUBLISHED' FOR SHARE`;
        await tx.$queryRaw`
          SELECT capability.id FROM participant_capabilities AS capability
          JOIN participant_profiles AS profile ON profile.id = capability.participant_profile_id
          WHERE profile.account_id = ${target.accountId}::uuid FOR SHARE OF capability`;
        // Last, the COIII's own workstation grant and then session (the order grant revocation and replacement use), so a
        // sign-out, replacement or revocation waits for this transaction or is seen by recheck() at its final reading.
        await lockSession(tx, token);

        // The decision, at a reading taken after every lock was granted, with the session and workstation verified again.
        const { actor, now } = await recheck();
        const catalogNow = catalogClock();
        if (!holds(actor, "COIII", facilityId)) throw denied();
        const consent = await tx.participantApplicationConsent.findUnique({ where: { id: consentId }, select: consentFields });
        if (!consent || !atFacility(consent, facilityId)) throw denied();
        const closed = closedState(consent);
        if (closed) throw changed(closed.message);
        const version = await loadApprovedVersion(tx, consent);
        const problems = await openProblems(tx, consent, version, { now, catalogNow });
        if (problems.length) throw changed(`${problems.join(" ")} Nothing was submitted.`);

        // The writes: consume the approval once, lock the application as submitted, create the one review item and
        // append the event.
        const used = await tx.participantApplicationConsent.updateMany({ where: { id: consentId, status: "APPROVED" }, data: { status: "CONSUMED", endedAt: now } });
        if (used.count !== 1) throw changed("This approval changed while it was being submitted. Nothing was submitted.");
        const locked = await tx.participantApplicationDraft.updateMany({
          where: { id: consent.draftId, status: "APPROVED", revision: consent.draftRevision },
          data: { status: "SUBMITTED", revision: consent.draftRevision + 1 },
        });
        if (locked.count !== 1) throw changed("The application changed while it was being submitted. Nothing was submitted.");
        const item = await tx.applicationReviewItem.create({
          data: {
            consentId, draftId: consent.draftId, accountId: consent.accountId, programLocationId: consent.programLocationId, formVersionId: consent.formVersionId,
            submittedById: actor.id, submittedFacilityId: facilityId, submittedAt: now, reviewDueAt: reviewDueAt(now),
          },
          select: { id: true, submittedAt: true, reviewDueAt: true },
        });
        await tx.applicationEvent.create({
          data: { draftId: consent.draftId, consentId, accountId: consent.accountId, actorId: actor.id, facilityId, kind: "SUBMITTED", occurredAt: now },
        });
        return { name: consent.account.displayName, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt };
      });
    },
  };
}
