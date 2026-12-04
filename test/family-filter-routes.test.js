// HTTP behaviour of the household and family support filters: the panel
// (counts and age bands only), card and profile facts from typed rows, the
// Canyon Path visits-versus-housing case, a positive whole-household match on
// clearly fictional test records, explicit labeled inclusion, validation that
// keeps typed values and the last results, Cancel, counted broadening, the
// profile round trip, request limits for the largest form, and household
// details kept out of URLs, logs and anything stored or sent.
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
const inputValue = (html, id) => new RegExp(`id="${id}" name="${id}" type="text"[^>]*value="([^"]*)"`).exec(html)?.[1];
const checked = (html, id) => new RegExp(`id="${id}" name="${id}" value="1" checked`).test(html);
const decode = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").trim();
function card(html, programName) {
  return html.split('<li class="result-list__item">').find((part) => part.includes(`>${programName}</h3>`)) ?? "";
}
const cardFacts = (html, programName) => Object.fromEntries([...card(html, programName).matchAll(/<dt>([^<]+)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const cardFlags = (html, programName) => [...card(html, programName).matchAll(/<p class="result-card__flag">([^<]+)<\/p>/g)].map((m) => m[1]);
const profileGroup = (html, group) => Object.fromEntries([...(new RegExp(`data-family-group="${group}">([\\s\\S]*?)</dl>`).exec(html)?.[1] ?? "").matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);

async function post(server, path, fields) {
  const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body, redirect: "manual" });
  return { res, html: await res.text() };
}

// Clearly fictional test records: Riverbend and Desert Crossing are given
// family facts the seed does not have, so positive matches can be shown.
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED").id;
const fact = (programLocationId, topic, state, limits = {}, note = null) => ({ id: `test-${programLocationId}-${topic}`, listingVersionId: versionOf(programLocationId), topic, state, maxCount: limits.maxCount ?? null, minAgeYears: limits.minAgeYears ?? null, maxAgeYears: limits.maxAgeYears ?? null, note });
const testFamilyFacts = [
  // Mesa Grove's seed UNKNOWN children row is replaced below.
  ...data.listingFamilyFacts.filter((f) => !(f.listingVersionId === versionOf(pl.mesa) && f.topic === "CHILDREN")),
  fact(pl.riverbend, "CHILDREN", "AVAILABLE", { maxCount: 3, minAgeYears: 0, maxAgeYears: 12 }),
  fact(pl.riverbend, "PARTNER", "AVAILABLE"),
  fact(pl.riverbend, "OTHER_MEMBERS", "AVAILABLE", { maxCount: 1 }),
  fact(pl.riverbend, "COMBINED_HOUSEHOLD", "AVAILABLE", { maxCount: 5 }),
  fact(pl.riverbend, "CHILDCARE", "AVAILABLE", {}, "On-site childcare on weekdays."),
  fact(pl.riverbend, "PARENTING_SUPPORT", "AVAILABLE"),
  fact(pl.riverbend, "REUNIFICATION_SUPPORT", "AVAILABLE"),
  fact(pl.desert, "CHILDREN", "AVAILABLE", { maxCount: 1, minAgeYears: 5, maxAgeYears: 17 }),
  fact(pl.desert, "PARTNER", "CONDITIONAL", {}, "Partners by staff approval."),
  fact(pl.desert, "REUNIFICATION_SUPPORT", "NOT_AVAILABLE"),
  // Ages 1 to 12 cover only part of the under-5 band.
  fact(pl.mesa, "CHILDREN", "AVAILABLE", { maxCount: 2, minAgeYears: 1, maxAgeYears: 12 }),
];
const testData = { ...data, listingFamilyFacts: testFamilyFacts };

describe("household and family filters on the demo fixtures", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("asks only for counts and age bands, in a disclosure that opens when used", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25" });
    assert.match(html, /<details class="filter-details">\s*<summary class="filter-details__summary">Household and family support<\/summary>/, "closed when nothing is entered");
    assert.match(html, /<legend class="filter-group__legend">Who would live with you<\/legend>/);
    assert.match(html, /Counts and age groups only\. Leave this blank for no household preference\. Visits are a separate rule\. This stays in this search and is never sent to a program\./);
    assert.match(html, /<label class="checkbox-label" for="householdAlone">Just me<\/label>/);
    assert.match(html, /<legend class="count-group__legend">Children, by age<\/legend>/);
    for (const [id, label] of [["childrenUnder5", "Under 5"], ["children5to12", "5 to 12"], ["children13to17", "13 to 17"], ["otherMembers", "Other household members"]]) {
      assert.match(html, new RegExp(`<label class="field__label" for="${id}">${label}</label>`));
      assert.equal(inputValue(html, id), "", id);
    }
    for (const [id, label] of [["partner", "A partner"], ["needChildcare", "Childcare"], ["needParenting", "Parenting support"], ["needReunification", "Family reunification support"], ["familyUnknown", "Also show programs whose family details are not confirmed"]]) {
      assert.match(html, new RegExp(`<label class="checkbox-label" for="${id}">${label}</label>`));
    }
    assert.doesNotMatch(html, /name="[^"]*(name|birth|dob|age"|surname)[^"]*"/i, "no field collects names, birth dates or exact ages");
    const opened = await post(server, "/search", { place: "86442", radius: "25", needParenting: "1" });
    assert.match(opened.html, /<details class="filter-details" open>/);
  });

  it("matches Canyon Path's 7-day visits but excludes it when children must live there, even with unknowns included", async () => {
    const visits = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "7" });
    assert.deepEqual(cards(visits.html), ["Canyon Path Residence"]);
    const withChild = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "7", childrenUnder5: "1" });
    assert.deepEqual(cards(withChild.html), []);
    const included = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "7", childrenUnder5: "1", familyUnknown: "1", waitUnknown: "1" });
    assert.ok(!cards(included.html).includes("Canyon Path Residence"), "a confirmed incompatibility is never included");
    assert.deepEqual(cards(included.html), ["Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(included.html, "Mesa Grove House"), [
      "Family details not confirmed for children. Shown because you chose to include unconfirmed family details. It is not a confirmed match for your household or support needs.",
      "Waiting period not confirmed for visitors. Shown because you chose to include unconfirmed waiting periods. It is not a confirmed match for your limit.",
    ]);
    assert.equal(cardFacts(included.html, "Mesa Grove House")["Children living with you"], "Not yet confirmed");
  });

  it("shows Canyon Path's typed family facts on its profile, separate from visits", async () => {
    const { html } = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.deepEqual(profileGroup(html, "household"), { "Living alone": "Accepted", "Children living with you": "Not accepted", "Partner living with you": "Not accepted", "Other household members": "Not accepted", "Living together as one household": "Not yet confirmed" });
    assert.deepEqual(profileGroup(html, "support"), { Childcare: "Not yet confirmed", "Parenting support": "Not yet confirmed", "Family reunification support": "Not yet confirmed" });
    assert.match(html, /This is about who may live here overnight with you\. Visits are covered above\./);
    assert.match(html, /<dt>Family housing<\/dt>\s*<dd>No housing for children, partners or other household members<\/dd>/, "the reviewed statement is preserved");
    assert.match(html, /<dt>Visits<\/dt>\s*<dd>Visits allowed after 7 days<\/dd>/);
  });

  it("rejects malformed counts and Just me with others, keeping the typed values and the last applied results", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", householdAlone: "1", partner: "1", children5to12: "1.5", otherMembers: "2147483648", applied: "place=86442&radius=25&householdAlone=1" });
    assert.deepEqual(errorLinks(html), ["householdAlone", "children5to12", "otherMembers"]);
    assert.match(html, /Choose Just me, or enter the people who would live with you, but not both\./);
    assert.match(html, /Enter 2,147,483,647 or fewer other household members, or leave it blank\./);
    assert.match(html, /Enter how many children aged 5 to 12 as a whole number, such as 0, 1 or 2, or leave it blank\./);
    assert.equal(inputValue(html, "children5to12"), "1.5");
    assert.equal(inputValue(html, "otherMembers"), "2147483648");
    assert.match(html, /<details class="filter-details" open>/, "the disclosure opens to show its errors");
    assert.match(html, /id="householdAlone" name="householdAlone" value="1" checked aria-describedby="household-hint householdAlone-error" aria-invalid="true"/);
    assert.equal(cards(html).length, 4, "the last applied (Just me) results stay");
    assert.ok(appliedItems(html).includes("Household: just you"));
    assert.equal(hiddenApplied(html), "place=86442&radius=25&householdAlone=1");
  });

  it("offers counted broadening choices as POST forms when nothing matches", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", childrenUnder5: "1" });
    assert.deepEqual(cards(html), []);
    const choices = [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
      label: /value="apply">([^<]+)</.exec(m[1])?.[1],
      count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
      fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    }));
    assert.deepEqual(choices.map((c) => [c.label, c.count]), [
      ["Search within 50 miles of ZIP 86442", "no published programs"],
      ["Also show programs whose family details are not confirmed", "3 published programs"],
      ["Remove the household preference", "4 published programs"],
      ["Search all of Arizona, without a city or ZIP", "no published programs"],
    ]);
    const followed = await post(server, "/search", Object.fromEntries(choices[1].fields));
    assert.deepEqual(cards(followed.html), ["Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    for (const name of cards(followed.html)) assert.equal(cardFlags(followed.html, name).length, 1, `${name} is marked`);
  });
});

describe("household and family filters on fictional test records", () => {
  let server;
  before(async () => {
    server = await startTestServer({ catalog: createDemoCatalog({ data: testData }) });
  });
  after(() => server.close());

  it("matches a whole household with every support, and shows each confirmed fact on the card", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", childrenUnder5: "1", children5to12: "2", partner: "1", otherMembers: "1", needChildcare: "1", needParenting: "1", needReunification: "1" });
    assert.deepEqual(cards(html), ["Riverbend Transition House"]);
    assert.deepEqual(cardFlags(html, "Riverbend Transition House"), []);
    const facts = cardFacts(html, "Riverbend Transition House");
    assert.equal(facts["Children living with you"], "Up to 3 children aged 0 to 12");
    assert.equal(facts["Partner living with you"], "Accepted");
    assert.equal(facts["Other household members"], "Up to 1 other household member");
    assert.equal(facts["Living together as one household"], "Allowed, up to 5 people living with you in total");
    assert.equal(facts.Childcare, "Available On-site childcare on weekdays.");
    assert.equal(facts["Parenting support"], "Available");
    assert.equal(facts["Family reunification support"], "Available");
    assert.deepEqual(appliedItems(html).slice(2, 4), ["Household: you, 3 children (1 under 5, 2 aged 5 to 12), a partner and 1 other household member", "Family support: childcare, parenting support and reunification support"]);
    assert.match(html, /A household match needs confirmed support for everyone you listed, within the program's stated number and age limits\./);
  });

  it("applies capacity and age limits at their boundaries", async () => {
    const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);
    assert.deepEqual(await names({ children5to12: "3" }), ["Riverbend Transition House"], "3 children at Riverbend's limit");
    assert.deepEqual(await names({ children5to12: "4", familyUnknown: "1" }), [], "4 children over every confirmed limit, even with the box on");
    assert.deepEqual(await names({ children13to17: "1" }), ["Desert Crossing Living"], "Riverbend's 12-year limit excludes a teenager; Desert's 5-to-17 range fits");
    assert.deepEqual(await names({ childrenUnder5: "1" }), ["Riverbend Transition House"], "Desert's range starts at 5; Mesa's 1-to-12 range is only a partial overlap");
    const included = await post(server, "/search", { place: "86442", radius: "25", childrenUnder5: "1", familyUnknown: "1" });
    assert.deepEqual(cards(included.html), ["Riverbend Transition House", "Mesa Grove House"], "with the box on, the partial overlap is shown; Desert (no overlap) and Canyon Path (no) are not");
    assert.equal(cardFlags(included.html, "Mesa Grove House").length, 1);
    assert.equal(cardFacts(included.html, "Mesa Grove House")["Children living with you"], "Up to 2 children aged 1 to 12");
    assert.deepEqual(await names({ otherMembers: "1" }), ["Riverbend Transition House"]);
    assert.deepEqual(await names({ otherMembers: "2", familyUnknown: "1" }), ["Desert Crossing Living", "Mesa Grove House"], "2 over Riverbend's 1; the others are unknown");
  });

  it("marks mixed known and unknown facts, and lets each support service stand alone", async () => {
    const mixed = await post(server, "/search", { place: "86442", radius: "25", children5to12: "1", partner: "1", familyUnknown: "1" });
    assert.deepEqual(cards(mixed.html), ["Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(cardFlags(mixed.html, "Riverbend Transition House"), [], "fully confirmed");
    assert.match(cardFlags(mixed.html, "Desert Crossing Living")[0], /^Family details not confirmed for a partner and living together as one household\./, "children confirmed, partner conditional, and separate permissions do not confirm they can live together");
    assert.equal(cardFacts(mixed.html, "Desert Crossing Living")["Partner living with you"], "Depends on conditions Partners by staff approval.");
    const names = async (fields) => cards((await post(server, "/search", { place: "86442", radius: "25", ...fields })).html);
    assert.deepEqual(await names({ needChildcare: "1" }), ["Riverbend Transition House"]);
    assert.deepEqual(await names({ needParenting: "1" }), ["Riverbend Transition House"]);
    assert.deepEqual(await names({ needReunification: "1" }), ["Riverbend Transition House"]);
    assert.deepEqual(await names({ needReunification: "1", familyUnknown: "1" }), ["Canyon Path Residence", "Riverbend Transition House", "Mesa Grove House"], "Desert Crossing confirms it has no reunification support");
  });

  it("keeps the household through Apply, Cancel and a profile round trip, and the profile never echoes it", async () => {
    const query = "place=86442&radius=25&children5to12=2&partner=1&needChildcare=1";
    const applied = await post(server, "/search", { place: "86442", radius: "25", children5to12: "2", partner: "1", needChildcare: "1" });
    assert.equal(hiddenApplied(applied.html), query);
    assert.deepEqual(cards(applied.html), ["Riverbend Transition House"]);
    const cancelled = await post(server, "/search", { place: "86442", radius: "25", children5to12: "5", partner: "", intent: "cancel", applied: query });
    assert.equal(inputValue(cancelled.html, "children5to12"), "2");
    assert.ok(checked(cancelled.html, "partner"));
    assert.ok(checked(cancelled.html, "needChildcare"));
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied: query });
    assert.match(profile.html, /name="applied" value="place=86442&amp;radius=25&amp;children5to12=2&amp;partner=1&amp;needChildcare=1"/);
    const visible = profile.html.replace(/<input type="hidden" name="applied" value="[^"]*">/, "");
    assert.doesNotMatch(visible, /Household: you|2 children|children5to12/, "the profile shows program facts, not the person's household");
    assert.equal(profileGroup(profile.html, "household")["Children living with you"], "Up to 3 children aged 0 to 12");
    const back = await post(server, "/search", { applied: query, intent: "back" });
    assert.deepEqual(cards(back.html), ["Riverbend Transition House"]);
    assert.equal(inputValue(back.html, "children5to12"), "2");
    assert.ok(appliedItems(back.html).includes("Household: you, 2 children (2 aged 5 to 12) and a partner"));
    for (const html of [applied.html, cancelled.html, profile.html, back.html]) assert.deepEqual(urlsWithQueries(html), []);
  });

  it("accepts the largest valid combined form and returns to it through a profile", async () => {
    const fields = {
      place: "Lake Havasu City", radius: "50", maxWeekly: "9,999.99", unknownCost: "1",
      waitWork: "2147483647", waitOutings: "2147483647", waitVisitors: "2147483647", waitPhone: "2147483647", waitUnknown: "1", accepting: "1",
      childrenUnder5: "2147483647", children5to12: "2147483647", children13to17: "2147483647", partner: "1", otherMembers: "2147483647",
      needChildcare: "1", needParenting: "1", needReunification: "1", familyUnknown: "1", sort: "reviewed",
    };
    const first = await post(server, "/search", { ...fields, intent: "apply" });
    assert.equal(first.res.status, 200);
    assert.deepEqual(errorLinks(first.html), []);
    const applied = hiddenApplied(first.html);
    // The full browser submission: every field, the applied search and the intent.
    const body = new URLSearchParams({ ...fields, applied, intent: "apply" });
    assert.equal([...body.keys()].length, 22);
    const resubmitted = await post(server, "/search", body);
    assert.equal(resubmitted.res.status, 200);
    assert.equal(hiddenApplied(resubmitted.html), applied);
    // Just me as well: 23 fields, invalid but still parsed and answered with an error.
    const withAlone = await post(server, "/search", new URLSearchParams({ ...fields, householdAlone: "1", applied, intent: "apply" }));
    assert.equal(withAlone.res.status, 200);
    assert.deepEqual(errorLinks(withAlone.html), ["householdAlone"]);
    const profile = await post(server, `/programs/${pl.riverbend}`, { applied });
    assert.equal(profile.res.status, 200);
    assert.equal(/name="applied" value="([^"]*)"/.exec(profile.html)?.[1]?.replaceAll("&amp;", "&"), applied);
    const back = await post(server, "/search", { applied, intent: "back" });
    assert.equal(hiddenApplied(back.html), applied);
    assert.ok(appliedItems(back.html).includes("Household: you, 6,442,450,941 children (2,147,483,647 under 5, 2,147,483,647 aged 5 to 12, 2,147,483,647 aged 13 to 17), a partner and 2,147,483,647 other household members"));
  });
});

describe("household details stay temporary", () => {
  it("never reaches logs, and searching writes nothing to the database", async () => {
    const capture = captureLogger();
    const version = (id) => data.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED");
    const rows = [pl.canyon, pl.riverbend].map((id) => ({
      ...version(id),
      waitPeriods: [],
      familyFacts: testFamilyFacts.filter((f) => f.listingVersionId === version(id).id).map(({ topic, state, maxCount, minAgeYears, maxAgeYears, note }) => ({ topic, state, maxCount, minAgeYears, maxAgeYears, note })),
      programLocation: { id, program: { name: id === pl.canyon ? "Canyon Path Residence" : "Riverbend Transition House", category: "TRANSITIONAL_HOUSING", organization: { publicName: "Fictional", legalName: "Fictional", isFictional: true } }, location: { city: "Bullhead City", state: "AZ", postalCode: "86442", publicLatitude: "35.123500", publicLongitude: "-114.588000", coordinatePrecision: "GENERALIZED", isFictional: true } },
    }));
    // A read-only stand-in: any write method would throw.
    const calls = [];
    const prisma = new Proxy({ listingVersion: { findMany: async (args) => (calls.push("listingVersion.findMany"), rows) } }, {
      get(target, model) {
        return new Proxy(target[model] ?? {}, { get: (methods, op) => methods[op] ?? (() => { throw new Error(`unexpected database call ${String(model)}.${String(op)}`); }) });
      },
    });
    const server = await startTestServer({ logger: capture.logger, catalog: createDatabaseCatalog(async () => prisma, { clock: () => new Date(DEMO_AS_OF.getTime()) }) });
    try {
      const result = await post(server, "/search", { place: "86442", radius: "25", children5to12: "2", partner: "1", needChildcare: "1" });
      assert.deepEqual(cards(result.html), ["Riverbend Transition House"], "typed facts loaded from database rows");
      await post(server, "/search", { applied: hiddenApplied(result.html), intent: "back" });
    } finally {
      await server.close();
    }
    assert.deepEqual([...new Set(calls)], ["listingVersion.findMany"], "only reads");
    const text = capture.lines.join("\n");
    for (const forbidden of ["children5to12", "partner", "needChildcare", "familyUnknown", "householdAlone", "Household", "86442"]) assert.ok(!text.includes(forbidden), forbidden);
    assert.deepEqual(capture.entries().filter((e) => e.message === "request").map((e) => [e.method, e.path]), [["POST", "/search"], ["POST", "/search"]]);
  });
});
