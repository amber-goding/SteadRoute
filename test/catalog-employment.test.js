// Employment filters (PRD section 10, employment): typed facts only, every
// selected need matching a confirmed fact, confirmed incompatibilities always
// excluded, unknown or conditional facts only by explicit and labeled
// inclusion, entry and shift rules kept separate from the Work waiting
// period, assistance kept separate from training, and the form,
// applied-field, request-limit and broadening round trips. Records beyond the
// seed fixtures are clearly fictional test records.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createPlaceIndex } from "../src/catalog/reference-points.js";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formFields, formValuesFor, parseAppliedCriteria, MAX_APPLIED_LENGTH } from "../src/catalog/search.js";
import { employmentFrom, employmentOutcome, normalizeEmploymentFact, noEmploymentRequest, requestedEmploymentTopics, EMPLOYMENT_TOPICS, EMPLOYMENT_TOPIC_DEFS } from "../src/catalog/employment.js";
import { noFamilyRequest } from "../src/catalog/family.js";
import { noWaitLimits } from "../src/catalog/waits.js";
import { MAX_FORM_FIELDS } from "../src/routes/search.js";
import * as fmt from "../src/catalog/format.js";

const NOW = DEMO_AS_OF;
const places = createPlaceIndex();
const ZIP = places.lookup("86442").point;
const demoListings = await createDemoCatalog().listPublished();
const names = (outcome) => outcome.results.map((r) => r.listing.programName);
const request = (overrides = {}) => Object.freeze({ ...noEmploymentRequest(), ...overrides });
const criteria = (overrides = {}) => ({ place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: Object.freeze(noWaitLimits()), includeUnknownWaits: false, acceptingOnly: false, family: noFamilyRequest(), includeUnknownFamily: false, employment: request(), includeUnknownEmployment: false, sortChoice: null, ...overrides });
const near = (radiusMiles, overrides = {}) => criteria({ place: ZIP, placeInput: "86442", radiusMiles, ...overrides });
const search = (listings, c) => searchListings(listings, c, { now: NOW });
const waitsOf = (overrides) => Object.freeze({ ...noWaitLimits(), ...overrides });

// A clearly fictional test record with the given employment facts and waits.
let nextId = 0;
function fictional(name, employment = [], waits = []) {
  nextId += 1;
  const key = `e${String(nextId).padStart(3, "0")}`;
  return toListingRecord({
    version: { id: `lv-${key}`, status: "PUBLISHED", listingType: "RESEARCH", intakeStatus: "UNKNOWN", lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z"), reviewedAt: new Date("2026-11-19T17:00:00.000Z") },
    programLocationId: `pl-${key}`,
    program: { name: `${name} (fictional test record)`, category: "TRANSITIONAL_HOUSING" },
    organization: { legalName: "Fictional Test Housing Organization", isFictional: true },
    location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true },
    employment,
    waits,
  });
}
const available = (topic, note = null) => ({ topic, state: "AVAILABLE", note });
const notAvailable = (topic, note = null) => ({ topic, state: "NOT_AVAILABLE", note });
const conditional = (topic, note) => ({ topic, state: "CONDITIONAL", note });
const workWait = (days, note = null) => ({ activity: "WORK_START", state: "CONFIRMED", days, note });
const outcomeOf = (facts, selected) => employmentOutcome(employmentFrom(facts), request(selected));

describe("typed employment facts", () => {
  it("treats missing, incomplete or malformed facts as unknown, never as confirmed", () => {
    const unknown = { state: "UNKNOWN", note: null };
    assert.deepEqual(Object.keys(employmentFrom([])), EMPLOYMENT_TOPICS);
    for (const fact of Object.values(employmentFrom([]))) assert.deepEqual(fact, unknown);
    for (const row of [
      conditional("SHIFT_OVERNIGHT", null),
      conditional("SHIFT_OVERNIGHT", "   "),
      { topic: "SHIFT_OVERNIGHT", state: "SOMETIMES" },
      { topic: "SHIFT_OVERNIGHT" },
      { topic: "SHIFT_NIGHTS", state: "AVAILABLE" },
      { topic: "WORK_START", state: "AVAILABLE" },
      null,
    ]) {
      assert.deepEqual(normalizeEmploymentFact(row), unknown, JSON.stringify(row));
    }
    const facts = employmentFrom([{ topic: "SHIFT_NIGHTS", state: "AVAILABLE" }, { topic: "SHIFT_EVENING", state: "AVAILABLE" }]);
    assert.deepEqual(Object.keys(facts), EMPLOYMENT_TOPICS, "an unknown topic never adds a key");
    assert.equal(facts.SHIFT_EVENING.state, "AVAILABLE");
  });

  it("keeps the reviewed condition or exception beside a confirmed fact, trimmed", () => {
    assert.deepEqual(normalizeEmploymentFact(available("SHIFT_OVERNIGHT", "  Not at the kitchen job.  ")), { state: "AVAILABLE", note: "Not at the kitchen job." });
    assert.deepEqual(normalizeEmploymentFact(notAvailable("SHIFT_WEEKEND", "Weekends are for chores.")), { state: "NOT_AVAILABLE", note: "Weekends are for chores." });
    assert.deepEqual(normalizeEmploymentFact(conditional("SHIFT_OVERNIGHT", "Staff approval required.")), { state: "CONDITIONAL", note: "Staff approval required." });
    assert.deepEqual(normalizeEmploymentFact({ topic: "JOB_TRAINING", state: "AVAILABLE", note: "   " }), { state: "AVAILABLE", note: null });
  });

  it("reads each topic from the listing version it belongs to, with the seed's own rows", () => {
    const byName = (name) => demoListings.find((l) => l.programName === name);
    assert.equal(byName("Desert Crossing Living").employment.SHIFT_OVERNIGHT.state, "CONDITIONAL");
    assert.equal(byName("Desert Crossing Living").employment.SHIFT_OVERNIGHT.note, "Overnight shifts require staff approval.");
    assert.equal(byName("Riverbend Transition House").employment.EMPLOYMENT_ASSISTANCE.state, "AVAILABLE");
    assert.equal(byName("Riverbend Transition House").employment.JOB_TRAINING.state, "UNKNOWN");
    assert.equal(byName("Canyon Path Residence").employment.ENTRY_WITHOUT_JOB.state, "UNKNOWN");
  });
});

describe("employment matching", () => {
  it("needs every selected choice to be a confirmed fact", () => {
    const all = [available("ENTRY_WITHOUT_JOB"), available("SHIFT_EVENING"), available("SHIFT_OVERNIGHT"), available("SHIFT_WEEKEND"), available("SHIFT_VARIABLE"), available("EMPLOYMENT_ASSISTANCE"), available("JOB_TRAINING")];
    const everything = Object.fromEntries(EMPLOYMENT_TOPICS.map((topic) => [topic, true]));
    assert.deepEqual(outcomeOf(all, everything), { excluded: false, unconfirmed: [] });
    for (const topic of EMPLOYMENT_TOPICS) {
      const missing = all.filter((row) => row.topic !== topic);
      assert.deepEqual(outcomeOf(missing, everything), { excluded: false, unconfirmed: [topic] }, `${topic} missing is unconfirmed, not a match`);
      const refused = [...missing, notAvailable(topic)];
      assert.deepEqual(outcomeOf(refused, everything), { excluded: true, unconfirmed: [] }, `${topic} refused excludes`);
    }
    assert.deepEqual(outcomeOf([], {}), { excluded: false, unconfirmed: [] }, "no choices, nothing to match");
    const program = fictional("Whole work program", all);
    assert.deepEqual(names(search([program], criteria({ employment: request(everything) }))), ["Whole work program (fictional test record)"]);
    assert.deepEqual(names(search([fictional("Partial", all.slice(0, 3))], criteria({ employment: request(everything) }))), [], "unconfirmed choices need explicit inclusion");
  });

  it("includes unknown or conditional facts only when chosen, and marks what remains unconfirmed", () => {
    const mixed = fictional("Saguaro Work House", [available("SHIFT_EVENING"), conditional("SHIFT_OVERNIGHT", "Staff approval required."), notAvailable("JOB_TRAINING")]);
    const wants = request({ SHIFT_EVENING: true, SHIFT_OVERNIGHT: true, SHIFT_VARIABLE: true });
    assert.deepEqual(employmentOutcome(mixed.employment, wants), { excluded: false, unconfirmed: ["SHIFT_OVERNIGHT", "SHIFT_VARIABLE"] });
    assert.deepEqual(names(search([mixed], criteria({ employment: wants }))), [], "not a strict match");
    const included = search([mixed], criteria({ employment: wants, includeUnknownEmployment: true }));
    assert.deepEqual(included.results[0].unconfirmedEmployment, ["SHIFT_OVERNIGHT", "SHIFT_VARIABLE"], "the flag names only what is unconfirmed, not the confirmed evening shifts");
    assert.equal(included.counts.unconfirmedEmployment, 1);
    // A confirmed "no" anywhere excludes, whatever else is unknown, even with the box on.
    assert.deepEqual(names(search([mixed], criteria({ employment: request({ SHIFT_OVERNIGHT: true, JOB_TRAINING: true }), includeUnknownEmployment: true }))), []);
  });

  it("matches Desert Crossing's immediate work while its approval-only overnight work stays unconfirmed", () => {
    const immediate = near(25, { maxWaitDays: waitsOf({ WORK_START: 0 }) });
    const work = search(demoListings, immediate);
    assert.deepEqual(names(work), ["Canyon Path Residence", "Desert Crossing Living"], "work may begin immediately at both");
    assert.deepEqual(work.results.find((r) => r.listing.programName === "Desert Crossing Living").unconfirmedWaits, [], "a confirmed immediate start, not a flagged one");
    assert.equal(work.results[1].listing.waits.WORK_START.note, "Overnight shifts require staff approval.", "the limitation is shown beside the wait");
    // Overnight shifts: Desert's approval-only fact is not a confirmed match.
    const overnight = near(25, { employment: request({ SHIFT_OVERNIGHT: true }) });
    assert.deepEqual(names(search(demoListings, overnight)), [], "no program confirms overnight shifts");
    const withBox = search(demoListings, { ...overnight, includeUnknownEmployment: true });
    assert.deepEqual(names(withBox), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(withBox.results.map((r) => r.unconfirmedEmployment), [["SHIFT_OVERNIGHT"], ["SHIFT_OVERNIGHT"], ["SHIFT_OVERNIGHT"], ["SHIFT_OVERNIGHT"]]);
    // Both: immediate work is confirmed at Desert, overnight shifts are not.
    const both = search(demoListings, { ...immediate, employment: request({ SHIFT_OVERNIGHT: true }), includeUnknownEmployment: true });
    assert.deepEqual(names(both), ["Canyon Path Residence", "Desert Crossing Living"]);
    const desert = both.results.find((r) => r.listing.programName === "Desert Crossing Living");
    assert.deepEqual([desert.unconfirmedWaits, desert.unconfirmedEmployment], [[], ["SHIFT_OVERNIGHT"]], "the flag identifies the overnight shifts only");
    assert.deepEqual(names(search(demoListings, { ...immediate, employment: request({ SHIFT_OVERNIGHT: true }) })), [], "without the box, overnight work is not a match");
  });

  it("matches entry requirements independently of work start timing", () => {
    const early = fictional("Job-free, later start", [available("ENTRY_WITHOUT_JOB")], [workWait(14)]);
    const demanding = fictional("Job required, immediate start", [notAvailable("ENTRY_WITHOUT_JOB", "A job offer is needed before the move-in date.")], [workWait(0)]);
    const easy = fictional("Job-free, immediate start", [available("ENTRY_WITHOUT_JOB")], [workWait(0)]);
    const silent = fictional("Silent on entry, immediate start", [], [workWait(0)]);
    const all = [early, demanding, easy, silent];
    const label = (c) => names(search(all, criteria(c))).map((n) => n.replace(" (fictional test record)", ""));
    assert.deepEqual(label({ maxWaitDays: waitsOf({ WORK_START: 0 }) }), ["Job required, immediate start", "Job-free, immediate start", "Silent on entry, immediate start"], "timing alone says nothing about entry");
    assert.deepEqual(label({ employment: request({ ENTRY_WITHOUT_JOB: true }) }), ["Job-free, immediate start", "Job-free, later start"], "entry alone says nothing about timing");
    assert.deepEqual(label({ employment: request({ ENTRY_WITHOUT_JOB: true }), maxWaitDays: waitsOf({ WORK_START: 0 }) }), ["Job-free, immediate start"], "both must hold");
    const included = search(all, criteria({ employment: request({ ENTRY_WITHOUT_JOB: true }), maxWaitDays: waitsOf({ WORK_START: 0 }), includeUnknownEmployment: true }));
    assert.deepEqual(names(included).map((n) => n.replace(" (fictional test record)", "")), ["Job-free, immediate start", "Silent on entry, immediate start"], "the program that requires a job stays out");
    const silentResult = included.results.find((r) => r.listing.programName.startsWith("Silent"));
    assert.deepEqual([silentResult.unconfirmedEmployment, silentResult.unconfirmedWaits], [["ENTRY_WITHOUT_JOB"], []], "only the entry rule is flagged");
    assert.equal(fmt.employmentFactValue("ENTRY_WITHOUT_JOB", demanding.employment.ENTRY_WITHOUT_JOB).text, "Required before entry");
  });

  it("needs every required shift, one at a time or together", () => {
    const program = fictional("Shift House", [available("SHIFT_EVENING"), available("SHIFT_WEEKEND", "Weekend shifts end by 10 p.m."), notAvailable("SHIFT_OVERNIGHT"), conditional("SHIFT_VARIABLE", "Variable shifts need two weeks' notice.")]);
    const check = (selected, includeUnknownEmployment = false) => search([program], criteria({ employment: request(selected), includeUnknownEmployment }));
    assert.equal(check({ SHIFT_EVENING: true }).counts.total, 1);
    assert.equal(check({ SHIFT_WEEKEND: true }).counts.total, 1);
    assert.equal(check({ SHIFT_EVENING: true, SHIFT_WEEKEND: true }).counts.total, 1, "two required shifts, both confirmed");
    assert.equal(check({ SHIFT_EVENING: true, SHIFT_OVERNIGHT: true }).counts.total, 0, "one required shift is refused");
    assert.equal(check({ SHIFT_EVENING: true, SHIFT_OVERNIGHT: true }, true).counts.total, 0, "refused even with unconfirmed details included");
    assert.equal(check({ SHIFT_EVENING: true, SHIFT_VARIABLE: true }).counts.total, 0, "a conditional shift is not confirmed");
    assert.deepEqual(check({ SHIFT_EVENING: true, SHIFT_VARIABLE: true }, true).results[0].unconfirmedEmployment, ["SHIFT_VARIABLE"]);
    assert.equal(check({ SHIFT_OVERNIGHT: true, SHIFT_VARIABLE: true }, true).counts.total, 0, "a confirmed refusal beats a conditional fact");
    assert.deepEqual(check({ SHIFT_EVENING: true, SHIFT_WEEKEND: true }).results[0].listing.employment.SHIFT_WEEKEND, { state: "AVAILABLE", note: "Weekend shifts end by 10 p.m." }, "the exception travels with the confirmed fact");
  });

  it("keeps employment assistance separate from job training", () => {
    const helpOnly = fictional("Referral House", [available("EMPLOYMENT_ASSISTANCE"), notAvailable("JOB_TRAINING")]);
    const trainOnly = fictional("Training House", [notAvailable("EMPLOYMENT_ASSISTANCE"), available("JOB_TRAINING", "Forklift certificate course.")]);
    const both = fictional("Full Service House", [available("EMPLOYMENT_ASSISTANCE"), available("JOB_TRAINING")]);
    const all = [helpOnly, trainOnly, both];
    const label = (selected) => names(search(all, criteria({ employment: request(selected), includeUnknownEmployment: true }))).map((n) => n.replace(" (fictional test record)", ""));
    assert.deepEqual(label({ EMPLOYMENT_ASSISTANCE: true }), ["Full Service House", "Referral House"]);
    assert.deepEqual(label({ JOB_TRAINING: true }), ["Full Service House", "Training House"]);
    assert.deepEqual(label({ EMPLOYMENT_ASSISTANCE: true, JOB_TRAINING: true }), ["Full Service House"], "requiring both needs both");
    // The seed: employment referrals are assistance, not training.
    assert.deepEqual(names(search(demoListings, criteria({ employment: request({ EMPLOYMENT_ASSISTANCE: true }) }))), ["Mesa Grove House", "Riverbend Transition House"]);
    assert.deepEqual(names(search(demoListings, criteria({ employment: request({ JOB_TRAINING: true }) }))), [], "no seed program confirms training");
    const flagged = search(demoListings, criteria({ employment: request({ EMPLOYMENT_ASSISTANCE: true, JOB_TRAINING: true }), includeUnknownEmployment: true }));
    const byName = Object.fromEntries(flagged.results.map((r) => [r.listing.programName, r.unconfirmedEmployment]));
    assert.deepEqual(byName, {
      "Canyon Path Residence": ["EMPLOYMENT_ASSISTANCE", "JOB_TRAINING"],
      "Desert Crossing Living": ["EMPLOYMENT_ASSISTANCE", "JOB_TRAINING"],
      "Mesa Grove House": ["JOB_TRAINING"],
      "Riverbend Transition House": ["JOB_TRAINING"],
    });
  });

  it("matches on typed facts only, never the reviewed wording", async () => {
    // Without its typed row, Desert Crossing's overnight rule is unknown even
    // though its reviewed employment statement still mentions approval.
    const catalog = createDemoCatalog({ data: { ...data, listingEmploymentFacts: data.listingEmploymentFacts.filter((f) => f.topic !== "SHIFT_OVERNIGHT") } });
    const profile = await catalog.getProfile(data.ids.programLocations.desert);
    assert.equal(profile.facts.EMPLOYMENT.statement, "Work may begin immediately. Overnight shifts require staff approval.");
    assert.equal(profile.listing.employment.SHIFT_OVERNIGHT.state, "UNKNOWN");
  });
});

describe("reading and carrying the employment request", () => {
  it("reads yes/no choices only, with none chosen as no employment preference", () => {
    const ok = readSearchForm({ entryNoJob: "1", shiftEvening: "on", shiftVariable: "true", needJobTraining: "yes", employmentUnknown: "1" }, places);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.criteria.employment, { ...noEmploymentRequest(), ENTRY_WITHOUT_JOB: true, SHIFT_EVENING: true, SHIFT_VARIABLE: true, JOB_TRAINING: true });
    assert.equal(ok.criteria.includeUnknownEmployment, true);
    const blank = readSearchForm({}, places).criteria;
    assert.deepEqual(blank.employment, noEmploymentRequest());
    assert.equal(blank.includeUnknownEmployment, false);
    assert.equal(readSearchForm({ employmentUnknown: "1" }, places).criteria.includeUnknownEmployment, false, "inclusion needs an employment choice");
    for (const ignored of ["0", "no", "maybe", ""]) assert.deepEqual(readSearchForm({ shiftEvening: ignored }, places).criteria.employment, noEmploymentRequest(), `${ignored} is not a choice`);
    assert.deepEqual(requestedEmploymentTopics(ok.criteria.employment), ["ENTRY_WITHOUT_JOB", "SHIFT_EVENING", "SHIFT_VARIABLE", "JOB_TRAINING"], "in display order");
  });

  it("keeps the typed employment choices when another field is invalid", () => {
    const bad = readSearchForm({ place: "Atlantis", entryNoJob: "1", shiftOvernight: "1", needEmploymentAssistance: "1", employmentUnknown: "1" }, places);
    assert.equal(bad.criteria, null);
    assert.deepEqual(bad.errors.map((e) => e.field), ["place"]);
    assert.deepEqual([bad.values.entryNoJob, bad.values.shiftOvernight, bad.values.needEmploymentAssistance, bad.values.employmentUnknown, bad.values.shiftEvening], [true, true, true, true, false]);
  });

  it("round-trips through the applied field, with the sort kept last", () => {
    const applied = readSearchForm({ place: "86442", radius: "25", waitWork: "0", entryNoJob: "1", shiftEvening: "1", shiftOvernight: "1", needJobTraining: "1", employmentUnknown: "1", sort: "name" }, places).criteria;
    const query = toQueryString(applied);
    assert.equal(query, "place=86442&radius=25&waitWork=0&entryNoJob=1&shiftEvening=1&shiftOvernight=1&needJobTraining=1&employmentUnknown=1&sort=name");
    assert.deepEqual(parseAppliedCriteria(query, places), applied);
    assert.deepEqual(formFields(applied).at(-1), ["sort", "name"]);
    assert.deepEqual(formValuesFor(applied), { ...formValuesFor(readSearchForm({}, places).criteria), place: "86442", radius: "25", waitWork: "0", entryNoJob: true, shiftEvening: true, shiftOvernight: true, needJobTraining: true, employmentUnknown: true, sort: "name" });
    assert.equal(toQueryString(readSearchForm({ shiftEvening: "1" }, places).criteria), "shiftEvening=1", "no unknown-inclusion field without the box");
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
      sort: "reviewed",
    };
    const applied = readSearchForm(fields, places).criteria;
    assert.ok(applied, "the largest valid form is valid");
    assert.equal(requestedEmploymentTopics(applied.employment).length, 7);
    const query = toQueryString(applied);
    assert.deepEqual(parseAppliedCriteria(query, places), applied, "the return state parses back exactly");
    // The worst-case place: 80 characters that each percent-encode to six.
    const worstPlace = { ...applied, placeInput: String.fromCharCode(0xf1).repeat(80) };
    const worstQuery = toQueryString(worstPlace);
    assert.ok(worstQuery.length <= MAX_APPLIED_LENGTH, `worst-case applied search is ${worstQuery.length} characters, limit ${MAX_APPLIED_LENGTH}`);
    // The whole submitted form: every visible field, the hidden applied search and the intent.
    const body = new URLSearchParams({ ...fields, place: String.fromCharCode(0xf1).repeat(80), applied: worstQuery, intent: "apply" });
    const fieldCount = [...body.keys()].length;
    assert.equal(fieldCount, 30);
    assert.ok(fieldCount + 1 <= MAX_FORM_FIELDS, `${fieldCount} fields (${fieldCount + 1} with an invalid Just me), limit ${MAX_FORM_FIELDS}`);
    assert.ok(Buffer.byteLength(body.toString()) < 4096, `${Buffer.byteLength(body.toString())} bytes, limit 4096`);
  });
});

describe("broadening with employment filters", () => {
  it("offers counted choices to include unconfirmed details or drop each requirement", () => {
    const tight = near(25, { employment: request({ ENTRY_WITHOUT_JOB: true, SHIFT_OVERNIGHT: true, JOB_TRAINING: true }) });
    assert.equal(search(demoListings, tight).counts.total, 0);
    const frozen = JSON.stringify(tight);
    const options = broadeningOptions(demoListings, tight, { now: NOW });
    assert.deepEqual(options.map((o) => [o.kind, o.label, o.count]), [
      ["radius", "Search within 50 miles of ZIP 86442", 0],
      ["unknown-employment", "Also show programs whose employment details are not confirmed", 4],
      ["any-employment-ENTRY_WITHOUT_JOB", "Remove the requirement to enter without a job", 0],
      ["any-employment-SHIFT_OVERNIGHT", "Remove the overnight shifts requirement", 0],
      ["any-employment-JOB_TRAINING", "Remove the job training requirement", 0],
      ["all-arizona", "Search all of Arizona, without a city or ZIP", 0],
    ]);
    assert.equal(JSON.stringify(tight), frozen, "nothing is relaxed silently");
    const dropShift = options.find((o) => o.kind === "any-employment-SHIFT_OVERNIGHT");
    assert.deepEqual(dropShift.fields, [["place", "86442"], ["radius", "25"], ["entryNoJob", "1"], ["needJobTraining", "1"]]);
    // Removing the last requirement also drops the inclusion choice.
    const single = near(25, { employment: request({ JOB_TRAINING: true }), includeUnknownEmployment: false });
    const last = broadeningOptions(demoListings, single, { now: NOW }).find((o) => o.kind === "any-employment-JOB_TRAINING");
    assert.equal(last.criteria.includeUnknownEmployment, false);
    const included = broadeningOptions(demoListings, { ...single, includeUnknownEmployment: true }, { now: NOW });
    assert.ok(!included.some((o) => o.kind === "unknown-employment"), "already included");
    assert.equal(included.find((o) => o.kind === "any-employment-JOB_TRAINING").criteria.includeUnknownEmployment, false);
  });
});

describe("employment wording", () => {
  it("describes typed facts and the employment request", () => {
    assert.deepEqual(fmt.employmentFactValue("ENTRY_WITHOUT_JOB", { state: "AVAILABLE", note: null }), { text: "Not required: you can enter without a job", detail: null });
    assert.equal(fmt.employmentFactValue("ENTRY_WITHOUT_JOB", { state: "NOT_AVAILABLE", note: null }).text, "Required before entry");
    assert.equal(fmt.employmentFactValue("SHIFT_EVENING", { state: "AVAILABLE", note: null }).text, "Allowed");
    assert.equal(fmt.employmentFactValue("SHIFT_WEEKEND", { state: "NOT_AVAILABLE", note: null }).text, "Not allowed");
    assert.equal(fmt.employmentFactValue("EMPLOYMENT_ASSISTANCE", { state: "AVAILABLE", note: null }).text, "Available");
    assert.equal(fmt.employmentFactValue("JOB_TRAINING", { state: "NOT_AVAILABLE", note: null }).text, "Not available");
    assert.deepEqual(fmt.employmentFactValue("SHIFT_OVERNIGHT", { state: "CONDITIONAL", note: "Staff approval required." }), { text: "Depends on conditions", detail: "Staff approval required." });
    assert.deepEqual(fmt.employmentFactValue("SHIFT_OVERNIGHT", { state: "UNKNOWN", note: null }), { text: "Not yet confirmed", detail: null });
    assert.deepEqual(fmt.employmentFactValue("JOB_TRAINING", undefined), { text: "Not yet confirmed", detail: null });
    const applied = criteria({ employment: request({ ENTRY_WITHOUT_JOB: true, SHIFT_EVENING: true, SHIFT_OVERNIGHT: true, EMPLOYMENT_ASSISTANCE: true, JOB_TRAINING: true }), includeUnknownEmployment: true });
    assert.deepEqual(fmt.appliedCriteria(applied).slice(-4), ["Employment: entry without a job", "Shifts needed: evening shifts and overnight shifts", "Employment support: employment assistance and job training", "Unconfirmed employment details included"]);
    assert.deepEqual(fmt.appliedCriteria(criteria()).filter((item) => /mployment|Shifts/.test(item)), [], "nothing about employment when nothing is chosen");
    assert.equal(fmt.employmentNouns(["SHIFT_OVERNIGHT", "JOB_TRAINING"]), "overnight shifts and job training");
    assert.equal(fmt.employmentNouns(["ENTRY_WITHOUT_JOB", "SHIFT_VARIABLE", "EMPLOYMENT_ASSISTANCE"]), "entry without a job, variable shifts and employment assistance");
  });
});
