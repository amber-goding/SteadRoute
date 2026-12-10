// HTTP behaviour of program profiles and sorting: View program from each
// result as a POST carrying the applied search, one profile per
// program-location with the seven sections and section links, Back to
// results restoring filters and sort, criteria kept out of every URL, the
// search visibility rule (publication, Arizona, exact day 60) on direct
// profile requests through both catalog sources, protected excerpts and
// confidential locations, plain-text external references, and the explicit
// sort choices with Apply, Cancel, validation and broadening.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { startTestServer } from "./helpers.js";
import { createDemoCatalog, DEMO_AS_OF, publishedProfilesFrom } from "../src/catalog/demo-catalog.js";
import { createDatabaseCatalog, profileFromDatabaseRow } from "../src/catalog/database-catalog.js";

const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const EXPIRY = new Date(CONFIRMED.getTime() + 60 * DAY);
const pl = data.ids.programLocations;

const cards = (html) => [...html.matchAll(/class="result-card__title"[^>]*>([^<]+)</g)].map((m) => m[1]);
const appliedItems = (html) => [...html.matchAll(/class="applied-summary__item">([^<]+)</g)].map((m) => m[1]);
const inputValue = (html, id) => new RegExp(`id="${id}"[^>]*value="([^"]*)"`).exec(html)?.[1];
const unescape = (value) => value?.replaceAll("&amp;", "&");
const sortSelect = (html) => /<select class="select" id="sort"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1] ?? "";
const sortOptions = (html) => [...sortSelect(html).matchAll(/<option value="([^"]*)"([^>]*)>([^<]+)<\/option>/g)].map((m) => ({ value: m[1], selected: /\bselected\b/.test(m[2]), label: m[3], attributes: m[2] }));
const selectedSort = (html) => sortOptions(html).find((o) => o.selected)?.value ?? sortOptions(html)[0]?.value;
const viewForms = (html) =>
  [...html.matchAll(/<form class="result-card__actions" action="([^"]+)" method="post">([\s\S]*?)<\/form>/g)].map((m) => ({
    action: m[1],
    applied: unescape(/name="applied" value="([^"]*)"/.exec(m[2])?.[1]),
    label: /<button[^>]*>([\s\S]*?)<\/button>/.exec(m[2])?.[1].replace(/<[^>]+>/g, ""),
  }));
const backForm = (html) => {
  const m = /<div class="profile-back">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
  const form = /<form action="([^"]+)" method="post">([\s\S]*?)<\/form>/.exec(m);
  return form ? { action: form[1], applied: unescape(/name="applied" value="([^"]*)"/.exec(form[2])?.[1]), button: /<button[^>]*name="intent" value="back">([^<]+)</.exec(form[2])?.[1] } : null;
};
const sectionLinks = (html) => [...html.matchAll(/<a class="section-nav__link" href="#([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
const sectionHeadings = (html) => [...html.matchAll(/<h2 id="([^"]+)" tabindex="-1">([^<]+)<\/h2>/g)].map((m) => [m[1], m[2]]);
const factRow = (html, label) => new RegExp(`<dt>${label}</dt>\\s*<dd[^>]*>([\\s\\S]*?)</dd>`).exec(html)?.[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").trim();
// Any href, action or src carrying a query string would put state in a URL.
const urlsWithQueries = (html) => [...html.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]);
const externalLinks = (html) => [...html.matchAll(/<a\b[^>]*href="((?:https?:)?\/\/[^"]*)"/g)].map((m) => m[1]);

function assertNoCriteriaInUrls(html) {
  assert.deepEqual(urlsWithQueries(html), [], "no link, form action or script URL carries a query string");
  assert.doesNotMatch(html, /(?:href|action|src)="[^"]*(place|radius|maxWeekly|unknownCost|applied|sort)=/);
}

async function post(server, path, fields) {
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
  return { res, html: await res.text() };
}
async function get(server, path) {
  const res = await fetch(`${server.baseUrl}${path}`, { redirect: "manual" });
  return { res, html: await res.text() };
}

describe("program profiles", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("gives every result a View program POST form that carries the applied search, sort included", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "25", maxWeekly: "300", unknownCost: "1", sort: "cost" });
    assert.deepEqual(cards(html), ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
    const forms = viewForms(html);
    assert.deepEqual(forms.map((f) => f.action), [pl.riverbend, pl.canyon, pl.desert, pl.mesa].map((id) => `/programs/${id}`));
    for (const form of forms) assert.equal(form.applied, "place=86442&radius=25&maxWeekly=300&unknownCost=1&sort=cost");
    assert.deepEqual(forms.map((f) => f.label), ["View program: Riverbend Transition House", "View program: Canyon Path Residence", "View program: Desert Crossing Living", "View program: Mesa Grove House"], "each button names its program for assistive technology");
    assertNoCriteriaInUrls(html);
  });

  it("opens one profile per program-location with the seven sections, section links and a Back to results form", async () => {
    const applied = "place=86442&radius=25&maxWeekly=300&unknownCost=1&sort=cost";
    const { res, html } = await post(server, `/programs/${pl.desert}`, { applied });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(html, /<title>Desert Crossing Living: Program profile · SteadRoute<\/title>/);
    assert.match(html, /<h1>Desert Crossing Living<\/h1>/);
    assert.match(html, /Fort Mohave, AZ · Provider-managed/);
    assert.match(html, /Intake: Waitlist only · Fictional demonstration program/);
    const expected = [["overview", "Overview"], ["eligibility", "Eligibility"], ["costs", "Costs"], ["daily-rules", "Daily rules"], ["services", "Services and accessibility"], ["questions", "Questions and applications"], ["sources", "Sources and reporting"]];
    assert.deepEqual(sectionLinks(html), expected, "section links in wireframe order");
    assert.deepEqual(sectionHeadings(html), expected, "each link targets its focusable section heading");
    assert.match(html, /<nav class="section-nav" aria-label="Program sections">/);
    assert.deepEqual(backForm(html), { action: `/search#result-${pl.desert}`, applied, button: "Back to results" });
    assertNoCriteriaInUrls(html);
  });

  it("shows reviewed facts, explicit unknowns, costs, listing type, intake, review date and this version's evidence", async () => {
    const { html } = await get(server, `/programs/${pl.desert}`);
    assert.equal(factRow(html, "Reentry acceptance"), "Accepts people returning from incarceration");
    assert.equal(factRow(html, "Additional criteria"), "Not yet confirmed");
    assert.equal(factRow(html, "Mandatory recurring cost"), "$210 a week Per person, billed $910 per calendar month (× 12 ÷ 52 for a weekly amount)");
    assert.equal(factRow(html, "Upfront charges"), "Deposit amount not yet confirmed");
    assert.equal(factRow(html, "Housing-cost assistance"), "Not yet confirmed");
    assert.equal(factRow(html, "Employment"), "Work may begin immediately. Overnight shifts require staff approval. Depends on conditions");
    assert.equal(factRow(html, "Family housing"), "Not yet confirmed");
    assert.equal(factRow(html, "Phone use"), "Not yet confirmed");
    assert.equal(factRow(html, "Accessibility features"), "Ground-floor room confirmed. Other access features are not confirmed.");
    assert.equal(factRow(html, "Intake status"), "Waitlist only");
    assert.match(factRow(html, "Listing type"), /^Provider-managed A participating provider maintains these details/);
    // The recorded review (Nov 5) and the later provider confirmation that
    // keeps the listing fresh (Nov 19) are separate rows.
    assert.equal(factRow(html, "Review date"), "Reviewed Nov 5, 2026");
    assert.equal(factRow(html, "Last confirmed"), "Nov 19, 2026, by the provider A listing stays in search for 60 days after its last valid confirmation unless it is confirmed again.");
    assert.match(html, /Source evidence for this version \(1 record\)/);
    assert.equal(factRow(html, "Reviewed value"), "$910 per calendar month");
    assert.equal(factRow(html, "Questions"), "Not available. This program doesn't take questions through SteadRoute right now.");
    assert.equal(factRow(html, "Applications"), "Not available. This program doesn't take applications through SteadRoute right now. The program reports waitlist only, not open intake.");
    assert.match(html, /Reporting does not depend on whether this program takes questions or applications\./);
    assert.doesNotMatch(html, /<button[^>]*disabled/, "no inert controls for workflows that are not built");

    const research = await get(server, `/programs/${pl.riverbend}`);
    assert.match(factRow(research.html, "Listing type"), /That does not mean the program verified them, agreed to participate or accepts contact through SteadRoute\./);
    assert.equal(factRow(research.html, "Review date"), "Reviewed Nov 19, 2026");
    assert.match(factRow(research.html, "Last confirmed"), /^Nov 19, 2026, by a SteadRoute review of its sources/);
    assert.equal(factRow(research.html, "Applications"), "Not available. This is a reviewed research listing. The program doesn't take questions or applications through SteadRoute.");
    assert.match(research.html, /Reporting does not depend on whether this program takes questions or applications\./, "reporting is explained for a listing without questions too");
  });

  it("keeps external references as plain text and internal excerpts and confidential locations out of the page", async () => {
    const canyon = await get(server, `/programs/${pl.canyon}`);
    assert.equal(factRow(canyon.html, "Program website"), "https://canyon-path.fictional-demo.example");
    assert.match(canyon.html, /<span class="reference-text">https:\/\/canyon-path\.fictional-demo\.example<\/span>/);
    for (const id of Object.values(pl)) {
      const { html } = await get(server, `/programs/${id}`);
      assert.deepEqual(externalLinks(html), [], `${id}: no clickable external reference`);
      assert.doesNotMatch(html, /weekly program fee of \$150 per resident/, "Riverbend's internal excerpt never appears");
      const secret = data.locationConfidentialDetails[0];
      for (const forbidden of [secret.addressLine, secret.latitude, secret.longitude]) assert.ok(!html.includes(forbidden), `${id}: ${forbidden}`);
    }
    const riverbend = await get(server, `/programs/${pl.riverbend}`);
    assert.match(riverbend.html, /<span class="reference-text">https:\/\/riverbend\.fictional-demo\.example\/rates<\/span>/);
    const mesa = await get(server, `/programs/${pl.mesa}`);
    assert.match(mesa.html, /<blockquote class="evidence__excerpt">Fictional excerpt: transitional residence offering employment referrals\.<\/blockquote>/, "a reviewer-approved excerpt is shown");
  });

  it("returns to the same results with filters and sort restored, without criteria in any URL", async () => {
    const applied = "place=86442&radius=25&maxWeekly=300&unknownCost=1&sort=cost";
    const profile = await post(server, `/programs/${pl.desert}`, { applied });
    const back = backForm(profile.html);
    const { res, html } = await post(server, back.action.split("#")[0], { applied: back.applied, intent: "back" });
    assert.equal(res.status, 200);
    assert.deepEqual(cards(html), ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
    assert.deepEqual(appliedItems(html), ["Within 25 miles of ZIP 86442", "Up to $300 a week", "Unconfirmed weekly costs included", "Sort: Weekly cost (low to high)"]);
    assert.equal(inputValue(html, "place"), "86442");
    assert.equal(inputValue(html, "maxWeekly"), "300");
    assert.match(html, /id="unknownCost"[^>]*checked/);
    assert.equal(selectedSort(html), "cost");
    assert.equal(unescape(/name="applied" value="([^"]*)"/.exec(html)?.[1]), applied);
    assert.match(html, new RegExp(`<h3 class="result-card__title" id="result-${pl.desert}" tabindex="-1">`), "the fragment target exists for focus to return to");
    assertNoCriteriaInUrls(html);

    // An all-of-Arizona search by most recent review comes back the same way.
    const browse = await post(server, `/programs/${pl.mesa}`, { applied: "sort=reviewed" });
    const restored = await post(server, "/search", { applied: backForm(browse.html).applied, intent: "back" });
    assert.deepEqual(appliedItems(restored.html), ["All of Arizona (no city or ZIP)", "Any weekly cost", "Sort: Most recently reviewed"]);
    assert.equal(cards(restored.html).length, 4);
  });

  it("opens a profile directly without results to return to, and treats a tampered applied search the same way", async () => {
    const direct = await get(server, `/programs/${pl.canyon}`);
    assert.equal(direct.res.status, 200);
    assert.equal(direct.res.headers.get("cache-control"), "no-store");
    assert.equal(backForm(direct.html), null);
    assert.match(direct.html, /<a class="button button--secondary" href="\/search">Browse all programs<\/a>/);
    assert.match(direct.html, /Accepting applications does not mean a bed is available\./);
    for (const applied of ["place=Atlantis", "sort=nearest", `place=86442&x=${"y".repeat(2300)}`]) {
      const tampered = await post(server, `/programs/${pl.canyon}`, { applied });
      assert.equal(tampered.res.status, 200);
      assert.equal(backForm(tampered.html), null, applied);
    }
    const noApplied = await post(server, `/programs/${pl.canyon}`, {});
    assert.equal(backForm(noApplied.html), null);
    const browseAll = await post(server, `/programs/${pl.canyon}`, { applied: "" });
    assert.equal(backForm(browseAll.html).applied, "", "an applied all-of-Arizona search is kept");
  });

  it("answers malformed, unknown and non-published program-locations with the same not-available page", async () => {
    const reference = await get(server, "/programs/5eed000c-0000-7000-8000-0000000000ff");
    assert.equal(reference.res.status, 404);
    assert.match(reference.html, /<h1>Program not available<\/h1>/);
    const superseded = data.listingVersions.find((v) => v.status === "SUPERSEDED");
    for (const path of ["/programs/not-a-program", `/programs/${pl.canyon.toUpperCase()}`, `/programs/${superseded.id}`, `/programs/${data.ids.locations.canyon}`]) {
      const { res, html } = await get(server, path);
      assert.equal(res.status, 404, path);
      assert.equal(html.replace(/<title>[^<]*<\/title>/, ""), reference.html.replace(/<title>[^<]*<\/title>/, ""), `${path}: indistinguishable from a program that does not exist`);
    }
    const fromResults = await post(server, "/programs/5eed000c-0000-7000-8000-0000000000ff", { applied: "place=86442&radius=10&sort=cost" });
    assert.equal(fromResults.res.status, 404);
    assert.match(fromResults.html, /<form action="\/search" method="post">\s*<input type="hidden" name="applied" value="place=86442&amp;radius=10&amp;sort=cost">\s*<button class="button button--secondary" type="submit" name="intent" value="back">Back to results<\/button>/);
    assert.equal((await get(server, "/programs")).res.status, 404);
  });
});

describe("day-60 visibility on direct profile requests", () => {
  async function withServer(catalog, fn) {
    const server = await startTestServer({ catalog });
    try {
      await fn(server);
    } finally {
      await server.close();
    }
  }

  it("serves provider and research profiles one millisecond before day 60 and refuses them at day 60 (demo source)", async () => {
    await withServer(createDemoCatalog({ asOf: new Date(EXPIRY.getTime() - 1) }), async (server) => {
      for (const id of Object.values(pl)) assert.equal((await get(server, `/programs/${id}`)).res.status, 200, id);
    });
    await withServer(createDemoCatalog({ asOf: EXPIRY }), async (server) => {
      for (const id of Object.values(pl)) {
        assert.equal((await get(server, `/programs/${id}`)).res.status, 404, `${id} by GET`);
        const fromResults = await post(server, `/programs/${id}`, { applied: "place=86442&radius=25" });
        assert.equal(fromResults.res.status, 404, `${id} from results`);
        assert.match(fromResults.html, /Program not available/);
      }
    });
  });

  it("refuses an expired profile from the database source even if its query returned the row", async () => {
    const demoProfiles = publishedProfilesFrom(data);
    const desert = demoProfiles.get(pl.desert);
    // A stand-in for a database row whose query ignored the cutoff.
    const row = {
      ...data.listingVersions.find((v) => v.id === desert.listing.listingVersionId),
      programLocation: {
        id: pl.desert,
        participationStatus: "PARTICIPATING",
        inquiriesEnabled: false,
        applicationsEnabled: false,
        program: { name: "Desert Crossing Living", category: "SOBER_LIVING", organization: { publicName: "Desert Crossing", legalName: "Desert Crossing Recovery Homes (fictional)", isFictional: true } },
        location: { city: "Fort Mohave", state: "AZ", postalCode: "86426", publicLatitude: "34.980000", publicLongitude: "-114.585000", coordinatePrecision: "GENERALIZED", isFictional: true },
      },
      publicWebsite: null,
      publicPhone: null,
      facts: data.listingFacts.filter((f) => f.listingVersionId === desert.listing.listingVersionId),
      sourceEvidence: [],
    };
    assert.equal(profileFromDatabaseRow(row).listing.programName, "Desert Crossing Living");
    const queries = [];
    const prisma = { listingVersion: { findFirst: async (args) => (queries.push(args), row) }, sourceEvidence: { findMany: async () => [] } };
    for (const [now, status] of [
      [new Date(EXPIRY.getTime() - 1), 200],
      [EXPIRY, 404],
    ]) {
      await withServer(createDatabaseCatalog(async () => prisma, { clock: () => new Date(now.getTime()) }), async (server) => {
        assert.equal((await get(server, `/programs/${pl.desert}`)).res.status, status, now.toISOString());
        assert.equal(queries.at(-1).where.lastValidConfirmationAt.gt.getTime(), now.getTime() - 60 * DAY, "the query asks for the cutoff too");
        assert.equal(queries.at(-1).where.programLocationId, pl.desert);
      });
    }
  });

  it("shows the safe error page if the profile cannot be read", async () => {
    const catalog = { isDemo: false, now: () => DEMO_AS_OF, listPublished: async () => [], getProfile: async () => { throw new Error("connection refused: postgresql://user:secret-value@db.invalid/app"); } };
    await withServer(catalog, async (server) => {
      const { res, html } = await get(server, `/programs/${pl.canyon}`);
      assert.equal(res.status, 500);
      assert.match(html, /Something went wrong/);
      assert.ok(!html.includes("secret-value"));
    });
  });
});

describe("sort choices on the results page", () => {
  let server;
  before(async () => {
    server = await startTestServer();
  });
  after(() => server.close());

  it("labels the automatic order, keeps explicit A to Z separate, and offers nearest first only with a destination", async () => {
    const near = await post(server, "/search", { place: "86442", radius: "10" });
    assert.deepEqual(sortOptions(near.html).map((o) => [o.value, o.label]), [["", "Nearest first (automatic)"], ["name", "Program name (A to Z)"], ["cost", "Weekly cost (low to high)"], ["reviewed", "Most recently reviewed"]]);
    assert.equal(selectedSort(near.html), "");
    assert.ok(appliedItems(near.html).includes("Sort: Nearest first (automatic)"));
    assert.match(near.html, /<label class="field__label" for="sort">Sort results by<\/label>/);
    assert.match(near.html, /id="sort-hint">Automatic order is nearest first with a city or ZIP code, and program name without one\. Choose Program name \(A to Z\) to keep alphabetical order when you add a city or ZIP code\.</);
    assert.match(sortOptions(near.html)[0].attributes, /data-automatic-with-destination="Nearest first \(automatic\)" data-automatic-without-destination="Program name, A to Z \(automatic\)"/);

    const browse = await get(server, "/search");
    const statewide = sortOptions(browse.html);
    assert.deepEqual(statewide.map((o) => [o.value, o.label]), [["", "Program name, A to Z (automatic)"], ["name", "Program name (A to Z)"], ["cost", "Weekly cost (low to high)"], ["reviewed", "Most recently reviewed"]], "the automatic order and explicit A to Z are different options");
    assert.ok(!statewide.some((o) => /Nearest/.test(o.label)), "no nearest option without a destination");
    assert.ok(appliedItems(browse.html).includes("Sort: Program name, A to Z (automatic)"));

    // Adding a destination with the automatic option selected sorts nearest first.
    const added = await post(server, "/search", { place: "86442", radius: "25", sort: "", applied: "" });
    assert.deepEqual(cards(added.html), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
    assert.ok(appliedItems(added.html).includes("Sort: Nearest first (automatic)"));
  });

  it("keeps an explicit A to Z choice made in the same Apply as a new ZIP, through a profile and back", async () => {
    // From statewide results, choose Program name (A to Z) and enter a ZIP, then apply once.
    const applied = await post(server, "/search", { place: "86442", radius: "25", sort: "name", applied: "" });
    const alphabetical = ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"];
    assert.deepEqual(cards(applied.html), alphabetical, "not nearest first");
    assert.ok(appliedItems(applied.html).includes("Sort: Program name (A to Z)"));
    assert.equal(selectedSort(applied.html), "name");
    const query = "place=86442&radius=25&sort=name";
    assert.equal(unescape(/name="applied" value="([^"]*)"/.exec(applied.html)?.[1]), query);

    const view = viewForms(applied.html).find((f) => f.action === `/programs/${pl.riverbend}`);
    assert.equal(view.applied, query);
    const profile = await post(server, view.action, { applied: view.applied });
    assert.equal(backForm(profile.html).applied, query);
    const back = await post(server, "/search", { applied: backForm(profile.html).applied, intent: "back" });
    assert.deepEqual(cards(back.html), alphabetical, "the same order after Back to results");
    assert.ok(appliedItems(back.html).includes("Sort: Program name (A to Z)"));
    assert.equal(selectedSort(back.html), "name");

    // Removing the destination keeps the explicit choice too.
    const statewide = await post(server, "/search", { place: "", radius: "25", sort: "name", applied: query });
    assert.ok(appliedItems(statewide.html).includes("Sort: Program name (A to Z)"));
    assert.equal(unescape(/name="applied" value="([^"]*)"/.exec(statewide.html)?.[1]), "sort=name");
  });

  it("applies each explicit order, with unknown costs and older reviews last and ties by name", async () => {
    const order = async (sort, extra = {}) => cards((await post(server, "/search", { place: "86442", radius: "25", sort, ...extra })).html);
    assert.deepEqual(await order("name"), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"]);
    assert.deepEqual(await order("cost"), ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Mesa's unknown cost sorts last");
    assert.deepEqual(
      await order("reviewed"),
      ["Canyon Path Residence", "Mesa Grove House", "Riverbend Transition House", "Desert Crossing Living"],
      "Desert Crossing was reviewed Nov 5, so it sorts last although its provider confirmation (Nov 19) matches the others; equal review dates fall back to program name",
    );
    assert.deepEqual(await order("cost", { maxWeekly: "200" }), ["Riverbend Transition House", "Canyon Path Residence"], "sorting never changes which programs match");
  });

  it("rejects an unknown sort like any invalid field, keeping the last applied results", async () => {
    const { html } = await post(server, "/search", { place: "86442", radius: "10", sort: "nearest", applied: "place=86442&radius=10&sort=cost" });
    assert.match(html, /<li><a href="#sort">Choose a sort order from the list\.<\/a><\/li>/);
    assert.match(html, /id="sort"[^>]*aria-describedby="sort-hint sort-error"[^>]*aria-invalid="true"/);
    assert.deepEqual(cards(html), ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living"], "the last applied (cost) results stay");
    assert.ok(appliedItems(html).includes("Sort: Weekly cost (low to high)"));
  });

  it("keeps a chosen sort through Cancel changes and every broadening choice", async () => {
    const cancelled = await post(server, "/search", { place: "Phoenix", sort: "name", intent: "cancel", applied: "place=86442&radius=25&sort=reviewed" });
    assert.equal(selectedSort(cancelled.html), "reviewed");
    assert.ok(appliedItems(cancelled.html).includes("Sort: Most recently reviewed"));

    const empty = await post(server, "/search", { place: "Phoenix", radius: "10", sort: "cost" });
    const forms = [...empty.html.matchAll(/<form class="broaden__form" action="\/search" method="post">([\s\S]*?)<\/form>/g)].map((m) => m[1]);
    assert.ok(forms.length >= 2);
    for (const form of forms) assert.match(form, /<input type="hidden" name="sort" value="cost">/);
    const allArizona = await post(server, "/search", { sort: "cost" });
    assert.deepEqual(cards(allArizona.html), ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
  });
});

describe("questions, applications and intake wording on the page", () => {
  // Canyon Path with its program-location settings and intake changed, so
  // every combination renders through the real profile page.
  function catalogWith({ inquiries = false, applications = false, intake = "ACCEPTING_APPLICATIONS" }) {
    const programLocations = data.programLocations.map((p) => (p.id === pl.canyon ? { ...p, inquiriesEnabled: inquiries, applicationsEnabled: applications } : p));
    const listingVersions = data.listingVersions.map((v) => (v.programLocationId === pl.canyon && v.status === "PUBLISHED" ? { ...v, intakeStatus: intake } : v));
    return createDemoCatalog({ data: { ...data, programLocations, listingVersions } });
  }
  async function canyonPage(settings) {
    const server = await startTestServer({ catalog: catalogWith(settings) });
    try {
      return (await get(server, `/programs/${pl.canyon}`)).html;
    } finally {
      await server.close();
    }
  }
  const headerIntake = (html) => /Intake: ([^·<]+?)(?: ·|<)/.exec(html)?.[1].trim();
  const REPORTING = /Reporting does not depend on whether this program takes questions or applications\./;

  it("states the application channel and the reported intake separately, never turning a waitlist or a closed intake into acceptance", async () => {
    const cases = [
      ["NOT_ACCEPTING", "Not accepting applications", "The program reports it is not accepting applications right now."],
      ["WAITLIST_ONLY", "Waitlist only", "The program reports waitlist only, not open intake."],
      ["UNKNOWN", "Not yet confirmed", "The program's intake status is not yet confirmed."],
      ["ACCEPTING_APPLICATIONS", "Accepting applications", "The program reports it is accepting applications. That does not mean a bed is available."],
    ];
    for (const [intake, label, sentence] of cases) {
      const html = await canyonPage({ applications: true, intake });
      assert.equal(headerIntake(html), label, `${intake}: header`);
      assert.equal(factRow(html, "Intake status"), label, `${intake}: overview`);
      const row = factRow(html, "Applications");
      assert.ok(row.startsWith(`This program takes applications through SteadRoute. ${sentence}`), `${intake}: ${row}`);
      assert.match(row, /To apply, your facility must allow applications and your COIII must turn them on for you\. This is separate from questions\./);
      if (intake !== "ACCEPTING_APPLICATIONS") {
        assert.doesNotMatch(row, /accepts applications|is accepting applications|can receive applications/, `${intake}: never described as accepting`);
        assert.doesNotMatch(html, /does not mean a bed is available/, `${intake}: the bed caveat belongs to accepting intake only`);
      }
      assert.match(html, REPORTING, `${intake}: reporting unchanged`);
    }
    // With the channel off, the same intake wording appears and no permission step does.
    const off = await canyonPage({ applications: false, intake: "NOT_ACCEPTING" });
    assert.equal(factRow(off, "Applications"), "Not available. This program doesn't take applications through SteadRoute right now. The program reports it is not accepting applications right now.");
    assert.doesNotMatch(off, /your COIII must turn them on/);
  });

  it("explains question and application permissions independently", async () => {
    const questionsOnly = await canyonPage({ inquiries: true, applications: false });
    assert.equal(factRow(questionsOnly, "Questions"), "This program takes questions through SteadRoute. To ask one, your facility must allow questions and your COIII must turn them on for you. This is separate from applications.");
    assert.match(factRow(questionsOnly, "Applications"), /^Not available\. This program doesn't take applications through SteadRoute right now\./);
    assert.doesNotMatch(factRow(questionsOnly, "Applications"), /COIII/);

    const applicationsOnly = await canyonPage({ inquiries: false, applications: true });
    assert.equal(factRow(applicationsOnly, "Questions"), "Not available. This program doesn't take questions through SteadRoute right now.");
    assert.match(factRow(applicationsOnly, "Applications"), /your COIII must turn them on for you\. This is separate from questions\.$/);

    for (const html of [questionsOnly, applicationsOnly, await canyonPage({})]) {
      assert.match(html, REPORTING, "reporting reads the same whichever channels are on");
      assert.match(html, /Starting an application isn&#39;t available in SteadRoute yet\./);
      // The in-memory demonstration composes no question drafts, so no question control appears.
      assert.doesNotMatch(html, /\/participant\/questions\//);
    }
  });
});
