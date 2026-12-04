// Family and household filters (PRD section 10, family): typed facts only,
// a whole-household request needing confirmed support within stated number
// and age limits, confirmed incompatibilities always excluded, unknown or
// conditional facts only by explicit and labeled inclusion, independent
// support services, overnight accommodation kept separate from visits, and
// the form, applied-field, request-limit and broadening round trips. Records
// beyond the seed fixtures are clearly fictional test records.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createPlaceIndex } from "../src/catalog/reference-points.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, parseAppliedCriteria, MAX_APPLIED_LENGTH } from "../src/catalog/search.js";
import { familyFrom, familyOutcome, bandCoverage, normalizeFamilyFact, parseHouseholdCount, noFamilyRequest, requestedTopics, FAMILY_TOPICS, CHILD_BANDS, MAX_HOUSEHOLD_COUNT } from "../src/catalog/family.js";
import { noWaitLimits } from "../src/catalog/waits.js";
import { MAX_FORM_FIELDS } from "../src/routes/search.js";
import * as fmt from "../src/catalog/format.js";

const NOW = DEMO_AS_OF;
const places = createPlaceIndex();
const ZIP = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
const names = (outcome) => outcome.results.map((r) => r.listing.programName);
const request = (overrides = {}) => Object.freeze({ ...noFamilyRequest(), ...overrides });
const criteria = (overrides = {}) => ({ place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: Object.freeze(noWaitLimits()), includeUnknownWaits: false, acceptingOnly: false, family: request(), includeUnknownFamily: false, sortChoice: null, ...overrides });
const near = (radiusMiles, overrides = {}) => criteria({ place: ZIP, placeInput: "86442", radiusMiles, ...overrides });
const search = (listings, c) => searchListings(listings, c, { now: NOW });
const pl = data.ids.programLocations;

// A clearly fictional test record with the given family facts.
let nextId = 0;
function fictional(name, family = []) {
  nextId += 1;
  const key = `f${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: { id: `lv-${key}`, status: "PUBLISHED", listingType: "RESEARCH", intakeStatus: "UNKNOWN", lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z"), reviewedAt: new Date("2026-11-19T17:00:00.000Z") },
    programLocationId: `pl-${key}`,
    program: { name: `${name} (fictional test record)`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Fictional Test Housing Organization", isFictional: true },
    location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true },
    family,
  });
}
const available = (topic, limits = {}) => ({ topic, state: "AVAILABLE", maxCount: limits.maxCount ?? null, minAgeYears: limits.minAgeYears ?? null, maxAgeYears: limits.maxAgeYears ?? null, note: limits.note ?? null });
const notAvailable = (topic) => ({ topic, state: "NOT_AVAILABLE" });
const conditional = (topic, note) => ({ topic, state: "CONDITIONAL", note });
// A fictional program that confirms housing for a whole family and every support.
const wholeFamily = () =>
  fictional("Juniper Family Commons", [
    available("PARTICIPANT_ALONE"),
    available("CHILDREN", { maxCount: 3, minAgeYears: 0, maxAgeYears: 12 }),
    available("PARTNER"),
    available("OTHER_MEMBERS", { maxCount: 2 }),
    available("COMBINED_HOUSEHOLD", { maxCount: 4 }),
    available("CHILDCARE"),
    available("PARENTING_SUPPORT"),
    available("REUNIFICATION_SUPPORT"),
  ]);

describe("typed family facts", () => {
  it("treats missing, incomplete or malformed facts as unknown, never as unlimited", () => {
    const unknown = { state: "UNKNOWN", maxCount: null, minAgeYears: null, maxAgeYears: null, note: null };
    assert.deepEqual(Object.keys(familyFrom([])), FAMILY_TOPICS);
    for (const fact of Object.values(familyFrom([]))) assert.deepEqual(fact, unknown);
    for (const row of [
      available("CHILDREN"),
      available("CHILDREN", { maxCount: 3 }),
      available("CHILDREN", { maxCount: 3, minAgeYears: 5, maxAgeYears: 2 }),
      available("CHILDREN", { maxCount: 3, minAgeYears: 0, maxAgeYears: 18 }),
      available("CHILDREN", { maxCount: 0, minAgeYears: 0, maxAgeYears: 12 }),
      available("OTHER_MEMBERS"),
      conditional("PARTNER", "   "),
      { topic: "CHILDREN", state: "SOMETIMES" },
      { topic: "PETS", state: "AVAILABLE" },
    ]) {
      assert.deepEqual(normalizeFamilyFact(row), unknown, JSON.stringify(row));
    }
    assert.deepEqual(normalizeFamilyFact(available("CHILDREN", { maxCount: 3, minAgeYears: 0, maxAgeYears: 12 })), { state: "AVAILABLE", maxCount: 3, minAgeYears: 0, maxAgeYears: 12, note: null });
    assert.equal(normalizeFamilyFact(notAvailable("PARTNER")).state, "NOT_AVAILABLE");
  });

  it("loads each fixture's family facts from its published version only", async () => {
    const byName = Object.fromEntries(demoListings.map((l) => [l.programName, l.family]));
    assert.equal(byName["Canyon Path Residence"].CHILDREN.state, "NOT_AVAILABLE");
    assert.equal(byName["Canyon Path Residence"].PARTNER.state, "NOT_AVAILABLE");
    assert.equal(byName["Canyon Path Residence"].OTHER_MEMBERS.state, "NOT_AVAILABLE");
    for (const family of Object.values(byName)) assert.equal(family.PARTICIPANT_ALONE.state, "AVAILABLE");
    assert.equal(byName["Mesa Grove House"].CHILDREN.state, "UNKNOWN", "an explicit UNKNOWN row");
    for (const family of Object.values(byName)) for (const topic of ["CHILDCARE", "PARENTING_SUPPORT", "REUNIFICATION_SUPPORT"]) assert.equal(family[topic].state, "UNKNOWN");
    // A superseded version's facts never apply.
    const superseded = data.listingVersions.find((v) => v.programLocationId === pl.canyon && v.status === "SUPERSEDED");
    const catalog = createDemoCatalog({ data: { ...data, listingFamilyFacts: [...data.listingFamilyFacts, { id: "old", listingVersionId: superseded.id, topic: "CHILDCARE", state: "AVAILABLE" }] } });
    const canyon = (await catalog.listPublished()).find((l) => l.programLocationId === pl.canyon);
    assert.equal(canyon.family.CHILDCARE.state, "UNKNOWN");
  });
});

describe("household matching", () => {
  it("matches a whole household only when every member is confirmed within the stated limits", () => {
    const household = request({ under5: 1, age5to12: 1, partner: true, otherMembers: 1, CHILDCARE: true, PARENTING_SUPPORT: true, REUNIFICATION_SUPPORT: true });
    assert.deepEqual(familyOutcome(wholeFamily().family, household), { excluded: false, unconfirmed: [] });
    const outcome = search([wholeFamily()], criteria({ family: household }));
    assert.deepEqual(names(outcome), ["Juniper Family Commons (fictional test record)"]);
    assert.deepEqual(outcome.results[0].unconfirmedFamily, [], "a confirmed match, not an included unknown");
    assert.deepEqual(requestedTopics(household), ["CHILDREN", "PARTNER", "OTHER_MEMBERS", "COMBINED_HOUSEHOLD", "CHILDCARE", "PARENTING_SUPPORT", "REUNIFICATION_SUPPORT"]);
  });

  it("applies children and other-member capacity at its exact boundary", () => {
    const facts = wholeFamily().family;
    assert.equal(familyOutcome(facts, request({ under5: 2, age5to12: 1 })).excluded, false, "3 children at a limit of 3");
    assert.equal(familyOutcome(facts, request({ under5: 2, age5to12: 2 })).excluded, true, "4 children over a limit of 3");
    assert.equal(familyOutcome(facts, request({ otherMembers: 2 })).excluded, false, "2 others at a limit of 2");
    assert.equal(familyOutcome(facts, request({ otherMembers: 3 })).excluded, true, "3 others over a limit of 2");
    // Over capacity excludes even when unconfirmed details are included.
    assert.deepEqual(names(search([wholeFamily()], criteria({ family: request({ age5to12: 4 }), includeUnknownFamily: true }))), []);
  });

  it("treats full age-band coverage as confirmed, partial overlap as unconfirmed and no overlap as incompatible", () => {
    const ranged = (minAgeYears, maxAgeYears) => familyFrom([available("CHILDREN", { maxCount: 5, minAgeYears, maxAgeYears })]);
    const outcome = (facts, bands) => {
      const result = familyOutcome(facts, request(bands));
      return result.excluded ? "excluded" : result.unconfirmed.length ? "unconfirmed" : "match";
    };
    // Bands: under 5 is 0 to 4, then 5 to 12, then 13 to 17.
    assert.deepEqual(CHILD_BANDS.map((b) => [b.minAge, b.maxAge]), [[0, 4], [5, 12], [13, 17]]);
    const zeroToTwelve = ranged(0, 12);
    assert.equal(bandCoverage(CHILD_BANDS[0], zeroToTwelve.CHILDREN), "full");
    assert.equal(outcome(zeroToTwelve, { under5: 1, age5to12: 1 }), "match");
    assert.equal(outcome(zeroToTwelve, { age13to17: 1 }), "excluded", "13 to 17 lies entirely above a 12-year limit");
    assert.equal(outcome(ranged(0, 4), { age5to12: 1 }), "excluded", "the 4/5 boundary: no overlap");
    assert.equal(outcome(ranged(5, 17), { under5: 1 }), "excluded", "under 5 lies entirely below a range starting at 5");
    assert.equal(outcome(ranged(1, 12), { under5: 1 }), "unconfirmed", "ages 1 to 12 cover part of the under-5 band (not age 0)");
    assert.equal(bandCoverage(CHILD_BANDS[0], ranged(1, 12).CHILDREN), "partial");
    assert.equal(outcome(ranged(0, 14), { age13to17: 1 }), "unconfirmed", "ages 13 and 14 overlap the 13-to-17 band");
    assert.equal(outcome(ranged(3, 8), { under5: 1, age5to12: 1 }), "unconfirmed", "both bands partly covered");
    assert.equal(outcome(ranged(1, 12), { under5: 1, age13to17: 1 }), "excluded", "one band with no overlap excludes the household, even if another is partial");
    assert.equal(outcome(ranged(0, 17), { age13to17: 1 }), "match");
  });

  it("leaves under 5 against ages 1 to 12 out with the inclusion box off, and marks it with the box on", () => {
    const oneToTwelve = fictional("Mesquite Family House", [available("CHILDREN", { maxCount: 2, minAgeYears: 1, maxAgeYears: 12 })]);
    const household = request({ under5: 1 });
    assert.deepEqual(names(search([oneToTwelve], criteria({ family: household }))), [], "box off: not a confirmed match");
    const included = search([oneToTwelve], criteria({ family: household, includeUnknownFamily: true }));
    assert.deepEqual(names(included), ["Mesquite Family House (fictional test record)"], "box on: shown, not excluded as a no");
    assert.deepEqual(included.results[0].unconfirmedFamily, ["CHILDREN"]);
  });

  it("requires confirmed joint accommodation, within any shared limit, for a household mixing kinds of member", () => {
    const children = available("CHILDREN", { maxCount: 3, minAgeYears: 0, maxAgeYears: 17 });
    const outcomeOf = (facts, family) => familyOutcome(familyFrom(facts), request(family));
    // A confirmed combination with a shared limit of 3 people besides the resident.
    const combined = [children, available("PARTNER"), available("COMBINED_HOUSEHOLD", { maxCount: 3 })];
    assert.deepEqual(outcomeOf(combined, { partner: true, age5to12: 2 }), { excluded: false, unconfirmed: [] }, "partner and 2 children: 3 people at the shared limit");
    assert.equal(outcomeOf(combined, { partner: true, age5to12: 3 }).excluded, true, "4 people over the shared limit of 3, though 3 children fit on their own");
    assert.equal(outcomeOf([children, available("COMBINED_HOUSEHOLD", { maxCount: 2 })], { age5to12: 3 }).excluded, true, "a shared limit also caps a single kind of member");
    // Mutually exclusive arrangements: children-only and couples-only options.
    const exclusive = [children, available("PARTNER"), notAvailable("COMBINED_HOUSEHOLD")];
    assert.equal(outcomeOf(exclusive, { partner: true, age5to12: 1 }).excluded, true, "a partner and a child cannot live together here");
    assert.deepEqual(outcomeOf(exclusive, { age5to12: 1 }), { excluded: false, unconfirmed: [] }, "a child alone fits the children-only option");
    assert.deepEqual(outcomeOf(exclusive, { partner: true }), { excluded: false, unconfirmed: [] }, "a partner alone fits the couples-only option");
    assert.deepEqual(names(search([fictional("Exclusive options", exclusive)], criteria({ family: request({ partner: true, age5to12: 1 }), includeUnknownFamily: true }))), [], "never included, even with the box on");
    // Separate permissions with unknown joint eligibility.
    const separate = [children, available("PARTNER")];
    assert.deepEqual(outcomeOf(separate, { partner: true, age5to12: 1 }), { excluded: false, unconfirmed: ["COMBINED_HOUSEHOLD"] }, "separate permissions never imply they combine");
    const record = fictional("Separate permissions", separate);
    assert.deepEqual(names(search([record], criteria({ family: request({ partner: true, age5to12: 1 }) }))), []);
    assert.deepEqual(search([record], criteria({ family: request({ partner: true, age5to12: 1 }), includeUnknownFamily: true })).results[0].unconfirmedFamily, ["COMBINED_HOUSEHOLD"]);
    assert.equal(fmt.familyNouns(["COMBINED_HOUSEHOLD"]), "living together as one household");
    // Visits remain a separate rule: no family topic is about visiting.
    assert.ok(!FAMILY_TOPICS.some((topic) => /VISIT/.test(topic)));
  });

  it("includes mixed known and unknown facts only when chosen, and marks each unconfirmed part", () => {
    const mixed = fictional("Saguaro Shared Living", [available("CHILDREN", { maxCount: 2, minAgeYears: 0, maxAgeYears: 17 }), conditional("CHILDCARE", "Childcare by referral only.")]);
    const household = request({ age5to12: 1, partner: true, CHILDCARE: true });
    assert.deepEqual(familyOutcome(mixed.family, household), { excluded: false, unconfirmed: ["PARTNER", "COMBINED_HOUSEHOLD", "CHILDCARE"] });
    assert.deepEqual(names(search([mixed], criteria({ family: household }))), [], "not a strict match");
    const included = search([mixed], criteria({ family: household, includeUnknownFamily: true }));
    assert.deepEqual(included.results[0].unconfirmedFamily, ["PARTNER", "COMBINED_HOUSEHOLD", "CHILDCARE"]);
    assert.equal(included.counts.unconfirmedFamily, 1);
    // A confirmed "no" anywhere excludes, whatever else is unknown.
    const refuses = fictional("Ocotillo House", [notAvailable("CHILDREN")]);
    assert.deepEqual(names(search([refuses], criteria({ family: request({ age5to12: 1, partner: true }), includeUnknownFamily: true }))), []);
  });

  it("matches each support service independently", () => {
    for (const offered of ["CHILDCARE", "PARENTING_SUPPORT", "REUNIFICATION_SUPPORT"]) {
      const others = ["CHILDCARE", "PARENTING_SUPPORT", "REUNIFICATION_SUPPORT"].filter((t) => t !== offered);
      const program = fictional(`Only ${offered}`, [available(offered), ...others.map(notAvailable)]);
      assert.deepEqual(familyOutcome(program.family, request({ [offered]: true })), { excluded: false, unconfirmed: [] }, `${offered} alone matches`);
      for (const other of others) assert.equal(familyOutcome(program.family, request({ [other]: true })).excluded, true, `${other} is refused where only ${offered} is offered`);
      assert.equal(familyOutcome(program.family, request({ [offered]: true, [others[0]]: true })).excluded, true, "requesting two needs both");
    }
    const conditionalOnly = fictional("Conditional parenting", [conditional("PARENTING_SUPPORT", "Weekly group by referral.")]);
    assert.deepEqual(names(search([conditionalOnly], criteria({ family: request({ PARENTING_SUPPORT: true }) }))), []);
    assert.deepEqual(search([conditionalOnly], criteria({ family: request({ PARENTING_SUPPORT: true }), includeUnknownFamily: true })).results[0].unconfirmedFamily, ["PARENTING_SUPPORT"]);
  });

  it("matches Canyon Path's 7-day visits but excludes it when children must live there, even with unknowns included", () => {
    const visits = noWaitLimits();
    visits.VISITORS = 7;
    const withVisits = near(25, { maxWaitDays: Object.freeze(visits) });
    assert.deepEqual(names(search(demoListings, withVisits)), ["Canyon Path Residence"], "overnight family housing is separate from visits");
    const withChild = { ...withVisits, family: request({ under5: 1 }) };
    assert.deepEqual(names(search(demoListings, withChild)), []);
    const everythingIncluded = search(demoListings, { ...withChild, includeUnknownFamily: true, includeUnknownWaits: true });
    assert.ok(!names(everythingIncluded).includes("Canyon Path Residence"), "a confirmed incompatibility is never included");
    assert.deepEqual(names(everythingIncluded), ["Desert Crossing Living", "Mesa Grove House"]);
  });

  it("matches Just me only where living alone is confirmed", () => {
    assert.equal(search(demoListings, criteria({ family: request({ alone: true }) })).counts.total, 4);
    const familyOnly = fictional("Family-only Residence", [notAvailable("PARTICIPANT_ALONE"), available("CHILDREN", { maxCount: 4, minAgeYears: 0, maxAgeYears: 17 })]);
    assert.deepEqual(names(search([familyOnly], criteria({ family: request({ alone: true }), includeUnknownFamily: true }))), []);
    assert.deepEqual(names(search([familyOnly], criteria({ family: request({ under5: 1 }) }))), ["Family-only Residence (fictional test record)"]);
  });

  it("matches on typed facts only, never the reviewed family-housing wording", async () => {
    // Without its typed CHILDREN row, Canyon Path's children fact is unknown,
    // even though its profile statement still rules children out.
    const catalog = createDemoCatalog({ data: { ...data, listingFamilyFacts: data.listingFamilyFacts.filter((f) => !(f.topic === "CHILDREN" && f.state === "NOT_AVAILABLE")) } });
    const profile = await catalog.getProfile(pl.canyon);
    assert.equal(profile.facts.FAMILY_HOUSING.statement, "No housing for children, partners or other household members");
    assert.equal(profile.listing.family.CHILDREN.state, "UNKNOWN");
  });
});

describe("reading and carrying the household request", () => {
  it("reads counts and age bands only, with blank as no household preference", () => {
    const ok = readSearchForm({ childrenUnder5: "1", children5to12: " 2 ", children13to17: "", partner: "1", otherMembers: "007", needChildcare: "on", needReunification: "1", familyUnknown: "1" }, places);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.criteria.family, { alone: false, under5: 1, age5to12: 2, age13to17: 0, partner: true, otherMembers: 7, CHILDCARE: true, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: true });
    assert.equal(ok.criteria.includeUnknownFamily, true);
    const blank = readSearchForm({}, places).criteria;
    assert.deepEqual(blank.family, noFamilyRequest());
    assert.equal(blank.includeUnknownFamily, false);
    assert.equal(readSearchForm({ familyUnknown: "1" }, places).criteria.includeUnknownFamily, false, "inclusion needs a family choice");
    assert.equal(readSearchForm({ householdAlone: "1" }, places).criteria.family.alone, true);
    assert.deepEqual(readSearchForm({ childrenUnder5: "0", otherMembers: "0" }, places).criteria.family, noFamilyRequest(), "zero counts are no preference");
  });

  it("rejects malformed, negative, fractional and oversized counts, and Just me with anyone else, keeping what was typed", () => {
    for (const typed of ["-1", "1.5", "two", "1e1", "+1", "1 0"]) assert.deepEqual(parseHouseholdCount(typed), { problem: "format" }, typed);
    for (const typed of ["2147483648", "9999999999", "999999999999"]) assert.deepEqual(parseHouseholdCount(typed), { problem: "too-large" }, typed);
    assert.deepEqual(parseHouseholdCount(String(MAX_HOUSEHOLD_COUNT)), { count: 2147483647 });
    for (const typed of ["21", "100", "0021"]) assert.equal(parseHouseholdCount(typed).problem, undefined, `${typed} is within the database integer range`);
    const bad = readSearchForm({ householdAlone: "1", partner: "1", childrenUnder5: "two", children13to17: "2147483648", otherMembers: "-1" }, places);
    assert.equal(bad.criteria, null);
    assert.deepEqual(bad.errors.map((e) => e.field), ["householdAlone", "childrenUnder5", "children13to17", "otherMembers"], "errors follow the form's order");
    assert.equal(bad.errors[0].message, "Choose Just me, or enter the people who would live with you, but not both.");
    assert.equal(bad.errors[1].message, "Enter how many children under 5 as a whole number, such as 0, 1 or 2, or leave it blank.");
    assert.equal(bad.errors[2].message, "Enter 2,147,483,647 or fewer children aged 13 to 17, or leave it blank.");
    assert.deepEqual([bad.values.childrenUnder5, bad.values.children13to17, bad.values.otherMembers], ["two", "2147483648", "-1"]);
    assert.equal(readSearchForm({ householdAlone: "1", otherMembers: "1" }, places).errors[0].field, "householdAlone");
  });

  it("round-trips through the applied field, with the sort kept last", () => {
    const applied = readSearchForm({ place: "86442", radius: "25", children5to12: "2", partner: "1", needParenting: "1", familyUnknown: "1", sort: "name" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=25&children5to12=2&partner=1&needParenting=1&familyUnknown=1&sort=name");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(formFields(applied).at(-1), ["sort", "name"]);
    for (const tampered of ["childrenUnder5=2147483648", "householdAlone=1&partner=1", "otherMembers=1.5"]) assert.equal(parseAppliedCriteria(tampered, places), null, tampered);
  });

  it("fits the largest valid combined form and its return state within the request limits", () => {
    // Every filter at its largest valid value. Just me cannot combine with
    // members, so the largest household uses every count.
    const fields = {
      place: "Lake Havasu City", radius: "50", maxWeekly: "9,999.99", unknownCost: "1",
      waitWork: "2147483647", waitOutings: "2147483647", waitVisitors: "2147483647", waitPhone: "2147483647", waitUnknown: "1", accepting: "1",
      childrenUnder5: "2147483647", children5to12: "2147483647", children13to17: "2147483647", partner: "1", otherMembers: "2147483647",
      needChildcare: "1", needParenting: "1", needReunification: "1", familyUnknown: "1", sort: "reviewed",
    };
    const applied = readSearchForm(fields, places).criteria;
    assert.ok(applied, "the largest valid form is valid");
    const query = toQueryString(applied);
    assert.deepEqual(parseAppliedCriteria(query, places), applied, "the return state parses back exactly");
    // The worst-case place: 80 characters that each percent-encode to six.
    const worstPlace = { ...applied, placeInput: String.fromCharCode(0xf1).repeat(80) };
    const worstQuery = toQueryString(worstPlace);
    assert.ok(worstQuery.length <= MAX_APPLIED_LENGTH, `worst-case applied search is ${worstQuery.length} characters, limit ${MAX_APPLIED_LENGTH}`);
    // The whole submitted form: every visible field, the hidden applied search and the intent.
    const body = new URLSearchParams({ ...fields, place: String.fromCharCode(0xf1).repeat(80), applied: worstQuery, intent: "apply" });
    assert.ok([...body.keys()].length <= MAX_FORM_FIELDS, `${[...body.keys()].length} fields, limit ${MAX_FORM_FIELDS}`);
    assert.ok(Buffer.byteLength(body.toString()) < 4096, `${Buffer.byteLength(body.toString())} bytes, limit 4096`);
  });
});

describe("broadening with family filters", () => {
  it("offers counted choices to include unconfirmed details, drop the household or drop each support", () => {
    const tight = near(25, { family: request({ under5: 1, CHILDCARE: true, REUNIFICATION_SUPPORT: true }) });
    assert.equal(search(demoListings, tight).counts.total, 0);
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.label, o.count]), [
      ["radius", "Search within 50 miles of ZIP 86442", 0],
      ["unknown-family", "Also show programs whose family details are not confirmed", 3],
      ["any-household", "Remove the household preference", 0],
      ["any-support-CHILDCARE", "Remove the childcare requirement", 0],
      ["any-support-REUNIFICATION_SUPPORT", "Remove the reunification support requirement", 0],
      ["all-arizona", "Search all of Arizona, without a city or ZIP", 0],
    ]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
    const household = options.find((o) => o.kind === "any-household");
    assert.deepEqual(household.fields, [["place", "86442"], ["radius", "25"], ["needChildcare", "1"], ["needReunification", "1"]]);
  });
});

describe("family wording", () => {
  it("describes typed facts and the household request without names or birth dates", () => {
    const facts = wholeFamily().family;
    assert.deepEqual(fmt.familyFactValue("CHILDREN", facts.CHILDREN), { text: "Up to 3 children aged 0 to 12", detail: null });
    assert.equal(fmt.familyFactValue("OTHER_MEMBERS", facts.OTHER_MEMBERS).text, "Up to 2 other household members");
    assert.equal(fmt.familyFactValue("PARTNER", facts.PARTNER).text, "Accepted");
    assert.equal(fmt.familyFactValue("COMBINED_HOUSEHOLD", facts.COMBINED_HOUSEHOLD).text, "Allowed, up to 4 people living with you in total");
    assert.equal(fmt.familyFactValue("COMBINED_HOUSEHOLD", { state: "NOT_AVAILABLE", note: null }).text, "Not allowed: one kind of household member at a time");
    assert.equal(fmt.familyFactValue("CHILDCARE", facts.CHILDCARE).text, "Available");
    assert.equal(fmt.familyFactValue("PARTNER", { state: "NOT_AVAILABLE", note: null }).text, "Not accepted");
    assert.equal(fmt.familyFactValue("PARENTING_SUPPORT", { state: "NOT_AVAILABLE", note: null }).text, "Not available");
    assert.deepEqual(fmt.familyFactValue("CHILDCARE", { state: "CONDITIONAL", note: "By referral." }), { text: "Depends on conditions", detail: "By referral." });
    assert.deepEqual(fmt.familyFactValue("CHILDREN", { state: "UNKNOWN" }), { text: "Not yet confirmed", detail: null });
    assert.equal(fmt.householdCriterion(request({ alone: true })), "Household: just you");
    assert.equal(fmt.householdCriterion(request({ under5: 1, age13to17: 2, partner: true, otherMembers: 1 })), "Household: you, 3 children (1 under 5, 2 aged 13 to 17), a partner and 1 other household member");
    assert.equal(fmt.householdCriterion(request()), null);
    const applied = criteria({ family: request({ age5to12: 1, CHILDCARE: true, PARENTING_SUPPORT: true }), includeUnknownFamily: true });
    assert.deepEqual(fmt.appliedCriteria(applied).slice(-3), ["Household: you, 1 child (1 aged 5 to 12)", "Family support: childcare and parenting support", "Unconfirmed family details included"]);
    assert.equal(fmt.familyNouns(["CHILDREN", "PARTNER", "CHILDCARE"]), "children, a partner and childcare");
  });
});
