// Search rules from PRD sections 9 and 10 (first slice): publication,
// Arizona and day-60 freshness filtering, radius and budget boundaries, cost
// conversion, unknown values, sorting, explicit broadening and form
// validation. Every search runs with an explicit, controlled clock.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createDatabaseCatalog, PUBLISHED_LISTING_SELECT, publishedListingWhere } from "../src/catalog/database-catalog.js";
import { createPlaceIndex, normalizeCityName } from "../src/catalog/reference-points.js";
import { distanceMiles } from "../src/catalog/geo.js";
import { toWeeklyCents, recurringCostSummary, budgetOutcome, comparableWeeklyCents } from "../src/catalog/costs.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, parseDollarsToCents, isSearchable, effectiveSort, sortOptionsFor, parseAppliedCriteria, COMPARATORS } from "../src/catalog/search.js";
import { isFresh, freshnessExpiresAt, freshnessCutoff, FRESHNESS_DAYS, reviewDate } from "../src/catalog/freshness.js";
import * as fmt from "../src/catalog/format.js";

const places = createPlaceIndex();
const ZIP_86442 = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
// Controlled clock: the fixtures were last confirmed Nov 19, 2026; DEMO_AS_OF is day 5.
const NOW = DEMO_AS_OF;
const search = (listings, c) => searchListings(listings, c, { now: NOW });

function criteria(overrides = {}) {
  return { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, ...overrides };
}
const near86442 = (radiusMiles, extra = {}) => criteria({ place: ZIP_86442, placeInput: "86442", radiusMiles, ...extra });
const names = (outcome) => outcome.results.map((r) => r.listing.programName);

// The point `miles` from `origin` along `bearing` degrees (spherical model,
// matching the haversine distance used by search).
function pointAt(origin, miles, bearing = 0) {
  const R = 3958.7613;
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const d = miles / R;
  const lat1 = rad(origin.latitude);
  const lon1 = rad(origin.longitude);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(rad(bearing)));
  const lon2 = lon1 + Math.atan2(Math.sin(rad(bearing)) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { latitude: deg(lat2), longitude: deg(lon2) };
}

let nextId = 0;
const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");

function listing({ name, status = "PUBLISHED", state = "AZ", point = null, recurring = {}, upfront = {}, id, listingType = "RESEARCH", confirmedAt = CONFIRMED, reviewedAt = confirmedAt } = {}) {
  nextId += 1;
  const key = id ?? `t${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: {
      id: `lv-${key}`,
      status,
      listingType,
      intakeStatus: "UNKNOWN",
      recurringCostState: recurring.state ?? "UNKNOWN",
      recurringCostMinCents: recurring.min ?? null,
      recurringCostMaxCents: recurring.max ?? null,
      recurringBillingPeriod: recurring.period ?? null,
      recurringCostBasis: recurring.basis ?? null,
      upfrontCostState: upfront.state ?? "UNKNOWN",
      upfrontCostCents: upfront.cents ?? null,
      lastValidConfirmationAt: confirmedAt,
      reviewedAt,
    },
    programLocationId: `pl-${key}`,
    program: { name: name ?? `Program ${key}`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Test organization (fictional)", isFictional: true },
    location: { city: "Bullhead City", state, publicLatitude: point?.latitude ?? null, publicLongitude: point?.longitude ?? null, isFictional: true },
  });
}
const weekly = (dollars) => ({ state: "CONFIRMED", min: dollars * 100, max: dollars * 100, period: "WEEKLY", basis: "PER_PERSON" });

describe("weekly cost conversion", () => {
  it("converts every billing period with the PRD rules", () => {
    assert.equal(toWeeklyCents(2500, "DAILY"), 17500, "daily x 7");
    assert.equal(toWeeklyCents(17500, "WEEKLY"), 17500);
    assert.equal(toWeeklyCents(35000, "EVERY_TWO_WEEKS"), 17500, "every two weeks / 2");
    assert.equal(toWeeklyCents(70000, "EVERY_FOUR_WEEKS"), 17500, "every four weeks / 4");
    assert.equal(toWeeklyCents(91000, "CALENDAR_MONTH"), 21000, "calendar month x 12 / 52");
  });

  it("shows $910 per calendar month as $210 a week, with the original billing kept", () => {
    const summary = recurringCostSummary({ state: "CONFIRMED", minCents: 91000, maxCents: 91000, billingPeriod: "CALENDAR_MONTH", basis: "PER_PERSON" });
    assert.equal(summary.weeklyMaxCents, 21000);
    const text = fmt.weeklyCost(summary);
    assert.equal(text.headline, "$210 a week");
    assert.match(text.detail, /billed \$910 per calendar month \(× 12 ÷ 52 for a weekly amount\)/);
    assert.match(text.detail, /per person/);
  });

  it("rounds to the nearest cent (halves up) and filters on the amount shown", () => {
    assert.equal(toWeeklyCents(100000, "CALENDAR_MONTH"), 23077, "$1,000 a month is $230.769... a week");
    assert.equal(toWeeklyCents(15001, "EVERY_TWO_WEEKS"), 7501, "$75.005 rounds up to $75.01");
    const monthly = listing({ name: "Monthly", recurring: { state: "CONFIRMED", min: 100000, max: 100000, period: "CALENDAR_MONTH", basis: "PER_PERSON" } });
    assert.equal(fmt.weeklyCost(recurringCostSummary(monthly.recurringCost)).headline, "$230.77 a week");
    assert.equal(search([monthly], criteria({ maxWeeklyCents: 23077 })).counts.total, 1);
    assert.equal(search([monthly], criteria({ maxWeeklyCents: 23076 })).counts.total, 0);
  });

  it("refuses amounts it cannot convert instead of guessing", () => {
    assert.equal(toWeeklyCents(-1, "WEEKLY"), null);
    assert.equal(toWeeklyCents(10.5, "WEEKLY"), null);
    assert.equal(toWeeklyCents(1000, "YEARLY"), null);
  });
});

describe("budget boundaries", () => {
  it("includes Desert Crossing at exactly $210 a week and excludes it at $209.99", () => {
    assert.ok(names(search(demoListings, near86442(10, { maxWeeklyCents: 21000 }))).includes("Desert Crossing Living"));
    assert.ok(!names(search(demoListings, near86442(10, { maxWeeklyCents: 20999 }))).includes("Desert Crossing Living"));
    assert.ok(names(search(demoListings, near86442(10, { maxWeeklyCents: 21001 }))).includes("Desert Crossing Living"));
  });

  it("compares a price range by its confirmed upper bound", () => {
    const range = listing({ name: "Range", recurring: { state: "CONFIRMED", min: 15000, max: 17500, period: "WEEKLY", basis: "PER_HOUSEHOLD" } });
    assert.equal(search([range], criteria({ maxWeeklyCents: 16000 })).counts.total, 0, "the lower bound alone does not qualify");
    assert.equal(search([range], criteria({ maxWeeklyCents: 17500 })).counts.total, 1);
    const text = fmt.weeklyCost(recurringCostSummary(range.recurringCost));
    assert.equal(text.headline, "$150 to $175 a week");
    assert.match(text.detail, /per household/);
  });

  it("matches a $0 budget only with a confirmed $0 cost, never an unknown one", () => {
    const free = listing({ name: "Free", recurring: weekly(0) });
    const unknown = listing({ name: "Unknown" });
    assert.deepEqual(names(search([free, unknown], criteria({ maxWeeklyCents: 0 }))), ["Free"]);
  });

  it("keeps upfront charges out of the weekly comparison", () => {
    const deposit = listing({ name: "Deposit", recurring: weekly(150), upfront: { state: "CONFIRMED", cents: 500000 } });
    assert.equal(search([deposit], criteria({ maxWeeklyCents: 15000 })).counts.total, 1);
    assert.equal(fmt.upfrontCost(search([deposit], criteria()).results[0].upfront), "$5,000");
  });
});

describe("unknown values never satisfy strict filters", () => {
  it("excludes an unknown cost under any budget unless the person explicitly includes it, and marks it", () => {
    const unknown = listing({ name: "Unknown cost" });
    assert.equal(search([unknown], criteria({ maxWeeklyCents: 1_000_000 })).counts.total, 0);
    const included = search([unknown], criteria({ maxWeeklyCents: 1_000_000, includeUnknownCost: true }));
    assert.equal(included.counts.total, 1);
    assert.equal(included.results[0].costUnconfirmedIncluded, true);
    assert.equal(included.counts.unconfirmedCost, 1);
  });

  it("treats a conditional cost as unconfirmed even when its stated maximum fits", () => {
    const conditional = listing({ name: "Conditional", recurring: { state: "CONDITIONAL", max: 10000, period: "WEEKLY" } });
    assert.equal(budgetOutcome(recurringCostSummary(conditional.recurringCost), 20000), "unknown");
    assert.equal(search([conditional], criteria({ maxWeeklyCents: 20000 })).counts.total, 0);
    assert.equal(search([conditional], criteria({ maxWeeklyCents: 20000, includeUnknownCost: true })).results[0].costUnconfirmedIncluded, true);
  });

  it("treats a confirmed cost with a missing billing period as unknown, never as zero", () => {
    const malformed = listing({ name: "Malformed", recurring: { state: "CONFIRMED", min: 0, max: 0 } });
    assert.equal(recurringCostSummary(malformed.recurringCost).status, "unknown");
    assert.equal(search([malformed], criteria({ maxWeeklyCents: 100 })).counts.total, 0);
  });

  it("excludes a listing without public coordinates from every radius search, but not from a search without a destination", () => {
    const unmapped = listing({ name: "Unmapped", recurring: weekly(100) });
    for (const radius of [5, 10, 25, 50]) assert.equal(search([unmapped], near86442(radius)).counts.total, 0);
    assert.equal(search([unmapped], criteria()).counts.total, 1);
  });

  it("includes unknown costs unmarked when no budget is applied", () => {
    const result = search([listing({ name: "Unknown cost" })], criteria()).results[0];
    assert.equal(result.budget, "not-applied");
    assert.equal(result.costUnconfirmedIncluded, false);
  });
});

describe("radius boundaries", () => {
  it("includes a listing just inside the radius and excludes one just outside", () => {
    const inside = listing({ name: "Inside", point: pointAt(ZIP_86442, 9.99, 45), recurring: weekly(100) });
    const outside = listing({ name: "Outside", point: pointAt(ZIP_86442, 10.01, 45), recurring: weekly(100) });
    assert.deepEqual(names(search([inside, outside], near86442(10))), ["Inside"]);
  });

  it("filters on the exact distance, not the rounded distance shown", () => {
    const point = pointAt(ZIP_86442, 10.4, 180);
    const shownAsTen = listing({ name: "Shown as about 10 miles", point, recurring: weekly(100) });
    assert.equal(fmt.distance(distanceMiles(ZIP_86442, point)), "About 10 miles");
    assert.equal(search([shownAsTen], near86442(10)).counts.total, 0);
    assert.equal(search([shownAsTen], near86442(25)).counts.total, 1);
  });

  it("reproduces the wireframe distances from ZIP 86442", () => {
    assert.deepEqual(names(search(demoListings, near86442(5))), ["Canyon Path Residence", "Riverbend Transition House"]);
    assert.deepEqual(names(search(demoListings, near86442(10))), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living"]);
    const all = search(demoListings, near86442(25));
    assert.deepEqual(all.results.map((r) => fmt.distance(r.distanceMiles)), ["About 2 miles", "About 4 miles", "About 8 miles", "About 16 miles"]);
  });

  it("measures from public coordinates only, never the confidential location", () => {
    const desert = search(demoListings, near86442(10)).results.find((r) => r.listing.programName === "Desert Crossing Living");
    const confidential = data.locationConfidentialDetails[0];
    const confidentialMiles = distanceMiles(ZIP_86442, { latitude: Number(confidential.latitude), longitude: Number(confidential.longitude) });
    assert.ok(confidentialMiles < 1, "the fixture's confidential point is deliberately near the reference point");
    assert.ok(Math.abs(desert.distanceMiles - 7.95) < 0.05, `public distance used (got ${desert.distanceMiles})`);
    const serialized = JSON.stringify(desert);
    assert.ok(!serialized.includes(confidential.addressLine) && !serialized.includes(confidential.latitude) && !/confidential/i.test(serialized));
  });

  it("computes straight-line distance on a sphere", () => {
    assert.equal(distanceMiles(ZIP_86442, ZIP_86442), 0);
    const phoenixToTucson = distanceMiles(places.lookup("Phoenix").point, places.lookup("Tucson").point);
    assert.ok(phoenixToTucson > 105 && phoenixToTucson < 108, `about 106 miles (got ${phoenixToTucson})`);
    assert.equal(distanceMiles(ZIP_86442, { latitude: null, longitude: -114 }), null);
  });
});

describe("publication and Arizona filtering", () => {
  it("never returns unpublished or non-Arizona listings, even if a catalog source supplies them", () => {
    const point = pointAt(ZIP_86442, 1);
    const supplied = [
      listing({ name: "Published Arizona", point, recurring: weekly(100) }),
      ...["DRAFT", "IN_REVIEW", "SUPERSEDED", "UNPUBLISHED", "REJECTED"].map((status) => listing({ name: `Status ${status}`, status, point, recurring: weekly(100) })),
      listing({ name: "Published Nevada", state: "NV", point, recurring: weekly(100) }),
    ];
    assert.deepEqual(names(search(supplied, criteria())), ["Published Arizona"]);
    assert.deepEqual(names(search(supplied, near86442(50, { maxWeeklyCents: 20000, includeUnknownCost: true }))), ["Published Arizona"]);
    assert.equal(supplied.filter((l) => isSearchable(l, NOW)).length, 1);
  });

  it("serves only published versions from the demo fixtures", () => {
    assert.equal(demoListings.length, 4);
    assert.ok(demoListings.every((l) => l.status === "PUBLISHED"));
    const canyon = demoListings.filter((l) => l.programName === "Canyon Path Residence");
    assert.equal(canyon.length, 1, "the superseded version is not served");
    assert.equal(canyon[0].recurringCost.maxCents, 17500, "the published $175 version, not the superseded $165 one");
    const unpublishedFixtures = data.listingVersions.filter((v) => v.status !== "PUBLISHED").map((v) => v.id);
    assert.ok(demoListings.every((l) => !unpublishedFixtures.includes(l.listingVersionId)));
  });

  it("asks the database for published, current Arizona listings only and never selects confidential fields", async () => {
    let args;
    const fakePrisma = { listingVersion: { findMany: async (a) => ((args = a), []) } };
    await createDatabaseCatalog(async () => fakePrisma).listPublished({ now: NOW });
    assert.deepEqual(args.where, {
      status: "PUBLISHED",
      lastValidConfirmationAt: { gt: new Date(NOW.getTime() - 60 * 24 * 60 * 60 * 1000) },
      programLocation: { location: { state: "AZ" } },
    });
    assert.deepEqual(args.where, publishedListingWhere(NOW));
    const clocked = createDatabaseCatalog(async () => fakePrisma, { clock: () => NOW });
    assert.equal(clocked.now().getTime(), NOW.getTime());
    await clocked.listPublished();
    assert.deepEqual(args.where.lastValidConfirmationAt, { gt: freshnessCutoff(NOW) }, "defaults to the catalog's own clock");
    const select = JSON.stringify(PUBLISHED_LISTING_SELECT);
    for (const forbidden of ["confidential", "addressLine", "publicAddress"]) assert.ok(!select.includes(forbidden), `select excludes ${forbidden}`);
  });
});

describe("sorting", () => {
  it("sorts nearest first, breaking ties by program name and then program-location ID", () => {
    const shared = pointAt(ZIP_86442, 3, 90);
    const results = search(
      [
        listing({ name: "Bravo", point: shared, id: "b2" }),
        listing({ name: "Alpha", point: shared, id: "a2" }),
        listing({ name: "alpha", point: shared, id: "a1" }),
        listing({ name: "Closest", point: pointAt(ZIP_86442, 1, 90), id: "z9" }),
      ],
      near86442(10),
    );
    assert.equal(results.sort, "nearest");
    assert.deepEqual(results.results.map((r) => r.listing.programLocationId), ["pl-z9", "pl-a1", "pl-a2", "pl-b2"]);
  });

  it("sorts by program name without a destination", () => {
    const results = search(demoListings, criteria());
    assert.equal(results.sort, "name");
    assert.deepEqual(names(results), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"]);
  });

  it("sorts by weekly cost low to high on the budget's weekly amount, with unknown and conditional costs last", () => {
    const supplied = [
      listing({ name: "Bravo", recurring: weekly(200), id: "b1" }),
      listing({ name: "Alpha", recurring: weekly(200), id: "a2" }),
      listing({ name: "alpha", recurring: weekly(200), id: "a1" }),
      listing({ name: "Monthly", recurring: { state: "CONFIRMED", min: 91000, max: 91000, period: "CALENDAR_MONTH", basis: "PER_PERSON" }, id: "m1" }),
      // A range compares by its upper bound ($250), as the budget does, not its $100 lower bound.
      listing({ name: "Range", recurring: { state: "CONFIRMED", min: 10000, max: 25000, period: "WEEKLY", basis: "PER_PERSON" }, id: "r1" }),
      listing({ name: "Zulu conditional", recurring: { state: "CONDITIONAL", max: 5000, period: "WEEKLY" }, id: "c1" }),
      listing({ name: "Echo unknown", id: "u1" }),
      listing({ name: "Cheapest", recurring: weekly(90), id: "z9" }),
    ];
    const sorted = search(supplied, criteria({ sortChoice: "cost" }));
    assert.equal(sorted.sort, "cost");
    assert.deepEqual(sorted.results.map((r) => r.listing.programLocationId), ["pl-z9", "pl-a1", "pl-a2", "pl-b1", "pl-m1", "pl-r1", "pl-u1", "pl-c1"]);
    // The sort key is exactly the amount the budget filter compares.
    const range = sorted.results.find((r) => r.listing.programName === "Range");
    assert.equal(comparableWeeklyCents(range.cost), 25000);
    assert.equal(budgetOutcome(range.cost, 24999), "over");
    assert.equal(comparableWeeklyCents(sorted.results.find((r) => r.listing.programName === "Monthly").cost), 21000);
    assert.equal(comparableWeeklyCents(sorted.results.find((r) => r.listing.programName === "Zulu conditional").cost), null, "a conditional maximum never counts as known");
  });

  it("sorts by most recently reviewed, newest first, breaking ties by name and then ID", () => {
    const at = (iso) => new Date(iso);
    const sorted = search(
      [
        listing({ name: "Older", confirmedAt: at("2026-11-01T17:00:00.000Z"), id: "o1" }),
        listing({ name: "Same day B", confirmedAt: at("2026-11-20T17:00:00.000Z"), id: "s2" }),
        listing({ name: "Same day A", confirmedAt: at("2026-11-20T17:00:00.000Z"), id: "s3" }),
        listing({ name: "same day a", confirmedAt: at("2026-11-20T17:00:00.000Z"), id: "s1" }),
        listing({ name: "Newest", confirmedAt: at("2026-11-24T18:59:59.000Z"), id: "n1" }),
      ],
      criteria({ sortChoice: "reviewed" }),
    );
    assert.equal(sorted.sort, "reviewed");
    assert.deepEqual(sorted.results.map((r) => r.listing.programLocationId), ["pl-n1", "pl-s1", "pl-s3", "pl-s2", "pl-o1"]);
    assert.equal(fmt.sortLabel(sorted.sort), "Most recently reviewed");
  });

  it("orders by the recorded review date and expires by the last confirmation when the two disagree", () => {
    const at = (iso) => new Date(iso);
    // NOW is Nov 24, 2026, 19:00 UTC.
    const supplied = [
      // Reviewed Nov 1, but the provider confirmed unchanged information Nov 22.
      listing({ name: "Old review, new confirmation", reviewedAt: at("2026-11-01T17:00:00.000Z"), confirmedAt: at("2026-11-22T17:00:00.000Z"), id: "a1" }),
      // Reviewed Nov 18, confirmed Nov 19.
      listing({ name: "Newer review", reviewedAt: at("2026-11-18T17:00:00.000Z"), confirmedAt: at("2026-11-19T17:00:00.000Z"), id: "b1" }),
      // Reviewed more than 60 days ago, kept current by a recent confirmation: still shown.
      listing({ name: "Long-ago review", reviewedAt: at("2026-09-01T17:00:00.000Z"), confirmedAt: at("2026-11-20T17:00:00.000Z"), id: "c1" }),
      // A recent review cannot keep a listing whose last confirmation passed day 60.
      listing({ name: "Recent review, expired confirmation", reviewedAt: at("2026-11-23T17:00:00.000Z"), confirmedAt: at("2026-09-20T17:00:00.000Z"), id: "d1" }),
    ];
    const sorted = search(supplied, criteria({ sortChoice: "reviewed" }));
    assert.deepEqual(names(sorted), ["Newer review", "Old review, new confirmation", "Long-ago review"], "review order, not confirmation order");
    assert.equal(fmt.reviewLabel(sorted.results[1].listing), "Reviewed Nov 1, 2026", "the label shows the review, not the Nov 22 confirmation");
    assert.equal(fmt.confirmationLabel(sorted.results[1].listing), "Nov 22, 2026, by a SteadRoute review of its sources");
    assert.ok(!isSearchable(supplied[3], NOW), "expiry follows the confirmation date");
    assert.ok(isSearchable(supplied[2], NOW));
    assert.equal(freshnessExpiresAt(supplied[0]).toISOString(), "2027-01-21T17:00:00.000Z", "day 60 counts from the Nov 22 confirmation, not the Nov 1 review");
    assert.equal(reviewDate(supplied[0]).toISOString(), "2026-11-01T17:00:00.000Z");
  });

  it("puts an unknown review date after known ones in results", () => {
    // A listing can be current (confirmed) without a recorded review date in
    // memory, though the database requires one for publication.
    const supplied = [
      listing({ name: "Unknown A", reviewedAt: null, id: "ua" }),
      listing({ name: "Known old", reviewedAt: new Date("2026-10-01T00:00:00Z"), id: "k1" }),
      listing({ name: "Unknown B", reviewedAt: null, id: "ub" }),
      listing({ name: "Known new", reviewedAt: new Date("2026-11-01T00:00:00Z"), id: "k2" }),
    ];
    const sorted = search(supplied, criteria({ sortChoice: "reviewed" }));
    assert.equal(sorted.counts.total, 4, "confirmed listings are shown whether or not a review date is recorded");
    assert.deepEqual(names(sorted), ["Known new", "Known old", "Unknown A", "Unknown B"]);
    assert.equal(fmt.reviewLabel(supplied[0]), "Review date not recorded");
    assert.deepEqual([...supplied].map((l) => ({ listing: l })).sort(COMPARATORS.reviewed).map((r) => r.listing.programName), ["Known new", "Known old", "Unknown A", "Unknown B"]);
  });

  it("keeps the automatic order unless a person chooses another, and keeps an explicit A to Z choice with or without a destination", () => {
    const read = (fields) => readSearchForm(fields, places);
    assert.equal(effectiveSort(read({ place: "86442" }).criteria), "nearest");
    assert.equal(effectiveSort(read({}).criteria), "name");
    assert.equal(effectiveSort(read({ place: "86442", sort: "name" }).criteria), "name");
    assert.equal(effectiveSort(read({ place: "86442", sort: "cost" }).criteria), "cost");
    assert.equal(effectiveSort(read({ sort: "reviewed" }).criteria), "reviewed");
    // Explicit A to Z is stored even without a destination, so adding a
    // destination in the same Apply keeps alphabetical order.
    assert.equal(read({ sort: "name" }).criteria.sortChoice, "name");
    assert.equal(read({ sort: "" }).criteria.sortChoice, null);
    assert.equal(search(demoListings, read({ place: "86442", radius: "25", sort: "name" }).criteria).sortAutomatic, false);
    assert.deepEqual(names(search(demoListings, read({ place: "86442", radius: "25", sort: "name" }).criteria)), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"]);
    assert.deepEqual(names(search(demoListings, read({ place: "86442", radius: "25" }).criteria)), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"], "the automatic order follows the destination");
    const auto = search(demoListings, read({}).criteria);
    assert.equal(auto.sortAutomatic, true);
    assert.equal(fmt.sortLabel(auto.sort, auto.sortAutomatic), "Program name, A to Z (automatic)");
    const explicit = search(demoListings, read({ sort: "name" }).criteria);
    assert.equal(fmt.sortLabel(explicit.sort, explicit.sortAutomatic), "Program name (A to Z)");
    assert.deepEqual(names(auto), names(explicit), "the same order today, labeled differently");
    // Nearest first is never a stored choice; it is only the automatic order with a destination.
    for (const typed of ["nearest", "distance", "COST", "cost; drop"]) {
      const { criteria: c, errors, values } = read({ place: "86442", sort: typed });
      assert.equal(c, null, typed);
      assert.deepEqual(errors.map((e) => e.field), ["sort"], typed);
      assert.equal(values.sort, "", "the form falls back to the automatic option");
    }
    assert.deepEqual(sortOptionsFor(true).map((o) => [o.value, o.label]), [["", "Nearest first (automatic)"], ["name", "Program name (A to Z)"], ["cost", "Weekly cost (low to high)"], ["reviewed", "Most recently reviewed"]]);
    assert.deepEqual(sortOptionsFor(false).map((o) => [o.value, o.label]), [["", "Program name, A to Z (automatic)"], ["name", "Program name (A to Z)"], ["cost", "Weekly cost (low to high)"], ["reviewed", "Most recently reviewed"]]);
    // A sort never changes which programs match.
    const near = near86442(10);
    for (const sortChoice of [null, "name", "cost", "reviewed"]) {
      assert.deepEqual(names(search(demoListings, { ...near, sortChoice })).sort(), ["Canyon Path Residence", "Desert Crossing Living", "Riverbend Transition House"], String(sortChoice));
    }
  });

  it("carries a chosen sort through the applied field, Cancel and broadening, and never applies nearest without a destination", () => {
    const applied = readSearchForm({ place: "86442", radius: "10", maxWeekly: "140", sort: "cost" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=10&maxWeekly=140&sort=cost");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(parseAppliedCriteria([query, "place=Phoenix"], places), applied, "the first value of a repeated field");
    for (const bad of [undefined, null, 7, { x: 1 }, "sort=nearest", "sort=bogus", `sort=cost&x=${"y".repeat(1600)}`]) assert.equal(parseAppliedCriteria(bad, places), null, String(bad));
    assert.deepEqual(parseAppliedCriteria("", places), readSearchForm({}, places).criteria, "empty is an applied all-of-Arizona search");

    const options = broadeningOptions(demoListings, applied, { now: NOW });
    for (const option of options) assert.deepEqual(option.fields.at(-1), ["sort", "cost"], option.kind);
    const byName = readSearchForm({ place: "86442", radius: "10", maxWeekly: "140", sort: "name" }, places).criteria;
    const allArizona = broadeningOptions(demoListings, byName, { now: NOW }).find((o) => o.kind === "all-arizona");
    assert.equal(allArizona.criteria.sortChoice, "name", "an explicit A to Z choice survives losing the destination");
    assert.deepEqual(allArizona.fields, [["maxWeekly", "140"], ["sort", "name"]]);
    assert.deepEqual(parseAppliedCriteria("sort=name", places).sortChoice, "name");
    // An automatic nearest search broadened to all of Arizona sorts by name, still automatically.
    const nearest = broadeningOptions(demoListings, near86442(10, { maxWeeklyCents: 14000 }), { now: NOW }).find((o) => o.kind === "all-arizona");
    assert.equal(search(demoListings, nearest.criteria).sort, "name");
    assert.equal(search(demoListings, nearest.criteria).sortAutomatic, true);
    assert.ok(!nearest.fields.some(([name]) => name === "sort"));
    // Even if code passes nearest (or an unknown order) without a destination, the default applies.
    assert.equal(search(demoListings, criteria({ sortChoice: "nearest" })).sort, "name");
    assert.equal(search(demoListings, criteria({ sortChoice: "best-match" })).sort, "name");
  });
});

describe("explicit broadening for empty results", () => {
  it("offers a wider radius and all of Arizona, with counts of published programs only", () => {
    const phoenix = criteria({ place: places.lookup("Phoenix").point, placeInput: "Phoenix", radiusMiles: 10 });
    assert.equal(search(demoListings, phoenix).counts.total, 0);
    const options = broadeningOptions(demoListings, phoenix, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.count, o.fields]), [
      ["radius", 0, [["place", "Phoenix"], ["radius", "25"]]],
      ["all-arizona", 4, []],
    ]);
  });

  it("offers each budget choice separately and leaves the applied criteria untouched", () => {
    const tight = near86442(10, { maxWeeklyCents: 14000 });
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.count]), [["radius", 0], ["unknown-cost", 0], ["any-cost", 3], ["all-arizona", 0]]);
    assert.deepEqual(options.find((o) => o.kind === "any-cost").fields, [["place", "86442"], ["radius", "10"]]);
    assert.deepEqual(options.find((o) => o.kind === "unknown-cost").fields, [["place", "86442"], ["radius", "10"], ["maxWeekly", "140"], ["unknownCost", "1"]]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
  });
});

describe("reading the search form", () => {
  it("accepts ZIP, ZIP+4 and city names regardless of case, punctuation or a trailing state", () => {
    for (const input of ["86442", "86442-1234"]) assert.equal(places.lookup(input).point.code, "86442");
    for (const input of ["Bullhead City", "bullhead city, az", "  BULLHEAD   CITY  Arizona", "Bullhead City."]) {
      assert.equal(places.lookup(input).point?.name, "Bullhead City", input);
    }
    assert.equal(normalizeCityName("Lake Havasu City, AZ"), "lake havasu city");
  });

  it("explains unknown places without guessing a location", () => {
    assert.equal(places.lookup("90210").problem, "zip-outside-arizona");
    assert.equal(places.lookup("86999").problem, "zip-outside-arizona", "869 is outside Arizona's 850-865 range");
    assert.equal(places.lookup("85001").problem, "zip-not-listed", "an Arizona ZIP not in the demo list");
    assert.equal(places.lookup("Atlantis").problem, "city-not-listed");
    const form = readSearchForm({ place: "90210" }, places);
    assert.equal(form.criteria, null);
    assert.match(form.errors[0].message, /Arizona only/);
  });

  it("parses budgets in common formats", () => {
    assert.equal(parseDollarsToCents("$1,200.50"), 120050);
    assert.equal(parseDollarsToCents("1,200"), 120000);
    assert.equal(parseDollarsToCents("$ 200"), 20000);
    assert.equal(parseDollarsToCents("  200  "), 20000);
    assert.equal(parseDollarsToCents("175.5"), 17550);
    assert.equal(parseDollarsToCents("200"), 20000);
    assert.equal(parseDollarsToCents("0"), 0);
  });

  it("rejects malformed budgets instead of stripping characters into a different amount", () => {
    const malformed = ["20,00", "2 00", "1,2000", "12,00.50", ",200", "200,", "1,200,50", "1 200", "$2 00", "200.", ".50", "1.234", "abc", "-5", "12e3", "$", "", "$$200", "200$"];
    for (const bad of malformed) assert.equal(parseDollarsToCents(bad), null, JSON.stringify(bad));
    const form = readSearchForm({ maxWeekly: "20,00" }, places);
    assert.equal(form.criteria, null, "a $2,000 budget is never applied from 20,00");
    assert.equal(form.values.maxWeekly, "20,00");
    assert.match(form.errors[0].message, /commas only between thousands/);
  });

  it("reports every invalid field, keeps entries exactly as typed and applies nothing", () => {
    const form = readSearchForm({ place: "Atlantis", radius: "7", maxWeekly: "lots" }, places);
    assert.equal(form.criteria, null);
    assert.deepEqual(form.errors.map((e) => e.field), ["place", "radius", "maxWeekly"]);
    assert.equal(form.values.place, "Atlantis");
    assert.equal(form.values.maxWeekly, "lots");
    assert.equal(form.values.radius, "10", "an invalid radius falls back to the default choice in the form");
    assert.match(readSearchForm({ maxWeekly: "10000.01" }, places).errors[0].message, /\$10,000 or less/);
    assert.match(readSearchForm({ place: "x".repeat(81) }, places).errors[0].message, /80 characters or fewer/);
  });

  it("applies the budget's unknown-cost choice only with a budget, and ignores radius without a place", () => {
    assert.equal(readSearchForm({ unknownCost: "1" }, places).criteria.includeUnknownCost, false);
    assert.equal(readSearchForm({ unknownCost: "1", maxWeekly: "200" }, places).criteria.includeUnknownCost, true);
    const noPlace = readSearchForm({ radius: "25" }, places).criteria;
    assert.equal(noPlace.radiusMiles, null);
    assert.equal(toQueryString(noPlace), "");
  });

  it("uses the first of repeated parameters and ignores non-text values", () => {
    assert.equal(readSearchForm({ place: ["86442", "Phoenix"] }, places).criteria.place.code, "86442");
    assert.equal(readSearchForm({ place: { nested: "x" } }, places).criteria.place, null);
  });

  it("round-trips applied criteria through the canonical query string", () => {
    const applied = readSearchForm({ place: "bullhead city, az", radius: "25", maxWeekly: "$175.50", unknownCost: "on" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=Bullhead+City&radius=25&maxWeekly=175.50&unknownCost=1");
    assert.deepEqual(readSearchForm(Object.fromEntries(new URLSearchParams(query)), places).criteria, applied);
    assert.deepEqual(formFields(applied), [["place", "Bullhead City"], ["radius", "25"], ["maxWeekly", "175.50"], ["unknownCost", "1"]]);
  });
});

describe("day-60 publication freshness (PRD section 9)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const EXPIRY = new Date(CONFIRMED.getTime() + 60 * DAY);
  const JUST_BEFORE = new Date(EXPIRY.getTime() - 1);
  const at = (now) => (listings, c) => searchListings(listings, c, { now });

  it("hides a listing from the moment day 60 arrives, for provider and research listings alike", () => {
    assert.equal(FRESHNESS_DAYS, 60);
    const provider = listing({ name: "Provider listing", listingType: "PROVIDER_MANAGED", point: pointAt(ZIP_86442, 1), recurring: weekly(100) });
    const research = listing({ name: "Research listing", listingType: "RESEARCH", point: pointAt(ZIP_86442, 2), recurring: weekly(100) });
    assert.equal(freshnessExpiresAt(provider).getTime(), EXPIRY.getTime());
    for (const [now, expected] of [
      [JUST_BEFORE, ["Provider listing", "Research listing"]],
      [EXPIRY, []],
      [new Date(EXPIRY.getTime() + DAY), []],
    ]) {
      assert.deepEqual(names(at(now)([provider, research], near86442(10))), expected, now.toISOString());
      assert.deepEqual(names(at(now)([provider, research], criteria())), expected, `${now.toISOString()} without a destination`);
      assert.equal(isFresh(provider, now), expected.length > 0);
      assert.equal(isFresh(research, now), expected.length > 0);
    }
  });

  it("keeps each listing's own clock: a newer confirmation stays visible", () => {
    const older = listing({ name: "Older", confirmedAt: CONFIRMED, recurring: weekly(100) });
    const newer = listing({ name: "Newer", confirmedAt: new Date(CONFIRMED.getTime() + 10 * DAY), recurring: weekly(100) });
    assert.deepEqual(names(at(EXPIRY)([older, newer], criteria())), ["Newer"]);
  });

  it("leaves expired listings out of every count, including broadening counts", () => {
    const fresh = listing({ name: "Fresh", confirmedAt: new Date(CONFIRMED.getTime() + 30 * DAY), point: pointAt(ZIP_86442, 20), recurring: weekly(100) });
    const expired = listing({ name: "Expired", point: pointAt(ZIP_86442, 20), recurring: weekly(100) });
    const empty = near86442(10);
    assert.equal(at(EXPIRY)([fresh, expired], empty).counts.total, 0);
    const options = broadeningOptions([fresh, expired], empty, { now: EXPIRY });
    assert.equal(options.find((o) => o.kind === "radius").count, 1, "only the fresh listing is counted at 25 miles");
    assert.equal(options.find((o) => o.kind === "all-arizona").count, 1);
    const beforeExpiry = broadeningOptions([fresh, expired], empty, { now: JUST_BEFORE });
    assert.equal(beforeExpiry.find((o) => o.kind === "all-arizona").count, 2);
  });

  it("never shows a published listing whose confirmation date is missing, and requires a clock", () => {
    const undated = listing({ name: "Undated", confirmedAt: null, recurring: weekly(100) });
    assert.equal(isFresh(undated, NOW), false);
    assert.equal(at(NOW)([undated], criteria()).counts.total, 0);
    assert.throws(() => searchListings([undated], criteria()), TypeError, "no silent fallback to an unchecked search");
    assert.throws(() => isFresh(undated, "2026-11-24"), TypeError);
  });

  it("computes the database cutoff so queries keep only confirmations after it", () => {
    assert.equal(freshnessCutoff(EXPIRY).getTime(), CONFIRMED.getTime(), "at expiry the confirmation equals the cutoff, so it is excluded");
    assert.ok(freshnessCutoff(JUST_BEFORE).getTime() < CONFIRMED.getTime(), "just before expiry the confirmation is after the cutoff");
  });

  it("runs the fictional demo on a fixed, labeled simulated date so it stays reproducible", async () => {
    const demo = createDemoCatalog();
    assert.equal(demo.simulatedDate.getTime(), DEMO_AS_OF.getTime());
    assert.equal(demo.now().getTime(), DEMO_AS_OF.getTime(), "independent of the real date");
    const listings = await demo.listPublished();
    assert.equal(searchListings(listings, criteria(), { now: demo.now() }).counts.total, 4);
    const fixtureExpiry = new Date(Math.min(...listings.map((l) => freshnessExpiresAt(l).getTime())));
    assert.equal(fixtureExpiry.toISOString(), "2027-01-18T17:00:00.000Z");
    const beforeDemo = createDemoCatalog({ asOf: new Date(fixtureExpiry.getTime() - 1) });
    const atDemoExpiry = createDemoCatalog({ asOf: fixtureExpiry });
    assert.equal(searchListings(listings, criteria(), { now: beforeDemo.now() }).counts.total, 4);
    assert.equal(searchListings(listings, criteria(), { now: atDemoExpiry.now() }).counts.total, 0);
  });
});
