// HTTP behaviour of the financial assistance filters: the panel (yes/no
// options only), card and profile facts documented by the reviewed listing with
// their conditions and the specific services insurance may cover, unknown
// service coverage at Canyon Path and Desert Crossing, a payment plan never
// satisfying a grant requirement, insurance for counseling never satisfying a
// housing-cost assistance requirement, documented aid never bringing an
// over-budget program into strict results or changing a listed cost, explicit
// labeled inclusion, validation that keeps the typed choices and the last
// results, Cancel, counted broadening, the profile round trip, request limits
// for the largest form, and choices kept out of URLs, logs and anything stored
// or sent. Records beyond the seed fixtures are clearly fictional test records.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { startTestServer, captureLogger } from "./helpers.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";

const pl = data.ids.programLocations;
const cards = (html) => [...html.matchAll(/class="result-card__title"[^>]*>([^<]+)</g)].map((m) => m[1]);
const appliedItems = (html) => [...html.matchAll(/class="applied-summary__item">([^<]+)</g)].map((m) => m[1]);
const hiddenApplied = (html) => /name="applied" value="([^"]*)"/.exec(html)?.[1]?.replaceAll("&amp;", "&");
const errorLinks = (html) => [...html.matchAll(/<li><a href="#([a-zA-Z0-9]+)">/g)].map((m) => m[1]);
const checked = (html, id) => new RegExp(`id="${id}" name="${id}" value="1" checked`).test(html);
const decode = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").trim();
function card(html, programName) {
  return html.split('<li class="result-list__item">').find((part) => part.includes(`>${programName}</h3>`)) ?? "";
}
const cardFacts = (html, programName) => Object.fromEntries([...card(html, programName).matchAll(/<dt>([^<]+)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const cardFlags = (html, programName) => [...card(html, programName).matchAll(/<p class="result-card__flag">([^<]+)<\/p>/g)].map((m) => m[1]);
const profileGroup = (html, group) => Object.fromEntries([...(new RegExp(`data-aid-group="${group}">([\\s\\S]*?)</dl>`).exec(html)?.[1] ?? "").matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);
const flag = (nouns) => `Financial assistance details not confirmed for ${nouns}. Shown because you chose to include unconfirmed financial assistance details. It is not a confirmed match for the options you chose.`;
const ALL4 = ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"];
const DOCUMENTED = "Documented in the reviewed listing";

async function post(server, path, fields) {
  const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body, redirect: "manual" });
  return { res, html: await res.text() };
}

// Clearly fictional test records: the seed's reviewed wording confirms no aid,
// so these rows show documented, conditional and refused options.
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED").id;
const fact = (programLocationId, topic, state, extra = {}) => ({ id: `test-${programLocationId}-${topic}`, listingVersionId: versionOf(programLocationId), topic, state, documentation: null, note: null, ...extra });
const testAidFacts = [
  // Desert Crossing's counseling coverage stays the seed's unknown.
  ...data.listingAidFacts,
  // Canyon Path: insurance for medical care only. Its grant stays unknown.
  fact(pl.canyon, "INSURANCE_MEDICAL_CARE", "AVAILABLE", { documentation: "A fictional state plan may cover clinic visits" }),
  // Riverbend: a payment plan and counseling insurance, but no grant.
  fact(pl.riverbend, "PAYMENT_ARRANGEMENT", "AVAILABLE", { documentation: "A weekly payment plan" }),
  fact(pl.riverbend, "INSURANCE_COUNSELING", "AVAILABLE", { documentation: "A fictional state plan may cover counseling visits", note: "Coverage depends on the plan." }),
  fact(pl.riverbend, "HOUSING_COST_GRANT", "NOT_AVAILABLE", { note: "No assistance fund." }),
  // Desert Crossing: a grant, and a payment plan only by arrangement.
  fact(pl.desert, "HOUSING_COST_GRANT", "AVAILABLE", { documentation: "A county rent assistance fund", note: "Applications close in spring." }),
  fact(pl.desert, "PAYMENT_ARRANGEMENT", "CONDITIONAL", { documentation: "A weekly payment plan", note: "Agreed with staff at intake." }),
];
const testData = { ...data, listingAidFacts: testAidFacts };

describe("financial assistance filters on the demo fixtures", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("asks only yes/no questions about options, in a disclosure that opens when used", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25" });
    assert.match(html, /<details class="filter-details" data-aid-filters>\s*<summary class="filter-details__summary">Financial assistance<\/summary>/, "closed when nothing is chosen");
    assert.match(html, /Each option stands alone: a payment arrangement is not a grant, and insurance for a service is not help with housing costs\. An option in a listing does not guarantee that you would receive funding or coverage, and it does not change the listed housing cost or your weekly budget\./);
    for (const legend of ["Help with housing costs", "Insurance for named services"]) assert.match(html, new RegExp(`<legend class="filter-group__legend">${legend}</legend>`));
    for (const [id, label] of [
      ["aidGrant", "Housing-cost grant or assistance"], ["aidPaymentPlan", "Payment arrangement"],
      ["aidCounseling", "Insurance for counseling"], ["aidTreatment", "Insurance for substance use treatment"], ["aidMedical", "Insurance for medical care"],
      ["aidUnknown", "Also show programs whose financial assistance details are not confirmed"],
    ]) {
      assert.match(html, new RegExp(`<label class="checkbox-label" for="${id}">${label}</label>`), id);
      assert.ok(!checked(html, id), `${id} starts unchecked`);
    }
    const section = /data-aid-filters[\s\S]*?<\/details>/.exec(html)[0];
    assert.doesNotMatch(section, /type="text"|<textarea|<select/, "nothing is typed: no income, plan or insurer is collected");
    const opened = await post(server, "/search", { place: "86442", radius: "25", aidCounseling: "1" });
    assert.match(opened.html, /<details class="filter-details" data-aid-filters open>/);
    assert.match(opened.html, /<details class="filter-details" data-accessibility-filters>/, "the other disclosures stay closed");
    assert.match(opened.html, /Filters for eligibility are planned for a later version\./);
    assert.doesNotMatch(opened.html, /Filters for eligibility and financial assistance/, "the stale hint no longer lists financial assistance");
  });

  it("keeps Canyon Path's and Desert Crossing's service coverage unknown", async () => {
    const strict = await post(server, "/search", { place: "86442", radius: "25", aidCounseling: "1" });
    assert.deepEqual(cards(strict.html), [], "no counseling coverage is confirmed anywhere");
    const included = await post(server, "/search", { place: "86442", radius: "25", aidCounseling: "1", aidUnknown: "1" });
    assert.deepEqual(cards(included.html), ALL4);
    for (const name of ALL4) assert.deepEqual(cardFlags(included.html, name), [flag("insurance for counseling")], name);
    assert.equal(cardFacts(included.html, "Canyon Path Residence")["Insurance for counseling"], "Not yet confirmed");
    assert.equal(cardFacts(included.html, "Desert Crossing Living")["Insurance for counseling"], "Not yet confirmed");
    assert.match(included.html, /4 programs have financial assistance details that are not confirmed and are marked below\./);
    assert.deepEqual(appliedItems(included.html).slice(2, 4), ["Financial assistance needed: insurance for counseling", "Unconfirmed financial assistance details included"]);
    assert.match(included.html, /A financial assistance match needs confirmed information in the reviewed listing for every option you chose\. An option documented in the reviewed listing does not guarantee that you would receive funding or coverage, and it does not change the listed housing cost or the weekly budget match\./);
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", aidGrant: "1" })).html), [], "no housing-cost assistance is confirmed anywhere");
  });

  it("shows typed financial assistance facts on profiles, beside the preserved reviewed wording", async () => {
    const canyon = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.deepEqual(profileGroup(canyon.html, "housing"), { "Housing-cost grant or assistance": "Not yet confirmed", "Payment arrangement": "Not yet confirmed" });
    assert.deepEqual(profileGroup(canyon.html, "insurance"), { "Insurance for counseling": "Not yet confirmed", "Insurance for substance use treatment": "Not yet confirmed", "Insurance for medical care": "Not yet confirmed" });
    assert.match(canyon.html, /<h3 class="profile-section__subheading" id="aid-heading">Financial assistance in the reviewed listing<\/h3>/);
    assert.match(canyon.html, /<dt>Insurance<\/dt>\s*<dd>Insurance does not pay for housing\. Coverage for services is not confirmed\.<\/dd>/, "the reviewed statement is preserved");
    assert.match(canyon.html, /<dt>Housing-cost assistance<\/dt>\s*<dd class="profile-facts__unknown">Not yet confirmed<\/dd>/, "the reviewed assistance row is preserved");
    assert.match(canyon.html, /Each option is what the reviewed listing documents\. It does not guarantee that you would receive funding or insurance coverage, and it does not change the weekly cost above\./);
    const desert = await post(server, `/programs/${pl.desert}`, { applied: "" });
    assert.equal(profileGroup(desert.html, "insurance")["Insurance for counseling"], "Not yet confirmed");
    assert.match(desert.html, /<dt>Insurance<\/dt>\s*<dd>Insurance does not pay for rent\. Counseling coverage is not confirmed\.<\/dd>/);
  });

  it("offers counted broadening choices as POST forms when nothing matches", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", aidGrant: "1", aidPaymentPlan: "1", aidCounseling: "1" });
    assert.deepEqual(cards(html), []);
    const choices = [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
      label: /value="apply">([^<]+)</.exec(m[1])?.[1],
      count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
      fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    }));
    assert.deepEqual(choices.map((c) => [c.label, c.count]), [
      ["Search within 50 miles of ZIP 86442", "no published programs"],
      ["Also show programs whose financial assistance details are not confirmed", "4 published programs"],
      ["Remove the housing-cost grant or assistance requirement", "no published programs"],
      ["Remove the payment arrangement requirement", "no published programs"],
      ["Remove the insurance for counseling requirement", "no published programs"],
      ["Search all of Arizona, without a city or ZIP", "no published programs"],
    ]);
    const followed = await post(server, "/search", Object.fromEntries(choices[1].fields));
    assert.deepEqual(cards(followed.html), ALL4);
    assert.deepEqual(cardFlags(followed.html, "Canyon Path Residence"), [flag("housing-cost assistance, a payment arrangement and insurance for counseling")]);
    const removed = await post(server, "/search", Object.fromEntries(choices[3].fields));
    assert.ok(appliedItems(removed.html).includes("Financial assistance needed: housing-cost assistance and insurance for counseling"), "the chosen option is gone, the others stay");
  });
});

describe("financial assistance filters on fictional test records", () => {
  let server;
  before(async () => {
    server = await startTestServer({ catalog: createDemoCatalog({ data: testData }) });
  });
  after(() => server.close());
  const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);

  it("matches a documented grant, showing what the listing documents and its condition, apart from the weekly cost", async () => {
    const grant = await post(server, "/search", { place: "86442", radius: "25", aidGrant: "1" });
    assert.deepEqual(cards(grant.html), ["Desert Crossing Living"]);
    assert.deepEqual(cardFlags(grant.html, "Desert Crossing Living"), []);
    const facts = cardFacts(grant.html, "Desert Crossing Living");
    assert.equal(facts["Housing-cost grant or assistance"], `${DOCUMENTED} Documented: A county rent assistance fund. Applications close in spring.`);
    assert.match(facts["Weekly cost"], /^\$210 a week mandatory recurring cost/, "documented aid does not lower the weekly cost");
    assert.doesNotMatch(facts["Housing-cost grant or assistance"], /guarantee|will receive|approved/i);
    const profile = await post(server, `/programs/${pl.desert}`, { applied: "" });
    assert.equal(profileGroup(profile.html, "housing")["Housing-cost grant or assistance"], `${DOCUMENTED} Documented: A county rent assistance fund. Applications close in spring.`);
    assert.equal(profileGroup(profile.html, "housing")["Payment arrangement"], "Depends on conditions Documented: A weekly payment plan. Agreed with staff at intake.");
    assert.match(profile.html, /\$910 per calendar month|billed \$910/, "the listed cost is shown unchanged beside the aid");
  });

  it("never lets a payment plan satisfy a grant requirement, or insurance for counseling satisfy housing-cost assistance", async () => {
    assert.deepEqual(await names({ aidPaymentPlan: "1" }), ["Riverbend Transition House"], "the plan itself matches");
    assert.deepEqual(await names({ aidGrant: "1" }), ["Desert Crossing Living"], "Riverbend's documented plan is not a grant, and it confirms no grant");
    assert.deepEqual(await names({ aidGrant: "1", aidUnknown: "1" }), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend confirms it has no grant, so it is never included");
    const insured = await post(server, "/search", { place: "86442", radius: "25", aidGrant: "1", aidUnknown: "1" });
    assert.deepEqual(cardFlags(insured.html, "Canyon Path Residence"), [flag("housing-cost assistance")], "Canyon Path’s insurance for medical care leaves its grant unconfirmed");
    assert.deepEqual(await names({ aidCounseling: "1" }), ["Riverbend Transition House"]);
    assert.deepEqual(await names({ aidMedical: "1" }), ["Canyon Path Residence"], "insurance is per service");
    assert.deepEqual(await names({ aidTreatment: "1" }), []);
    const plan = await post(server, "/search", { place: "86442", radius: "25", aidGrant: "1", aidPaymentPlan: "1", aidUnknown: "1" });
    assert.deepEqual(cards(plan.html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(plan.html, "Desert Crossing Living"), [flag("a payment arrangement")], "the grant is documented; the plan is only by arrangement");
    assert.deepEqual(await names({ aidPaymentPlan: "1", aidCounseling: "1" }), ["Riverbend Transition House"], "two documented options");
    const facts = cardFacts((await post(server, "/search", { place: "86442", radius: "25", aidCounseling: "1" })).html, "Riverbend Transition House");
    assert.equal(facts["Insurance for counseling"], `${DOCUMENTED} Documented: A fictional state plan may cover counseling visits. Coverage depends on the plan.`);
  });

  it("never lets documented aid bring an over-budget program into strict results", async () => {
    assert.deepEqual(await names({ aidGrant: "1", maxWeekly: "200" }), [], "Desert Crossing is $210 a week, over a $200 budget, however much aid is documented");
    assert.deepEqual(await names({ aidGrant: "1", maxWeekly: "209.99" }), []);
    assert.deepEqual(await names({ aidGrant: "1", maxWeekly: "210" }), ["Desert Crossing Living"], "at exactly $210 it matches on housing cost alone");
    const withBox = await post(server, "/search", { place: "86442", radius: "25", aidGrant: "1", aidUnknown: "1", maxWeekly: "200" });
    assert.deepEqual(cards(withBox.html), ["Canyon Path Residence"], "only Canyon Path is within budget with an unconfirmed grant; Mesa Grove’s cost is unknown");
    assert.deepEqual(cardFlags(withBox.html, "Canyon Path Residence"), [flag("housing-cost assistance")]);
    assert.match(withBox.html, /The budget compares required recurring housing charges converted to a weekly amount\./);
    assert.deepEqual(appliedItems(withBox.html).slice(1, 4), ["Up to $200 a week", "Financial assistance needed: housing-cost assistance", "Unconfirmed financial assistance details included"]);
  });

  it("keeps the choices through Apply, Cancel and a profile round trip, and the profile never echoes them", async () => {
    const query = "place=86442&radius=25&aidPaymentPlan=1&aidCounseling=1";
    const applied = await post(server, "/search", { place: "86442", radius: "25", aidPaymentPlan: "1", aidCounseling: "1" });
    assert.equal(hiddenApplied(applied.html), query);
    assert.deepEqual(cards(applied.html), ["Riverbend Transition House"]);
    assert.equal(appliedItems(applied.html)[2], "Financial assistance needed: a payment arrangement and insurance for counseling");
    const cancelled = await post(server, "/search", { place: "86442", radius: "25", aidPaymentPlan: "", aidGrant: "1", intent: "cancel", applied: query });
    assert.ok(checked(cancelled.html, "aidPaymentPlan") && checked(cancelled.html, "aidCounseling"));
    assert.ok(!checked(cancelled.html, "aidGrant"), "unapplied changes are discarded");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: query });
    assert.match(profile.html, /name="applied" value="place=86442&amp;radius=25&amp;aidPaymentPlan=1&amp;aidCounseling=1"/);
    const visible = profile.html.replace(/<input type="hidden" name="applied" value="[^"]*">/, "");
    assert.doesNotMatch(visible, /Financial assistance needed|aidPaymentPlan|aidCounseling/, "the profile shows program facts, not the person's choices");
    const back = await post(server, "/search", { applied: query, intent: "back" });
    assert.deepEqual(cards(back.html), ["Riverbend Transition House"]);
    assert.ok(checked(back.html, "aidPaymentPlan") && checked(back.html, "aidCounseling"));
    assert.match(back.html, /<details class="filter-details" data-aid-filters open>/, "the disclosure reopens with the choices");
    for (const html of [applied.html, cancelled.html, profile.html, back.html]) assert.deepEqual(urlsWithQueries(html), []);
  });

  it("keeps the typed choices and the last results when another field is invalid", async () => {
    const applied = "place=86442&radius=25&aidPaymentPlan=1";
    const { html } = await post(server, "/search", { place: "Atlantis", radius: "25", aidGrant: "1", aidMedical: "1", aidUnknown: "1", applied });
    assert.deepEqual(errorLinks(html), ["place"]);
    for (const id of ["aidGrant", "aidMedical", "aidUnknown"]) assert.ok(checked(html, id), `${id} stays checked`);
    assert.ok(!checked(html, "aidPaymentPlan"));
    assert.match(html, /<details class="filter-details" data-aid-filters open>/);
    assert.deepEqual(cards(html), ["Riverbend Transition House"], "the last applied results stay");
    assert.equal(hiddenApplied(html), applied);
  });

  it("accepts the largest valid combined form and returns to it through a profile", async () => {
    const fields = {
      place: "Lake Havasu City", radius: "50", maxWeekly: "9,999.99", unknownCost: "1",
      waitWork: "2147483647", waitOutings: "2147483647", waitVisitors: "2147483647", waitPhone: "2147483647", waitUnknown: "1", accepting: "1",
      childrenUnder5: "2147483647", children5to12: "2147483647", children13to17: "2147483647", partner: "1", otherMembers: "2147483647",
      needChildcare: "1", needParenting: "1", needReunification: "1", familyUnknown: "1",
      entryNoJob: "1", shiftEvening: "1", shiftOvernight: "1", shiftWeekend: "1", shiftVariable: "1", needEmploymentAssistance: "1", needJobTraining: "1", employmentUnknown: "1",
      needWorkRides: "1", needAppointmentRides: "1", needTransitPass: "1", needNearbyTransit: "1", transportUnknown: "1",
      stepFree: "1", groundFloor: "1", elevator: "1", rollInShower: "1", showerSeat: "1", grabBars: "1", wideBathDoor: "1", writtenInstructions: "1", largePrint: "1", signInterpreter: "1", textContact: "1", accessibilityUnknown: "1",
      aidGrant: "1", aidPaymentPlan: "1", aidCounseling: "1", aidTreatment: "1", aidMedical: "1", aidUnknown: "1",
      sort: "reviewed",
    };
    const first = await post(server, "/search", { ...fields, intent: "apply" });
    assert.equal(first.res.status, 200);
    assert.deepEqual(errorLinks(first.html), []);
    const applied = hiddenApplied(first.html);
    assert.match(applied, /aidGrant=1&aidPaymentPlan=1&aidCounseling=1&aidTreatment=1&aidMedical=1&aidUnknown=1&sort=reviewed$/);
    // The full browser submission: every field, the applied search and the intent.
    const body = new URLSearchParams({ ...fields, applied, intent: "apply" });
    assert.equal([...body.keys()].length, 53);
    const resubmitted = await post(server, "/search", body);
    assert.equal(resubmitted.res.status, 200);
    assert.equal(hiddenApplied(resubmitted.html), applied);
    // Just me as well: 54 fields, invalid but still parsed and answered with an error.
    const withAlone = await post(server, "/search", new URLSearchParams({ ...fields, householdAlone: "1", applied, intent: "apply" }));
    assert.equal(withAlone.res.status, 200);
    assert.deepEqual(errorLinks(withAlone.html), ["householdAlone"]);
    assert.ok(checked(withAlone.html, "aidMedical"), "the financial assistance choices stay beside that error");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied });
    assert.equal(profile.res.status, 200);
    assert.equal(/name="applied" value="([^"]*)"/.exec(profile.html)?.[1]?.replaceAll("&amp;", "&"), applied);
    const back = await post(server, "/search", { applied, intent: "back" });
    assert.equal(hiddenApplied(back.html), applied);
    assert.deepEqual(appliedItems(back.html).slice(-3), ["Financial assistance needed: housing-cost assistance, a payment arrangement, insurance for counseling, insurance for substance use treatment and insurance for medical care", "Unconfirmed financial assistance details included", "Sort: Most recently reviewed"]);
    for (const name of ["aidGrant", "aidPaymentPlan", "aidCounseling", "aidTreatment", "aidMedical", "aidUnknown"]) assert.ok(checked(back.html, name), `${name} returns checked`);
  });
});

describe("financial assistance choices stay temporary", () => {
  it("never reaches logs, and searching writes nothing to the database", async () => {
    const capture = captureLogger();
    const version = (id) => data.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED");
    const rows = [pl.canyon, pl.riverbend].map((id) => ({
      ...version(id),
      waitPeriods: [],
      familyFacts: [],
      employmentFacts: [],
      transportFacts: [],
      accessibilityFacts: [],
      aidFacts: testAidFacts.filter((f) => f.listingVersionId === version(id).id).map(({ topic, state, documentation, note }) => ({ topic, state, documentation, note })),
      programLocation: { id, program: { name: id === pl.canyon ? "Canyon Path Residence" : "Riverbend Transition House", category: "TRANSITIONAL_HOUSING", organization: { publicName: "Fictional", legalName: "Fictional", isFictional: true } }, location: { city: "Bullhead City", state: "AZ", postalCode: "86442", publicLatitude: "35.123500", publicLongitude: "-114.588000", coordinatePrecision: "GENERALIZED", isFictional: true } },
    }));
    // A read-only stand-in: any write method would throw.
    const calls = [];
    const prisma = new Proxy({ listingVersion: { findMany: async () => (calls.push("listingVersion.findMany"), rows) } }, {
      get(target, model) {
        return new Proxy(target[model] ?? {}, { get: (methods, op) => methods[op] ?? (() => { throw new Error(`unexpected database call ${String(model)}.${String(op)}`); }) });
      },
    });
    const server = await startTestServer({ logger: capture.logger, catalog: createDatabaseCatalog(async () => prisma, { clock: () => new Date(DEMO_AS_OF.getTime()) }) });
    try {
      const result = await post(server, "/search", { place: "86442", radius: "25", aidPaymentPlan: "1", aidCounseling: "1" });
      assert.deepEqual(cards(result.html), ["Riverbend Transition House"], "typed facts loaded from database rows");
      assert.equal(cardFacts(result.html, "Riverbend Transition House")["Insurance for counseling"], `${DOCUMENTED} Documented: A fictional state plan may cover counseling visits. Coverage depends on the plan.`, "the documentation and condition come through the database row shape");
      await post(server, "/search", { applied: hiddenApplied(result.html), intent: "back" });
    } finally {
      await server.close();
    }
    assert.deepEqual([...new Set(calls)], ["listingVersion.findMany"], "only reads");
    const text = capture.lines.join("\n");
    for (const forbidden of ["aidPaymentPlan", "aidCounseling", "aidGrant", "aidUnknown", "Financial assistance needed", "counseling visits", "86442"]) assert.ok(!text.includes(forbidden), forbidden);
    assert.deepEqual(capture.entries().filter((e) => e.message === "request").map((e) => [e.method, e.path]), [["POST", "/search"], ["POST", "/search"]]);
  });
});
