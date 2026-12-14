// Program profiles (PRD section 10): one profile per program-location, built
// from its current published listing version.
//
// Visibility is exactly the search rule (`isSearchable`): published, in
// Arizona and before day 60 after the last valid confirmation, checked
// against the request's clock. A direct request for any other
// program-location gets the same "not available" answer as one that does
// not exist, so a URL cannot reveal unpublished or expired listings.
//
// The profile carries public fields only. Confidential location details are
// never loaded. Source excerpts appear only when a reviewer marked them
// displayable, and a source URL only for public webpages and documents.
// External references stay plain text in the page.
import { toListingRecord } from "./listing-record.js";
import { isSearchable } from "./search.js";

export const PROFILE_SECTIONS = Object.freeze([
  Object.freeze({ id: "overview", title: "Overview" }),
  Object.freeze({ id: "eligibility", title: "Eligibility" }),
  Object.freeze({ id: "costs", title: "Costs" }),
  Object.freeze({ id: "daily-rules", title: "Daily rules" }),
  Object.freeze({ id: "services", title: "Services and accessibility" }),
  Object.freeze({ id: "questions", title: "Questions and applications" }),
  Object.freeze({ id: "sources", title: "Sources and reporting" }),
]);

// Reviewed fact topics, by profile section, in display order.
export const FACT_TOPICS = Object.freeze({
  REENTRY_ACCEPTANCE: Object.freeze({ section: "eligibility", label: "Reentry acceptance" }),
  ADDITIONAL_CRITERIA: Object.freeze({ section: "eligibility", label: "Additional criteria" }),
  ADDITIONAL_CHARGES: Object.freeze({ section: "costs", label: "Additional charges" }),
  INSURANCE: Object.freeze({ section: "costs", label: "Insurance" }),
  HOUSING_COST_ASSISTANCE: Object.freeze({ section: "costs", label: "Housing-cost assistance" }),
  EMPLOYMENT: Object.freeze({ section: "daily-rules", label: "Employment" }),
  PERSONAL_OUTINGS: Object.freeze({ section: "daily-rules", label: "Personal outings" }),
  VISITORS: Object.freeze({ section: "daily-rules", label: "Visits" }),
  FAMILY_HOUSING: Object.freeze({ section: "daily-rules", label: "Family housing" }),
  PHONE_USE: Object.freeze({ section: "daily-rules", label: "Phone use" }),
  SERVICES: Object.freeze({ section: "services", label: "Services" }),
  TRANSPORTATION: Object.freeze({ section: "services", label: "Transportation" }),
  ACCESSIBILITY: Object.freeze({ section: "services", label: "Accessibility features" }),
});

export const factKeysFor = (section) => Object.keys(FACT_TOPICS).filter((key) => FACT_TOPICS[key].section === section);

// Program-location IDs are lowercase UUIDs. Anything else is answered as
// "not available" before any lookup, the same way by both catalog sources.
const PROGRAM_LOCATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isProgramLocationId = (value) => typeof value === "string" && PROGRAM_LOCATION_ID.test(value);

const UNKNOWN_FACT = Object.freeze({ state: "UNKNOWN", statement: null });
const orNull = (value) => (value === undefined ? null : value);
const toDate = (value) => (value ? new Date(value) : null);
const hasText = (value) => typeof value === "string" && value.trim() !== "";

// Every topic, with a missing row or an unusable one shown as unknown.
function factsFrom(rows) {
  const facts = {};
  for (const key of Object.keys(FACT_TOPICS)) facts[key] = UNKNOWN_FACT;
  for (const row of rows) {
    if (!(row.factKey in FACT_TOPICS)) continue;
    const stated = (row.state === "CONFIRMED" || row.state === "CONDITIONAL") && hasText(row.statement);
    facts[row.factKey] = stated ? Object.freeze({ state: row.state, statement: row.statement.trim() }) : UNKNOWN_FACT;
  }
  return Object.freeze(facts);
}

// Evidence fields in display order; anything else follows, labeled generically.
export const EVIDENCE_FIELDS = Object.freeze({
  summary: "Overview",
  recurringCost: "Mandatory recurring cost",
  upfrontCost: "Upfront charges",
  intakeStatus: "Intake status",
});
const EVIDENCE_ORDER = Object.keys(EVIDENCE_FIELDS);
const PUBLIC_SOURCE_TYPES = new Set(["PUBLIC_WEBPAGE", "PUBLIC_DOCUMENT"]);

// `excerpt` is passed only when a reviewer marked it displayable.
export function toEvidenceRecord(row, excerpt = null) {
  return Object.freeze({
    id: row.id,
    fieldKey: row.fieldKey,
    sourceType: row.sourceType,
    sourceTitle: orNull(row.sourceTitle),
    sourceUrl: PUBLIC_SOURCE_TYPES.has(row.sourceType) ? orNull(row.sourceUrl) : null,
    excerpt: row.excerptDisplayable === true && hasText(excerpt) ? excerpt : null,
    reviewedValue: orNull(row.reviewedValue),
    retrievedAt: toDate(row.retrievedAt),
    confirmedAt: toDate(row.confirmedAt),
    reviewedAt: toDate(row.reviewedAt),
  });
}

const evidenceRank = (record) => {
  const index = EVIDENCE_ORDER.indexOf(record.fieldKey);
  return index === -1 ? EVIDENCE_ORDER.length : index;
};
const byEvidenceOrder = (a, b) =>
  evidenceRank(a) - evidenceRank(b) || (a.fieldKey < b.fieldKey ? -1 : a.fieldKey > b.fieldKey ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// The profile shape both catalog sources produce. `facts` and `evidence`
// must already belong to `version`; sources scope them by version ID.
export function toProfileRecord({ version, programLocation, program, organization, location, facts = [], evidence = [], waits = [], family = [], employment = [], transport = [], accessibility = [], aid = [] }) {
  return Object.freeze({
    listing: toListingRecord({ version, programLocationId: programLocation.id, program, organization, location, waits, family, employment, transport, accessibility, aid }),
    participation: Object.freeze({
      status: programLocation.participationStatus ?? "RESEARCH_ONLY",
      inquiriesEnabled: programLocation.inquiriesEnabled === true,
      applicationsEnabled: programLocation.applicationsEnabled === true,
    }),
    externalReferences: Object.freeze({ website: orNull(version.publicWebsite), phone: orNull(version.publicPhone) }),
    facts: factsFrom(facts),
    evidence: Object.freeze([...evidence].sort(byEvidenceOrder)),
  });
}

// The profile for a program-location, or null when it is not publicly
// visible right now. Both catalog sources also filter in their own lookup;
// this check runs regardless, with the same clock reading the page uses.
export async function findVisibleProfile(catalog, programLocationId, { now }) {
  if (!isProgramLocationId(programLocationId)) return null;
  const profile = await catalog.getProfile(programLocationId, { now });
  return profile && isSearchable(profile.listing, now) ? profile : null;
}

// The program's reported intake status, worded to match the intake label
// shown in the profile header and overview. It never turns a waitlist, a
// "not accepting" status or an unknown status into acceptance.
export const INTAKE_SENTENCES = Object.freeze({
  ACCEPTING_APPLICATIONS: "The program reports it is accepting applications. That does not mean a bed is available.",
  WAITLIST_ONLY: "The program reports waitlist only, not open intake.",
  NOT_ACCEPTING: "The program reports it is not accepting applications right now.",
  UNKNOWN: "The program's intake status is not yet confirmed.",
});

// What a person can do through SteadRoute for this program, stated
// accurately for this development build. Three separate things decide it,
// and the profile states each one rather than combining them:
// - the program-location's channel settings (questions and applications are
//   switched on or off independently, and never for a research listing or a
//   paused program);
// - the program's reported intake status, which is not the same as the
//   application channel;
// - participant permissions: a facility and the participant's COIII enable
//   questions and applications separately (PRD sections 3 and 12).
// A signed-in participant's own question or application draft and whether they
// can start one are added by the program page (src/participant/inquiry-drafts.js
// and src/participant/application-drafts.js), not here.
// `questionProblem` is the program's effective question availability from the
// database (null when questions can be taken; "no-representative" when the
// question setting is on but no verified representative can receive them), so
// the wording never offers questions the program can't receive. Without it (the
// in-memory demonstration) the channel settings alone decide.
// `applicationProblem` is the same for applications, which also need a published
// application form ("no-form"). `applicationDrafts` says whether this build can
// save application drafts (the database store; never the in-memory
// demonstration). Sending an application isn't available yet. Reporting a concern
// about a detail never depends on any of these.
export function interactionAvailability(profile, { questionProblem = null, applicationProblem = null, applicationDrafts = false } = {}) {
  const { participation, listing } = profile;
  const research = participation.status === "RESEARCH_ONLY" || listing.listingType === "RESEARCH";
  const paused = participation.status === "PAUSED";
  const intake = INTAKE_SENTENCES[listing.intakeStatus] ?? INTAKE_SENTENCES.UNKNOWN;

  let questions;
  let applications;
  if (research) {
    const text = "Not available. This is a reviewed research listing. The program doesn't take questions or applications through SteadRoute.";
    questions = { channelOn: false, text, permission: null };
    applications = { channelOn: false, text, permission: null };
  } else if (paused) {
    const text = "Not available right now. This program has paused new questions and applications in SteadRoute. Its information stays available for research.";
    questions = { channelOn: false, text, permission: null };
    applications = { channelOn: false, text, permission: null };
  } else {
    questions = participation.inquiriesEnabled
      ? {
          channelOn: true,
          text: "This program takes questions through SteadRoute.",
          permission: "To ask one, your facility must allow questions and your COIII must turn them on for you. This is separate from applications.",
        }
      : { channelOn: false, text: "Not available. This program doesn't take questions through SteadRoute right now.", permission: null };
    if (questions.channelOn && questionProblem) {
      questions = { channelOn: false, text: "Not available right now. No one at this program can receive questions through SteadRoute at the moment.", permission: null };
    }
    applications = participation.applicationsEnabled
      ? {
          channelOn: true,
          text: `This program takes applications through SteadRoute. ${intake}`,
          permission: "To apply, your facility must allow applications and your COIII must turn them on for you. This is separate from questions.",
        }
      : { channelOn: false, text: `Not available. This program doesn't take applications through SteadRoute right now. ${intake}`, permission: null };
    if (applications.channelOn && applicationProblem === "no-form") {
      applications = { channelOn: false, text: `Not available right now. This program hasn't published an application form in SteadRoute yet. ${intake}`, permission: null };
    } else if (applications.channelOn && applicationProblem) {
      applications = { channelOn: false, text: `Not available right now. No one at this program can receive applications through SteadRoute at the moment. ${intake}`, permission: null };
    }
  }

  return Object.freeze({
    questions: Object.freeze(questions),
    applications: Object.freeze(applications),
    buildNote: applicationDrafts
      ? "You can start an application, review it and approve the exact version. An authorized COIII at your facility then submits it for DOC review. Delivery to the program isn't available in SteadRoute yet."
      : "Starting an application isn't available in SteadRoute yet.",
    reporting:
      "If a detail looks wrong or out of date, you'll be able to report it to SteadRoute reviewers by naming the detail and the reason. Reporting does not depend on whether this program takes questions or applications. Reporting isn't available yet.",
  });
}
