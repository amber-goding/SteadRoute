// Display text for search results. Templates call these through
// `fmt` so wording stays consistent and testable.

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

export function source(listing) {
  const when = date(listing.lastValidConfirmationAt);
  return listing.listingType === "PROVIDER_MANAGED" ? `Provider confirmed ${when}` : `Source reviewed ${when}`;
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

// Short descriptions of the applied criteria, in display order.
export function appliedCriteria(criteria) {
  const items = [criteria.place ? `Within ${criteria.radiusMiles} miles of ${criteria.place.name}` : "All of Arizona (no city or ZIP)"];
  items.push(criteria.maxWeeklyCents !== null ? `Up to ${money(criteria.maxWeeklyCents)} a week` : "Any weekly cost");
  if (criteria.includeUnknownCost) items.push("Unconfirmed weekly costs included");
  return items;
}

export function sortLabel(sort) {
  return sort === "nearest" ? "Nearest first" : "Program name (A to Z)";
}
