// Fictional development and demonstration records.
//
// Every person, facility, agency, organization and location here is
// invented and flagged isFictional. Program names and facts follow the
// accepted wireframes and design previews. Coordinates near Bullhead City
// are illustrative and generalized. Web addresses use the reserved
// `.example` domain. Seeded accounts have no credentials and cannot sign in,
// including the fictional administrator, whose assignment stands in for the
// controlled setup command so that every other grant has an attributable
// granting account (PRD sections 17 and 22).
//
// IDs are fixed so the seed is repeatable: running it again updates these
// rows instead of creating duplicates. The "5eed" prefix marks seed IDs.

export function seedId(table, n) {
  return `5eed${table.toString(16).padStart(4, "0")}-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

const T = {
  agency: 1,
  facility: 2,
  account: 3,
  assignment: 4,
  profile: 5,
  capability: 6,
  capabilityChange: 7,
  organization: 8,
  program: 9,
  location: 10,
  confidential: 11,
  programLocation: 12,
  listingVersion: 13,
  evidence: 14,
  fact: 15,
  wait: 16,
  familyFact: 17,
  employmentFact: 18,
  transportFact: 19,
  accessibilityFact: 20,
  aidFact: 21,
  reentryFact: 22,
};

const REVIEWED = new Date("2026-11-19T17:00:00.000Z");
const EARLIER_REVIEW = new Date("2026-10-01T17:00:00.000Z");
const DESERT_REVIEWED = new Date("2026-11-05T17:00:00.000Z");
const ENROLLED = new Date("2026-11-02T16:00:00.000Z");
const SEED_NOTE = "Fictional development seed; no real verification was performed.";
const DOMAIN = "fictional-demo.example";

export const ids = {
  agency: seedId(T.agency, 1),
  facilities: { saguaro: seedId(T.facility, 1), mesquite: seedId(T.facility, 2) },
  accounts: {
    coiiiSaguaro: seedId(T.account, 1),
    supervisorSaguaro: seedId(T.account, 2),
    coiiiMesquite: seedId(T.account, 3),
    managerCanyon: seedId(T.account, 4),
    editorCanyon: seedId(T.account, 5),
    intakeCanyon: seedId(T.account, 6),
    reviewer: seedId(T.account, 7),
    managerDesert: seedId(T.account, 8),
    administrator: seedId(T.account, 9),
    supervisorMesquite: seedId(T.account, 10),
    participantA: seedId(T.account, 101),
    participantB: seedId(T.account, 102),
    participantC: seedId(T.account, 103),
  },
  organizations: { canyon: seedId(T.organization, 1), riverbend: seedId(T.organization, 2), desert: seedId(T.organization, 3), mesa: seedId(T.organization, 4) },
  programs: { canyon: seedId(T.program, 1), riverbend: seedId(T.program, 2), desert: seedId(T.program, 3), mesa: seedId(T.program, 4) },
  locations: { canyon: seedId(T.location, 1), riverbend: seedId(T.location, 2), desert: seedId(T.location, 3), mesa: seedId(T.location, 4) },
  programLocations: { canyon: seedId(T.programLocation, 1), riverbend: seedId(T.programLocation, 2), desert: seedId(T.programLocation, 3), mesa: seedId(T.programLocation, 4) },
};

export const agencies = [
  { id: ids.agency, code: "DEMO-AGENCY", name: "Demonstration Corrections Agency (fictional)", status: "ACTIVE", isFictional: true },
];

export const facilities = [
  { id: ids.facilities.saguaro, agencyId: ids.agency, code: "SAGUARO", name: "Saguaro Demonstration Facility (fictional)", city: "Flagstaff", state: "AZ", status: "ACTIVE", isFictional: true },
  { id: ids.facilities.mesquite, agencyId: ids.agency, code: "MESQUITE", name: "Mesquite Demonstration Facility (fictional)", city: "Prescott", state: "AZ", status: "ACTIVE", isFictional: true },
];

function professional(id, displayName, localPart) {
  return {
    id,
    displayName,
    category: "PROFESSIONAL",
    status: "ACTIVE",
    organizationalEmail: `${localPart}@${DOMAIN}`,
    emailVerifiedAt: ENROLLED,
    activatedAt: ENROLLED,
    isFictional: true,
  };
}

export const accounts = [
  professional(ids.accounts.coiiiSaguaro, "Fictional COIII, Saguaro", "coiii.saguaro"),
  professional(ids.accounts.supervisorSaguaro, "Fictional Supervisor, Saguaro", "supervisor.saguaro"),
  professional(ids.accounts.coiiiMesquite, "Fictional COIII, Mesquite", "coiii.mesquite"),
  professional(ids.accounts.managerCanyon, "Fictional Program Manager, Canyon Path", "manager.canyon"),
  professional(ids.accounts.editorCanyon, "Fictional Listing Editor, Canyon Path", "editor.canyon"),
  professional(ids.accounts.intakeCanyon, "Fictional Intake Staff, Canyon Path", "intake.canyon"),
  professional(ids.accounts.reviewer, "Fictional SteadRoute Reviewer", "reviewer"),
  professional(ids.accounts.managerDesert, "Fictional Program Manager, Desert Crossing", "manager.desert"),
  professional(ids.accounts.administrator, "Fictional SteadRoute Administrator", "administrator"),
  professional(ids.accounts.supervisorMesquite, "Fictional Supervisor, Mesquite", "supervisor.mesquite"),
  // Participant DOC numbers are text with leading zeros and letters preserved.
  { id: ids.accounts.participantA, displayName: "Fictional Participant A", category: "PARTICIPANT", status: "ACTIVE", issuingAgencyId: ids.agency, docNumber: "000417A", activatedAt: ENROLLED, isFictional: true },
  { id: ids.accounts.participantB, displayName: "Fictional Participant B", category: "PARTICIPANT", status: "ACTIVE", issuingAgencyId: ids.agency, docNumber: "0090215", activatedAt: ENROLLED, isFictional: true },
  { id: ids.accounts.participantC, displayName: "Fictional Participant C", category: "PARTICIPANT", status: "PENDING", issuingAgencyId: ids.agency, docNumber: "A0007733", isFictional: true },
];

export const participantProfiles = [
  { id: seedId(T.profile, 1), accountId: ids.accounts.participantA, currentFacilityId: ids.facilities.saguaro, primaryCoiiiId: ids.accounts.coiiiSaguaro, preferredName: "Alex", releaseDate: new Date("2027-03-15"), releaseDateCertainty: "ESTIMATED", lastUpdatedById: ids.accounts.coiiiSaguaro },
  { id: seedId(T.profile, 2), accountId: ids.accounts.participantB, currentFacilityId: ids.facilities.mesquite, primaryCoiiiId: null, preferredName: null, releaseDate: null, releaseDateCertainty: "UNKNOWN", lastUpdatedById: ids.accounts.coiiiMesquite },
  { id: seedId(T.profile, 3), accountId: ids.accounts.participantC, currentFacilityId: ids.facilities.saguaro, primaryCoiiiId: null, preferredName: null, releaseDate: null, releaseDateCertainty: "UNKNOWN", lastUpdatedById: ids.accounts.coiiiSaguaro },
];

export const organizations = [
  { id: ids.organizations.canyon, legalName: "Canyon Path Housing Collective (fictional)", publicName: "Canyon Path", organizationType: "NONPROFIT", website: `https://canyon-path.${DOMAIN}`, status: "ACTIVE", isFictional: true },
  { id: ids.organizations.riverbend, legalName: "Riverbend Transition House (fictional)", publicName: "Riverbend Transition House", organizationType: "UNKNOWN", website: `https://riverbend.${DOMAIN}`, status: "ACTIVE", isFictional: true },
  { id: ids.organizations.desert, legalName: "Desert Crossing Recovery Homes (fictional)", publicName: "Desert Crossing", organizationType: "OTHER", website: `https://desert-crossing.${DOMAIN}`, status: "ACTIVE", isFictional: true },
  { id: ids.organizations.mesa, legalName: "Mesa Grove House (fictional)", publicName: "Mesa Grove House", organizationType: "UNKNOWN", website: null, status: "ACTIVE", isFictional: true },
];

export const programs = [
  { id: ids.programs.canyon, organizationId: ids.organizations.canyon, name: "Canyon Path Residence", category: "TRANSITIONAL_HOUSING" },
  { id: ids.programs.riverbend, organizationId: ids.organizations.riverbend, name: "Riverbend Transition House", category: "TRANSITIONAL_HOUSING" },
  { id: ids.programs.desert, organizationId: ids.organizations.desert, name: "Desert Crossing Living", category: "SOBER_LIVING" },
  { id: ids.programs.mesa, organizationId: ids.organizations.mesa, name: "Mesa Grove House", category: "TRANSITIONAL_HOUSING" },
];

// Generalized public coordinates (fictional). Aligned with the demonstration
// reference points (src/catalog/reference-points.js) so that, from the ZIP
// 86442 point, the programs sit about 2, 4, 8 and 16 miles away, as in the
// accepted wireframes and design previews.
export const locations = [
  { id: ids.locations.canyon, city: "Bullhead City", state: "AZ", postalCode: "86442", publicLatitude: "35.123500", publicLongitude: "-114.588000", coordinatePrecision: "GENERALIZED", isFictional: true },
  { id: ids.locations.riverbend, city: "Bullhead City", state: "AZ", postalCode: "86429", publicLatitude: "35.152000", publicLongitude: "-114.575000", coordinatePrecision: "GENERALIZED", isFictional: true },
  { id: ids.locations.desert, city: "Fort Mohave", state: "AZ", postalCode: "86426", publicLatitude: "34.980000", publicLongitude: "-114.585000", coordinatePrecision: "GENERALIZED", isFictional: true },
  { id: ids.locations.mesa, city: "Mohave Valley", state: "AZ", postalCode: "86440", publicLatitude: "34.864000", publicLongitude: "-114.595000", coordinatePrecision: "GENERALIZED", isFictional: true },
];

// Kept apart from public location fields; never displayed or used for
// distance. Deliberately placed close to the ZIP 86442 reference point, far
// from Desert Crossing's public point (about 8 miles), so tests can detect
// any use of confidential coordinates in distance results.
export const locationConfidentialDetails = [
  { id: seedId(T.confidential, 1), locationId: ids.locations.desert, addressLine: "Fictional confidential address (not for display)", latitude: "35.096100", longitude: "-114.591200" },
];

// Research-only program-locations cannot enable interactions (database CHECK).
// Fictional Canyon Path takes questions so participants can save private
// question drafts for it (nothing is sent: sending is not built). Desert
// Crossing stays closed to questions, and applications stay off everywhere
// until that workflow is built.
export const programLocations = [
  { id: ids.programLocations.canyon, programId: ids.programs.canyon, locationId: ids.locations.canyon, participationStatus: "PARTICIPATING", inquiriesEnabled: true, applicationsEnabled: false },
  { id: ids.programLocations.riverbend, programId: ids.programs.riverbend, locationId: ids.locations.riverbend, participationStatus: "RESEARCH_ONLY", inquiriesEnabled: false, applicationsEnabled: false },
  { id: ids.programLocations.desert, programId: ids.programs.desert, locationId: ids.locations.desert, participationStatus: "PARTICIPATING", inquiriesEnabled: false, applicationsEnabled: false },
  { id: ids.programLocations.mesa, programId: ids.programs.mesa, locationId: ids.locations.mesa, participationStatus: "RESEARCH_ONLY", inquiriesEnabled: false, applicationsEnabled: false },
];

const published = {
  status: "PUBLISHED",
  reviewedById: ids.accounts.reviewer,
  reviewedAt: REVIEWED,
  publishedById: ids.accounts.reviewer,
  publishedAt: REVIEWED,
  lastValidConfirmationAt: REVIEWED,
};

export const listingVersions = [
  // Canyon Path: an older superseded version and the current published one.
  {
    id: seedId(T.listingVersion, 1),
    programLocationId: ids.programLocations.canyon,
    versionNumber: 1,
    listingType: "PROVIDER_MANAGED",
    status: "SUPERSEDED",
    summary: "A shared residence for people returning to the Bullhead City area.",
    intakeStatus: "ACCEPTING_APPLICATIONS",
    recurringCostState: "CONFIRMED", recurringCostMinCents: 16500, recurringCostMaxCents: 16500, recurringBillingPeriod: "WEEKLY", recurringCostBasis: "PER_PERSON",
    upfrontCostState: "CONFIRMED", upfrontCostCents: 15000, upfrontCostNote: "Deposit",
    createdById: ids.accounts.editorCanyon,
    reviewedById: ids.accounts.reviewer, reviewedAt: EARLIER_REVIEW, publishedById: ids.accounts.reviewer, publishedAt: EARLIER_REVIEW, lastValidConfirmationAt: EARLIER_REVIEW,
  },
  {
    id: seedId(T.listingVersion, 2),
    programLocationId: ids.programLocations.canyon,
    versionNumber: 2,
    listingType: "PROVIDER_MANAGED",
    ...published,
    summary: "A shared residence for people returning to the Bullhead City area. Work may begin on arrival. Family visits and personal outings begin after the first week.",
    intakeStatus: "ACCEPTING_APPLICATIONS",
    recurringCostState: "CONFIRMED", recurringCostMinCents: 17500, recurringCostMaxCents: 17500, recurringBillingPeriod: "WEEKLY", recurringCostBasis: "PER_PERSON",
    upfrontCostState: "CONFIRMED", upfrontCostCents: 15000, upfrontCostNote: "Deposit",
    publicWebsite: `https://canyon-path.${DOMAIN}`,
    createdById: ids.accounts.editorCanyon,
  },
  {
    id: seedId(T.listingVersion, 3),
    programLocationId: ids.programLocations.riverbend,
    versionNumber: 1,
    listingType: "RESEARCH",
    ...published,
    summary: "A shared residence with employment referrals and public transit nearby. Work, personal outings and family visits can begin after 14 days.",
    intakeStatus: "UNKNOWN",
    recurringCostState: "CONFIRMED", recurringCostMinCents: 15000, recurringCostMaxCents: 15000, recurringBillingPeriod: "WEEKLY", recurringCostBasis: "PER_PERSON",
    upfrontCostState: "CONFIRMED", upfrontCostCents: 10000, upfrontCostNote: "Entry fee",
    createdById: ids.accounts.reviewer,
  },
  {
    // Billed by calendar month: $910 x 12 / 52 = $210 per week.
    // Reviewed and published Nov 5; the provider validly confirmed the
    // unchanged information on Nov 19. Its review date (Nov 5) is older than
    // the others while its freshness clock (Nov 19) matches theirs, so review
    // labels and "most recently reviewed" differ from the day-60 date.
    id: seedId(T.listingVersion, 4),
    programLocationId: ids.programLocations.desert,
    versionNumber: 1,
    listingType: "PROVIDER_MANAGED",
    ...published,
    reviewedAt: DESERT_REVIEWED,
    publishedAt: DESERT_REVIEWED,
    summary: "A shared sober living program with recovery groups. Work may begin on arrival. Overnight shifts and off-site plans require coordination.",
    intakeStatus: "WAITLIST_ONLY",
    recurringCostState: "CONFIRMED", recurringCostMinCents: 91000, recurringCostMaxCents: 91000, recurringBillingPeriod: "CALENDAR_MONTH", recurringCostBasis: "PER_PERSON",
    upfrontCostState: "UNKNOWN", upfrontCostNote: "Deposit amount not yet confirmed",
    createdById: ids.accounts.managerDesert,
  },
  {
    // Unknown costs and intake stay unknown; never zero.
    id: seedId(T.listingVersion, 5),
    programLocationId: ids.programLocations.mesa,
    versionNumber: 1,
    listingType: "RESEARCH",
    ...published,
    summary: "A transitional residence with employment referrals. Recurring costs and intake status still need confirmation.",
    intakeStatus: "UNKNOWN",
    recurringCostState: "UNKNOWN",
    upfrontCostState: "UNKNOWN",
    createdById: ids.accounts.reviewer,
  },
];

export const sourceEvidence = [
  { id: seedId(T.evidence, 1), listingVersionId: seedId(T.listingVersion, 2), fieldKey: "recurringCost", sourceType: "PROVIDER_CONFIRMATION", confirmedAt: REVIEWED, originalValue: { amountCents: 17500, billingPeriod: "WEEKLY" }, reviewedValue: { amountCents: 17500, billingPeriod: "WEEKLY" }, recordedById: ids.accounts.editorCanyon, reviewedById: ids.accounts.reviewer, reviewedAt: REVIEWED },
  { id: seedId(T.evidence, 2), listingVersionId: seedId(T.listingVersion, 3), fieldKey: "recurringCost", sourceType: "PUBLIC_WEBPAGE", sourceUrl: `https://riverbend.${DOMAIN}/rates`, sourceTitle: "Riverbend rates page (fictional)", excerpt: "Fictional excerpt: weekly program fee of $150 per resident.", retrievedAt: new Date("2026-11-18T18:00:00.000Z"), originalValue: { amountCents: 15000, billingPeriod: "WEEKLY" }, reviewedValue: { amountCents: 15000, billingPeriod: "WEEKLY" }, recordedById: ids.accounts.reviewer, reviewedById: ids.accounts.reviewer, reviewedAt: REVIEWED },
  { id: seedId(T.evidence, 3), listingVersionId: seedId(T.listingVersion, 3), fieldKey: "intakeStatus", sourceType: "PUBLIC_WEBPAGE", sourceUrl: `https://riverbend.${DOMAIN}/`, sourceTitle: "Riverbend home page (fictional)", excerpt: null, retrievedAt: new Date("2026-11-18T18:00:00.000Z"), reviewedValue: { state: "UNKNOWN", reason: "The source does not state intake status." }, recordedById: ids.accounts.reviewer, reviewedById: ids.accounts.reviewer, reviewedAt: REVIEWED },
  { id: seedId(T.evidence, 4), listingVersionId: seedId(T.listingVersion, 4), fieldKey: "recurringCost", sourceType: "PROVIDER_CONFIRMATION", confirmedAt: DESERT_REVIEWED, originalValue: { amountCents: 91000, billingPeriod: "CALENDAR_MONTH" }, reviewedValue: { amountCents: 91000, billingPeriod: "CALENDAR_MONTH" }, recordedById: ids.accounts.managerDesert, reviewedById: ids.accounts.reviewer, reviewedAt: DESERT_REVIEWED },
  // Excerpts stay internal unless a reviewer marks them displayable. Only this
  // one is; Riverbend's rates excerpt above must never reach a public page.
  { id: seedId(T.evidence, 5), listingVersionId: seedId(T.listingVersion, 5), fieldKey: "summary", sourceType: "PUBLIC_WEBPAGE", sourceUrl: `https://mesa-grove.${DOMAIN}/`, sourceTitle: "Mesa Grove House listing (fictional)", excerpt: "Fictional excerpt: transitional residence offering employment referrals.", excerptDisplayable: true, retrievedAt: new Date("2026-11-18T18:00:00.000Z"), recordedById: ids.accounts.reviewer, reviewedById: ids.accounts.reviewer, reviewedAt: REVIEWED },
];

// Reviewed program-profile facts for each current published version, from
// the accepted wireframes and design previews. A topic with no row is
// unknown; some unknowns are stored explicitly to exercise both forms.
// CONDITIONAL means confirmed but dependent on the stated conditions.
const listingVersionIds = { canyon: seedId(T.listingVersion, 2), riverbend: seedId(T.listingVersion, 3), desert: seedId(T.listingVersion, 4), mesa: seedId(T.listingVersion, 5) };
const REENTRY = "Accepts people returning from incarceration";
let factNumber = 0;
const fact = (version, factKey, state, statement = null) => {
  factNumber += 1;
  return { id: seedId(T.fact, factNumber), listingVersionId: listingVersionIds[version], factKey, state, statement };
};

export const listingFacts = [
  fact("canyon", "REENTRY_ACCEPTANCE", "CONFIRMED", REENTRY),
  fact("canyon", "ADDITIONAL_CRITERIA", "UNKNOWN"),
  fact("canyon", "INSURANCE", "CONFIRMED", "Insurance does not pay for housing. Coverage for services is not confirmed."),
  fact("canyon", "HOUSING_COST_ASSISTANCE", "UNKNOWN"),
  fact("canyon", "EMPLOYMENT", "CONFIRMED", "Work may begin immediately"),
  fact("canyon", "PERSONAL_OUTINGS", "CONFIRMED", "Off-site personal outings after 7 days"),
  fact("canyon", "VISITORS", "CONFIRMED", "Visits allowed after 7 days"),
  fact("canyon", "FAMILY_HOUSING", "CONFIRMED", "No housing for children, partners or other household members"),
  fact("canyon", "PHONE_USE", "UNKNOWN"),
  fact("canyon", "SERVICES", "CONFIRMED", "Recovery groups"),
  fact("canyon", "TRANSPORTATION", "CONDITIONAL", "Rides to appointments by arrangement with staff"),
  fact("canyon", "ACCESSIBILITY", "CONFIRMED", "Step-free entry confirmed. Bathroom features are not confirmed."),

  fact("riverbend", "REENTRY_ACCEPTANCE", "CONFIRMED", REENTRY),
  fact("riverbend", "EMPLOYMENT", "CONFIRMED", "Work may begin after 14 days"),
  fact("riverbend", "PERSONAL_OUTINGS", "CONFIRMED", "Personal outings after 14 days"),
  fact("riverbend", "VISITORS", "CONFIRMED", "Visits allowed after 14 days"),
  fact("riverbend", "SERVICES", "CONFIRMED", "Employment referrals"),
  fact("riverbend", "TRANSPORTATION", "CONFIRMED", "Public transit stops nearby. Routes to specific destinations were not checked."),

  fact("desert", "REENTRY_ACCEPTANCE", "CONFIRMED", REENTRY),
  fact("desert", "ADDITIONAL_CHARGES", "CONFIRMED", "Optional rides to work cost extra. The amount is not confirmed."),
  fact("desert", "INSURANCE", "CONFIRMED", "Insurance does not pay for rent. Counseling coverage is not confirmed."),
  fact("desert", "EMPLOYMENT", "CONDITIONAL", "Work may begin immediately. Overnight shifts require staff approval."),
  fact("desert", "PERSONAL_OUTINGS", "CONDITIONAL", "Personal outings by arrangement with staff"),
  fact("desert", "VISITORS", "CONDITIONAL", "Family visits by arrangement with staff"),
  fact("desert", "SERVICES", "CONFIRMED", "Recovery groups"),
  fact("desert", "TRANSPORTATION", "CONFIRMED", "Rides to work for an additional charge"),
  fact("desert", "ACCESSIBILITY", "CONFIRMED", "Ground-floor room confirmed. Other access features are not confirmed."),

  fact("mesa", "REENTRY_ACCEPTANCE", "CONFIRMED", REENTRY),
  fact("mesa", "SERVICES", "CONFIRMED", "Employment referrals"),
];

// Typed waiting periods behind the "maximum acceptable wait" filters, one per
// version and activity, consistent with each listing's reviewed statements
// above. Filters match these values only, never the statements. A missing
// row is unknown: no listing has a typed phone-use wait, and Mesa Grove has
// one explicit UNKNOWN row to exercise that form. Desert Crossing's work may
// begin immediately; its overnight-shift approval is a note on that confirmed
// wait, not a delay.
let waitNumber = 0;
const wait = (version, activity, state, days = null, note = null) => {
  waitNumber += 1;
  return { id: seedId(T.wait, waitNumber), listingVersionId: listingVersionIds[version], activity, state, days, note };
};

export const listingWaitPeriods = [
  wait("canyon", "WORK_START", "CONFIRMED", 0),
  wait("canyon", "PERSONAL_OUTINGS", "CONFIRMED", 7),
  wait("canyon", "VISITORS", "CONFIRMED", 7),

  wait("riverbend", "WORK_START", "CONFIRMED", 14),
  wait("riverbend", "PERSONAL_OUTINGS", "CONFIRMED", 14),
  wait("riverbend", "VISITORS", "CONFIRMED", 14),

  wait("desert", "WORK_START", "CONFIRMED", 0, "Overnight shifts require staff approval."),
  wait("desert", "PERSONAL_OUTINGS", "CONDITIONAL", null, "By arrangement with staff."),
  wait("desert", "VISITORS", "CONDITIONAL", null, "By arrangement with staff."),

  wait("mesa", "WORK_START", "UNKNOWN"),
];

// Typed family facts behind the household and family support filters, one
// per version and topic, consistent with the reviewed statements above.
// Every listing confirms it houses people returning from incarceration, so a
// resident living alone is accepted. Canyon Path's reviewed family-housing
// statement rules out children, partners and other household members. No
// other household or support fact has a reviewed statement behind it, so it
// stays unknown (Mesa Grove has one explicit UNKNOWN row to exercise that
// form). Positive family matches are covered by fictional test records.
let familyNumber = 0;
const familyFact = (version, topic, state, limits = {}, note = null) => {
  familyNumber += 1;
  return { id: seedId(T.familyFact, familyNumber), listingVersionId: listingVersionIds[version], topic, state, maxCount: limits.maxCount ?? null, minAgeYears: limits.minAgeYears ?? null, maxAgeYears: limits.maxAgeYears ?? null, note };
};

export const listingFamilyFacts = [
  familyFact("canyon", "PARTICIPANT_ALONE", "AVAILABLE"),
  familyFact("canyon", "CHILDREN", "NOT_AVAILABLE"),
  familyFact("canyon", "PARTNER", "NOT_AVAILABLE"),
  familyFact("canyon", "OTHER_MEMBERS", "NOT_AVAILABLE"),

  familyFact("riverbend", "PARTICIPANT_ALONE", "AVAILABLE"),

  familyFact("desert", "PARTICIPANT_ALONE", "AVAILABLE"),

  familyFact("mesa", "PARTICIPANT_ALONE", "AVAILABLE"),
  familyFact("mesa", "CHILDREN", "UNKNOWN"),
];

// Typed employment facts behind the employment filters, one per version and
// topic, consistent with the reviewed statements above. Only what a reviewed
// statement supports is stated: Desert Crossing's overnight shifts need staff
// approval (CONDITIONAL, so approval-only overnight work never counts as a
// confirmed match, while its immediate work start stays in the Work wait), and
// Riverbend and Mesa Grove's employment referrals are employment assistance.
// Referrals are not job training, so no listing states training; Mesa Grove has
// one explicit UNKNOWN training row to exercise that form. Nothing states
// whether a job is required before entry or which shifts are allowed (beyond
// Desert's overnight condition), so those stay unknown. Positive matches for
// the other topics are covered by fictional test records.
let employmentNumber = 0;
const employmentFact = (version, topic, state, note = null) => {
  employmentNumber += 1;
  return { id: seedId(T.employmentFact, employmentNumber), listingVersionId: listingVersionIds[version], topic, state, note };
};

export const listingEmploymentFacts = [
  employmentFact("riverbend", "EMPLOYMENT_ASSISTANCE", "AVAILABLE", "Employment referrals."),

  employmentFact("desert", "SHIFT_OVERNIGHT", "CONDITIONAL", "Overnight shifts require staff approval."),

  employmentFact("mesa", "EMPLOYMENT_ASSISTANCE", "AVAILABLE", "Employment referrals."),
  employmentFact("mesa", "JOB_TRAINING", "UNKNOWN"),
];

// Typed transportation facts behind the transportation filters, one per
// version and topic, consistent with the reviewed statements above. Only what
// a reviewed statement supports is stated:
// - Desert Crossing: rides to work for an additional charge. The reviewed
//   additional-charges statement says the amount is not confirmed, so the
//   charge is CHARGED with no amount, and it stays unknown;
// - Canyon Path: rides to appointments by arrangement with staff, which is
//   CONDITIONAL (never a confirmed match);
// - Riverbend: public transit stops nearby. Its statement says routes to
//   specific destinations were not checked, so no transit pass and no route
//   is stated;
// - Mesa Grove has one explicit UNKNOWN transit pass row.
// Nothing here is a confirmed transit pass; positive passes and combined
// requirements are covered by fictional test records.
let transportNumber = 0;
const transportFact = (version, topic, state, extra = {}) => {
  transportNumber += 1;
  return { id: seedId(T.transportFact, transportNumber), listingVersionId: listingVersionIds[version], topic, state, chargeState: extra.chargeState ?? "UNKNOWN", chargeCents: extra.chargeCents ?? null, chargeBasis: extra.chargeBasis ?? null, destinations: extra.destinations ?? null, note: extra.note ?? null };
};

export const listingTransportFacts = [
  transportFact("canyon", "APPOINTMENT_RIDES", "CONDITIONAL", { note: "Rides to appointments by arrangement with staff." }),

  transportFact("riverbend", "NEARBY_TRANSIT", "AVAILABLE", { note: "Routes to specific destinations were not checked." }),

  transportFact("desert", "WORK_RIDES", "AVAILABLE", { chargeState: "CHARGED" }),

  transportFact("mesa", "TRANSIT_PASS", "UNKNOWN"),
];

// Typed accessibility facts behind the accessibility filters, one per version
// and feature, consistent with the reviewed statements above. Only what a
// reviewed statement supports is stated, and each stated fact carries the
// scope that statement gives:
// - Canyon Path: "Step-free entry confirmed. Bathroom features are not
//   confirmed." So step-free entry is AVAILABLE (the statement does not say
//   how far it extends, so the scope says so) and the bathroom features stay
//   unknown (Roll-in shower has one explicit UNKNOWN row);
// - Desert Crossing: "Ground-floor room confirmed. Other access features are
//   not confirmed." So ground-floor access is AVAILABLE for a ground-floor
//   room, and its step-free route and elevator status stay unknown.
// Riverbend and Mesa Grove have no accessibility statement, so every feature is
// unknown. No communication accommodation is stated anywhere; confirmed
// features missing from the demo are covered by fictional test records.
let accessibilityNumber = 0;
const accessibilityFact = (version, topic, state, extra = {}) => {
  accessibilityNumber += 1;
  return { id: seedId(T.accessibilityFact, accessibilityNumber), listingVersionId: listingVersionIds[version], topic, state, scope: extra.scope ?? null, note: extra.note ?? null };
};

export const listingAccessibilityFacts = [
  accessibilityFact("canyon", "STEP_FREE_ENTRY", "AVAILABLE", { scope: "Entry (extent not specified in the reviewed listing)" }),
  accessibilityFact("canyon", "ROLL_IN_SHOWER", "UNKNOWN"),

  accessibilityFact("desert", "GROUND_FLOOR_ACCESS", "AVAILABLE", { scope: "A ground-floor room" }),
];

// Typed financial assistance facts behind the financial assistance filters, one
// per version and option, consistent with the reviewed statements above. The
// reviewed wording confirms no aid, so nothing is stated; the explicit UNKNOWN
// rows record what the wording leaves open:
// - Canyon Path: "Insurance does not pay for housing. Coverage for services is
//   not confirmed." and its housing-cost assistance is UNKNOWN, so the grant and
//   the counseling insurance are explicit UNKNOWN rows;
// - Desert Crossing: "Insurance does not pay for rent. Counseling coverage is
//   not confirmed.", so counseling insurance is an explicit UNKNOWN row.
// Riverbend and Mesa Grove have no insurance or assistance statement. Positive
// and refused options are covered by fictional test records.
let aidNumber = 0;
const aidFact = (version, topic, state, extra = {}) => {
  aidNumber += 1;
  return { id: seedId(T.aidFact, aidNumber), listingVersionId: listingVersionIds[version], topic, state, documentation: extra.documentation ?? null, note: extra.note ?? null };
};

export const listingAidFacts = [
  aidFact("canyon", "HOUSING_COST_GRANT", "UNKNOWN"),
  aidFact("canyon", "INSURANCE_COUNSELING", "UNKNOWN"),

  aidFact("desert", "INSURANCE_COUNSELING", "UNKNOWN"),
];

// Typed reentry acceptance for each current published version (the publication minimum, PRD section 9). It is
// recorded explicitly and separately from the reviewed wording above, with the reviewer and the support behind it:
// nothing is derived from a CONFIRMED statement. These are fictional records; a real listing's value would be
// recorded by its reviewer from its own source. Canyon Path and Desert Crossing are supported by the program's own
// confirmation, Riverbend and Mesa Grove by their public pages.
let reentryNumber = 0;
const reentryFact = (version, reviewedAt, support) => {
  reentryNumber += 1;
  return {
    id: seedId(T.reentryFact, reentryNumber), listingVersionId: listingVersionIds[version], acceptance: "ACCEPTS", conditions: null,
    reviewedById: ids.accounts.reviewer, reviewedAt, supportSourceType: support.type, supportTitle: support.title, supportUrl: support.url ?? null, supportDatedAt: reviewedAt,
  };
};
export const listingReentryFacts = [
  reentryFact("canyon", REVIEWED, { type: "PROVIDER_CONFIRMATION", title: "Canyon Path office confirmation of reentry acceptance (fictional)" }),
  reentryFact("riverbend", REVIEWED, { type: "PUBLIC_WEBPAGE", title: "Riverbend home page (fictional)", url: `https://riverbend.${DOMAIN}/` }),
  reentryFact("desert", DESERT_REVIEWED, { type: "PROVIDER_CONFIRMATION", title: "Desert Crossing office confirmation of reentry acceptance (fictional)" }),
  reentryFact("mesa", REVIEWED, { type: "PUBLIC_WEBPAGE", title: "Mesa Grove House listing (fictional)", url: `https://mesa-grove.${DOMAIN}/` }),
];

// Every grant is attributed and follows a plausible authority chain:
// the administrator (setup command) grants supervisors and the reviewer;
// supervisors grant COIIIs at their own facility; the reviewer grants
// provider managers after verification; managers grant their program's
// editor and intake staff. No account grants itself.
const ADMIN_GRANTED = new Date("2026-05-01T16:00:00.000Z");
const LEADS_GRANTED = new Date("2026-05-15T16:00:00.000Z");
const PROVIDER_MANAGERS_GRANTED = new Date("2026-09-01T16:00:00.000Z");
const PROVIDER_STAFF_GRANTED = new Date("2026-09-15T16:00:00.000Z");
const FACILITY_STAFF_GRANTED = new Date("2026-11-03T16:00:00.000Z");

// grant: { by: accountId } for an account grant, or { setupCommand: true }
// for the first administrator. The setup command itself is not built yet;
// this fictional record stands in for its result.
function assignment(n, accountId, permissionGroup, scope, grant, grantedAt, extra = {}) {
  return {
    id: seedId(T.assignment, n),
    accountId,
    permissionGroup,
    scopeType: scope.type,
    facilityId: scope.facilityId ?? null,
    organizationId: scope.organizationId ?? null,
    programId: scope.programId ?? null,
    status: "ACTIVE",
    effectiveFrom: grantedAt,
    grantedAt,
    grantSource: grant.setupCommand ? "SETUP_COMMAND" : "ACCOUNT",
    grantedById: grant.setupCommand ? null : grant.by,
    verificationReference: grant.setupCommand ? `${SEED_NOTE} Stands in for the controlled administrator setup command, which is not built yet.` : SEED_NOTE,
    ...extra,
  };
}

const saguaro = { type: "FACILITY", facilityId: ids.facilities.saguaro };
const mesquite = { type: "FACILITY", facilityId: ids.facilities.mesquite };
const platform = { type: "PLATFORM" };

export const accessAssignments = [
  assignment(10, ids.accounts.administrator, "ADMINISTRATOR", platform, { setupCommand: true }, ADMIN_GRANTED),
  assignment(2, ids.accounts.supervisorSaguaro, "SUPERVISOR", saguaro, { by: ids.accounts.administrator }, LEADS_GRANTED),
  assignment(11, ids.accounts.supervisorMesquite, "SUPERVISOR", mesquite, { by: ids.accounts.administrator }, LEADS_GRANTED),
  assignment(8, ids.accounts.reviewer, "DESIGNATED_REVIEWER", platform, { by: ids.accounts.administrator }, LEADS_GRANTED),
  assignment(1, ids.accounts.coiiiSaguaro, "COIII", saguaro, { by: ids.accounts.supervisorSaguaro }, FACILITY_STAFF_GRANTED),
  assignment(3, ids.accounts.coiiiMesquite, "COIII", mesquite, { by: ids.accounts.supervisorMesquite }, FACILITY_STAFF_GRANTED),
  // Revoked earlier coverage: history that must never grant current access.
  assignment(4, ids.accounts.coiiiMesquite, "COIII", saguaro, { by: ids.accounts.supervisorSaguaro }, new Date("2026-06-01T16:00:00.000Z"), {
    status: "REVOKED",
    revokedById: ids.accounts.supervisorSaguaro,
    revokedAt: new Date("2026-11-01T16:00:00.000Z"),
    revocationReason: "Fictional: reassigned to Mesquite.",
  }),
  assignment(5, ids.accounts.managerCanyon, "PROVIDER_MANAGER", { type: "ORGANIZATION", organizationId: ids.organizations.canyon }, { by: ids.accounts.reviewer }, PROVIDER_MANAGERS_GRANTED),
  assignment(9, ids.accounts.managerDesert, "PROVIDER_MANAGER", { type: "ORGANIZATION", organizationId: ids.organizations.desert }, { by: ids.accounts.reviewer }, PROVIDER_MANAGERS_GRANTED),
  assignment(6, ids.accounts.editorCanyon, "LISTING_EDITOR", { type: "PROGRAM", programId: ids.programs.canyon }, { by: ids.accounts.managerCanyon }, PROVIDER_STAFF_GRANTED),
  assignment(7, ids.accounts.intakeCanyon, "INTAKE_STAFF", { type: "PROGRAM", programId: ids.programs.canyon }, { by: ids.accounts.managerCanyon }, PROVIDER_STAFF_GRANTED),
];

const CAPABILITY_CHANGED = new Date("2026-11-20T16:00:00.000Z");

export const participantCapabilities = [
  { id: seedId(T.capability, 1), participantProfileId: seedId(T.profile, 1), facilityId: ids.facilities.saguaro, inquiriesEnabled: true, applicationsEnabled: false, revision: 1, lastChangedById: ids.accounts.coiiiSaguaro, lastChangedAt: CAPABILITY_CHANGED },
  { id: seedId(T.capability, 2), participantProfileId: seedId(T.profile, 2), facilityId: ids.facilities.mesquite, inquiriesEnabled: false, applicationsEnabled: false, lastChangedById: null, lastChangedAt: null },
];

// Append-only history: the seed creates these once and never rewrites them.
export const participantCapabilityChanges = [
  { id: seedId(T.capabilityChange, 1), capabilityId: seedId(T.capability, 1), inquiriesEnabled: true, applicationsEnabled: false, previousInquiriesEnabled: false, previousApplicationsEnabled: false, revision: 1, changedById: ids.accounts.coiiiSaguaro, changedAt: CAPABILITY_CHANGED, reason: "Fictional: inquiries enabled by an authorized facility COIII." },
];
