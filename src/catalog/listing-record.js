// The public listing shape that every catalog source produces and the search
// service consumes. It carries public or generalized location fields only:
// confidential addresses and coordinates are never loaded into it.
import { waitsFrom } from "./waits.js";
import { familyFrom } from "./family.js";
import { employmentFrom } from "./employment.js";
import { transportFrom } from "./transportation.js";
import { accessibilityFrom } from "./accessibility.js";
import { aidFrom } from "./aid.js";

const toNumber = (value) => {
  if (value === null || value === undefined) return null;
  const number = Number(typeof value === "object" ? value.toString() : value);
  return Number.isFinite(number) ? number : null;
};
const toDate = (value) => (value ? new Date(value) : null);
const orNull = (value) => (value === undefined ? null : value);

// `waits`, `family`, `employment`, `transport`, `accessibility` and `aid` are
// this version's typed waiting-period, family, employment, transportation,
// accessibility and financial assistance rows (any order); every activity or topic without a
// usable row is unknown.
export function toListingRecord({ version, programLocationId, program, organization, location, waits = [], family = [], employment = [], transport = [], accessibility = [], aid = [] }) {
  return Object.freeze({
    listingVersionId: version.id,
    programLocationId,
    status: version.status,
    listingType: version.listingType,
    intakeStatus: version.intakeStatus ?? "UNKNOWN",
    summary: orNull(version.summary),
    programName: program.name,
    category: program.category,
    organizationName: organization.publicName ?? organization.legalName,
    city: location.city,
    state: location.state,
    postalCode: orNull(location.postalCode),
    latitude: toNumber(location.publicLatitude),
    longitude: toNumber(location.publicLongitude),
    coordinatePrecision: orNull(location.coordinatePrecision),
    recurringCost: Object.freeze({
      state: version.recurringCostState ?? "UNKNOWN",
      minCents: orNull(version.recurringCostMinCents),
      maxCents: orNull(version.recurringCostMaxCents),
      billingPeriod: orNull(version.recurringBillingPeriod),
      basis: orNull(version.recurringCostBasis),
      note: orNull(version.recurringCostNote),
    }),
    upfrontCost: Object.freeze({
      state: version.upfrontCostState ?? "UNKNOWN",
      cents: orNull(version.upfrontCostCents),
      note: orNull(version.upfrontCostNote),
    }),
    waits: waitsFrom(waits),
    family: familyFrom(family),
    employment: employmentFrom(employment),
    transport: transportFrom(transport),
    accessibility: accessibilityFrom(accessibility),
    aid: aidFrom(aid),
    lastValidConfirmationAt: toDate(version.lastValidConfirmationAt),
    reviewedAt: toDate(version.reviewedAt),
    publishedAt: toDate(version.publishedAt),
    isFictional: organization.isFictional === true || location.isFictional === true,
  });
}
