// Accessibility filters (PRD section 10, accessibility).
//
// Program side: typed, version-scoped facts (listing_accessibility_facts)
// about individual, specific features, never a broad claim:
// - getting in and around: step-free entry, ground-floor access, elevator
//   access;
// - bathroom features, each on its own: roll-in shower, shower seat, grab
//   bars, wide bathroom doorway;
// - communication accommodations, each on its own: written instructions,
//   large-print materials, sign language interpreter, text-based contact.
// No feature implies another (a ground-floor room says nothing about a
// step-free route or an elevator), and none says the whole program is
// accessible or suits any person or condition.
//
// Each fact is AVAILABLE, NOT_AVAILABLE (a confirmed "no"), CONDITIONAL
// (depends on stated conditions) or UNKNOWN (a missing row means the same).
// Every AVAILABLE or CONDITIONAL fact states its scope (where it applies, or
// that the extent is not specified); a note carries conditions. The scope and
// note are shown, never matched.
//
// Person side: each feature is a yes/no choice about a feature, never a
// diagnosis, disability or health question. Choices are temporary, in the POST
// body for one search and its return trips; never stored or sent to a program.
//
// Matching: every selected feature must be a confirmed AVAILABLE fact. A
// confirmed NOT_AVAILABLE always excludes, even when unconfirmed details are
// included. UNKNOWN and CONDITIONAL are left out unless the person explicitly
// includes unconfirmed accessibility details, and then they are marked with
// the features that remain unconfirmed.

export const ACCESS_STATES = Object.freeze(["UNKNOWN", "AVAILABLE", "NOT_AVAILABLE", "CONDITIONAL"]);

// `field` is the search form field; `label` the specific feature label on
// cards and profiles (also the checkbox label); `noun` completes "not
// confirmed for ..."; `summary` completes the applied summary; `remove` is the
// broadening choice that drops that one feature.
const def = (topic, group, field, label, noun) => Object.freeze({ topic, group, field, label, noun, remove: `Remove the ${label.toLowerCase()} requirement` });

export const ACCESS_GROUPS = Object.freeze([
  Object.freeze({ key: "movement", title: "Entry and movement" }),
  Object.freeze({ key: "bathroom", title: "Bathroom features" }),
  Object.freeze({ key: "communication", title: "Communication" }),
]);

export const ACCESS_TOPIC_DEFS = Object.freeze([
  def("STEP_FREE_ENTRY", "movement", "stepFree", "Step-free entry", "step-free entry"),
  def("GROUND_FLOOR_ACCESS", "movement", "groundFloor", "Ground-floor access", "ground-floor access"),
  def("ELEVATOR_ACCESS", "movement", "elevator", "Elevator access", "elevator access"),
  def("ROLL_IN_SHOWER", "bathroom", "rollInShower", "Roll-in shower", "a roll-in shower"),
  def("SHOWER_SEAT", "bathroom", "showerSeat", "Shower seat", "a shower seat"),
  def("GRAB_BARS", "bathroom", "grabBars", "Grab bars", "grab bars"),
  def("WIDE_BATHROOM_DOORWAY", "bathroom", "wideBathDoor", "Wide bathroom doorway", "a wide bathroom doorway"),
  def("WRITTEN_INSTRUCTIONS", "communication", "writtenInstructions", "Written instructions available", "written instructions"),
  def("LARGE_PRINT_MATERIALS", "communication", "largePrint", "Large-print materials available", "large-print materials"),
  def("SIGN_LANGUAGE_INTERPRETER", "communication", "signInterpreter", "Sign language interpreter available", "a sign language interpreter"),
  def("TEXT_BASED_CONTACT", "communication", "textContact", "Text-based contact available", "text-based contact"),
]);

export const ACCESS_TOPICS = Object.freeze(ACCESS_TOPIC_DEFS.map((d) => d.topic));
export const ACCESS_LABELS = Object.freeze(Object.fromEntries(ACCESS_TOPIC_DEFS.map((d) => [d.topic, d.label])));
export const ACCESS_NOUNS = Object.freeze(Object.fromEntries(ACCESS_TOPIC_DEFS.map((d) => [d.topic, d.noun])));
export const accessTopicsIn = (group) => Object.freeze(ACCESS_TOPIC_DEFS.filter((d) => d.group === group).map((d) => d.topic));

const UNKNOWN_FACT = Object.freeze({ state: "UNKNOWN", scope: null, note: null });
const hasText = (value) => typeof value === "string" && value.trim() !== "";
const trimmed = (value) => (hasText(value) ? value.trim() : null);

// One stored row to its public shape. A confirmed or conditional fact has to
// state its scope, and a conditional one its condition; without them it cannot
// be trusted, so it reads as unknown, never as a confirmed feature.
export function normalizeAccessFact(row) {
  if (!row || !ACCESS_TOPICS.includes(row.topic)) return UNKNOWN_FACT;
  const note = trimmed(row.note);
  if (row.state === "NOT_AVAILABLE") return Object.freeze({ state: "NOT_AVAILABLE", scope: null, note });
  const scope = trimmed(row.scope);
  if (row.state === "AVAILABLE" && scope !== null) return Object.freeze({ state: "AVAILABLE", scope, note });
  if (row.state === "CONDITIONAL" && scope !== null && note !== null) return Object.freeze({ state: "CONDITIONAL", scope, note });
  return UNKNOWN_FACT;
}

// Every feature, with a missing or unusable row as unknown.
export function accessibilityFrom(rows = []) {
  const facts = {};
  for (const topic of ACCESS_TOPICS) facts[topic] = UNKNOWN_FACT;
  for (const row of rows) if (row && ACCESS_TOPICS.includes(row.topic)) facts[row.topic] = normalizeAccessFact(row);
  return Object.freeze(facts);
}

// A request with nothing chosen.
export function noAccessRequest() {
  return Object.freeze(Object.fromEntries(ACCESS_TOPICS.map((topic) => [topic, false])));
}

export const requestedAccessTopics = (access) => ACCESS_TOPICS.filter((topic) => access?.[topic] === true);
export const hasAccessRequest = (access) => requestedAccessTopics(access).length > 0;

// { excluded, unconfirmed: [topics] } for a listing's facts and a request.
// Every selected feature must match. A confirmed incompatibility anywhere
// excludes the program outright, whatever else is unconfirmed.
export function accessOutcome(facts, access) {
  const unconfirmed = [];
  for (const topic of requestedAccessTopics(access)) {
    const state = (facts?.[topic] ?? UNKNOWN_FACT).state;
    if (state === "NOT_AVAILABLE") return { excluded: true, unconfirmed: [] };
    if (state !== "AVAILABLE") unconfirmed.push(topic);
  }
  return { excluded: false, unconfirmed };
}
