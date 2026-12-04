// HTTP behaviour of the accessibility filters: the panel (yes/no feature
// choices only, no diagnoses), card and profile facts from typed rows with
// their scope and conditions, Canyon Path's step-free entry leaving its
// bathroom features unknown, Desert Crossing's ground-floor room leaving its
// step-free route and elevator unknown, multiple requirements, explicit
// labeled inclusion naming the feature, validation that keeps the typed
// choices and the last results, Cancel, counted broadening, the profile round
// trip, request limits for the largest form, and accessibility choices kept
// out of URLs, logs and anything stored or sent. Records beyond the seed
// fixtures are clearly fictional test records.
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
const profileGroup = (html, group) => Object.fromEntries([...(new RegExp(`data-accessibility-group="${group}">([\\s\\S]*?)</dl>`).exec(html)?.[1] ?? "").matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);
const flag = (nouns) => `Accessibility details not confirmed for ${nouns}. Shown because you chose to include unconfirmed accessibility details. It is not a confirmed match for the features you chose.`;
const ALL4 = ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"];

async function post(server, path, fields) {
  const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body, redirect: "manual" });
  return { res, html: await res.text() };
}

// Clearly fictional test records: the seed has no bathroom, elevator or
// communication facts, so these rows show confirmed features, refusals and
// conditions for the programs it describes.
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED").id;
const fact = (programLocationId, topic, state, extra = {}) => ({ id: `test-${programLocationId}-${topic}`, listingVersionId: versionOf(programLocationId), topic, state, scope: null, note: null, ...extra });
const testAccessibilityFacts = [
  ...data.listingAccessibilityFacts,
  // Riverbend: a bathroom and communication set, a refusal and a condition.
  fact(pl.riverbend, "STEP_FREE_ENTRY", "NOT_AVAILABLE", { note: "Three steps at the front door." }),
  fact(pl.riverbend, "ROLL_IN_SHOWER", "AVAILABLE", { scope: "One accessible room", note: "Reserve at intake." }),
  fact(pl.riverbend, "GRAB_BARS", "AVAILABLE", { scope: "Resident bathrooms" }),
  fact(pl.riverbend, "SHOWER_SEAT", "NOT_AVAILABLE"),
  fact(pl.riverbend, "WRITTEN_INSTRUCTIONS", "AVAILABLE", { scope: "Intake packet" }),
  fact(pl.riverbend, "SIGN_LANGUAGE_INTERPRETER", "CONDITIONAL", { scope: "Intake appointments", note: "Needs three days notice." }),
  // Desert Crossing: a refused elevator and two confirmed features.
  fact(pl.desert, "ELEVATOR_ACCESS", "NOT_AVAILABLE", { note: "Single-story building." }),
  fact(pl.desert, "GRAB_BARS", "AVAILABLE", { scope: "Bathroom of the ground-floor room" }),
  fact(pl.desert, "WRITTEN_INSTRUCTIONS", "AVAILABLE", { scope: "Program rules" }),
];
const testData = { ...data, listingAccessibilityFacts: testAccessibilityFacts };

describe("accessibility filters on the demo fixtures", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("asks only yes/no questions about specific features, in a disclosure that opens when used", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25" });
    assert.match(html, /<details class="filter-details" data-accessibility-filters>\s*<summary class="filter-details__summary">Accessibility features<\/summary>/, "closed when nothing is chosen");
    assert.match(html, /SteadRoute does not ask about disabilities or health\./);
    assert.match(html, /Each feature stands alone: a ground-floor room does not mean a step-free route or an elevator\. A listed feature is not a statement that the whole program is accessible\./);
    for (const legend of ["Entry and movement", "Bathroom features", "Communication"]) assert.match(html, new RegExp(`<legend class="filter-group__legend">${legend}</legend>`));
    for (const [id, label] of [
      ["stepFree", "Step-free entry"], ["groundFloor", "Ground-floor access"], ["elevator", "Elevator access"],
      ["rollInShower", "Roll-in shower"], ["showerSeat", "Shower seat"], ["grabBars", "Grab bars"], ["wideBathDoor", "Wide bathroom doorway"],
      ["writtenInstructions", "Written instructions available"], ["largePrint", "Large-print materials available"], ["signInterpreter", "Sign language interpreter available"], ["textContact", "Text-based contact available"],
      ["accessibilityUnknown", "Also show programs whose accessibility details are not confirmed"],
    ]) {
      assert.match(html, new RegExp(`<label class="checkbox-label" for="${id}">${label}</label>`), id);
      assert.ok(!checked(html, id), `${id} starts unchecked`);
    }
    const section = /data-accessibility-filters[\s\S]*?<\/details>/.exec(html)[0];
    assert.doesNotMatch(section, /type="text"|<textarea|<select/, "nothing is typed: no diagnosis, condition or free text is collected");
    assert.doesNotMatch(section, /diagnos|medical|wheelchair/i, "no diagnosis or condition is named");
    const opened = await post(server, "/search", { place: "86442", radius: "25", grabBars: "1" });
    assert.match(opened.html, /<details class="filter-details" data-accessibility-filters open>/);
    assert.match(opened.html, /<details class="filter-details" data-transport-filters>/, "the other disclosures stay closed");
    assert.match(opened.html, /Filters for eligibility and financial assistance are planned for a later version\./);
  });

  it("matches Canyon Path's step-free entry, but its bathroom features stay unknown", async () => {
    const entry = await post(server, "/search", { place: "86442", radius: "25", stepFree: "1" });
    assert.deepEqual(cards(entry.html), ["Canyon Path Residence"]);
    assert.deepEqual(cardFlags(entry.html, "Canyon Path Residence"), []);
    assert.equal(cardFacts(entry.html, "Canyon Path Residence")["Step-free entry"], "Available Scope: Entry (extent not specified in the reviewed listing).");
    assert.deepEqual(appliedItems(entry.html).slice(2), ["Accessibility features needed: step-free entry", "Sort: Nearest first (automatic)"]);
    assert.match(entry.html, /An accessibility match needs confirmed information in the reviewed listing for every feature you chose, within the scope documented in the reviewed listing\./);
    assert.doesNotMatch(entry.html, /scope the program stated/, "a scope is documented in the reviewed listing, not stated by a program");
    const strict = await post(server, "/search", { place: "86442", radius: "25", stepFree: "1", rollInShower: "1" });
    assert.deepEqual(cards(strict.html), [], "a roll-in shower is not confirmed");
    const included = await post(server, "/search", { place: "86442", radius: "25", stepFree: "1", rollInShower: "1", accessibilityUnknown: "1" });
    assert.deepEqual(cards(included.html), ALL4);
    assert.deepEqual(cardFlags(included.html, "Canyon Path Residence"), [flag("a roll-in shower")], "the flag names the bathroom feature, not the confirmed step-free entry");
    assert.equal(cardFacts(included.html, "Canyon Path Residence")["Roll-in shower"], "Not yet confirmed");
    assert.deepEqual(cardFlags(included.html, "Mesa Grove House"), [flag("step-free entry and a roll-in shower")]);
    assert.match(included.html, /4 programs have accessibility details that are not confirmed and are marked below\./);
    assert.deepEqual(appliedItems(included.html).slice(2, 4), ["Accessibility features needed: step-free entry and a roll-in shower", "Unconfirmed accessibility details included"]);
  });

  it("matches Desert Crossing's ground-floor room, but its step-free route and elevator stay unknown", async () => {
    const floor = await post(server, "/search", { place: "86442", radius: "25", groundFloor: "1" });
    assert.deepEqual(cards(floor.html), ["Desert Crossing Living"]);
    assert.equal(cardFacts(floor.html, "Desert Crossing Living")["Ground-floor access"], "Available Scope: A ground-floor room.");
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", groundFloor: "1", stepFree: "1" })).html), [], "a ground-floor room is not a step-free route");
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", groundFloor: "1", elevator: "1" })).html), []);
    const included = await post(server, "/search", { place: "86442", radius: "25", groundFloor: "1", stepFree: "1", elevator: "1", accessibilityUnknown: "1" });
    assert.deepEqual(cards(included.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(included.html, "Desert Crossing Living"), [flag("step-free entry and elevator access")], "the ground-floor room is confirmed; the other two are named");
    assert.equal(cardFacts(included.html, "Desert Crossing Living")["Step-free entry"], "Not yet confirmed");
    assert.equal(cardFacts(included.html, "Desert Crossing Living")["Elevator access"], "Not yet confirmed");
  });

  it("shows typed accessibility facts on profiles, beside the preserved reviewed wording", async () => {
    const canyon = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.deepEqual(profileGroup(canyon.html, "movement"), { "Step-free entry": "Available Scope: Entry (extent not specified in the reviewed listing).", "Ground-floor access": "Not yet confirmed", "Elevator access": "Not yet confirmed" });
    assert.deepEqual(profileGroup(canyon.html, "bathroom"), { "Roll-in shower": "Not yet confirmed", "Shower seat": "Not yet confirmed", "Grab bars": "Not yet confirmed", "Wide bathroom doorway": "Not yet confirmed" });
    assert.deepEqual(profileGroup(canyon.html, "communication"), { "Written instructions available": "Not yet confirmed", "Large-print materials available": "Not yet confirmed", "Sign language interpreter available": "Not yet confirmed", "Text-based contact available": "Not yet confirmed" });
    assert.match(canyon.html, /<h3 class="profile-section__subheading" id="accessibility-heading">Individual accessibility features<\/h3>/);
    assert.match(canyon.html, /<dt>Accessibility features<\/dt>\s*<dd>Step-free entry confirmed\. Bathroom features are not confirmed\.<\/dd>/, "the reviewed statement is preserved");
    assert.match(canyon.html, /A feature is not a statement that the whole program is accessible, and a ground-floor room does not mean a step-free route or an elevator\./);
    const desert = await post(server, `/programs/${pl.desert}`, { applied: "" });
    assert.deepEqual(profileGroup(desert.html, "movement"), { "Step-free entry": "Not yet confirmed", "Ground-floor access": "Available Scope: A ground-floor room.", "Elevator access": "Not yet confirmed" });
    assert.match(desert.html, /<dt>Accessibility features<\/dt>\s*<dd>Ground-floor room confirmed\. Other access features are not confirmed\./);
  });

  it("offers counted broadening choices as POST forms when nothing matches", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", stepFree: "1", rollInShower: "1", signInterpreter: "1" });
    assert.deepEqual(cards(html), []);
    const choices = [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
      label: /value="apply">([^<]+)</.exec(m[1])?.[1],
      count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
      fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    }));
    assert.deepEqual(choices.map((c) => [c.label, c.count]), [
      ["Search within 50 miles of ZIP 86442", "no published programs"],
      ["Also show programs whose accessibility details are not confirmed", "4 published programs"],
      ["Remove the step-free entry requirement", "no published programs"],
      ["Remove the roll-in shower requirement", "no published programs"],
      ["Remove the sign language interpreter available requirement", "no published programs"],
      ["Search all of Arizona, without a city or ZIP", "no published programs"],
    ]);
    const followed = await post(server, "/search", Object.fromEntries(choices[1].fields));
    assert.deepEqual(cards(followed.html), ALL4);
    assert.deepEqual(cardFlags(followed.html, "Canyon Path Residence"), [flag("a roll-in shower and a sign language interpreter")]);
    const removed = await post(server, "/search", Object.fromEntries(choices[3].fields));
    assert.ok(appliedItems(removed.html).includes("Accessibility features needed: step-free entry and a sign language interpreter"), "the chosen feature is gone, the others stay");
  });
});

describe("accessibility filters on fictional test records", () => {
  let server;
  before(async () => {
    server = await startTestServer({ catalog: createDemoCatalog({ data: testData }) });
  });
  after(() => server.close());
  const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);

  it("matches several required features, shows each fact's scope and condition, and marks what is unconfirmed", async () => {
    const two = await post(server, "/search", { place: "86442", radius: "25", rollInShower: "1", grabBars: "1" });
    assert.deepEqual(cards(two.html), ["Riverbend Transition House"], "two confirmed bathroom features");
    assert.deepEqual(cardFlags(two.html, "Riverbend Transition House"), []);
    const facts = cardFacts(two.html, "Riverbend Transition House");
    assert.equal(facts["Roll-in shower"], "Available Scope: One accessible room. Reserve at intake.");
    assert.equal(facts["Grab bars"], "Available Scope: Resident bathrooms.");
    // Riverbend is a reviewed research listing, so the wording must not say the program stated the scope.
    assert.match(card(two.html, "Riverbend Transition House"), /Reviewed research listing/, "the fictional Riverbend roll-in shower result is a reviewed research listing");
    assert.match(two.html, /An accessibility match needs confirmed information in the reviewed listing for every feature you chose, within the scope documented in the reviewed listing\. Each feature stands alone/);
    assert.doesNotMatch(two.html, /scope the program stated|confirmed by the program/);
    assert.deepEqual(await names({ rollInShower: "1", grabBars: "1", writtenInstructions: "1" }), ["Riverbend Transition House"], "three features across two groups");
    assert.deepEqual(await names({ grabBars: "1", writtenInstructions: "1" }), ["Riverbend Transition House", "Desert Crossing Living"]);
    assert.deepEqual(await names({ rollInShower: "1", showerSeat: "1", accessibilityUnknown: "1" }), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend confirms it has no shower seat, so it is never included");
    assert.deepEqual(await names({ stepFree: "1" }), ["Canyon Path Residence"]);
    assert.deepEqual(await names({ stepFree: "1", accessibilityUnknown: "1" }), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend's confirmed three steps exclude it");
    const conditional = await post(server, "/search", { place: "86442", radius: "25", grabBars: "1", signInterpreter: "1", accessibilityUnknown: "1" });
    assert.deepEqual(cards(conditional.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(conditional.html, "Riverbend Transition House"), [flag("a sign language interpreter")]);
    assert.equal(cardFacts(conditional.html, "Riverbend Transition House")["Sign language interpreter available"], "Depends on conditions Scope: Intake appointments. Needs three days notice.");
    assert.deepEqual(cardFlags(conditional.html, "Desert Crossing Living"), [flag("a sign language interpreter")], "grab bars are confirmed there");
    assert.deepEqual(await names({ grabBars: "1", signInterpreter: "1" }), [], "a conditional feature is not a strict match");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: "" });
    assert.equal(profileGroup(profile.html, "movement")["Step-free entry"], "Not available Three steps at the front door.");
    assert.equal(profileGroup(profile.html, "bathroom")["Roll-in shower"], "Available Scope: One accessible room. Reserve at intake.");
    assert.equal(profileGroup(profile.html, "bathroom")["Shower seat"], "Not available");
    assert.equal(profileGroup(profile.html, "communication")["Sign language interpreter available"], "Depends on conditions Scope: Intake appointments. Needs three days notice.");
    // Riverbend is a reviewed research listing, so its profile must attribute scope to the reviewed listing.
    assert.match(decode(profile.html), /Listing type Reviewed research listing/, "the fictional Riverbend profile is a reviewed research listing");
    assert.match(profile.html, /These are individual features, each with the scope documented in the reviewed listing\. A feature is not a statement that the whole program is accessible/);
    assert.doesNotMatch(profile.html, /scope the program stated|confirmed by the program/);
  });

  it("keeps the choices through Apply, Cancel and a profile round trip, and the profile never echoes them", async () => {
    const query = "place=86442&radius=25&rollInShower=1&grabBars=1&writtenInstructions=1";
    const applied = await post(server, "/search", { place: "86442", radius: "25", rollInShower: "1", grabBars: "1", writtenInstructions: "1" });
    assert.equal(hiddenApplied(applied.html), query);
    assert.deepEqual(cards(applied.html), ["Riverbend Transition House"]);
    assert.equal(appliedItems(applied.html)[2], "Accessibility features needed: a roll-in shower, grab bars and written instructions");
    const cancelled = await post(server, "/search", { place: "86442", radius: "25", rollInShower: "", elevator: "1", intent: "cancel", applied: query });
    assert.ok(checked(cancelled.html, "rollInShower") && checked(cancelled.html, "grabBars") && checked(cancelled.html, "writtenInstructions"));
    assert.ok(!checked(cancelled.html, "elevator"), "unapplied changes are discarded");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: query });
    assert.match(profile.html, /name="applied" value="place=86442&amp;radius=25&amp;rollInShower=1&amp;grabBars=1&amp;writtenInstructions=1"/);
    const visible = profile.html.replace(/<input type="hidden" name="applied" value="[^"]*">/, "");
    assert.doesNotMatch(visible, /Accessibility features needed|rollInShower|writtenInstructions/, "the profile shows program facts, not the person's choices");
    const back = await post(server, "/search", { applied: query, intent: "back" });
    assert.deepEqual(cards(back.html), ["Riverbend Transition House"]);
    assert.ok(checked(back.html, "rollInShower") && checked(back.html, "grabBars") && checked(back.html, "writtenInstructions"));
    assert.match(back.html, /<details class="filter-details" data-accessibility-filters open>/, "the disclosure reopens with the choices");
    for (const html of [applied.html, cancelled.html, profile.html, back.html]) assert.deepEqual(urlsWithQueries(html), []);
  });

  it("keeps the typed choices and the last results when another field is invalid", async () => {
    const applied = "place=86442&radius=25&stepFree=1";
    const { html } = await post(server, "/search", { place: "Atlantis", radius: "25", groundFloor: "1", elevator: "1", accessibilityUnknown: "1", applied });
    assert.deepEqual(errorLinks(html), ["place"]);
    for (const id of ["groundFloor", "elevator", "accessibilityUnknown"]) assert.ok(checked(html, id), `${id} stays checked`);
    assert.ok(!checked(html, "stepFree"));
    assert.match(html, /<details class="filter-details" data-accessibility-filters open>/);
    assert.deepEqual(cards(html), ["Canyon Path Residence"], "the last applied results stay");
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
      sort: "reviewed",
    };
    const first = await post(server, "/search", { ...fields, intent: "apply" });
    assert.equal(first.res.status, 200);
    assert.deepEqual(errorLinks(first.html), []);
    const applied = hiddenApplied(first.html);
    assert.match(applied, /stepFree=1&groundFloor=1&elevator=1&rollInShower=1&showerSeat=1&grabBars=1&wideBathDoor=1&writtenInstructions=1&largePrint=1&signInterpreter=1&textContact=1&accessibilityUnknown=1&sort=reviewed$/);
    // The full browser submission: every field, the applied search and the intent.
    const body = new URLSearchParams({ ...fields, applied, intent: "apply" });
    assert.equal([...body.keys()].length, 47);
    const resubmitted = await post(server, "/search", body);
    assert.equal(resubmitted.res.status, 200);
    assert.equal(hiddenApplied(resubmitted.html), applied);
    // Just me as well: 48 fields, invalid but still parsed and answered with an error.
    const withAlone = await post(server, "/search", new URLSearchParams({ ...fields, householdAlone: "1", applied, intent: "apply" }));
    assert.equal(withAlone.res.status, 200);
    assert.deepEqual(errorLinks(withAlone.html), ["householdAlone"]);
    assert.ok(checked(withAlone.html, "rollInShower"), "the accessibility choices stay beside that error");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied });
    assert.equal(profile.res.status, 200);
    assert.equal(/name="applied" value="([^"]*)"/.exec(profile.html)?.[1]?.replaceAll("&amp;", "&"), applied);
    const back = await post(server, "/search", { applied, intent: "back" });
    assert.equal(hiddenApplied(back.html), applied);
    assert.deepEqual(appliedItems(back.html).slice(-3), ["Accessibility features needed: step-free entry, ground-floor access, elevator access, a roll-in shower, a shower seat, grab bars, a wide bathroom doorway, written instructions, large-print materials, a sign language interpreter and text-based contact", "Unconfirmed accessibility details included", "Sort: Most recently reviewed"]);
    for (const name of ["stepFree", "groundFloor", "elevator", "rollInShower", "showerSeat", "grabBars", "wideBathDoor", "writtenInstructions", "largePrint", "signInterpreter", "textContact", "accessibilityUnknown"]) assert.ok(checked(back.html, name), `${name} returns checked`);
  });
});

describe("accessibility choices stay temporary", () => {
  it("never reaches logs, and searching writes nothing to the database", async () => {
    const capture = captureLogger();
    const version = (id) => data.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED");
    const rows = [pl.canyon, pl.riverbend].map((id) => ({
      ...version(id),
      waitPeriods: [],
      familyFacts: [],
      employmentFacts: [],
      transportFacts: [],
      accessibilityFacts: testAccessibilityFacts.filter((f) => f.listingVersionId === version(id).id).map(({ topic, state, scope, note }) => ({ topic, state, scope, note })),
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
      const result = await post(server, "/search", { place: "86442", radius: "25", rollInShower: "1", grabBars: "1" });
      assert.deepEqual(cards(result.html), ["Riverbend Transition House"], "typed facts loaded from database rows");
      assert.equal(cardFacts(result.html, "Riverbend Transition House")["Roll-in shower"], "Available Scope: One accessible room. Reserve at intake.", "the scope and condition come through the database row shape");
      await post(server, "/search", { applied: hiddenApplied(result.html), intent: "back" });
    } finally {
      await server.close();
    }
    assert.deepEqual([...new Set(calls)], ["listingVersion.findMany"], "only reads");
    const text = capture.lines.join("\n");
    for (const forbidden of ["rollInShower", "grabBars", "stepFree", "accessibilityUnknown", "Accessibility features needed", "accessible room", "86442"]) assert.ok(!text.includes(forbidden), forbidden);
    assert.deepEqual(capture.entries().filter((e) => e.message === "request").map((e) => [e.method, e.path]), [["POST", "/search"], ["POST", "/search"]]);
  });
});
