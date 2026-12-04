// HTTP behaviour of the employment filters: the panel (yes/no choices only),
// card and profile facts from typed rows with their conditions and
// exceptions, Desert Crossing's immediate work versus approval-only overnight
// shifts, entry requirements separate from work start timing, several required
// shifts, assistance versus training, explicit labeled inclusion, validation
// that keeps the typed choices and the last results, Cancel, counted
// broadening, the profile round trip, request limits for the largest form, and
// employment choices kept out of URLs, logs and anything stored or sent.
// Records beyond the seed fixtures are clearly fictional test records.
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
const profileGroup = (html, group) => Object.fromEntries([...(new RegExp(`data-employment-group="${group}">([\\s\\S]*?)</dl>`).exec(html)?.[1] ?? "").matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);
const flag = (nouns) => `Employment details not confirmed for ${nouns}. Shown because you chose to include unconfirmed employment details. It is not a confirmed match for your work needs.`;

async function post(server, path, fields) {
  const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body, redirect: "manual" });
  return { res, html: await res.text() };
}

// Clearly fictional test records: the seed has no entry, evening, weekend,
// variable or training facts, so these rows show positive matches and
// confirmed refusals for the programs it describes.
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED").id;
const fact = (programLocationId, topic, state, note = null) => ({ id: `test-${programLocationId}-${topic}`, listingVersionId: versionOf(programLocationId), topic, state, note });
const testEmploymentFacts = [
  ...data.listingEmploymentFacts,
  // Canyon Path: work may begin immediately, but a job is required before entry.
  fact(pl.canyon, "ENTRY_WITHOUT_JOB", "NOT_AVAILABLE", "A job offer is needed before the move-in date."),
  fact(pl.canyon, "JOB_TRAINING", "AVAILABLE", "Forklift certificate course."),
  // Riverbend: no job needed, but work starts after 14 days.
  fact(pl.riverbend, "ENTRY_WITHOUT_JOB", "AVAILABLE"),
  fact(pl.riverbend, "SHIFT_EVENING", "AVAILABLE"),
  fact(pl.riverbend, "SHIFT_WEEKEND", "AVAILABLE", "Weekend shifts end by 10 p.m."),
  fact(pl.riverbend, "SHIFT_OVERNIGHT", "NOT_AVAILABLE"),
  fact(pl.riverbend, "JOB_TRAINING", "NOT_AVAILABLE"),
  fact(pl.desert, "SHIFT_EVENING", "AVAILABLE"),
];
const testData = { ...data, listingEmploymentFacts: testEmploymentFacts };

describe("employment filters on the demo fixtures", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("asks only yes/no questions, in a disclosure that opens when used", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25" });
    assert.match(html, /<details class="filter-details" data-employment-filters>\s*<summary class="filter-details__summary">Employment<\/summary>/, "closed when nothing is chosen");
    assert.match(html, /Choose what you need\. A program matches only when its reviewed listing has confirmed information for every choice\. When work may begin after arrival is the separate Work wait above\. These choices stay in this search and are never sent to a program\./);
    for (const legend of ["Entry", "Shifts you need to be allowed to work", "Employment support you want"]) assert.match(html, new RegExp(`<legend class="filter-group__legend">${legend}</legend>`));
    for (const [id, label] of [
      ["entryNoJob", "Enter without a job"], ["shiftEvening", "Evening shifts"], ["shiftOvernight", "Overnight shifts"], ["shiftWeekend", "Weekend shifts"], ["shiftVariable", "Variable or changing shifts"],
      ["needEmploymentAssistance", "Employment assistance"], ["needJobTraining", "Job training"], ["employmentUnknown", "Also show programs whose employment details are not confirmed"],
    ]) {
      assert.match(html, new RegExp(`<label class="checkbox-label" for="${id}">${label}</label>`), id);
      assert.ok(!checked(html, id), `${id} starts unchecked`);
    }
    assert.match(html, /Leaves out programs that require a job before entry\./);
    assert.doesNotMatch(html, /name="(entryNoJob|shift[A-Za-z]+|need(EmploymentAssistance|JobTraining)|employmentUnknown)" type="text"/, "employment choices are checkboxes, nothing is typed");
    const opened = await post(server, "/search", { place: "86442", radius: "25", shiftEvening: "1" });
    assert.match(opened.html, /<details class="filter-details" data-employment-filters open>/);
    assert.match(opened.html, /<details class="filter-details">\s*<summary class="filter-details__summary">Household and family support<\/summary>/, "the household disclosure stays closed");
  });

  it("matches Desert Crossing's immediate work, while its approval-only overnight shifts stay unconfirmed", async () => {
    const work = await post(server, "/search", { place: "86442", radius: "25", waitWork: "0" });
    assert.deepEqual(cards(work.html), ["Canyon Path Residence", "Desert Crossing Living"]);
    assert.deepEqual(cardFlags(work.html, "Desert Crossing Living"), [], "a confirmed immediate start is not flagged");
    assert.equal(cardFacts(work.html, "Desert Crossing Living").Work, "May begin immediately Overnight shifts require staff approval.", "the limitation is shown beside the wait");

    const strict = await post(server, "/search", { place: "86442", radius: "25", shiftOvernight: "1" });
    assert.deepEqual(cards(strict.html), [], "no program confirms overnight shifts");
    const included = await post(server, "/search", { place: "86442", radius: "25", shiftOvernight: "1", employmentUnknown: "1" });
    assert.deepEqual(cards(included.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    for (const name of cards(included.html)) assert.deepEqual(cardFlags(included.html, name), [flag("overnight shifts")], name);
    assert.equal(cardFacts(included.html, "Desert Crossing Living")["Overnight shifts"], "Depends on conditions Overnight shifts require staff approval.");
    assert.equal(cardFacts(included.html, "Canyon Path Residence")["Overnight shifts"], "Not yet confirmed");
    assert.match(included.html, /4 programs have employment details that are not confirmed and are marked below\./);

    const both = await post(server, "/search", { place: "86442", radius: "25", waitWork: "0", shiftOvernight: "1", employmentUnknown: "1" });
    assert.deepEqual(cards(both.html), ["Canyon Path Residence", "Desert Crossing Living"]);
    assert.deepEqual(cardFlags(both.html, "Desert Crossing Living"), [flag("overnight shifts")], "immediate work is confirmed; only the overnight shifts are flagged");
    assert.doesNotMatch(card(both.html, "Desert Crossing Living"), /Waiting period not confirmed/);
    assert.deepEqual(appliedItems(both.html).slice(2), ["Work: immediately", "Shifts needed: overnight shifts", "Unconfirmed employment details included", "Sort: Nearest first (automatic)"]);
    assert.match(both.html, /An employment match needs confirmed information in the reviewed listing for every choice you made\./);
    assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", waitWork: "0", shiftOvernight: "1" })).html), [], "without the box, approval-only overnight work is not a match");
  });

  it("matches assistance separately from training, from the seed's employment referrals", async () => {
    const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);
    assert.deepEqual(await names({ needEmploymentAssistance: "1" }), ["Riverbend Transition House", "Mesa Grove House"], "employment referrals");
    const assistance = await post(server, "/search", { place: "86442", radius: "25", needEmploymentAssistance: "1" });
    assert.match(assistance.html, /An employment match needs confirmed information in the reviewed listing for every choice you made\./);
    assert.doesNotMatch(assistance.html, /confirmed by the program/, "research listings are not confirmed by the program");
    for (const name of ["Riverbend Transition House", "Mesa Grove House"]) {
      assert.match(card(assistance.html, name), /Reviewed research listing/, `${name} is a reviewed research listing`);
      assert.equal(cardFacts(assistance.html, name)["Employment assistance"], "Available Employment referrals.", name);
    }
    assert.deepEqual(await names({ needJobTraining: "1" }), [], "referrals are not training");
    const both = await post(server, "/search", { place: "86442", radius: "25", needEmploymentAssistance: "1", needJobTraining: "1", employmentUnknown: "1" });
    assert.deepEqual(cards(both.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(both.html, "Riverbend Transition House"), [flag("job training")]);
    assert.deepEqual(cardFlags(both.html, "Canyon Path Residence"), [flag("employment assistance and job training")]);
    assert.equal(cardFacts(both.html, "Riverbend Transition House")["Employment assistance"], "Available Employment referrals.");
    assert.equal(cardFacts(both.html, "Mesa Grove House")["Job training"], "Not yet confirmed");
  });

  it("shows typed employment facts on profiles, beside the preserved reviewed wording", async () => {
    const canyon = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.deepEqual(profileGroup(canyon.html, "work"), { "Job required before entry": "Not yet confirmed", "Evening shifts": "Not yet confirmed", "Overnight shifts": "Not yet confirmed", "Weekend shifts": "Not yet confirmed", "Variable shifts": "Not yet confirmed" });
    assert.deepEqual(profileGroup(canyon.html, "support"), { "Employment assistance": "Not yet confirmed", "Job training": "Not yet confirmed" });
    assert.match(canyon.html, /<h3 class="profile-section__subheading" id="work-heading">Entry and work shifts<\/h3>/);
    assert.match(canyon.html, /<h3 class="profile-section__subheading" id="employment-support-heading">Employment support<\/h3>/);
    assert.match(canyon.html, /<dt>Employment<\/dt>\s*<dd>Work may begin immediately<\/dd>/, "the reviewed statement is preserved");
    assert.match(canyon.html, /When work may begin after arrival is the Employment row above\. Shifts and entry requirements are separate from it\./);
    const desert = await post(server, `/programs/${pl.desert}`, { applied: "" });
    assert.equal(profileGroup(desert.html, "work")["Overnight shifts"], "Depends on conditions Overnight shifts require staff approval.");
    assert.match(desert.html, /<dt>Employment<\/dt>\s*<dd>Work may begin immediately\. Overnight shifts require staff approval\. <span class="tag">Depends on conditions<\/span><\/dd>/, "the reviewed statement is preserved");
    const riverbend = await post(server, `/programs/${pl.riverbend}`, { applied: "" });
    assert.deepEqual(profileGroup(riverbend.html, "support"), { "Employment assistance": "Available Employment referrals.", "Job training": "Not yet confirmed" });
  });

  it("offers counted broadening choices as POST forms when nothing matches", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", entryNoJob: "1", shiftOvernight: "1", needJobTraining: "1" });
    assert.deepEqual(cards(html), []);
    const choices = [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
      label: /value="apply">([^<]+)</.exec(m[1])?.[1],
      count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
      fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    }));
    assert.deepEqual(choices.map((c) => [c.label, c.count]), [
      ["Search within 50 miles of ZIP 86442", "no published programs"],
      ["Also show programs whose employment details are not confirmed", "4 published programs"],
      ["Remove the requirement to enter without a job", "no published programs"],
      ["Remove the overnight shifts requirement", "no published programs"],
      ["Remove the job training requirement", "no published programs"],
      ["Search all of Arizona, without a city or ZIP", "no published programs"],
    ]);
    const followed = await post(server, "/search", Object.fromEntries(choices[1].fields));
    assert.deepEqual(cards(followed.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(followed.html, "Desert Crossing Living"), [flag("entry without a job, overnight shifts and job training")]);
    const removed = await post(server, "/search", Object.fromEntries(choices[3].fields));
    assert.ok(!appliedItems(removed.html).some((item) => item.startsWith("Shifts needed")), "the chosen requirement is gone");
    assert.ok(appliedItems(removed.html).includes("Employment: entry without a job"), "the others stay");
  });
});

describe("employment filters on fictional test records", () => {
  let server;
  before(async () => {
    server = await startTestServer({ catalog: createDemoCatalog({ data: testData }) });
  });
  after(() => server.close());
  const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);

  it("matches entry requirements independently of work start timing", async () => {
    assert.deepEqual(await names({ waitWork: "0" }), ["Canyon Path Residence", "Desert Crossing Living"], "timing alone: Canyon Path starts immediately even though it needs a job first");
    assert.deepEqual(await names({ entryNoJob: "1" }), ["Riverbend Transition House"], "entry alone: Riverbend needs no job even though work starts after 14 days");
    assert.deepEqual(await names({ entryNoJob: "1", waitWork: "0" }), [], "both: no program confirms both");
    assert.deepEqual(await names({ entryNoJob: "1", waitWork: "14" }), ["Riverbend Transition House"]);
    const included = await post(server, "/search", { place: "86442", radius: "25", entryNoJob: "1", waitWork: "0", employmentUnknown: "1" });
    assert.deepEqual(cards(included.html), ["Desert Crossing Living"], "Canyon Path's confirmed requirement of a job is never included; Desert's work start is confirmed");
    assert.deepEqual(cardFlags(included.html, "Desert Crossing Living"), [flag("entry without a job")]);
    const canyon = await post(server, "/search", { place: "86442", radius: "25", waitWork: "0", entryNoJob: "1", employmentUnknown: "1" });
    assert.ok(!cards(canyon.html).includes("Canyon Path Residence"));
    const shown = await post(server, "/search", { place: "86442", radius: "25", entryNoJob: "1", employmentUnknown: "1" });
    assert.equal(cardFacts(shown.html, "Riverbend Transition House")["Job required before entry"], "Not required: you can enter without a job");
    const requiredProfile = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.equal(profileGroup(requiredProfile.html, "work")["Job required before entry"], "Required before entry A job offer is needed before the move-in date.", "the condition is shown beside the confirmed fact");
  });

  it("needs every required shift, shows confirmed facts with their exceptions, and marks what is unconfirmed", async () => {
    const two = await post(server, "/search", { place: "86442", radius: "25", shiftEvening: "1", shiftWeekend: "1" });
    assert.deepEqual(cards(two.html), ["Riverbend Transition House"]);
    assert.deepEqual(cardFlags(two.html, "Riverbend Transition House"), []);
    assert.deepEqual(cardFacts(two.html, "Riverbend Transition House"), { ...cardFacts(two.html, "Riverbend Transition House"), "Evening shifts": "Allowed", "Weekend shifts": "Allowed Weekend shifts end by 10 p.m." });
    assert.deepEqual(await names({ shiftEvening: "1", shiftOvernight: "1", employmentUnknown: "1" }), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend confirms it refuses overnight shifts, so it is never included");
    const mixed = await post(server, "/search", { place: "86442", radius: "25", shiftEvening: "1", shiftWeekend: "1", employmentUnknown: "1" });
    assert.deepEqual(cards(mixed.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(mixed.html, "Desert Crossing Living"), [flag("weekend shifts")], "evening is confirmed there; only weekend remains");
    assert.deepEqual(cardFlags(mixed.html, "Canyon Path Residence"), [flag("evening shifts and weekend shifts")]);
    assert.deepEqual(await names({ shiftVariable: "1" }), []);
    assert.deepEqual(await names({ shiftOvernight: "1", shiftVariable: "1", employmentUnknown: "1" }), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
  });

  it("matches assistance and training independently", async () => {
    assert.deepEqual(await names({ needJobTraining: "1" }), ["Canyon Path Residence"], "Canyon Path confirms a training course");
    assert.deepEqual(await names({ needEmploymentAssistance: "1" }), ["Riverbend Transition House", "Mesa Grove House"]);
    assert.deepEqual(await names({ needEmploymentAssistance: "1", needJobTraining: "1" }), [], "no program confirms both");
    const both = await post(server, "/search", { place: "86442", radius: "25", needEmploymentAssistance: "1", needJobTraining: "1", employmentUnknown: "1" });
    assert.deepEqual(cards(both.html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend confirms it has no training");
    assert.deepEqual(cardFlags(both.html, "Canyon Path Residence"), [flag("employment assistance")]);
    assert.equal(cardFacts(both.html, "Canyon Path Residence")["Job training"], "Available Forklift certificate course.");
    assert.equal(cardFacts(both.html, "Mesa Grove House")["Job training"], "Not yet confirmed");
  });

  it("keeps the choices through Apply, Cancel and a profile round trip, and the profile never echoes them", async () => {
    const query = "place=86442&radius=25&shiftEvening=1&shiftWeekend=1&needEmploymentAssistance=1";
    const applied = await post(server, "/search", { place: "86442", radius: "25", shiftEvening: "1", shiftWeekend: "1", needEmploymentAssistance: "1" });
    assert.equal(hiddenApplied(applied.html), query);
    assert.deepEqual(cards(applied.html), ["Riverbend Transition House"]);
    assert.deepEqual(appliedItems(applied.html).slice(2, 4), ["Shifts needed: evening shifts and weekend shifts", "Employment support: employment assistance"]);
    const cancelled = await post(server, "/search", { place: "86442", radius: "25", shiftEvening: "", shiftOvernight: "1", needJobTraining: "1", intent: "cancel", applied: query });
    assert.ok(checked(cancelled.html, "shiftEvening") && checked(cancelled.html, "shiftWeekend") && checked(cancelled.html, "needEmploymentAssistance"));
    assert.ok(!checked(cancelled.html, "shiftOvernight") && !checked(cancelled.html, "needJobTraining"), "unapplied changes are discarded");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: query });
    assert.match(profile.html, /name="applied" value="place=86442&amp;radius=25&amp;shiftEvening=1&amp;shiftWeekend=1&amp;needEmploymentAssistance=1"/);
    const visible = profile.html.replace(/<input type="hidden" name="applied" value="[^"]*">/, "");
    assert.doesNotMatch(visible, /Shifts needed|Employment support:|shiftEvening|needEmploymentAssistance/, "the profile shows program facts, not the person's choices");
    assert.equal(profileGroup(profile.html, "work")["Weekend shifts"], "Allowed Weekend shifts end by 10 p.m.");
    const back = await post(server, "/search", { applied: query, intent: "back" });
    assert.deepEqual(cards(back.html), ["Riverbend Transition House"]);
    assert.ok(checked(back.html, "shiftEvening") && checked(back.html, "shiftWeekend") && checked(back.html, "needEmploymentAssistance"));
    assert.match(back.html, /<details class="filter-details" data-employment-filters open>/, "the disclosure reopens with the choices");
    for (const html of [applied.html, cancelled.html, profile.html, back.html]) assert.deepEqual(urlsWithQueries(html), []);
  });

  it("keeps the typed choices and the last results when another field is invalid", async () => {
    const applied = "place=86442&radius=25&entryNoJob=1";
    const { html } = await post(server, "/search", { place: "Atlantis", radius: "25", entryNoJob: "1", shiftOvernight: "1", needJobTraining: "1", employmentUnknown: "1", applied });
    assert.deepEqual(errorLinks(html), ["place"]);
    for (const id of ["entryNoJob", "shiftOvernight", "needJobTraining", "employmentUnknown"]) assert.ok(checked(html, id), `${id} stays checked`);
    assert.ok(!checked(html, "shiftEvening"));
    assert.match(html, /<details class="filter-details" data-employment-filters open>/);
    assert.deepEqual(cards(html), ["Riverbend Transition House"], "the last applied results stay");
    assert.equal(hiddenApplied(html), applied);
    assert.ok(appliedItems(html).includes("Employment: entry without a job"));
  });

  it("accepts the largest valid combined form and returns to it through a profile", async () => {
    const fields = {
      place: "Lake Havasu City", radius: "50", maxWeekly: "9,999.99", unknownCost: "1",
      waitWork: "2147483647", waitOutings: "2147483647", waitVisitors: "2147483647", waitPhone: "2147483647", waitUnknown: "1", accepting: "1",
      childrenUnder5: "2147483647", children5to12: "2147483647", children13to17: "2147483647", partner: "1", otherMembers: "2147483647",
      needChildcare: "1", needParenting: "1", needReunification: "1", familyUnknown: "1",
      entryNoJob: "1", shiftEvening: "1", shiftOvernight: "1", shiftWeekend: "1", shiftVariable: "1", needEmploymentAssistance: "1", needJobTraining: "1", employmentUnknown: "1",
      sort: "reviewed",
    };
    const first = await post(server, "/search", { ...fields, intent: "apply" });
    assert.equal(first.res.status, 200);
    assert.deepEqual(errorLinks(first.html), []);
    const applied = hiddenApplied(first.html);
    assert.match(applied, /entryNoJob=1&shiftEvening=1&shiftOvernight=1&shiftWeekend=1&shiftVariable=1&needEmploymentAssistance=1&needJobTraining=1&employmentUnknown=1&sort=reviewed$/);
    // The full browser submission: every field, the applied search and the intent.
    const body = new URLSearchParams({ ...fields, applied, intent: "apply" });
    assert.equal([...body.keys()].length, 30);
    const resubmitted = await post(server, "/search", body);
    assert.equal(resubmitted.res.status, 200);
    assert.equal(hiddenApplied(resubmitted.html), applied);
    // Just me as well: 31 fields, invalid but still parsed and answered with an error.
    const withAlone = await post(server, "/search", new URLSearchParams({ ...fields, householdAlone: "1", applied, intent: "apply" }));
    assert.equal(withAlone.res.status, 200);
    assert.deepEqual(errorLinks(withAlone.html), ["householdAlone"]);
    assert.ok(checked(withAlone.html, "needJobTraining"), "the employment choices stay beside that error");
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied });
    assert.equal(profile.res.status, 200);
    assert.equal(/name="applied" value="([^"]*)"/.exec(profile.html)?.[1]?.replaceAll("&amp;", "&"), applied);
    const back = await post(server, "/search", { applied, intent: "back" });
    assert.equal(hiddenApplied(back.html), applied);
    assert.deepEqual(appliedItems(back.html).slice(-5), ["Employment: entry without a job", "Shifts needed: evening shifts, overnight shifts, weekend shifts and variable shifts", "Employment support: employment assistance and job training", "Unconfirmed employment details included", "Sort: Most recently reviewed"]);
    for (const name of ["entryNoJob", "shiftEvening", "shiftOvernight", "shiftWeekend", "shiftVariable", "needEmploymentAssistance", "needJobTraining", "employmentUnknown"]) assert.ok(checked(back.html, name), `${name} returns checked`);
  });
});

describe("employment choices stay temporary", () => {
  it("never reaches logs, and searching writes nothing to the database", async () => {
    const capture = captureLogger();
    const version = (id) => data.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED");
    const rows = [pl.canyon, pl.riverbend].map((id) => ({
      ...version(id),
      waitPeriods: [],
      familyFacts: [],
      employmentFacts: testEmploymentFacts.filter((f) => f.listingVersionId === version(id).id).map(({ topic, state, note }) => ({ topic, state, note })),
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
      const result = await post(server, "/search", { place: "86442", radius: "25", entryNoJob: "1", shiftEvening: "1", needJobTraining: "1", employmentUnknown: "1" });
      assert.deepEqual(cards(result.html), [], "typed facts loaded from database rows: Riverbend refuses training and Canyon Path requires a job, even with unconfirmed details included");
      const one = await post(server, "/search", { place: "86442", radius: "25", entryNoJob: "1", shiftEvening: "1" });
      assert.deepEqual(cards(one.html), ["Riverbend Transition House"], "typed facts loaded from database rows");
      await post(server, "/search", { applied: hiddenApplied(one.html), intent: "back" });
    } finally {
      await server.close();
    }
    assert.deepEqual([...new Set(calls)], ["listingVersion.findMany"], "only reads");
    const text = capture.lines.join("\n");
    for (const forbidden of ["entryNoJob", "shiftEvening", "needJobTraining", "employmentUnknown", "shiftOvernight", "Shifts needed", "Employment:", "86442"]) assert.ok(!text.includes(forbidden), forbidden);
    assert.deepEqual(capture.entries().filter((e) => e.message === "request").map((e) => [e.method, e.path]), [["POST", "/search"], ["POST", "/search"], ["POST", "/search"]]);
  });
});
