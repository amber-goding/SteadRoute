import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { firstListingPlan } from "../src/provider/listing-review.js";
import { parseSetup, referencePointFor } from "../src/provider/program-setup.js";
import { startTestServer } from "./helpers.js";
import { web } from "./enrollment-fixture.js";
import {
  CANYON, CANYON_LOCATION, DAY, DESERT_ORG, DETAILS, DETAIL_GROUPS, NAME, ORG, PROGRAM, accountOf, firstDraftPath, firstTeam, json, ok, placeOf, record, reentry, saveFirst,
  setupPath, startFirst, submitFirst,
} from "./provider-first-listing-fixture.js";
import {
  COST, FIXTURE, LOCATION as CANYON_DRAFT_LOCATION, allChecks, openRow, page, publishChanges, returnChanges, reviewPath, saveDraft as saveRevision, send, startDraft as startRevision,
  submit as submitRevision,
} from "./provider-review-fixture.js";
import { supportName } from "../src/provider/listing-reentry.js";

// First-time provider listing publication (PRD sections 8-10, AC11, wireframe 15) in the fictional enrollment demo: an
// organization-wide provider manager records a program and its Arizona location, an organization-wide listing editor drafts
// the location's first listing, and a different designated reviewer publishes it. The database is PGlite through Prisma and
// the real migrations: ONE connection, so simultaneous requests are serialized by this engine rather than racing between
// connections. Everything is fictional.
// A recorded program with its first listing drafted (details and a supported acceptance) and submitted by the first editor.
async function submittedFirst(w, people) {
  ok(await record(w, people.manager), "record");
  const place = await placeOf(w);
  ok(await startFirst(w, people.editor, place), "start");
  ok(await saveFirst(w, people.editor, place, { ...DETAILS, ...reentry(w) }), "save");
  ok(await submitFirst(w, people.editor, place), "submit");
  return { place, version: await openRow(w, place.location) };
}

// The public site (search, profile, comparison) reading the same database through the real catalog, with the test clock.
async function publicSite(t, w) {
  const site = await startTestServer({ catalog: createDatabaseCatalog(async () => w.db, { clock: () => w.now() }) });
  t.after(site.close);
  return {
    get: async (path) => { const r = await fetch(site.baseUrl + path); return { status: r.status, html: await r.text() }; },
    search: async (body) => (await fetch(site.baseUrl + "/search", { method: "POST", body: new URLSearchParams(body) })).text(),
  };
}

// The confirmation notice a page shows after an action (its role="status" paragraph).
const notice = (html) => /<p class="notice" role="status"[^>]*>([^<]*)<\/p>/.exec(html)?.[1] ?? "";
const FIRST_SEEN = "participants can't find this location until a designated reviewer publishes it";

describe("program setup rules (units)", () => {
  it("accepts a city and optional Arizona ZIP, and nothing that is an address, another state or a mismatched ZIP", () => {
    assert.deepEqual(parseSetup(PROGRAM).values, { name: NAME, category: "SOBER_LIVING", city: "Kingman", postalCode: "86401" });
    assert.equal(parseSetup({ ...PROGRAM, postalCode: "" }).values.postalCode, null);
    assert.equal(parseSetup({ ...PROGRAM, postalCode: "86401-1234" }).values.postalCode, "86401");
    const bad = (over, field) => assert.ok(parseSetup({ ...PROGRAM, ...over }).errors[field], json(over));
    bad({ name: "  " }, "name");
    bad({ name: "x".repeat(201) }, "name");
    bad({ name: "Two\nlines" }, "name");
    bad({ category: "SHELTER" }, "category");
    bad({ category: "" }, "category");
    bad({ city: "" }, "city");
    bad({ city: "123 Main St" }, "city");
    bad({ city: "Kingman, AZ" }, "city");
    bad({ city: "Kingman AZ" }, "city");
    bad({ postalCode: "90210" }, "postalCode");
    bad({ postalCode: "8640" }, "postalCode");
    bad({ postalCode: "86442" }, "postalCode"); // Listed for Bullhead City, not Kingman.
    bad({ confirm: undefined }, "confirm");
    assert.equal(parseSetup({ ...PROGRAM, name: ["a", "b"] }).errors.name, "Enter a single value.");
  });
  it("takes public coordinates only from a stored, approximate reference point, and leaves an unlisted place unknown", () => {
    assert.equal(referencePointFor("Kingman", "86401").point.code, "86401");
    assert.equal(referencePointFor("Kingman", null).point.name, "Kingman");
    assert.equal(referencePointFor("Kingman", "86409").point.name, "Kingman", "an unlisted ZIP falls back to the city's point");
    assert.equal(referencePointFor("Golden Valley", null), null);
  });
  it("starts a first listing's clock only from the provider's whole-listing confirmation, while it is fresh", () => {
    const submittedAt = new Date("2026-12-05T19:00:00.000Z");
    assert.deepEqual(firstListingPlan({ confirmsWholeListing: true, submittedAt, now: new Date(+submittedAt + 3 * DAY) }), { ok: true, at: submittedAt, basis: "PROVIDER_ATTESTATION", notes: [] });
    assert.equal(firstListingPlan({ confirmsWholeListing: false, submittedAt, now: submittedAt }).ok, false);
    assert.equal(firstListingPlan({ confirmsWholeListing: true, submittedAt, now: new Date(+submittedAt + 60 * DAY) }).ok, false);
  });
});

describe("recording a program: scoped creation", () => {
  it("lets only an organization-wide manager record a program and Arizona location, unpublished and with channels off", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const managerId = await accountOf(w, people.manager);

    // The organization-wide manager is offered the form; it names the organization and publishes nothing.
    const choose = await page(w, "/provider", people.manager);
    assert.equal(choose.status, 200);
    assert.match(choose.html, /Add a program to Canyon Path/);
    const form = await page(w, setupPath(), people.manager);
    assert.equal(form.status, 200);
    assert.match(form.html, /Canyon Path Housing Collective \(fictional\)/);

    // Nobody else may open or use it: a program-scoped manager, an editor, a reviewer, another organization, the outside listener.
    const before = await w.db.program.count();
    for (const actor of [people.programManager, people.editor, people.reviewer, people.programEditor]) {
      assert.equal((await page(w, setupPath(), actor)).status, 403);
      assert.equal((await record(w, actor)).status, 403);
    }
    assert.equal((await page(w, setupPath(DESERT_ORG), people.manager)).status, 403);
    assert.equal((await record(w, people.manager, {}, DESERT_ORG)).status, 403);
    assert.equal((await page(w, "/provider/organizations/not-an-id/programs/new", people.manager)).status, 403);
    assert.equal((await w.get(w.outside, setupPath(), people.manager.session)).status, 403);
    assert.equal((await w.post(w.outside, setupPath(), people.manager.session, { csrf: w.ptoken("program-new", ORG, people.manager.session), ...PROGRAM })).status, 403);
    // A form token for another organization, or none, is refused.
    assert.equal((await send(w, setupPath(), people.manager, { csrf: w.ptoken("program-new", DESERT_ORG, people.manager.session), ...PROGRAM })).status, 403);
    assert.equal((await send(w, setupPath(), people.manager, { ...PROGRAM })).status, 403);
    assert.equal(await w.db.program.count(), before);

    // Recorded: the program, its location and their program-location, attributed, fictional, unpublished and with no channels.
    const done = await record(w, people.manager, { name: `  ${NAME}  `, organizationId: DESERT_ORG, createdById: "spoofed" });
    ok(done, "record");
    assert.match(done.html, /is recorded for Canyon Path\. It is not published/);
    assert.match(done.html, /approximate reference point for ZIP 86401/);
    // The overview states both channels as they are set (off), and so says interactions are not available.
    assert.match(done.html, /Questions through SteadRoute<\/dt><dd>Off<\/dd>/);
    assert.match(done.html, /Applications through SteadRoute<\/dt><dd>Off<\/dd>/);
    assert.match(done.html, /status--suspended">Not available<\/span>[\s\S]*Questions and applications are both off for this location\./);
    assert.doesNotMatch(done.html, /status--active">Available/);
    assert.doesNotMatch(done.html, /Listing, form, inquiry and application workflows are not built yet/);
    const place = await placeOf(w);
    assert.equal(place.row.organizationId, ORG);
    assert.deepEqual([place.row.category, place.row.createdById], ["SOBER_LIVING", managerId]);
    assert.deepEqual([place.place.location.city, place.place.location.state, place.place.location.postalCode, place.place.location.isFictional], ["Kingman", "AZ", "86401", true]);
    assert.deepEqual([String(place.place.location.publicLatitude), String(place.place.location.publicLongitude), place.place.location.coordinatePrecision], ["35.22", "-114.01", "GENERALIZED"]);
    assert.equal(place.place.location.publicAddress, null);
    assert.deepEqual([place.place.participationStatus, place.place.inquiriesEnabled, place.place.applicationsEnabled, place.place.createdById], ["PARTICIPATING", false, false, managerId]);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: place.location } }), 0, "no listing version exists yet");
    assert.equal(await w.db.locationConfidentialDetail.count({ where: { locationId: place.place.locationId } }), 0);

    // The organization-wide editors see the new program; the Residence-only editor and manager do not.
    assert.match((await page(w, "/provider", people.editor)).html, new RegExp(NAME.replace(/[()]/g, "\\$&")));
    assert.equal((await page(w, `/provider/programs/${place.program}`, people.programEditor)).status, 403);
    assert.equal((await page(w, `/provider/programs/${place.program}`, people.programManager)).status, 403);

    // A place with no stored reference point keeps unknown coordinates: it never matches a distance search.
    ok(await record(w, people.manager, { name: "Golden Valley House (fictional)", city: "Golden Valley", postalCode: "" }));
    const unlisted = await placeOf(w, "Golden Valley House (fictional)");
    assert.deepEqual([unlisted.place.location.publicLatitude, unlisted.place.location.coordinatePrecision], [null, null]);
  });

  it("refuses incomplete or duplicate programs with nothing written, and serializes simultaneous duplicates", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const before = { programs: await w.db.program.count(), locations: await w.db.location.count(), places: await w.db.programLocation.count() };
    const counts = async () => ({ programs: await w.db.program.count(), locations: await w.db.location.count(), places: await w.db.programLocation.count() });
    for (const [over, field] of [[{ name: "" }, "Enter the program's name"], [{ category: "" }, "Choose transitional housing"], [{ city: "1 Main Street" }, "Don't enter a street address"],
      [{ postalCode: "90210" }, "Enter an Arizona ZIP code"], [{ postalCode: "86442" }, "recorded for Bullhead City"], [{ confirm: "" }, "Confirm that this program"]]) {
      const refused = await record(w, people.manager, over);
      assert.equal(refused.status, 400, json(over));
      assert.match(refused.html, new RegExp(field));
      assert.match(refused.html, /Nothing was recorded/);
    }
    // An existing program name in the organization.
    const duplicate = await record(w, people.manager, { name: "Canyon Path Residence" });
    assert.equal(duplicate.status, 400);
    assert.match(duplicate.html, /already has a program named/);
    assert.deepEqual(await counts(), before);

    // Two simultaneous requests with the same name record one program; the other is refused and writes nothing.
    const results = await Promise.all([record(w, people.manager), record(w, people.manager)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
    assert.deepEqual(await counts(), { programs: before.programs + 1, locations: before.locations + 1, places: before.places + 1 });

    // A manager whose organization-wide assignment has ended can't record anything.
    await w.db.accessAssignment.updateMany({ where: { account: { organizationalEmail: people.manager.email } }, data: { effectiveUntil: w.now() } });
    assert.notEqual((await record(w, people.manager, { name: "Another Residence (fictional)" })).status, 200);
    assert.equal(await w.db.program.count({ where: { name: "Another Residence (fictional)" } }), 0);
  });
});

describe("first listing drafts", () => {
  it("starts an empty first listing only for a location never published, once, by a listing editor for it", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    ok(await record(w, people.manager));
    const place = await placeOf(w);

    // The listing page offers the first listing; a revision draft can't start with nothing published.
    const listing = await page(w, `/provider/programs/${place.program}/listing`, people.editor);
    assert.match(listing.html, /Start the first listing for Kingman, AZ/);
    assert.equal((await startFirst(w, people.editor, place, null)).status, 409, "a revision draft needs a published version");
    // Roles without listing-editor authority for this program are refused, whatever they send.
    for (const actor of [people.manager, people.programEditor, people.reviewer]) assert.equal((await startFirst(w, actor, place)).status, 403);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: place.location } }), 0);

    // Two simultaneous starts make one draft (the one-open-draft index; PGlite serializes them).
    const starts = await Promise.all([startFirst(w, people.editor, place), startFirst(w, people.editor2, place)]);
    assert.deepEqual(starts.map((r) => r.status).sort(), [200, 409]);
    const draft = await openRow(w, place.location);
    assert.deepEqual(
      [draft.versionNumber, draft.status, draft.listingType, draft.baseVersionId, draft.revision, draft.intakeStatus, draft.recurringCostState, draft.upfrontCostState, draft.summary, draft.publishedAt, draft.lastValidConfirmationAt],
      [1, "DRAFT", "PROVIDER_MANAGED", null, 1, "UNKNOWN", "UNKNOWN", "UNKNOWN", null, null, null],
    );
    for (const model of ["listingFact", "sourceEvidence", "listingReentryFact", "listingWaitPeriod"]) assert.equal(await w.db[model].count({ where: { listingVersionId: draft.id } }), 0, model);
    const shown = await page(w, firstDraftPath(place), people.editor);
    assert.match(shown.html, /First listing\. Not published\./);
    assert.match(shown.html, /Not entered\. Participants will see it as "Not yet confirmed"/);
    assert.equal((await startFirst(w, people.editor, place)).status, 409);

    // A published location keeps the revision workflow: no first listing through the page, nor around it in the database.
    const canyonBefore = await w.db.listingVersion.count({ where: { programLocationId: CANYON_LOCATION } });
    const canyonEditor = { ...people.editor };
    const refused = await startFirst(w, canyonEditor, { program: CANYON, location: CANYON_LOCATION });
    assert.equal(refused.status, 409);
    assert.match(refused.html, /already has a published listing/);
    await assert.rejects(w.db.listingVersion.create({ data: { programLocationId: CANYON_LOCATION, versionNumber: 90, listingType: "PROVIDER_MANAGED", status: "DRAFT" } }),
      /never been published/);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: CANYON_LOCATION } }), canyonBefore);
    assert.doesNotMatch((await page(w, `/provider/programs/${CANYON}/listing`, people.editor)).html, /Start the first listing/);
  });

  it("blocks an incomplete first listing from review and names what is missing", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    ok(await record(w, people.manager));
    const place = await placeOf(w);
    ok(await startFirst(w, people.editor, place));

    // Nothing entered: no reentry acceptance and no contact or source.
    const blank = await page(w, firstDraftPath(place), people.editor);
    assert.match(blank.html, /needs reentry acceptance proposed as accepted/);
    assert.match(blank.html, /needs a legitimate contact or source/);
    assert.doesNotMatch(blank.html, /<button class="button button--primary" type="submit">Submit for review/);
    assert.equal((await submitFirst(w, people.editor, place, { groups: [] })).status, 409);

    // Details but no reentry acceptance proposal. The save notice doesn't refer to a published version: there is none.
    const saved = await saveFirst(w, people.editor, place, DETAILS);
    ok(saved);
    assert.match(notice(saved.html), new RegExp(`^Draft saved\\. .*It is not published, and ${FIRST_SEEN}\\.`));
    assert.doesNotMatch(notice(saved.html), /published version/);
    const noReentry = await submitFirst(w, people.editor, place);
    assert.equal(noReentry.status, 409);
    assert.match(noReentry.html, /needs reentry acceptance proposed as accepted/);

    // A negative or unknown proposal is saveable and never submittable.
    ok(await saveFirst(w, people.editor, place, { ...DETAILS, ...reentry(w, { reentryChoice: "DOES_NOT_ACCEPT" }) }));
    assert.equal((await submitFirst(w, people.editor, place)).status, 409);

    // Only a supported acceptance proposal: its current support is a source (PRD section 8: contact OR source), so no other
    // detail is required (published end to end in "publishes a first listing whose only source…" below).
    const empty = { summary: "", publicPhone: "", recurringState: "UNKNOWN", recurringAmount: "", recurringPeriod: "", recurringBasis: "" };
    ok(await saveFirst(w, people.editor, place, { ...empty, ...reentry(w) }));
    assert.doesNotMatch((await page(w, firstDraftPath(place), people.editor)).html, /needs a legitimate contact or source/);

    // Complete, but without the whole-listing confirmation, or with a snapshot that no longer matches: refused, nothing written.
    ok(await saveFirst(w, people.editor, place, DETAILS));
    const noWhole = await submitFirst(w, people.editor, place, { whole: false });
    assert.equal(noWhole.status, 400);
    assert.match(noWhole.html, /A first listing needs it/);
    const staleSnapshot = await submitFirst(w, people.editor, place, { snapshot: "a".repeat(64) });
    assert.equal(staleSnapshot.status, 400);
    const missingEvidence = await submitFirst(w, people.editor, place, { groups: ["summary"] });
    assert.equal(missingEvidence.status, 400);
    assert.equal((await openRow(w, place.location)).status, "DRAFT");
    assert.equal(await w.db.listingSubmission.count(), 0);
    assert.equal(await w.db.sourceEvidence.count({ where: { listingVersionId: (await openRow(w, place.location)).id } }), 0);

    // Complete: submitted with evidence for each stated detail, the proposal's own support and the whole-listing confirmation.
    ok(await submitFirst(w, people.editor, place));
    const draft = await openRow(w, place.location);
    assert.equal(draft.status, "IN_REVIEW");
    const [submission] = await w.db.listingSubmission.findMany({ where: { listingVersionId: draft.id } });
    assert.deepEqual([submission.baseVersionId, submission.confirmsWholeListing, /^[0-9a-f]{64}$/.test(submission.confirmedSnapshotDigest)], [null, true, true]);
    assert.deepEqual(submission.changedFields, [...DETAIL_GROUPS, "reentryAcceptance"]);
    const evidence = await w.db.sourceEvidence.findMany({ where: { listingVersionId: draft.id } });
    assert.deepEqual(evidence.map((e) => e.fieldKey).sort(), [...DETAIL_GROUPS].sort());
    assert.ok(evidence.every((e) => /^[0-9a-f]{64}$/.test(e.valueDigest) && e.recordedById), "each record is bound to its exact value and attributed");
    assert.deepEqual(evidence.filter((e) => e.fieldKey !== "recurringCost").map((e) => e.originalValue.base), [null, null], "no earlier value existed");
    // Upfront costs were left out: they stay Not yet confirmed (never zero) and need no evidence.
    assert.deepEqual([draft.upfrontCostState, draft.upfrontCostCents], ["UNKNOWN", null]);
  });

  it("withdraws and discards a first listing, and starts a new one with nothing carried over", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const { place, version } = await submittedFirst(w, people);
    const pending = await w.db.listingSubmission.findFirst({ where: { listingVersionId: version.id, outcome: "PENDING" } });
    const withdrawn = await send(w, `${firstDraftPath(place)}/withdraw`, people.editor, {
      csrf: w.ptoken("draft-withdraw", place.location, people.editor.session), draftId: version.id, submissionId: pending.id, revision: String(pending.submittedRevision), reason: "Fictional: recheck the phone", confirm: "yes",
    });
    ok(withdrawn);
    assert.match(notice(withdrawn.html), new RegExp(`was withdrawn from review\\. .*Nothing was published, and ${FIRST_SEEN}\\.`));
    assert.doesNotMatch(notice(withdrawn.html), /published version/);
    const returned = await openRow(w, place.location);
    const discarded = await send(w, `${firstDraftPath(place)}/discard`, people.editor, {
      csrf: w.ptoken("draft-discard", place.location, people.editor.session), draftId: returned.id, revision: String(returned.revision), reason: "Fictional: start again", confirm: "yes",
    });
    ok(discarded);
    assert.match(notice(discarded.html), new RegExp(`was discarded\\. Nothing was published, and ${FIRST_SEEN}\\. You can start a new, empty first listing`));
    assert.doesNotMatch(notice(discarded.html), /published version/);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: version.id } })).status, "DISCARDED");
    const listing = await page(w, `/provider/programs/${place.program}/listing`, people.editor);
    assert.match(listing.html, /Start the first listing for Kingman, AZ/);
    ok(await startFirst(w, people.editor, place));
    const fresh = await openRow(w, place.location);
    assert.deepEqual([fresh.versionNumber, fresh.baseVersionId, fresh.summary, fresh.recurringCostState], [2, null, null, "UNKNOWN"]);
    assert.equal(await w.db.listingReentryProposal.count({ where: { listingVersionId: fresh.id } }), 0);
  });
});

describe("first listing review and publication", () => {
  it("keeps the listing out of search and profiles, then a separate reviewer publishes version 1 atomically", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const site = await publicSite(t, w);
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
    const { place, version } = await submittedFirst(w, people);
    const submission = await w.db.listingSubmission.findFirst({ where: { listingVersionId: version.id } });

    // Before publication: not in the catalog, search, distance search or a direct profile link.
    const hidden = async () => {
      assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === place.location), false);
      assert.equal(await catalog.getProfile(place.location), null);
      assert.equal((await site.get("/search")).html.includes("Canyon Path North"), false);
      assert.equal((await site.search({ place: "86401", radius: "5" })).includes("Canyon Path North"), false);
      assert.equal((await site.get(`/programs/${place.location}`)).status, 404);
    };
    await hidden();

    // The queue marks it as a first listing; the detail shows the recorder, the empty starting point and the clock basis.
    const queue = await page(w, reviewPath(), people.reviewer);
    assert.match(queue.html, /First listing · nothing published for this location yet/);
    const detail = await page(w, reviewPath(version.id), people.reviewer);
    assert.match(detail.html, /Review a first listing/);
    assert.match(detail.html, /By Fictional Organization Manager/);
    assert.match(detail.html, /Before this listing \(nothing published\)/);
    assert.match(detail.html, /the provider's whole-listing confirmation when it was submitted/);
    assert.match(detail.html, /Upfront costs/);

    // Required checks are all needed; nothing is written without them.
    const partial = await publishChanges(w, people.reviewer, version.id, { checks: allChecks({ check_CONTACT_OR_SOURCE: undefined }) });
    assert.equal(partial.status, 400);
    await hidden();

    // Published: version 1, by the reviewer, clock from the provider's confirmation at submission, reentry confirmed.
    const published = await publishChanges(w, people.reviewer, version.id);
    ok(published, "publish");
    assert.match(published.html, /its first listing\. Participants can now find it/);
    const live = await w.db.listingVersion.findUnique({ where: { id: version.id } });
    const reviewerId = await accountOf(w, people.reviewer);
    assert.deepEqual([live.status, live.versionNumber, live.reviewedById, live.publishedById, +live.lastValidConfirmationAt], ["PUBLISHED", 1, reviewerId, reviewerId, +submission.submittedAt]);
    const decided = await w.db.listingSubmission.findUnique({ where: { id: submission.id } });
    assert.deepEqual([decided.outcome, decided.decidedById, decided.confirmationBasis, +decided.appliedConfirmationAt], ["PUBLISHED", reviewerId, "PROVIDER_ATTESTATION", +submission.submittedAt]);
    assert.equal(await w.db.listingReviewCheck.count({ where: { submissionId: submission.id } }), 6);
    const fact = await w.db.listingReentryFact.findUnique({ where: { listingVersionId: version.id } });
    assert.deepEqual([fact.acceptance, fact.reviewedById, +fact.reviewedAt], ["ACCEPTS", reviewerId, +decided.decidedAt]);
    const statement = await w.db.listingFact.findUnique({ where: { listingVersionId_factKey: { listingVersionId: version.id, factKey: "REENTRY_ACCEPTANCE" } } });
    assert.equal(statement.statement, "Accepts people returning from incarceration");
    const evidence = await w.db.sourceEvidence.findMany({ where: { listingVersionId: version.id, withdrawnAt: null } });
    assert.ok(evidence.length === 3 && evidence.every((e) => e.reviewedById === reviewerId && e.reviewedValue), "every certifying record carries the reviewer");
    // Inquiry and application channels are still off, and nothing else on the location changed.
    const after = await w.db.programLocation.findUnique({ where: { id: place.location } });
    assert.deepEqual([after.participationStatus, after.inquiriesEnabled, after.applicationsEnabled], ["PARTICIPATING", false, false]);

    // After publication: in the catalog, Arizona search, a 5-mile search from ZIP 86401 and the profile, with unknowns stated.
    const listed = (await catalog.listPublished()).find((r) => r.programLocationId === place.location);
    assert.ok(listed);
    assert.deepEqual([listed.upfrontCost.state, listed.upfrontCost.cents, listed.recurringCost.maxCents], ["UNKNOWN", null, 16500]);
    assert.match((await site.get("/search")).html, /Canyon Path North Residence/);
    assert.match(await site.search({ place: "86401", radius: "5" }), /Canyon Path North Residence/);
    const profile = await site.get(`/programs/${place.location}`);
    assert.equal(profile.status, 200);
    assert.match(profile.html, /Accepts people returning from incarceration/);
    assert.match(profile.html, /Not yet confirmed/);
    assert.match(profile.html, /doesn(?:&#39;|')t take questions through SteadRoute right now/);

    // The editor sees the published version, and from now on only the revision workflow applies.
    const listing = await page(w, `/provider/programs/${place.program}/listing`, people.editor);
    assert.match(listing.html, /Published version 1/);
    assert.doesNotMatch(listing.html, /Start the first listing/);
    assert.equal((await startFirst(w, people.editor, place)).status, 409);
    ok(await startFirst(w, people.editor, place, null));
    const revision = await openRow(w, place.location);
    assert.deepEqual([revision.versionNumber, revision.baseVersionId, revision.summary], [2, version.id, DETAILS.summary]);
  });

  it("keeps review independent of the submitter, the proposer and whoever recorded the program", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    // The second reviewer is also an organization-wide manager (an explicit combination of roles) and records the program.
    const reviewer2Id = await accountOf(w, people.reviewer2);
    await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: reviewer2Id, permissionGroup: "PROVIDER_MANAGER", scopeType: "ORGANIZATION", organizationId: ORG } });
    ok(await record(w, people.reviewer2));
    const place = await placeOf(w);
    ok(await startFirst(w, people.editor, place));
    ok(await saveFirst(w, people.editor, place, { ...DETAILS, ...reentry(w) }));
    ok(await submitFirst(w, people.editor, place));
    const version = await openRow(w, place.location);

    // The recorder can read it but neither publish nor return it.
    const own = await page(w, reviewPath(version.id), people.reviewer2);
    assert.match(own.html, /You recorded this program or its location/);
    assert.doesNotMatch(own.html, /Approve publication/);
    const refused = await publishChanges(w, people.reviewer2, version.id);
    assert.equal(refused.status, 409);
    assert.match(refused.html, /You recorded this program or its location/);
    assert.equal((await returnChanges(w, people.reviewer2, version.id)).status, 409);
    assert.equal((await openRow(w, place.location)).status, "IN_REVIEW");
    // The database refuses it too, whatever path a decision takes.
    const pending = await w.db.listingSubmission.findFirst({ where: { listingVersionId: version.id, outcome: "PENDING" } });
    await assert.rejects(w.db.listingSubmission.update({ where: { id: pending.id }, data: { outcome: "CHANGES_REQUESTED", decidedById: reviewer2Id, decidedAt: w.now(), decisionReason: "Fictional" } }),
      /recorded/);
    // Editors can't open review at all; the other reviewer decides.
    assert.equal((await page(w, reviewPath(version.id), people.editor)).status, 403);
    ok(await publishChanges(w, people.reviewer, version.id));
  });

  it("publishes once when reviewers race, refuses stale and duplicate decisions, and refuses an expired confirmation", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const { version } = await submittedFirst(w, people);
    const submission = await w.db.listingSubmission.findFirst({ where: { listingVersionId: version.id } });
    const results = await Promise.all([publishChanges(w, people.reviewer, version.id), publishChanges(w, people.reviewer2, version.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: version.programLocationId, status: "PUBLISHED" } }), 1);
    assert.equal(await w.db.listingReviewCheck.count({ where: { submissionId: submission.id } }), 6);
    // The same decision again, from either reviewer, writes nothing.
    const again = await publishChanges(w, people.reviewer2, version.id, { submission: submission.id, revision: "1" });
    assert.equal(again.status, 409);
    assert.equal(await w.db.listingReviewCheck.count(), 6);
  });

  it("refuses to publish a first listing whose whole-listing confirmation is past 60 days; it can be returned", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const { place, version } = await submittedFirst(w, people);
    w.advance(61 * DAY);
    const people2 = { reviewer: { ...people.reviewer, ...await w.login(people.reviewer.email, people.reviewer.password, people.reviewer.key) } };
    const detail = await page(w, reviewPath(version.id), people2.reviewer);
    assert.match(detail.html, /This first listing can(?:&#39;|')t be published/);
    assert.doesNotMatch(detail.html, /Approve publication/);
    const refused = await publishChanges(w, people2.reviewer, version.id);
    assert.equal(refused.status, 409);
    assert.match(refused.html, /more than 60 days old/);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: place.location, status: "PUBLISHED" } }), 0);
    const returned = await returnChanges(w, people2.reviewer, version.id, { reason: "Fictional: please confirm the whole listing again" });
    ok(returned);
    assert.match(notice(returned.html), new RegExp(`^Changes requested for draft 1, a first listing\\. It is back with the listing editors, and ${FIRST_SEEN}\\.$`));
    assert.equal((await openRow(w, place.location)).status, "DRAFT");
  });

  it("publishes a first listing whose only source is the reentry acceptance's current public source", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    ok(await record(w, people.manager));
    const place = await placeOf(w);
    ok(await startFirst(w, people.editor, place));
    const source = reentry(w, { [supportName("type")]: "PUBLIC_WEBPAGE", [supportName("title")]: "Program reentry policy page (fictional)", [supportName("url")]: "https://canyon-path-north.fictional-demo.example/reentry" });
    ok(await saveFirst(w, people.editor, place, source));
    const draftPage = await page(w, firstDraftPath(place), people.editor);
    assert.doesNotMatch(draftPage.html, /needs a legitimate contact or source/);
    assert.match(draftPage.html, /<button class="button button--primary" type="submit">Submit for review/);
    // Submitted with no other detail: nothing else needs evidence.
    ok(await submitFirst(w, people.editor, place, { groups: [] }));
    const version = await openRow(w, place.location);
    const submission = await w.db.listingSubmission.findFirst({ where: { listingVersionId: version.id } });
    assert.deepEqual(submission.changedFields, ["reentryAcceptance"]);
    assert.equal(await w.db.sourceEvidence.count({ where: { listingVersionId: version.id } }), 0);
    // The reviewer sees the contact-or-source minimum met by that support, and publishes.
    const detail = await page(w, reviewPath(version.id), people.reviewer);
    assert.match(detail.html, /In the listing: current support for 1 proposed value\./);
    ok(await publishChanges(w, people.reviewer, version.id), "publish");
    const check = await w.db.listingReviewCheck.findFirst({ where: { submissionId: submission.id, checkKey: "CONTACT_OR_SOURCE" } });
    assert.deepEqual([check.observed.publicPhone, check.observed.publicWebsite, check.observed.evidenceRecords, check.observed.proposalSources], [false, false, 0, 1]);
    const live = await w.db.listingVersion.findUnique({ where: { id: version.id } });
    assert.deepEqual([live.status, live.publicPhone, live.publicWebsite, live.recurringCostState], ["PUBLISHED", null, null, "UNKNOWN"]);
    const fact = await w.db.listingReentryFact.findUnique({ where: { listingVersionId: version.id } });
    assert.deepEqual([fact.supportSourceType, fact.supportUrl], ["PUBLIC_WEBPAGE", "https://canyon-path-north.fictional-demo.example/reentry"]);

    // The same support once it has aged past 60 days is no longer a source, so nothing would remain: a new first listing
    // with only that is blocked. (A different location, so this one's publication is untouched.)
    ok(await record(w, people.manager, { name: "Canyon Path East Residence (fictional)" }));
    const east = await placeOf(w, "Canyon Path East Residence (fictional)");
    ok(await startFirst(w, people.editor, east));
    ok(await saveFirst(w, people.editor, east, source));
    w.advance(61 * DAY);
    const relogged = { ...people.editor, ...await w.login(people.editor.email, people.editor.password, people.editor.key) };
    const aged = await page(w, firstDraftPath(east), relogged);
    assert.match(aged.html, /needs a legitimate contact or source/);
    assert.equal((await submitFirst(w, relogged, east, { groups: [], whole: false })).status, 409);
  });

  it("refuses a reviewer who entered submitted values, on a first listing and on a revision draft; another reviewer decides", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    // The second reviewer is also an organization-wide listing editor (an explicit combination of roles).
    const reviewer2Id = await accountOf(w, people.reviewer2);
    await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: reviewer2Id, permissionGroup: "LISTING_EDITOR", scopeType: "ORGANIZATION", organizationId: ORG } });

    // First listing: the dual-role reviewer enters the overview, phone and rent; a colleague proposes reentry and submits.
    ok(await record(w, people.manager));
    const place = await placeOf(w);
    ok(await startFirst(w, people.reviewer2, place));
    ok(await saveFirst(w, people.reviewer2, place, DETAILS));
    ok(await saveFirst(w, people.editor, place, reentry(w)));
    ok(await submitFirst(w, people.editor, place));
    const version = await openRow(w, place.location);
    const edits = await w.db.listingDraftEdit.findMany({ where: { listingVersionId: version.id }, orderBy: { fieldKey: "asc" } });
    assert.deepEqual(edits.map((e) => [e.fieldKey, e.editorId]), [["publicPhone", reviewer2Id], ["recurringCost", reviewer2Id], ["summary", reviewer2Id]]);

    const own = await page(w, reviewPath(version.id), people.reviewer2);
    assert.match(own.html, /You entered values in these changes\./);
    assert.doesNotMatch(own.html, /Approve publication/);
    const refused = await publishChanges(w, people.reviewer2, version.id);
    assert.equal(refused.status, 409);
    assert.match(refused.html, /You entered values in these changes/);
    assert.equal((await returnChanges(w, people.reviewer2, version.id)).status, 409);
    assert.equal((await openRow(w, place.location)).status, "IN_REVIEW");
    // The database refuses it too, and the record of who entered what can't be changed while it is in review.
    const pending = await w.db.listingSubmission.findFirst({ where: { listingVersionId: version.id, outcome: "PENDING" } });
    await assert.rejects(w.db.listingSubmission.update({ where: { id: pending.id }, data: { outcome: "CHANGES_REQUESTED", decidedById: reviewer2Id, decidedAt: w.now(), decisionReason: "Fictional" } }), /value they entered/);
    await assert.rejects(w.db.listingDraftEdit.updateMany({ where: { listingVersionId: version.id }, data: { editorId: await accountOf(w, people.editor) } }), /only while their listing version is a DRAFT/);
    assert.equal(await w.db.listingReviewCheck.count({ where: { submissionId: pending.id } }), 0);
    ok(await publishChanges(w, people.reviewer, version.id), "another reviewer publishes");

    // Revision draft of a published listing (Canyon Path Residence): the dual-role reviewer enters the rent, a colleague submits.
    ok(await startRevision(w, people.reviewer2));
    ok(await saveRevision(w, people.reviewer2, COST));
    ok(await submitRevision(w, people.editor, { groups: ["recurringCost"] }));
    const revision = await openRow(w, CANYON_DRAFT_LOCATION);
    const refusedRevision = await publishChanges(w, people.reviewer2, revision.id);
    assert.equal(refusedRevision.status, 409);
    assert.match(refusedRevision.html, /You entered values in these changes/);
    ok(await publishChanges(w, people.reviewer, revision.id), "another reviewer publishes the revision");
  });
});
