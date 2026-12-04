// Public housing search (PRD section 10, first slice): city/ZIP + radius and
// maximum weekly cost over published Arizona listings.
//
// Rules enforced here, whichever catalog source supplied the listings:
// - only PUBLISHED listings in Arizona are searchable, and only before day 60
//   after their last valid confirmation (PRD section 9), checked against the
//   `now` supplied for the request;
// - distance is approximate straight-line distance from the selected
//   reference point; a listing without public coordinates cannot satisfy a
//   radius;
// - the budget compares the converted mandatory recurring cost (upper bound
//   of a range); unknown or conditional costs cannot satisfy it unless the
//   person explicitly chose to include them, and those results are marked;
// - the automatic order is nearest first with a destination, otherwise
//   program name. A person can instead choose program name, weekly cost (low
//   to high) or most recently reviewed, and that choice stays when a
//   destination is added or removed; nearest first is offered only with a
//   destination. Unknown costs or review dates sort after known ones. Equal
//   values break by program name, then program-location ID;
// - each chosen waiting period (work, personal outings, visitors, phone use)
//   is an inclusive maximum in days, matched only against a confirmed typed
//   wait; unknown, conditional or indefinite waits are left out unless the
//   person explicitly includes them, and then they are marked;
// - "accepting applications only" matches that intake status alone, and
//   says nothing about vacancies;
// - employment needs (entry without a job, work shifts, assistance, training)
//   all have to match confirmed typed facts; a confirmed "no" always excludes,
//   and unknown or conditional facts need explicit inclusion and are marked.
//   When work may start is the separate Work waiting period;
// - transportation needs (work rides, appointment rides, a transit pass,
//   nearby public transit) are independent and all have to match confirmed
//   typed facts, with the same rules as employment. Optional transport
//   charges are shown beside the fact and never change the weekly cost or the
//   budget match;
// - accessibility features (step-free entry, ground-floor access, elevator
//   access, individual bathroom features, communication accommodations) are
//   individual yes/no choices about features, never diagnoses. Each selected
//   feature must match a confirmed typed fact, with the same rules as
//   employment and transportation; scope and conditions are shown, not matched;
// - financial assistance options (a housing-cost grant, a payment arrangement,
//   and insurance for named services) are independent yes/no choices, each
//   needing confirmed information in the reviewed listing, with the same rules
//   as the other typed groups. A documented option never guarantees funding or
//   coverage and never changes the listed housing cost or the budget match;
// - nothing is relaxed silently: broadening is offered as explicit choices.

import { canonicalPlaceInput } from "./reference-points.js";
import { WAIT_ACTIVITIES, MAX_WAIT_DAYS, UNKNOWN_WAIT, parseWaitDays, waitOutcome, noWaitLimits, appliedWaitActivities } from "./waits.js";
import { distanceMiles, hasCoordinates } from "./geo.js";
import { recurringCostSummary, upfrontCostSummary, budgetOutcome, comparableWeeklyCents } from "./costs.js";
import { isFresh, reviewDate } from "./freshness.js";
import { EMPLOYMENT_TOPIC_DEFS, noEmploymentRequest, hasEmploymentRequest, employmentOutcome } from "./employment.js";
import { AID_TOPIC_DEFS, noAidRequest, hasAidRequest, aidOutcome } from "./aid.js";
import { ACCESS_TOPIC_DEFS, noAccessRequest, hasAccessRequest, accessOutcome } from "./accessibility.js";
import { TRANSPORT_TOPIC_DEFS, noTransportRequest, hasTransportRequest, transportOutcome } from "./transportation.js";
import { CHILD_BANDS, SUPPORT_CHOICES, FAMILY_NOUNS, MAX_HOUSEHOLD_COUNT, parseHouseholdCount, familyOutcome, hasFamilyRequest, hasHousehold, requestedSupports, noFamilyRequest } from "./family.js";

export const RADIUS_OPTIONS = Object.freeze([5, 10, 25, 50]);
export const DEFAULT_RADIUS = 10;
export const MAX_PLACE_LENGTH = 80;
export const MAX_WEEKLY_CENTS = 1_000_000; // $10,000 a week
// The hidden applied-search field. The longest valid applied search (every
// filter at its largest value, with an 80-character place fully percent-
// encoded) is well under this; a test computes it.
export const MAX_APPLIED_LENGTH = 1800;

export const SORT_LABELS = Object.freeze({
  nearest: "Nearest first",
  name: "Program name (A to Z)",
  cost: "Weekly cost (low to high)",
  reviewed: "Most recently reviewed",
});

// The automatic order, labeled as automatic wherever it appears, so it is
// never mistaken for the explicit program-name choice.
export const AUTOMATIC_SORT_LABELS = Object.freeze({
  nearest: "Nearest first (automatic)",
  name: "Program name, A to Z (automatic)",
});

// Orders a person can choose. An empty choice is the automatic order
// (nearest first with a destination, otherwise program name), which follows
// the destination as it is added or removed. An explicit choice, including
// program name, stays as chosen. Nearest first is never a stored choice: it
// exists only as the automatic order with a destination.
export const SORT_CHOICES = Object.freeze(["name", "cost", "reviewed"]);

export const defaultSort = (place) => (place ? "nearest" : "name");

// The order a search actually uses.
export function effectiveSort(criteria) {
  return criteria?.sortChoice ?? defaultSort(criteria?.place ?? null);
}

// Options for the sort control, given whether the form has a destination.
// The first option (value "") is the automatic order, labeled for that form.
// Program name (A to Z) is always offered separately as an explicit choice.
export function sortOptionsFor(hasDestination) {
  return [
    { value: "", label: hasDestination ? AUTOMATIC_SORT_LABELS.nearest : AUTOMATIC_SORT_LABELS.name },
    ...SORT_CHOICES.map((value) => ({ value, label: SORT_LABELS[value] })),
  ];
}

const first = (value) => (Array.isArray(value) ? value[0] : value);
const text = (value) => {
  const v = first(value);
  return typeof v === "string" ? v : "";
};
const isChecked = (value) => ["1", "on", "true", "yes"].includes(text(value).trim().toLowerCase());

// Dollars with an optional leading "$", optional cents (one or two digits),
// and commas only as thousands separators between groups of three digits.
// Spaces inside the number and misplaced commas ("20,00", "2 00") are
// rejected rather than stripped, so a typo never becomes a different budget.
const DOLLARS = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

export function parseDollarsToCents(input) {
  const match = DOLLARS.exec(input.trim());
  if (!match) return null;
  const digits = match[1].replaceAll(",", "");
  if (digits.length > 7) return null;
  return Number(digits) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export function centsToDollarsInput(cents) {
  const dollars = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(dollars) : `${dollars}.${String(rest).padStart(2, "0")}`;
}

const listWords = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

function placeMessage(problem, index) {
  const where = index.isDemo ? "the demonstration reference points" : "our Arizona place list";
  switch (problem) {
    case "zip-outside-arizona":
      return "SteadRoute searches Arizona only. Enter an Arizona city or ZIP code.";
    case "zip-not-listed":
      return `That ZIP code isn't one of ${where} yet. Try ${listWords(index.zipCodes.slice(0, 4))}.`;
    default:
      return `We couldn't find that city among ${where}. Check the spelling, try ${listWords(index.cityNames.slice(0, 3))}, or enter a 5-digit ZIP code.`;
  }
}

// Validates submitted search fields. Returns the values to show in the form
// (exactly as entered), the normalized criteria (null when anything is
// invalid, so a partly valid search is never applied), and field errors.
export function readSearchForm(query, placeIndex) {
  const raw = {
    place: text(query.place).trim(),
    radius: text(query.radius).trim(),
    maxWeekly: text(query.maxWeekly).trim(),
    unknownCost: isChecked(query.unknownCost),
    waits: Object.fromEntries(WAIT_ACTIVITIES.map(({ field }) => [field, text(query[field]).trim()])),
    waitUnknown: isChecked(query.waitUnknown),
    accepting: isChecked(query.accepting),
    alone: isChecked(query.householdAlone),
    partner: isChecked(query.partner),
    counts: Object.fromEntries([...CHILD_BANDS.map(({ field }) => field), "otherMembers"].map((field) => [field, text(query[field]).trim()])),
    supports: Object.fromEntries(SUPPORT_CHOICES.map(({ field }) => [field, isChecked(query[field])])),
    familyUnknown: isChecked(query.familyUnknown),
    employment: Object.fromEntries(EMPLOYMENT_TOPIC_DEFS.map(({ topic, field }) => [topic, isChecked(query[field])])),
    employmentUnknown: isChecked(query.employmentUnknown),
    transport: Object.fromEntries(TRANSPORT_TOPIC_DEFS.map(({ topic, field }) => [topic, isChecked(query[field])])),
    transportUnknown: isChecked(query.transportUnknown),
    accessibility: Object.fromEntries(ACCESS_TOPIC_DEFS.map(({ topic, field }) => [topic, isChecked(query[field])])),
    accessibilityUnknown: isChecked(query.accessibilityUnknown),
    aid: Object.fromEntries(AID_TOPIC_DEFS.map(({ topic, field }) => [topic, isChecked(query[field])])),
    aidUnknown: isChecked(query.aidUnknown),
    sort: text(query.sort).trim(),
  };
  const errors = [];

  let place = null;
  if (raw.place.length > MAX_PLACE_LENGTH) {
    errors.push({ field: "place", message: `Enter a city or ZIP code of ${MAX_PLACE_LENGTH} characters or fewer.` });
  } else if (raw.place !== "") {
    const found = placeIndex.lookup(raw.place);
    if (found.point) place = found.point;
    else errors.push({ field: "place", message: placeMessage(found.problem, placeIndex) });
  }

  let radius = DEFAULT_RADIUS;
  if (raw.radius !== "") {
    const value = Number(raw.radius);
    if (/^\d+$/.test(raw.radius) && RADIUS_OPTIONS.includes(value)) radius = value;
    else errors.push({ field: "radius", message: `Choose a distance of ${listWords(RADIUS_OPTIONS.map((r) => `${r}`))} miles.` });
  }

  let maxWeeklyCents = null;
  if (raw.maxWeekly !== "") {
    const cents = parseDollarsToCents(raw.maxWeekly);
    if (cents === null) errors.push({ field: "maxWeekly", message: "Enter a weekly amount in dollars, such as 200, 175.50 or 1,200, with commas only between thousands, or leave it empty for any budget." });
    else if (cents > MAX_WEEKLY_CENTS) errors.push({ field: "maxWeekly", message: "Enter a weekly amount of $10,000 or less." });
    else maxWeeklyCents = cents;
  }

  // Each wait is the person's own maximum in whole days (0 = immediately),
  // or blank for any wait.
  const maxWaitDays = noWaitLimits();
  for (const { activity, field, noun } of WAIT_ACTIVITIES) {
    const parsed = parseWaitDays(raw.waits[field]);
    if (parsed.problem === "too-large") errors.push({ field, message: `Enter ${MAX_WAIT_DAYS.toLocaleString("en-US")} days or fewer for ${noun}, or leave it blank for any wait.` });
    else if (parsed.problem) errors.push({ field, message: `Enter the most days you would wait for ${noun} as a whole number, such as 0, 10 or 30, or leave it blank for any wait.` });
    else maxWaitDays[activity] = parsed.days;
  }
  const anyWait = Object.values(maxWaitDays).some((days) => days !== null);

  // Household: counts and age bands only (never names or birth dates), each
  // a whole number from 0 up to the database integer limit; blank is 0.
  const counts = {};
  const countErrors = [];
  for (const { field, noun } of [...CHILD_BANDS, { field: "otherMembers", noun: "other household members" }]) {
    const parsed = parseHouseholdCount(raw.counts[field]);
    if (parsed.problem === "too-large") countErrors.push({ field, message: `Enter ${MAX_HOUSEHOLD_COUNT.toLocaleString("en-US")} or fewer ${noun}, or leave it blank.` });
    else if (parsed.problem) countErrors.push({ field, message: `Enter how many ${noun} as a whole number, such as 0, 1 or 2, or leave it blank.` });
    else counts[field] = parsed.count;
  }
  const family = Object.freeze({
    alone: raw.alone,
    ...Object.fromEntries(CHILD_BANDS.map(({ key, field }) => [key, counts[field] ?? 0])),
    partner: raw.partner,
    otherMembers: counts.otherMembers ?? 0,
    ...Object.fromEntries(SUPPORT_CHOICES.map(({ topic, field }) => [topic, raw.supports[field]])),
  });
  // "Just me" cannot be combined with anyone else. Errors follow the form's
  // order: Just me, then the counts.
  if (raw.alone && (raw.partner || Object.values(counts).some((count) => count > 0))) {
    errors.push({ field: "householdAlone", message: "Choose Just me, or enter the people who would live with you, but not both." });
  }
  errors.push(...countErrors);

  let sortChoice = null;
  if (raw.sort !== "") {
    if (SORT_CHOICES.includes(raw.sort)) sortChoice = raw.sort;
    else errors.push({ field: "sort", message: "Choose a sort order from the list." });
  }

  const values = {
    place: raw.place,
    radius: String(errors.some((e) => e.field === "radius") ? DEFAULT_RADIUS : radius),
    maxWeekly: raw.maxWeekly,
    unknownCost: raw.unknownCost,
    // Waits keep exactly what was typed (surrounding spaces aside), valid or not.
    ...Object.fromEntries(WAIT_ACTIVITIES.map(({ field }) => [field, raw.waits[field]])),
    waitUnknown: raw.waitUnknown,
    accepting: raw.accepting,
    householdAlone: raw.alone,
    partner: raw.partner,
    // Counts keep exactly what was typed (surrounding spaces aside), valid or not.
    ...raw.counts,
    ...raw.supports,
    familyUnknown: raw.familyUnknown,
    ...Object.fromEntries(EMPLOYMENT_TOPIC_DEFS.map(({ topic, field }) => [field, raw.employment[topic]])),
    employmentUnknown: raw.employmentUnknown,
    ...Object.fromEntries(TRANSPORT_TOPIC_DEFS.map(({ topic, field }) => [field, raw.transport[topic]])),
    transportUnknown: raw.transportUnknown,
    ...Object.fromEntries(ACCESS_TOPIC_DEFS.map(({ topic, field }) => [field, raw.accessibility[topic]])),
    accessibilityUnknown: raw.accessibilityUnknown,
    ...Object.fromEntries(AID_TOPIC_DEFS.map(({ topic, field }) => [field, raw.aid[topic]])),
    aidUnknown: raw.aidUnknown,
    sort: errors.some((e) => e.field === "sort") ? "" : raw.sort,
  };

  if (errors.length > 0) return { values, criteria: null, errors };

  // Employment needs are plain yes/no choices, so there is nothing to reject.
  const employment = Object.freeze({ ...noEmploymentRequest(), ...raw.employment });
  const transport = Object.freeze({ ...noTransportRequest(), ...raw.transport });
  const accessibility = Object.freeze({ ...noAccessRequest(), ...raw.accessibility });
  const aid = Object.freeze({ ...noAidRequest(), ...raw.aid });

  const criteria = Object.freeze({
    place,
    placeInput: place ? canonicalPlaceInput(place) : null,
    radiusMiles: place ? radius : null,
    maxWeeklyCents,
    includeUnknownCost: maxWeeklyCents !== null && raw.unknownCost,
    maxWaitDays: Object.freeze(maxWaitDays),
    includeUnknownWaits: anyWait && raw.waitUnknown,
    acceptingOnly: raw.accepting,
    family,
    includeUnknownFamily: hasFamilyRequest(family) && raw.familyUnknown,
    employment,
    includeUnknownEmployment: hasEmploymentRequest(employment) && raw.employmentUnknown,
    transport,
    includeUnknownTransport: hasTransportRequest(transport) && raw.transportUnknown,
    accessibility,
    includeUnknownAccessibility: hasAccessRequest(accessibility) && raw.accessibilityUnknown,
    aid,
    includeUnknownAid: hasAidRequest(aid) && raw.aidUnknown,
    sortChoice,
  });
  // After a successful search the form shows the applied criteria.
  return { values: formValuesFor(criteria), criteria, errors };
}

export function formValuesFor(criteria) {
  return {
    place: criteria?.placeInput ?? "",
    radius: String(criteria?.radiusMiles ?? DEFAULT_RADIUS),
    maxWeekly: criteria?.maxWeeklyCents != null ? centsToDollarsInput(criteria.maxWeeklyCents) : "",
    unknownCost: criteria?.includeUnknownCost === true,
    ...Object.fromEntries(WAIT_ACTIVITIES.map(({ activity, field }) => [field, Number.isSafeInteger(criteria?.maxWaitDays?.[activity]) ? String(criteria.maxWaitDays[activity]) : ""])),
    waitUnknown: criteria?.includeUnknownWaits === true,
    accepting: criteria?.acceptingOnly === true,
    householdAlone: criteria?.family?.alone === true,
    partner: criteria?.family?.partner === true,
    ...Object.fromEntries(CHILD_BANDS.map(({ key, field }) => [field, criteria?.family?.[key] > 0 ? String(criteria.family[key]) : ""])),
    otherMembers: criteria?.family?.otherMembers > 0 ? String(criteria.family.otherMembers) : "",
    ...Object.fromEntries(SUPPORT_CHOICES.map(({ topic, field }) => [field, criteria?.family?.[topic] === true])),
    familyUnknown: criteria?.includeUnknownFamily === true,
    ...Object.fromEntries(EMPLOYMENT_TOPIC_DEFS.map(({ topic, field }) => [field, criteria?.employment?.[topic] === true])),
    employmentUnknown: criteria?.includeUnknownEmployment === true,
    ...Object.fromEntries(TRANSPORT_TOPIC_DEFS.map(({ topic, field }) => [field, criteria?.transport?.[topic] === true])),
    transportUnknown: criteria?.includeUnknownTransport === true,
    ...Object.fromEntries(ACCESS_TOPIC_DEFS.map(({ topic, field }) => [field, criteria?.accessibility?.[topic] === true])),
    accessibilityUnknown: criteria?.includeUnknownAccessibility === true,
    ...Object.fromEntries(AID_TOPIC_DEFS.map(({ topic, field }) => [field, criteria?.aid?.[topic] === true])),
    aidUnknown: criteria?.includeUnknownAid === true,
    sort: criteria?.sortChoice ?? "",
  };
}

// Form fields for applied criteria, as [name, value] pairs. Criteria travel
// only in POST bodies (hidden fields), never in URLs, because a destination
// or budget left in a shared device's browser history could reveal plans.
export function formFields(criteria) {
  const fields = [];
  if (criteria.place) {
    fields.push(["place", criteria.placeInput], ["radius", String(criteria.radiusMiles)]);
  }
  if (criteria.maxWeeklyCents !== null) {
    fields.push(["maxWeekly", centsToDollarsInput(criteria.maxWeeklyCents)]);
    if (criteria.includeUnknownCost) fields.push(["unknownCost", "1"]);
  }
  const waits = appliedWaitActivities(criteria);
  for (const { activity, field } of waits) fields.push([field, String(criteria.maxWaitDays[activity])]);
  if (waits.length > 0 && criteria.includeUnknownWaits) fields.push(["waitUnknown", "1"]);
  if (criteria.acceptingOnly) fields.push(["accepting", "1"]);
  const family = criteria.family;
  if (family) {
    if (family.alone) fields.push(["householdAlone", "1"]);
    for (const { key, field } of CHILD_BANDS) if (family[key] > 0) fields.push([field, String(family[key])]);
    if (family.partner) fields.push(["partner", "1"]);
    if (family.otherMembers > 0) fields.push(["otherMembers", String(family.otherMembers)]);
    for (const { topic, field } of SUPPORT_CHOICES) if (family[topic]) fields.push([field, "1"]);
    if (hasFamilyRequest(family) && criteria.includeUnknownFamily) fields.push(["familyUnknown", "1"]);
  }
  const employment = criteria.employment;
  if (hasEmploymentRequest(employment)) {
    for (const { topic, field } of EMPLOYMENT_TOPIC_DEFS) if (employment[topic]) fields.push([field, "1"]);
    if (criteria.includeUnknownEmployment) fields.push(["employmentUnknown", "1"]);
  }
  const transport = criteria.transport;
  if (hasTransportRequest(transport)) {
    for (const { topic, field } of TRANSPORT_TOPIC_DEFS) if (transport[topic]) fields.push([field, "1"]);
    if (criteria.includeUnknownTransport) fields.push(["transportUnknown", "1"]);
  }
  const accessibility = criteria.accessibility;
  if (hasAccessRequest(accessibility)) {
    for (const { topic, field } of ACCESS_TOPIC_DEFS) if (accessibility[topic]) fields.push([field, "1"]);
    if (criteria.includeUnknownAccessibility) fields.push(["accessibilityUnknown", "1"]);
  }
  const aid = criteria.aid;
  if (hasAidRequest(aid)) {
    for (const { topic, field } of AID_TOPIC_DEFS) if (aid[topic]) fields.push([field, "1"]);
    if (criteria.includeUnknownAid) fields.push(["aidUnknown", "1"]);
  }
  if (criteria.sortChoice) fields.push(["sort", criteria.sortChoice]);
  return fields;
}

// The applied criteria serialized into one hidden "applied" form field, so a
// failed submission, Cancel changes, a program profile and Back to results
// can return to them.
export function toQueryString(criteria) {
  return new URLSearchParams(formFields(criteria)).toString();
}

// Reads a hidden "applied" field. Absent (or not text) means no search has
// been applied; an empty value is an applied search with no criteria (all of
// Arizona, default order). It is untrusted input and goes through exactly
// the same validation as the visible fields: anything malformed or too long
// counts as no previous search.
export function parseAppliedCriteria(value, placeIndex) {
  const raw = typeof value === "string" ? value : Array.isArray(value) && typeof value[0] === "string" ? value[0] : null;
  if (raw === null || raw.length > MAX_APPLIED_LENGTH) return null;
  const params = new URLSearchParams(raw);
  const parsed = readSearchForm(
    {
      place: params.get("place") ?? "",
      radius: params.get("radius") ?? "",
      maxWeekly: params.get("maxWeekly") ?? "",
      unknownCost: params.get("unknownCost") ?? "",
      ...Object.fromEntries(WAIT_ACTIVITIES.map(({ field }) => [field, params.get(field) ?? ""])),
      waitUnknown: params.get("waitUnknown") ?? "",
      accepting: params.get("accepting") ?? "",
      ...Object.fromEntries(["householdAlone", "partner", ...CHILD_BANDS.map(({ field }) => field), "otherMembers", ...SUPPORT_CHOICES.map(({ field }) => field), "familyUnknown", ...EMPLOYMENT_TOPIC_DEFS.map(({ field }) => field), "employmentUnknown", ...TRANSPORT_TOPIC_DEFS.map(({ field }) => field), "transportUnknown", ...ACCESS_TOPIC_DEFS.map(({ field }) => field), "accessibilityUnknown", ...AID_TOPIC_DEFS.map(({ field }) => field), "aidUnknown"].map((field) => [field, params.get(field) ?? ""])),
      sort: params.get("sort") ?? "",
    },
    placeIndex,
  );
  return parsed.errors.length === 0 ? parsed.criteria : null;
}

export function isSearchable(listing, now) {
  return listing?.status === "PUBLISHED" && listing?.state === "AZ" && isFresh(listing, now);
}

function evaluate(listing, criteria) {
  let miles = null;
  if (criteria.place) {
    if (!hasCoordinates(listing)) return null; // unknown distance cannot satisfy a radius
    miles = distanceMiles(criteria.place, listing);
    if (miles > criteria.radiusMiles) return null;
  }
  const cost = recurringCostSummary(listing.recurringCost);
  let budget = "not-applied";
  if (criteria.maxWeeklyCents !== null) {
    budget = budgetOutcome(cost, criteria.maxWeeklyCents);
    if (budget === "over") return null;
    if (budget === "unknown" && !criteria.includeUnknownCost) return null;
  }
  // Waits: only a confirmed number of days can satisfy a maximum.
  const unconfirmedWaits = [];
  for (const { activity } of appliedWaitActivities(criteria)) {
    const outcome = waitOutcome(listing.waits?.[activity] ?? UNKNOWN_WAIT, criteria.maxWaitDays[activity]);
    if (outcome === "over") return null;
    if (outcome === "unconfirmed") {
      if (!criteria.includeUnknownWaits) return null;
      unconfirmedWaits.push(activity);
    }
  }
  // Accepting applications excludes waitlist only, not accepting and
  // unknown. It is never relaxed by an "include unconfirmed" choice.
  if (criteria.acceptingOnly && listing.intakeStatus !== "ACCEPTING_APPLICATIONS") return null;
  // Family: the whole request needs confirmed support within the program's
  // stated limits. A confirmed incompatibility always excludes, even when
  // unconfirmed family details are included.
  let unconfirmedFamily = [];
  if (hasFamilyRequest(criteria.family)) {
    const outcome = familyOutcome(listing.family, criteria.family);
    if (outcome.excluded) return null;
    if (outcome.unconfirmed.length > 0 && !criteria.includeUnknownFamily) return null;
    unconfirmedFamily = outcome.unconfirmed;
  }
  // Employment: every selected need must be a confirmed fact. As with family,
  // a confirmed "no" excludes even when unconfirmed details are included.
  // Entry requirements and shifts are separate from the Work waiting period.
  let unconfirmedEmployment = [];
  if (hasEmploymentRequest(criteria.employment)) {
    const outcome = employmentOutcome(listing.employment, criteria.employment);
    if (outcome.excluded) return null;
    if (outcome.unconfirmed.length > 0 && !criteria.includeUnknownEmployment) return null;
    unconfirmedEmployment = outcome.unconfirmed;
  }
  // Transportation: every selected need must be a confirmed fact, with the
  // same rules as employment. Charges are never part of the match or the budget.
  let unconfirmedTransport = [];
  if (hasTransportRequest(criteria.transport)) {
    const outcome = transportOutcome(listing.transport, criteria.transport);
    if (outcome.excluded) return null;
    if (outcome.unconfirmed.length > 0 && !criteria.includeUnknownTransport) return null;
    unconfirmedTransport = outcome.unconfirmed;
  }
  // Accessibility: every selected feature must be a confirmed fact, with the
  // same rules as employment and transportation. Scope and conditions are
  // shown, never matched.
  let unconfirmedAccessibility = [];
  if (hasAccessRequest(criteria.accessibility)) {
    const outcome = accessOutcome(listing.accessibility, criteria.accessibility);
    if (outcome.excluded) return null;
    if (outcome.unconfirmed.length > 0 && !criteria.includeUnknownAccessibility) return null;
    unconfirmedAccessibility = outcome.unconfirmed;
  }
  // Financial assistance: every selected option must be a confirmed fact in the
  // reviewed listing, with the same rules as the other typed groups. This runs
  // after, and independently of, the budget check above: documented aid never
  // brings an over-budget program back into the results.
  let unconfirmedAid = [];
  if (hasAidRequest(criteria.aid)) {
    const outcome = aidOutcome(listing.aid, criteria.aid);
    if (outcome.excluded) return null;
    if (outcome.unconfirmed.length > 0 && !criteria.includeUnknownAid) return null;
    unconfirmedAid = outcome.unconfirmed;
  }
  return {
    listing,
    distanceMiles: miles,
    cost,
    upfront: upfrontCostSummary(listing.upfrontCost),
    budget,
    costUnconfirmedIncluded: budget === "unknown",
    unconfirmedWaits: Object.freeze(unconfirmedWaits),
    unconfirmedFamily: Object.freeze(unconfirmedFamily),
    unconfirmedEmployment: Object.freeze(unconfirmedEmployment),
    unconfirmedTransport: Object.freeze(unconfirmedTransport),
    unconfirmedAccessibility: Object.freeze(unconfirmedAccessibility),
    unconfirmedAid: Object.freeze(unconfirmedAid),
  };
}

const compareIds = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a, b) =>
  a.listing.programName.localeCompare(b.listing.programName, "en", { sensitivity: "base" }) || compareIds(a.listing.programLocationId, b.listing.programLocationId);

// Known values first, in the given order; unknown (null) values after them.
// Equal or unknown values leave the decision to the tie-break.
const knownFirst = (a, b, compareKnown) => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return compareKnown(a, b);
};
const reviewTime = (listing) => reviewDate(listing)?.getTime() ?? null;

// Exported for tests. A listing without a review date never reaches a sort
// in practice (the day-60 rule hides it), but the order still puts unknown
// dates last rather than relying on that.
export const COMPARATORS = Object.freeze({
  nearest: (a, b) => a.distanceMiles - b.distanceMiles || byName(a, b),
  name: byName,
  cost: (a, b) => knownFirst(comparableWeeklyCents(a.cost), comparableWeeklyCents(b.cost), (x, y) => x - y) || byName(a, b),
  reviewed: (a, b) => knownFirst(reviewTime(a.listing), reviewTime(b.listing), (x, y) => y - x) || byName(a, b),
});

export function searchListings(listings, criteria, { now } = {}) {
  const results = [];
  for (const listing of listings) {
    if (!isSearchable(listing, now)) continue;
    const result = evaluate(listing, criteria);
    if (result) results.push(result);
  }
  // Nearest needs a destination to measure from; an order this module does
  // not know is never applied. Either way the automatic order is used.
  const chosen = effectiveSort(criteria);
  const usable = COMPARATORS[chosen] && !(chosen === "nearest" && !criteria.place);
  const sort = usable ? chosen : defaultSort(criteria.place);
  results.sort(COMPARATORS[sort]);
  return {
    results,
    sort,
    // True when the automatic order applied rather than a person's choice.
    sortAutomatic: !(usable && SORT_CHOICES.includes(criteria.sortChoice)),
    counts: {
      total: results.length,
      unconfirmedCost: results.filter((r) => r.costUnconfirmedIncluded).length,
      unconfirmedWait: results.filter((r) => r.unconfirmedWaits.length > 0).length,
      unconfirmedFamily: results.filter((r) => r.unconfirmedFamily.length > 0).length,
      unconfirmedEmployment: results.filter((r) => r.unconfirmedEmployment.length > 0).length,
      unconfirmedTransport: results.filter((r) => r.unconfirmedTransport.length > 0).length,
      unconfirmedAccessibility: results.filter((r) => r.unconfirmedAccessibility.length > 0).length,
      unconfirmedAid: results.filter((r) => r.unconfirmedAid.length > 0).length,
      fictional: results.filter((r) => r.listing.isFictional).length,
    },
  };
}

// Explicit, user-selected ways to broaden a search that found nothing.
// Counts are of searchable listings only (published, Arizona, before day 60);
// nothing changes until the person chooses an option.
export function broadeningOptions(listings, criteria, { now } = {}) {
  const options = [];
  if (criteria.place) {
    const wider = RADIUS_OPTIONS.find((r) => r > criteria.radiusMiles);
    if (wider) options.push({ kind: "radius", label: `Search within ${wider} miles of ${criteria.place.name}`, criteria: { ...criteria, radiusMiles: wider } });
  }
  if (criteria.maxWeeklyCents !== null) {
    if (!criteria.includeUnknownCost) {
      options.push({ kind: "unknown-cost", label: "Also show programs whose weekly cost is not confirmed yet", criteria: { ...criteria, includeUnknownCost: true } });
    }
    options.push({ kind: "any-cost", label: "Remove the maximum weekly cost", criteria: { ...criteria, maxWeeklyCents: null, includeUnknownCost: false } });
  }
  const waits = appliedWaitActivities(criteria);
  if (waits.length > 0 && !criteria.includeUnknownWaits) {
    options.push({ kind: "unknown-waits", label: "Also show programs whose waiting periods are not confirmed", criteria: { ...criteria, includeUnknownWaits: true } });
  }
  for (const { activity, noun } of waits) {
    const maxWaitDays = Object.freeze({ ...criteria.maxWaitDays, [activity]: null });
    const stillWaits = Object.values(maxWaitDays).some((days) => days !== null);
    options.push({
      kind: `any-wait-${activity}`,
      label: `Remove the ${noun} waiting-period limit`,
      criteria: { ...criteria, maxWaitDays, includeUnknownWaits: stillWaits && criteria.includeUnknownWaits === true },
    });
  }
  if (criteria.acceptingOnly) {
    options.push({ kind: "any-intake", label: "Include programs with any intake status", criteria: { ...criteria, acceptingOnly: false } });
  }
  const family = criteria.family;
  if (hasFamilyRequest(family)) {
    if (!criteria.includeUnknownFamily) {
      options.push({ kind: "unknown-family", label: "Also show programs whose family details are not confirmed", criteria: { ...criteria, includeUnknownFamily: true } });
    }
    const withFamily = (next) => ({ ...criteria, family: Object.freeze(next), includeUnknownFamily: hasFamilyRequest(next) && criteria.includeUnknownFamily === true });
    if (hasHousehold(family)) {
      const { alone, under5, age5to12, age13to17, partner, otherMembers } = noFamilyRequest();
      options.push({ kind: "any-household", label: "Remove the household preference", criteria: withFamily({ ...family, alone, under5, age5to12, age13to17, partner, otherMembers }) });
    }
    for (const topic of requestedSupports(family)) {
      options.push({ kind: `any-support-${topic}`, label: `Remove the ${FAMILY_NOUNS[topic]} requirement`, criteria: withFamily({ ...family, [topic]: false }) });
    }
  }
  const employment = criteria.employment;
  if (hasEmploymentRequest(employment)) {
    if (!criteria.includeUnknownEmployment) {
      options.push({ kind: "unknown-employment", label: "Also show programs whose employment details are not confirmed", criteria: { ...criteria, includeUnknownEmployment: true } });
    }
    for (const { topic, remove } of EMPLOYMENT_TOPIC_DEFS.filter((def) => employment[def.topic])) {
      const next = Object.freeze({ ...employment, [topic]: false });
      options.push({ kind: `any-employment-${topic}`, label: remove, criteria: { ...criteria, employment: next, includeUnknownEmployment: hasEmploymentRequest(next) && criteria.includeUnknownEmployment === true } });
    }
  }
  const transport = criteria.transport;
  if (hasTransportRequest(transport)) {
    if (!criteria.includeUnknownTransport) {
      options.push({ kind: "unknown-transport", label: "Also show programs whose transportation details are not confirmed", criteria: { ...criteria, includeUnknownTransport: true } });
    }
    for (const { topic, remove } of TRANSPORT_TOPIC_DEFS.filter((def) => transport[def.topic])) {
      const next = Object.freeze({ ...transport, [topic]: false });
      options.push({ kind: `any-transport-${topic}`, label: remove, criteria: { ...criteria, transport: next, includeUnknownTransport: hasTransportRequest(next) && criteria.includeUnknownTransport === true } });
    }
  }
  const accessibility = criteria.accessibility;
  if (hasAccessRequest(accessibility)) {
    if (!criteria.includeUnknownAccessibility) {
      options.push({ kind: "unknown-accessibility", label: "Also show programs whose accessibility details are not confirmed", criteria: { ...criteria, includeUnknownAccessibility: true } });
    }
    for (const { topic, remove } of ACCESS_TOPIC_DEFS.filter((d) => accessibility[d.topic])) {
      const next = Object.freeze({ ...accessibility, [topic]: false });
      options.push({ kind: `any-accessibility-${topic}`, label: remove, criteria: { ...criteria, accessibility: next, includeUnknownAccessibility: hasAccessRequest(next) && criteria.includeUnknownAccessibility === true } });
    }
  }
  const aid = criteria.aid;
  if (hasAidRequest(aid)) {
    if (!criteria.includeUnknownAid) {
      options.push({ kind: "unknown-aid", label: "Also show programs whose financial assistance details are not confirmed", criteria: { ...criteria, includeUnknownAid: true } });
    }
    for (const { topic, remove } of AID_TOPIC_DEFS.filter((d) => aid[d.topic])) {
      const next = Object.freeze({ ...aid, [topic]: false });
      options.push({ kind: `any-aid-${topic}`, label: remove, criteria: { ...criteria, aid: next, includeUnknownAid: hasAidRequest(next) && criteria.includeUnknownAid === true } });
    }
  }
  if (criteria.place) {
    options.push({
      kind: "all-arizona",
      label: "Search all of Arizona, without a city or ZIP",
      criteria: { ...criteria, place: null, placeInput: null, radiusMiles: null, sortChoice: criteria.sortChoice ?? null },
    });
  }
  return options.map((option) => ({ ...option, fields: formFields(option.criteria), count: searchListings(listings, option.criteria, { now }).counts.total }));
}
