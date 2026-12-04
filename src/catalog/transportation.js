// Transportation filters (PRD section 10, transportation).
//
// Program side: typed, version-scoped facts (listing_transport_facts) about
// four independent topics:
// - WORK_RIDES: rides to work.
// - APPOINTMENT_RIDES: rides to appointments.
// - TRANSIT_PASS: the program provides a public transit pass.
// - NEARBY_TRANSIT: public transit stops are near the program.
// Nearby transit alone establishes neither a transit pass nor a usable route
// to any destination, so the topics never imply each other.
//
// Each fact is AVAILABLE, NOT_AVAILABLE (a confirmed "no"), CONDITIONAL
// (depends on stated conditions, such as "by arrangement with staff") or
// UNKNOWN (a missing row means the same). Beside the state a fact may carry:
// - an optional charge for the ride or pass (rides and passes only), separate
//   from the weekly housing cost and never part of it. A charge can be
//   confirmed with an amount and basis, confirmed with the amount not yet
//   known, confirmed as none, or unknown. Unknown is never read as free;
// - the destinations served, as public or generalized text (never a
//   confidential address or coordinate);
// - a note with a restriction or condition.
// The charge, destinations and note are shown, never matched.
//
// Person side: each need is a yes/no choice, temporary, in the POST body for
// one search and its return trips; never stored or sent to a program.
//
// Matching: every selected need must be a confirmed AVAILABLE fact. A
// confirmed NOT_AVAILABLE always excludes, even when unconfirmed details are
// included. UNKNOWN and CONDITIONAL are left out unless the person explicitly
// includes unconfirmed transportation details, and then they are marked with
// what remains unconfirmed.

export const TRANSPORT_STATES = Object.freeze(["UNKNOWN", "AVAILABLE", "NOT_AVAILABLE", "CONDITIONAL"]);
export const CHARGE_STATES = Object.freeze(["UNKNOWN", "NONE", "CHARGED"]);
export const CHARGE_BASES = Object.freeze(["PER_RIDE", "PER_WEEK", "PER_MONTH"]);

// `field` is the search form field; `label` the row label on cards and
// profiles; `noun` completes "not confirmed for ..."; `choice` is the checkbox
// label; `summary` completes the applied summary; `remove` is the broadening
// choice that drops that one need; `charges` says whether a charge applies.
export const TRANSPORT_TOPIC_DEFS = Object.freeze([
  Object.freeze({ topic: "WORK_RIDES", field: "needWorkRides", label: "Rides to work", noun: "work rides", choice: "Rides to work", summary: "work rides", remove: "Remove the work rides requirement", charges: true }),
  Object.freeze({ topic: "APPOINTMENT_RIDES", field: "needAppointmentRides", label: "Rides to appointments", noun: "appointment rides", choice: "Rides to appointments", summary: "appointment rides", remove: "Remove the appointment rides requirement", charges: true }),
  Object.freeze({ topic: "TRANSIT_PASS", field: "needTransitPass", label: "Transit pass", noun: "a transit pass", choice: "A transit pass", summary: "a transit pass", remove: "Remove the transit pass requirement", charges: true }),
  Object.freeze({ topic: "NEARBY_TRANSIT", field: "needNearbyTransit", label: "Public transit nearby", noun: "nearby public transit", choice: "Public transit stops nearby", summary: "public transit nearby", remove: "Remove the nearby public transit requirement", charges: false }),
]);

export const TRANSPORT_TOPICS = Object.freeze(TRANSPORT_TOPIC_DEFS.map((def) => def.topic));
export const TRANSPORT_LABELS = Object.freeze(Object.fromEntries(TRANSPORT_TOPIC_DEFS.map((def) => [def.topic, def.label])));
export const TRANSPORT_NOUNS = Object.freeze(Object.fromEntries(TRANSPORT_TOPIC_DEFS.map((def) => [def.topic, def.noun])));
const CHARGING_TOPICS = new Set(TRANSPORT_TOPIC_DEFS.filter((def) => def.charges).map((def) => def.topic));

const UNKNOWN_CHARGE = Object.freeze({ state: "UNKNOWN", cents: null, basis: null });
const UNKNOWN_FACT = Object.freeze({ state: "UNKNOWN", charge: UNKNOWN_CHARGE, destinations: null, note: null });
const hasText = (value) => typeof value === "string" && value.trim() !== "";
const trimmed = (value) => (hasText(value) ? value.trim() : null);

// A stored charge to its public shape. Only the combinations the database
// allows are trusted; anything else is an unknown charge, never a free one.
function normalizeCharge(row) {
  if (!CHARGING_TOPICS.has(row.topic) || (row.state !== "AVAILABLE" && row.state !== "CONDITIONAL")) return UNKNOWN_CHARGE;
  if (row.chargeState === "NONE" && row.chargeCents == null && row.chargeBasis == null) return Object.freeze({ state: "NONE", cents: null, basis: null });
  if (row.chargeState === "CHARGED") {
    if (row.chargeCents == null && row.chargeBasis == null) return Object.freeze({ state: "CHARGED", cents: null, basis: null });
    if (Number.isSafeInteger(row.chargeCents) && row.chargeCents >= 1 && CHARGE_BASES.includes(row.chargeBasis)) return Object.freeze({ state: "CHARGED", cents: row.chargeCents, basis: row.chargeBasis });
  }
  return UNKNOWN_CHARGE;
}

// One stored row to its public shape. A conditional fact needs the note that
// explains its condition, so one without it cannot be trusted and reads as
// unknown, never as a confirmed answer.
export function normalizeTransportFact(row) {
  if (!row || !TRANSPORT_TOPICS.includes(row.topic)) return UNKNOWN_FACT;
  const note = trimmed(row.note);
  if (row.state === "NOT_AVAILABLE") return Object.freeze({ state: "NOT_AVAILABLE", charge: UNKNOWN_CHARGE, destinations: null, note });
  const shown = row.state === "AVAILABLE" || (row.state === "CONDITIONAL" && note !== null);
  if (!shown) return UNKNOWN_FACT;
  return Object.freeze({ state: row.state, charge: normalizeCharge(row), destinations: trimmed(row.destinations), note });
}

// Every topic, with a missing or unusable row as unknown.
export function transportFrom(rows = []) {
  const facts = {};
  for (const topic of TRANSPORT_TOPICS) facts[topic] = UNKNOWN_FACT;
  for (const row of rows) if (row && TRANSPORT_TOPICS.includes(row.topic)) facts[row.topic] = normalizeTransportFact(row);
  return Object.freeze(facts);
}

// A request with nothing chosen.
export function noTransportRequest() {
  return Object.freeze(Object.fromEntries(TRANSPORT_TOPICS.map((topic) => [topic, false])));
}

export const requestedTransportTopics = (transport) => TRANSPORT_TOPICS.filter((topic) => transport?.[topic] === true);
export const hasTransportRequest = (transport) => requestedTransportTopics(transport).length > 0;

// "match" | "incompatible" | "unconfirmed" for one requested topic.
function topicOutcome(fact) {
  if (fact.state === "AVAILABLE") return "match";
  if (fact.state === "NOT_AVAILABLE") return "incompatible";
  return "unconfirmed";
}

// { excluded, unconfirmed: [topics] } for a listing's facts and a request.
// Every selected need must match. A confirmed incompatibility anywhere
// excludes the program outright, whatever else is unconfirmed.
export function transportOutcome(facts, transport) {
  const unconfirmed = [];
  for (const topic of requestedTransportTopics(transport)) {
    const outcome = topicOutcome(facts?.[topic] ?? UNKNOWN_FACT);
    if (outcome === "incompatible") return { excluded: true, unconfirmed: [] };
    if (outcome === "unconfirmed") unconfirmed.push(topic);
  }
  return { excluded: false, unconfirmed };
}
