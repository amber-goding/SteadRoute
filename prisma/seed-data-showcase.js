// Additional fictional transitional housing and sober living listings for the demonstration catalog.
//
// These are separate from the core seed (prisma/seed-data.js), which a large part of the test suite pins to four
// programs and keeps on purpose for its unknown, conditional and mixed-evidence cases. These listings make the
// demonstration read like a fuller directory: most facts are confirmed, with only a few left unknown, which is how
// a carefully reviewed listing looks. Every organization, program and location here is invented and flagged
// isFictional; web addresses use the reserved `.example` domain.
//
// All are reviewed RESEARCH listings with no participating provider, so they never enable in-app inquiries or
// applications (a database CHECK enforces it) and imply no provider verification. Each has a typed reentry
// acceptance, evidence for its cost and intake, and a typed fact behind every statement it makes: the reviewed
// statements are generated from the same typed values, so they cannot disagree.
//
// IDs are fixed (numbers from 1001) so loading the same records twice updates rather than duplicates.
import { seedId, ids as coreIds } from "./seed-data.js";

const T = {
  organization: 8, program: 9, location: 10, programLocation: 12, listingVersion: 13, evidence: 14, fact: 15, wait: 16,
  familyFact: 17, employmentFact: 18, transportFact: 19, accessibilityFact: 20, aidFact: 21, reentryFact: 22,
};
const FIRST = 1001;
const REVIEWED = new Date("2026-11-19T17:00:00.000Z");
const RETRIEVED = new Date("2026-11-18T18:00:00.000Z");
const DOMAIN = "fictional-demo.example";
const REVIEWER = coreIds.accounts.reviewer;
const REENTRY = "Accepts people returning from incarceration";

const TRANSITIONAL = "TRANSITIONAL_HOUSING";
const SOBER = "SOBER_LIVING";

// One row per program. `w` is the confirmed days before work, outings, visitors and phone use (phone null: not
// stated). `family` is "none", "parent" (children up to 12), "partner" or null (only living alone is stated).
// `emp`, `trn`, `acc`, `aid` list what the reviewed listing states; anything not listed is simply not stated.
const SPECS = [
  { key: "silverCreek", org: "Silver Creek Housing Collective", pub: "Silver Creek", type: "NONPROFIT", name: "Silver Creek Transition Home", cat: TRANSITIONAL, city: "Bullhead City", zip: "86442", lat: "35.104200", lon: "-114.612500",
    cost: [16000, "WEEKLY"], up: [10000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, 3], family: "none",
    emp: { noJob: true, help: true, training: false, overnight: "AVAILABLE" }, trn: { transit: true, workRides: "free", appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["GROUND_FLOOR_ACCESS", "Two ground-floor rooms"]], aid: { payment: "Weekly payment plan agreement" },
    svc: "Employment referrals and weekly house meetings", crit: "Residents must be 18 or older", ins: "Insurance does not pay for housing" },
  { key: "riverwalk", org: "Riverwalk Recovery Services", pub: "Riverwalk Recovery", type: "OTHER", name: "Riverwalk Recovery House", cat: SOBER, city: "Bullhead City", zip: "86429", lat: "35.158400", lon: "-114.571200",
    cost: [13500, "WEEKLY"], up: [7500, "Move-in fee"], intake: "ACCEPTING_APPLICATIONS", w: [0, 14, 7, 0], family: null,
    emp: { noJob: false, help: true, training: false, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: {}, svc: "Peer recovery meetings and a house manager on site", crit: "Residents must have 30 days of sobriety", ins: "Insurance does not pay for rent" },
  { key: "cottonwood", org: "Cottonwood Second Chance Housing", pub: "Cottonwood Housing", type: "NONPROFIT", name: "Cottonwood Reentry Residence", cat: TRANSITIONAL, city: "Bullhead City", zip: "86442", lat: "35.086100", lon: "-114.598300",
    cost: [14000, "WEEKLY"], up: [5000, "Entry fee"], intake: "WAITLIST_ONLY", w: [7, 7, 14, 7], family: "parent",
    emp: { noJob: true, help: true, training: true }, trn: { transit: true, workRides: null, appt: true },
    acc: [["GROUND_FLOOR_ACCESS", "Ground-floor family rooms"], ["WIDE_BATHROOM_DOORWAY", "The ground-floor bathroom"]], aid: { grant: "Fee assistance request form", payment: "Weekly payment plan agreement" },
    svc: "Parenting classes, job training and case management", crit: "A background conversation with staff is required before entry", ins: "Insurance does not pay for housing" },
  { key: "harborLight", org: "Harbor Light Recovery Homes", pub: "Harbor Light", type: "FAITH_BASED", name: "Harbor Light Sober Living", cat: SOBER, city: "Bullhead City", zip: "86429", lat: "35.141900", lon: "-114.589700",
    cost: [78000, "CALENDAR_MONTH"], up: [20000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, null], family: "none",
    emp: { noJob: true, help: false, training: false, overnight: "NOT_AVAILABLE" }, trn: { transit: false, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: {}, svc: "Recovery groups and sponsor connections", crit: null, ins: "Insurance does not pay for rent" },
  { key: "mohaveBridge", org: "Mohave Bridge Foundation", pub: "Mohave Bridge", type: "NONPROFIT", name: "Mohave Bridge House", cat: TRANSITIONAL, city: "Fort Mohave", zip: "86426", lat: "35.011800", lon: "-114.572400",
    cost: [17500, "WEEKLY"], up: [10000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, 0], family: "partner",
    emp: { noJob: true, help: true, training: true, overnight: "AVAILABLE" }, trn: { transit: true, workRides: "charge", appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["ROLL_IN_SHOWER", "One bathroom"], ["GRAB_BARS", "One bathroom"]], aid: { grant: "Fee assistance request form" },
    svc: "Job coaching, financial classes and case management", crit: "Residents must be 18 or older", ins: "Insurance does not pay for housing" },
  { key: "sunriseSteps", org: "Sunrise Steps Recovery", pub: "Sunrise Steps", type: "OTHER", name: "Sunrise Steps Sober Living", cat: SOBER, city: "Fort Mohave", zip: "86426", lat: "34.994300", lon: "-114.589100",
    cost: [12500, "WEEKLY"], up: [6000, "Move-in fee"], intake: "ACCEPTING_APPLICATIONS", w: [0, 14, 14, 7], family: null,
    emp: { noJob: false, help: true, training: false, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: { payment: "Weekly payment plan agreement" }, svc: "Recovery groups and a weekly house meeting", crit: "Residents must have 14 days of sobriety", ins: "Insurance does not pay for rent" },
  { key: "valleyGate", org: "Valley Gate Community Housing", pub: "Valley Gate", type: "NONPROFIT", name: "Valley Gate Residence", cat: TRANSITIONAL, city: "Mohave Valley", zip: "86440", lat: "34.926400", lon: "-114.604800",
    cost: [15000, "WEEKLY"], up: [7500, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, 0], family: "parent",
    emp: { noJob: true, help: true, training: true, overnight: "AVAILABLE" }, trn: { transit: false, workRides: "free", appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["GROUND_FLOOR_ACCESS", "Four ground-floor rooms"], ["ROLL_IN_SHOWER", "Two bathrooms"]], aid: { grant: "Fee assistance request form", payment: "Weekly payment plan agreement" },
    svc: "Parenting support, job training and weekly case management", crit: null, ins: "Insurance does not pay for housing" },
  { key: "dryWash", org: "Dry Wash Recovery", pub: "Dry Wash", type: "OTHER", name: "Dry Wash Recovery Home", cat: SOBER, city: "Mohave Valley", zip: "86440", lat: "34.911700", lon: "-114.597200",
    cost: [39000, "EVERY_FOUR_WEEKS"], up: null, intake: "WAITLIST_ONLY", w: [0, 7, 7, 3], family: "none",
    emp: { noJob: true, help: false, training: false, overnight: "NOT_AVAILABLE" }, trn: { transit: false, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: {}, svc: "Recovery groups and house meetings", crit: "Residents must be 18 or older", ins: "Insurance does not pay for rent" },
  { key: "copperHills", org: "Copper Hills Housing", pub: "Copper Hills", type: "NONPROFIT", name: "Copper Hills Transition House", cat: TRANSITIONAL, city: "Kingman", zip: "86401", lat: "35.196200", lon: "-114.041800",
    cost: [15500, "WEEKLY"], up: [10000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 14, 14, 7], family: "none",
    emp: { noJob: true, help: true, training: true, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["GROUND_FLOOR_ACCESS", "Three ground-floor rooms"]], aid: { payment: "Weekly payment plan agreement" },
    svc: "Job training, case management and weekly house meetings", crit: "Residents must be 18 or older", ins: "Insurance does not pay for housing" },
  { key: "pinecrest", org: "Pinecrest Recovery Homes", pub: "Pinecrest", type: "OTHER", name: "Pinecrest Sober Living", cat: SOBER, city: "Kingman", zip: "86401", lat: "35.181400", lon: "-114.067300",
    cost: [14500, "WEEKLY"], up: [7500, "Move-in fee"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, 0], family: null,
    emp: { noJob: false, help: true, training: false, overnight: "AVAILABLE" }, trn: { transit: true, workRides: "charge", appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: {}, svc: "Recovery groups and peer mentors", crit: "Residents must have 30 days of sobriety", ins: "Insurance does not pay for rent" },
  { key: "lakeviewLanding", org: "Lakeview Landing Association", pub: "Lakeview Landing", type: "NONPROFIT", name: "Lakeview Landing", cat: TRANSITIONAL, city: "Lake Havasu City", zip: null, lat: "34.491200", lon: "-114.331600",
    cost: [18500, "WEEKLY"], up: [15000, "Deposit"], intake: "WAITLIST_ONLY", w: [7, 14, 14, 7], family: "partner",
    emp: { noJob: true, help: true, training: false, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["ELEVATOR_ACCESS", "All floors"]], aid: { grant: "Fee assistance request form" },
    svc: "Case management and employment referrals", crit: "A background conversation with staff is required before entry", ins: "Insurance does not pay for housing" },
  { key: "bridgewater", org: "Bridgewater Recovery", pub: "Bridgewater", type: "OTHER", name: "Bridgewater Recovery Residence", cat: SOBER, city: "Lake Havasu City", zip: null, lat: "34.468900", lon: "-114.309700",
    cost: [17000, "WEEKLY"], up: [10000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 14, 14, 7], family: "none",
    emp: { noJob: true, help: true, training: false, overnight: "AVAILABLE" }, trn: { transit: true, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: { payment: "Weekly payment plan agreement" }, svc: "Recovery groups and a house manager on site", crit: null, ins: "Insurance does not pay for rent" },
  { key: "pineTrail", org: "Pine Trail Housing Alliance", pub: "Pine Trail", type: "NONPROFIT", name: "Pine Trail Transition House", cat: TRANSITIONAL, city: "Flagstaff", zip: null, lat: "35.201300", lon: "-111.641800",
    cost: [19000, "WEEKLY"], up: [15000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 14, 14, 0], family: "parent",
    emp: { noJob: true, help: true, training: true, overnight: "AVAILABLE" }, trn: { transit: true, workRides: "free", appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["GROUND_FLOOR_ACCESS", "Five ground-floor rooms"], ["ROLL_IN_SHOWER", "Two bathrooms"], ["GRAB_BARS", "Two bathrooms"]], aid: { grant: "Fee assistance request form", payment: "Monthly payment plan agreement" },
    svc: "Parenting support, job training and case management", crit: "Residents must be 18 or older", ins: "Insurance does not pay for housing" },
  { key: "peaksEdge", org: "Peaks Edge Recovery", pub: "Peaks Edge", type: "OTHER", name: "Peaks Edge Sober Living", cat: SOBER, city: "Flagstaff", zip: null, lat: "35.188700", lon: "-111.664200",
    cost: [16500, "WEEKLY"], up: [8000, "Move-in fee"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, 3], family: null,
    emp: { noJob: false, help: true, training: false, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: {}, svc: "Recovery groups and peer mentors", crit: "Residents must have 30 days of sobriety", ins: "Insurance does not pay for rent" },
  { key: "graniteHollow", org: "Granite Hollow Housing", pub: "Granite Hollow", type: "NONPROFIT", name: "Granite Hollow House", cat: TRANSITIONAL, city: "Prescott", zip: null, lat: "34.548300", lon: "-112.459700",
    cost: [17000, "WEEKLY"], up: [10000, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 14, 7], family: "none",
    emp: { noJob: true, help: true, training: true, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["GROUND_FLOOR_ACCESS", "Two ground-floor rooms"]], aid: { payment: "Weekly payment plan agreement" },
    svc: "Job training, case management and weekly house meetings", crit: "Residents must be 18 or older", ins: "Insurance does not pay for housing" },
  { key: "paloVerde", org: "Palo Verde Reentry Housing", pub: "Palo Verde", type: "NONPROFIT", name: "Palo Verde Transition Residence", cat: TRANSITIONAL, city: "Phoenix", zip: "85004", lat: "33.453800", lon: "-112.061200",
    cost: [20000, "WEEKLY"], up: [20000, "Deposit"], intake: "WAITLIST_ONLY", w: [7, 14, 14, 7], family: "parent",
    emp: { noJob: true, help: true, training: true, overnight: "AVAILABLE" }, trn: { transit: true, workRides: "free", appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["ELEVATOR_ACCESS", "All floors"], ["ROLL_IN_SHOWER", "Four bathrooms"]], aid: { grant: "Fee assistance request form" },
    svc: "Parenting support, job training and case management", crit: "A background conversation with staff is required before entry", ins: "Insurance does not pay for housing" },
  { key: "desertBloom", org: "Desert Bloom Recovery Homes", pub: "Desert Bloom", type: "OTHER", name: "Desert Bloom Sober Living", cat: SOBER, city: "Phoenix", zip: "85004", lat: "33.441900", lon: "-112.083700",
    cost: [17500, "WEEKLY"], up: [10000, "Move-in fee"], intake: "ACCEPTING_APPLICATIONS", w: [0, 7, 7, 0], family: null,
    emp: { noJob: true, help: true, training: false, overnight: "AVAILABLE" }, trn: { transit: true, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["ELEVATOR_ACCESS", "All floors"]], aid: { payment: "Weekly payment plan agreement" }, svc: "Recovery groups and peer mentors", crit: null, ins: "Insurance does not pay for rent" },
  { key: "ironwood", org: "Ironwood Community Housing", pub: "Ironwood", type: "NONPROFIT", name: "Ironwood Transition House", cat: TRANSITIONAL, city: "Tucson", zip: null, lat: "32.231400", lon: "-110.958800",
    cost: [18000, "WEEKLY"], up: [12500, "Deposit"], intake: "ACCEPTING_APPLICATIONS", w: [0, 14, 14, 7], family: "partner",
    emp: { noJob: true, help: true, training: true, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: true },
    acc: [["STEP_FREE_ENTRY", "The main entrance"], ["GROUND_FLOOR_ACCESS", "Three ground-floor rooms"]], aid: { grant: "Fee assistance request form" },
    svc: "Job training, case management and weekly house meetings", crit: "Residents must be 18 or older", ins: "Insurance does not pay for housing" },
  { key: "ocotillo", org: "Ocotillo Recovery", pub: "Ocotillo", type: "OTHER", name: "Ocotillo Sober Living", cat: SOBER, city: "Tucson", zip: null, lat: "32.214600", lon: "-110.986200",
    cost: [16000, "WEEKLY"], up: null, intake: "UNKNOWN", w: [0, 7, 14, null], family: null,
    emp: { noJob: false, help: true, training: false, overnight: "CONDITIONAL" }, trn: { transit: true, workRides: null, appt: false },
    acc: [["STEP_FREE_ENTRY", "The main entrance"]], aid: {}, svc: "Recovery groups and a house manager on site", crit: "Residents must have 30 days of sobriety", ins: "Insurance does not pay for rent" },
];

const slug = (value) => value.toLowerCase().replaceAll(" ", "-");
const days = (n, noun) => (n === 0 ? `${noun} from arrival` : `${noun} after ${n} days`);
const dollars = (cents) => `$${(cents / 100).toLocaleString("en-US")}`;

// IDs by table: one running counter per table, in spec order.
const counters = {};
const next = (table) => {
  counters[table] = (counters[table] ?? FIRST - 1) + 1;
  return seedId(T[table], counters[table]);
};

export const organizations = [];
export const programs = [];
export const locations = [];
export const programLocations = [];
export const listingVersions = [];
export const sourceEvidence = [];
export const listingFacts = [];
export const listingWaitPeriods = [];
export const listingFamilyFacts = [];
export const listingEmploymentFacts = [];
export const listingTransportFacts = [];
export const listingAccessibilityFacts = [];
export const listingAidFacts = [];
export const listingReentryFacts = [];

// IDs for the new programs, in the same shape as the core seed's, for tests and tools.
export const showcaseIds = { programLocations: {}, listingVersions: {}, programs: {}, organizations: {}, locations: {} };

for (const s of SPECS) {
  const orgId = next("organization");
  const programId = next("program");
  const locationId = next("location");
  const programLocationId = next("programLocation");
  const versionId = next("listingVersion");
  Object.assign(showcaseIds.organizations, { [s.key]: orgId });
  Object.assign(showcaseIds.programs, { [s.key]: programId });
  Object.assign(showcaseIds.locations, { [s.key]: locationId });
  Object.assign(showcaseIds.programLocations, { [s.key]: programLocationId });
  Object.assign(showcaseIds.listingVersions, { [s.key]: versionId });
  const site = `https://${slug(s.pub)}.${DOMAIN}`;
  const [workD, outD, visitD, phoneD] = s.w;

  organizations.push({ id: orgId, legalName: `${s.org} (fictional)`, publicName: s.pub, organizationType: s.type, website: site, status: "ACTIVE", isFictional: true });
  programs.push({ id: programId, organizationId: orgId, name: s.name, category: s.cat });
  locations.push({ id: locationId, city: s.city, state: "AZ", postalCode: s.zip, publicLatitude: s.lat, publicLongitude: s.lon, coordinatePrecision: "GENERALIZED", isFictional: true });
  programLocations.push({ id: programLocationId, programId, locationId, participationStatus: "RESEARCH_ONLY", inquiriesEnabled: false, applicationsEnabled: false });

  const kind = s.cat === TRANSITIONAL ? "transitional residence" : "sober living home";
  const summary = `A ${kind} in ${s.city}. ${days(workD, "Work may begin")}. ${days(visitD, "Family visits begin")}. ${s.svc}.`;
  const [costCents, period] = s.cost;
  listingVersions.push({
    id: versionId, programLocationId, versionNumber: 1, listingType: "RESEARCH",
    status: "PUBLISHED", reviewedById: REVIEWER, reviewedAt: REVIEWED, publishedById: REVIEWER, publishedAt: REVIEWED, lastValidConfirmationAt: REVIEWED,
    summary, intakeStatus: s.intake,
    recurringCostState: "CONFIRMED", recurringCostMinCents: costCents, recurringCostMaxCents: costCents, recurringBillingPeriod: period, recurringCostBasis: "PER_PERSON",
    ...(s.up ? { upfrontCostState: "CONFIRMED", upfrontCostCents: s.up[0], upfrontCostNote: s.up[1] } : { upfrontCostState: "UNKNOWN", upfrontCostNote: "Entry cost not yet confirmed" }),
    createdById: REVIEWER,
  });

  const evidence = (fieldKey, extra) => sourceEvidence.push({ id: next("evidence"), listingVersionId: versionId, fieldKey, sourceType: "PUBLIC_WEBPAGE", retrievedAt: RETRIEVED, recordedById: REVIEWER, reviewedById: REVIEWER, reviewedAt: REVIEWED, ...extra });
  evidence("recurringCost", { sourceUrl: `${site}/rates`, sourceTitle: `${s.pub} rates page (fictional)`, excerpt: `Fictional excerpt: ${dollars(costCents)} per resident, billed ${period.toLowerCase().replaceAll("_", " ")}.`, originalValue: { amountCents: costCents, billingPeriod: period }, reviewedValue: { amountCents: costCents, billingPeriod: period } });
  evidence("intakeStatus", { sourceUrl: `${site}/`, sourceTitle: `${s.pub} home page (fictional)`, excerpt: null, reviewedValue: s.intake === "UNKNOWN" ? { state: "UNKNOWN", reason: "The source does not state intake status." } : { state: s.intake } });

  const fact = (factKey, state, statement = null) => listingFacts.push({ id: next("fact"), listingVersionId: versionId, factKey, state, statement });
  fact("REENTRY_ACCEPTANCE", "CONFIRMED", REENTRY);
  if (s.crit) fact("ADDITIONAL_CRITERIA", "CONFIRMED", s.crit);
  fact("INSURANCE", "CONFIRMED", s.ins);
  fact("EMPLOYMENT", "CONFIRMED", days(workD, "Work may begin").replace("Work may begin from arrival", "Work may begin immediately"));
  fact("PERSONAL_OUTINGS", "CONFIRMED", days(outD, "Personal outings"));
  fact("VISITORS", "CONFIRMED", days(visitD, "Visits allowed"));
  if (phoneD !== null) fact("PHONE_USE", "CONFIRMED", days(phoneD, "Phone use allowed"));
  fact("FAMILY_HOUSING", "CONFIRMED", { none: "No housing for children, partners or other household members", parent: "Children up to age 12 may live with a resident parent", partner: "A partner may live with a resident" }[s.family ?? "none"]);
  fact("SERVICES", "CONFIRMED", s.svc);
  const trn = s.trn;
  const rides = [trn.transit && "Public transit stops nearby", trn.workRides === "free" && "Rides to work at no extra charge", trn.workRides === "charge" && "Rides to work for an additional charge", trn.appt && "Rides to appointments"].filter(Boolean);
  fact("TRANSPORTATION", "CONFIRMED", rides.length ? `${rides.join(". ")}.` : "No program transportation. Residents arrange their own rides.");
  fact("ACCESSIBILITY", "CONFIRMED", `${s.acc.map(([, scope]) => scope).filter((v, i, a) => a.indexOf(v) === i).join("; ")} confirmed. Other features are not stated.`);
  if (s.aid.grant || s.aid.payment) fact("HOUSING_COST_ASSISTANCE", "CONFIRMED", [s.aid.grant && "A fee assistance request is available", s.aid.payment && "A payment plan is available"].filter(Boolean).join(". ") + ".");

  // Typed waiting periods behind the wait filters.
  const wait = (activity, n) => listingWaitPeriods.push({ id: next("wait"), listingVersionId: versionId, activity, state: "CONFIRMED", days: n, note: null });
  wait("WORK_START", workD); wait("PERSONAL_OUTINGS", outD); wait("VISITORS", visitD);
  if (phoneD !== null) wait("PHONE_USE", phoneD);

  // Family: living alone is accepted everywhere (every listing accepts people returning from incarceration).
  const fam = (topic, state, limits = {}) => listingFamilyFacts.push({ id: next("familyFact"), listingVersionId: versionId, topic, state, maxCount: limits.maxCount ?? null, minAgeYears: limits.minAgeYears ?? null, maxAgeYears: limits.maxAgeYears ?? null, note: null });
  fam("PARTICIPANT_ALONE", "AVAILABLE");
  if (s.family) {
    fam("CHILDREN", s.family === "parent" ? "AVAILABLE" : "NOT_AVAILABLE", s.family === "parent" ? { maxCount: 2, minAgeYears: 0, maxAgeYears: 12 } : {});
    fam("PARTNER", s.family === "partner" ? "AVAILABLE" : "NOT_AVAILABLE");
  }
  if (s.family === "none") fam("OTHER_MEMBERS", "NOT_AVAILABLE");
  if (s.family === "parent") fam("PARENTING_SUPPORT", "AVAILABLE");

  // Employment.
  const emp = s.emp;
  const empFact = (topic, state, note = null) => listingEmploymentFacts.push({ id: next("employmentFact"), listingVersionId: versionId, topic, state, note });
  empFact("ENTRY_WITHOUT_JOB", emp.noJob ? "AVAILABLE" : "NOT_AVAILABLE");
  empFact("EMPLOYMENT_ASSISTANCE", emp.help ? "AVAILABLE" : "NOT_AVAILABLE");
  if (emp.training) empFact("JOB_TRAINING", "AVAILABLE");
  if (emp.overnight) empFact("SHIFT_OVERNIGHT", emp.overnight, emp.overnight === "CONDITIONAL" ? "Overnight shifts require staff approval." : null);

  // Transportation.
  const trf = (topic, state, extra = {}) => listingTransportFacts.push({ id: next("transportFact"), listingVersionId: versionId, topic, state, chargeState: extra.chargeState ?? "UNKNOWN", chargeCents: extra.chargeCents ?? null, chargeBasis: extra.chargeBasis ?? null, destinations: extra.destinations ?? null, note: extra.note ?? null });
  trf("NEARBY_TRANSIT", trn.transit ? "AVAILABLE" : "NOT_AVAILABLE");
  if (trn.workRides === "free") trf("WORK_RIDES", "AVAILABLE", { chargeState: "NONE" });
  if (trn.workRides === "charge") trf("WORK_RIDES", "AVAILABLE", { chargeState: "CHARGED", chargeCents: 300, chargeBasis: "PER_RIDE" });
  trf("APPOINTMENT_RIDES", trn.appt ? "AVAILABLE" : "NOT_AVAILABLE", trn.appt ? { chargeState: "NONE" } : {});

  // Accessibility.
  for (const [topic, scope] of s.acc) listingAccessibilityFacts.push({ id: next("accessibilityFact"), listingVersionId: versionId, topic, state: "AVAILABLE", scope, note: null });

  // Financial assistance.
  const aid = (topic, documentation) => listingAidFacts.push({ id: next("aidFact"), listingVersionId: versionId, topic, state: "AVAILABLE", documentation, note: null });
  if (s.aid.grant) aid("HOUSING_COST_GRANT", s.aid.grant);
  if (s.aid.payment) aid("PAYMENT_ARRANGEMENT", s.aid.payment);

  // Typed reentry acceptance, with its reviewer and support (the publication minimum).
  listingReentryFacts.push({
    id: next("reentryFact"), listingVersionId: versionId, acceptance: "ACCEPTS", conditions: null,
    reviewedById: REVIEWER, reviewedAt: REVIEWED, supportSourceType: "PUBLIC_WEBPAGE", supportTitle: `${s.pub} home page (fictional)`, supportUrl: `${site}/`, supportDatedAt: REVIEWED,
  });
}
