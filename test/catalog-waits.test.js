// Waiting-period and intake filters (PRD section 10, restrictions and intake
// status): typed facts only, inclusive maximums in days, zero as confirmed
// immediate access, unknown/conditional/indefinite never a strict match
// unless explicitly included and marked, "accepting applications" matching
// that status alone, and the form, applied-field and broadening round trips.
// Every search runs with an explicit, controlled clock.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createPlaceIndex } from "../src/catalog/reference-points.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, formValuesFor, parseAppliedCriteria } from "../src/catalog/search.js";
import { normalizeWait, waitsFrom, waitOutcome, noWaitLimits, parseWaitDays, UNKNOWN_WAIT, WAIT_ACTIVITIES, MAX_WAIT_DAYS } from "../src/catalog/waits.js";
import * as fmt from "../src/catalog/format.js";

const NOW = DEMO_AS_OF;
const places = createPlaceIndex();
const ZIP = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
const names = (outcome) => outcome.results.map((r) => r.listing.programName);
const limits = (overrides = {}) => Object.freeze({ ...noWaitLimits(), ...overrides });
const criteria = (overrides = {}) => ({ place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: limits(), includeUnknownWaits: false, acceptingOnly: false, sortChoice: null, ...overrides });
const near = (radiusMiles, overrides = {}) => criteria({ place: ZIP, placeInput: "86442", radiusMiles, ...overrides });
const search = (listings, c) => searchListings(listings, c, { now: NOW });
const pl = data.ids.programLocations;

let nextId = 0;
function listing({ name, intakeStatus = "UNKNOWN", waits = [] } = {}) {
  nextId += 1;
  const key = `w${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: { id: `lv-${key}`, status: "PUBLISHED", listingType: "RESEARCH", intakeStatus, lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z"), reviewedAt: new Date("2026-11-19T17:00:00.000Z") },
    programLocationId: `pl-${key}`,
    program: { name: name ?? `Program ${key}`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Test organization (fictional)", isFictional: true },
    location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true },
    waits,
  });
}
const visitors = (state, days = null, note = null) => [{ activity: "VISITORS", state, days, note }];

describe("typed waiting-period facts", () => {
  it("treats a missing, incomplete or malformed wait as unknown", () => {
    assert.deepEqual(waitsFrom([]), { WORK_START: UNKNOWN_WAIT, PERSONAL_OUTINGS: UNKNOWN_WAIT, VISITORS: UNKNOWN_WAIT, PHONE_USE: UNKNOWN_WAIT });
    for (const row of [
      { activity: "VISITORS", state: "CONFIRMED", days: null },
      { activity: "VISITORS", state: "CONFIRMED", days: -1 },
      { activity: "VISITORS", state: "CONFIRMED", days: MAX_WAIT_DAYS + 1 },
      { activity: "VISITORS", state: "CONFIRMED", days: 7.5 },
      { activity: "VISITORS", state: "CONFIRMED", days: "7" },
      { activity: "VISITORS", state: "CONDITIONAL", days: null, note: "   " },
      { activity: "VISITORS", state: "INDEFINITE", days: null, note: null },
      { activity: "VISITORS", state: "SOMETIMES", days: 3 },
    ]) {
      assert.deepEqual(normalizeWait(row), UNKNOWN_WAIT, JSON.stringify(row));
    }
    assert.ok(!("CURFEW" in waitsFrom([{ activity: "CURFEW", state: "CONFIRMED", days: 1 }])), "unrecognized activities are ignored");
    assert.deepEqual(normalizeWait({ state: "CONFIRMED", days: 0, note: "  Overnight shifts require staff approval.  " }), { state: "CONFIRMED", days: 0, note: "Overnight shifts require staff approval." });
    assert.deepEqual(normalizeWait({ state: "INDEFINITE", days: null, note: "Until staff approval" }), { state: "INDEFINITE", days: null, note: "Until staff approval" });
  });

  it("matches an inclusive maximum only with a confirmed number of days", () => {
    const confirmed = (days) => ({ state: "CONFIRMED", days, note: null });
    assert.equal(waitOutcome(confirmed(0), 0), "within", "zero is confirmed immediate access");
    assert.equal(waitOutcome(confirmed(1), 0), "over");
    assert.equal(waitOutcome(confirmed(7), 7), "within", "exact limit is included");
    assert.equal(waitOutcome(confirmed(8), 7), "over");
    assert.equal(waitOutcome(confirmed(0), 90), "within");
    for (const wait of [UNKNOWN_WAIT, { state: "CONDITIONAL", days: null, note: "By arrangement" }, { state: "INDEFINITE", days: null, note: "No set time" }, undefined, null]) {
      assert.equal(waitOutcome(wait, 365), "unconfirmed", JSON.stringify(wait));
    }
  });

  it("loads each fixture's typed waits from its published version only", () => {
    const byName = Object.fromEntries(demoListings.map((l) => [l.programName, l.waits]));
    assert.deepEqual(byName["Canyon Path Residence"].VISITORS, { state: "CONFIRMED", days: 7, note: null });
    assert.deepEqual(byName["Riverbend Transition House"].VISITORS, { state: "CONFIRMED", days: 14, note: null });
    assert.deepEqual(byName["Desert Crossing Living"].WORK_START, { state: "CONFIRMED", days: 0, note: "Overnight shifts require staff approval." });
    assert.equal(byName["Desert Crossing Living"].VISITORS.state, "CONDITIONAL");
    assert.deepEqual(byName["Mesa Grove House"].WORK_START, UNKNOWN_WAIT, "an explicit UNKNOWN row");
    for (const waits of Object.values(byName)) assert.deepEqual(waits.PHONE_USE, UNKNOWN_WAIT, "no listing has a typed phone-use wait");
  });
});

describe("waiting-period filters", () => {
  it("includes Canyon Path and excludes Riverbend at a 7-day visitor maximum, and includes both at 14", () => {
    assert.deepEqual(names(search(demoListings, near(25, { maxWaitDays: limits({ VISITORS: 7 }) }))), ["Canyon Path Residence"]);
    assert.deepEqual(names(search(demoListings, near(25, { maxWaitDays: limits({ VISITORS: 14 }) }))), ["Canyon Path Residence", "Riverbend Transition House"]);
    assert.deepEqual(names(search(demoListings, near(25, { maxWaitDays: limits({ VISITORS: 13 }) }))), ["Canyon Path Residence"], "one day under Riverbend's 14");
    assert.deepEqual(names(search(demoListings, near(25, { maxWaitDays: limits({ VISITORS: 6 }) }))), [], "one day under Canyon Path's 7");
  });

  it("requires confirmed immediate access for a zero maximum, keeping work start separate from shift limits", () => {
    const outcome = search(demoListings, near(25, { maxWaitDays: limits({ WORK_START: 0 }) }));
    assert.deepEqual(names(outcome), ["Canyon Path Residence", "Desert Crossing Living"]);
    const desert = outcome.results.find((r) => r.listing.programName === "Desert Crossing Living");
    assert.equal(desert.listing.waits.WORK_START.note, "Overnight shifts require staff approval.", "the overnight limit is still shown");
    assert.deepEqual(desert.unconfirmedWaits, [], "a confirmed match, not an included unknown");
  });

  it("never treats unknown, conditional or indefinite waits as matches unless explicitly included, and then marks them", () => {
    const indefinite = listing({ name: "Indefinite visits", waits: visitors("INDEFINITE", null, "Visits only after a phase review; no set time.") });
    const conditional = listing({ name: "Conditional visits", waits: visitors("CONDITIONAL", null, "By arrangement") });
    const missing = listing({ name: "No typed visits" });
    const confirmed = listing({ name: "Confirmed visits", waits: visitors("CONFIRMED", 3) });
    const strict = search([indefinite, conditional, missing, confirmed], criteria({ maxWaitDays: limits({ VISITORS: 365 }) }));
    assert.deepEqual(names(strict), ["Confirmed visits"], "even the longest limit needs a confirmed number of days");
    const included = search([indefinite, conditional, missing, confirmed], criteria({ maxWaitDays: limits({ VISITORS: 365 }), includeUnknownWaits: true }));
    assert.deepEqual(names(included), ["Conditional visits", "Confirmed visits", "Indefinite visits", "No typed visits"]);
    for (const r of included.results) assert.deepEqual(r.unconfirmedWaits, r.listing.programName === "Confirmed visits" ? [] : ["VISITORS"], r.listing.programName);
    assert.equal(included.counts.unconfirmedWait, 3);
    // Including unconfirmed waits never admits a confirmed wait over the limit.
    const over = listing({ name: "Thirty-day visits", waits: visitors("CONFIRMED", 30) });
    assert.deepEqual(names(search([over], criteria({ maxWaitDays: limits({ VISITORS: 14 }), includeUnknownWaits: true }))), []);
    // On the fixtures: Desert Crossing (conditional) and Mesa Grove (unknown) join only when included.
    const fixtures = search(demoListings, near(25, { maxWaitDays: limits({ VISITORS: 7 }), includeUnknownWaits: true }));
    assert.deepEqual(names(fixtures), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
  });

  it("matches on typed facts only, never the reviewed display wording", async () => {
    // Remove Canyon Path's typed visitor wait; its profile statement still says "Visits allowed after 7 days".
    const canyonVisitors = data.listingWaitPeriods.find((w) => w.listingVersionId === data.listingVersions.find((v) => v.programLocationId === pl.canyon && v.status === "PUBLISHED").id && w.activity === "VISITORS");
    const catalog = createDemoCatalog({ data: { ...data, listingWaitPeriods: data.listingWaitPeriods.filter((w) => w !== canyonVisitors) } });
    const profile = await catalog.getProfile(pl.canyon);
    assert.equal(profile.facts.VISITORS.statement, "Visits allowed after 7 days", "the display statement is unchanged");
    assert.equal(profile.listing.waits.VISITORS.state, "UNKNOWN");
    assert.deepEqual(names(search(await catalog.listPublished(), near(25, { maxWaitDays: limits({ VISITORS: 7 }) }))), [], "a statement is never parsed into a match");
  });

  it("ignores waits recorded on a superseded version", async () => {
    const superseded = data.listingVersions.find((v) => v.programLocationId === pl.canyon && v.status === "SUPERSEDED");
    const catalog = createDemoCatalog({ data: { ...data, listingWaitPeriods: [...data.listingWaitPeriods, { id: "w-old", listingVersionId: superseded.id, activity: "PHONE_USE", state: "CONFIRMED", days: 0, note: null }] } });
    const canyon = (await catalog.listPublished()).find((l) => l.programLocationId === pl.canyon);
    assert.deepEqual(canyon.waits.PHONE_USE, UNKNOWN_WAIT);
    assert.deepEqual(names(search(await catalog.listPublished(), criteria({ maxWaitDays: limits({ PHONE_USE: 0 }) }))), []);
  });

  it("combines waits with destination, budget, intake and sort", () => {
    const loose = near(25, { maxWeeklyCents: 20000, maxWaitDays: limits({ WORK_START: 14, VISITORS: 14 }), sortChoice: "cost" });
    assert.deepEqual(names(search(demoListings, loose)), ["Riverbend Transition House", "Canyon Path Residence"], "cost order among matches");
    assert.deepEqual(names(search(demoListings, { ...loose, maxWaitDays: limits({ WORK_START: 0, VISITORS: 14 }) })), ["Canyon Path Residence"]);
    assert.deepEqual(names(search(demoListings, { ...loose, acceptingOnly: true })), ["Canyon Path Residence"]);
    assert.deepEqual(names(search(demoListings, { ...loose, maxWaitDays: limits({ WORK_START: 14, VISITORS: 14, PERSONAL_OUTINGS: 7 }) })), ["Canyon Path Residence"], "every applied limit must hold");
  });
});

describe("accepting applications filter", () => {
  it("matches only the accepting status, for all four intake statuses, and is never relaxed by inclusion choices", () => {
    const listings = ["ACCEPTING_APPLICATIONS", "WAITLIST_ONLY", "NOT_ACCEPTING", "UNKNOWN"].map((intakeStatus) => listing({ name: intakeStatus, intakeStatus }));
    assert.deepEqual(names(search(listings, criteria({ acceptingOnly: true }))), ["ACCEPTING_APPLICATIONS"]);
    assert.deepEqual(names(search(listings, criteria({ acceptingOnly: true, maxWaitDays: limits({ VISITORS: 90 }), includeUnknownWaits: true, maxWeeklyCents: 100000, includeUnknownCost: true }))), ["ACCEPTING_APPLICATIONS"]);
    assert.equal(search(listings, criteria()).counts.total, 4, "without the filter every status is shown");
    assert.deepEqual(names(search(demoListings, criteria({ acceptingOnly: true }))), ["Canyon Path Residence"]);
  });
});

describe("reading and carrying the new filters", () => {
  it("accepts any nonnegative whole number of days up to the PostgreSQL integer limit, for every activity", () => {
    const ok = readSearchForm({ waitWork: "0", waitOutings: "10", waitVisitors: "366", waitPhone: "2147483647", accepting: "1", waitUnknown: "on" }, places);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.criteria.maxWaitDays, { WORK_START: 0, PERSONAL_OUTINGS: 10, VISITORS: 366, PHONE_USE: MAX_WAIT_DAYS });
    assert.equal(MAX_WAIT_DAYS, 2147483647);
    assert.equal(ok.criteria.includeUnknownWaits, true);
    assert.equal(ok.criteria.acceptingOnly, true);
    assert.deepEqual(readSearchForm({ waitVisitors: "" }, places).criteria.maxWaitDays.VISITORS, null, "blank is any wait");
    assert.deepEqual(parseWaitDays("0"), { days: 0 }, "zero is immediately");
    for (const [typed, days] of [["1", 1], [" 10 ", 10], ["007", 7], ["0000", 0], ["2147483647", 2147483647], ["0002147483647", 2147483647]]) {
      assert.deepEqual(parseWaitDays(typed), { days }, JSON.stringify(typed));
    }
    for (const { field, activity } of WAIT_ACTIVITIES) {
      assert.equal(readSearchForm({ [field]: "13" }, places).criteria.maxWaitDays[activity], 13, field);
    }
  });

  it("rejects negative, fractional, malformed and oversized maximums, keeping exactly what was typed", () => {
    const malformed = ["-1", "-0", "10.5", "7.0", ".5", "1e3", "+7", "ten", "10 days", "1 0", "1,000", "0x10", "Infinity", "NaN", "10\t5"];
    for (const typed of malformed) assert.deepEqual(parseWaitDays(typed), { problem: "format" }, JSON.stringify(typed));
    const oversized = ["2147483648", "9999999999", "99999999999999999999", "10000000000000000000000000000000"];
    for (const typed of oversized) assert.deepEqual(parseWaitDays(typed), { problem: "too-large" }, typed);

    const bad = readSearchForm({ waitWork: "-1", waitOutings: "10.5", waitVisitors: "ten", waitPhone: "2147483648" }, places);
    assert.equal(bad.criteria, null);
    assert.deepEqual(bad.errors.map((e) => e.field), ["waitWork", "waitOutings", "waitVisitors", "waitPhone"]);
    assert.equal(bad.errors[2].message, "Enter the most days you would wait for visitors as a whole number, such as 0, 10 or 30, or leave it blank for any wait.");
    assert.equal(bad.errors[3].message, "Enter 2,147,483,647 days or fewer for phone use, or leave it blank for any wait.");
    assert.deepEqual([bad.values.waitWork, bad.values.waitOutings, bad.values.waitVisitors, bad.values.waitPhone], ["-1", "10.5", "ten", "2147483648"], "the typed values are kept");
    // After a valid search the form shows the canonical number.
    assert.equal(readSearchForm({ waitVisitors: "007" }, places).values.waitVisitors, "7");
  });

  it("includes visitor waits of 9 and 10 days and excludes 11 at a 10-day maximum", () => {
    const supplied = [9, 10, 11].map((days) => listing({ name: `${days} days`, waits: visitors("CONFIRMED", days) }));
    const applied = readSearchForm({ waitVisitors: "10" }, places).criteria;
    assert.deepEqual(names(search(supplied, applied)), ["10 days", "9 days"]);
    assert.deepEqual(fmt.appliedCriteria(applied).at(-1), "Visitors: within 10 days");
  });

  it("stores and matches a 366-day confirmed wait with no one-year cap", () => {
    const yearPlus = listing({ name: "366-day visits", waits: visitors("CONFIRMED", 366) });
    assert.deepEqual(yearPlus.waits.VISITORS, { state: "CONFIRMED", days: 366, note: null }, "normalized, not turned into unknown");
    assert.deepEqual(names(search([yearPlus], criteria({ maxWaitDays: limits({ VISITORS: 365 }) }))), [], "over a 365-day limit");
    assert.deepEqual(names(search([yearPlus], criteria({ maxWaitDays: limits({ VISITORS: 366 }) }))), ["366-day visits"], "exactly at the limit");
    assert.deepEqual(names(search([yearPlus], criteria({ maxWaitDays: limits({ VISITORS: MAX_WAIT_DAYS }) }))), ["366-day visits"]);
    assert.deepEqual(normalizeWait({ state: "CONFIRMED", days: MAX_WAIT_DAYS }), { state: "CONFIRMED", days: MAX_WAIT_DAYS, note: null });
    assert.equal(fmt.waitValue("VISITORS", yearPlus.waits.VISITORS).text, "Allowed after 366 days");
  });

  it("includes unconfirmed waits only alongside a wait limit, like unconfirmed costs with a budget", () => {
    assert.equal(readSearchForm({ waitUnknown: "1" }, places).criteria.includeUnknownWaits, false);
    assert.equal(readSearchForm({ waitUnknown: "1", waitPhone: "30" }, places).criteria.includeUnknownWaits, true);
  });

  it("round-trips through the applied field with the sort kept last", () => {
    const applied = readSearchForm({ place: "86442", radius: "25", maxWeekly: "300", waitWork: "0", waitVisitors: "14", waitUnknown: "1", accepting: "1", sort: "cost" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=25&maxWeekly=300&waitWork=0&waitVisitors=14&waitUnknown=1&accepting=1&sort=cost");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(formFields(applied).at(-1), ["sort", "cost"]);
    assert.deepEqual(formValuesFor(applied), { place: "86442", radius: "25", maxWeekly: "300", unknownCost: false, waitWork: "0", waitOutings: "", waitVisitors: "14", waitPhone: "", waitUnknown: true, accepting: true, householdAlone: false, partner: false, childrenUnder5: "", children5to12: "", children13to17: "", otherMembers: "", needChildcare: false, needParenting: false, needReunification: false, familyUnknown: false, entryNoJob: false, shiftEvening: false, shiftOvernight: false, shiftWeekend: false, shiftVariable: false, needEmploymentAssistance: false, needJobTraining: false, employmentUnknown: false, needWorkRides: false, needAppointmentRides: false, needTransitPass: false, needNearbyTransit: false, transportUnknown: false, stepFree: false, groundFloor: false, elevator: false, rollInShower: false, showerSeat: false, grabBars: false, wideBathDoor: false, writtenInstructions: false, largePrint: false, signInterpreter: false, textContact: false, accessibilityUnknown: false, aidGrant: false, aidPaymentPlan: false, aidCounseling: false, aidTreatment: false, aidMedical: false, aidUnknown: false, sort: "cost" });
    for (const tampered of ["waitVisitors=-5", "waitVisitors=10.5", "waitVisitors=2147483648"]) assert.equal(parseAppliedCriteria(tampered, places), null, `${tampered}: a tampered applied field counts as no previous search`);
    assert.equal(parseAppliedCriteria("waitVisitors=10", places).maxWaitDays.VISITORS, 10, "a custom limit survives the applied field");
    assert.deepEqual(toQueryString(readSearchForm({}, places).criteria), "", "no new fields when nothing is chosen");
  });
});

describe("broadening with waiting-period and intake filters", () => {
  it("offers counted choices to include unconfirmed waits, remove each limit or allow any intake", () => {
    const tight = near(10, { maxWaitDays: limits({ VISITORS: 0, PHONE_USE: 7 }), acceptingOnly: true });
    assert.equal(search(demoListings, tight).counts.total, 0);
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.label, o.count]), [
      ["radius", "Search within 25 miles of ZIP 86442", 0],
      ["unknown-waits", "Also show programs whose waiting periods are not confirmed", 0],
      ["any-wait-VISITORS", "Remove the visitors waiting-period limit", 0],
      ["any-wait-PHONE_USE", "Remove the phone use waiting-period limit", 0],
      ["any-intake", "Include programs with any intake status", 0],
      ["all-arizona", "Search all of Arizona, without a city or ZIP", 0],
    ]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
    const visitorsOnly = near(10, { maxWaitDays: limits({ VISITORS: 0 }) });
    const counted = Object.fromEntries(broadeningOptions(demoListings, visitorsOnly, { now: NOW }).map((o) => [o.kind, o]));
    assert.equal(counted["unknown-waits"].count, 1, "Desert Crossing's conditional visits, marked");
    assert.equal(counted["any-wait-VISITORS"].count, 3);
    assert.deepEqual(counted["any-wait-VISITORS"].fields, [["place", "86442"], ["radius", "10"]]);
    assert.deepEqual(counted["unknown-waits"].fields, [["place", "86442"], ["radius", "10"], ["waitVisitors", "0"], ["waitUnknown", "1"]]);
  });
});

describe("waiting-period wording", () => {
  it("describes typed waits and applied limits without reading display text", () => {
    assert.equal(fmt.waitValue("WORK_START", { state: "CONFIRMED", days: 0, note: null }).text, "May begin immediately");
    assert.equal(fmt.waitValue("WORK_START", { state: "CONFIRMED", days: 14, note: null }).text, "May begin after 14 days");
    assert.equal(fmt.waitValue("VISITORS", { state: "CONFIRMED", days: 1, note: null }).text, "Allowed after 1 day");
    assert.equal(fmt.waitValue("VISITORS", { state: "CONFIRMED", days: 0, note: null }).text, "Allowed immediately");
    assert.deepEqual(fmt.waitValue("VISITORS", { state: "CONDITIONAL", days: null, note: "By arrangement with staff." }), { text: "Depends on conditions", detail: "By arrangement with staff." });
    assert.deepEqual(fmt.waitValue("PHONE_USE", { state: "INDEFINITE", days: null, note: "Phones are held until staff approval." }), { text: "Waiting period has no set end", detail: "Phones are held until staff approval." });
    assert.deepEqual(fmt.waitValue("PHONE_USE", UNKNOWN_WAIT), { text: "Not yet confirmed", detail: null });
    assert.deepEqual(fmt.waitValue("WORK_START", { state: "CONFIRMED", days: 0, note: "Overnight shifts require staff approval." }), { text: "May begin immediately", detail: "Overnight shifts require staff approval." });
    const applied = near(25, { maxWaitDays: limits({ WORK_START: 0, VISITORS: 7 }), includeUnknownWaits: true, acceptingOnly: true });
    assert.deepEqual(fmt.appliedCriteria(applied), ["Within 25 miles of ZIP 86442", "Any weekly cost", "Work: immediately", "Visitors: within 7 days", "Unconfirmed waiting periods included", "Accepting applications only"]);
    assert.equal(fmt.waitNouns(["VISITORS", "PHONE_USE", "WORK_START"]), "work, visitors and phone use");
  });
});
