import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import * as core from "../prisma/seed-data.js";
import * as showcase from "../prisma/seed-data-showcase.js";
import { extended } from "../prisma/seed-data-extended.js";
import { applyFixtures } from "../prisma/seed-apply.js";
import { applyMigrations } from "../scripts/lib/migrations.js";
import { createPgliteDatabase } from "../scripts/lib/professional-demo.js";
import { initializeHostedDemo, InitializationRefused } from "../scripts/lib/hosted-init.js";
import { addDemoListings, additionalListingFixtures, runAddListings } from "../scripts/lib/hosted-listings.js";
import { createDemoCatalog } from "../src/catalog/demo-catalog.js";
import { DEMO_REFERENCE_POINTS } from "../src/catalog/reference-points.js";
import { recurringCostSummary } from "../src/catalog/costs.js";
import { startTestServer } from "./helpers.js";
import { recordMigrationHistory } from "./hosted-fixture.js";

const TABLES = ["organizations", "programs", "locations", "programLocations", "listingVersions", "sourceEvidence", "listingFacts", "listingWaitPeriods", "listingFamilyFacts", "listingEmploymentFacts", "listingTransportFacts", "listingAccessibilityFacts", "listingAidFacts", "listingReentryFacts"];
const cities = new Set(DEMO_REFERENCE_POINTS.filter((p) => p.kind === "city").map((p) => p.name));

describe("the additional fictional listings: the data", () => {
  it("adds transitional housing and sober living in many Arizona cities, all clearly fictional", () => {
    assert.ok(showcase.programs.length >= 16, `${showcase.programs.length} additional programs`);
    const categories = new Set(showcase.programs.map((p) => p.category));
    assert.deepEqual([...categories].sort(), ["SOBER_LIVING", "TRANSITIONAL_HOUSING"]);
    for (const l of showcase.locations) {
      assert.equal(l.isFictional, true);
      assert.ok(cities.has(l.city), `${l.city} has a search reference point`);
    }
    for (const o of showcase.organizations) assert.ok(o.isFictional && o.legalName.endsWith("(fictional)"), o.legalName);
    assert.ok(new Set(showcase.locations.map((l) => l.city)).size >= 8);
  });

  it("never reuses an id or a program name from the core seed or another new record", () => {
    for (const table of TABLES) {
      const ids = [...core[table], ...showcase[table]].map((row) => row.id);
      assert.equal(new Set(ids).size, ids.length, `${table} ids are unique`);
      assert.equal(extended[table].length, core[table].length + showcase[table].length);
    }
    const names = extended.programs.map((p) => p.name);
    assert.equal(new Set(names).size, names.length);
    // The core fixtures the rest of the suite is written against are untouched.
    assert.equal(core.programs.length, 4);
  });

  it("leaves only a few things unknown, and never turns an unknown into a number", () => {
    const versions = showcase.listingVersions;
    for (const v of versions) {
      const cost = recurringCostSummary({ state: v.recurringCostState, minCents: v.recurringCostMinCents, maxCents: v.recurringCostMaxCents, billingPeriod: v.recurringBillingPeriod, basis: v.recurringCostBasis });
      assert.equal(cost.status, "confirmed", `${v.id} has a confirmed recurring cost`);
      assert.equal(v.listingType, "RESEARCH");
    }
    const unknownIntake = versions.filter((v) => v.intakeStatus === "UNKNOWN").length;
    const unknownUpfront = versions.filter((v) => v.upfrontCostState === "UNKNOWN").length;
    assert.ok(unknownIntake <= 2 && unknownUpfront <= 3, `${unknownIntake} unknown intakes and ${unknownUpfront} unknown upfront costs of ${versions.length}`);
    // An unknown upfront cost carries no amount.
    for (const v of versions.filter((x) => x.upfrontCostState === "UNKNOWN")) assert.equal(v.upfrontCostCents, undefined);
    // Typed facts: every stated wait is a confirmed number of days.
    for (const w of showcase.listingWaitPeriods) assert.ok(w.state === "CONFIRMED" && Number.isInteger(w.days) && w.days >= 0);
    const share = showcase.listingFacts.filter((f) => f.state === "UNKNOWN").length / showcase.listingFacts.length;
    assert.ok(share < 0.05, `${(share * 100).toFixed(1)}% of reviewed facts are unknown`);
  });

  it("gives every listing a typed reentry acceptance, evidence for its cost and intake, and research-only participation", () => {
    for (const pl of showcase.programLocations) {
      assert.equal(pl.participationStatus, "RESEARCH_ONLY");
      assert.equal(pl.inquiriesEnabled, false);
      assert.equal(pl.applicationsEnabled, false);
    }
    for (const v of showcase.listingVersions) {
      assert.equal(showcase.listingReentryFacts.filter((r) => r.listingVersionId === v.id && r.acceptance === "ACCEPTS").length, 1, "one reentry acceptance");
      const evidence = showcase.sourceEvidence.filter((e) => e.listingVersionId === v.id).map((e) => e.fieldKey).sort();
      assert.deepEqual(evidence, ["intakeStatus", "recurringCost"]);
      // The reviewed work statement agrees with the typed work wait it is generated from.
      const wait = showcase.listingWaitPeriods.find((w) => w.listingVersionId === v.id && w.activity === "WORK_START");
      const statement = showcase.listingFacts.find((f) => f.listingVersionId === v.id && f.factKey === "EMPLOYMENT").statement;
      assert.equal(statement, wait.days === 0 ? "Work may begin immediately" : `Work may begin after ${wait.days} days`);
    }
    // Excerpts stay internal: none is marked displayable.
    assert.ok(showcase.sourceEvidence.every((e) => e.excerptDisplayable !== true));
  });
});

describe("the additional fictional listings: search and comparison through the demonstration catalog", () => {
  let server;
  before(async () => { server = await startTestServer({ catalog: createDemoCatalog({ data: extended }) }); });
  after(async () => { await server.close(); });

  const post = async (body) => {
    const res = await fetch(`${server.baseUrl}/search`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    return res.text();
  };
  const titles = (html) => [...html.matchAll(/class="result-card__title"[^>]*>([^<]+)</g)].map((m) => m[1]);

  it("lists the whole directory when browsing, mixing both kinds of housing", async () => {
    const res = await fetch(`${server.baseUrl}/search`);
    const html = await res.text();
    const found = titles(html);
    const images = [...html.matchAll(/src="(\/assets\/images\/homes\/\d+\.jpg)"/g)].map(match => match[1]);
    assert.equal(images.length, found.length);
    assert.equal(new Set(images).size, found.length, "each directory listing has its own home");
    for (const image of images) {
      const asset = await fetch(server.baseUrl + image);
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get("content-type"), "image/jpeg");
      await asset.arrayBuffer();
    }
    assert.equal(found.length, extended.programs.length);
    assert.ok(found.length >= 20, `${found.length} programs`);
    assert.ok(found.includes("Silver Creek Transition Home") && found.includes("Canyon Path Residence"));
  });

  it("finds several confirmed programs near Bullhead City within a budget, and still excludes unconfirmed costs", async () => {
    const html = await post({ place: "86442", radius: "25", maxWeekly: "160" });
    const found = titles(html);
    assert.ok(found.length >= 6, `${found.length} programs near 86442 at $160 a week or less`);
    assert.ok(found.includes("Silver Creek Transition Home"));
    assert.ok(!found.includes("Mesa Grove House"), "a program with an unknown cost is not a confirmed match");
    assert.ok(!found.includes("Palo Verde Transition Residence"), "a distant program is outside the radius");
  });

  it("finds programs by city for the other Arizona cities", async () => {
    for (const [place, expected] of [["Kingman", "Copper Hills Transition House"], ["Flagstaff", "Pine Trail Transition House"], ["Tucson", "Ironwood Transition House"], ["Phoenix", "Palo Verde Transition Residence"]]) {
      const html = await post({ place, radius: "10", maxWeekly: "" });
      assert.ok(titles(html).includes(expected), `${place} lists ${expected}`);
    }
  });

  it("shows a fully stated profile with its facts and the review provenance", async () => {
    const id = showcase.showcaseIds.programLocations.mohaveBridge;
    const res = await fetch(`${server.baseUrl}/programs/${id}`);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, /Mohave Bridge House/);
    assert.match(html, /a SteadRoute review of its sources/);
    assert.match(html, /Work may begin immediately/);
    assert.match(html, /Rides to work for an additional charge/);
  });
});

describe("adding the additional listings to a hosted fictional baseline", () => {
  const RUN_AT = "2027-03-10T15:30:00.000Z";
  async function baseline(t) {
    const store = await createPgliteDatabase();
    t.after(store.close);
    await applyMigrations(store.exec);
    await recordMigrationHistory(store.db);
    const clock = () => new Date(RUN_AT);
    await initializeHostedDemo({ db: store.db, clock, readAdminPassword: async () => "fictional listings passphrase" });
    return { db: store.db, clock };
  }

  it("inserts the new listings once, dated with the baseline, and leaves a second run with nothing to write", async (t) => {
    const { db, clock } = await baseline(t);
    const before = await db.listingVersion.count();
    const report = await addDemoListings({ db, clock });
    assert.equal(report.status, "added");
    assert.equal(await db.listingVersion.count(), before + showcase.listingVersions.length);
    // Dates move with the baseline: the core listings were confirmed March 7, 2027 in this run, and so were these.
    const one = await db.listingVersion.findUnique({ where: { id: showcase.showcaseIds.listingVersions.silverCreek } });
    assert.equal(one.lastValidConfirmationAt.toISOString(), "2027-03-07T17:00:00.000Z");
    assert.equal(one.listingType, "RESEARCH");
    const again = await addDemoListings({ db, clock });
    assert.deepEqual([again.status, again.written], ["present", false]);
    assert.equal(await db.listingVersion.count(), before + showcase.listingVersions.length);
  });

  it("writes nothing with --check, and refuses a database that is not an initialized hosted baseline", async (t) => {
    const { db, clock } = await baseline(t);
    const before = await db.listingVersion.count();
    assert.equal((await addDemoListings({ db, clock, check: true })).status, "ready");
    assert.equal(await db.listingVersion.count(), before);

    const store = await createPgliteDatabase();
    t.after(store.close);
    await applyMigrations(store.exec);
    await recordMigrationHistory(store.db);
    await assert.rejects(addDemoListings({ db: store.db, clock }), InitializationRefused);
    assert.equal(await store.db.listingVersion.count(), 0);
  });

  it("refuses to add listings to a baseline that is already past day 60, and to a partly present set", async (t) => {
    const { db, clock } = await baseline(t);
    const late = () => new Date("2027-06-01T15:30:00.000Z");
    await assert.rejects(addDemoListings({ db, clock: late }), /day 60/);
    // One of the new records already present: the set is partial, so nothing is written.
    const data = additionalListingFixtures(108);
    await db.$transaction((tx) => applyFixtures(tx, { ...data, ...Object.fromEntries(TABLES.map((table) => [table, []])), organizations: [data.organizations[0]] }));
    await assert.rejects(addDemoListings({ db, clock }), /already present/);
  });

  it("refuses a command without the hosted profile or a matching target, before connecting", async () => {
    let connected = false;
    const out = { write() {} };
    const run = (env, argv) => runAddListings({ argv, env, stdout: out, stderr: out, connect: async () => { connected = true; } });
    assert.equal(await run({ DATABASE_URL: "postgresql://u:p@db.example.invalid:5432/demo?sslmode=verify-full" }, ["--target", "demo"]), 2);
    assert.equal(await run({ DEPLOYMENT_PROFILE: "hosted-fictional-demo", DATABASE_URL: "postgresql://u:p@db.example.invalid:5432/demo?sslmode=verify-full" }, ["--target", "other"]), 2);
    assert.equal(await run({ DEPLOYMENT_PROFILE: "hosted-fictional-demo", DATABASE_URL: "postgresql://u:p@db.example.invalid:5432/demo?sslmode=verify-full" }, []), 2);
    assert.equal(connected, false);
  });
});
