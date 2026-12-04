// Financial assistance filters (PRD section 10, financial assistance).
//
// Program side: typed, version-scoped facts (listing_aid_facts) about five
// independent options the reviewed listing may document:
// - HOUSING_COST_GRANT: a housing-cost grant or assistance;
// - PAYMENT_ARRANGEMENT: a payment arrangement (such as a payment plan);
// - INSURANCE_COUNSELING, INSURANCE_SUBSTANCE_USE_TREATMENT,
//   INSURANCE_MEDICAL_CARE: insurance that may cover one named service.
// The options never imply each other: a payment arrangement is not a grant, and
// insurance for counseling is not housing-cost assistance (insurance does not
// pay for housing in the reviewed listings). Insurance is per service, so
// coverage of one service says nothing about another.
//
// What a fact means: the reviewed listing documents the option. It does not
// guarantee individual funding or coverage, and it never changes the listing's
// housing cost, the weekly cost, or whether a weekly budget matches: a program
// over budget stays over budget however much aid is documented.
//
// Each fact is AVAILABLE (documented), NOT_AVAILABLE (a confirmed "no"),
// CONDITIONAL (depends on stated conditions) or UNKNOWN (a missing row means
// the same). Every AVAILABLE or CONDITIONAL fact states what the reviewed
// listing documents (for example, what the insurance may cover); a note carries
// conditions. The documentation and note are shown, never matched.
//
// Person side: each option is a yes/no choice, temporary, in the POST body for
// one search and its return trips; never stored or sent to a program.
//
// Matching: every selected option must be a confirmed AVAILABLE fact. A
// confirmed NOT_AVAILABLE always excludes, even when unconfirmed details are
// included. UNKNOWN and CONDITIONAL are left out unless the person explicitly
// includes unconfirmed financial assistance details, and then they are marked
// with the options that remain unconfirmed.

export const AID_STATES = Object.freeze(["UNKNOWN", "AVAILABLE", "NOT_AVAILABLE", "CONDITIONAL"]);

// `field` is the search form field; `label` the option label on cards and
// profiles (also the checkbox label); `noun` completes "not confirmed for ...";
// `remove` is the broadening choice that drops that one option.
const def = (topic, group, field, label, noun) => Object.freeze({ topic, group, field, label, noun, remove: `Remove the ${label.toLowerCase()} requirement` });

export const AID_GROUPS = Object.freeze([
  Object.freeze({ key: "housing", title: "Help with housing costs" }),
  Object.freeze({ key: "insurance", title: "Insurance for named services" }),
]);

export const AID_TOPIC_DEFS = Object.freeze([
  def("HOUSING_COST_GRANT", "housing", "aidGrant", "Housing-cost grant or assistance", "housing-cost assistance"),
  def("PAYMENT_ARRANGEMENT", "housing", "aidPaymentPlan", "Payment arrangement", "a payment arrangement"),
  def("INSURANCE_COUNSELING", "insurance", "aidCounseling", "Insurance for counseling", "insurance for counseling"),
  def("INSURANCE_SUBSTANCE_USE_TREATMENT", "insurance", "aidTreatment", "Insurance for substance use treatment", "insurance for substance use treatment"),
  def("INSURANCE_MEDICAL_CARE", "insurance", "aidMedical", "Insurance for medical care", "insurance for medical care"),
]);

export const AID_TOPICS = Object.freeze(AID_TOPIC_DEFS.map((d) => d.topic));
export const AID_LABELS = Object.freeze(Object.fromEntries(AID_TOPIC_DEFS.map((d) => [d.topic, d.label])));
export const AID_NOUNS = Object.freeze(Object.fromEntries(AID_TOPIC_DEFS.map((d) => [d.topic, d.noun])));
export const aidTopicsIn = (group) => Object.freeze(AID_TOPIC_DEFS.filter((d) => d.group === group).map((d) => d.topic));

const UNKNOWN_FACT = Object.freeze({ state: "UNKNOWN", documentation: null, note: null });
const hasText = (value) => typeof value === "string" && value.trim() !== "";
const trimmed = (value) => (hasText(value) ? value.trim() : null);

// One stored row to its public shape. A documented or conditional option has
// to say what the reviewed listing documents, and a conditional one its
// condition; without them it cannot be trusted, so it reads as unknown, never as
// a confirmed option.
export function normalizeAidFact(row) {
  if (!row || !AID_TOPICS.includes(row.topic)) return UNKNOWN_FACT;
  const note = trimmed(row.note);
  if (row.state === "NOT_AVAILABLE") return Object.freeze({ state: "NOT_AVAILABLE", documentation: null, note });
  const documentation = trimmed(row.documentation);
  if (row.state === "AVAILABLE" && documentation !== null) return Object.freeze({ state: "AVAILABLE", documentation, note });
  if (row.state === "CONDITIONAL" && documentation !== null && note !== null) return Object.freeze({ state: "CONDITIONAL", documentation, note });
  return UNKNOWN_FACT;
}

// Every option, with a missing or unusable row as unknown.
export function aidFrom(rows = []) {
  const facts = {};
  for (const topic of AID_TOPICS) facts[topic] = UNKNOWN_FACT;
  for (const row of rows) if (row && AID_TOPICS.includes(row.topic)) facts[row.topic] = normalizeAidFact(row);
  return Object.freeze(facts);
}

// A request with nothing chosen.
export function noAidRequest() {
  return Object.freeze(Object.fromEntries(AID_TOPICS.map((topic) => [topic, false])));
}

export const requestedAidTopics = (aid) => AID_TOPICS.filter((topic) => aid?.[topic] === true);
export const hasAidRequest = (aid) => requestedAidTopics(aid).length > 0;

// { excluded, unconfirmed: [topics] } for a listing's facts and a request.
// Every selected option must match. A confirmed incompatibility anywhere
// excludes the program outright, whatever else is unconfirmed.
export function aidOutcome(facts, aid) {
  const unconfirmed = [];
  for (const topic of requestedAidTopics(aid)) {
    const state = (facts?.[topic] ?? UNKNOWN_FACT).state;
    if (state === "NOT_AVAILABLE") return { excluded: true, unconfirmed: [] };
    if (state !== "AVAILABLE") unconfirmed.push(topic);
  }
  return { excluded: false, unconfirmed };
}
