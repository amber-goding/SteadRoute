// HTTP behaviour of the transportation filters: the panel (yes/no choices
// only), card and profile facts from typed rows with their charges,
// destinations and restrictions, Desert Crossing's paid work rides with an
// unknown amount, Canyon Path's appointment rides by arrangement, Riverbend's
// nearby transit leaving passes unconfirmed, explicit labeled inclusion,
// validation that keeps the typed choices and the last results, Cancel,
// counted broadening, the profile round trip, request limits for the largest
// form, optional charges kept out of the weekly cost, confidential locations
// protected, and transportation choices kept out of URLs, logs and anything
// stored or sent. Records beyond the seed fixtures are clearly fictional test
// records.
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
const profileGroup = (html) => Object.fromEntries([...(/data-transport-group="transport">([\s\S]*?)<\/dl>/.exec(html)?.[1] ?? "").matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);
const flag = (nouns) => `Transportation details not confirmed for ${nouns}. Shown because you chose to include unconfirmed transportation details. It is not a confirmed match for your transportation needs.`;
const CHARGE_UNKNOWN = "Optional charge, not in the weekly cost: amount not yet confirmed.";

async function post(server, path, fields) {
  const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body, redirect: "manual" });
  return { res, html: await res.text() };
}

// Clearly fictional test records: the seed has no confirmed transit pass,
// priced ride or refusal, so these rows show them for the programs it describes.
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED").id;
const fact = (programLocationId, topic, state, extra = {}) => ({ id: `test-${programLocationId}-${topic}`, listingVersionId: versionOf(programLocationId), topic, state, chargeState: "UNKNOWN", chargeCents: null, chargeBasis: null, destinations: null, note: null, ...extra });
const testTransportFacts = [
  ...data.listingTransportFacts,
  // Canyon Path: rides to work at a confirmed price.
  fact(pl.canyon, "WORK_RIDES", "AVAILABLE", { chargeState: "CHARGED", chargeCents: 500, chargeBasis: "PER_RIDE", destinations: "Work sites within 10 miles" }),
  // Riverbend: a confirmed pass beside its nearby transit; no rides to work.
  fact(pl.riverbend, "TRANSIT_PASS", "AVAILABLE", { chargeState: "CHARGED", chargeCents: 2500, chargeBasis: "PER_MONTH", destinations: "Mohave County bus routes", note: "Pass issued after 30 days." }),
  fact(pl.riverbend, "WORK_RIDES", "NOT_AVAILABLE", { note: "Residents use the bus." }),
  // Desert Crossing: appointment rides and nearby transit, but no pass.
  fact(pl.desert, "APPOINTMENT_RIDES", "AVAILABLE", { chargeState: "NONE", destinations: "Medical offices in Fort Mohave" }),
  fact(pl.desert, "NEARBY_TRANSIT", "AVAILABLE"),
  fact(pl.desert, "TRANSIT_PASS", "NOT_AVAILABLE"),
];
const testData = { ...data, listingTransportFacts: testTransportFacts };

describe("transportation filters on the demo fixtures", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("asks only yes/no questions, in a disclosure that opens when used", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25" });
    assert.match(html, /<details class="filter-details" data-transport-filters>\s*<summary class="filter-details__summary">Transportation<\/summary>/, "closed when nothing is chosen");
    assert.match(html, /Each choice stands alone: public transit nearby does not mean a transit pass, and does not mean a route to where you need to go\. Optional ride charges are shown beside the ride and are not part of the weekly cost\./);
    for (const [id, label] of [["needWorkRides", "Rides to work"], ["needAppointmentRides", "Rides to appointments"], ["needTransitPass", "A transit pass"], ["needNearbyTransit", "Public transit stops nearby"], ["transportUnknown", "Also show programs whose transportation details are not confirmed"]]) {
      assert.match(html, new RegExp(`<label class="checkbox-label" for="${id}">${label}</label>`), id);
      assert.ok(!checked(html, id), `${id} starts unchecked`);
    }
    assert.doesNotMatch(html, /name="(need(WorkRides|AppointmentRides|TransitPass|NearbyTransit)|transportUnknown)" type="text"/, "nothing is typed, and no address or destination is asked for");
    const opened = await post(server, "/search", { place: "86442", radius: "25", needTransitPass: "1" });
    assert.match(opened.html, /<details class="filter-details" data-transport-filters open>/);
    assert.match(opened.html, /<details class="filter-details" data-employment-filters>/, "the other disclosures stay closed");
    assert.doesNotMatch(opened.html, /Filters for eligibility, transportation/, "the stale hint no longer lists transportation");
    assert.match(opened.html, /Filters for eligibility, accessibility and financial assistance are planned for a later version\./);
  });

  it("matches Desert Crossing's paid work rides with the amount shown as unknown, apart from its weekly cost", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", needWorkRides: "1" });
    assert.deepEqual(cards(html), ["Desert Crossing Living"]);
    assert.deepEqual(cardFlags(html, "Desert Crossing Living"), [], "confirmed support is not flagged");
    const facts = cardFacts(html, "Desert Crossing Living");
    assert.equal(facts["Rides to work"], `Available ${CHARGE_UNKNOWN}`);
    assert.match(facts["Weekly cost"], /^\$210 a week mandatory recurring cost/, "the optional charge is not in the weekly cost");
    assert.doesNotMatch(card(html, "Desert Crossing Living"), /\$\d+ per (ride|week|month)/, "no price is invented");
    assert.deepEqual(appliedItems(html).slice(2), ["Transportation needed: work rides", "Sort: Nearest first (automatic)"]);
    assert.match(html, /A transportation match needs confirmed information in the reviewed listing for every choice you made\./);
    assert.match(html, /Optional ride charges are not part of the weekly cost\./);
    const budget = await post(server, "/search", { place: "86442", radius: "25", needWorkRides: "1", maxWeekly: "210" });
    assert.deepEqual(cards(budget.html), ["Desert Crossing Living"], "the budget compares housing only");
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", needWorkRides: "1", maxWeekly: "209.99" })).html), []);
  });

  it("requires explicit inclusion for Canyon Path's appointment rides by arrangement, and flags them", async () => {
    const strict = await post(server, "/search", { place: "86442", radius: "25", needAppointmentRides: "1" });
    assert.deepEqual(cards(strict.html), []);
    const included = await post(server, "/search", { place: "86442", radius: "25", needAppointmentRides: "1", transportUnknown: "1" });
    assert.deepEqual(cards(included.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    for (const name of cards(included.html)) assert.deepEqual(cardFlags(included.html, name), [flag("appointment rides")], name);
    assert.equal(cardFacts(included.html, "Canyon Path Residence")["Rides to appointments"], "Depends on conditions Charge not yet confirmed. Rides to appointments by arrangement with staff.");
    assert.equal(cardFacts(included.html, "Riverbend Transition House")["Rides to appointments"], "Not yet confirmed");
    assert.match(included.html, /4 programs have transportation details that are not confirmed and are marked below\./);
    assert.deepEqual(appliedItems(included.html).slice(2, 4), ["Transportation needed: appointment rides", "Unconfirmed transportation details included"]);
  });

  it("leaves a transit pass unconfirmed at Riverbend, whose nearby transit is confirmed", async () => {
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", needNearbyTransit: "1" })).html), ["Riverbend Transition House"]);
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", needNearbyTransit: "1", needTransitPass: "1" })).html), [], "nearby transit is not a pass");
    const included = await post(server, "/search", { place: "86442", radius: "25", needNearbyTransit: "1", needTransitPass: "1", transportUnknown: "1" });
    assert.deepEqual(cardFlags(included.html, "Riverbend Transition House"), [flag("a transit pass")], "only the pass is unconfirmed");
    assert.equal(cardFacts(included.html, "Riverbend Transition House")["Public transit nearby"], "Stops nearby Routes to specific destinations were not checked.");
    assert.equal(cardFacts(included.html, "Riverbend Transition House")["Transit pass"], "Not yet confirmed");
    assert.match(included.html, /public transit nearby is not a transit pass or a route to your destination/);
  });

  it("shows typed transportation facts on profiles, beside the preserved reviewed wording and apart from the weekly cost", async () => {
    const canyon = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.deepEqual(profileGroup(canyon.html), { "Rides to work": "Not yet confirmed", "Rides to appointments": "Depends on conditions Charge not yet confirmed. Rides to appointments by arrangement with staff.", "Transit pass": "Not yet confirmed", "Public transit nearby": "Not yet confirmed" });
    assert.match(canyon.html, /<h3 class="profile-section__subheading" id="transport-heading">Transportation details<\/h3>/);
    assert.match(canyon.html, /<dt>Transportation<\/dt>\s*<dd>Rides to appointments by arrangement with staff <span class="tag">Depends on conditions<\/span><\/dd>/, "the reviewed statement is preserved");
    assert.match(canyon.html, /Optional ride and pass charges are separate from the weekly cost above\. Public transit nearby does not mean a transit pass, and does not mean a route to your destination\./);
    const desert = await post(server, `/programs/${pl.desert}`, { applied: "" });
    assert.equal(profileGroup(desert.html)["Rides to work"], `Available ${CHARGE_UNKNOWN}`);
    assert.match(desert.html, /<dt>Additional charges<\/dt>\s*<dd>Optional rides to work cost extra\. The amount is not confirmed\./, "the reviewed charges wording is preserved");
    const riverbend = await post(server, `/programs/${pl.riverbend}`, { applied: "" });
    assert.equal(profileGroup(riverbend.html)["Public transit nearby"], "Stops nearby Routes to specific destinations were not checked.");
    assert.equal(profileGroup(riverbend.html)["Transit pass"], "Not yet confirmed");
  });

  it("never shows a confidential address or coordinate beside transportation details", async () => {
    const pages = [
      (await post(server, "/search", { needWorkRides: "1", needNearbyTransit: "1", transportUnknown: "1" })).html,
      (await post(server, `/programs/${pl.desert}`, { applied: "needWorkRides=1" })).html,
    ];
    for (const html of pages) assert.doesNotMatch(html, /Fictional confidential address|35\.0961|114\.5912/);
  });

  it("offers counted broadening choices as POST forms when nothing matches", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", needWorkRides: "1", needAppointmentRides: "1", needTransitPass: "1" });
    assert.deepEqual(cards(html), []);
    const choices = [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
      label: /value="apply">([^<]+)</.exec(m[1])?.[1],
      count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
      fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    }));
    assert.deepEqual(choices.map((c) => [c.label, c.count]), [
      ["Search within 50 miles of ZIP 86442", "no published programs"],
      ["Also show programs whose transportation details are not confirmed", "4 published programs"],
      ["Remove the work rides requirement", "no published programs"],
      ["Remove the appointment rides requirement", "no published programs"],
      ["Remove the transit pass requirement", "no published programs"],
      ["Search all of Arizona, without a city or ZIP", "no published programs"],
    ]);
    const followed = await post(server, "/search", Object.fromEntries(choices[1].fields));
    assert.deepEqual(cards(followed.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(followed.html, "Desert Crossing Living"), [flag("appointment rides and a transit pass")]);
    const removed = await post(server, "/search", Object.fromEntries(choices[3].fields));
    assert.ok(appliedItems(removed.html).includes("Transportation needed: work rides and a transit pass"), "the chosen requirement is gone, the others stay");
  });
});

describe("transportation filters on fictional test records", () => {
  let server;
  before(async () => {
    server = await startTestServer({ catalog: createDemoCatalog({ data: testData }) });
  });
  after(() => server.close());
  const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);

  it("matches a confirmed transit pass, with its price, destinations and restriction, and a pass alone at that", async () => {
    const pass = await post(server, "/search", { place: "86442", radius: "25", needTransitPass: "1" });
    assert.deepEqual(cards(pass.html), ["Riverbend Transition House"], "Desert Crossing confirms it has no pass, and the others are unknown");
    assert.deepEqual(cardFlags(pass.html, "Riverbend Transition House"), []);
    assert.equal(cardFacts(pass.html, "Riverbend Transition House")["Transit pass"], "Available Optional charge, not in the weekly cost: $25 per month. Destinations served: Mohave County bus routes Pass issued after 30 days.");
    assert.match(cardFacts(pass.html, "Riverbend Transition House")["Weekly cost"], /^\$150 a week mandatory recurring cost/, "the $25 monthly pass is not added to $150 a week");
    assert.deepEqual(await names({ needTransitPass: "1", needNearbyTransit: "1" }), ["Riverbend Transition House"], "a confirmed pass and confirmed nearby transit");
    const included = await post(server, "/search", { place: "86442", radius: "25", needTransitPass: "1", transportUnknown: "1" });
    assert.deepEqual(cards(included.html), ["Canyon Path Residence", "Riverbend Transition House", "Mesa Grove House"], "Desert Crossing's confirmed refusal is never included");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: "" });
    assert.equal(profileGroup(profile.html)["Transit pass"], "Available Optional charge, not in the weekly cost: $25 per month. Destinations served: Mohave County bus routes Pass issued after 30 days.");
    assert.equal(profileGroup(profile.html)["Rides to work"], "Not available Residents use the bus.");
  });

  it("needs every combined requirement, with priced, free and unknown charges shown as stated", async () => {
    assert.deepEqual(await names({ needWorkRides: "1" }), ["Canyon Path Residence", "Desert Crossing Living"]);
    const combined = await post(server, "/search", { place: "86442", radius: "25", needWorkRides: "1", needAppointmentRides: "1", needNearbyTransit: "1" });
    assert.deepEqual(cards(combined.html), ["Desert Crossing Living"], "only Desert Crossing confirms all three");
    assert.deepEqual(cardFlags(combined.html, "Desert Crossing Living"), []);
    const facts = cardFacts(combined.html, "Desert Crossing Living");
    assert.equal(facts["Rides to work"], `Available ${CHARGE_UNKNOWN}`);
    assert.equal(facts["Rides to appointments"], "Available No extra charge. Destinations served: Medical offices in Fort Mohave");
    assert.equal(facts["Public transit nearby"], "Stops nearby");
    assert.deepEqual(await names({ needWorkRides: "1", needAppointmentRides: "1" }), ["Desert Crossing Living"], "Canyon Path's appointment rides are conditional");
    const mixed = await post(server, "/search", { place: "86442", radius: "25", needWorkRides: "1", needAppointmentRides: "1", transportUnknown: "1" });
    assert.deepEqual(cards(mixed.html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend confirms it has no rides to work");
    assert.deepEqual(cardFlags(mixed.html, "Canyon Path Residence"), [flag("appointment rides")], "Canyon Path's work rides are confirmed at $5 a ride");
    assert.equal(cardFacts(mixed.html, "Canyon Path Residence")["Rides to work"], "Available Optional charge, not in the weekly cost: $5 per ride. Destinations served: Work sites within 10 miles");
    assert.deepEqual(cardFlags(mixed.html, "Mesa Grove House"), [flag("work rides and appointment rides")]);
    assert.deepEqual(await names({ needWorkRides: "1", needTransitPass: "1", transportUnknown: "1" }), ["Canyon Path Residence", "Mesa Grove House"], "refusals exclude: Riverbend has no work rides and Desert Crossing no pass");
  });

  it("keeps the choices through Apply, Cancel and a profile round trip, and the profile never echoes them", async () => {
    const query = "place=86442&radius=25&needTransitPass=1&needNearbyTransit=1";
    const applied = await post(server, "/search", { place: "86442", radius: "25", needTransitPass: "1", needNearbyTransit: "1" });
    assert.equal(hiddenApplied(applied.html), query);
    assert.deepEqual(cards(applied.html), ["Riverbend Transition House"]);
    assert.equal(appliedItems(applied.html)[2], "Transportation needed: a transit pass and public transit nearby");
    const cancelled = await post(server, "/search", { place: "86442", radius: "25", needTransitPass: "", needWorkRides: "1", intent: "cancel", applied: query });
    assert.ok(checked(cancelled.html, "needTransitPass") && checked(cancelled.html, "needNearbyTransit"));
    assert.ok(!checked(cancelled.html, "needWorkRides"), "unapplied changes are discarded");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: query });
    assert.match(profile.html, /name="applied" value="place=86442&amp;radius=25&amp;needTransitPass=1&amp;needNearbyTransit=1"/);
    const visible = profile.html.replace(/<input type="hidden" name="applied" value="[^"]*">/, "");
    assert.doesNotMatch(visible, /Transportation needed|needTransitPass|needNearbyTransit/, "the profile shows program facts, not the person's choices");
    const back = await post(server, "/search", { applied: query, intent: "back" });
    assert.deepEqual(cards(back.html), ["Riverbend Transition House"]);
    assert.ok(checked(back.html, "needTransitPass") && checked(back.html, "needNearbyTransit"));
    assert.match(back.html, /<details class="filter-details" data-transport-filters open>/, "the disclosure reopens with the choices");
    for (const html of [applied.html, cancelled.html, profile.html, back.html]) assert.deepEqual(urlsWithQueries(html), []);
  });

  it("keeps the typed choices and the last results when another field is invalid", async () => {
    const applied = "place=86442&radius=25&needNearbyTransit=1";
    const { html } = await post(server, "/search", { place: "Atlantis", radius: "25", needWorkRides: "1", needTransitPass: "1", transportUnknown: "1", applied });
    assert.deepEqual(errorLinks(html), ["place"]);
    for (const id of ["needWorkRides", "needTransitPass", "transportUnknown"]) assert.ok(checked(html, id), `${id} stays checked`);
    assert.match(html, /<details class="filter-details" data-transport-filters open>/);
    assert.deepEqual(cards(html), ["Riverbend Transition House", "Desert Crossing Living"], "the last applied results stay");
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
      sort: "reviewed",
    };
    const first = await post(server, "/search", { ...fields, intent: "apply" });
    assert.equal(first.res.status, 200);
    assert.deepEqual(errorLinks(first.html), []);
    const applied = hiddenApplied(first.html);
    assert.match(applied, /needWorkRides=1&needAppointmentRides=1&needTransitPass=1&needNearbyTransit=1&transportUnknown=1&sort=reviewed$/);
    // The full browser submission: every field, the applied search and the intent.
    const body = new URLSearchParams({ ...fields, applied, intent: "apply" });
    assert.equal([...body.keys()].length, 35);
    const resubmitted = await post(server, "/search", body);
    assert.equal(resubmitted.res.status, 200);
    assert.equal(hiddenApplied(resubmitted.html), applied);
    // Just me as well: 36 fields, invalid but still parsed and answered with an error.
    const withAlone = await post(server, "/search", new URLSearchParams({ ...fields, householdAlone: "1", applied, intent: "apply" }));
    assert.equal(withAlone.res.status, 200);
    assert.deepEqual(errorLinks(withAlone.html), ["householdAlone"]);
    assert.ok(checked(withAlone.html, "needTransitPass"), "the transportation choices stay beside that error");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied });
    assert.equal(profile.res.status, 200);
    assert.equal(/name="applied" value="([^"]*)"/.exec(profile.html)?.[1]?.replaceAll("&amp;", "&"), applied);
    const back = await post(server, "/search", { applied, intent: "back" });
    assert.equal(hiddenApplied(back.html), applied);
    assert.deepEqual(appliedItems(back.html).slice(-3), ["Transportation needed: work rides, appointment rides, a transit pass and public transit nearby", "Unconfirmed transportation details included", "Sort: Most recently reviewed"]);
    for (const name of ["needWorkRides", "needAppointmentRides", "needTransitPass", "needNearbyTransit", "transportUnknown"]) assert.ok(checked(back.html, name), `${name} returns checked`);
  });
});

describe("transportation choices stay temporary", () => {
  it("never reaches logs, and searching writes nothing to the database", async () => {
    const capture = captureLogger();
    const version = (id) => data.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED");
    const rows = [pl.canyon, pl.riverbend].map((id) => ({
      ...version(id),
      waitPeriods: [],
      familyFacts: [],
      employmentFacts: [],
      transportFacts: testTransportFacts.filter((f) => f.listingVersionId === version(id).id).map(({ topic, state, chargeState, chargeCents, chargeBasis, destinations, note }) => ({ topic, state, chargeState, chargeCents, chargeBasis, destinations, note })),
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
      const result = await post(server, "/search", { place: "86442", radius: "25", needTransitPass: "1", needNearbyTransit: "1", transportUnknown: "1" });
      assert.deepEqual(cards(result.html), ["Canyon Path Residence", "Riverbend Transition House"], "typed facts loaded from database rows");
      assert.deepEqual(cardFlags(result.html, "Riverbend Transition House"), [], "Riverbend confirms both");
      assert.equal(cardFacts(result.html, "Riverbend Transition House")["Transit pass"], "Available Optional charge, not in the weekly cost: $25 per month. Destinations served: Mohave County bus routes Pass issued after 30 days.", "the charge, destinations and note come through the database row shape");
      await post(server, "/search", { applied: hiddenApplied(result.html), intent: "back" });
    } finally {
      await server.close();
    }
    assert.deepEqual([...new Set(calls)], ["listingVersion.findMany"], "only reads");
    const text = capture.lines.join("\n");
    for (const forbidden of ["needTransitPass", "needNearbyTransit", "transportUnknown", "needWorkRides", "Transportation needed", "Mohave County", "86442"]) assert.ok(!text.includes(forbidden), forbidden);
    assert.deepEqual(capture.entries().filter((e) => e.message === "request").map((e) => [e.method, e.path]), [["POST", "/search"], ["POST", "/search"]]);
  });
});
