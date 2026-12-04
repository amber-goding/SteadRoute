// Employment filters (PRD section 10, employment).
//
// Program side: typed, version-scoped facts (listing_employment_facts) about
// whether a job is needed before entry, which work shifts residents may work,
// and which employment services are offered. When work may begin after
// arrival is a different rule, the Work waiting period (waits.js); nothing
// here replaces or depends on it.
//
// Topics and what AVAILABLE means (every topic reads the same way: AVAILABLE
// meets a need, NOT_AVAILABLE confirms the program cannot):
// - ENTRY_WITHOUT_JOB: a resident may enter without a job. NOT_AVAILABLE
//   means a job is required before entry.
// - SHIFT_EVENING, SHIFT_OVERNIGHT, SHIFT_WEEKEND, SHIFT_VARIABLE: residents
//   may work that kind of shift.
// - EMPLOYMENT_ASSISTANCE: help finding work (for example referrals).
// - JOB_TRAINING: job or skills training. Assistance and training are
//   separate: one does not imply the other.
// NOT_AVAILABLE is a confirmed "no". CONDITIONAL depends on stated conditions
// or exceptions (Desert Crossing: overnight shifts need staff approval).
// UNKNOWN (or a missing row) is not confirmed. A note shows a condition or an
// exception beside the fact; notes are shown, never matched.
//
// Person side: temporary search preferences. Each is a yes/no choice; nothing
// is typed, so there is nothing to validate beyond the checkboxes. They live
// in the POST body for one search and its return trips, and are never stored
// or sent to a program.
//
// Matching: every selected need must be a confirmed AVAILABLE fact. A
// confirmed NOT_AVAILABLE always excludes the program, even when unconfirmed
// details are included. UNKNOWN and CONDITIONAL are left out unless the
// person explicitly includes unconfirmed employment details, and then they
// are marked with what remains unconfirmed.

export const EMPLOYMENT_STATES = Object.freeze(["UNKNOWN", "AVAILABLE", "NOT_AVAILABLE", "CONDITIONAL"]);

// Every topic in display order. `field` is the search form field; `label` is
// the row label on cards and profiles; `noun` completes "not confirmed for
// ..."; `choice` is the checkbox label; `summary` completes the applied
// summary; `remove` is the broadening choice that drops that one need.
export const EMPLOYMENT_TOPIC_DEFS = Object.freeze([
  Object.freeze({ topic: "ENTRY_WITHOUT_JOB", group: "entry", field: "entryNoJob", label: "Job required before entry", noun: "entry without a job", choice: "Enter without a job", summary: "entry without a job", remove: "Remove the requirement to enter without a job" }),
  Object.freeze({ topic: "SHIFT_EVENING", group: "shift", field: "shiftEvening", label: "Evening shifts", noun: "evening shifts", choice: "Evening shifts", summary: "evening shifts", remove: "Remove the evening shifts requirement" }),
  Object.freeze({ topic: "SHIFT_OVERNIGHT", group: "shift", field: "shiftOvernight", label: "Overnight shifts", noun: "overnight shifts", choice: "Overnight shifts", summary: "overnight shifts", remove: "Remove the overnight shifts requirement" }),
  Object.freeze({ topic: "SHIFT_WEEKEND", group: "shift", field: "shiftWeekend", label: "Weekend shifts", noun: "weekend shifts", choice: "Weekend shifts", summary: "weekend shifts", remove: "Remove the weekend shifts requirement" }),
  Object.freeze({ topic: "SHIFT_VARIABLE", group: "shift", field: "shiftVariable", label: "Variable shifts", noun: "variable shifts", choice: "Variable or changing shifts", summary: "variable shifts", remove: "Remove the variable shifts requirement" }),
  Object.freeze({ topic: "EMPLOYMENT_ASSISTANCE", group: "support", field: "needEmploymentAssistance", label: "Employment assistance", noun: "employment assistance", choice: "Employment assistance", summary: "employment assistance", remove: "Remove the employment assistance requirement" }),
  Object.freeze({ topic: "JOB_TRAINING", group: "support", field: "needJobTraining", label: "Job training", noun: "job training", choice: "Job training", summary: "job training", remove: "Remove the job training requirement" }),
]);

export const EMPLOYMENT_TOPICS = Object.freeze(EMPLOYMENT_TOPIC_DEFS.map((def) => def.topic));
export const ENTRY_DEF = EMPLOYMENT_TOPIC_DEFS.find((def) => def.group === "entry");
export const SHIFT_DEFS = Object.freeze(EMPLOYMENT_TOPIC_DEFS.filter((def) => def.group === "shift"));
export const SUPPORT_DEFS = Object.freeze(EMPLOYMENT_TOPIC_DEFS.filter((def) => def.group === "support"));
export const SHIFT_TOPICS = Object.freeze(SHIFT_DEFS.map((def) => def.topic));
export const SUPPORT_TOPICS = Object.freeze(SUPPORT_DEFS.map((def) => def.topic));

export const EMPLOYMENT_LABELS = Object.freeze(Object.fromEntries(EMPLOYMENT_TOPIC_DEFS.map((def) => [def.topic, def.label])));
export const EMPLOYMENT_NOUNS = Object.freeze(Object.fromEntries(EMPLOYMENT_TOPIC_DEFS.map((def) => [def.topic, def.noun])));

const UNKNOWN_FACT = Object.freeze({ state: "UNKNOWN", note: null });
const hasText = (value) => typeof value === "string" && value.trim() !== "";

// One stored row to its public shape. A conditional fact needs the note that
// explains its condition, so one without it cannot be trusted and reads as
// unknown, never as a confirmed answer.
export function normalizeEmploymentFact(row) {
  if (!row || !EMPLOYMENT_TOPICS.includes(row.topic)) return UNKNOWN_FACT;
  const note = hasText(row.note) ? row.note.trim() : null;
  if (row.state === "AVAILABLE" || row.state === "NOT_AVAILABLE") return Object.freeze({ state: row.state, note });
  if (row.state === "CONDITIONAL" && note !== null) return Object.freeze({ state: "CONDITIONAL", note });
  return UNKNOWN_FACT;
}

// Every topic, with a missing or unusable row as unknown.
export function employmentFrom(rows = []) {
  const facts = {};
  for (const topic of EMPLOYMENT_TOPICS) facts[topic] = UNKNOWN_FACT;
  for (const row of rows) if (row && EMPLOYMENT_TOPICS.includes(row.topic)) facts[row.topic] = normalizeEmploymentFact(row);
  return Object.freeze(facts);
}

// A request with nothing chosen.
export function noEmploymentRequest() {
  return Object.freeze(Object.fromEntries(EMPLOYMENT_TOPICS.map((topic) => [topic, false])));
}

export const requestedEmploymentTopics = (employment) => EMPLOYMENT_TOPICS.filter((topic) => employment?.[topic] === true);
export const hasEmploymentRequest = (employment) => requestedEmploymentTopics(employment).length > 0;

// "match" | "incompatible" | "unconfirmed" for one requested topic.
function topicOutcome(fact) {
  if (fact.state === "AVAILABLE") return "match";
  if (fact.state === "NOT_AVAILABLE") return "incompatible";
  return "unconfirmed";
}

// { excluded, unconfirmed: [topics] } for a listing's facts and a request.
// Every selected need must match. A confirmed incompatibility anywhere
// excludes the program outright, whatever else is unconfirmed.
export function employmentOutcome(facts, employment) {
  const unconfirmed = [];
  for (const topic of requestedEmploymentTopics(employment)) {
    const outcome = topicOutcome(facts?.[topic] ?? UNKNOWN_FACT);
    if (outcome === "incompatible") return { excluded: true, unconfirmed: [] };
    if (outcome === "unconfirmed") unconfirmed.push(topic);
  }
  return { excluded: false, unconfirmed };
}
