// Accessibility filters (PRD section 10, accessibility): individual typed
// features with a stated scope, every selected feature matching a confirmed
// fact, confirmed incompatibilities always excluded, unknown or conditional
// facts only by explicit and flagged inclusion, features never implying one
// another (a ground-floor room is not a step-free route or an elevator, and
// step-free entry says nothing about the bathroom), preferences about features
// only, and the form, applied-field, request-limit and broadening round trips.
// Records beyond the seed fixtures are clearly fictional test records.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createPlaceIndex } from "../src/catalog/reference-points.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, formValuesFor, parseAppliedCriteria, MAX_APPLIED_LENGTH } from "../src/catalog/search.js";
import { accessibilityFrom, accessOutcome, normalizeAccessFact, noAccessRequest, requestedAccessTopics, accessTopicsIn, ACCESS_TOPICS, ACCESS_TOPIC_DEFS, ACCESS_GROUPS } from "../src/catalog/accessibility.js";
import { noFamilyRequest } from "../src/catalog/family.js";
import { noEmploymentRequest, EMPLOYMENT_TOPIC_DEFS } from "../src/catalog/employment.js";
import { noTransportRequest, TRANSPORT_TOPIC_DEFS } from "../src/catalog/transportation.js";
import { noWaitLimits } from "../src/catalog/waits.js";
import { MAX_FORM_FIELDS } from "../src/routes/search.js";
import * as fmt from "../src/catalog/format.js";

const NOW = DEMO_AS_OF;
const places = createPlaceIndex();
const ZIP = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
const names = (outcome) => outcome.results.map((r) => r.listing.programName);
const request = (overrides = {}) => Object.freeze({ ...noAccessRequest(), ...overrides });
const criteria = (overrides = {}) => ({ place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: Object.freeze(noWaitLimits()), includeUnknownWaits: false, acceptingOnly: false, family: noFamilyRequest(), includeUnknownFamily: false, employment: noEmploymentRequest(), includeUnknownEmployment: false, transport: noTransportRequest(), includeUnknownTransport: false, accessibility: request(), includeUnknownAccessibility: false, sortChoice: null, ...overrides });
const near = (radiusMiles, overrides = {}) => criteria({ place: ZIP, placeInput: "86442", radiusMiles, ...overrides });
const search = (listings, c) => searchListings(listings, c, { now: NOW });

// A clearly fictional test record with the given accessibility facts.
let nextId = 0;
function fictional(name, accessibility = []) {
  nextId += 1;
  const key = `a${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: { id: `lv-${key}`, status: "PUBLISHED", listingType: "RESEARCH", intakeStatus: "UNKNOWN", lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z"), reviewedAt: new Date("2026-11-19T17:00:00.000Z") },
    programLocationId: `pl-${key}`,
    program: { name: `${name} (fictional test record)`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Fictional Test Housing Organization", isFictional: true },
    location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true },
    accessibility,
  });
}
const row = (topic, state, extra = {}) => ({ topic, state, scope: null, note: null, ...extra });
const available = (topic, scope = "Throughout the program", extra) => row(topic, "AVAILABLE", { scope, ...extra });
const notAvailable = (topic, extra) => row(topic, "NOT_AVAILABLE", extra);
const conditional = (topic, scope, note) => row(topic, "CONDITIONAL", { scope, note });
const outcomeOf = (facts, selected) => accessOutcome(accessibilityFrom(facts), request(selected));
const label = (listings) => names(listings).map((n) => n.replace(" (fictional test record)", ""));
const byName = (name) => demoListings.find((l) => l.programName === name);

describe("typed accessibility facts", () => {
  it("offers specific feature labels in three groups, and no diagnoses or broad claims", () => {
    assert.deepEqual(ACCESS_TOPIC_DEFS.map((d) => d.label), [
      "Step-free entry", "Ground-floor access", "Elevator access",
      "Roll-in shower", "Shower seat", "Grab bars", "Wide bathroom doorway",
      "Written instructions available", "Large-print materials available", "Sign language interpreter available", "Text-based contact available",
    ]);
    assert.deepEqual(ACCESS_GROUPS.map((g) => g.title), ["Entry and movement", "Bathroom features", "Communication"]);
    assert.deepEqual(ACCESS_GROUPS.map((g) => accessTopicsIn(g.key).length), [3, 4, 4]);
    for (const d of ACCESS_TOPIC_DEFS) assert.doesNotMatch(`${d.label} ${d.noun} ${d.field}`, /disab|diagnos|wheelchair user|complian|ADA|accessible program|fully accessible/i, d.topic);
  });

  it("treats missing, incomplete or malformed facts as unknown, never as a confirmed feature", () => {
    const unknown = { state: "UNKNOWN", scope: null, note: null };
    assert.deepEqual(Object.keys(accessibilityFrom([])), ACCESS_TOPICS);
    for (const fact of Object.values(accessibilityFrom([]))) assert.deepEqual(fact, unknown);
    for (const bad of [
      row("ROLL_IN_SHOWER", "AVAILABLE"),
      row("ROLL_IN_SHOWER", "AVAILABLE", { scope: "   " }),
      row("ROLL_IN_SHOWER", "CONDITIONAL", { scope: "One room" }),
      row("ROLL_IN_SHOWER", "CONDITIONAL", { note: "By request." }),
      row("ROLL_IN_SHOWER", "CONDITIONAL", { scope: "One room", note: "  " }),
      row("ROLL_IN_SHOWER", "SOMETIMES", { scope: "One room" }),
      { topic: "ROLL_IN_SHOWER" },
      row("WHEELCHAIR_ACCESS", "AVAILABLE", { scope: "All" }),
      row("STEP_FREE_ENTRY", "UNKNOWN", { scope: "Entry", note: "Source is silent" }),
      null,
    ]) assert.deepEqual(normalizeAccessFact(bad), unknown, JSON.stringify(bad));
    assert.deepEqual(Object.keys(accessibilityFrom([row("WHEELCHAIR_ACCESS", "AVAILABLE", { scope: "All" }), available("GRAB_BARS")])), ACCESS_TOPICS, "an unknown feature never adds a key");
  });

  it("keeps the stated scope and condition, trimmed, and drops them from a refusal", () => {
    assert.deepEqual(normalizeAccessFact(available("ROLL_IN_SHOWER", "  One accessible room  ", { note: "  Reserved on request.  " })), { state: "AVAILABLE", scope: "One accessible room", note: "Reserved on request." });
    assert.deepEqual(normalizeAccessFact(conditional("SIGN_LANGUAGE_INTERPRETER", "Intake appointments", "Needs three days notice.")), { state: "CONDITIONAL", scope: "Intake appointments", note: "Needs three days notice." });
    assert.deepEqual(normalizeAccessFact(notAvailable("ELEVATOR_ACCESS", { scope: "Whole building", note: "Two-story building without an elevator." })), { state: "NOT_AVAILABLE", scope: null, note: "Two-story building without an elevator." });
  });

  it("reads the seed rows without turning them into broad claims", () => {
    const canyon = byName("Canyon Path Residence").accessibility;
    assert.deepEqual(canyon.STEP_FREE_ENTRY, { state: "AVAILABLE", scope: "Entry (extent not specified in the reviewed listing)", note: null });
    for (const topic of ["ROLL_IN_SHOWER", "SHOWER_SEAT", "GRAB_BARS", "WIDE_BATHROOM_DOORWAY"]) assert.equal(canyon[topic].state, "UNKNOWN", `Canyon Path ${topic}`);
    const desert = byName("Desert Crossing Living").accessibility;
    assert.deepEqual(desert.GROUND_FLOOR_ACCESS, { state: "AVAILABLE", scope: "A ground-floor room", note: null });
    assert.equal(desert.STEP_FREE_ENTRY.state, "UNKNOWN", "a ground-floor room is not a step-free route");
    assert.equal(desert.ELEVATOR_ACCESS.state, "UNKNOWN");
    for (const name of ["Riverbend Transition House", "Mesa Grove House"]) for (const fact of Object.values(byName(name).accessibility)) assert.equal(fact.state, "UNKNOWN", name);
  });
});

describe("accessibility matching", () => {
  it("matches Canyon Path's step-free entry but leaves its bathroom features unknown", () => {
    assert.deepEqual(names(search(demoListings, near(25, { accessibility: request({ STEP_FREE_ENTRY: true }) }))), ["Canyon Path Residence"]);
    const bathroom = near(25, { accessibility: request({ STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true }) });
    assert.deepEqual(names(search(demoListings, bathroom)), [], "a roll-in shower is not confirmed");
    const included = search(demoListings, { ...bathroom, includeUnknownAccessibility: true });
    const canyon = included.results.find((r) => r.listing.programName === "Canyon Path Residence");
    assert.deepEqual(canyon.unconfirmedAccessibility, ["ROLL_IN_SHOWER"], "the flag names the bathroom feature, not the confirmed step-free entry");
    assert.deepEqual(names(included), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(included.results.filter((r) => r !== canyon).map((r) => r.unconfirmedAccessibility), [["STEP_FREE_ENTRY", "ROLL_IN_SHOWER"], ["STEP_FREE_ENTRY", "ROLL_IN_SHOWER"], ["STEP_FREE_ENTRY", "ROLL_IN_SHOWER"]]);
    for (const topic of ["SHOWER_SEAT", "GRAB_BARS", "WIDE_BATHROOM_DOORWAY"]) {
      assert.deepEqual(names(search(demoListings, near(25, { accessibility: request({ [topic]: true }) }))), [], `${topic} is confirmed nowhere`);
    }
  });

  it("matches Desert Crossing's ground-floor room but leaves its step-free route and elevator unknown", () => {
    assert.deepEqual(names(search(demoListings, near(25, { accessibility: request({ GROUND_FLOOR_ACCESS: true }) }))), ["Desert Crossing Living"]);
    for (const [topic, flagged] of [["STEP_FREE_ENTRY", "STEP_FREE_ENTRY"], ["ELEVATOR_ACCESS", "ELEVATOR_ACCESS"]]) {
      const both = near(25, { accessibility: request({ GROUND_FLOOR_ACCESS: true, [topic]: true }) });
      assert.deepEqual(names(search(demoListings, both)), [], `${topic} stays unconfirmed beside a ground-floor room`);
      const included = search(demoListings, { ...both, includeUnknownAccessibility: true });
      const desert = included.results.find((r) => r.listing.programName === "Desert Crossing Living");
      assert.deepEqual(desert.unconfirmedAccessibility, [flagged], "only the feature that is not confirmed is flagged");
    }
    const unconfirmed = search(demoListings, near(25, { accessibility: request({ GROUND_FLOOR_ACCESS: true, STEP_FREE_ENTRY: true, ELEVATOR_ACCESS: true }), includeUnknownAccessibility: true }));
    assert.deepEqual(unconfirmed.results.find((r) => r.listing.programName === "Desert Crossing Living").unconfirmedAccessibility, ["STEP_FREE_ENTRY", "ELEVATOR_ACCESS"]);
  });

  it("shows each fact's scope and condition beside it", () => {
    const canyon = byName("Canyon Path Residence").accessibility.STEP_FREE_ENTRY;
    assert.deepEqual(fmt.accessibilityFactValue("STEP_FREE_ENTRY", canyon), { text: "Available", detail: "Scope: Entry (extent not specified in the reviewed listing)." });
    assert.deepEqual(fmt.accessibilityFactValue("GROUND_FLOOR_ACCESS", byName("Desert Crossing Living").accessibility.GROUND_FLOOR_ACCESS), { text: "Available", detail: "Scope: A ground-floor room." });
    assert.deepEqual(fmt.accessibilityFactValue("SIGN_LANGUAGE_INTERPRETER", normalizeAccessFact(conditional("SIGN_LANGUAGE_INTERPRETER", "Intake appointments.", "Needs three days notice."))), { text: "Depends on conditions", detail: "Scope: Intake appointments. Needs three days notice." });
    assert.deepEqual(fmt.accessibilityFactValue("ELEVATOR_ACCESS", normalizeAccessFact(notAvailable("ELEVATOR_ACCESS", { note: "Two-story building." }))), { text: "Not available", detail: "Two-story building." });
    assert.deepEqual(fmt.accessibilityFactValue("GRAB_BARS", normalizeAccessFact(available("GRAB_BARS", "Resident bathrooms", { note: "Not in the shared bathroom." }))), { text: "Available", detail: "Scope: Resident bathrooms. Not in the shared bathroom." });
    assert.deepEqual(fmt.accessibilityFactValue("GRAB_BARS", undefined), { text: "Not yet confirmed", detail: null });
  });

  it("needs every selected feature, from fictional test records, with explicit inclusion marking what is unconfirmed", () => {
    const accessibleRoom = fictional("Roomy House", [
      available("ROLL_IN_SHOWER", "One accessible room"), available("GRAB_BARS", "Resident bathrooms"), available("WRITTEN_INSTRUCTIONS", "Intake packet"),
      notAvailable("SHOWER_SEAT"), conditional("SIGN_LANGUAGE_INTERPRETER", "Intake appointments", "Needs three days notice."),
    ]);
    const other = fictional("Plain House", [available("GRAB_BARS", "Resident bathrooms"), notAvailable("ROLL_IN_SHOWER")]);
    const all = [accessibleRoom, other];
    const check = (selected, includeUnknownAccessibility = false) => search(all, criteria({ accessibility: request(selected), includeUnknownAccessibility }));
    assert.deepEqual(label(check({ GRAB_BARS: true })), ["Plain House", "Roomy House"]);
    assert.deepEqual(label(check({ ROLL_IN_SHOWER: true, GRAB_BARS: true })), ["Roomy House"], "two features, both confirmed");
    assert.deepEqual(label(check({ ROLL_IN_SHOWER: true, GRAB_BARS: true, WRITTEN_INSTRUCTIONS: true })), ["Roomy House"], "three features across two groups");
    assert.deepEqual(label(check({ ROLL_IN_SHOWER: true, SHOWER_SEAT: true }, true)), [], "a confirmed refusal is never included");
    assert.deepEqual(label(check({ GRAB_BARS: true, SIGN_LANGUAGE_INTERPRETER: true })), [], "a conditional feature is not confirmed");
    const included = check({ GRAB_BARS: true, SIGN_LANGUAGE_INTERPRETER: true, STEP_FREE_ENTRY: true }, true);
    assert.deepEqual(label(included), ["Plain House", "Roomy House"]);
    assert.deepEqual(included.results.map((r) => r.unconfirmedAccessibility), [["STEP_FREE_ENTRY", "SIGN_LANGUAGE_INTERPRETER"], ["STEP_FREE_ENTRY", "SIGN_LANGUAGE_INTERPRETER"]], "Plain House has neither; Roomy House has the interpreter only by condition");
    assert.equal(included.counts.unconfirmedAccessibility, 2);
  });

  it("needs every combined feature, and each feature stands alone", () => {
    const everything = ACCESS_TOPICS.map((topic) => available(topic));
    const all = Object.fromEntries(ACCESS_TOPICS.map((topic) => [topic, true]));
    assert.deepEqual(outcomeOf(everything, all), { excluded: false, unconfirmed: [] });
    for (const topic of ACCESS_TOPICS) {
      const missing = everything.filter((r) => r.topic !== topic);
      assert.deepEqual(outcomeOf(missing, all), { excluded: false, unconfirmed: [topic] }, `${topic} missing is unconfirmed`);
      assert.deepEqual(outcomeOf([...missing, notAvailable(topic)], all), { excluded: true, unconfirmed: [] }, `${topic} refused excludes`);
      assert.deepEqual(outcomeOf([...missing, conditional(topic, "One room", "By request.")], all), { excluded: false, unconfirmed: [topic] }, `${topic} conditional is unconfirmed`);
      const other = ACCESS_TOPICS.find((t) => t !== topic);
      assert.deepEqual(outcomeOf([available(topic)], { [other]: true }), { excluded: false, unconfirmed: [other] }, `${topic} implies nothing about ${other}`);
    }
    assert.deepEqual(outcomeOf([], {}), { excluded: false, unconfirmed: [] }, "no choices, nothing to match");
  });

  it("matches on typed facts only, never the reviewed wording", async () => {
    const catalog = createDemoCatalog({ data: { ...data, listingAccessibilityFacts: data.listingAccessibilityFacts.filter((f) => f.topic !== "STEP_FREE_ENTRY") } });
    const profile = await catalog.getProfile(data.ids.programLocations.canyon);
    assert.equal(profile.facts.ACCESSIBILITY.statement, "Step-free entry confirmed. Bathroom features are not confirmed.");
    assert.equal(profile.listing.accessibility.STEP_FREE_ENTRY.state, "UNKNOWN");
  });
});

describe("reading and carrying the accessibility request", () => {
  it("reads yes/no feature choices only, with none chosen as no accessibility preference", () => {
    const ok = readSearchForm({ stepFree: "1", rollInShower: "on", writtenInstructions: "true", textContact: "yes", accessibilityUnknown: "1" }, places);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.criteria.accessibility, { ...noAccessRequest(), STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true, WRITTEN_INSTRUCTIONS: true, TEXT_BASED_CONTACT: true });
    assert.equal(ok.criteria.includeUnknownAccessibility, true);
    const blank = readSearchForm({}, places).criteria;
    assert.deepEqual(blank.accessibility, noAccessRequest());
    assert.equal(blank.includeUnknownAccessibility, false);
    assert.equal(readSearchForm({ accessibilityUnknown: "1" }, places).criteria.includeUnknownAccessibility, false, "inclusion needs a feature choice");
    for (const ignored of ["0", "no", "maybe", ""]) assert.deepEqual(readSearchForm({ stepFree: ignored }, places).criteria.accessibility, noAccessRequest(), `${ignored} is not a choice`);
    assert.deepEqual(requestedAccessTopics(ok.criteria.accessibility), ["STEP_FREE_ENTRY", "ROLL_IN_SHOWER", "WRITTEN_INSTRUCTIONS", "TEXT_BASED_CONTACT"], "in display order");
    // Preferences about features only: nothing about people, conditions or diagnoses is read.
    const fields = ACCESS_TOPIC_DEFS.map((d) => d.field);
    assert.deepEqual(readSearchForm({ disability: "1", diagnosis: "x", wheelchair: "1", mobility: "1", health: "x" }, places).criteria.accessibility, noAccessRequest());
    assert.equal(fields.length, 11);
  });

  it("keeps the typed choices when another field is invalid", () => {
    const bad = readSearchForm({ place: "Atlantis", groundFloor: "1", elevator: "1", accessibilityUnknown: "1" }, places);
    assert.equal(bad.criteria, null);
    assert.deepEqual(bad.errors.map((e) => e.field), ["place"]);
    assert.deepEqual([bad.values.groundFloor, bad.values.elevator, bad.values.accessibilityUnknown, bad.values.stepFree], [true, true, true, false]);
  });

  it("round-trips through the applied field, with the sort kept last", () => {
    const applied = readSearchForm({ place: "86442", radius: "25", stepFree: "1", rollInShower: "1", textContact: "1", accessibilityUnknown: "1", sort: "name" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=25&stepFree=1&rollInShower=1&textContact=1&accessibilityUnknown=1&sort=name");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(formFields(applied).at(-1), ["sort", "name"]);
    assert.deepEqual(formValuesFor(applied), { ...formValuesFor(readSearchForm({}, places).criteria), place: "86442", radius: "25", stepFree: true, rollInShower: true, textContact: true, accessibilityUnknown: true, sort: "name" });
    assert.equal(toQueryString(readSearchForm({ grabBars: "1" }, places).criteria), "grabBars=1", "no inclusion field without the box");
  });

  it("fits the largest valid combined form and its return state within the request limits", () => {
    // Every filter at its largest valid value. Just me cannot combine with
    // members, so the largest household uses every count.
    const fields = {
      place: "Lake Havasu City", radius: "50", maxWeekly: "9,999.99", unknownCost: "1",
      waitWork: "2147483647", waitOutings: "2147483647", waitVisitors: "2147483647", waitPhone: "2147483647", waitUnknown: "1", accepting: "1",
      childrenUnder5: "2147483647", children5to12: "2147483647", children13to17: "2147483647", partner: "1", otherMembers: "2147483647",
      needChildcare: "1", needParenting: "1", needReunification: "1", familyUnknown: "1",
      ...Object.fromEntries(EMPLOYMENT_TOPIC_DEFS.map(({ field }) => [field, "1"])), employmentUnknown: "1",
      ...Object.fromEntries(TRANSPORT_TOPIC_DEFS.map(({ field }) => [field, "1"])), transportUnknown: "1",
      ...Object.fromEntries(ACCESS_TOPIC_DEFS.map(({ field }) => [field, "1"])), accessibilityUnknown: "1",
      sort: "reviewed",
    };
    const applied = readSearchForm(fields, places).criteria;
    assert.ok(applied, "the largest valid form is valid");
    assert.equal(requestedAccessTopics(applied.accessibility).length, 11);
    const query = toQueryString(applied);
    assert.deepEqual(parseAppliedCriteria(query, places), applied, "the return state parses back exactly");
    // The worst-case place: 80 characters that each percent-encode to six.
    const worstQuery = toQueryString({ ...applied, placeInput: String.fromCharCode(0xf1).repeat(80) });
    assert.ok(worstQuery.length <= MAX_APPLIED_LENGTH, `worst-case applied search is ${worstQuery.length} characters, limit ${MAX_APPLIED_LENGTH}`);
    assert.ok(MAX_APPLIED_LENGTH - worstQuery.length >= 300, "room remains for the next filter group");
    // The whole submitted form: every visible field, the hidden applied search and the intent.
    const body = new URLSearchParams({ ...fields, place: String.fromCharCode(0xf1).repeat(80), applied: worstQuery, intent: "apply" });
    const fieldCount = [...body.keys()].length;
    assert.equal(fieldCount, 47);
    assert.ok(MAX_FORM_FIELDS - (fieldCount + 1) >= 8, `${fieldCount} fields (${fieldCount + 1} with an invalid Just me), limit ${MAX_FORM_FIELDS}`);
    assert.ok(Buffer.byteLength(body.toString()) < 4096 - 500, `${Buffer.byteLength(body.toString())} bytes, limit 4096`);
  });
});

describe("broadening with accessibility filters", () => {
  it("offers counted choices to include unconfirmed details or drop each feature", () => {
    const tight = near(25, { accessibility: request({ STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true, SIGN_LANGUAGE_INTERPRETER: true }) });
    assert.equal(search(demoListings, tight).counts.total, 0);
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.label, o.count]), [
      ["radius", "Search within 50 miles of ZIP 86442", 0],
      ["unknown-accessibility", "Also show programs whose accessibility details are not confirmed", 4],
      ["any-accessibility-STEP_FREE_ENTRY", "Remove the step-free entry requirement", 0],
      ["any-accessibility-ROLL_IN_SHOWER", "Remove the roll-in shower requirement", 0],
      ["any-accessibility-SIGN_LANGUAGE_INTERPRETER", "Remove the sign language interpreter available requirement", 0],
      ["all-arizona", "Search all of Arizona, without a city or ZIP", 0],
    ]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
    assert.deepEqual(options.find((o) => o.kind === "any-accessibility-ROLL_IN_SHOWER").fields, [["place", "86442"], ["radius", "25"], ["stepFree", "1"], ["signInterpreter", "1"]]);
    const single = near(25, { accessibility: request({ GRAB_BARS: true }) });
    assert.equal(broadeningOptions(demoListings, single, { now: NOW }).find((o) => o.kind === "any-accessibility-GRAB_BARS").criteria.includeUnknownAccessibility, false);
    const included = broadeningOptions(demoListings, { ...single, includeUnknownAccessibility: true }, { now: NOW });
    assert.ok(!included.some((o) => o.kind === "unknown-accessibility"), "already included");
    assert.equal(included.find((o) => o.kind === "any-accessibility-GRAB_BARS").criteria.includeUnknownAccessibility, false, "removing the last requirement drops the inclusion choice");
  });
});

describe("accessibility wording", () => {
  it("names the specific features in flags and the applied summary", () => {
    const applied = criteria({ accessibility: request({ STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true, WRITTEN_INSTRUCTIONS: true }), includeUnknownAccessibility: true });
    assert.deepEqual(fmt.appliedCriteria(applied).slice(-2), ["Accessibility features needed: step-free entry, a roll-in shower and written instructions", "Unconfirmed accessibility details included"]);
    assert.deepEqual(fmt.appliedCriteria(criteria()).filter((item) => /ccessibility/.test(item)), [], "nothing about accessibility when nothing is chosen");
    assert.equal(fmt.accessibilityNouns(["ROLL_IN_SHOWER"]), "a roll-in shower");
    assert.equal(fmt.accessibilityNouns(["STEP_FREE_ENTRY", "SIGN_LANGUAGE_INTERPRETER"]), "step-free entry and a sign language interpreter");
    assert.equal(fmt.accessibilityNouns(["GRAB_BARS", "LARGE_PRINT_MATERIALS", "TEXT_BASED_CONTACT"]), "grab bars, large-print materials and text-based contact");
  });
});
