// Family and household filters (PRD section 10, family).
//
// Program side: typed, version-scoped facts (listing_family_facts) about who
// may live with a resident overnight, and about family support services.
// Visits are a different rule (the visitors waiting period); nothing here is
// about visiting.
//
// Topics and what AVAILABLE means:
// - PARTICIPANT_ALONE: houses a resident living without household members.
// - CHILDREN: children may live with the resident, up to a confirmed number
//   and within a confirmed age range (0 to 17 years).
// - PARTNER: a partner may live with the resident.
// - OTHER_MEMBERS: other household members may live with the resident, up to
//   a confirmed number.
// - COMBINED_HOUSEHOLD: the kinds of household member the program accepts
//   (children, a partner, other members) may live together in one
//   household, up to a confirmed shared number of people besides the
//   resident. NOT_AVAILABLE means the arrangements are mutually exclusive.
//   Separate permissions for each kind never imply that they can combine.
// - CHILDCARE, PARENTING_SUPPORT, REUNIFICATION_SUPPORT: the service is
//   offered.
// NOT_AVAILABLE is a confirmed "no". CONDITIONAL depends on stated
// conditions. UNKNOWN (or a missing row) is not confirmed.
//
// Person side: a temporary search preference built from counts and age
// bands only, never names or birth dates. It lives in the POST body for one
// search and its return trips, and is never stored or sent to a program.
//
// Matching: every part of the request needs a confirmed AVAILABLE fact whose
// limits cover it. A request mixing kinds of member also needs a confirmed
// COMBINED_HOUSEHOLD fact, and any confirmed shared limit covers everyone.
// A child age band fully inside the confirmed age range is confirmed, a band
// that only partly overlaps it is unconfirmed, and one outside it is
// incompatible. Any confirmed incompatibility (NOT_AVAILABLE, mutually
// exclusive arrangements, too many people, an age band outside the range)
// always excludes the program.
// Unknown or conditional facts are left out unless the person explicitly
// includes unconfirmed family details, and then they are marked.

export const HOUSEHOLD_TOPICS = Object.freeze(["PARTICIPANT_ALONE", "CHILDREN", "PARTNER", "OTHER_MEMBERS", "COMBINED_HOUSEHOLD"]);
export const SUPPORT_TOPICS = Object.freeze(["CHILDCARE", "PARENTING_SUPPORT", "REUNIFICATION_SUPPORT"]);
export const FAMILY_TOPICS = Object.freeze([...HOUSEHOLD_TOPICS, ...SUPPORT_TOPICS]);
export const FAMILY_STATES = Object.freeze(["UNKNOWN", "AVAILABLE", "NOT_AVAILABLE", "CONDITIONAL"]);

// Labels for cards, profiles and summaries.
export const FAMILY_LABELS = Object.freeze({
  PARTICIPANT_ALONE: "Living alone",
  CHILDREN: "Children living with you",
  PARTNER: "Partner living with you",
  OTHER_MEMBERS: "Other household members",
  COMBINED_HOUSEHOLD: "Living together as one household",
  CHILDCARE: "Childcare",
  PARENTING_SUPPORT: "Parenting support",
  REUNIFICATION_SUPPORT: "Family reunification support",
});
export const FAMILY_NOUNS = Object.freeze({
  PARTICIPANT_ALONE: "living alone",
  CHILDREN: "children",
  PARTNER: "a partner",
  OTHER_MEMBERS: "other household members",
  COMBINED_HOUSEHOLD: "living together as one household",
  CHILDCARE: "childcare",
  PARENTING_SUPPORT: "parenting support",
  REUNIFICATION_SUPPORT: "reunification support",
});

// Children are counted by age band; each band must fit inside a program's
// confirmed age range.
export const CHILD_BANDS = Object.freeze([
  Object.freeze({ key: "under5", field: "childrenUnder5", label: "Under 5", noun: "children under 5", minAge: 0, maxAge: 4 }),
  Object.freeze({ key: "age5to12", field: "children5to12", label: "5 to 12", noun: "children aged 5 to 12", minAge: 5, maxAge: 12 }),
  Object.freeze({ key: "age13to17", field: "children13to17", label: "13 to 17", noun: "children aged 13 to 17", minAge: 13, maxAge: 17 }),
]);
export const MAX_CHILD_AGE = 17;

// Support services a person can require, independently of each other.
export const SUPPORT_CHOICES = Object.freeze([
  Object.freeze({ topic: "CHILDCARE", field: "needChildcare", label: "Childcare" }),
  Object.freeze({ topic: "PARENTING_SUPPORT", field: "needParenting", label: "Parenting support" }),
  Object.freeze({ topic: "REUNIFICATION_SUPPORT", field: "needReunification", label: "Family reunification support" }),
]);

// The largest count a person can enter in one field: the PostgreSQL integer
// limit, the same range the database uses for program capacities.
export const MAX_HOUSEHOLD_COUNT = 2_147_483_647;

const UNKNOWN_FACT = Object.freeze({ state: "UNKNOWN", maxCount: null, minAgeYears: null, maxAgeYears: null, note: null });
const hasText = (value) => typeof value === "string" && value.trim() !== "";
const wholeIn = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

// One stored row to its public shape. An AVAILABLE fact missing a limit it
// needs (children: number and age range; other members: number) cannot be
// trusted as a confirmed match, so it reads as unknown, never as unlimited.
export function normalizeFamilyFact(row) {
  if (!row || !FAMILY_TOPICS.includes(row.topic)) return UNKNOWN_FACT;
  const note = hasText(row.note) ? row.note.trim() : null;
  if (row.state === "AVAILABLE") {
    if (row.topic === "CHILDREN") {
      const ok = wholeIn(row.maxCount, 1, Number.MAX_SAFE_INTEGER) && wholeIn(row.minAgeYears, 0, MAX_CHILD_AGE) && wholeIn(row.maxAgeYears, 0, MAX_CHILD_AGE) && row.minAgeYears <= row.maxAgeYears;
      return ok ? Object.freeze({ state: "AVAILABLE", maxCount: row.maxCount, minAgeYears: row.minAgeYears, maxAgeYears: row.maxAgeYears, note }) : UNKNOWN_FACT;
    }
    // Other members need a maximum of 1 or more; a combined household needs a
    // shared maximum of 2 or more (a combination is at least two people).
    if (row.topic === "OTHER_MEMBERS" || row.topic === "COMBINED_HOUSEHOLD") {
      const min = row.topic === "COMBINED_HOUSEHOLD" ? 2 : 1;
      return wholeIn(row.maxCount, min, Number.MAX_SAFE_INTEGER) ? Object.freeze({ state: "AVAILABLE", maxCount: row.maxCount, minAgeYears: null, maxAgeYears: null, note }) : UNKNOWN_FACT;
    }
    return Object.freeze({ state: "AVAILABLE", maxCount: null, minAgeYears: null, maxAgeYears: null, note });
  }
  if (row.state === "NOT_AVAILABLE") return Object.freeze({ state: "NOT_AVAILABLE", maxCount: null, minAgeYears: null, maxAgeYears: null, note });
  if (row.state === "CONDITIONAL" && note !== null) return Object.freeze({ state: "CONDITIONAL", maxCount: null, minAgeYears: null, maxAgeYears: null, note });
  return UNKNOWN_FACT;
}

// Every topic, with a missing or unusable row as unknown.
export function familyFrom(rows = []) {
  const facts = {};
  for (const topic of FAMILY_TOPICS) facts[topic] = UNKNOWN_FACT;
  for (const row of rows) if (row && FAMILY_TOPICS.includes(row.topic)) facts[row.topic] = normalizeFamilyFact(row);
  return Object.freeze(facts);
}

// A request with nothing chosen.
export function noFamilyRequest() {
  return Object.freeze({ alone: false, under5: 0, age5to12: 0, age13to17: 0, partner: false, otherMembers: 0, CHILDCARE: false, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: false });
}

export const childCount = (family) => CHILD_BANDS.reduce((total, band) => total + (family?.[band.key] ?? 0), 0);
export const hasHousehold = (family) => Boolean(family?.alone || childCount(family) > 0 || family?.partner || (family?.otherMembers ?? 0) > 0);
export const requestedSupports = (family) => SUPPORT_TOPICS.filter((topic) => family?.[topic] === true);
export const hasFamilyRequest = (family) => hasHousehold(family) || requestedSupports(family).length > 0;
// How many kinds of household member are requested (children, partner, others).
export const memberKinds = (family) => [childCount(family) > 0, family?.partner === true, (family?.otherMembers ?? 0) > 0].filter(Boolean).length;
// Everyone requested besides the resident.
export const memberCount = (family) => childCount(family) + (family?.partner ? 1 : 0) + (family?.otherMembers ?? 0);

// The topics a request depends on, in display order.
export function requestedTopics(family) {
  const topics = [];
  if (family?.alone) topics.push("PARTICIPANT_ALONE");
  if (childCount(family) > 0) topics.push("CHILDREN");
  if (family?.partner) topics.push("PARTNER");
  if ((family?.otherMembers ?? 0) > 0) topics.push("OTHER_MEMBERS");
  if (memberKinds(family) >= 2) topics.push("COMBINED_HOUSEHOLD");
  return [...topics, ...requestedSupports(family)];
}

// "full" | "partial" | "none": how much of a child age band a confirmed
// age range covers. A partly covered band (under 5 against ages 1 to 12)
// may or may not fit the child, so it is unconfirmed, not a "no".
export function bandCoverage(band, fact) {
  if (band.minAge >= fact.minAgeYears && band.maxAge <= fact.maxAgeYears) return "full";
  if (band.maxAge < fact.minAgeYears || band.minAge > fact.maxAgeYears) return "none";
  return "partial";
}

// "match" | "incompatible" | "unconfirmed" for one requested topic.
function topicOutcome(topic, fact, family) {
  if (fact.state === "NOT_AVAILABLE") return "incompatible";
  if (fact.state !== "AVAILABLE") return "unconfirmed";
  if (topic === "CHILDREN") {
    if (childCount(family) > fact.maxCount) return "incompatible";
    let partial = false;
    for (const band of CHILD_BANDS) {
      if ((family[band.key] ?? 0) === 0) continue;
      const coverage = bandCoverage(band, fact);
      if (coverage === "none") return "incompatible";
      if (coverage === "partial") partial = true;
    }
    if (partial) return "unconfirmed";
  }
  if (topic === "OTHER_MEMBERS" && family.otherMembers > fact.maxCount) return "incompatible";
  if (topic === "COMBINED_HOUSEHOLD" && memberCount(family) > fact.maxCount) return "incompatible";
  return "match";
}

// { excluded, unconfirmed: [topics] } for a listing's facts and a request.
// A confirmed incompatibility anywhere excludes the program outright.
export function familyOutcome(facts, family) {
  const unconfirmed = [];
  for (const topic of requestedTopics(family)) {
    const outcome = topicOutcome(topic, facts?.[topic] ?? UNKNOWN_FACT, family);
    if (outcome === "incompatible") return { excluded: true, unconfirmed: [] };
    if (outcome === "unconfirmed") unconfirmed.push(topic);
  }
  // A confirmed shared limit applies to any household with members, even a
  // single kind of member.
  const combined = facts?.COMBINED_HOUSEHOLD;
  if (combined?.state === "AVAILABLE" && memberCount(family) > combined.maxCount) return { excluded: true, unconfirmed: [] };
  return { excluded: false, unconfirmed };
}

// Reads one count field. Returns { count } (0 for blank) or { problem }.
export function parseHouseholdCount(input) {
  const text = typeof input === "string" ? input.trim() : "";
  if (text === "") return { count: 0 };
  if (!/^[0-9]+$/.test(text)) return { problem: "format" };
  const digits = text.replace(/^0+(?=[0-9])/, "");
  if (digits.length > String(MAX_HOUSEHOLD_COUNT).length || Number(digits) > MAX_HOUSEHOLD_COUNT) return { problem: "too-large" };
  return { count: Number(digits) };
}
