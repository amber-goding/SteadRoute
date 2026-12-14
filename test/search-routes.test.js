// HTTP behaviour of the search pages: criteria only in POST bodies (never in
// URLs), explicit application, applied criteria and default sort, preserved
// criteria on validation errors and empty results, explicit broadening,
// Cancel changes, escaping, day-60 freshness through both catalog sources
// with a controlled clock, and failure handling.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers.js";
import { toListingRecord } from "../src/catalog/listing-record.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";

const DAY = 24 * 60 * 60 * 1000;
const FIXTURE_CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const FIXTURE_EXPIRY = new Date(FIXTURE_CONFIRMED.getTime() + 60 * DAY);

const cards = (html) => [...html.matchAll(/class="result-card__title"[^>]*>([^<]+)</g)].map((m) => m[1]);
const inputValue = (html, id) => new RegExp(`id="${id}"[^>]*value="([^"]*)"`).exec(html)?.[1];
const selectedRadius = (html) => /<option value="(\d+)" selected>/.exec(html)?.[1];
const hiddenApplied = (html) => /name="applied" value="([^"]*)"/.exec(html)?.[1]?.replaceAll("&amp;", "&");
const appliedItems = (html) => [...html.matchAll(/class="applied-summary__item">([^<]+)</g)].map((m) => m[1]);
const errorLinks = (html) => [...html.matchAll(/<li><a href="#([a-zA-Z]+)">/g)].map((m) => m[1]);
// Any href, action or src carrying a query string would put state in a URL.
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);
// Each broadening choice: its label, count text and hidden fields.
const broadening = (html) =>
  [...html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
    fields: [...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((f) => [f[1], f[2]]),
    label: /<button class="link-button" type="submit" name="intent" value="apply">([^<]+)<\/button>/.exec(m[1])?.[1],
    count: /<span class="broaden__count">\(([^)]+)\)<\/span>/.exec(m[1])?.[1],
  }));

async function get(server, path) {
  const res = await fetch(`${server.baseUrl}${path}`);
  return { res, html: await res.text() };
}

async function post(server, fields) {
  const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
  const res = await fetch(`${server.baseUrl}/search`, { method: "POST", body, redirect: "manual" });
  return { res, html: await res.text() };
}

function assertNoCriteriaInUrls(html) {
  assert.deepEqual(urlsWithQueries(html), [], "no link, form action or script URL carries a query string");
  assert.doesNotMatch(html, /[?&](place|radius|maxWeekly|unknownCost|applied)=/);
}

describe("search pages", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("offers a POST search form on the homepage with honest location, cost and freshness guidance", async () => {
    const { html } = await get(server, "/");
    assert.match(html, /<h1 id="home-heading">Choose where your next chapter begins\.<\/h1>/);
    assert.match(html, /<form class="search-form search-form--home" action="\/search" method="post"/);
    assert.match(html, /<label class="field__label" for="place">Destination city or ZIP code<\/label>/);
    assert.match(html, /<label class="field__label" for="radius">Within<\/label>/);
    assert.match(html, /<label class="field__label" for="maxWeekly">Maximum weekly cost<\/label>/);
    assert.match(html, /<label class="checkbox-label" for="unknownCost">/);
    assert.match(html, /not your device location\. It is approximate straight-line distance, not driving distance\./);
    assert.match(html, /Upfront charges are shown separately and are not included\./);
    assert.match(html, /approximate demonstration reference points, not an official dataset/);
    assert.match(html, /Listing freshness is checked as of Nov 24, 2026, a fixed simulated date/);
    assert.equal(selectedRadius(html), "10");
    assert.match(html, /href="\/search">Browse all programs<\/a>/);
    assertNoCriteriaInUrls(html);
  });

  it("applies city/ZIP, radius and budget from a POST body, showing the applied criteria and default sort", async () => {
    const { res, html } = await post(server, { place: "86442", radius: "10", maxWeekly: "200", intent: "apply" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House"]);
    assert.deepEqual(appliedItems(html), ["Within 10 miles of ZIP 86442", "Up to $200 a week", "Sort: Nearest first (automatic)"]);
    assert.match(html, /<h2 id="results-heading" tabindex="-1">2 fictional programs<\/h2>/);
    assert.match(html, /About 2 miles from the ZIP 86442 reference point/);
    assert.match(html, /Distances are approximate straight-line distances from the ZIP 86442 reference point, not driving distances or your device location\./);
    assert.match(html, /The budget compares required recurring housing charges converted to a weekly amount\. Upfront charges are shown separately and are not included\./);
    assert.doesNotMatch(html, /id="distance-note"|id="cost-note"/, "the filter panel does not repeat the notes shown with the results");
    assert.match(html, /<a class="action-link" href="#results-heading">Go to results<\/a>/);
    assert.equal(inputValue(html, "place"), "86442");
    assert.equal(selectedRadius(html), "10");
    assert.equal(inputValue(html, "maxWeekly"), "200");
    assert.equal(hiddenApplied(html), "place=86442&radius=10&maxWeekly=200");
    assert.match(html, /<form class="search-form search-form--panel" action="\/search" method="post"/);
    assert.match(html, /<button class="button button--primary" type="submit" name="intent" value="apply">Apply filters<\/button>\s*<button class="button button--secondary" type="submit" name="intent" value="cancel">Cancel changes<\/button>/, "Apply comes first, so Enter applies");
    assert.match(html, /<title>2 programs: Housing search results · SteadRoute<\/title>/);
    assertNoCriteriaInUrls(html);
  });

  it("shows the converted weekly cost with original billing, and upfront charges separately", async () => {
    const { html } = await post(server, { place: "86442", radius: "10" });
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living"]);
    assert.match(html, /<strong>\$210 a week<\/strong> <span class="facts__detail">mandatory recurring cost · per person · billed \$910 per calendar month \(× 12 ÷ 52 for a weekly amount\)<\/span>/);
    assert.match(html, /<dt>Upfront charges<\/dt>\s*<dd>\$150 deposit<\/dd>/);
    assert.match(html, /<dt>Upfront charges<\/dt>\s*<dd>Deposit amount not yet confirmed<\/dd>/);
    // Each card shows its version's recorded review date, not the later
    // provider confirmation (Desert Crossing: reviewed Nov 5, confirmed Nov 19).
    const reviewLabels = [...html.matchAll(/<p class="result-card__source">([^<]+)<\/p>/g)].map((m) => m[1]);
    assert.deepEqual(reviewLabels, ["Reviewed Nov 19, 2026 · Fictional demonstration", "Reviewed Nov 19, 2026 · Fictional demonstration", "Reviewed Nov 5, 2026 · Fictional demonstration"]);
  });

  it("browses all of Arizona alphabetically with GET, ignoring any criteria in the URL", async () => {
    for (const path of ["/search", "/search?place=86442&radius=5&maxWeekly=100&unknownCost=1"]) {
      const { html } = await get(server, path);
      assert.deepEqual(cards(html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"], path);
      assert.deepEqual(appliedItems(html), ["All of Arizona (no city or ZIP)", "Any weekly cost", "Sort: Program name, A to Z (automatic)"], path);
      assert.equal(inputValue(html, "place"), "", "criteria are never read from URLs");
      assert.equal(hiddenApplied(html), "", "an applied search with no criteria");
      assertNoCriteriaInUrls(html);
    }
  });

  it("includes unconfirmed costs only when chosen, and marks them", async () => {
    const without = await post(server, { place: "86442", radius: "25", maxWeekly: "200" });
    assert.ok(!cards(without.html).includes("Mesa Grove House"));
    const { html } = await post(server, { place: "86442", radius: "25", maxWeekly: "200", unknownCost: "1" });
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House", "Mesa Grove House"]);
    assert.ok(appliedItems(html).includes("Unconfirmed weekly costs included"));
    assert.equal((html.match(/class="result-card__flag"/g) ?? []).length, 1);
    assert.match(html, /1 program has an unconfirmed weekly cost and is marked below\./);
    assert.match(html, /id="unknownCost"[^>]*checked/);
  });

  it("keeps the criteria applied when nothing matches and offers broadening as POST forms", async () => {
    const { res, html } = await post(server, { place: "Phoenix", radius: "10" });
    assert.equal(res.status, 200);
    assert.match(html, /No published programs match all of your criteria<\/h2>/);
    assert.match(html, /Nothing has been relaxed or counted from unpublished listings\./);
    assert.deepEqual(cards(html), []);
    assert.equal(inputValue(html, "place"), "Phoenix");
    assert.equal(selectedRadius(html), "10");
    assert.equal(hiddenApplied(html), "place=Phoenix&radius=10");
    assert.deepEqual(appliedItems(html), ["Within 10 miles of Phoenix", "Any weekly cost", "Sort: Nearest first (automatic)"]);
    assert.deepEqual(broadening(html), [
      { label: "Search within 25 miles of Phoenix", count: "no published programs", fields: [["place", "Phoenix"], ["radius", "25"]] },
      { label: "Search all of Arizona, without a city or ZIP", count: "4 published programs", fields: [] },
    ]);
    assert.match(html, /<title>No matching programs: Housing search results · SteadRoute<\/title>/);
    assertNoCriteriaInUrls(html);
  });

  it("keeps a budget applied on an empty result and offers removing it as a choice", async () => {
    const { html } = await post(server, { place: "86442", radius: "10", maxWeekly: "140" });
    assert.equal(inputValue(html, "maxWeekly"), "140");
    const choices = broadening(html);
    assert.deepEqual(choices.find((c) => c.label === "Remove the maximum weekly cost"), { label: "Remove the maximum weekly cost", count: "3 published programs", fields: [["place", "86442"], ["radius", "10"]] });
    assert.deepEqual(choices.find((c) => c.label === "Also show programs whose weekly cost is not confirmed yet").fields, [["place", "86442"], ["radius", "10"], ["maxWeekly", "140"], ["unknownCost", "1"]]);
    const followed = await post(server, Object.fromEntries(choices.find((c) => c.label === "Remove the maximum weekly cost").fields));
    assert.deepEqual(cards(followed.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living"]);
  });

  it("keeps entries and the last applied results when a place is invalid", async () => {
    const { html } = await post(server, { place: "Atlantis", radius: "10", maxWeekly: "", applied: "place=86442&radius=10" });
    assert.match(html, /<title>Error: Housing search results · SteadRoute<\/title>/);
    assert.match(html, /There is a problem with your search/);
    assert.deepEqual(errorLinks(html), ["place"]);
    assert.match(html, /id="place-error"><span class="visually-hidden">Error: <\/span>We couldn&#39;t find that city/);
    assert.equal(inputValue(html, "place"), "Atlantis");
    assert.match(html, /id="place"[^>]*aria-describedby="[^"]*place-error[^"]*"[^>]*aria-invalid="true"/);
    assert.match(html, /Nothing was changed\. The results below are from your last applied search\./);
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living"]);
    assert.match(html, /From your last applied search: 3 fictional programs/);
    assert.deepEqual(appliedItems(html), ["Within 10 miles of ZIP 86442", "Any weekly cost", "Sort: Nearest first (automatic)"]);
    assert.equal(hiddenApplied(html), "place=86442&radius=10");
    assert.match(html, /value="cancel">Cancel changes<\/button>/);
    assert.match(html, /Your changes were not applied\./);
    assertNoCriteriaInUrls(html);
  });

  it("rejects malformed budgets, keeping the typed value and the last applied results", async () => {
    for (const typed of ["20,00", "2 00", "1,2000"]) {
      const { html } = await post(server, { place: "86442", radius: "10", maxWeekly: typed, applied: "place=86442&radius=10&maxWeekly=200" });
      assert.deepEqual(errorLinks(html), ["maxWeekly"], typed);
      assert.equal(inputValue(html, "maxWeekly"), typed, "the typed value is kept exactly");
      assert.match(html, /commas only between thousands/);
      assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House"], "the last applied ($200) results are kept");
      assert.deepEqual(appliedItems(html), ["Within 10 miles of ZIP 86442", "Up to $200 a week", "Sort: Nearest first (automatic)"], "no $2,000 or $200 budget was applied from the typo");
      assert.equal(hiddenApplied(html), "place=86442&radius=10&maxWeekly=200");
    }
    const valid = await post(server, { place: "86442", radius: "10", maxWeekly: "$1,200.50" });
    assert.deepEqual(errorLinks(valid.html), []);
    assert.ok(appliedItems(valid.html).includes("Up to $1,200.50 a week"));
    assert.equal(inputValue(valid.html, "maxWeekly"), "1200.50");
  });

  it("applies nothing when the first submission is invalid", async () => {
    const { html } = await post(server, { place: "90210", radius: "7", maxWeekly: "lots" });
    assert.deepEqual(errorLinks(html), ["place", "radius", "maxWeekly"]);
    assert.equal(inputValue(html, "place"), "90210");
    assert.equal(inputValue(html, "maxWeekly"), "lots");
    assert.match(html, /No search applied yet<\/h2>/);
    assert.deepEqual(cards(html), []);
    assert.doesNotMatch(html, /Cancel changes/);
    assert.doesNotMatch(html, /name="applied"/);
  });

  it("cancels unapplied changes by returning to the applied search from the POST body", async () => {
    const { html } = await post(server, { place: "Atlantis", radius: "50", maxWeekly: "lots", intent: "cancel", applied: "place=86442&radius=10&maxWeekly=200" });
    assert.deepEqual(errorLinks(html), [], "edited fields are discarded, not validated");
    assert.equal(inputValue(html, "place"), "86442");
    assert.equal(selectedRadius(html), "10");
    assert.equal(inputValue(html, "maxWeekly"), "200");
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House"]);
    assertNoCriteriaInUrls(html);

    const browseThenCancel = await post(server, { place: "86442", intent: "cancel", applied: "" });
    assert.equal(cards(browseThenCancel.html).length, 4, "an applied search with no criteria is restored, not lost");
    assert.equal(inputValue(browseThenCancel.html, "place"), "");

    const nothingApplied = await post(server, { place: "86442", intent: "cancel" });
    assert.equal(nothingApplied.res.status, 303);
    assert.equal(nothingApplied.res.headers.get("location"), "/");
  });

  it("treats a tampered or oversized applied value as no previous search", async () => {
    for (const applied of ["place=Atlantis&radius=999", `place=86442&x=${"y".repeat(2300)}`]) {
      const { res, html } = await post(server, { place: "Atlantis", applied });
      assert.equal(res.status, 200);
      assert.match(html, /No search applied yet/);
    }
  });

  it("uses the first of repeated fields and ignores unknown ones", async () => {
    // "sort" became a real field in this slice, so unknown names are used here.
    const body = new URLSearchParams([["place", "86442"], ["place", "Phoenix"], ["radius", "5"], ["order", "cost"], ["debug", "1"]]);
    const { html } = await post(server, body);
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House"]);
  });

  it("refuses oversized or overlong form bodies with a safe client error", async () => {
    const many = new URLSearchParams(Array.from({ length: 70 }, (_, i) => [`field${i}`, "x"]));
    const tooMany = await post(server, many);
    assert.ok(tooMany.res.status >= 400 && tooMany.res.status < 500, `status ${tooMany.res.status}`);
    const tooLarge = await post(server, { place: "x".repeat(5000) });
    assert.equal(tooLarge.res.status, 413);
    assert.match(tooLarge.html, /We couldn(?:'|&#39;)t complete that request/);
  });

  it("escapes what people type", async () => {
    const { html } = await post(server, { place: '"><script>alert(1)</script>' });
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /value="&#34;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
  });
});

describe("day-60 freshness at the search action", () => {
  async function withDemoAt(asOf, fn) {
    const server = await startTestServer({ catalog: createDemoCatalog({ asOf }) });
    try {
      await fn(server);
    } finally {
      await server.close();
    }
  }

  it("shows provider and research listings immediately before day 60", async () => {
    await withDemoAt(new Date(FIXTURE_EXPIRY.getTime() - 1), async (server) => {
      const browse = await get(server, "/search");
      assert.deepEqual(cards(browse.html), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"]);
      assert.match(browse.html, /Provider-managed/);
      assert.match(browse.html, /Reviewed research listing/);
      assert.match(browse.html, /Listing freshness is checked as of Jan 18, 2027/);
      const searched = await post(server, { place: "86442", radius: "10" });
      assert.equal(cards(searched.html).length, 3);
    });
  });

  it("hides them at day 60 from results and from every count", async () => {
    await withDemoAt(FIXTURE_EXPIRY, async (server) => {
      const browse = await get(server, "/search");
      assert.deepEqual(cards(browse.html), []);
      assert.match(browse.html, /No published programs to show<\/h2>/);
      const searched = await post(server, { place: "86442", radius: "10", maxWeekly: "500" });
      assert.deepEqual(cards(searched.html), []);
      assert.match(searched.html, /No published programs match all of your criteria/);
      for (const choice of broadening(searched.html)) assert.equal(choice.count, "no published programs", choice.label);
      assert.match(searched.html, /<title>No matching programs/);
    });
  });
});

describe("search catalog sources", () => {
  const record = (name, overrides = {}) =>
    toListingRecord({
      version: { id: `lv-${name}`, status: "PUBLISHED", listingType: "RESEARCH", recurringCostState: "CONFIRMED", recurringCostMinCents: 10000, recurringCostMaxCents: 10000, recurringBillingPeriod: "WEEKLY", lastValidConfirmationAt: FIXTURE_CONFIRMED, ...overrides.version },
      programLocationId: `pl-${name}`,
      program: { name, category: "SOBER_LIVING" },
      organization: { legalName: `${name} org`, isFictional: true },
      location: { city: "Bullhead City", state: "AZ", publicLatitude: 35.1, publicLongitude: -114.59, isFictional: true, ...overrides.location },
    });
  const fixedClock = (date) => () => new Date(date.getTime());

  it("shows only published, current Arizona listings even if a catalog source returns others", async () => {
    const catalog = {
      isDemo: false,
      now: fixedClock(DEMO_AS_OF),
      listPublished: async () => [
        record("Shown"),
        record("Unpublished", { version: { status: "UNPUBLISHED" } }),
        record("Draft", { version: { status: "DRAFT" } }),
        record("Nevada", { location: { state: "NV" } }),
        record("Overdue", { version: { lastValidConfirmationAt: new Date(DEMO_AS_OF.getTime() - 60 * DAY) } }),
      ],
      getProfile: async () => null,
    };
    const server = await startTestServer({ catalog });
    try {
      const { html } = await post(server, { place: "86442", radius: "50" });
      assert.deepEqual(cards(html), ["Shown"]);
      assert.doesNotMatch(html, /Fictional demonstration catalog/, "the demo notice belongs to the demo source only");
    } finally {
      await server.close();
    }
  });

  const decimal = (value) => ({ toString: () => value });
  const databaseRow = (confirmedAt) => ({
    id: "lv-db-1",
    status: "PUBLISHED",
    listingType: "PROVIDER_MANAGED",
    intakeStatus: "WAITLIST_ONLY",
    summary: null,
    recurringCostState: "CONFIRMED",
    recurringCostMinCents: 91000,
    recurringCostMaxCents: 91000,
    recurringBillingPeriod: "CALENDAR_MONTH",
    recurringCostBasis: "PER_PERSON",
    recurringCostNote: null,
    upfrontCostState: "UNKNOWN",
    upfrontCostCents: null,
    upfrontCostNote: null,
    lastValidConfirmationAt: confirmedAt,
    reviewedAt: confirmedAt,
    publishedAt: confirmedAt,
    programLocation: {
      id: "pl-db-1",
      program: { name: "Database Program", category: "SOBER_LIVING", organization: { publicName: "Database Org", legalName: "Database Org LLC", isFictional: true } },
      location: { city: "Fort Mohave", state: "AZ", postalCode: "86426", publicLatitude: decimal("34.980000"), publicLongitude: decimal("-114.585000"), coordinatePrecision: "GENERALIZED", isFictional: true },
    },
  });

  it("renders listings from the database catalog source and passes its clock to the query", async () => {
    const queries = [];
    const prisma = { listingVersion: { findMany: async (args) => (queries.push(args), [databaseRow(FIXTURE_CONFIRMED)]) } };
    const server = await startTestServer({ catalog: createDatabaseCatalog(async () => prisma, { clock: fixedClock(DEMO_AS_OF) }) });
    try {
      const { html } = await post(server, { place: "86442", radius: "10", maxWeekly: "210" });
      assert.deepEqual(cards(html), ["Database Program"]);
      assert.match(html, /About 8 miles from the ZIP 86442 reference point/);
      assert.match(html, /<strong>\$210 a week<\/strong>/);
      assert.match(html, /<dd>Waitlist only<\/dd>/);
      assert.equal(queries.at(-1).where.lastValidConfirmationAt.gt.getTime(), DEMO_AS_OF.getTime() - 60 * DAY);
    } finally {
      await server.close();
    }
  });

  it("still hides an expired database row at day 60 even if the query returned it", async () => {
    const prisma = { listingVersion: { findMany: async () => [databaseRow(FIXTURE_CONFIRMED)] } };
    for (const [now, expected] of [
      [new Date(FIXTURE_EXPIRY.getTime() - 1), ["Database Program"]],
      [FIXTURE_EXPIRY, []],
    ]) {
      const server = await startTestServer({ catalog: createDatabaseCatalog(async () => prisma, { clock: fixedClock(now) }) });
      try {
        const { html } = await get(server, "/search");
        assert.deepEqual(cards(html), expected, now.toISOString());
      } finally {
        await server.close();
      }
    }
  });

  it("shows the safe error page if the catalog cannot be read", async () => {
    const catalog = { isDemo: false, now: fixedClock(DEMO_AS_OF), listPublished: async () => { throw new Error("connection refused: postgresql://user:secret-value@db.invalid/app"); }, getProfile: async () => null };
    const server = await startTestServer({ catalog });
    try {
      const { res, html } = await post(server, { place: "86442" });
      assert.equal(res.status, 500);
      assert.match(html, /Something went wrong/);
      assert.ok(!html.includes("secret-value"));
    } finally {
      await server.close();
    }
  });
});
