// Program profiles (PRD section 10): one profile per program-location from
// its published version only, explicit unknowns, protected excerpts and
// confidential locations, the search visibility rule (publication, Arizona,
// exact day 60) on direct requests, the database query's shape, and accurate
// wording for questions, applications and reporting. Every lookup runs with
// an explicit, controlled clock.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { createDatabaseCatalog, PROFILE_SELECT, PUBLIC_EVIDENCE_SELECT, publishedListingWhere, profileFromDatabaseRow } from "../src/catalog/database-catalog.js";
import { findVisibleProfile, interactionAvailability, isProgramLocationId, toProfileRecord, FACT_TOPICS, PROFILE_SECTIONS, factKeysFor, INTAKE_SENTENCES } from "../src/catalog/profile.js";
import { recurringCostSummary } from "../src/catalog/costs.js";
import * as fmt from "../src/catalog/format.js";

const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const EXPIRY = new Date(CONFIRMED.getTime() + 60 * DAY);
const NOW = DEMO_AS_OF;
const pl = data.ids.programLocations;
const versionOf = (programLocationId) => data.listingVersions.find((v) => v.programLocationId === programLocationId && v.status === "PUBLISHED");
const demo = createDemoCatalog();

// A copy of the fixtures with extra rows, for cases the seed does not hold.
function fixturesWith(extra = {}) {
  const copy = { ...data };
  for (const [key, rows] of Object.entries(extra)) copy[key] = [...(data[key] ?? []), ...rows];
  return copy;
}

describe("program profile records", () => {
  it("builds one profile per program-location from its published version, with only that version's facts and evidence", async () => {
    const canyonV1 = data.listingVersions.find((v) => v.programLocationId === pl.canyon && v.status === "SUPERSEDED");
    // Rows attached to the superseded version must never appear with the current one.
    const catalog = createDemoCatalog({
      data: fixturesWith({
        listingFacts: [{ id: "f-old", listingVersionId: canyonV1.id, factKey: "PHONE_USE", state: "CONFIRMED", statement: "Old phone rule from the superseded version" }],
        sourceEvidence: [{ id: "e-old", listingVersionId: canyonV1.id, fieldKey: "recurringCost", sourceType: "PROVIDER_CONFIRMATION", confirmedAt: CONFIRMED, reviewedValue: { amountCents: 16500, billingPeriod: "WEEKLY" } }],
      }),
    });
    const canyon = await catalog.getProfile(pl.canyon);
    assert.equal(canyon.listing.listingVersionId, versionOf(pl.canyon).id);
    assert.equal(canyon.listing.recurringCost.maxCents, 17500, "the published $175 version, not the superseded $165 one");
    assert.equal(canyon.facts.PHONE_USE.state, "UNKNOWN");
    assert.deepEqual(canyon.evidence.map((e) => e.id), [data.sourceEvidence[0].id]);
    assert.deepEqual(canyon.facts.EMPLOYMENT, { state: "CONFIRMED", statement: "Work may begin immediately" });
    assert.deepEqual(canyon.facts.TRANSPORTATION, { state: "CONDITIONAL", statement: "Rides to appointments by arrangement with staff" });
    assert.equal(canyon.externalReferences.website, "https://canyon-path.fictional-demo.example");
    assert.deepEqual(canyon.participation, { status: "PARTICIPATING", inquiriesEnabled: true, applicationsEnabled: false });
    for (const id of Object.values(pl)) assert.equal((await demo.getProfile(id)).listing.programLocationId, id);
  });

  it("shows every topic, with missing or unusable facts as unknown rather than a value", async () => {
    const mesa = await demo.getProfile(pl.mesa);
    assert.deepEqual(Object.keys(mesa.facts), Object.keys(FACT_TOPICS), "every topic is present");
    const stated = Object.entries(mesa.facts).filter(([, f]) => f.state !== "UNKNOWN").map(([key]) => key);
    assert.deepEqual(stated, ["REENTRY_ACCEPTANCE", "SERVICES"]);
    for (const [key, f] of Object.entries(mesa.facts)) if (f.state === "UNKNOWN") assert.equal(f.statement, null, key);
    assert.equal(fmt.fact(mesa.facts.PHONE_USE), "Not yet confirmed");
    assert.equal(recurringCostSummary(mesa.listing.recurringCost).status, "unknown", "an unknown cost stays unknown");

    // Explicit UNKNOWN rows and missing rows read the same; a stated fact
    // without usable wording, or an unrecognized topic, is never shown.
    const record = toProfileRecord({
      version: { ...versionOf(pl.mesa) },
      programLocation: data.programLocations.find((p) => p.id === pl.mesa),
      program: data.programs.find((p) => p.id === data.ids.programs.mesa),
      organization: data.organizations.find((o) => o.id === data.ids.organizations.mesa),
      location: data.locations.find((l) => l.id === data.ids.locations.mesa),
      facts: [
        { factKey: "EMPLOYMENT", state: "CONFIRMED", statement: "   " },
        { factKey: "VISITORS", state: "UNKNOWN", statement: "Visits allowed" },
        { factKey: "PETS", state: "CONFIRMED", statement: "Pets allowed" },
        { factKey: "SERVICES", state: "CONDITIONAL", statement: "  Referrals on request  " },
      ],
    });
    assert.equal(record.facts.EMPLOYMENT.state, "UNKNOWN");
    assert.equal(record.facts.VISITORS.statement, null);
    assert.ok(!("PETS" in record.facts));
    assert.deepEqual(record.facts.SERVICES, { state: "CONDITIONAL", statement: "Referrals on request" });
  });

  it("covers the seven wireframe sections, with every fact topic in exactly one section", () => {
    assert.deepEqual(PROFILE_SECTIONS.map((s) => s.title), ["Overview", "Eligibility", "Costs", "Daily rules", "Services and accessibility", "Questions and applications", "Sources and reporting"]);
    const grouped = ["eligibility", "costs", "daily-rules", "services"].flatMap(factKeysFor);
    assert.deepEqual([...grouped].sort(), Object.keys(FACT_TOPICS).sort());
    for (const f of data.listingFacts) assert.ok(f.factKey in FACT_TOPICS, `fixture fact ${f.id} uses a known topic`);
  });

  it("keeps internal excerpts, original values and non-public source addresses out of profiles", async () => {
    const riverbend = await demo.getProfile(pl.riverbend);
    const hiddenExcerpt = data.sourceEvidence.find((e) => e.listingVersionId === versionOf(pl.riverbend).id && e.excerpt).excerpt;
    assert.ok(!JSON.stringify(riverbend).includes(hiddenExcerpt), "a non-displayable excerpt never enters the record");
    assert.ok(riverbend.evidence.every((e) => e.excerpt === null && !("originalValue" in e)));
    assert.equal(riverbend.evidence[0].sourceUrl, "https://riverbend.fictional-demo.example/rates", "public webpage addresses are kept (shown as text)");

    const mesa = await demo.getProfile(pl.mesa);
    assert.equal(mesa.evidence[0].excerpt, "Fictional excerpt: transitional residence offering employment referrals.", "a reviewer-approved excerpt is shown");

    const catalog = createDemoCatalog({
      data: fixturesWith({
        sourceEvidence: [{ id: "e-contact", listingVersionId: versionOf(pl.canyon).id, fieldKey: "intakeStatus", sourceType: "REVIEWER_CONTACT", sourceUrl: "https://internal.fictional-demo.example/case/7", excerpt: "Fictional internal note from a reviewer call", excerptDisplayable: false, confirmedAt: CONFIRMED }],
      }),
    });
    const contact = (await catalog.getProfile(pl.canyon)).evidence.find((e) => e.id === "e-contact");
    assert.equal(contact.sourceUrl, null, "only public webpages and documents show an address");
    assert.equal(contact.excerpt, null);
  });

  it("never loads confidential location details", async () => {
    const desert = await demo.getProfile(pl.desert);
    const text = JSON.stringify(desert);
    const secret = data.locationConfidentialDetails[0];
    for (const forbidden of [secret.addressLine, secret.latitude, secret.longitude, "confidential"]) assert.ok(!text.includes(forbidden), forbidden);
    assert.equal(desert.listing.latitude, 34.98, "public generalized coordinates only");
    const select = JSON.stringify(PROFILE_SELECT);
    for (const forbidden of ["confidential", "addressLine", "publicAddress", "excerpt\"", "originalValue", "recordedBy"]) assert.ok(!select.includes(forbidden), `profile select excludes ${forbidden}`);
    assert.ok(!("excerpt" in PUBLIC_EVIDENCE_SELECT));
  });
});

describe("direct profile requests use the search visibility rule", () => {
  it("shows provider and research profiles until exactly day 60, then answers as if they did not exist", async () => {
    for (const id of Object.values(pl)) {
      assert.ok(await findVisibleProfile(createDemoCatalog({ asOf: new Date(EXPIRY.getTime() - 1) }), id, { now: new Date(EXPIRY.getTime() - 1) }), `${id} one millisecond before day 60`);
      assert.equal(await findVisibleProfile(createDemoCatalog({ asOf: EXPIRY }), id, { now: EXPIRY }), null, `${id} at day 60`);
    }
  });

  it("never shows draft-only, superseded-only, unpublished or non-Arizona program-locations", async () => {
    const reviewer = data.ids.accounts.reviewer;
    const ids = { draft: "aaaaaaaa-0000-4000-8000-000000000001", superseded: "aaaaaaaa-0000-4000-8000-000000000002", unpublished: "aaaaaaaa-0000-4000-8000-000000000003", nevada: "aaaaaaaa-0000-4000-8000-000000000004" };
    const version = (n, programLocationId, status, extra = {}) => ({ id: `bbbbbbbb-0000-4000-8000-00000000000${n}`, programLocationId, versionNumber: 1, listingType: "RESEARCH", status, reviewedById: reviewer, reviewedAt: CONFIRMED, publishedById: reviewer, publishedAt: CONFIRMED, lastValidConfirmationAt: CONFIRMED, ...extra });
    const catalog = createDemoCatalog({
      data: fixturesWith({
        locations: [{ id: "cccccccc-0000-4000-8000-000000000001", city: "Laughlin", state: "NV", publicLatitude: "35.167800", publicLongitude: "-114.573000", coordinatePrecision: "GENERALIZED", isFictional: true }],
        programLocations: [
          { id: ids.draft, programId: data.ids.programs.mesa, locationId: data.ids.locations.canyon, participationStatus: "RESEARCH_ONLY" },
          { id: ids.superseded, programId: data.ids.programs.mesa, locationId: data.ids.locations.riverbend, participationStatus: "RESEARCH_ONLY" },
          { id: ids.unpublished, programId: data.ids.programs.mesa, locationId: data.ids.locations.desert, participationStatus: "RESEARCH_ONLY" },
          { id: ids.nevada, programId: data.ids.programs.mesa, locationId: "cccccccc-0000-4000-8000-000000000001", participationStatus: "RESEARCH_ONLY" },
        ],
        listingVersions: [version(1, ids.draft, "DRAFT"), version(2, ids.superseded, "SUPERSEDED"), version(3, ids.unpublished, "UNPUBLISHED", { unpublishedAt: CONFIRMED }), version(4, ids.nevada, "PUBLISHED")],
      }),
    });
    assert.ok(await catalog.getProfile(ids.nevada), "the source returns the Nevada row; the service must still refuse it");
    for (const [kind, id] of Object.entries(ids)) assert.equal(await findVisibleProfile(catalog, id, { now: NOW }), null, kind);
    assert.ok(await findVisibleProfile(catalog, pl.canyon, { now: NOW }));
  });

  it("refuses anything but a lowercase program-location UUID before looking it up, in either source", async () => {
    let lookups = 0;
    const spy = { getProfile: async () => ((lookups += 1), null) };
    for (const id of ["", "nope", pl.canyon.toUpperCase(), `${pl.canyon} `, `${pl.canyon}/x`, "../etc/passwd", pl.canyon.slice(0, -1), undefined]) {
      assert.equal(isProgramLocationId(id), false, String(id));
      assert.equal(await findVisibleProfile(spy, id, { now: NOW }), null);
    }
    assert.equal(lookups, 0, "malformed identifiers never reach a catalog source");
    assert.ok(isProgramLocationId(pl.canyon));
  });
});

describe("database profile lookup", () => {
  const decimal = (value) => ({ toString: () => value });
  function databaseRow(overrides = {}) {
    const version = versionOf(pl.riverbend);
    return {
      ...version,
      programLocation: {
        id: pl.riverbend,
        participationStatus: "RESEARCH_ONLY",
        inquiriesEnabled: false,
        applicationsEnabled: false,
        program: { name: "Riverbend Transition House", category: "TRANSITIONAL_HOUSING", organization: { publicName: "Riverbend Transition House", legalName: "Riverbend Transition House (fictional)", isFictional: true } },
        location: { city: "Bullhead City", state: "AZ", postalCode: "86429", publicLatitude: decimal("35.152000"), publicLongitude: decimal("-114.575000"), coordinatePrecision: "GENERALIZED", isFictional: true },
      },
      publicWebsite: null,
      publicPhone: null,
      facts: data.listingFacts.filter((f) => f.listingVersionId === version.id).map(({ factKey, state, statement }) => ({ factKey, state, statement })),
      waitPeriods: data.listingWaitPeriods.filter((w) => w.listingVersionId === version.id).map(({ activity, state, days, note }) => ({ activity, state, days, note })),
      familyFacts: data.listingFamilyFacts.filter((f) => f.listingVersionId === version.id).map(({ topic, state, maxCount, minAgeYears, maxAgeYears, note }) => ({ topic, state, maxCount, minAgeYears, maxAgeYears, note })),
      employmentFacts: data.listingEmploymentFacts.filter((f) => f.listingVersionId === version.id).map(({ topic, state, note }) => ({ topic, state, note })),
      transportFacts: data.listingTransportFacts.filter((f) => f.listingVersionId === version.id).map(({ topic, state, chargeState, chargeCents, chargeBasis, destinations, note }) => ({ topic, state, chargeState, chargeCents, chargeBasis, destinations, note })),
      accessibilityFacts: data.listingAccessibilityFacts.filter((f) => f.listingVersionId === version.id).map(({ topic, state, scope, note }) => ({ topic, state, scope, note })),
      aidFacts: data.listingAidFacts.filter((f) => f.listingVersionId === version.id).map(({ topic, state, documentation, note }) => ({ topic, state, documentation, note })),
      sourceEvidence: data.sourceEvidence
        .filter((e) => e.listingVersionId === version.id)
        .map((e) => ({ id: e.id, fieldKey: e.fieldKey, sourceType: e.sourceType, sourceTitle: e.sourceTitle ?? null, sourceUrl: e.sourceUrl ?? null, excerptDisplayable: e.excerptDisplayable ?? false, reviewedValue: e.reviewedValue ?? null, retrievedAt: e.retrievedAt ?? null, confirmedAt: e.confirmedAt ?? null, reviewedAt: e.reviewedAt ?? null })),
      ...overrides,
    };
  }

  it("asks for the published, current Arizona version of that program-location, and fetches only displayable excerpts", async () => {
    const calls = [];
    const row = databaseRow();
    row.sourceEvidence[1] = { ...row.sourceEvidence[1], excerptDisplayable: true };
    const prisma = {
      listingVersion: { findFirst: async (args) => (calls.push(["findFirst", args]), row) },
      sourceEvidence: { findMany: async (args) => (calls.push(["findMany", args]), [{ id: row.sourceEvidence[1].id, excerpt: "Displayable fictional excerpt" }]) },
    };
    const catalog = createDatabaseCatalog(async () => prisma, { clock: () => NOW });
    const profile = await catalog.getProfile(pl.riverbend);
    const [, first] = calls[0];
    assert.deepEqual(first.where, { ...publishedListingWhere(NOW), programLocationId: pl.riverbend });
    assert.equal(first.select, PROFILE_SELECT);
    const [, second] = calls[1];
    // Evidence withdrawn at publication review (kept for history, not support for the published values) is never read.
    assert.deepEqual(second, { where: { id: { in: [row.sourceEvidence[1].id] }, listingVersionId: row.id, excerptDisplayable: true, withdrawnAt: null }, select: { id: true, excerpt: true } });
    assert.equal(profile.evidence.find((e) => e.id === row.sourceEvidence[1].id).excerpt, "Displayable fictional excerpt");
    assert.equal(profile.evidence.find((e) => e.id === row.sourceEvidence[0].id).excerpt, null);
  });

  it("produces the same profile as the demo source for the same records", async () => {
    const fromDatabase = profileFromDatabaseRow(databaseRow());
    assert.deepEqual(fromDatabase, await demo.getProfile(pl.riverbend));
  });

  it("skips the excerpt query when nothing is displayable, and returns null for no row", async () => {
    let excerptQueries = 0;
    const prisma = { listingVersion: { findFirst: async () => databaseRow() }, sourceEvidence: { findMany: async () => ((excerptQueries += 1), []) } };
    await createDatabaseCatalog(async () => prisma, { clock: () => NOW }).getProfile(pl.riverbend);
    assert.equal(excerptQueries, 0);
    const empty = { listingVersion: { findFirst: async () => null } };
    assert.equal(await createDatabaseCatalog(async () => empty, { clock: () => NOW }).getProfile(pl.riverbend), null);
  });
});

describe("questions, applications and reporting", () => {
  const base = (overrides = {}) => ({
    listing: { listingType: "PROVIDER_MANAGED", intakeStatus: "ACCEPTING_APPLICATIONS", ...overrides.listing },
    participation: { status: "PARTICIPATING", inquiriesEnabled: false, applicationsEnabled: false, ...overrides.participation },
  });

  it("explains that research listings cannot receive questions or applications", async () => {
    const research = interactionAvailability(await demo.getProfile(pl.riverbend));
    for (const channel of [research.questions, research.applications]) {
      assert.equal(channel.channelOn, false);
      assert.equal(channel.permission, null, "no participant permission step for a listing nothing can be sent to");
      assert.equal(channel.text, "Not available. This is a reviewed research listing. The program doesn't take questions or applications through SteadRoute.");
    }
  });

  it("states the application channel and the reported intake separately for every intake status", () => {
    const applications = (intakeStatus, applicationsEnabled = true) => interactionAvailability(base({ listing: { intakeStatus }, participation: { applicationsEnabled } })).applications;
    const expected = {
      ACCEPTING_APPLICATIONS: "The program reports it is accepting applications. That does not mean a bed is available.",
      WAITLIST_ONLY: "The program reports waitlist only, not open intake.",
      NOT_ACCEPTING: "The program reports it is not accepting applications right now.",
      UNKNOWN: "The program's intake status is not yet confirmed.",
    };
    for (const [intakeStatus, sentence] of Object.entries(expected)) {
      const on = applications(intakeStatus);
      assert.equal(on.channelOn, true);
      assert.equal(on.text, `This program takes applications through SteadRoute. ${sentence}`, intakeStatus);
      const off = applications(intakeStatus, false);
      assert.equal(off.channelOn, false);
      assert.equal(off.text, `Not available. This program doesn't take applications through SteadRoute right now. ${sentence}`, intakeStatus);
      if (intakeStatus !== "ACCEPTING_APPLICATIONS") {
        for (const text of [on.text, off.text]) assert.doesNotMatch(text, /accepts applications|is accepting applications|bed is available/, `${intakeStatus} is never described as accepting`);
      }
    }
    assert.equal(INTAKE_SENTENCES.UNKNOWN, applications("SOMETHING_NEW").text.split(" through SteadRoute. ")[1], "an unrecognized status reads as unknown, not as accepting");
  });

  it("explains question and application permissions independently, only where that channel is on", () => {
    const closed = interactionAvailability(base());
    assert.equal(closed.questions.text, "Not available. This program doesn't take questions through SteadRoute right now.");
    assert.equal(closed.questions.permission, null);
    assert.equal(closed.applications.permission, null);

    const questionsOnly = interactionAvailability(base({ participation: { inquiriesEnabled: true } }));
    assert.equal(questionsOnly.questions.channelOn, true);
    assert.equal(questionsOnly.questions.permission, "To ask one, your facility must allow questions and your COIII must turn them on for you. This is separate from applications.");
    assert.equal(questionsOnly.applications.channelOn, false);
    assert.equal(questionsOnly.applications.permission, null);

    const applicationsOnly = interactionAvailability(base({ participation: { applicationsEnabled: true } }));
    assert.equal(applicationsOnly.questions.permission, null);
    assert.equal(applicationsOnly.applications.permission, "To apply, your facility must allow applications and your COIII must turn them on for you. This is separate from questions.");
    assert.doesNotMatch(applicationsOnly.applications.permission, /allow questions/, "each permission names only its own channel");

    const paused = interactionAvailability(base({ participation: { status: "PAUSED", inquiriesEnabled: true, applicationsEnabled: true } }));
    assert.equal(paused.questions.channelOn, false);
    assert.equal(paused.questions.permission, null);
    assert.match(paused.questions.text, /paused/);
    // A research listing type never offers either, whatever the flags say.
    const mismatched = interactionAvailability(base({ listing: { listingType: "RESEARCH" }, participation: { inquiriesEnabled: true, applicationsEnabled: true } }));
    assert.equal(mismatched.questions.channelOn, false);
    assert.equal(mismatched.applications.channelOn, false);
  });

  it("keeps reporting independent of whether questions are available, and says what isn't available yet", async () => {
    const all = [
      ...(await Promise.all(Object.values(pl).map(async (id) => interactionAvailability(await demo.getProfile(id))))),
      interactionAvailability(base({ participation: { inquiriesEnabled: true, applicationsEnabled: true } })),
      interactionAvailability(base({ participation: { inquiriesEnabled: true }, listing: { intakeStatus: "NOT_ACCEPTING" } })),
      interactionAvailability(base({ participation: { applicationsEnabled: true }, listing: { intakeStatus: "WAITLIST_ONLY" } })),
      interactionAvailability(base({ participation: { status: "PAUSED" } })),
    ];
    assert.equal(new Set(all.map((a) => a.reporting)).size, 1, "the same reporting route for every program");
    assert.match(all[0].reporting, /does not depend on whether this program takes questions or applications/);
    assert.match(all[0].reporting, /Reporting isn't available yet\./);
    for (const a of all) assert.equal(a.buildNote, "Starting an application isn't available in SteadRoute yet.");
  });
});

describe("profile wording", () => {
  it("shows the weekly amount with the original billing and basis", async () => {
    const desert = recurringCostSummary((await demo.getProfile(pl.desert)).listing.recurringCost);
    assert.deepEqual(fmt.recurringCostDetail(desert), { headline: "$210 a week", detail: "Per person, billed $910 per calendar month (× 12 ÷ 52 for a weekly amount)" });
    const canyon = recurringCostSummary((await demo.getProfile(pl.canyon)).listing.recurringCost);
    assert.deepEqual(fmt.recurringCostDetail(canyon), { headline: "$175 a week", detail: "Per person, billed weekly" });
    const range = recurringCostSummary({ state: "CONFIRMED", minCents: 15000, maxCents: 20000, billingPeriod: "WEEKLY", basis: "PER_HOUSEHOLD" });
    assert.deepEqual(fmt.recurringCostDetail(range), { headline: "$150 to $200 a week", detail: "Per household, billed weekly. Budgets and the weekly cost sort use the higher amount." });
    assert.equal(fmt.recurringCostDetail(recurringCostSummary({ state: "UNKNOWN" })).headline, "Not yet confirmed");
  });

  it("describes evidence values only for known shapes, never as raw data", () => {
    assert.equal(fmt.evidenceValue({ fieldKey: "recurringCost", reviewedValue: { amountCents: 91000, billingPeriod: "CALENDAR_MONTH" } }), "$910 per calendar month");
    assert.equal(fmt.evidenceValue({ fieldKey: "intakeStatus", reviewedValue: { state: "UNKNOWN", reason: "The source does not state intake status." } }), "Not yet confirmed. The source does not state intake status.");
    assert.equal(fmt.evidenceValue({ fieldKey: "summary", reviewedValue: { text: "<b>raw</b>" } }), null);
    assert.equal(fmt.evidenceValue({ fieldKey: "recurringCost", reviewedValue: { amountCents: "lots", billingPeriod: "WEEKLY" } }), null);
    assert.equal(fmt.evidenceValue({ fieldKey: "recurringCost", reviewedValue: null }), null);
    assert.equal(fmt.evidenceField("recurringCost"), "Mandatory recurring cost");
    assert.equal(fmt.evidenceField("EMPLOYMENT"), "Employment");
    assert.equal(fmt.evidenceField("somethingElse"), "Listing detail");
  });
});
