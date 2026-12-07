// Effective permission to start NEW inquiries and NEW applications (PRD sections 3, 6 and 12).
//
// This answers two of the submission gates only: the facility setting and the participant's own
// capability at the participant's CURRENT facility, plus the status of the facility, agency and account.
// It is not consent, draft access, review authority, provider participation or permission to deliver,
// and it never reads or hides drafts, existing responses or withdrawal. Later inquiry and application
// code must combine it with those other gates; it never stands in for them.
//
// Only the capability record for the current facility counts. A record left at an earlier facility is never
// looked at, and a current facility with no record is disabled. Individual enablement cannot override a
// disabled facility setting.

export const SUBMISSION_KINDS = Object.freeze(["inquiries", "applications"]);

export const BLOCKERS = Object.freeze({
  "facility-inactive": "The facility is not active.",
  "agency-inactive": "The agency is not active.",
  "participant-account-inactive": "The participant's account is not active.",
  "facility-setting-off": "The facility setting is off.",
  "no-participant-record": "No permission has been set at this facility yet, so it is off.",
  "participant-off": "This participant's permission is off.",
});

function one(kind, facility, account, capability) {
  const facilitySetting = kind === "inquiries" ? facility.inquiriesEnabled : facility.applicationsEnabled;
  const recordExists = capability !== null;
  const participant = recordExists && (kind === "inquiries" ? capability.inquiriesEnabled : capability.applicationsEnabled);
  const blockers = [];
  if (facility.status !== "ACTIVE") blockers.push("facility-inactive");
  if (facility.agencyStatus !== "ACTIVE") blockers.push("agency-inactive");
  if (account.status !== "ACTIVE") blockers.push("participant-account-inactive");
  if (!facilitySetting) blockers.push("facility-setting-off");
  if (!recordExists) blockers.push("no-participant-record");
  else if (!participant) blockers.push("participant-off");
  return { kind, participant, recordExists, facilitySetting, allowed: blockers.length === 0, blockers };
}

// facility: { id, status, agencyStatus, inquiriesEnabled, applicationsEnabled }, the participant's current
// facility. capability: the participant's record, used only when it belongs to that facility.
export function effectiveSubmission({ facility, account, capability }) {
  const current = capability && capability.facilityId === facility.id ? capability : null;
  return { inquiries: one("inquiries", facility, account, current), applications: one("applications", facility, account, current) };
}

// Reads the participant's current facility and its one capability record inside the caller's transaction,
// so the answer reflects the same state the caller is deciding on.
export async function loadSubmissionPermissions(tx, participantProfileId) {
  const profile = await tx.participantProfile.findUnique({
    where: { id: participantProfileId },
    select: {
      id: true, currentFacilityId: true,
      account: { select: { status: true } },
      currentFacility: { select: { id: true, name: true, status: true, inquiriesEnabled: true, applicationsEnabled: true, agency: { select: { status: true } } } },
    },
  });
  if (!profile) return null;
  const { agency, ...facility } = profile.currentFacility;
  const capability = await tx.participantCapability.findUnique({
    where: { participantProfileId_facilityId: { participantProfileId, facilityId: profile.currentFacilityId } },
  });
  return {
    facility, capability,
    ...effectiveSubmission({ facility: { ...facility, agencyStatus: agency.status }, account: profile.account, capability }),
  };
}
