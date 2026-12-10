// Display text for search results and program profiles. Templates call
// these through `fmt` so wording stays consistent and testable.
import { reviewDate, confirmationDate } from "./freshness.js";
import { SORT_LABELS, AUTOMATIC_SORT_LABELS } from "./search.js";
import { EVIDENCE_FIELDS, FACT_TOPICS } from "./profile.js";
import { WAIT_ACTIVITIES, appliedWaitActivities } from "./waits.js";
import { EMPLOYMENT_NOUNS, SHIFT_DEFS, SUPPORT_DEFS, ENTRY_DEF, SHIFT_TOPICS, hasEmploymentRequest } from "./employment.js";
import { AID_NOUNS, AID_TOPIC_DEFS, hasAidRequest } from "./aid.js";
import { ACCESS_NOUNS, ACCESS_TOPIC_DEFS, hasAccessRequest } from "./accessibility.js";
import { TRANSPORT_NOUNS, TRANSPORT_TOPIC_DEFS, hasTransportRequest } from "./transportation.js";
import { CHILD_BANDS, SUPPORT_TOPICS, FAMILY_NOUNS, childCount, hasHousehold, hasFamilyRequest, requestedSupports } from "./family.js";

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Phoenix" });

export function money(cents) {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString("en-US")}`
    : `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

export function date(value) {
  return value ? DATE_FORMAT.format(value) : "Not recorded";
}

// Date and time with the Arizona zone named, for saved-draft times.
const DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Phoenix", timeZoneName: "short" });
export function dateTime(value) {
  return value ? DATE_TIME_FORMAT.format(value) : "Not recorded";
}

export function distance(miles) {
  if (miles < 0.5) return "Less than 1 mile";
  const rounded = Math.round(miles);
  return `About ${rounded} ${rounded === 1 ? "mile" : "miles"}`;
}

export function referencePoint(place) {
  return place.kind === "zip" ? `the ZIP ${place.code} reference point` : `the ${place.name} reference point`;
}

const CATEGORY = { TRANSITIONAL_HOUSING: "Transitional housing", SOBER_LIVING: "Sober living" };
const LISTING_TYPE = { PROVIDER_MANAGED: "Provider-managed", RESEARCH: "Reviewed research listing" };
const INTAKE = {
  ACCEPTING_APPLICATIONS: "Accepting applications",
  WAITLIST_ONLY: "Waitlist only",
  NOT_ACCEPTING: "Not accepting applications",
  UNKNOWN: "Not yet confirmed",
};
const BASIS = { PER_PERSON: "per person", PER_HOUSEHOLD: "per household" };

export const category = (value) => CATEGORY[value] ?? "Housing program";
export const listingType = (value) => LISTING_TYPE[value] ?? "Listing";
export const intake = (value) => INTAKE[value] ?? INTAKE.UNKNOWN;

// The review date label on result cards and profiles. It is the recorded
// review of this listing version, the same date the "most recently reviewed"
// sort uses, and never the freshness (confirmation) date.
export function reviewLabel(listing) {
  const reviewed = reviewDate(listing);
  return reviewed ? `Reviewed ${date(reviewed)}` : "Review date not recorded";
}

// The last valid confirmation, which keeps a listing published for 60 days.
export function confirmationLabel(listing) {
  const confirmed = confirmationDate(listing);
  if (!confirmed) return "Not recorded";
  return listing.listingType === "PROVIDER_MANAGED" ? `${date(confirmed)}, by the provider` : `${date(confirmed)}, by a SteadRoute review of its sources`;
}

const lowerFirst = (value) => (/^[A-Z][a-z]/.test(value) ? value[0].toLowerCase() + value.slice(1) : value);

// { headline, detail } for the mandatory recurring cost.
export function weeklyCost(summary) {
  if (summary.status === "confirmed") {
    const range = summary.weeklyMinCents !== summary.weeklyMaxCents;
    const headline = range ? `${money(summary.weeklyMinCents)} to ${money(summary.weeklyMaxCents)} a week` : `${money(summary.weeklyMaxCents)} a week`;
    const parts = ["mandatory recurring cost"];
    if (summary.basis) parts.push(BASIS[summary.basis]);
    if (summary.billingPeriod !== "WEEKLY") {
      const billed = range ? `${money(summary.originalMinCents)} to ${money(summary.originalMaxCents)}` : money(summary.originalMaxCents);
      parts.push(`billed ${billed} ${summary.billedLabel} (${summary.conversionRule} for a weekly amount)`);
    }
    return { headline, detail: parts.join(" · ") };
  }
  if (summary.status === "conditional") {
    return {
      headline: summary.weeklyMaxCents !== null ? `Up to ${money(summary.weeklyMaxCents)} a week, depending on conditions` : "Depends on conditions",
      detail: summary.note ?? "Not confirmed as a fixed amount",
    };
  }
  return { headline: "Not yet confirmed", detail: summary.note ?? null };
}

export function upfrontCost(summary) {
  if (summary.status === "confirmed") {
    if (summary.cents === 0) return "None (confirmed)";
    return summary.note ? `${money(summary.cents)} ${lowerFirst(summary.note)}` : money(summary.cents);
  }
  if (summary.status === "conditional") return summary.note ? `Depends on conditions: ${summary.note}` : "Depends on conditions";
  return summary.note ?? "Not yet confirmed";
}

const capitalize = (value) => (value ? value[0].toUpperCase() + value.slice(1) : value);

// { headline, detail } for the profile's mandatory recurring cost row.
export function recurringCostDetail(summary) {
  if (summary.status !== "confirmed") return weeklyCost(summary);
  const range = summary.weeklyMinCents !== summary.weeklyMaxCents;
  const headline = range ? `${money(summary.weeklyMinCents)} to ${money(summary.weeklyMaxCents)} a week` : `${money(summary.weeklyMaxCents)} a week`;
  const billed =
    summary.billingPeriod === "WEEKLY"
      ? "billed weekly"
      : `billed ${range ? `${money(summary.originalMinCents)} to ${money(summary.originalMaxCents)}` : money(summary.originalMaxCents)} ${summary.billedLabel} (${summary.conversionRule} for a weekly amount)`;
  const parts = [capitalize(summary.basis ? `${BASIS[summary.basis]}, ${billed}` : billed)];
  if (range) parts.push("Budgets and the weekly cost sort use the higher amount.");
  if (summary.note) parts.push(summary.note);
  return { headline, detail: parts.join(". ").replace(/\.\./g, ".") };
}

// A reviewed profile fact: its statement, or "Not yet confirmed".
export function fact(value) {
  return value?.state === "CONFIRMED" || value?.state === "CONDITIONAL" ? value.statement : INTAKE.UNKNOWN;
}

const EVIDENCE_SOURCE = {
  PROVIDER_CONFIRMATION: "Provider confirmation",
  PUBLIC_WEBPAGE: "Public webpage",
  PUBLIC_DOCUMENT: "Public document",
  REVIEWER_CONTACT: "Reviewer contact with the program",
};
export const evidenceSource = (value) => EVIDENCE_SOURCE[value] ?? "Source";

// The listing detail an evidence record supports.
export const evidenceField = (fieldKey) => EVIDENCE_FIELDS[fieldKey] ?? FACT_TOPICS[fieldKey]?.label ?? "Listing detail";

// The reviewed value an evidence record supports, for the fields whose value
// shape is known. Raw JSON is never shown.
export function evidenceValue(record) {
  const value = record.reviewedValue;
  if (!value || typeof value !== "object") return null;
  if (record.fieldKey === "recurringCost" && Number.isSafeInteger(value.amountCents)) {
    const label = { DAILY: "per day", WEEKLY: "per week", EVERY_TWO_WEEKS: "every two weeks", EVERY_FOUR_WEEKS: "every four weeks", CALENDAR_MONTH: "per calendar month" }[value.billingPeriod];
    return label ? `${money(value.amountCents)} ${label}` : null;
  }
  if (record.fieldKey === "intakeStatus" && typeof value.state === "string") {
    const reason = typeof value.reason === "string" && value.reason.trim() ? ` ${value.reason.trim()}` : "";
    return `${intake(value.state)}.${reason}`;
  }
  return null;
}

// A typed waiting period for a result card: { text, detail }. Built only
// from the typed fact (state, days and its reviewed note), never from the
// profile's display wording.
export function waitValue(activity, wait) {
  const work = activity === "WORK_START";
  if (wait?.state === "CONFIRMED") {
    const text = wait.days === 0 ? (work ? "May begin immediately" : "Allowed immediately") : `${work ? "May begin" : "Allowed"} after ${dayCount(wait.days)}`;
    return { text, detail: wait.note };
  }
  if (wait?.state === "CONDITIONAL") return { text: "Depends on conditions", detail: wait.note };
  if (wait?.state === "INDEFINITE") return { text: "Waiting period has no set end", detail: wait.note };
  return { text: INTAKE.UNKNOWN, detail: null };
}

// "1 day", "10 days", "2,147,483,647 days".
export function dayCount(days) {
  return `${days.toLocaleString("en-US")} ${days === 1 ? "day" : "days"}`;
}

// The applied limit for one activity, as shown in the applied summary.
export function waitCriterion(label, maxDays) {
  return maxDays === 0 ? `${label}: immediately` : `${label}: within ${dayCount(maxDays)}`;
}

const listAnd = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const people = (count, one, many) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

// A typed family fact for cards and profiles: { text, detail }. Built from
// the state, limits and reviewed note only.
export function familyFactValue(topic, fact) {
  const detail = fact?.note ?? null;
  const service = SUPPORT_TOPICS.includes(topic);
  if (fact?.state === "AVAILABLE") {
    if (topic === "CHILDREN") return { text: `Up to ${people(fact.maxCount, "child", "children")} aged ${fact.minAgeYears} to ${fact.maxAgeYears}`, detail };
    if (topic === "OTHER_MEMBERS") return { text: `Up to ${people(fact.maxCount, "other household member", "other household members")}`, detail };
    if (topic === "COMBINED_HOUSEHOLD") return { text: `Allowed, up to ${people(fact.maxCount, "person", "people")} living with you in total`, detail };
    return { text: service ? "Available" : "Accepted", detail };
  }
  if (fact?.state === "NOT_AVAILABLE") return { text: service ? "Not available" : topic === "COMBINED_HOUSEHOLD" ? "Not allowed: one kind of household member at a time" : "Not accepted", detail };
  if (fact?.state === "CONDITIONAL") return { text: "Depends on conditions", detail };
  return { text: INTAKE.UNKNOWN, detail: null };
}

// A typed employment fact for cards and profiles: { text, detail }. Built from
// the state and reviewed note only. The note shows a condition or an
// exception ("Overnight shifts require staff approval") beside the fact.
// Entry reads as what a person needs to know: whether a job is required.
export function employmentFactValue(topic, fact) {
  const detail = fact?.note ?? null;
  if (fact?.state === "AVAILABLE") {
    if (topic === "ENTRY_WITHOUT_JOB") return { text: "Not required: you can enter without a job", detail };
    return { text: SHIFT_TOPICS.includes(topic) ? "Allowed" : "Available", detail };
  }
  if (fact?.state === "NOT_AVAILABLE") {
    if (topic === "ENTRY_WITHOUT_JOB") return { text: "Required before entry", detail };
    return { text: SHIFT_TOPICS.includes(topic) ? "Not allowed" : "Not available", detail };
  }
  if (fact?.state === "CONDITIONAL") return { text: "Depends on conditions", detail };
  return { text: INTAKE.UNKNOWN, detail: null };
}

// "overnight shifts and job training" for an unconfirmed-employment flag.
export function employmentNouns(topics) {
  return listAnd(topics.map((topic) => EMPLOYMENT_NOUNS[topic]));
}

const CHARGE_BASIS = { PER_RIDE: "per ride", PER_WEEK: "per week", PER_MONTH: "per month" };

// The optional charge for a ride or pass, which is separate from the weekly
// housing cost: a confirmed amount, a charge whose amount is not yet confirmed
// (never shown as free), no extra charge, or not yet confirmed.
export function transportCharge(charge) {
  if (charge?.state === "CHARGED") {
    return charge.cents === null ? "Optional charge, not in the weekly cost: amount not yet confirmed." : `Optional charge, not in the weekly cost: ${money(charge.cents)} ${CHARGE_BASIS[charge.basis]}.`;
  }
  if (charge?.state === "NONE") return "No extra charge.";
  return "Charge not yet confirmed.";
}

// A typed transportation fact for cards and profiles: { text, detail }. Built
// from the state, charge, destinations and reviewed note only. Nearby transit
// says nothing about a pass or a route, so it never shows a charge.
export function transportFactValue(topic, fact) {
  const nearby = topic === "NEARBY_TRANSIT";
  const parts = (charged) => [charged && fact.state !== "NOT_AVAILABLE" ? transportCharge(fact.charge) : null, fact?.destinations ? `Destinations served: ${fact.destinations}` : null, fact?.note ?? null].filter(Boolean);
  const detail = (charged) => parts(charged).join(" ") || null;
  if (fact?.state === "AVAILABLE") return { text: nearby ? "Stops nearby" : "Available", detail: detail(!nearby) };
  if (fact?.state === "NOT_AVAILABLE") return { text: nearby ? "No stops nearby" : "Not available", detail: detail(false) };
  if (fact?.state === "CONDITIONAL") return { text: "Depends on conditions", detail: detail(!nearby) };
  return { text: INTAKE.UNKNOWN, detail: null };
}

// A typed accessibility fact for cards and profiles: { text, detail }. Built
// from the state, stated scope and reviewed note only. The scope says where the
// feature applies, so a feature is never read as a claim about the whole
// program; the note carries conditions.
export function accessibilityFactValue(topic, fact) {
  const scope = fact?.scope ? `Scope: ${fact.scope.replace(/[.]$/, "")}.` : null;
  const detail = [scope, fact?.note ?? null].filter(Boolean).join(" ") || null;
  if (fact?.state === "AVAILABLE") return { text: "Available", detail };
  if (fact?.state === "NOT_AVAILABLE") return { text: "Not available", detail };
  if (fact?.state === "CONDITIONAL") return { text: "Depends on conditions", detail };
  return { text: INTAKE.UNKNOWN, detail: null };
}

// A typed financial assistance fact for cards and profiles: { text, detail }.
// Built from the state, documentation and reviewed note only. A documented
// option is what the reviewed listing records: it is never worded as funding or
// coverage the person will receive, and it never touches the listed cost.
export function aidFactValue(topic, fact) {
  const documented = fact?.documentation ? `Documented: ${fact.documentation.replace(/[.]$/, "")}.` : null;
  const detail = [documented, fact?.note ?? null].filter(Boolean).join(" ") || null;
  if (fact?.state === "AVAILABLE") return { text: "Documented in the reviewed listing", detail };
  if (fact?.state === "NOT_AVAILABLE") return { text: "Not offered, per the reviewed listing", detail };
  if (fact?.state === "CONDITIONAL") return { text: "Depends on conditions", detail };
  return { text: INTAKE.UNKNOWN, detail: null };
}

// "housing-cost assistance and insurance for counseling" for an unconfirmed flag.
export function aidNouns(topics) {
  return listAnd(topics.map((topic) => AID_NOUNS[topic]));
}

// "step-free entry and a roll-in shower" for an unconfirmed-accessibility flag.
export function accessibilityNouns(topics) {
  return listAnd(topics.map((topic) => ACCESS_NOUNS[topic]));
}

// "work rides and a transit pass" for an unconfirmed-transportation flag.
export function transportNouns(topics) {
  return listAnd(topics.map((topic) => TRANSPORT_NOUNS[topic]));
}

// The household part of the applied summary, from counts and age bands only.
export function householdCriterion(family) {
  if (!hasHousehold(family)) return null;
  if (family.alone) return "Household: just you";
  const parts = [];
  const children = childCount(family);
  if (children > 0) {
    const bands = CHILD_BANDS.filter((band) => family[band.key] > 0).map((band) => `${family[band.key].toLocaleString("en-US")} ${band.key === "under5" ? "under 5" : `aged ${band.label}`}`);
    parts.push(`${people(children, "child", "children")} (${bands.join(", ")})`);
  }
  if (family.partner) parts.push("a partner");
  if (family.otherMembers > 0) parts.push(people(family.otherMembers, "other household member", "other household members"));
  return `Household: you, ${listAnd(parts)}`;
}

// "children and childcare" for an unconfirmed-family flag.
export function familyNouns(topics) {
  return listAnd(topics.map((topic) => FAMILY_NOUNS[topic]));
}

// "visitors and phone use" for an unconfirmed-wait flag.
export function waitNouns(activities) {
  const nouns = WAIT_ACTIVITIES.filter((w) => activities.includes(w.activity)).map((w) => w.noun);
  return nouns.length <= 1 ? nouns.join("") : `${nouns.slice(0, -1).join(", ")} and ${nouns.at(-1)}`;
}

// Short descriptions of the applied criteria, in display order.
export function appliedCriteria(criteria) {
  const items = [criteria.place ? `Within ${criteria.radiusMiles} miles of ${criteria.place.name}` : "All of Arizona (no city or ZIP)"];
  items.push(criteria.maxWeeklyCents !== null ? `Up to ${money(criteria.maxWeeklyCents)} a week` : "Any weekly cost");
  if (criteria.includeUnknownCost) items.push("Unconfirmed weekly costs included");
  const waits = appliedWaitActivities(criteria);
  for (const { activity, label } of waits) items.push(waitCriterion(label, criteria.maxWaitDays[activity]));
  if (waits.length > 0 && criteria.includeUnknownWaits) items.push("Unconfirmed waiting periods included");
  if (criteria.acceptingOnly) items.push("Accepting applications only");
  const household = householdCriterion(criteria.family);
  if (household) items.push(household);
  const supports = requestedSupports(criteria.family);
  if (supports.length > 0) items.push(`Family support: ${listAnd(supports.map((topic) => FAMILY_NOUNS[topic]))}`);
  if (hasFamilyRequest(criteria.family) && criteria.includeUnknownFamily) items.push("Unconfirmed family details included");
  const employment = criteria.employment;
  if (employment?.[ENTRY_DEF.topic]) items.push("Employment: entry without a job");
  const shifts = SHIFT_DEFS.filter((def) => employment?.[def.topic]);
  if (shifts.length > 0) items.push(`Shifts needed: ${listAnd(shifts.map((def) => def.summary))}`);
  const services = SUPPORT_DEFS.filter((def) => employment?.[def.topic]);
  if (services.length > 0) items.push(`Employment support: ${listAnd(services.map((def) => def.summary))}`);
  if (hasEmploymentRequest(employment) && criteria.includeUnknownEmployment) items.push("Unconfirmed employment details included");
  const rides = TRANSPORT_TOPIC_DEFS.filter((def) => criteria.transport?.[def.topic]);
  if (rides.length > 0) items.push(`Transportation needed: ${listAnd(rides.map((def) => def.summary))}`);
  if (hasTransportRequest(criteria.transport) && criteria.includeUnknownTransport) items.push("Unconfirmed transportation details included");
  const features = ACCESS_TOPIC_DEFS.filter((d) => criteria.accessibility?.[d.topic]);
  if (features.length > 0) items.push(`Accessibility features needed: ${listAnd(features.map((d) => d.noun))}`);
  if (hasAccessRequest(criteria.accessibility) && criteria.includeUnknownAccessibility) items.push("Unconfirmed accessibility details included");
  const options = AID_TOPIC_DEFS.filter((d) => criteria.aid?.[d.topic]);
  if (options.length > 0) items.push(`Financial assistance needed: ${listAnd(options.map((d) => d.noun))}`);
  if (hasAidRequest(criteria.aid) && criteria.includeUnknownAid) items.push("Unconfirmed financial assistance details included");
  return items;
}

// The applied order, marked "(automatic)" when no order was chosen.
export function sortLabel(sort, automatic = false) {
  if (automatic) return AUTOMATIC_SORT_LABELS[sort] ?? AUTOMATIC_SORT_LABELS.name;
  return SORT_LABELS[sort] ?? SORT_LABELS.name;
}
