// Financial assistance filters (PRD section 10, financial assistance):
// independent typed options documented by the reviewed listing, each needing
// confirmed information, confirmed incompatibilities always excluded, unknown
// or conditional facts only by explicit and flagged inclusion, options never
// satisfying one another (a payment plan is not a grant; insurance for
// counseling is not housing-cost assistance), documented aid never bringing an
// over-budget program into strict results or changing a listed cost, and the
// form, applied-field, request-limit and broadening round trips. Records beyond
// the seed fixtures are clearly fictional test records.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createPlaceIndex } from "../src/catalog/reference-points.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, formValuesFor, parseAppliedCriteria, MAX_APPLIED_LENGTH } from "../src/catalog/search.js";
import { aidFrom, aidOutcome, normalizeAidFact, noAidRequest, requestedAidTopics, aidTopicsIn, AID_TOPICS, AID_TOPIC_DEFS, AID_GROUPS } from "../src/catalog/aid.js";
import { noFamilyRequest } from "../src/catalog/family.js";
import { noEmploymentRequest, EMPLOYMENT_TOPIC_DEFS } from "../src/catalog/employment.js";
import { noTransportRequest, TRANSPORT_TOPIC_DEFS } from "../src/catalog/transportation.js";
import { noAccessRequest, ACCESS_TOPIC_DEFS } from "../src/catalog/accessibility.js";
import { noWaitLimits } from "../src/catalog/waits.js";
import { MAX_FORM_FIELDS } from "../src/routes/search.js";
import * as fmt from "../src/catalog/format.js";

const NOW = DEMO_AS_OF;
const places = createPlaceIndex();
const ZIP = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
const names = (outcome) => outcome.results.map((r) => r.listing.programName);
const request = (overrides = {}) => Object.freeze({ ...noAidRequest(), ...overrides });
const criteria = (overrides = {}) => ({ place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: Object.freeze(noWaitLimits()), includeUnknownWaits: false, acceptingOnly: false, family: noFamilyRequest(), includeUnknownFamily: false, employment: noEmploymentRequest(), includeUnknownEmployment: false, transport: noTransportRequest(), includeUnknownTransport: false, accessibility: noAccessRequest(), includeUnknownAccessibility: false, aid: request(), includeUnknownAid: false, sortChoice: null, ...overrides });
const near = (radiusMiles, overrides = {}) => criteria({ place: ZIP, placeInput: "86442", radiusMiles, ...overrides });
const search = (listings, c) => searchListings(listings, c, { now: NOW });

// A clearly fictional test record with the given financial assistance facts.
let nextId = 0;
function fictional(name, aid = []) {
  nextId += 1;
  const key = `m${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: { id: `lv-${key}`, status: "PUBLISHED", listingType: "RESEARCH", intakeStatus: "UNKNOWN", lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z"), reviewedAt: new Date("2026-11-19T17:00:00.000Z") },
    programLocationId: `pl-${key}`,
    program: { name: `${name} (fictional test record)`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Fictional Test Housing Organization", isFictional: true },
    location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true },
    aid,
  });
}
const row = (topic, state, extra = {}) => ({ topic, state, documentation: null, note: null, ...extra });
const available = (topic, documentation = "Documented in the reviewed listing", extra) => row(topic, "AVAILABLE", { documentation, ...extra });
const notAvailable = (topic, extra) => row(topic, "NOT_AVAILABLE", extra);
const conditional = (topic, documentation, note) => row(topic, "CONDITIONAL", { documentation, note });
const outcomeOf = (facts, selected) => aidOutcome(aidFrom(facts), request(selected));
const label = (listings) => names(listings).map((n) => n.replace(" (fictional test record)", ""));
const byName = (name) => demoListings.find((l) => l.programName === name);
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED").id;
const withAid = (extra) => createDemoCatalog({ data: { ...data, listingAidFacts: [...data.listingAidFacts, ...extra] } });

describe("typed financial assistance facts", () => {
  it("offers five independent options in two groups, worded as documentation and not as guarantees", () => {
    assert.deepEqual(AID_TOPIC_DEFS.map((d) => d.label), ["Housing-cost grant or assistance", "Payment arrangement", "Insurance for counseling", "Insurance for substance use treatment", "Insurance for medical care"]);
    assert.deepEqual(AID_GROUPS.map((g) => g.title), ["Help with housing costs", "Insurance for named services"]);
    assert.deepEqual(AID_GROUPS.map((g) => aidTopicsIn(g.key).length), [2, 3]);
    for (const d of AID_TOPIC_DEFS) assert.doesNotMatch(`${d.label} ${d.noun} ${d.field}`, /guarantee|approved|eligible|qualif|free|covered/i, d.topic);
  });

  it("treats missing, incomplete or malformed facts as unknown, never as a confirmed option", () => {
    const unknown = { state: "UNKNOWN", documentation: null, note: null };
    assert.deepEqual(Object.keys(aidFrom([])), AID_TOPICS);
    for (const fact of Object.values(aidFrom([]))) assert.deepEqual(fact, unknown);
    for (const bad of [
      row("HOUSING_COST_GRANT", "AVAILABLE"),
      row("HOUSING_COST_GRANT", "AVAILABLE", { documentation: "   " }),
      row("PAYMENT_ARRANGEMENT", "CONDITIONAL", { documentation: "A payment plan" }),
      row("PAYMENT_ARRANGEMENT", "CONDITIONAL", { note: "By approval." }),
      row("PAYMENT_ARRANGEMENT", "CONDITIONAL", { documentation: "A payment plan", note: "  " }),
      row("HOUSING_COST_GRANT", "SOMETIMES", { documentation: "A fund" }),
      { topic: "HOUSING_COST_GRANT" },
      row("INSURANCE_DENTAL", "AVAILABLE", { documentation: "Dental" }),
      row("INSURANCE_COUNSELING", "UNKNOWN", { documentation: "Counseling", note: "Source is silent" }),
      null,
    ]) assert.deepEqual(normalizeAidFact(bad), unknown, JSON.stringify(bad));
    assert.deepEqual(Object.keys(aidFrom([row("INSURANCE_DENTAL", "AVAILABLE", { documentation: "x" }), available("PAYMENT_ARRANGEMENT")])), AID_TOPICS, "an unknown option never adds a key");
  });

  it("keeps what the reviewed listing documents and its condition, trimmed, and drops them from a refusal", () => {
    assert.deepEqual(normalizeAidFact(available("HOUSING_COST_GRANT", "  A county rent assistance fund  ", { note: "  Applications close in spring.  " })), { state: "AVAILABLE", documentation: "A county rent assistance fund", note: "Applications close in spring." });
    assert.deepEqual(normalizeAidFact(conditional("PAYMENT_ARRANGEMENT", "A weekly payment plan", "Agreed with staff at intake.")), { state: "CONDITIONAL", documentation: "A weekly payment plan", note: "Agreed with staff at intake." });
    assert.deepEqual(normalizeAidFact(notAvailable("HOUSING_COST_GRANT", { documentation: "Fund", note: "No assistance offered." })), { state: "NOT_AVAILABLE", documentation: null, note: "No assistance offered." });
  });

  it("keeps Canyon Path's and Desert Crossing's service coverage unknown, with no aid stated anywhere in the seed", () => {
    for (const listing of demoListings) for (const fact of Object.values(listing.aid)) assert.equal(fact.state, "UNKNOWN", listing.programName);
    for (const name of ["Canyon Path Residence", "Desert Crossing Living"]) {
      for (const topic of ["INSURANCE_COUNSELING", "INSURANCE_SUBSTANCE_USE_TREATMENT", "INSURANCE_MEDICAL_CARE"]) assert.equal(byName(name).aid[topic].state, "UNKNOWN", `${name} ${topic}`);
    }
    for (const topic of AID_TOPICS) assert.deepEqual(search(demoListings, near(25, { aid: request({ [topic]: true }) })).results, [], `${topic} is confirmed nowhere in the demo`);
    const included = search(demoListings, near(25, { aid: request({ INSURANCE_COUNSELING: true }), includeUnknownAid: true }));
    assert.deepEqual(names(included), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(included.results.map((r) => r.unconfirmedAid), [["INSURANCE_COUNSELING"], ["INSURANCE_COUNSELING"], ["INSURANCE_COUNSELING"], ["INSURANCE_COUNSELING"]]);
    assert.equal(included.counts.unconfirmedAid, 4);
  });
});

describe("financial assistance matching", () => {
  it("never lets a payment plan satisfy a grant requirement", () => {
    const planOnly = fictional("Plan House", [available("PAYMENT_ARRANGEMENT", "A weekly payment plan")]);
    const grant = request({ HOUSING_COST_GRANT: true });
    assert.deepEqual(names(search([planOnly], criteria({ aid: grant }))), [], "a payment plan is not a grant");
    const included = search([planOnly], criteria({ aid: grant, includeUnknownAid: true }));
    assert.deepEqual(included.results[0].unconfirmedAid, ["HOUSING_COST_GRANT"], "the grant stays unconfirmed beside the documented plan");
    const refuses = fictional("Plan Without Grants", [available("PAYMENT_ARRANGEMENT", "A weekly payment plan"), notAvailable("HOUSING_COST_GRANT")]);
    assert.deepEqual(names(search([refuses], criteria({ aid: grant, includeUnknownAid: true }))), [], "a confirmed refusal of grants is never included");
    assert.deepEqual(label(search([planOnly], criteria({ aid: request({ PAYMENT_ARRANGEMENT: true }) }))), ["Plan House"], "the plan itself matches a plan requirement");
    assert.deepEqual(label(search([planOnly], criteria({ aid: request({ PAYMENT_ARRANGEMENT: true, HOUSING_COST_GRANT: true }) }))), [], "both need both");
  });

  it("never lets insurance for counseling satisfy a housing-cost assistance requirement", () => {
    const insured = fictional("Insured House", [available("INSURANCE_COUNSELING", "A fictional state plan may cover counseling visits", { note: "Coverage depends on the plan." })]);
    assert.deepEqual(names(search([insured], criteria({ aid: request({ HOUSING_COST_GRANT: true }) }))), [], "insurance for counseling is not housing-cost assistance");
    assert.deepEqual(search([insured], criteria({ aid: request({ HOUSING_COST_GRANT: true }), includeUnknownAid: true })).results[0].unconfirmedAid, ["HOUSING_COST_GRANT"]);
    assert.deepEqual(names(search([insured], criteria({ aid: request({ PAYMENT_ARRANGEMENT: true }) }))), [], "nor a payment arrangement");
    assert.deepEqual(label(search([insured], criteria({ aid: request({ INSURANCE_COUNSELING: true }) }))), ["Insured House"]);
    assert.deepEqual(names(search([insured], criteria({ aid: request({ INSURANCE_SUBSTANCE_USE_TREATMENT: true }) }))), [], "insurance is per service: counseling says nothing about treatment");
    const refusesHousing = fictional("Insurance Only", [available("INSURANCE_COUNSELING", "Counseling visits"), notAvailable("HOUSING_COST_GRANT", { note: "Insurance does not pay for housing." })]);
    assert.deepEqual(names(search([refusesHousing], criteria({ aid: request({ HOUSING_COST_GRANT: true }), includeUnknownAid: true }))), []);
  });

  it("never lets documented aid bring an over-budget program into strict results, or change a listed cost", async () => {
    const desertVersion = versionOf(data.ids.programLocations.desert);
    const catalog = withAid([{ id: "test-grant", listingVersionId: desertVersion, topic: "HOUSING_COST_GRANT", state: "AVAILABLE", documentation: "A county rent assistance fund", note: null }]);
    const listings = await catalog.listPublished();
    const desert = listings.find((l) => l.programName === "Desert Crossing Living");
    assert.equal(desert.aid.HOUSING_COST_GRANT.state, "AVAILABLE");
    const strict = (maxWeeklyCents, extra = {}) => search(listings, near(25, { maxWeeklyCents, aid: request({ HOUSING_COST_GRANT: true }), ...extra }));
    assert.deepEqual(names(strict(20999)), [], "a $210 weekly cost is over a $209.99 budget however much aid is documented");
    // Including unconfirmed assistance shows only programs that are within budget; Desert Crossing stays out.
    assert.deepEqual(names(strict(20999, { includeUnknownAid: true })), ["Canyon Path Residence", "Riverbend Transition House"], "including unconfirmed assistance does not relax the budget");
    assert.deepEqual(names(strict(20999, { includeUnknownAid: true, includeUnknownCost: true })).includes("Desert Crossing Living"), false, "nor does including unconfirmed costs: Desert Crossing's cost is confirmed");
    assert.deepEqual(names(strict(21000)), ["Desert Crossing Living"], "at exactly $210 it matches, on housing cost alone");
    // The listed cost is the same with or without the documented grant.
    const plain = (await createDemoCatalog().listPublished()).find((l) => l.programName === "Desert Crossing Living");
    assert.deepEqual(desert.recurringCost, plain.recurringCost);
    assert.equal(fmt.weeklyCost(strict(21000).results[0].cost).headline, "$210 a week", "the documented aid does not lower the weekly cost");
    const costSort = (criteriaFor) => names(search(listings, near(25, { sortChoice: "cost", ...criteriaFor })));
    assert.deepEqual(costSort({ aid: request({ HOUSING_COST_GRANT: true }) }), ["Desert Crossing Living"]);
    assert.deepEqual(costSort({}), names(search(await createDemoCatalog().listPublished(), near(25, { sortChoice: "cost" }))), "assistance does not change the cost order");
  });

  it("matches documented options from fictional test records, showing what the listing documents and its condition", () => {
    const grants = fictional("Grant House", [available("HOUSING_COST_GRANT", "A county rent assistance fund", { note: "Applications close in spring." }), conditional("PAYMENT_ARRANGEMENT", "A weekly payment plan", "Agreed with staff at intake.")]);
    const insured = fictional("Insured House", [available("INSURANCE_COUNSELING", "A fictional state plan may cover counseling visits"), available("INSURANCE_MEDICAL_CARE", "A fictional state plan may cover clinic visits")]);
    const all = [grants, insured];
    const check = (selected, includeUnknownAid = false) => search(all, criteria({ aid: request(selected), includeUnknownAid }));
    assert.deepEqual(label(check({ HOUSING_COST_GRANT: true })), ["Grant House"]);
    assert.deepEqual(label(check({ INSURANCE_COUNSELING: true })), ["Insured House"]);
    assert.deepEqual(label(check({ INSURANCE_COUNSELING: true, INSURANCE_MEDICAL_CARE: true })), ["Insured House"], "two named services, both documented");
    assert.deepEqual(label(check({ INSURANCE_COUNSELING: true, INSURANCE_SUBSTANCE_USE_TREATMENT: true })), [], "the second service is not documented");
    assert.deepEqual(label(check({ HOUSING_COST_GRANT: true, INSURANCE_COUNSELING: true })), [], "no program documents both");
    assert.deepEqual(label(check({ PAYMENT_ARRANGEMENT: true })), [], "a conditional arrangement is not confirmed");
    const included = check({ HOUSING_COST_GRANT: true, PAYMENT_ARRANGEMENT: true }, true);
    assert.deepEqual(included.results.map((r) => [r.listing.programName.replace(" (fictional test record)", ""), r.unconfirmedAid]), [["Grant House", ["PAYMENT_ARRANGEMENT"]], ["Insured House", ["HOUSING_COST_GRANT", "PAYMENT_ARRANGEMENT"]]]);
    assert.deepEqual(fmt.aidFactValue("HOUSING_COST_GRANT", grants.aid.HOUSING_COST_GRANT), { text: "Documented in the reviewed listing", detail: "Documented: A county rent assistance fund. Applications close in spring." });
    assert.deepEqual(fmt.aidFactValue("PAYMENT_ARRANGEMENT", grants.aid.PAYMENT_ARRANGEMENT), { text: "Depends on conditions", detail: "Documented: A weekly payment plan. Agreed with staff at intake." });
    assert.deepEqual(fmt.aidFactValue("INSURANCE_COUNSELING", insured.aid.INSURANCE_COUNSELING), { text: "Documented in the reviewed listing", detail: "Documented: A fictional state plan may cover counseling visits." });
  });

  it("needs every combined option, and each option stands alone", () => {
    const everything = AID_TOPICS.map((topic) => available(topic));
    const all = Object.fromEntries(AID_TOPICS.map((topic) => [topic, true]));
    assert.deepEqual(outcomeOf(everything, all), { excluded: false, unconfirmed: [] });
    for (const topic of AID_TOPICS) {
      const missing = everything.filter((r) => r.topic !== topic);
      assert.deepEqual(outcomeOf(missing, all), { excluded: false, unconfirmed: [topic] }, `${topic} missing is unconfirmed`);
      assert.deepEqual(outcomeOf([...missing, notAvailable(topic)], all), { excluded: true, unconfirmed: [] }, `${topic} refused excludes`);
      assert.deepEqual(outcomeOf([...missing, conditional(topic, "Documented option", "By approval.")], all), { excluded: false, unconfirmed: [topic] }, `${topic} conditional is unconfirmed`);
      for (const other of AID_TOPICS.filter((t) => t !== topic)) assert.deepEqual(outcomeOf([available(topic)], { [other]: true }), { excluded: false, unconfirmed: [other] }, `${topic} implies nothing about ${other}`);
    }
    assert.deepEqual(outcomeOf([], {}), { excluded: false, unconfirmed: [] }, "no choices, nothing to match");
  });

  it("matches on typed facts only, never the reviewed wording", async () => {
    const profile = await createDemoCatalog().getProfile(data.ids.programLocations.canyon);
    assert.equal(profile.facts.INSURANCE.statement, "Insurance does not pay for housing. Coverage for services is not confirmed.");
    assert.equal(profile.facts.HOUSING_COST_ASSISTANCE.state, "UNKNOWN");
    const stated = (await withAid([{ id: "test-fund", listingVersionId: versionOf(data.ids.programLocations.canyon), topic: "HOUSING_COST_GRANT", state: "AVAILABLE", documentation: "A fund", note: null }]).getProfile(data.ids.programLocations.canyon));
    assert.equal(stated.facts.HOUSING_COST_ASSISTANCE.state, "UNKNOWN", "the reviewed statement is unchanged");
    assert.equal(stated.listing.aid.HOUSING_COST_GRANT.state, "AVAILABLE", "the typed fact is what matches");
  });
});

describe("reading and carrying the financial assistance request", () => {
  it("reads yes/no option choices only, with none chosen as no preference", () => {
    const ok = readSearchForm({ aidGrant: "1", aidCounseling: "on", aidMedical: "true", aidUnknown: "1" }, places);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.criteria.aid, { ...noAidRequest(), HOUSING_COST_GRANT: true, INSURANCE_COUNSELING: true, INSURANCE_MEDICAL_CARE: true });
    assert.equal(ok.criteria.includeUnknownAid, true);
    const blank = readSearchForm({}, places).criteria;
    assert.deepEqual(blank.aid, noAidRequest());
    assert.equal(blank.includeUnknownAid, false);
    assert.equal(readSearchForm({ aidUnknown: "1" }, places).criteria.includeUnknownAid, false, "inclusion needs an option");
    for (const ignored of ["0", "no", "maybe", ""]) assert.deepEqual(readSearchForm({ aidGrant: ignored }, places).criteria.aid, noAidRequest(), `${ignored} is not a choice`);
    assert.deepEqual(requestedAidTopics(ok.criteria.aid), ["HOUSING_COST_GRANT", "INSURANCE_COUNSELING", "INSURANCE_MEDICAL_CARE"], "in display order");
  });

  it("keeps the typed choices when another field is invalid", () => {
    const bad = readSearchForm({ place: "Atlantis", aidPaymentPlan: "1", aidTreatment: "1", aidUnknown: "1" }, places);
    assert.equal(bad.criteria, null);
    assert.deepEqual(bad.errors.map((e) => e.field), ["place"]);
    assert.deepEqual([bad.values.aidPaymentPlan, bad.values.aidTreatment, bad.values.aidUnknown, bad.values.aidGrant], [true, true, true, false]);
  });

  it("round-trips through the applied field, with the sort kept last", () => {
    const applied = readSearchForm({ place: "86442", radius: "25", maxWeekly: "200", aidGrant: "1", aidCounseling: "1", aidUnknown: "1", sort: "name" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=25&maxWeekly=200&aidGrant=1&aidCounseling=1&aidUnknown=1&sort=name");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(formFields(applied).at(-1), ["sort", "name"]);
    assert.deepEqual(formValuesFor(applied), { ...formValuesFor(readSearchForm({}, places).criteria), place: "86442", radius: "25", maxWeekly: "200", aidGrant: true, aidCounseling: true, aidUnknown: true, sort: "name" });
    assert.equal(toQueryString(readSearchForm({ aidMedical: "1" }, places).criteria), "aidMedical=1", "no inclusion field without the box");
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
      ...Object.fromEntries(AID_TOPIC_DEFS.map(({ field }) => [field, "1"])), aidUnknown: "1",
      sort: "reviewed",
    };
    const applied = readSearchForm(fields, places).criteria;
    assert.ok(applied, "the largest valid form is valid");
    assert.equal(requestedAidTopics(applied.aid).length, 5);
    const query = toQueryString(applied);
    assert.deepEqual(parseAppliedCriteria(query, places), applied, "the return state parses back exactly");
    // The worst-case place: 80 characters that each percent-encode to six.
    const worstQuery = toQueryString({ ...applied, placeInput: String.fromCharCode(0xf1).repeat(80) });
    assert.ok(worstQuery.length <= MAX_APPLIED_LENGTH, `worst-case applied search is ${worstQuery.length} characters, limit ${MAX_APPLIED_LENGTH}`);
    assert.ok(MAX_APPLIED_LENGTH - worstQuery.length >= 300, "room remains for later changes");
    // The whole submitted form: every visible field, the hidden applied search and the intent.
    const body = new URLSearchParams({ ...fields, place: String.fromCharCode(0xf1).repeat(80), applied: worstQuery, intent: "apply" });
    const fieldCount = [...body.keys()].length;
    assert.equal(fieldCount, 53);
    assert.ok(MAX_FORM_FIELDS - (fieldCount + 1) >= 8, `${fieldCount} fields (${fieldCount + 1} with an invalid Just me), limit ${MAX_FORM_FIELDS}`);
    assert.ok(Buffer.byteLength(body.toString()) < 4096 - 500, `${Buffer.byteLength(body.toString())} bytes, limit 4096`);
  });
});

describe("broadening with financial assistance filters", () => {
  it("offers counted choices to include unconfirmed details or drop each option", () => {
    const tight = near(25, { aid: request({ HOUSING_COST_GRANT: true, PAYMENT_ARRANGEMENT: true, INSURANCE_COUNSELING: true }) });
    assert.equal(search(demoListings, tight).counts.total, 0);
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.label, o.count]), [
      ["radius", "Search within 50 miles of ZIP 86442", 0],
      ["unknown-aid", "Also show programs whose financial assistance details are not confirmed", 4],
      ["any-aid-HOUSING_COST_GRANT", "Remove the housing-cost grant or assistance requirement", 0],
      ["any-aid-PAYMENT_ARRANGEMENT", "Remove the payment arrangement requirement", 0],
      ["any-aid-INSURANCE_COUNSELING", "Remove the insurance for counseling requirement", 0],
      ["all-arizona", "Search all of Arizona, without a city or ZIP", 0],
    ]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
    assert.deepEqual(options.find((o) => o.kind === "any-aid-PAYMENT_ARRANGEMENT").fields, [["place", "86442"], ["radius", "25"], ["aidGrant", "1"], ["aidCounseling", "1"]]);
    const single = near(25, { aid: request({ INSURANCE_MEDICAL_CARE: true }) });
    assert.equal(broadeningOptions(demoListings, single, { now: NOW }).find((o) => o.kind === "any-aid-INSURANCE_MEDICAL_CARE").criteria.includeUnknownAid, false);
    const included = broadeningOptions(demoListings, { ...single, includeUnknownAid: true }, { now: NOW });
    assert.ok(!included.some((o) => o.kind === "unknown-aid"), "already included");
    assert.equal(included.find((o) => o.kind === "any-aid-INSURANCE_MEDICAL_CARE").criteria.includeUnknownAid, false, "removing the last requirement drops the inclusion choice");
  });
});

describe("financial assistance wording", () => {
  it("names the specific options in flags and the applied summary", () => {
    const applied = criteria({ aid: request({ HOUSING_COST_GRANT: true, INSURANCE_COUNSELING: true, INSURANCE_SUBSTANCE_USE_TREATMENT: true }), includeUnknownAid: true });
    assert.deepEqual(fmt.appliedCriteria(applied).slice(-2), ["Financial assistance needed: housing-cost assistance, insurance for counseling and insurance for substance use treatment", "Unconfirmed financial assistance details included"]);
    assert.deepEqual(fmt.appliedCriteria(criteria()).filter((item) => /inancial/.test(item)), [], "nothing about financial assistance when nothing is chosen");
    assert.equal(fmt.aidNouns(["PAYMENT_ARRANGEMENT"]), "a payment arrangement");
    assert.equal(fmt.aidNouns(["HOUSING_COST_GRANT", "INSURANCE_COUNSELING"]), "housing-cost assistance and insurance for counseling");
    assert.deepEqual(fmt.aidFactValue("INSURANCE_MEDICAL_CARE", normalizeAidFact(notAvailable("INSURANCE_MEDICAL_CARE", { note: "No insurance accepted." }))), { text: "Not offered, per the reviewed listing", detail: "No insurance accepted." });
    assert.deepEqual(fmt.aidFactValue("HOUSING_COST_GRANT", undefined), { text: "Not yet confirmed", detail: null });
    for (const topic of AID_TOPICS) assert.doesNotMatch(fmt.aidFactValue(topic, normalizeAidFact(available(topic, "Something documented"))).text, /guarantee|will receive|approved|covered/i);
  });
});
