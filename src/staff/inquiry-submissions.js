// Facility submission of a participant-approved question into DOC review (PRD sections 3, 6, 12, 13 and 23; AC05,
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
// facility lookup fields), the recipient program and location, the topic, the approval time and the original deadline.
// The question text is not shown here; it is read in DOC review, which is not built yet. Private drafts never appear:
// only questions the participant explicitly approved are listed. A participant at another facility, an unknown approval
// and another facility's URL all get the same uniform denial.
//
// Submission locks, in the order the participant's own approval and Make changes use, the participant's account and
// profile, the question row and its approval, then the COIII's own assignment, the facility and agency, the
// program-location and the participant's capability. Only after every lock is held does it read the clock again and
// re-verify the session and workstation (recheck), then decide at that reading: the COIII's coverage of the
// participant's current facility, the approval still open and inside its window, the exact approved revision and
// content digest, the participant's question permission and the program's eligibility. It then consumes the approval
// once, marks the question SUBMITTED and creates exactly one review item holding the fixed submitted version, the
// submitting COIII and facility, and the review clock (queue entry time and the two-business-day due time). Nothing is
// delivered, notified or made readable to a provider.
import { dateTime } from "../catalog/format.js";
import { consentUsable, contentDigest, reviewDueAt } from "../inquiries/consent.js";
import { permissionBlockers, programProblem } from "../participant/inquiry-store.js";
import { topicLabel } from "../participant/inquiry-drafts.js";
import { changed, denied, holds, idPattern } from "./common.js";

// A participant account currently at this facility (fictional only, as everywhere in the capstone).
const participantAt = (facilityId) => ({ category: "PARTICIPANT", isFictional: true, participantProfile: { currentFacilityId: facilityId } });

const recipientFields = {
  program: { select: { name: true, organization: { select: { publicName: true, legalName: true } } } },
  location: { select: { city: true, state: true } },
};
const recipientOf = (place) => ({
  programName: place.program.name, organizationName: place.program.organization.publicName ?? place.program.organization.legalName,
  city: place.location.city, state: place.location.state,
});

// What this step may read about an approval: its own fixed facts (including the approved topic), the participant's
// routine identifiers and current facility, the recipient, and (once consumed) its review item's times and submitter.
// It never selects the participant's question row: after Make changes or a fresh approval that row is a private draft
// again, and its later topic or text must never reach a staff page.
const consentFields = {
  id: true, draftId: true, accountId: true, programLocationId: true, draftRevision: true, topic: true, contentDigest: true, status: true,
  approvedAt: true, expiresAt: true, endedAt: true,
  account: { select: { displayName: true, docNumber: true, category: true, isFictional: true, participantProfile: { select: { currentFacilityId: true } } } },
  programLocation: { select: recipientFields },
  reviewItem: { select: { submittedAt: true, reviewDueAt: true, submittedBy: { select: { displayName: true } } } },
};

// The exact approved version's row: matched by the approval's own draft, revision, recipient and topic, and still
// locked as APPROVED. Any other state of the row (Make changes, a later private edit) matches nothing, so its text is
// never fetched. Used only at submission, after the row is locked FOR UPDATE, to copy the approved text into the
// review item; never displayed.
const exactApprovedVersion = (consent) => ({
  id: consent.draftId, status: "APPROVED", revision: consent.draftRevision, programLocationId: consent.programLocationId, topic: consent.topic,
});
const approvedRow = (tx, consent) => tx.participantInquiryDraft.findFirst({
  where: exactApprovedVersion(consent), select: { status: true, revision: true, topic: true, question: true, programLocationId: true },
});
// The staff page's check: whether that exact approved version is still in place, read as a count. No topic or text of
// the row is ever read for the page, whatever the row holds by the time this query runs.
const approvedVersionInPlace = async (tx, consent) => (await tx.participantInquiryDraft.count({ where: exactApprovedVersion(consent) })) === 1;

const atFacility = (consent, facilityId) => consent.account.category === "PARTICIPANT" && consent.account.isFictional &&
  consent.account.participantProfile?.currentFacilityId === facilityId;

// The exact version the participant approved is still the question row's content: same revision, still locked as
// APPROVED, same recipient, and the same digest of recipient, topic and text.
const unchanged = (consent, row) => !!row && row.status === "APPROVED" && row.revision === consent.draftRevision &&
  row.programLocationId === consent.programLocationId && row.topic === consent.topic && contentDigest(row) === consent.contentDigest;

const PROGRAM_PROBLEMS = Object.freeze({
  unavailable: "The program's listing isn't shown right now, so it can't take questions.",
  research: "The program is a research listing and doesn't take questions through SteadRoute.",
  paused: "The program has paused new questions in SteadRoute.",
  closed: "The program doesn't take questions through SteadRoute right now.",
  "no-representative": "No one at the program can receive questions through SteadRoute right now.",
});

function permissionProblem(blockers) {
  if (blockers.includes("participant-account-inactive")) return "The participant's account isn't active.";
  if (blockers.includes("facility-inactive") || blockers.includes("agency-inactive")) return "The facility isn't active.";
  if (blockers.includes("facility-setting-off")) return "New questions are turned off at this facility.";
  return "This participant's question permission is off at this facility. A COIII who manages participant permissions can turn it on.";
}

// The approval's stage for this page and the reason it can't be submitted now, if any.
function closedState(consent) {
  if (consent.status === "CONSUMED") {
    const item = consent.reviewItem;
    return { key: "submitted", message: `This question was already submitted for DOC review on ${dateTime(item.submittedAt)} by ${item.submittedBy.displayName}. Nothing more was submitted.` };
  }
  if (consent.status === "REVOKED") return { key: "revoked", message: "The participant chose Make changes, so this approval can no longer be used. Nothing was submitted." };
  if (consent.status === "EXPIRED") return { key: "replaced", message: "This approval expired and is no longer in use. Nothing was submitted. Check the queue for the participant's current approval." };
  return null;
}

// What blocks submission now, in plain wording (empty when it can be submitted). Read inside the caller's transaction.
// `versionOk`: the exact approved version is still in place (the page: a text-free count; submission: the exact row
// with its digest checked).
async function openProblems(tx, consent, versionOk, { now, catalogNow }) {
  const problems = [];
  if (!consentUsable(consent, now)) problems.push(`The participant's approval expired at ${dateTime(consent.expiresAt)}, before it entered DOC review. They can approve the question again.`);
  if (!versionOk) problems.push("The question changed after it was approved, so this approval can't be used.");
  const blockers = await permissionBlockers(tx, consent.accountId);
  if (blockers.length) problems.push(permissionProblem(blockers));
  const program = await programProblem(tx, consent.programLocationId, { now, catalogNow });
  if (program) problems.push(PROGRAM_PROBLEMS[program] ?? PROGRAM_PROBLEMS.unavailable);
  return problems;
}

// The page's facts. A revoked or replaced approval no longer authorizes anything, so its page shows only that it is
// closed, with the participant, recipient and times; not even the topic it once approved.
function describe(consent) {
  const ended = consent.status === "REVOKED" || consent.status === "EXPIRED";
  return {
    id: consent.id, participant: { name: consent.account.displayName, docNumber: consent.account.docNumber },
    recipient: recipientOf(consent.programLocation), topic: ended ? null : topicLabel(consent.topic),
    approvedAt: consent.approvedAt, expiresAt: consent.expiresAt,
  };
}

// The queue sections for one facility, read inside the caller's transaction. Approved questions awaiting submission
// and questions awaiting DOC review, for participants currently at this facility only. No question text, and nothing
// from a draft that was never approved.
export async function facilityInquiries(tx, facilityId, now) {
  const [approved, awaiting] = await Promise.all([
    tx.participantInquiryConsent.findMany({
      where: { status: "APPROVED", account: participantAt(facilityId) },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      select: { id: true, approvedAt: true, expiresAt: true, account: { select: { displayName: true, docNumber: true } } },
    }),
    tx.inquiryReviewItem.findMany({
      where: { status: "AWAITING_REVIEW", account: participantAt(facilityId) },
      orderBy: [{ reviewDueAt: "asc" }, { id: "asc" }],
      select: { id: true, submittedAt: true, reviewDueAt: true, account: { select: { displayName: true, docNumber: true } }, submittedBy: { select: { displayName: true } } },
    }),
  ]);
  return {
    approvedQuestions: approved.map((c) => ({
      id: c.id, name: c.account.displayName, docNumber: c.account.docNumber, approvedAt: c.approvedAt, expiresAt: c.expiresAt, usable: consentUsable(c, now),
    })),
    reviewQuestions: awaiting.map((item) => ({
      id: item.id, name: item.account.displayName, docNumber: item.account.docNumber, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt,
      submittedBy: item.submittedBy.displayName,
    })),
  };
}

export function createInquirySubmissions({ read, atomic, catalogClock }) {
  if (typeof catalogClock !== "function") throw new Error("Inquiry submission needs the catalog clock for listing freshness.");

  async function facilityOf(tx, actor, facilityId) {
    if (!holds(actor, "COIII", facilityId)) throw denied();
    const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { id: true, name: true } });
    if (!facility) throw denied();
    return facility;
  }

  return {
    // The submission step for one approval (wireframe 12, submission part only).
    async submissionPage(token, facilityId, consentId) {
      if (!idPattern.test(facilityId) || !idPattern.test(consentId)) throw denied();
      return read(token, async (tx, actor, now) => {
        const facility = await facilityOf(tx, actor, facilityId);
        const consent = await tx.participantInquiryConsent.findUnique({ where: { id: consentId }, select: consentFields });
        if (!consent || !atFacility(consent, facilityId)) throw denied();
        const closed = closedState(consent);
        const problems = closed ? [] : await openProblems(tx, consent, await approvedVersionInPlace(tx, consent), { now, catalogNow: catalogClock() });
        return { facility, name: actor.displayName, item: describe(consent), closed, problems, canSubmit: !closed && problems.length === 0 };
      });
    },

    // Enters the unchanged approved version into facility review. Returns the participant's name and the review clock.
    async submit({ token, facilityId, consentId }) {
      if (!idPattern.test(facilityId) || !idPattern.test(consentId)) throw denied();
      return atomic(token, async (tx, firstActor, firstNow, recheck) => {
        if (!holds(firstActor, "COIII", facilityId)) throw denied();
        const target = await tx.participantInquiryConsent.findUnique({ where: { id: consentId }, select: { draftId: true, accountId: true, programLocationId: true } });
        if (!target) throw denied();
        // Locks (these may wait), in the participant's order: account and profile, the question row, its approval.
        await tx.$queryRaw`
          SELECT account.id FROM accounts AS account JOIN participant_profiles AS profile ON profile.account_id = account.id
          WHERE account.id = ${target.accountId}::uuid FOR SHARE OF account, profile`;
        await tx.$queryRaw`SELECT id FROM participant_inquiry_drafts WHERE id = ${target.draftId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM participant_inquiry_consents WHERE id = ${consentId}::uuid FOR UPDATE`;
        // Then the COIII's own assignment here, the facility and agency, the program-location and the capability.
        await tx.$queryRaw`
          SELECT id FROM access_assignments
          WHERE account_id = ${firstActor.id}::uuid AND facility_id = ${facilityId}::uuid AND permission_group = 'COIII' AND scope_type = 'FACILITY'
          FOR SHARE`;
        await tx.$queryRaw`
          SELECT facility.id FROM facilities AS facility JOIN agencies AS agency ON agency.id = facility.agency_id
          WHERE facility.id = ${facilityId}::uuid FOR SHARE OF facility, agency`;
        await tx.$queryRaw`SELECT id FROM program_locations WHERE id = ${target.programLocationId}::uuid FOR SHARE`;
        await tx.$queryRaw`
          SELECT capability.id FROM participant_capabilities AS capability
          JOIN participant_profiles AS profile ON profile.id = capability.participant_profile_id
          WHERE profile.account_id = ${target.accountId}::uuid FOR SHARE OF capability`;

        // The decision, at a reading taken after every lock was granted, with the session and workstation verified again.
        const { actor, now } = await recheck();
        const catalogNow = catalogClock();
        if (!holds(actor, "COIII", facilityId)) throw denied();
        const consent = await tx.participantInquiryConsent.findUnique({ where: { id: consentId }, select: consentFields });
        if (!consent || !atFacility(consent, facilityId)) throw denied();
        const closed = closedState(consent);
        if (closed) throw changed(closed.message);
        const row = await approvedRow(tx, consent);
        const problems = await openProblems(tx, consent, unchanged(consent, row), { now, catalogNow });
        if (problems.length) throw changed(`${problems.join(" ")} Nothing was submitted.`);

        // The writes: consume the approval once, lock the question as submitted, and create the one review item.
        const used = await tx.participantInquiryConsent.updateMany({ where: { id: consentId, status: "APPROVED" }, data: { status: "CONSUMED", endedAt: now } });
        if (used.count !== 1) throw changed("This approval changed while it was being submitted. Nothing was submitted.");
        const locked = await tx.participantInquiryDraft.updateMany({
          where: { id: consent.draftId, status: "APPROVED", revision: consent.draftRevision },
          data: { status: "SUBMITTED", revision: consent.draftRevision + 1 },
        });
        if (locked.count !== 1) throw changed("The question changed while it was being submitted. Nothing was submitted.");
        const item = await tx.inquiryReviewItem.create({
          data: {
            consentId, draftId: consent.draftId, accountId: consent.accountId, programLocationId: consent.programLocationId,
            topic: row.topic, question: row.question,
            submittedById: actor.id, submittedFacilityId: facilityId, submittedAt: now, reviewDueAt: reviewDueAt(now),
          },
          select: { id: true, submittedAt: true, reviewDueAt: true },
        });
        return { name: consent.account.displayName, submittedAt: item.submittedAt, reviewDueAt: item.reviewDueAt };
      });
    },
  };
}
