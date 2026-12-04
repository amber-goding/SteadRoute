// Transportation filters (PRD section 10, transportation): independent typed
// facts, every selected need matching a confirmed fact, confirmed
// incompatibilities always excluded, unknown or conditional facts only by
// explicit and labeled inclusion, optional charges kept apart from the weekly
// housing cost and never read as free, nearby transit never implying a pass or
// a route, and the form, applied-field, request-limit and broadening round
// trips. Records beyond the seed fixtures are clearly fictional test records.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createPlaceIndex } from "../src/catalog/reference-points.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, formValuesFor, parseAppliedCriteria, MAX_APPLIED_LENGTH } from "../src/catalog/search.js";
import { transportFrom, transportOutcome, normalizeTransportFact, noTransportRequest, requestedTransportTopics, TRANSPORT_TOPICS, TRANSPORT_TOPIC_DEFS } from "../src/catalog/transportation.js";
import { noFamilyRequest } from "../src/catalog/family.js";
import { noEmploymentRequest, EMPLOYMENT_TOPIC_DEFS } from "../src/catalog/employment.js";
import { noWaitLimits } from "../src/catalog/waits.js";
import { MAX_FORM_FIELDS } from "../src/routes/search.js";
import * as fmt from "../src/catalog/format.js";

const NOW = DEMO_AS_OF;
const places = createPlaceIndex();
const ZIP = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
const names = (outcome) => outcome.results.map((r) => r.listing.programName);
const request = (overrides = {}) => Object.freeze({ ...noTransportRequest(), ...overrides });
const criteria = (overrides = {}) => ({ place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: Object.freeze(noWaitLimits()), includeUnknownWaits: false, acceptingOnly: false, family: noFamilyRequest(), includeUnknownFamily: false, employment: noEmploymentRequest(), includeUnknownEmployment: false, transport: request(), includeUnknownTransport: false, sortChoice: null, ...overrides });
const near = (radiusMiles, overrides = {}) => criteria({ place: ZIP, placeInput: "86442", radiusMiles, ...overrides });
const search = (listings, c) => searchListings(listings, c, { now: NOW });

// A clearly fictional test record with the given transportation facts.
let nextId = 0;
function fictional(name, transport = []) {
  nextId += 1;
  const key = `t${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: { id: `lv-${key}`, status: "PUBLISHED", listingType: "RESEARCH", intakeStatus: "UNKNOWN", lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z"), reviewedAt: new Date("2026-11-19T17:00:00.000Z") },
    programLocationId: `pl-${key}`,
    program: { name: `${name} (fictional test record)`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Fictional Test Housing Organization", isFictional: true },
    location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true },
    recurringCost: undefined,
    transport,
  });
}
const row = (topic, state, extra = {}) => ({ topic, state, chargeState: "UNKNOWN", chargeCents: null, chargeBasis: null, destinations: null, note: null, ...extra });
const available = (topic, extra) => row(topic, "AVAILABLE", extra);
const notAvailable = (topic, extra) => row(topic, "NOT_AVAILABLE", extra);
const conditional = (topic, note, extra) => row(topic, "CONDITIONAL", { note, ...extra });
const outcomeOf = (facts, selected) => transportOutcome(transportFrom(facts), request(selected));
const label = (listings) => names(listings).map((n) => n.replace(" (fictional test record)", ""));

describe("typed transportation facts", () => {
  it("treats missing, incomplete or malformed facts as unknown, never as confirmed or free", () => {
    const unknown = { state: "UNKNOWN", charge: { state: "UNKNOWN", cents: null, basis: null }, destinations: null, note: null };
    assert.deepEqual(Object.keys(transportFrom([])), TRANSPORT_TOPICS);
    for (const fact of Object.values(transportFrom([]))) assert.deepEqual(fact, unknown);
    for (const bad of [conditional("WORK_RIDES", null), conditional("WORK_RIDES", "   "), row("WORK_RIDES", "SOMETIMES"), { topic: "WORK_RIDES" }, row("TAXI_RIDES", "AVAILABLE"), row("WORK_START", "AVAILABLE"), null]) {
      assert.deepEqual(normalizeTransportFact(bad), unknown, JSON.stringify(bad));
    }
    assert.deepEqual(Object.keys(transportFrom([row("TAXI_RIDES", "AVAILABLE"), available("WORK_RIDES")])), TRANSPORT_TOPICS, "an unknown topic never adds a key");
  });

  it("keeps a charge unknown unless a consistent charge is stored, and never reads unknown as free", () => {
    const charge = (extra, topic = "TRANSIT_PASS", state = "AVAILABLE") => normalizeTransportFact(row(topic, state, extra)).charge;
    assert.deepEqual(charge({ chargeState: "CHARGED", chargeCents: 2500, chargeBasis: "PER_MONTH" }), { state: "CHARGED", cents: 2500, basis: "PER_MONTH" });
    assert.deepEqual(charge({ chargeState: "CHARGED" }), { state: "CHARGED", cents: null, basis: null }, "a charge whose amount is not confirmed");
    assert.deepEqual(charge({ chargeState: "NONE" }), { state: "NONE", cents: null, basis: null });
    assert.deepEqual(charge({}), { state: "UNKNOWN", cents: null, basis: null }, "no charge information is not free");
    for (const bad of [
      { chargeState: "CHARGED", chargeCents: 2500 },
      { chargeState: "CHARGED", chargeBasis: "PER_RIDE" },
      { chargeState: "CHARGED", chargeCents: 0, chargeBasis: "PER_RIDE" },
      { chargeState: "CHARGED", chargeCents: -5, chargeBasis: "PER_RIDE" },
      { chargeState: "CHARGED", chargeCents: 2500, chargeBasis: "PER_YEAR" },
      { chargeState: "NONE", chargeCents: 100, chargeBasis: "PER_RIDE" },
      { chargeState: "FREE" },
    ]) assert.deepEqual(charge(bad), { state: "UNKNOWN", cents: null, basis: null }, JSON.stringify(bad));
    assert.equal(charge({ chargeState: "NONE" }, "NEARBY_TRANSIT").state, "UNKNOWN", "nearby transit carries no charge");
    assert.equal(charge({ chargeState: "NONE" }, "WORK_RIDES", "NOT_AVAILABLE").state, "UNKNOWN", "a refused ride has no charge");
    assert.deepEqual(charge({ chargeState: "CHARGED" }, "WORK_RIDES", "CONDITIONAL"), { state: "UNKNOWN", cents: null, basis: null }, "a conditional fact without its note is unknown, so its charge is too");
    assert.equal(normalizeTransportFact(conditional("WORK_RIDES", "By arrangement.", { chargeState: "CHARGED" })).charge.state, "CHARGED");
  });

  it("keeps destinations and the restriction note, trimmed, only on facts that can have them", () => {
    const fact = normalizeTransportFact(available("WORK_RIDES", { destinations: "  Work sites in Bullhead City  ", note: "  Weekday mornings only.  " }));
    assert.deepEqual([fact.destinations, fact.note], ["Work sites in Bullhead City", "Weekday mornings only."]);
    assert.equal(normalizeTransportFact(available("WORK_RIDES", { destinations: "   " })).destinations, null);
    assert.equal(normalizeTransportFact(notAvailable("WORK_RIDES", { destinations: "Anywhere", note: "No rides." })).destinations, null, "a refused ride serves no destinations");
    assert.equal(normalizeTransportFact(notAvailable("WORK_RIDES", { note: "No rides." })).note, "No rides.");
  });

  it("reads the seed rows", () => {
    const byName = (name) => demoListings.find((l) => l.programName === name);
    assert.deepEqual(byName("Desert Crossing Living").transport.WORK_RIDES, { state: "AVAILABLE", charge: { state: "CHARGED", cents: null, basis: null }, destinations: null, note: null });
    assert.equal(byName("Canyon Path Residence").transport.APPOINTMENT_RIDES.state, "CONDITIONAL");
    assert.equal(byName("Riverbend Transition House").transport.NEARBY_TRANSIT.state, "AVAILABLE");
    assert.equal(byName("Riverbend Transition House").transport.TRANSIT_PASS.state, "UNKNOWN", "nearby transit establishes no pass");
  });
});

describe("transportation matching", () => {
  it("matches Desert Crossing's paid work rides, with the amount shown as unknown, and keeps the charge out of the weekly cost", () => {
    const outcome = search(demoListings, near(25, { transport: request({ WORK_RIDES: true }) }));
    assert.deepEqual(names(outcome), ["Desert Crossing Living"]);
    assert.deepEqual(outcome.results[0].unconfirmedTransport, [], "confirmed support, not flagged");
    const desert = outcome.results[0];
    assert.deepEqual(fmt.transportFactValue("WORK_RIDES", desert.listing.transport.WORK_RIDES), { text: "Available", detail: "Optional charge, not in the weekly cost: amount not yet confirmed." });
    assert.equal(fmt.weeklyCost(desert.cost).headline, "$210 a week", "the weekly housing cost is unchanged by the optional charge");
    // A budget compares housing only: the exact weekly cost still matches.
    assert.deepEqual(names(search(demoListings, near(25, { maxWeeklyCents: 21000, transport: request({ WORK_RIDES: true }) }))), ["Desert Crossing Living"]);
    assert.deepEqual(names(search(demoListings, near(25, { maxWeeklyCents: 20999, transport: request({ WORK_RIDES: true }) }))), []);
  });

  it("requires explicit inclusion for Canyon Path's appointment rides by arrangement, and flags them", () => {
    const strict = near(25, { transport: request({ APPOINTMENT_RIDES: true }) });
    assert.deepEqual(names(search(demoListings, strict)), [], "by arrangement is not a confirmed match");
    const included = search(demoListings, { ...strict, includeUnknownTransport: true });
    assert.deepEqual(names(included), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(included.results.map((r) => r.unconfirmedTransport), [["APPOINTMENT_RIDES"], ["APPOINTMENT_RIDES"], ["APPOINTMENT_RIDES"], ["APPOINTMENT_RIDES"]]);
    const canyon = included.results[0].listing.transport.APPOINTMENT_RIDES;
    assert.deepEqual(fmt.transportFactValue("APPOINTMENT_RIDES", canyon), { text: "Depends on conditions", detail: "Charge not yet confirmed. Rides to appointments by arrangement with staff." });
    assert.equal(included.counts.unconfirmedTransport, 4);
  });

  it("leaves a transit pass unconfirmed at Riverbend, whose nearby transit is confirmed", () => {
    assert.deepEqual(names(search(demoListings, near(25, { transport: request({ NEARBY_TRANSIT: true }) }))), ["Riverbend Transition House"]);
    assert.deepEqual(names(search(demoListings, near(25, { transport: request({ TRANSIT_PASS: true }) }))), [], "no program confirms a pass");
    assert.deepEqual(names(search(demoListings, near(25, { transport: request({ NEARBY_TRANSIT: true, TRANSIT_PASS: true }) }))), [], "nearby transit does not make a pass");
    const both = search(demoListings, near(25, { transport: request({ NEARBY_TRANSIT: true, TRANSIT_PASS: true }), includeUnknownTransport: true }));
    assert.deepEqual(names(both), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    const riverbend = both.results.find((r) => r.listing.programName === "Riverbend Transition House");
    assert.deepEqual(riverbend.unconfirmedTransport, ["TRANSIT_PASS"], "only the pass remains unconfirmed at Riverbend");
    assert.deepEqual(both.results.filter((r) => r !== riverbend).map((r) => r.unconfirmedTransport), [["TRANSIT_PASS", "NEARBY_TRANSIT"], ["TRANSIT_PASS", "NEARBY_TRANSIT"], ["TRANSIT_PASS", "NEARBY_TRANSIT"]], "everyone else lacks both");
    assert.equal(fmt.transportFactValue("NEARBY_TRANSIT", riverbend.listing.transport.NEARBY_TRANSIT).detail, "Routes to specific destinations were not checked.", "no route to a destination is claimed");
  });

  it("matches a confirmed transit pass with its charge, from fictional test records", () => {
    const pass = fictional("Pass House", [available("TRANSIT_PASS", { chargeState: "CHARGED", chargeCents: 2500, chargeBasis: "PER_MONTH", destinations: "Mohave County bus routes", note: "Pass issued after 30 days." })]);
    const free = fictional("Free Pass House", [available("TRANSIT_PASS", { chargeState: "NONE" })]);
    const noPass = fictional("No Pass House", [notAvailable("TRANSIT_PASS"), available("NEARBY_TRANSIT")]);
    const all = [pass, free, noPass];
    assert.deepEqual(label(search(all, criteria({ transport: request({ TRANSIT_PASS: true }) }))), ["Free Pass House", "Pass House"]);
    assert.deepEqual(label(search(all, criteria({ transport: request({ TRANSIT_PASS: true }), includeUnknownTransport: true }))), ["Free Pass House", "Pass House"], "a confirmed refusal is never included, even with nearby transit");
    assert.deepEqual(fmt.transportFactValue("TRANSIT_PASS", pass.transport.TRANSIT_PASS), { text: "Available", detail: "Optional charge, not in the weekly cost: $25 per month. Destinations served: Mohave County bus routes Pass issued after 30 days." });
    assert.equal(fmt.transportFactValue("TRANSIT_PASS", free.transport.TRANSIT_PASS).detail, "No extra charge.");
    assert.equal(fmt.weeklyCost(search([pass], criteria()).results[0].cost).headline, "Not yet confirmed", "a pass price is never added to housing cost");
  });

  it("needs every combined requirement, and each topic stands alone", () => {
    const everything = [available("WORK_RIDES"), available("APPOINTMENT_RIDES"), available("TRANSIT_PASS"), available("NEARBY_TRANSIT")];
    const all = Object.fromEntries(TRANSPORT_TOPICS.map((topic) => [topic, true]));
    assert.deepEqual(outcomeOf(everything, all), { excluded: false, unconfirmed: [] });
    for (const topic of TRANSPORT_TOPICS) {
      const missing = everything.filter((r) => r.topic !== topic);
      assert.deepEqual(outcomeOf(missing, all), { excluded: false, unconfirmed: [topic] }, `${topic} missing is unconfirmed`);
      assert.deepEqual(outcomeOf([...missing, notAvailable(topic)], all), { excluded: true, unconfirmed: [] }, `${topic} refused excludes`);
      assert.deepEqual(outcomeOf([...missing, conditional(topic, "By arrangement.")], all), { excluded: false, unconfirmed: [topic] }, `${topic} conditional is unconfirmed`);
      // Only that one topic is stated: choosing another says nothing about it.
      const other = TRANSPORT_TOPICS.find((t) => t !== topic);
      assert.deepEqual(outcomeOf([available(topic)], { [other]: true }), { excluded: false, unconfirmed: [other] }, `${topic} implies nothing about ${other}`);
    }
    assert.deepEqual(outcomeOf([], {}), { excluded: false, unconfirmed: [] }, "no choices, nothing to match");
    const whole = fictional("Full Transit House", everything);
    assert.deepEqual(label(search([whole, fictional("Partial", everything.slice(0, 3))], criteria({ transport: request(all) }))), ["Full Transit House"]);
    const flagged = search([fictional("Partial", everything.slice(0, 3))], criteria({ transport: request(all), includeUnknownTransport: true }));
    assert.deepEqual(flagged.results[0].unconfirmedTransport, ["NEARBY_TRANSIT"]);
    assert.deepEqual(label(search([fictional("Refuses", [...everything.slice(0, 3), notAvailable("NEARBY_TRANSIT")])], criteria({ transport: request(all), includeUnknownTransport: true }))), []);
  });

  it("matches on typed facts only, never the reviewed wording", async () => {
    const catalog = createDemoCatalog({ data: { ...data, listingTransportFacts: data.listingTransportFacts.filter((f) => f.topic !== "WORK_RIDES") } });
    const profile = await catalog.getProfile(data.ids.programLocations.desert);
    assert.equal(profile.facts.TRANSPORTATION.statement, "Rides to work for an additional charge");
    assert.equal(profile.listing.transport.WORK_RIDES.state, "UNKNOWN");
  });
});

describe("reading and carrying the transportation request", () => {
  it("reads yes/no choices only, with none chosen as no transportation preference", () => {
    const ok = readSearchForm({ needWorkRides: "1", needTransitPass: "on", needNearbyTransit: "true", transportUnknown: "1" }, places);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.criteria.transport, { ...noTransportRequest(), WORK_RIDES: true, TRANSIT_PASS: true, NEARBY_TRANSIT: true });
    assert.equal(ok.criteria.includeUnknownTransport, true);
    const blank = readSearchForm({}, places).criteria;
    assert.deepEqual(blank.transport, noTransportRequest());
    assert.equal(blank.includeUnknownTransport, false);
    assert.equal(readSearchForm({ transportUnknown: "1" }, places).criteria.includeUnknownTransport, false, "inclusion needs a transportation choice");
    for (const ignored of ["0", "no", "maybe", ""]) assert.deepEqual(readSearchForm({ needWorkRides: ignored }, places).criteria.transport, noTransportRequest(), `${ignored} is not a choice`);
    assert.deepEqual(requestedTransportTopics(ok.criteria.transport), ["WORK_RIDES", "TRANSIT_PASS", "NEARBY_TRANSIT"], "in display order");
  });

  it("keeps the typed choices when another field is invalid", () => {
    const bad = readSearchForm({ place: "Atlantis", needAppointmentRides: "1", needTransitPass: "1", transportUnknown: "1" }, places);
    assert.equal(bad.criteria, null);
    assert.deepEqual(bad.errors.map((e) => e.field), ["place"]);
    assert.deepEqual([bad.values.needAppointmentRides, bad.values.needTransitPass, bad.values.transportUnknown, bad.values.needWorkRides], [true, true, true, false]);
  });

  it("round-trips through the applied field, with the sort kept last", () => {
    const applied = readSearchForm({ place: "86442", radius: "25", needWorkRides: "1", needNearbyTransit: "1", transportUnknown: "1", sort: "name" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=25&needWorkRides=1&needNearbyTransit=1&transportUnknown=1&sort=name");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(formFields(applied).at(-1), ["sort", "name"]);
    assert.deepEqual(formValuesFor(applied), { ...formValuesFor(readSearchForm({}, places).criteria), place: "86442", radius: "25", needWorkRides: true, needNearbyTransit: true, transportUnknown: true, sort: "name" });
    assert.equal(toQueryString(readSearchForm({ needTransitPass: "1" }, places).criteria), "needTransitPass=1", "no inclusion field without the box");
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
      sort: "reviewed",
    };
    const applied = readSearchForm(fields, places).criteria;
    assert.ok(applied, "the largest valid form is valid");
    assert.equal(requestedTransportTopics(applied.transport).length, 4);
    const query = toQueryString(applied);
    assert.deepEqual(parseAppliedCriteria(query, places), applied, "the return state parses back exactly");
    // The worst-case place: 80 characters that each percent-encode to six.
    const worstQuery = toQueryString({ ...applied, placeInput: String.fromCharCode(0xf1).repeat(80) });
    assert.ok(worstQuery.length <= MAX_APPLIED_LENGTH, `worst-case applied search is ${worstQuery.length} characters, limit ${MAX_APPLIED_LENGTH}`);
    assert.ok(MAX_APPLIED_LENGTH - worstQuery.length >= 300, "room remains for the next filter group");
    // The whole submitted form: every visible field, the hidden applied search and the intent.
    const body = new URLSearchParams({ ...fields, place: String.fromCharCode(0xf1).repeat(80), applied: worstQuery, intent: "apply" });
    const fieldCount = [...body.keys()].length;
    assert.equal(fieldCount, 35);
    assert.ok(MAX_FORM_FIELDS - (fieldCount + 1) >= 8, `${fieldCount} fields (${fieldCount + 1} with an invalid Just me), limit ${MAX_FORM_FIELDS}`);
    assert.ok(Buffer.byteLength(body.toString()) < 4096, `${Buffer.byteLength(body.toString())} bytes, limit 4096`);
  });
});

describe("broadening with transportation filters", () => {
  it("offers counted choices to include unconfirmed details or drop each requirement", () => {
    const tight = near(25, { transport: request({ WORK_RIDES: true, APPOINTMENT_RIDES: true, TRANSIT_PASS: true }) });
    assert.equal(search(demoListings, tight).counts.total, 0);
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.label, o.count]), [
      ["radius", "Search within 50 miles of ZIP 86442", 0],
      ["unknown-transport", "Also show programs whose transportation details are not confirmed", 4],
      ["any-transport-WORK_RIDES", "Remove the work rides requirement", 0],
      ["any-transport-APPOINTMENT_RIDES", "Remove the appointment rides requirement", 0],
      ["any-transport-TRANSIT_PASS", "Remove the transit pass requirement", 0],
      ["all-arizona", "Search all of Arizona, without a city or ZIP", 0],
    ]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
    assert.deepEqual(options.find((o) => o.kind === "any-transport-APPOINTMENT_RIDES").fields, [["place", "86442"], ["radius", "25"], ["needWorkRides", "1"], ["needTransitPass", "1"]]);
    const single = near(25, { transport: request({ TRANSIT_PASS: true }) });
    assert.equal(broadeningOptions(demoListings, single, { now: NOW }).find((o) => o.kind === "any-transport-TRANSIT_PASS").criteria.includeUnknownTransport, false);
    const included = broadeningOptions(demoListings, { ...single, includeUnknownTransport: true }, { now: NOW });
    assert.ok(!included.some((o) => o.kind === "unknown-transport"), "already included");
    assert.equal(included.find((o) => o.kind === "any-transport-TRANSIT_PASS").criteria.includeUnknownTransport, false, "removing the last requirement drops the inclusion choice");
  });
});

describe("transportation wording", () => {
  it("describes typed facts, charges and the transportation request", () => {
    assert.equal(fmt.transportCharge({ state: "CHARGED", cents: 500, basis: "PER_RIDE" }), "Optional charge, not in the weekly cost: $5 per ride.");
    assert.equal(fmt.transportCharge({ state: "CHARGED", cents: 1250, basis: "PER_WEEK" }), "Optional charge, not in the weekly cost: $12.50 per week.");
    assert.equal(fmt.transportCharge({ state: "CHARGED", cents: null, basis: null }), "Optional charge, not in the weekly cost: amount not yet confirmed.");
    assert.equal(fmt.transportCharge({ state: "NONE", cents: null, basis: null }), "No extra charge.");
    assert.equal(fmt.transportCharge({ state: "UNKNOWN", cents: null, basis: null }), "Charge not yet confirmed.", "an unknown price is never shown as free");
    assert.equal(fmt.transportCharge(undefined), "Charge not yet confirmed.");
    const unknownCharge = { state: "UNKNOWN", cents: null, basis: null };
    assert.deepEqual(fmt.transportFactValue("NEARBY_TRANSIT", { state: "AVAILABLE", charge: unknownCharge, destinations: null, note: null }), { text: "Stops nearby", detail: null }, "nearby transit shows no charge");
    assert.equal(fmt.transportFactValue("NEARBY_TRANSIT", { state: "NOT_AVAILABLE", charge: unknownCharge, destinations: null, note: null }).text, "No stops nearby");
    assert.deepEqual(fmt.transportFactValue("WORK_RIDES", { state: "NOT_AVAILABLE", charge: unknownCharge, destinations: null, note: "No rides to work." }), { text: "Not available", detail: "No rides to work." });
    assert.deepEqual(fmt.transportFactValue("TRANSIT_PASS", { state: "UNKNOWN" }), { text: "Not yet confirmed", detail: null });
    assert.deepEqual(fmt.transportFactValue("TRANSIT_PASS", undefined), { text: "Not yet confirmed", detail: null });
    const applied = criteria({ transport: request({ WORK_RIDES: true, TRANSIT_PASS: true, NEARBY_TRANSIT: true }), includeUnknownTransport: true });
    assert.deepEqual(fmt.appliedCriteria(applied).slice(-2), ["Transportation needed: work rides, a transit pass and public transit nearby", "Unconfirmed transportation details included"]);
    assert.deepEqual(fmt.appliedCriteria(criteria()).filter((item) => /ransport/.test(item)), [], "nothing about transportation when nothing is chosen");
    assert.equal(fmt.transportNouns(["WORK_RIDES", "TRANSIT_PASS"]), "work rides and a transit pass");
    assert.equal(fmt.transportNouns(["APPOINTMENT_RIDES", "TRANSIT_PASS", "NEARBY_TRANSIT"]), "appointment rides, a transit pass and nearby public transit");
  });
});
