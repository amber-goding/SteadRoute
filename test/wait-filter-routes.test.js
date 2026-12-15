// HTTP behaviour of the waiting-period and accepting-applications filters:
// the filter panel, POST-only criteria, card facts from typed waits, explicit
// and labeled inclusion of unconfirmed waits, validation that keeps the last
// applied results, Cancel, counted broadening, the program-profile round
// trip, no criteria in URLs or logs, and the database catalog source.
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
const errorLinks = (html) => [...html.matchAll(/<li><a href="#([a-zA-Z]+)">/g)].map((m) => m[1]);
// A wait field's tag and its current value (HTML-decoded).
const waitInput = (html, id) => new RegExp(`<input class="input" id="${id}" [^>]*>`).exec(html)?.[0] ?? "";
const selected = (html, id) => /value="([^"]*)"/.exec(waitInput(html, id))?.[1]?.replaceAll("&amp;", "&").replaceAll("&#34;", '"') ?? null;
const checked = (html, id) => new RegExp(`id="${id}"[^>]*checked`).test(html);
const decode = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").trim();
// The facts shown on one card, by label.
function cardFacts(html, programName) {
  const card = html.split('<li class="result-list__item">').find((part) => part.includes(`>${programName}</h3>`)) ?? "";
  return Object.fromEntries([...card.matchAll(/<dt>([^<]+)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
}
const cardFlags = (html, programName) => {
  const card = html.split('<li class="result-list__item">').find((part) => part.includes(`>${programName}</h3>`)) ?? "";
  return [...card.matchAll(/<p class="result-card__flag">([^<]+)<\/p>/g)].map((m) => m[1]);
};
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);

async function post(server, path, fields) {
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
  return { res, html: await res.text() };
}

describe("waiting-period and intake filters", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("shows the waiting-period and intake choices in the filter panel, with honest hints", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25" });
    assert.match(html, /<legend class="filter-group__legend">Longest wait you would accept after arrival<\/legend>/);
    for (const [id, label] of [["waitWork", "Work"], ["waitOutings", "Personal outings"], ["waitVisitors", "Visitors"], ["waitPhone", "Phone use"]]) {
      assert.match(html, new RegExp(`<label class="field__label" for="${id}">${label}, in days</label>`));
      const input = waitInput(html, id);
      assert.match(input, new RegExp(`name="${id}" type="text" inputmode="numeric" value="" placeholder="Any wait"`), `${id} is an open whole-day field, blank for any wait`);
      assert.match(input, /aria-describedby="waits-hint"/);
    }
    assert.match(html, /Enter the most days you would wait, such as 10, or 0 for immediately\. Leave a field blank for any wait\. A wait matches only when the program has confirmed a number of days\./);
    assert.doesNotMatch(html, /<select class="select" id="wait/, "no fixed list of waits");
    assert.match(html, /<label class="checkbox-label" for="waitUnknown">Also show programs whose waiting periods are not confirmed<\/label>/);
    assert.match(html, /<label class="checkbox-label" for="accepting">Accepting applications only<\/label>/);
    assert.match(html, /Leaves out waitlist only, not accepting and unconfirmed intake\. Accepting applications does not mean a bed is available\./);
    assert.ok(!checked(html, "waitUnknown") && !checked(html, "accepting"));
    // Without a wait limit, cards still show the typed work start.
    assert.equal(cardFacts(html, "Riverbend Transition House").Work, "May begin after 14 days");
    assert.equal(cardFacts(html, "Desert Crossing Living").Work, "May begin immediately Overnight shifts require staff approval.");
    assert.equal(cardFacts(html, "Mesa Grove House").Work, "Not yet confirmed");
    assert.equal(cardFacts(html, "Canyon Path Residence").Visitors, "Allowed after 7 days", "the visitor policy is visible alongside work before filtering");
  });

  it("includes Canyon Path and excludes Riverbend at 7 visitor days, includes both at 14, and shows the visitor facts", async () => {
    const seven = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "7", intent: "apply" });
    assert.deepEqual(cards(seven.html), ["Canyon Path Residence"]);
    assert.deepEqual(appliedItems(seven.html), ["Within 25 miles of ZIP 86442", "Any weekly cost", "Visitors: within 7 days", "Sort: Nearest first (automatic)"]);
    assert.equal(hiddenApplied(seven.html), "place=86442&radius=25&waitVisitors=7");
    assert.equal(selected(seven.html, "waitVisitors"), "7");
    assert.equal(cardFacts(seven.html, "Canyon Path Residence").Visitors, "Allowed after 7 days");
    assert.match(seven.html, /Waiting periods count from arrival\. Only a confirmed number of days matches a limit; waits that depend on conditions or have no set end do not\./);

    const fourteen = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "14" });
    assert.deepEqual(cards(fourteen.html), ["Canyon Path Residence", "Riverbend Transition House"]);
    assert.equal(cardFacts(fourteen.html, "Riverbend Transition House").Visitors, "Allowed after 14 days");
    assert.ok(urlsWithQueries(fourteen.html).length === 0);
  });

  it("matches immediate work for Desert Crossing while showing its overnight restriction", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", waitWork: "0" });
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Desert Crossing Living"]);
    assert.ok(appliedItems(html).includes("Work: immediately"));
    assert.equal(cardFacts(html, "Desert Crossing Living").Work, "May begin immediately Overnight shifts require staff approval.");
    assert.deepEqual(cardFlags(html, "Desert Crossing Living"), [], "a confirmed match, not an included unknown");
  });

  it("includes unconfirmed waits only when chosen, labeled in the summary and on each card", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "7", waitUnknown: "1" });
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
    assert.ok(appliedItems(html).includes("Unconfirmed waiting periods included"));
    assert.match(html, /2 programs have a waiting period that is not confirmed and are marked below\./);
    assert.deepEqual(cardFlags(html, "Desert Crossing Living"), ["Waiting period not confirmed for visitors. Shown because you chose to include unconfirmed waiting periods. It is not a confirmed match for your limit."]);
    assert.equal(cardFacts(html, "Desert Crossing Living").Visitors, "Depends on conditions By arrangement with staff.");
    assert.equal(cardFacts(html, "Mesa Grove House").Visitors, "Not yet confirmed");
    assert.deepEqual(cardFlags(html, "Canyon Path Residence"), []);
    assert.ok(checked(html, "waitUnknown"));
  });

  it("shows only accepting programs for Accepting applications, across all four intake statuses", async () => {
    // Give each fixture a different intake status.
    const intake = { [pl.canyon]: "ACCEPTING_APPLICATIONS", [pl.riverbend]: "WAITLIST_ONLY", [pl.desert]: "NOT_ACCEPTING", [pl.mesa]: "UNKNOWN" };
    const listingVersions = data.listingVersions.map((v) => (v.status === "PUBLISHED" ? { ...v, intakeStatus: intake[v.programLocationId] } : v));
    const mixed = await startTestServer({ catalog: createDemoCatalog({ data: { ...data, listingVersions } }) });
    try {
      const all = await post(mixed, "/search", {});
      assert.deepEqual(Object.fromEntries(cards(all.html).map((name) => [name, cardFacts(all.html, name).Intake])), {
        "Canyon Path Residence": "Accepting applications",
        "Desert Crossing Living": "Not accepting applications",
        "Mesa Grove House": "Not yet confirmed",
        "Riverbend Transition House": "Waitlist only",
      });
      const accepting = await post(mixed, "/search", { accepting: "1" });
      assert.deepEqual(cards(accepting.html), ["Canyon Path Residence"]);
      assert.ok(appliedItems(accepting.html).includes("Accepting applications only"));
      assert.match(accepting.html, /Accepting applications does not mean a bed is available\./);
      const withInclusion = await post(mixed, "/search", { accepting: "1", waitVisitors: "90", waitUnknown: "1", maxWeekly: "500", unknownCost: "1" });
      assert.deepEqual(cards(withInclusion.html), ["Canyon Path Residence"], "inclusion choices never relax the intake filter");
    } finally {
      await mixed.close();
    }
  });

  it("rejects negative, fractional, malformed and oversized waits, keeping the typed value and the last applied results", async () => {
    const cases = [
      ["-1", /as a whole number, such as 0, 10 or 30/],
      ["10.5", /as a whole number, such as 0, 10 or 30/],
      ["ten days", /as a whole number, such as 0, 10 or 30/],
      ["1e3", /as a whole number, such as 0, 10 or 30/],
      ["2147483648", /Enter 2,147,483,647 days or fewer for visitors, or leave it blank for any wait\./],
      ["99999999999999999999", /Enter 2,147,483,647 days or fewer for visitors/],
    ];
    for (const [typed, message] of cases) {
      const { html } = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: typed, applied: "place=86442&radius=25&waitVisitors=10" });
      assert.deepEqual(errorLinks(html), ["waitVisitors"], typed);
      assert.match(html, message, typed);
      assert.equal(selected(html, "waitVisitors"), typed, "the entered value is kept exactly");
      assert.match(waitInput(html, "waitVisitors"), /aria-describedby="waits-hint waitVisitors-error" aria-invalid="true"/);
      assert.deepEqual(cards(html), ["Canyon Path Residence"], `${typed}: the last applied (10-day) results stay`);
      assert.ok(appliedItems(html).includes("Visitors: within 10 days"), typed);
      assert.equal(hiddenApplied(html), "place=86442&radius=25&waitVisitors=10", typed);
    }
  });

  it("cancels unapplied wait and intake changes, returning to the applied search", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "", waitWork: "30", accepting: "1", intent: "cancel", applied: "place=86442&radius=25&waitVisitors=7" });
    assert.deepEqual(cards(html), ["Canyon Path Residence"]);
    assert.equal(selected(html, "waitVisitors"), "7");
    assert.equal(selected(html, "waitWork"), "");
    assert.ok(!checked(html, "accepting"));
  });

  it("keeps a custom 10-day limit through Apply, Cancel and a profile round trip", async () => {
    const applied = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "10" });
    assert.deepEqual(cards(applied.html), ["Canyon Path Residence"], "Canyon Path's 7 days fit; Riverbend's 14 do not");
    assert.deepEqual(appliedItems(applied.html), ["Within 25 miles of ZIP 86442", "Any weekly cost", "Visitors: within 10 days", "Sort: Nearest first (automatic)"]);
    assert.equal(selected(applied.html, "waitVisitors"), "10");
    const query = "place=86442&radius=25&waitVisitors=10";
    assert.equal(hiddenApplied(applied.html), query);

    const cancelled = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "20", intent: "cancel", applied: query });
    assert.equal(selected(cancelled.html, "waitVisitors"), "10", "Cancel discards the unapplied 20");
    assert.deepEqual(cards(cancelled.html), ["Canyon Path Residence"]);

    const profile = await post(server, `/programs/${pl.canyon}`, { applied: query });
    assert.match(profile.html, /name="applied" value="place=86442&amp;radius=25&amp;waitVisitors=10"/);
    const back = await post(server, "/search", { applied: query, intent: "back" });
    assert.equal(selected(back.html, "waitVisitors"), "10");
    assert.ok(appliedItems(back.html).includes("Visitors: within 10 days"));
    assert.deepEqual(cards(back.html), ["Canyon Path Residence"]);
  });

  it("offers counted broadening choices as POST forms when nothing matches", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "10", waitVisitors: "0" });
    assert.deepEqual(cards(html), []);
    const choices = [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
      label: /value="apply">([^<]+)</.exec(m[1])?.[1],
      count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
      fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    }));
    assert.deepEqual(choices.map((c) => [c.label, c.count]), [
      ["Search within 25 miles of ZIP 86442", "no published programs"],
      ["Also show programs whose waiting periods are not confirmed", "1 published program"],
      ["Remove the visitors waiting-period limit", "3 published programs"],
      ["Search all of Arizona, without a city or ZIP", "no published programs"],
    ]);
    const followed = await post(server, "/search", Object.fromEntries(choices[1].fields));
    assert.deepEqual(cards(followed.html), ["Desert Crossing Living"]);
    assert.equal(cardFlags(followed.html, "Desert Crossing Living").length, 1, "the included program is marked");
  });

  it("carries the new filters to a program profile and back", async () => {
    const results = await post(server, "/search", { place: "86442", radius: "25", waitWork: "14", waitVisitors: "14", accepting: "1", sort: "name" });
    assert.deepEqual(cards(results.html), ["Canyon Path Residence"]);
    const applied = "place=86442&radius=25&waitWork=14&waitVisitors=14&accepting=1&sort=name";
    assert.equal(hiddenApplied(results.html), applied);
    const profile = await post(server, `/programs/${pl.canyon}`, { applied });
    assert.match(profile.html, /<input type="hidden" name="applied" value="place=86442&amp;radius=25&amp;waitWork=14&amp;waitVisitors=14&amp;accepting=1&amp;sort=name">/);
    const back = await post(server, "/search", { applied, intent: "back" });
    assert.deepEqual(cards(back.html), ["Canyon Path Residence"]);
    assert.deepEqual(appliedItems(back.html), ["Within 25 miles of ZIP 86442", "Any weekly cost", "Work: within 14 days", "Visitors: within 14 days", "Accepting applications only", "Sort: Program name (A to Z)"]);
    assert.equal(selected(back.html, "waitWork"), "14");
    assert.equal(selected(back.html, "waitVisitors"), "14");
    assert.ok(checked(back.html, "accepting"));
    for (const html of [results.html, profile.html, back.html]) assert.deepEqual(urlsWithQueries(html), []);
  });
});

describe("criteria stay out of logs", () => {
  it("logs only the path of a filtered search, never its fields or values", async () => {
    const capture = captureLogger();
    const server = await startTestServer({ logger: capture.logger });
    try {
      await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "14", waitWork: "0", waitUnknown: "1", accepting: "1" });
      await post(server, `/programs/${pl.canyon}`, { applied: "place=86442&radius=25&waitVisitors=14&accepting=1" });
    } finally {
      await server.close();
    }
    const requests = capture.entries().filter((e) => e.message === "request");
    assert.deepEqual(requests.map((e) => [e.method, e.path]), [["POST", "/search"], ["POST", `/programs/${pl.canyon}`]]);
    const text = capture.lines.join("\n");
    for (const forbidden of ["waitVisitors", "waitWork", "waitUnknown", "accepting", "86442", "applied"]) assert.ok(!text.includes(forbidden), forbidden);
  });
});

describe("database catalog source", () => {
  it("filters on typed waits loaded from database rows, the same way as the demo", async () => {
    const version = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED");
    const row = (programLocationId, name, latitude, longitude) => {
      const v = version(programLocationId);
      return {
        ...v,
        waitPeriods: data.listingWaitPeriods.filter((w) => w.listingVersionId === v.id).map(({ activity, state, days, note }) => ({ activity, state, days, note })),
        programLocation: { id: programLocationId, program: { name, category: "TRANSITIONAL_HOUSING", organization: { publicName: name, legalName: name, isFictional: true } }, location: { city: "Bullhead City", state: "AZ", postalCode: "86442", publicLatitude: latitude, publicLongitude: longitude, coordinatePrecision: "GENERALIZED", isFictional: true } },
      };
    };
    const rows = [row(pl.canyon, "Canyon Path Residence", "35.123500", "-114.588000"), row(pl.riverbend, "Riverbend Transition House", "35.152000", "-114.575000")];
    const prisma = { listingVersion: { findMany: async () => rows } };
    const server = await startTestServer({ catalog: createDatabaseCatalog(async () => prisma, { clock: () => new Date(DEMO_AS_OF.getTime()) }) });
    try {
      assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "7" })).html), ["Canyon Path Residence"]);
      assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "14" })).html), ["Canyon Path Residence", "Riverbend Transition House"]);
      // A row without typed waits stays unknown.
      rows[0] = { ...rows[0], waitPeriods: [] };
      assert.deepEqual(cards((await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "14" })).html), ["Riverbend Transition House"]);
    } finally {
      await server.close();
    }
  });
});

describe("custom maximums and long confirmed waits through both catalog sources", () => {
  // Canyon Path, Riverbend and Desert Crossing with confirmed visitor waits of
  // 9, 10 and 11 days, and Mesa Grove with a 366-day one.
  const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED");
  const visitorDays = { [pl.canyon]: 9, [pl.riverbend]: 10, [pl.desert]: 11, [pl.mesa]: 366 };
  const waits = [
    ...data.listingWaitPeriods.filter((w) => w.activity !== "VISITORS"),
    ...Object.entries(visitorDays).map(([programLocationId, days], i) => ({ id: `visit-${i}`, listingVersionId: versionOf(programLocationId).id, activity: "VISITORS", state: "CONFIRMED", days, note: null })),
    // An open-ended phone rule, to show the indefinite wording.
    { id: "phone-indefinite", listingVersionId: versionOf(pl.riverbend).id, activity: "PHONE_USE", state: "INDEFINITE", days: null, note: "Personal phones are held until staff approval." },
  ];
  const fixtures = { ...data, listingWaitPeriods: waits };

  // The same records as database rows, for the database catalog source.
  const coordinates = { [pl.canyon]: ["35.123500", "-114.588000"], [pl.riverbend]: ["35.152000", "-114.575000"], [pl.desert]: ["34.980000", "-114.585000"], [pl.mesa]: ["34.864000", "-114.595000"] };
  const names = { [pl.canyon]: "Canyon Path Residence", [pl.riverbend]: "Riverbend Transition House", [pl.desert]: "Desert Crossing Living", [pl.mesa]: "Mesa Grove House" };
  const databaseRows = Object.keys(visitorDays).map((programLocationId) => {
    const version = versionOf(programLocationId);
    return {
      ...version,
      waitPeriods: waits.filter((w) => w.listingVersionId === version.id).map(({ activity, state, days, note }) => ({ activity, state, days, note })),
      programLocation: { id: programLocationId, program: { name: names[programLocationId], category: "TRANSITIONAL_HOUSING", organization: { publicName: names[programLocationId], legalName: names[programLocationId], isFictional: true } }, location: { city: "Bullhead City", state: "AZ", postalCode: "86442", publicLatitude: coordinates[programLocationId][0], publicLongitude: coordinates[programLocationId][1], coordinatePrecision: "GENERALIZED", isFictional: true } },
    };
  });
  const sources = {
    demo: () => createDemoCatalog({ data: fixtures }),
    database: () => createDatabaseCatalog(async () => ({ listingVersion: { findMany: async () => databaseRows } }), { clock: () => new Date(DEMO_AS_OF.getTime()) }),
  };

  for (const [source, catalog] of Object.entries(sources)) {
    it(`includes 9 and 10 days and excludes 11 at a 10-day visitor maximum (${source} source)`, async () => {
      const server = await startTestServer({ catalog: catalog() });
      try {
        const { res, html } = await post(server, "/search", { place: "86442", radius: "25", waitVisitors: "10" });
        assert.equal(res.status, 200);
        assert.deepEqual(errorLinks(html), [], "a 10-day maximum is accepted");
        assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House"]);
        assert.equal(cardFacts(html, "Canyon Path Residence").Visitors, "Allowed after 9 days");
        assert.equal(cardFacts(html, "Riverbend Transition House").Visitors, "Allowed after 10 days");
      } finally {
        await server.close();
      }
    });

    it(`matches a 366-day confirmed wait with no one-year cap (${source} source)`, async () => {
      const server = await startTestServer({ catalog: catalog() });
      try {
        const under = await post(server, "/search", { waitVisitors: "365" });
        assert.ok(!cards(under.html).includes("Mesa Grove House"), "over a 365-day limit");
        const at = await post(server, "/search", { waitVisitors: "366" });
        assert.ok(cards(at.html).includes("Mesa Grove House"), "at a 366-day limit");
        assert.equal(cardFacts(at.html, "Mesa Grove House").Visitors, "Allowed after 366 days");
        const largest = await post(server, "/search", { waitVisitors: "2147483647" });
        assert.deepEqual(cards(largest.html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"]);
        assert.ok(appliedItems(largest.html).includes("Visitors: within 2,147,483,647 days"));
      } finally {
        await server.close();
      }
    });

    it(`labels an indefinite wait as having no set end and shows its note (${source} source)`, async () => {
      const server = await startTestServer({ catalog: catalog() });
      try {
        const { html } = await post(server, "/search", { waitPhone: "30", waitUnknown: "1" });
        assert.equal(cardFacts(html, "Riverbend Transition House")["Phone use"], "Waiting period has no set end Personal phones are held until staff approval.");
        assert.deepEqual(cardFlags(html, "Riverbend Transition House"), ["Waiting period not confirmed for phone use. Shown because you chose to include unconfirmed waiting periods. It is not a confirmed match for your limit."]);
        const strict = await post(server, "/search", { waitPhone: "2147483647" });
        assert.deepEqual(cards(strict.html), [], "an indefinite wait never satisfies even the largest limit");
      } finally {
        await server.close();
      }
    });
  }
});
