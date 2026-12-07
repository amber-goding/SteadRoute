import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { ACCESS_LABELS } from "../src/catalog/accessibility.js";
import { AID_LABELS } from "../src/catalog/aid.js";
import { EMPLOYMENT_LABELS } from "../src/catalog/employment.js";
import { FAMILY_LABELS } from "../src/catalog/family.js";
import { FACT_TOPICS } from "../src/catalog/profile.js";
import { TRANSPORT_LABELS } from "../src/catalog/transportation.js";
import { WAIT_ACTIVITIES } from "../src/catalog/waits.js";
import {
  CHECK_LABELS, REQUIRED_CHECKS, confirmationPlan, evaluateMinimums, evidenceEligibility, evidenceFieldName, isEvidenceCurrent, parseEvidence, valueDigest,
} from "../src/provider/listing-review.js";
import { startTestServer } from "./helpers.js";
import { web } from "./enrollment-fixture.js";
import {
  ADMIN, COST, LOCATION, NO_REENTRY_SUPPORT, RIVERBEND, RIVERBEND_LOCATION, UPFRONT, allChecks, draftPath, grantEditor, openRow, page, phoenixDay, publishChanges, publishedRow,
  returnChanges, review, reviewPath, reviewTeam, saveDraft, send, setReentry, shownSnapshot, startDraft, submissionsOf, submit, submitted,
} from "./provider-review-fixture.js";

// Publication review of provider listing drafts in the fictional enrollment demo (PRD sections 8, 9, 23). The
// database is PGlite through Prisma and the real migrations: one connection, so simultaneous requests are
// serialized by this engine rather than racing between connections. Everything is fictional.
const DAY = 24 * 60 * 60 * 1000;
const DESERT_LOCATION = ids.programLocations.desert;
const BASE_CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const accountOf = async (w, person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
const count = (w, model, where = {}) => w.db[model].count({ where });
const json = (value) => JSON.stringify(value);
const NO_REENTRY_SUPPORT_UNKNOWN = { acceptance: "UNKNOWN", ...NO_REENTRY_SUPPORT };

// Everything a publication or a refusal must leave alone (or change exactly), as one comparable string.
const state = async (w) => json({
  versions: await w.db.listingVersion.findMany({ orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
  evidence: await w.db.sourceEvidence.findMany({ orderBy: { id: "asc" } }),
  submissions: await w.db.listingSubmission.findMany({ orderBy: { id: "asc" } }),
  checks: await w.db.listingReviewCheck.count(),
});

// A typed reentry acceptance row as the service reads it (listing_reentry_facts with its reviewer).
const reentryRow = (over = {}) => ({
  acceptance: "ACCEPTS", conditions: null, reviewedBy: { displayName: "Fictional Reviewer" }, reviewedAt: new Date("2026-11-19T17:00:00.000Z"),
  supportSourceType: "PROVIDER_CONFIRMATION", supportTitle: "Office confirmation (fictional)", supportUrl: null, supportDatedAt: new Date("2026-11-19T17:00:00.000Z"), ...over,
});

describe("review rule units", () => {
  const now = new Date("2026-12-07T19:00:00.000Z");
  const body = (over = {}) => ({
    [evidenceFieldName("recurringCost", "type")]: "PUBLIC_WEBPAGE", [evidenceFieldName("recurringCost", "title")]: "Rates page",
    [evidenceFieldName("recurringCost", "url")]: "https://rates.fictional-demo.example/a", [evidenceFieldName("recurringCost", "date")]: "2026-12-06", ...over,
  });
  it("binds evidence to the exact proposed value", () => {
    const a = { state: "CONFIRMED", minCents: 18000, maxCents: 18000, billingPeriod: "WEEKLY", basis: "PER_PERSON", note: null };
    assert.equal(valueDigest("recurringCost", a), valueDigest("recurringCost", { ...a }));
    assert.notEqual(valueDigest("recurringCost", a), valueDigest("recurringCost", { ...a, minCents: 18001, maxCents: 18001 }));
    assert.notEqual(valueDigest("recurringCost", a), valueDigest("upfrontCost", a));
    assert.notEqual(valueDigest("summary", null), valueDigest("summary", ""));
    assert.match(valueDigest("summary", "x"), /^[0-9a-f]{64}$/);
  });
  it("accepts only attributable, current evidence an editor can give", () => {
    const ok = parseEvidence(body(), ["recurringCost"], now);
    assert.deepEqual(ok.errors, {});
    assert.equal(ok.entries.recurringCost.sourceType, "PUBLIC_WEBPAGE");
    assert.equal(ok.entries.recurringCost.at.toISOString(), "2026-12-06T07:00:00.000Z");
    const bad = (over, field) => assert.ok(parseEvidence(body(over), ["recurringCost"], now).errors[evidenceFieldName("recurringCost", field)], JSON.stringify(over));
    bad({ [evidenceFieldName("recurringCost", "type")]: "REVIEWER_CONTACT" }, "type");
    bad({ [evidenceFieldName("recurringCost", "type")]: "" }, "type");
    bad({ [evidenceFieldName("recurringCost", "title")]: "" }, "title");
    bad({ [evidenceFieldName("recurringCost", "title")]: "x".repeat(301) }, "title");
    bad({ [evidenceFieldName("recurringCost", "url")]: "" }, "url");
    bad({ [evidenceFieldName("recurringCost", "url")]: "ftp://rates.example/a" }, "url");
    bad({ [evidenceFieldName("recurringCost", "type")]: "PROVIDER_CONFIRMATION" }, "url");
    for (const date of ["", "2026-12-08", "2026-13-01", "2026-02-30", "12/06/2026", "2026-10-01", "2026-12-07T10:00"]) bad({ [evidenceFieldName("recurringCost", "date")]: date }, "date");
    assert.deepEqual(parseEvidence(body({ [evidenceFieldName("recurringCost", "title")]: ["a", "b"] }), ["recurringCost"], now).errors[evidenceFieldName("recurringCost", "title")], "Enter a single value.");
  });
  it("re-checks a recorded evidence row's eligibility against the clock, with the same date rule as entry", () => {
    const row = (over = {}) => ({
      sourceType: "PUBLIC_WEBPAGE", sourceTitle: "Rates page (fictional)", sourceUrl: "https://rates.fictional-demo.example/a", recordedBy: { displayName: "Fictional Editor" },
      confirmedAt: null, retrievedAt: new Date("2026-12-06T07:00:00.000Z"), ...over,
    });
    assert.deepEqual(evidenceEligibility(row(), now), { ok: true });
    // The window is the same one the entry form enforces: a date is current while it is after now minus 60 days.
    const edge = new Date(+now - 60 * DAY);
    assert.equal(isEvidenceCurrent(new Date(+edge + 1), now), true);
    assert.equal(isEvidenceCurrent(edge, now), false);
    assert.equal(isEvidenceCurrent(new Date(+now + 1), now), false);
    assert.equal(evidenceEligibility(row({ retrievedAt: edge }), now).problem, "expired");
    assert.equal(evidenceEligibility(row({ retrievedAt: new Date(+now + DAY) }), now).problem, "future");
    assert.equal(evidenceEligibility(row({ retrievedAt: null }), now).problem, "undated");
    assert.equal(evidenceEligibility(row({ recordedBy: null }), now).problem, "unattributed");
    assert.equal(evidenceEligibility(row({ sourceTitle: " " }), now).problem, "untitled");
    assert.equal(evidenceEligibility(row({ sourceUrl: null }), now).problem, "unaddressed");
    assert.equal(evidenceEligibility(row({ sourceUrl: "http://localhost/admin" }), now).problem, "unaddressed");
    assert.equal(evidenceEligibility(row({ sourceType: "REVIEWER_CONTACT" }), now).problem, "untyped");
    // A provider confirmation is dated by its confirmation date, and the same window applies to it.
    const confirmation = (at) => row({ sourceType: "PROVIDER_CONFIRMATION", sourceUrl: null, retrievedAt: null, confirmedAt: at });
    assert.equal(evidenceEligibility(confirmation(new Date(+now - 59 * DAY)), now).ok, true);
    assert.equal(evidenceEligibility(confirmation(new Date(+now - 61 * DAY)), now).problem, "expired");
  });
  it("evaluates the publication minimums from structured values only", () => {
    const base = {
      program: { name: "Program", category: "SOBER_LIVING" }, organization: { legalName: "Org", status: "ACTIVE" }, location: { city: "Kingman", state: "AZ" },
      reentry: reentryRow(), version: { publicPhone: null, publicWebsite: null }, evidenceCount: 1,
    };
    assert.ok(Object.values(evaluateMinimums(base)).every((m) => m.met));
    const met = (over, key) => evaluateMinimums({ ...base, ...over })[key].met;
    assert.equal(met({ location: { city: "Kingman", state: "CA" } }, "ARIZONA_LOCATION"), false);
    assert.equal(met({ location: { city: " ", state: "AZ" } }, "ARIZONA_LOCATION"), false);
    assert.equal(met({ organization: { legalName: "Org", status: "INACTIVE" } }, "IDENTITY"), false);
    assert.equal(met({ program: { name: " ", category: "SOBER_LIVING" } }, "IDENTITY"), false);
    assert.equal(met({ program: { name: "P", category: "OTHER" } }, "CATEGORY"), false);
    // Reentry acceptance is the typed value with its support: only a positive value, attributed and supported, permits publication.
    assert.equal(met({ reentry: null }, "REENTRY_ACCEPTANCE"), false);
    assert.equal(met({ reentry: reentryRow({ acceptance: "UNKNOWN" }) }, "REENTRY_ACCEPTANCE"), false);
    assert.equal(met({ reentry: reentryRow({ acceptance: "DOES_NOT_ACCEPT" }) }, "REENTRY_ACCEPTANCE"), false, "confirmed negative acceptance blocks");
    assert.match(evaluateMinimums({ ...base, reentry: reentryRow({ acceptance: "DOES_NOT_ACCEPT" }) }).REENTRY_ACCEPTANCE.reason, /recorded as not accepted/);
    assert.equal(met({ reentry: reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "After an intake call" }) }, "REENTRY_ACCEPTANCE"), true);
    assert.equal(met({ reentry: reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "  " }) }, "REENTRY_ACCEPTANCE"), false, "conditions are required where acceptance depends on them");
    assert.equal(met({ reentry: reentryRow({ reviewedBy: null }) }, "REENTRY_ACCEPTANCE"), false, "a value nobody is recorded as reviewing is not support");
    assert.equal(met({ reentry: reentryRow({ supportSourceType: null }) }, "REENTRY_ACCEPTANCE"), false);
    assert.equal(met({ reentry: reentryRow({ supportTitle: " " }) }, "REENTRY_ACCEPTANCE"), false);
    assert.equal(met({ reentry: reentryRow({ supportDatedAt: null }) }, "REENTRY_ACCEPTANCE"), false);
    // The statement's wording is not an input at all: a CONFIRMED statement does not become acceptance.
    assert.equal(met({ reentry: { state: "CONFIRMED", statement: "Accepts people returning from prison." } }, "REENTRY_ACCEPTANCE"), false);
    assert.equal(met({ reentry: { ...reentryRow({ acceptance: "UNKNOWN" }), statement: "We accept everyone released from prison" } }, "REENTRY_ACCEPTANCE"), false);
    // The stored observation shows the value, its conditions, who recorded it and what supports it.
    const observed = evaluateMinimums({ ...base, reentry: reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "After an intake call" }) }).REENTRY_ACCEPTANCE.observed;
    assert.deepEqual([observed.acceptance, observed.conditions, observed.reviewedBy, observed.support.type], ["ACCEPTS_WITH_CONDITIONS", "After an intake call", "Fictional Reviewer", "PROVIDER_CONFIRMATION"]);
    assert.equal(met({ evidenceCount: 0 }, "CONTACT_OR_SOURCE"), false);
    assert.equal(met({ evidenceCount: 0, version: { publicPhone: "928-555-0100", publicWebsite: null } }, "CONTACT_OR_SOURCE"), true);
  });
  it("starts the freshness clock only from a valid confirmation, never from review delay", () => {
    const base = { lastValidConfirmationAt: new Date("2026-11-19T17:00:00.000Z") };
    const plan = (over) => confirmationPlan({ listingType: "PROVIDER_MANAGED", base, confirmsWholeListing: false, submittedAt: new Date("2026-12-06T17:00:00.000Z"), reviewerWhole: false, now, ...over });
    assert.deepEqual([plan().basis, plan().at.toISOString()], ["CARRIED_FORWARD", "2026-11-19T17:00:00.000Z"]);
    assert.deepEqual([plan({ confirmsWholeListing: true }).basis, plan({ confirmsWholeListing: true }).at.toISOString()], ["PROVIDER_ATTESTATION", "2026-12-06T17:00:00.000Z"]);
    assert.equal(plan({ reviewerWhole: true }).basis, "CARRIED_FORWARD", "a reviewer's whole-listing review does not renew a provider-managed listing");
    const expired = plan({ confirmsWholeListing: true, submittedAt: new Date("2026-10-01T00:00:00.000Z") });
    assert.equal(expired.basis, "CARRIED_FORWARD");
    assert.equal(expired.notes.length, 1);
    assert.deepEqual([plan({ listingType: "RESEARCH", reviewerWhole: true }).basis, plan({ listingType: "RESEARCH", reviewerWhole: true }).at.toISOString()], ["REVIEWER_REVIEW", now.toISOString()]);
    assert.equal(plan({ listingType: "RESEARCH", confirmsWholeListing: true }).basis, "CARRIED_FORWARD", "a research listing has no provider confirmation to give");
    assert.deepEqual(confirmationPlan({ listingType: "RESEARCH", base: { lastValidConfirmationAt: new Date(+now - 61 * DAY) }, reviewerWhole: true, now }), { ok: false, overdue: true });
    assert.deepEqual(confirmationPlan({ listingType: "RESEARCH", base: { lastValidConfirmationAt: null }, reviewerWhole: true, now }), { ok: false, overdue: true });
  });
});

describe("submitting a draft for review", () => {
  it("submits the exact draft and revision, locks it, records evidence for exactly the proposed value and leaves participants on the published version", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, editor2 } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const before = await openRow(w);
    const copied = await w.db.sourceEvidence.findMany({ where: { listingVersionId: before.id, fieldKey: "recurringCost" } });
    assert.equal(copied.length, 1, "the seeded evidence for the old cost was copied into the draft");
    assert.equal(copied[0].valueDigest, null, "copied evidence carries no digest, so it certifies nothing proposed");

    const response = await submit(w, editor);
    assert.equal(response.status, 200);
    assert.match(response.html, /Draft 3 submitted for review\. Changed: Mandatory recurring housing cost\./);
    const row = await openRow(w);
    assert.equal(row.status, "IN_REVIEW");
    assert.equal(row.revision, before.revision, "submitting does not change the saved revision");
    assert.equal(row.lastValidConfirmationAt, null);
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual(
      [submission.outcome, submission.submittedRevision, submission.changedFields, submission.attestationConfirmed, submission.confirmsWholeListing, submission.submittedById, submission.baseVersionId],
      ["PENDING", before.revision, ["recurringCost"], true, false, await accountOf(w, editor), (await publishedRow(w)).id],
    );
    const proposal = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id, valueDigest: { not: null } } });
    assert.equal(proposal.length, 1);
    assert.deepEqual([proposal[0].fieldKey, proposal[0].recordedById, proposal[0].sourceType, proposal[0].reviewedAt], ["recurringCost", await accountOf(w, editor), "PROVIDER_CONFIRMATION", null]);
    assert.ok(proposal[0].confirmedAt);
    assert.equal(proposal[0].valueDigest, valueDigest("recurringCost", { state: "CONFIRMED", minCents: 18000, maxCents: 18000, billingPeriod: "WEEKLY", basis: "PER_PERSON", note: null }));

    // Locked: nothing edits, replaces or resubmits it while it is in review, and the page says so.
    const locked = await state(w);
    assert.equal((await saveDraft(w, editor, { summary: "Edited while in review" }, { revision: row.revision })).status, 409);
    assert.equal((await saveDraft(w, editor2, { summary: "Edited by a colleague" }, { revision: row.revision })).status, 409);
    assert.equal((await startDraft(w, editor2)).status, 409);
    assert.equal((await submit(w, editor, { groups: [] })).status, 409);
    assert.equal(await state(w), locked);
    const view = await page(w, draftPath(), editor);
    assert.match(view.html, /In review\. Locked against editing\./);
    assert.equal(view.html.includes("Save draft"), false);
    assert.equal((await publishedRow(w)).recurringCostMaxCents, 17500);
  });

  it("refuses an unattested submission and unsupported, unsafe, stale or future-dated evidence, and writes nothing", async (t) => {
    const w = await web(t);
    const { editor } = await reviewTeam(w);
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const before = await state(w);
    const f = (part) => evidenceFieldName("recurringCost", part);
    const day = (n) => phoenixDay(new Date(+w.now() + n * DAY));
    const cases = [
      ["no attestation", { attest: false }, /Confirm that these changes are accurate/],
      ["no evidence type", { over: { [f("type")]: "" } }, /Choose what supports this change/],
      ["a reviewer-only source type", { over: { [f("type")]: "REVIEWER_CONTACT" } }, /Choose what supports this change/],
      ["no description", { over: { [f("title")]: "" } }, /Describe the source/],
      ["a multi-line description", { over: { [f("title")]: "one\ntwo" } }, /one line/],
      ["a public page without an address", { over: { [f("type")]: "PUBLIC_WEBPAGE", [f("url")]: "" } }, /public web address of the page/],
      ["a provider confirmation with an address", { over: { [f("url")]: "https://rates.fictional-demo.example/a" } }, /no web address/],
      ["a javascript address", { over: { [f("type")]: "PUBLIC_DOCUMENT", [f("url")]: "javascript:alert(1)" } }, /public web address starting with http/],
      ["an internal address", { over: { [f("type")]: "PUBLIC_WEBPAGE", [f("url")]: "https://intranet/rates" } }, /public web address starting with http/],
      ["a future date", { over: { [f("date")]: day(1) } }, /can't be in the future/],
      ["a stale date", { over: { [f("date")]: day(-61) } }, /last 60 days/],
      ["a malformed date", { over: { [f("date")]: "12/05/2026" } }, /YYYY-MM-DD/],
      ["an impossible date", { over: { [f("date")]: "2026-02-30" } }, /real date/],
    ];
    for (const [label, args, pattern] of cases) {
      const response = await submit(w, editor, args);
      assert.equal(response.status, 400, label);
      assert.match(response.html, pattern, label);
      assert.match(response.html, /Nothing was saved or submitted/, label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    // The values typed into the form come back, so nothing is lost.
    const again = await submit(w, editor, { over: { [f("title")]: "", [f("date")]: day(0) } });
    assert.equal(again.status, 400);
    assert.ok(again.html.includes(`value="${day(0)}"`));
    assert.equal((await submit(w, editor, { over: { [f("type")]: "PUBLIC_DOCUMENT", [f("url")]: "https://docs.fictional-demo.example/rates.pdf" } })).status, 200);
    const [proposal] = await w.db.sourceEvidence.findMany({ where: { listingVersionId: (await openRow(w)).id, valueDigest: { not: null } } });
    assert.deepEqual([proposal.sourceType, proposal.sourceUrl, proposal.confirmedAt, proposal.retrievedAt.toISOString()], ["PUBLIC_DOCUMENT", "https://docs.fictional-demo.example/rates.pdf", null, new Date(`${day(0)}T07:00:00.000Z`).toISOString()]);
  });

  it("refuses non-editors, other programs, forged tokens, stale drafts and revisions, and a draft with no changes", async (t) => {
    const w = await web(t);
    const { editor, manager, intake, reviewer } = await reviewTeam(w);
    assert.equal((await startDraft(w, editor)).status, 200);
    const unchanged = await submit(w, editor, { groups: [] });
    assert.equal(unchanged.status, 409);
    assert.match(unchanged.html, /Nothing to review: this draft has no changes from base version 2/);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const before = await state(w);
    for (const actor of [manager, intake, reviewer]) assert.equal((await submit(w, actor)).status, 403, "only a listing editor submits");
    assert.equal((await submit(w, editor, { csrf: w.ptoken("draft-submit", LOCATION, manager.session) })).status, 403);
    assert.equal((await submit(w, editor, { csrf: w.ptoken("draft-save", LOCATION, editor.session) })).status, 403, "a token for another action is refused");
    assert.equal((await submit(w, editor, { location: DESERT_LOCATION })).status, 403, "another program's location");
    assert.equal((await send(w, `${draftPath()}/submit`, undefined, { csrf: "x" })).status, 401);
    assert.equal((await submit(w, editor, { draftId: "00000000-0000-4000-8000-000000000000" })).status, 409);
    assert.equal((await submit(w, editor, { draftId: "not-an-id" })).status, 409);
    assert.equal((await submit(w, editor, { draftId: "" })).status, 409);
    const stale = await submit(w, editor, { revision: 1 });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /saved by someone else/);
    assert.equal((await submit(w, editor, { revision: "" })).status, 409);
    assert.equal((await submit(w, editor, { revision: "2abc" })).status, 409);
    assert.equal(await state(w), before, "no refusal wrote anything");
  });

  it("refuses a submission whose base publication moved or whose listing is overdue, and says why", async (t) => {
    const w = await web(t);
    const { editor } = await reviewTeam(w);
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const base = await publishedRow(w);
    // Overdue: reinstatement is not built, so changes to an overdue listing can't be submitted.
    await w.db.listingVersion.update({ where: { id: base.id }, data: { lastValidConfirmationAt: new Date(+w.now() - 61 * DAY) } });
    const overdue = await submit(w, editor);
    assert.equal(overdue.status, 409);
    assert.match(overdue.html, /past its 60-day freshness date/);
    assert.match(overdue.html, /reinstatement/);
    assert.match((await page(w, draftPath(), editor)).html, /past its 60-day freshness date/);
    assert.equal((await openRow(w)).status, "DRAFT");
    assert.equal(await count(w, "listingSubmission"), 0);
    // Moved: another version was published after this draft started.
    await w.db.listingVersion.update({ where: { id: base.id }, data: { lastValidConfirmationAt: BASE_CONFIRMED } });
    await w.db.listingVersion.update({ where: { id: base.id }, data: { status: "SUPERSEDED" } });
    await w.db.listingVersion.create({ data: {
      programLocationId: LOCATION, versionNumber: 9, listingType: "PROVIDER_MANAGED", status: "PUBLISHED", reviewedById: base.reviewedById, reviewedAt: BASE_CONFIRMED,
      publishedById: base.reviewedById, publishedAt: BASE_CONFIRMED, lastValidConfirmationAt: BASE_CONFIRMED,
    } });
    const moved = await submit(w, editor);
    assert.equal(moved.status, 409);
    assert.match(moved.html, /published listing changed after this draft started/);
    assert.equal(await count(w, "listingSubmission"), 0);
    assert.equal((await openRow(w)).status, "DRAFT");
  });

  it("lets two simultaneous submissions of one draft produce exactly one submission", async (t) => {
    const w = await web(t);
    const { editor, editor2 } = await reviewTeam(w);
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const results = await Promise.all([submit(w, editor), submit(w, editor2)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await count(w, "listingSubmission"), 1);
    assert.equal(await count(w, "sourceEvidence", { valueDigest: { not: null } }), 1);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
  });
});

describe("the reviewer's queue and detail", () => {
  it("is open only to designated reviewers and shows proposals, attribution, evidence, unknowns, minimums and participation", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, manager, intake, reviewer, reviewer2 } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const draftId = (await openRow(w)).id;
    // A draft that was never submitted is not in review and is not visible to a reviewer.
    assert.match((await page(w, reviewPath(), reviewer)).html, /No listing changes are waiting for review/);
    assert.equal((await review(w, reviewer, draftId)).status, 403);
    assert.equal((await submit(w, editor)).status, 200);

    const before = await state(w);
    for (const actor of [editor, manager, intake, w.admin]) {
      assert.equal((await page(w, reviewPath(), actor)).status, 403);
      assert.equal((await review(w, actor, draftId)).status, 403);
      assert.equal((await publishChanges(w, actor, draftId)).status, 403);
      assert.equal((await returnChanges(w, actor, draftId)).status, 403);
    }
    assert.notEqual((await page(w, reviewPath(), reviewer, w.outside)).status, 200, "outside the approved workstation");
    for (const id of ["not-an-id", "00000000-0000-4000-8000-000000000000", LOCATION]) assert.equal((await review(w, reviewer, id)).status, 403, id);
    assert.equal(await state(w), before);

    const queue = await page(w, reviewPath(), reviewer);
    assert.equal(queue.status, 200);
    assert.match(queue.html, /Canyon Path Residence · Bullhead City, AZ · draft 3/);
    assert.match(queue.html, /Submitted by Fictional Editor One/);
    const detail = (await review(w, reviewer2, draftId)).html;
    assert.match(detail, /Provider-managed listing\. Publishing does not change this label/);
    assert.match(detail, /Fictional Editor One, a verified listing editor when they submitted/);
    assert.match(detail, /Base version<\/dt><dd>Version 2 \(published when the draft started\)/);
    assert.match(detail, /Published now<\/dt><dd>Version 2, last confirmed/);
    assert.match(detail, /Base version 2<\/dt><dd>\$175 a week/);
    assert.match(detail, /Proposed<\/dt><dd>\$180 a week/);
    assert.match(detail, /Proposed by<\/dt><dd>Fictional Editor One on /);
    assert.match(detail, /Evidence for this value<\/dt><dd>\s*Provider confirmation · Rate sheet from the program office for recurringCost \(fictional\) · dated /);
    assert.match(detail, /recorded by Fictional Editor One/);
    assert.match(detail, /Evidence carried over from the base version/);
    assert.match(detail, /evidence for the old value does not support the new one|Evidence for the old value does not support the new one/i);
    assert.match(detail, /Not yet confirmed<\/h2>/);
    assert.match(detail, /Inquiries off, applications off\. Publication leaves all of this unchanged/);
    for (const label of ["Program and organization identity", "Arizona location", "Program category", "Reentry acceptance", "Legitimate contact or source details"]) assert.ok(detail.includes(label), label);
    assert.match(detail, /Bullhead City, AZ/);
    assert.match(detail, /Review history/);
    assert.match(detail, /Waiting for review/);
    assert.equal(detail.includes("Fictional Editor Two"), false);
    assert.match(detail, /Approve publication/);
    // The same page for the editor who submitted it: nothing to decide, and nothing leaks from other listings.
    assert.equal(detail.includes("Riverbend"), false);
  });

  it("shows a reviewer who submitted the changes a read-only page, and refuses their own decision", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer, reviewer2 } = people;
    await grantEditor(w, reviewer);
    assert.equal((await startDraft(w, reviewer)).status, 200);
    assert.equal((await saveDraft(w, reviewer, COST)).status, 200);
    assert.equal((await submit(w, reviewer)).status, 200);
    const id = (await openRow(w)).id;
    const own = await review(w, reviewer, id);
    assert.match(own.html, /You submitted these changes/);
    assert.equal(own.html.includes("Approve publication"), false);
    assert.equal(own.html.includes("Return for changes"), false);
    const before = await state(w);
    const published = await publishChanges(w, reviewer, id);
    assert.equal(published.status, 409);
    assert.match(published.html, /another designated reviewer must decide/);
    assert.equal((await returnChanges(w, reviewer, id)).status, 409);
    assert.equal(await state(w), before);
    assert.equal((await publishChanges(w, reviewer2, id)).status, 200);
  });
});

describe("requesting changes", () => {
  it("returns the draft with a reason at a new revision, keeps the history, and resubmission needs evidence only for changed values", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer, reviewer2 } = people;
    const row = await submitted(w, people);
    const before = await state(w);
    for (const reason of ["", "   ", "x".repeat(501), "two\nlines"]) {
      const refused = await returnChanges(w, reviewer, row.id, { reason });
      assert.equal(refused.status, 400, JSON.stringify(reason));
      assert.match(refused.html, /Enter a reason of up to 500 characters on one line/);
    }
    assert.equal(await state(w), before, "a refused decision writes nothing");

    const returned = await returnChanges(w, reviewer, row.id, { reason: "Please confirm the weekly amount with the office." });
    assert.equal(returned.status, 200);
    assert.match(returned.html, /Changes requested for draft 3/);
    const back = await openRow(w);
    assert.deepEqual([back.status, back.revision, back.reviewedById, back.lastValidConfirmationAt], ["DRAFT", row.revision + 1, null, null]);
    const [first] = await submissionsOf(w, row.id);
    assert.deepEqual(
      [first.outcome, first.decidedById, first.decisionReason, first.appliedConfirmationAt, first.confirmationBasis],
      ["CHANGES_REQUESTED", await accountOf(w, reviewer), "Please confirm the weekly amount with the office.", null, null],
    );
    assert.equal(await count(w, "listingReviewCheck"), 0);
    assert.equal((await publishedRow(w)).recurringCostMaxCents, 17500, "participants still see the published version");
    // The editor reads the reason on the draft page and the listing page.
    const draftPage = (await page(w, draftPath(), editor)).html;
    assert.match(draftPage, /A reviewer returned these changes/);
    assert.match(draftPage, /Please confirm the weekly amount with the office\./);
    assert.match((await page(w, `/provider/programs/${ids.programs.canyon}/listing`, editor)).html, /A reviewer returned draft 3 with a reason/);
    // A form built before the review (the old revision) can no longer save over the returned draft.
    assert.equal((await saveDraft(w, editor, { summary: "Old page" }, { revision: row.revision })).status, 409);
    // The editor changes the upfront cost and resubmits. The recurring cost is unchanged since its evidence was recorded.
    assert.equal((await saveDraft(w, editor, UPFRONT)).status, 200);
    const unsupported = await submit(w, editor, { groups: [] });
    assert.equal(unsupported.status, 400);
    assert.match(unsupported.html, /Choose what supports this change/);
    assert.equal(unsupported.html.includes("Evidence is recorded for this exact value"), true, "the recurring evidence is kept");
    assert.equal((await submit(w, editor, { groups: ["upfrontCost"] })).status, 200);
    const all = await submissionsOf(w, row.id);
    assert.deepEqual(all.map((s) => s.outcome), ["CHANGES_REQUESTED", "PENDING"]);
    assert.deepEqual(all[1].changedFields, ["recurringCost", "upfrontCost"]);
    assert.equal(all[1].submittedRevision, row.revision + 2);
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: row.id, valueDigest: { not: null } }), 2);
    const history = (await review(w, reviewer2, row.id)).html;
    assert.match(history, /Changes requested<\/strong> · draft revision 2/);
    assert.match(history, /Reason: Please confirm the weekly amount with the office\./);
    assert.match(history, /Waiting for review<\/strong> · draft revision 4/);
  });

  it("keeps evidence for an abandoned value out of the published version", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer, reviewer2 } = people;
    const title = (text) => ({ [evidenceFieldName("recurringCost", "title")]: text });
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    assert.equal((await submit(w, editor, { over: title("Round one sheet") })).status, 200);
    const id = (await openRow(w)).id;
    assert.equal((await returnChanges(w, reviewer, id)).status, 200);
    assert.equal((await saveDraft(w, editor, { recurringAmount: "185" })).status, 200);
    // The earlier evidence belonged to $180; it does not satisfy $185, so new evidence is demanded.
    const missing = await submit(w, editor, { groups: [] });
    assert.equal(missing.status, 400);
    assert.equal((await submit(w, editor, { over: title("Round two sheet") })).status, 200);
    const detail = (await review(w, reviewer2, id)).html;
    assert.match(detail, /Round two sheet/);
    assert.match(detail, /1 earlier evidence record for a different value of this field are kept for history/);
    assert.equal(detail.match(/Evidence for this value<\/dt><dd>[\s\S]*?<\/dd>/)[0].includes("Round one sheet"), false);
    assert.equal((await publishChanges(w, reviewer2, id)).status, 200);
    const rows = await w.db.sourceEvidence.findMany({ where: { listingVersionId: id, fieldKey: "recurringCost" }, orderBy: { createdAt: "asc" } });
    const status = Object.fromEntries(rows.map((r) => [r.sourceTitle ?? "copied", r.withdrawnAt !== null]));
    assert.deepEqual(status, { copied: true, "Round one sheet": true, "Round two sheet": false });
    const pub = await startTestServer({ catalog: createDatabaseCatalog(async () => w.db, { clock: () => w.now() }) });
    t.after(pub.close);
    const profile = await (await fetch(`${pub.baseUrl}/programs/${LOCATION}`)).text();
    assert.ok(profile.includes("Round two sheet"));
    assert.equal(profile.includes("Round one sheet"), false);
    assert.ok(profile.includes("$185"));
    assert.equal(profile.includes("$175"), false, "the old cost's evidence is not shown beside the new cost");
  });
});

describe("publishing", () => {
  it("publishes exactly the reviewed content atomically, supersedes the old version, preserves history and leaves participation alone", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer } = people;
    const row = await submitted(w, people);
    const base = await publishedRow(w);
    const participation = json(await w.db.programLocation.findMany({ orderBy: { id: "asc" } }));
    const baseEvidence = json(await w.db.sourceEvidence.findMany({ where: { listingVersionId: base.id }, orderBy: { id: "asc" } }));
    const baseFacts = json(await w.db.listingFact.findMany({ where: { listingVersionId: base.id }, orderBy: { id: "asc" } }));
    const copiedFactCount = await count(w, "listingFact", { listingVersionId: row.id });
    const draftEdits = await w.db.listingDraftEdit.findMany({ where: { listingVersionId: row.id } });

    // A whole-listing review posted for a provider-managed listing is not an option and is ignored.
    const published = await publishChanges(w, reviewer, row.id, { checks: allChecks({ check_WHOLE_LISTING_REVIEW: "yes" }) });
    assert.equal(published.status, 200);
    assert.match(published.html, /Version 3 is published for Canyon Path Residence, replacing version 2/);
    assert.match(published.html, /Participation and inquiry and application settings are unchanged/);

    const live = await publishedRow(w);
    assert.equal(live.id, row.id);
    assert.deepEqual([live.versionNumber, live.status, live.recurringCostMinCents, live.recurringCostMaxCents, live.recurringBillingPeriod, live.listingType], [3, "PUBLISHED", 18000, 18000, "WEEKLY", "PROVIDER_MANAGED"]);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
    const old = await w.db.listingVersion.findUnique({ where: { id: base.id } });
    assert.deepEqual([old.status, old.recurringCostMaxCents, old.summary, old.lastValidConfirmationAt.toISOString()], ["SUPERSEDED", 17500, base.summary, BASE_CONFIRMED.toISOString()]);
    // The freshness clock is the base version's valid confirmation, carried forward: not the publication time.
    assert.equal(live.lastValidConfirmationAt.toISOString(), BASE_CONFIRMED.toISOString());
    assert.ok(live.lastValidConfirmationAt < live.publishedAt);
    assert.deepEqual([live.reviewedById, live.publishedById], [await accountOf(w, reviewer), await accountOf(w, reviewer)]);
    assert.equal(+live.reviewedAt, +live.publishedAt);
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual(
      [submission.outcome, submission.decidedById, submission.confirmationBasis, submission.appliedConfirmationAt.toISOString()],
      ["PUBLISHED", await accountOf(w, reviewer), "CARRIED_FORWARD", BASE_CONFIRMED.toISOString()],
    );
    const checks = await w.db.listingReviewCheck.findMany({ where: { submissionId: submission.id }, orderBy: { checkKey: "asc" } });
    assert.deepEqual(checks.map((c) => c.checkKey), [...REQUIRED_CHECKS].sort());
    assert.ok(checks.every((c) => c.reviewerId === submission.decidedById));
    const observed = Object.fromEntries(checks.map((c) => [c.checkKey, c.observed]));
    assert.deepEqual(observed.REENTRY_ACCEPTANCE, {
      acceptance: "ACCEPTS", conditions: null, reviewedBy: "Fictional SteadRoute Reviewer", reviewedAt: BASE_CONFIRMED.toISOString(),
      support: { type: "PROVIDER_CONFIRMATION", title: "Canyon Path office confirmation of reentry acceptance (fictional)", url: null, datedAt: BASE_CONFIRMED.toISOString() },
    });
    assert.deepEqual(observed.ARIZONA_LOCATION, { city: "Bullhead City", state: "AZ" });
    assert.deepEqual(observed.CHANGES_AND_EVIDENCE.changed, ["recurringCost"]);
    // Participation, the superseded version's evidence and facts, and attribution are preserved.
    assert.equal(json(await w.db.programLocation.findMany({ orderBy: { id: "asc" } })), participation);
    assert.equal(json(await w.db.sourceEvidence.findMany({ where: { listingVersionId: base.id }, orderBy: { id: "asc" } })), baseEvidence);
    assert.equal(json(await w.db.listingFact.findMany({ where: { listingVersionId: base.id }, orderBy: { id: "asc" } })), baseFacts);
    assert.equal(await count(w, "listingFact", { listingVersionId: live.id }), copiedFactCount);
    assert.equal(json(await w.db.listingDraftEdit.findMany({ where: { listingVersionId: row.id } })), json(draftEdits));
    // Evidence: the proposal's is reviewed; the copied evidence for the old cost no longer applies to this version.
    const evidence = await w.db.sourceEvidence.findMany({ where: { listingVersionId: live.id, fieldKey: "recurringCost" } });
    const [proposal] = evidence.filter((e) => e.valueDigest);
    assert.deepEqual([proposal.reviewedById, proposal.withdrawnAt, proposal.reviewedValue.value.minCents], [await accountOf(w, reviewer), null, 18000]);
    assert.ok(evidence.filter((e) => !e.valueDigest).every((e) => e.withdrawnAt));
    // Nothing is decided twice.
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 409);
    assert.equal((await returnChanges(w, reviewer, row.id)).status, 409);
    assert.equal((await submit(w, editor, { groups: [] })).status, 409);
    assert.equal((await page(w, draftPath(), editor)).html.includes("In review. Locked"), false);
  });

  it("refuses publication, with the exact reason and no partial write, until every minimum is confirmed in the listing and by the reviewer", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const row = await submitted(w, people);
    const statement = await w.db.listingFact.findFirst({ where: { listingVersionId: row.id, factKey: "REENTRY_ACCEPTANCE" } });
    assert.equal(statement.state, "CONFIRMED", "the reviewed wording says it accepts people returning, which stays CONFIRMED throughout and is never what decides");
    const typedBefore = await w.db.listingReentryFact.findUnique({ where: { listingVersionId: row.id } });
    assert.equal(typedBefore.acceptance, "ACCEPTS", "the typed value was copied from the published base, not derived from the wording");
    const refuse = async (label, pattern, key) => {
      const before = await state(w);
      const response = await publishChanges(w, reviewer, row.id);
      assert.equal(response.status, 400, label);
      assert.match(response.html, pattern, label);
      assert.ok(response.html.includes(CHECK_LABELS[key]), label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
      assert.equal((await openRow(w)).status, "IN_REVIEW");
    };

    // Content edited behind the submission's back no longer matches what was submitted, so it can't be published.
    const submittedSummary = (await openRow(w)).summary;
    await w.db.listingVersion.update({ where: { id: row.id }, data: { summary: "Changed after it was submitted." } });
    const tampered = await publishChanges(w, reviewer, row.id);
    assert.equal(tampered.status, 409);
    assert.match(tampered.html, /no longer matches what was submitted/);
    await w.db.listingVersion.update({ where: { id: row.id }, data: { summary: submittedSummary } });

    // Reentry acceptance: the typed value decides. Unknown, missing and confirmed-negative all block, however the
    // reviewed wording reads.
    await setReentry(w, row.id, NO_REENTRY_SUPPORT_UNKNOWN);
    await refuse("reentry unknown", /Reentry acceptance is not yet confirmed in this listing/, "REENTRY_ACCEPTANCE");
    assert.match((await review(w, reviewer, row.id)).html, /Reentry acceptance: Not yet confirmed/);
    await w.db.listingReentryFact.delete({ where: { listingVersionId: row.id } });
    await refuse("reentry missing", /Reentry acceptance is not yet confirmed in this listing/, "REENTRY_ACCEPTANCE");
    await setReentry(w, row.id, { acceptance: "DOES_NOT_ACCEPT" });
    await refuse("reentry confirmed negative", /Reentry acceptance is recorded as not accepted/, "REENTRY_ACCEPTANCE");
    const negative = (await review(w, reviewer, row.id)).html;
    assert.match(negative, /Reentry acceptance: Not yet confirmed/);
    assert.match(negative, /Does not accept people returning from incarceration/);
    assert.equal((await w.db.listingFact.findFirst({ where: { listingVersionId: row.id, factKey: "REENTRY_ACCEPTANCE" } })).state, "CONFIRMED", "the public wording was never what decided");
    // A positive value without its reviewer and support can't even be stored.
    await assert.rejects(setReentry(w, row.id, { acceptance: "ACCEPTS", ...NO_REENTRY_SUPPORT }), (error) => /support_check|constraint/i.test(String(error.message)));
    // Restore the copied value.
    await setReentry(w, row.id, { acceptance: typedBefore.acceptance });

    // Arizona location and identity.
    await w.db.location.update({ where: { id: ids.locations.canyon }, data: { state: "NV" } });
    await refuse("not Arizona", /The listing's location is not recorded as a city in Arizona/, "ARIZONA_LOCATION");
    await w.db.location.update({ where: { id: ids.locations.canyon }, data: { state: "AZ" } });
    await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } });
    await refuse("inactive organization", /not all recorded/, "IDENTITY");
    await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "ACTIVE" } });

    // Contact or source: no phone, no website and every evidence record withdrawn.
    const evidenceRows = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id, withdrawnAt: null }, select: { id: true } });
    const website = (await publishedRow(w)).publicWebsite;
    const versions = [row.id, (await publishedRow(w)).id];
    await w.db.listingVersion.updateMany({ where: { id: { in: versions } }, data: { publicWebsite: null } });
    await w.db.sourceEvidence.updateMany({ where: { id: { in: evidenceRows.map((e) => e.id) } }, data: { withdrawnAt: new Date() } });
    await refuse("no contact or source", /no public phone, no public website and no source evidence/, "CONTACT_OR_SOURCE");
    await w.db.sourceEvidence.updateMany({ where: { id: { in: evidenceRows.map((e) => e.id) } }, data: { withdrawnAt: null } });
    await w.db.listingVersion.updateMany({ where: { id: { in: versions } }, data: { publicWebsite: website } });

    // The reviewer's own explicit confirmation of each required check, one at a time.
    for (const key of REQUIRED_CHECKS) {
      const before = await state(w);
      const checks = allChecks();
      delete checks[`check_${key}`];
      const response = await publishChanges(w, reviewer, row.id, { checks });
      assert.equal(response.status, 400, key);
      assert.match(response.html, /Confirm this check to publish/);
      assert.ok(response.html.includes(CHECK_LABELS[key]), key);
      assert.equal(await state(w), before, `${key}: nothing is written`);
    }
    assert.equal((await publishChanges(w, reviewer, row.id, { checks: Object.fromEntries(REQUIRED_CHECKS.map((k) => [`check_${k}`, "on"])) })).status, 400, "only an explicit yes counts");
    assert.equal((await publishChanges(w, reviewer, row.id, { checks: {} })).status, 400);
    // With everything confirmed in the listing and by the reviewer, it publishes.
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    assert.equal((await publishedRow(w)).id, row.id);
  });

  it("requires evidence recorded for each proposed value: copied or mismatched evidence never counts", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const row = await submitted(w, people);
    const [proposal] = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id, valueDigest: { not: null } } });
    const before = await state(w);
    const refused = async (label) => {
      const response = await publishChanges(w, reviewer, row.id);
      assert.equal(response.status, 400, label);
      assert.match(response.html, /Changed fields without evidence recorded for the proposed value: Mandatory recurring housing cost/, label);
    };
    // The copied evidence for the old cost (no digest) exists and does not count.
    await w.db.sourceEvidence.delete({ where: { id: proposal.id } });
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: row.id, fieldKey: "recurringCost" }), 1);
    await refused("only copied evidence");
    await w.db.sourceEvidence.create({ data: { ...proposal, valueDigest: valueDigest("recurringCost", { state: "CONFIRMED", minCents: 17500, maxCents: 17500, billingPeriod: "WEEKLY", basis: "PER_PERSON", note: null }) } });
    await refused("evidence for the old value");
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { valueDigest: proposal.valueDigest, withdrawnAt: new Date() } });
    await refused("withdrawn evidence");
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { withdrawnAt: null } });
    await w.db.sourceEvidence.deleteMany({ where: { id: { not: proposal.id }, listingVersionId: row.id, valueDigest: { not: null } } });
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    assert.notEqual(before, await state(w));
  });

  it("rejects stale pages, decided submissions and competing decisions without partial writes", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer, reviewer2 } = people;
    const row = await submitted(w, people);
    const [first] = await submissionsOf(w, row.id);
    // reviewer2 returns the draft; the page reviewer opened earlier (submission 1) is now stale.
    assert.equal((await returnChanges(w, reviewer2, row.id)).status, 200);
    const afterReturn = await state(w);
    const stale = await publishChanges(w, reviewer, row.id, { submission: first.id, revision: first.submittedRevision });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /no longer waiting for review/);
    assert.equal(await state(w), afterReturn);
    // The editor resubmits without edits: the same changes, a new submission and revision.
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    const [, second] = await submissionsOf(w, row.id);
    assert.notEqual(second.id, first.id);
    const afterResubmit = await state(w);
    for (const [label, args] of [
      ["the first submission's ID", { submission: first.id, revision: second.submittedRevision }],
      ["the first revision", { submission: second.id, revision: first.submittedRevision }],
      ["a forged submission", { submission: "00000000-0000-4000-8000-000000000000", revision: second.submittedRevision }],
      ["a malformed revision", { submission: second.id, revision: "x" }],
    ]) {
      assert.equal((await publishChanges(w, reviewer, row.id, args)).status, 409, label);
      assert.equal((await returnChanges(w, reviewer, row.id, args)).status, 409, label);
    }
    assert.equal(await state(w), afterResubmit);
    // Publishing and returning at once: exactly one decision wins, and the loser changes nothing.
    const [a, b] = await Promise.all([publishChanges(w, reviewer, row.id), returnChanges(w, reviewer2, row.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const decided = (await submissionsOf(w, row.id)).filter((s) => s.outcome !== "PENDING");
    const outcomes = decided.map((s) => s.outcome).sort();
    const live = await publishedRow(w);
    if (live.id === row.id) {
      assert.deepEqual(outcomes, ["CHANGES_REQUESTED", "PUBLISHED"]);
      assert.equal(await count(w, "listingReviewCheck"), 6);
    } else {
      assert.deepEqual(outcomes, ["CHANGES_REQUESTED", "CHANGES_REQUESTED"]);
      assert.equal(await count(w, "listingReviewCheck"), 0);
      assert.equal((await openRow(w)).status, "DRAFT");
    }
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
  });

  it("lets two reviewers publishing one submission at the same moment produce one publication", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const row = await submitted(w, people);
    const results = await Promise.all([publishChanges(w, people.reviewer, row.id), publishChanges(w, people.reviewer2, row.id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "SUPERSEDED" }), 2);
    assert.equal(await count(w, "listingReviewCheck"), 6);
    assert.equal((await submissionsOf(w, row.id)).filter((s) => s.outcome === "PUBLISHED").length, 1);
  });

  it("refuses to publish when the published listing changed after submission or lapsed during review, but still lets a reviewer return it", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer, reviewer2 } = people;
    const row = await submitted(w, people);
    const base = await publishedRow(w);
    // Lapsed: the base listing passes day 60 while the changes wait. Reinstatement is not built.
    await w.db.listingVersion.update({ where: { id: base.id }, data: { lastValidConfirmationAt: new Date(+w.now() - 61 * DAY) } });
    const before = await state(w);
    const lapsed = await publishChanges(w, reviewer, row.id);
    assert.equal(lapsed.status, 409);
    assert.match(lapsed.html, /past its 60-day freshness date/);
    assert.equal(await state(w), before);
    assert.match((await review(w, reviewer, row.id)).html, /The published listing is past its 60-day freshness date/);
    assert.equal((await review(w, reviewer, row.id)).html.includes("Approve publication"), false);
    // Moved: a different version is published.
    await w.db.listingVersion.update({ where: { id: base.id }, data: { lastValidConfirmationAt: BASE_CONFIRMED } });
    await w.db.listingVersion.update({ where: { id: base.id }, data: { status: "SUPERSEDED" } });
    await w.db.listingVersion.create({ data: {
      programLocationId: LOCATION, versionNumber: 9, listingType: "PROVIDER_MANAGED", status: "PUBLISHED", reviewedById: base.reviewedById, reviewedAt: BASE_CONFIRMED,
      publishedById: base.reviewedById, publishedAt: BASE_CONFIRMED, lastValidConfirmationAt: BASE_CONFIRMED,
    } });
    const moved = await publishChanges(w, reviewer, row.id);
    assert.equal(moved.status, 409);
    assert.match(moved.html, /published listing changed after these changes were submitted/);
    assert.match((await review(w, reviewer, row.id)).html, /published listing changed after these changes were submitted/);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal(await count(w, "listingReviewCheck"), 0);
    // The reviewer can still return it with a reason.
    assert.equal((await returnChanges(w, reviewer2, row.id)).status, 200);
    assert.equal((await openRow(w)).status, "DRAFT");
  });

  it("rechecks the reviewer's and the editor's authority inside each decision", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer, reviewer2 } = people;
    const row = await submitted(w, people);
    const before = await state(w);
    // The reviewer's assignment is suspended after the page loaded (the session itself is still live).
    await w.db.accessAssignment.updateMany({ where: { account: { organizationalEmail: reviewer.email }, permissionGroup: "DESIGNATED_REVIEWER" }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedById: ADMIN, suspensionReason: "Fictional test" } });
    assert.ok([401, 403].includes((await publishChanges(w, reviewer, row.id)).status));
    assert.ok([401, 403].includes((await returnChanges(w, reviewer, row.id)).status));
    assert.equal(await state(w), before);
    assert.equal((await returnChanges(w, reviewer2, row.id)).status, 200);
    // The editor's assignment is revoked: a submission needs current authority at the action.
    await w.db.accessAssignment.updateMany({ where: { account: { organizationalEmail: editor.email }, permissionGroup: "LISTING_EDITOR" }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedById: ADMIN, suspensionReason: "Fictional test" } });
    const afterReturn = await state(w);
    assert.ok([401, 403].includes((await submit(w, editor, { groups: [] })).status));
    assert.equal(await state(w), afterReturn);
  });
});

describe("freshness and provenance", () => {
  it("dates a provider-managed listing's clock from the provider's whole-listing confirmation at submission, not from the decision", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const base = await publishedRow(w);
    const older = new Date(+w.now() - 40 * DAY);
    await w.db.listingVersion.update({ where: { id: base.id }, data: { lastValidConfirmationAt: older } });
    const row = await submitted(w, people, { whole: true });
    const [submission] = await submissionsOf(w, row.id);
    assert.equal(submission.confirmsWholeListing, true);
    assert.match((await review(w, reviewer, row.id)).html, /confirmed the whole listing/);
    w.advance(5 * 60 * 1000);
    const response = await publishChanges(w, reviewer, row.id);
    assert.equal(response.status, 200);
    assert.match(response.html, /the provider's whole-listing confirmation when it was submitted/);
    const live = await publishedRow(w);
    assert.equal(+live.lastValidConfirmationAt, +submission.submittedAt);
    assert.ok(live.lastValidConfirmationAt > older && live.lastValidConfirmationAt < live.publishedAt, "later than the base, earlier than the decision");
    const [decided] = await submissionsOf(w, row.id);
    assert.deepEqual([decided.confirmationBasis, +decided.appliedConfirmationAt], ["PROVIDER_ATTESTATION", +submission.submittedAt]);
  });

  it("never renews a research listing without the reviewer's own whole-listing review, never converts it to a participating provider, and ignores an editor's claim", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer } = people;
    await grantEditor(w, editor, RIVERBEND);
    const place = () => w.db.programLocation.findUnique({ where: { id: RIVERBEND_LOCATION } });
    const placeBefore = json(await place());
    const base = await publishedRow(w, RIVERBEND_LOCATION);
    assert.equal(base.listingType, "RESEARCH");
    const opts = { program: RIVERBEND, location: RIVERBEND_LOCATION };
    // First change: an editor's whole-listing flag is ignored on a research listing; the clock carries forward.
    assert.equal((await startDraft(w, editor, opts)).status, 200);
    assert.equal((await saveDraft(w, editor, { summary: "A shared residence near public transit." }, opts)).status, 200);
    assert.equal((await submit(w, editor, { ...opts, groups: ["summary"], whole: true })).status, 200);
    const first = await openRow(w, RIVERBEND_LOCATION);
    assert.equal((await submissionsOf(w, first.id))[0].confirmsWholeListing, false);
    assert.equal((await publishChanges(w, reviewer, first.id)).status, 200);
    let live = await publishedRow(w, RIVERBEND_LOCATION);
    assert.deepEqual([live.listingType, live.lastValidConfirmationAt.toISOString()], ["RESEARCH", base.lastValidConfirmationAt.toISOString()]);
    // Second change: only the reviewer's completed whole-listing review renews it, dated at that decision.
    assert.equal((await startDraft(w, editor, opts)).status, 200);
    assert.equal((await saveDraft(w, editor, { summary: "A shared residence near public transit and jobs." }, opts)).status, 200);
    assert.equal((await submit(w, editor, { ...opts, groups: ["summary"] })).status, 200);
    const second = await openRow(w, RIVERBEND_LOCATION);
    const detail = (await review(w, reviewer, second.id)).html;
    assert.match(detail, /Optional: I reviewed every fact and source of this whole research listing/);
    w.advance(60 * 1000);
    assert.equal((await publishChanges(w, reviewer, second.id, { checks: allChecks({ check_WHOLE_LISTING_REVIEW: "yes" }) })).status, 200);
    live = await publishedRow(w, RIVERBEND_LOCATION);
    assert.equal(+live.lastValidConfirmationAt, +live.publishedAt);
    const [, decided] = await w.db.listingSubmission.findMany({ where: { listingVersion: { programLocationId: RIVERBEND_LOCATION } }, orderBy: { submittedAt: "asc" } });
    assert.equal(decided.confirmationBasis, "REVIEWER_REVIEW");
    assert.equal(await count(w, "listingReviewCheck", { submissionId: decided.id, checkKey: "WHOLE_LISTING_REVIEW" }), 1);
    // Still a reviewed research listing with participation unchanged.
    assert.equal(live.listingType, "RESEARCH");
    assert.equal(json(await place()), placeBefore);
    assert.deepEqual([(await place()).participationStatus, (await place()).inquiriesEnabled, (await place()).applicationsEnabled], ["RESEARCH_ONLY", false, false]);
  });
});

describe("evidence eligibility at resubmission and publication", () => {
  const COST_DATE = evidenceFieldName("recurringCost", "date");
  // Re-authenticates a professional after the clock moved a long way (their old session has expired).
  const again = async (w, person) => ({ ...person, ...await w.login(person.email, person.password, person.key) });
  // The first instant a recorded date no longer counts: a date is current only while it is after now minus 60 days.
  const lapsesAt = (day) => +new Date(`${day}T07:00:00.000Z`) + 60 * DAY;
  const submittedWithEvidenceDated = async (w, people, daysAgo) => {
    const dated = phoenixDay(new Date(+w.now() - daysAgo * DAY));
    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);
    assert.equal((await submit(w, people.editor, { groups: ["recurringCost"], over: { [COST_DATE]: dated } })).status, 200);
    return { row: await openRow(w), dated };
  };

  it("stops counting evidence that aged past the boundary while the base listing is still fresh, publishes nothing, and accepts replacement evidence with every earlier record kept", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { row, dated } = await submittedWithEvidenceDated(w, people, 50);
    const boundary = lapsesAt(dated);
    const [old] = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id, valueDigest: { not: null } } });
    // Ten days later the evidence is a few minutes from lapsing; the published base listing is still well inside its 60 days.
    w.advance(boundary - 5 * 60 * 1000 - +w.now());
    const reviewer = await again(w, people.reviewer);
    const editor = await again(w, people.editor);
    const base = await publishedRow(w);
    assert.ok(+w.now() - +base.lastValidConfirmationAt < 60 * DAY, "the base listing is still fresh");
    const early = (await review(w, reviewer, row.id)).html;
    assert.equal(early.includes("no longer qualifies"), false, "still eligible a few minutes before the boundary");
    assert.ok(early.includes("Approve publication"));
    // The boundary: the same record, matching the same digest, no longer supports the value.
    w.advance(boundary - +w.now());
    assert.equal(+w.now(), boundary);
    const detail = (await review(w, reviewer, row.id)).html;
    assert.match(detail, /Evidence recorded for this value no longer qualifies/);
    assert.match(detail, /more than 60 days old/);
    const before = await state(w);
    const refused = await publishChanges(w, reviewer, row.id);
    assert.equal(refused.status, 400);
    assert.match(refused.html, /Evidence recorded for Mandatory recurring housing cost no longer qualifies \(its date is more than 60 days old\)\. Request changes so the editor can record replacement evidence/);
    assert.equal(await state(w), before, "no partial publication: no check, decision, supersession or participant-visible change");
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal((await publishedRow(w)).id, base.id);
    assert.equal(await count(w, "listingReviewCheck"), 0);
    assert.equal(+(await publishedRow(w)).lastValidConfirmationAt, +base.lastValidConfirmationAt, "the freshness clock is untouched");

    // The reviewer returns it; the editor sees why the earlier record lapsed.
    assert.equal((await returnChanges(w, reviewer, row.id, { reason: "The rate sheet is more than 60 days old. Please add a current one." })).status, 200);
    assert.equal((await openRow(w)).status, "DRAFT");
    const editorPage = (await page(w, draftPath(), editor)).html;
    assert.match(editorPage, /Evidence recorded for this exact value no longer qualifies/);
    assert.match(editorPage, /its date is more than 60 days old/);
    assert.match(editorPage, /The earlier record is kept for history/);
    const oldBefore = json(await w.db.sourceEvidence.findUnique({ where: { id: old.id } }));

    // Resubmission re-applies the entry rules: with the lapsed record the only support, new evidence is required.
    const draftState = await state(w);
    const none = await submit(w, editor, { groups: [] });
    assert.equal(none.status, 400);
    assert.match(none.html, new RegExp(evidenceFieldName("recurringCost", "type")));
    const stale = await submit(w, editor, { groups: ["recurringCost"], over: { [COST_DATE]: phoenixDay(new Date(+w.now() - 61 * DAY)) } });
    assert.equal(stale.status, 400);
    const future = await submit(w, editor, { groups: ["recurringCost"], over: { [COST_DATE]: phoenixDay(new Date(+w.now() + 2 * DAY)) } });
    assert.equal(future.status, 400);
    assert.equal(await state(w), draftState, "refused resubmissions write nothing");
    assert.equal((await openRow(w)).status, "DRAFT", "and do not lock the draft");

    // Replacement evidence is accepted, recorded beside the old record, and the second submission is publishable.
    assert.equal((await submit(w, editor, { groups: ["recurringCost"] })).status, 200);
    const records = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id, fieldKey: "recurringCost", valueDigest: { not: null } }, orderBy: { createdAt: "asc" } });
    assert.equal(records.length, 2, "the earlier record is kept");
    assert.equal(json(await w.db.sourceEvidence.findUnique({ where: { id: old.id } })), oldBefore, "and unchanged");
    assert.equal(records[1].valueDigest, records[0].valueDigest);
    assert.equal(phoenixDay(records[1].confirmedAt), phoenixDay(w.now()), "the replacement is current");
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    const live = await publishedRow(w);
    assert.equal(live.id, row.id);
    assert.equal(Number(live.recurringCostMinCents), 18000);
    const history = await submissionsOf(w, row.id);
    assert.deepEqual(history.map((s) => s.outcome), ["CHANGES_REQUESTED", "PUBLISHED"], "the earlier decision stays in the history");
    assert.ok(history[1].submittedRevision > history[0].submittedRevision, "the resubmission is a later revision");
    assert.equal(history[0].decisionReason, "The rate sheet is more than 60 days old. Please add a current one.");
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: row.id, fieldKey: "recurringCost", valueDigest: { not: null } }), 2, "both records remain after publication");
    assert.equal(await count(w, "listingReviewCheck", { submissionId: history[1].id }), REQUIRED_CHECKS.length);
  });

  it("publishes while the evidence still qualifies, up to the last millisecond before the boundary", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { row, dated } = await submittedWithEvidenceDated(w, people, 50);
    const boundary = lapsesAt(dated);
    w.advance(boundary - 3 * 60 * 1000 - +w.now());
    const reviewer = await again(w, people.reviewer);
    // The shown review checks already ran (a page is only a read); the decision is judged at its own instant.
    w.advance(boundary - 1 - +w.now());
    assert.equal(+w.now(), boundary - 1);
    const response = await publishChanges(w, reviewer, row.id);
    assert.equal(response.status, 200, response.html.slice(0, 300));
    assert.equal((await publishedRow(w)).id, row.id);
    assert.equal(isEvidenceCurrent(new Date(boundary - 60 * DAY), new Date(boundary)), false);
  });

  it("re-checks every eligibility rule at publication, not only the date, and counts the newest eligible record for the value", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const row = await submitted(w, people);
    const [proposal] = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id, valueDigest: { not: null } } });
    const refuse = async (label, pattern) => {
      const before = await state(w);
      const response = await publishChanges(w, reviewer, row.id);
      assert.equal(response.status, 400, label);
      assert.match(response.html, pattern, label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    };
    const reset = () => w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { confirmedAt: proposal.confirmedAt, retrievedAt: proposal.retrievedAt } });
    // A record dated in the future, or too far back, no longer counts although its digest still matches.
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { confirmedAt: new Date(+w.now() + DAY) } });
    await refuse("future date", /no longer qualifies \(its date is in the future\)/);
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { confirmedAt: new Date(+w.now() - 61 * DAY) } });
    await refuse("expired date", /no longer qualifies \(its date is more than 60 days old\)/);
    // A record whose source type is one an editor cannot give.
    await reset();
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { sourceType: "REVIEWER_CONTACT", confirmedAt: null, retrievedAt: proposal.confirmedAt } });
    await refuse("not an editor's source type", /no longer qualifies \(its source type is not one an editor can give\)/);
    // A public source without a public address.
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { sourceType: "PUBLIC_WEBPAGE", sourceUrl: "https://rates.fictional-demo.example/a", confirmedAt: null, retrievedAt: proposal.confirmedAt } });
    assert.equal(await count(w, "sourceEvidence", { id: proposal.id }), 1);
    // An older ineligible record does not block a newer eligible one for the same value.
    await w.db.sourceEvidence.update({ where: { id: proposal.id }, data: { sourceType: "PROVIDER_CONFIRMATION", sourceUrl: null, retrievedAt: null, confirmedAt: new Date(+w.now() - 61 * DAY) } });
    await w.db.sourceEvidence.create({ data: { ...Object.fromEntries(Object.entries(proposal).filter(([k]) => !["id", "createdAt", "updatedAt"].includes(k))), confirmedAt: new Date(+w.now() - DAY) } });
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: row.id, fieldKey: "recurringCost", valueDigest: { not: null } }), 2, "the lapsed record is kept");
  });
});

describe("reentry acceptance as an explicit typed value", () => {
  it("never infers acceptance from wording, shows the reviewer the value, its conditions and its support, and publishes only a confirmed positive value", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const row = await submitted(w, people);
    const statement = () => w.db.listingFact.findFirst({ where: { listingVersionId: row.id, factKey: "REENTRY_ACCEPTANCE" } });
    assert.equal((await statement()).state, "CONFIRMED");
    assert.match((await statement()).statement, /returning|release|incarcerat|reentry/i, "the reviewed wording reads as acceptance");
    const refuse = async (label, pattern) => {
      const before = await state(w);
      const response = await publishChanges(w, reviewer, row.id);
      assert.equal(response.status, 400, label);
      assert.match(response.html, pattern, label);
      assert.equal(await state(w), before, `${label}: no partial publication`);
      assert.equal((await openRow(w)).status, "IN_REVIEW", label);
    };

    // Confirmed negative: the value is stated, supported and attributed, and it blocks publication on its own.
    await setReentry(w, row.id, { acceptance: "DOES_NOT_ACCEPT", supportTitle: "Letter from the program office (fictional)" });
    assert.equal((await statement()).state, "CONFIRMED", "wording is untouched");
    await refuse("confirmed negative", /Reentry acceptance is recorded as not accepted/);
    const negative = (await review(w, reviewer, row.id)).html;
    assert.match(negative, /Does not accept people returning from incarceration/);
    assert.match(negative, /Recorded by Fictional SteadRoute Reviewer/);
    assert.match(negative, /Supported by provider confirmation · Letter from the program office \(fictional\)/);
    assert.equal(await count(w, "listingReviewCheck"), 0);
    // Even the database refuses a decision that publishes it.
    await assert.rejects(w.db.listingSubmission.update({ where: { id: (await submissionsOf(w, row.id))[0].id }, data: { outcome: "PUBLISHED", decidedById: await accountOf(w, reviewer), decidedAt: w.now(), appliedConfirmationAt: w.now(), confirmationBasis: "CARRIED_FORWARD" } }), /reentry acceptance is recorded as accepted|every required review check/);

    // Unknown, with the wording still confirmed, blocks too; so does a missing record.
    await setReentry(w, row.id, NO_REENTRY_SUPPORT_UNKNOWN);
    await refuse("unknown", /Reentry acceptance is not yet confirmed in this listing/);
    await w.db.listingReentryFact.delete({ where: { listingVersionId: row.id } });
    await refuse("missing", /Reentry acceptance is not yet confirmed in this listing/);

    // Accepted with conditions: the reviewer sees the value, the conditions, who recorded it and what supports it.
    await setReentry(w, row.id, {
      acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "After a phone screening and a referral from a case manager (fictional)",
      supportSourceType: "PUBLIC_WEBPAGE", supportTitle: "Program admissions page (fictional)", supportUrl: "https://canyon-path.fictional-demo.example/admissions",
    });
    const conditional = (await review(w, reviewer, row.id)).html;
    assert.match(conditional, /Accepts people returning from incarceration, depending on conditions/);
    assert.match(conditional, /Conditions: After a phone screening and a referral from a case manager \(fictional\)/);
    assert.match(conditional, /Recorded by Fictional SteadRoute Reviewer/);
    assert.match(conditional, /Supported by a public web page · Program admissions page \(fictional\) · https:\/\/canyon-path\.fictional-demo\.example\/admissions/);
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    const [decided] = await submissionsOf(w, row.id);
    assert.equal(decided.outcome, "PUBLISHED");
    const observed = (await w.db.listingReviewCheck.findFirst({ where: { submissionId: decided.id, checkKey: "REENTRY_ACCEPTANCE" } })).observed;
    assert.equal(observed.acceptance, "ACCEPTS_WITH_CONDITIONS");
    assert.equal(observed.conditions, "After a phone screening and a referral from a case manager (fictional)");
    assert.equal(observed.reviewedBy, "Fictional SteadRoute Reviewer");
    assert.equal(observed.support.title, "Program admissions page (fictional)");
    assert.equal((await w.db.listingReentryFact.findUnique({ where: { listingVersionId: row.id } })).acceptance, "ACCEPTS_WITH_CONDITIONS");
  });

  it("copies the typed value to each new draft with the rest of the version", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    assert.equal((await startDraft(w, people.editor)).status, 200);
    const draft = await openRow(w);
    const published = await publishedRow(w);
    const pick = (r) => ({ acceptance: r.acceptance, conditions: r.conditions, by: r.reviewedById, at: +r.reviewedAt, type: r.supportSourceType, title: r.supportTitle, dated: +r.supportDatedAt });
    assert.deepEqual(pick(await w.db.listingReentryFact.findUnique({ where: { listingVersionId: draft.id } })), pick(await w.db.listingReentryFact.findUnique({ where: { listingVersionId: published.id } })));
  });
});

describe("the read-only snapshot of the exact version", () => {
  const DESERT = ids.programs.desert;
  // The snapshot partial on a page, as plain text, and where it starts in the document.
  const snapshotHtml = (html) => /<section class="snapshot" id="snapshot"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const REFUSAL = /The listing details shown to you have changed, or were not shown/;

  it("shows the editor every editable and unchanged fact, typed value, unknown and source of the exact version before the whole-listing confirmation", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const row = await openRow(w);
    const html = (await page(w, draftPath(), editor)).html;
    const snapshot = snapshotHtml(html);
    assert.ok(snapshot, "the snapshot is on the page");
    assert.ok(html.indexOf(snapshot) < html.indexOf('id="whole"'), "it comes before the confirmation it binds");
    assert.ok(snapshot.includes('id="snapshot-title"') && /Skip to the confirmation/.test(snapshot), "it has a heading and a way past it");
    assert.equal(/<(input|textarea|select|button)\b/.test(snapshot), false, "it is read-only: no field in it can be changed");
    const text = textOf(snapshot);

    // The exact version and revision.
    assert.match(text, new RegExp(`version ${row.versionNumber}, revision ${row.revision}`));
    assert.match(text, new RegExp(`Exact version you would confirm: draft ${row.versionNumber}, revision ${row.revision}`));
    // Editable facts, with the edit just saved.
    for (const label of ["Overview", "Public phone", "Public website", "Mandatory recurring cost", "Upfront charges"]) assert.ok(text.includes(label), label);
    assert.match(text, /\$180(\.00)? a week/);
    assert.ok(text.includes(row.summary.slice(0, 40)), "the draft's overview text");
    // Unchanged and typed policy and filter values: every topic the catalog types, whether stated or unknown.
    const groups = {
      "waiting periods": WAIT_ACTIVITIES.map((a) => a.label), "family and household": Object.values(FAMILY_LABELS), "employment": Object.values(EMPLOYMENT_LABELS),
      "transportation": Object.values(TRANSPORT_LABELS), "accessibility": Object.values(ACCESS_LABELS), "financial assistance": Object.values(AID_LABELS),
      "reviewed statements": Object.values(FACT_TOPICS).map((d) => d.label),
    };
    for (const [name, labels] of Object.entries(groups)) {
      assert.ok(labels.length > 0, name);
      for (const label of labels) assert.ok(text.includes(label), `${name}: ${label}`);
    }
    for (const title of ["Program and place", "Details an editor can change in a draft", "Reentry acceptance", "Reviewed profile statements (public wording)", "Waiting periods", "Who can live with a resident", "Entry and work shifts", "Family and employment support", "Transportation details", "Individual accessibility features", "Financial assistance in the reviewed listing", "Version and provenance"]) {
      assert.ok(text.includes(title), title);
    }
    // The typed reentry value and the support behind it, apart from the wording.
    assert.match(text, /Reentry acceptance, recorded value Accepts people returning from incarceration/);
    assert.match(text, /Recorded by Fictional SteadRoute Reviewer/);
    assert.match(text, /Supported by Provider confirmation · Canyon Path office confirmation of reentry acceptance/);
    // Unknowns are stated as such, once in a list and on each row.
    const listed = /<strong>Not yet confirmed \((\d+)\):<\/strong> ([^<]*)/.exec(snapshot);
    assert.ok(listed, "the unknowns are listed together");
    assert.ok(listed[2].includes("Housing-cost assistance"));
    assert.equal((snapshot.match(/profile-facts__unknown/g) ?? []).length, Number(listed[1]), "the list and the rows agree");
    assert.match(snapshot, /<dd class="profile-facts__unknown">Not yet confirmed/);
    // Provenance and sources.
    assert.match(text, /Based on Version \d+, last valid confirmation/);
    assert.match(text, /Draft, version \d+, revision \d+/);
    assert.match(text, /Carried over from the base version/);
    assert.match(text, /Sources recorded for this version/);
    // Reading it changes nothing.
    const before = await state(w);
    await page(w, draftPath(), editor);
    assert.equal(await state(w), before);
  });

  it("shows the reviewer the same exact version, with the proposed evidence, before the optional whole-listing review", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const row = await submitted(w, people);
    const html = (await review(w, reviewer, row.id)).html;
    const snapshot = snapshotHtml(html);
    const text = textOf(snapshot);
    assert.ok(snapshot, "the reviewer sees the snapshot of the version under review");
    assert.match(text, new RegExp(`version ${row.versionNumber}, revision ${row.revision}`));
    assert.match(text, /Recorded for the proposed value/);
    assert.match(text, /Carried over from the base version/);
    assert.match(text, /Reentry acceptance, recorded value Accepts people returning from incarceration/);
    assert.ok(html.includes('id="checks-title"') && /Skip to the confirmation/.test(snapshot));
    assert.ok(html.indexOf(snapshot) < html.indexOf('id="checks-title"'));
    // A provider-managed listing offers the reviewer no whole-listing box, so it binds nothing here.
    assert.equal(html.includes('id="check_WHOLE_LISTING_REVIEW"'), false);
  });

  it("keeps confidential location details, and any excerpt not marked displayable, out of the snapshot for the editor and the reviewer", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer } = people;
    await grantEditor(w, editor, DESERT);
    const opts = { program: DESERT, location: DESERT_LOCATION };
    assert.equal((await startDraft(w, editor, opts)).status, 200);
    assert.equal((await saveDraft(w, editor, { summary: "A sober living residence near public transit (fictional)." }, opts)).status, 200);
    const draft = await openRow(w, DESERT_LOCATION);
    const place = await w.db.location.findUnique({ where: { id: ids.locations.desert }, include: { confidentialDetail: true } });
    const secret = place.confidentialDetail;
    assert.ok(secret?.addressLine && place.postalCode, "the fixture has a confidential address, coordinates and a postal code");
    const at = new Date(+w.now() - 5 * DAY);
    const evidence = { listingVersionId: draft.id, fieldKey: "summary", retrievedAt: at };
    await w.db.sourceEvidence.create({ data: { ...evidence, sourceType: "PUBLIC_WEBPAGE", sourceTitle: "Desert Crossing about page (fictional)", sourceUrl: "https://desert-crossing.fictional-demo.example/about", excerpt: "Fictional public excerpt that a reviewer approved for display.", excerptDisplayable: true } });
    await w.db.sourceEvidence.create({ data: { ...evidence, sourceType: "REVIEWER_CONTACT", sourceTitle: "Reviewer call notes (fictional)", sourceUrl: "https://internal.fictional-demo.example/case/7", excerpt: "Fictional private reviewer note that is not for display.", excerptDisplayable: false } });
    await w.db.sourceEvidence.create({ data: { ...evidence, sourceType: "PROVIDER_CONFIRMATION", confirmedAt: at, retrievedAt: null, sourceTitle: "Office email (fictional)", excerpt: "Fictional office email text that is not for display.", excerptDisplayable: false } });

    const hidden = [secret.addressLine, String(secret.latitude).replace(/0+$/, ""), String(secret.longitude).replace(/0+$/, ""), place.postalCode, "internal.fictional-demo.example", "Fictional private reviewer note", "Fictional office email text"];
    const check = (label, html) => {
      const snapshot = snapshotHtml(html);
      assert.ok(snapshot, `${label}: there is a snapshot`);
      for (const secretText of hidden) assert.equal(snapshot.includes(secretText), false, `${label}: leaks ${secretText}`);
      assert.match(textOf(snapshot), /Place Fort Mohave, AZ/, label);
      assert.ok(snapshot.includes("Fictional public excerpt that a reviewer approved for display."), `${label}: a displayable excerpt is shown`);
      assert.ok(snapshot.includes("https://desert-crossing.fictional-demo.example/about"), `${label}: a public source's address is shown`);
      assert.ok(snapshot.includes("Office email (fictional)"), `${label}: a private source's description is shown`);
    };
    check("editor", (await page(w, draftPath(DESERT, DESERT_LOCATION), editor)).html);
    assert.equal((await submit(w, editor, { groups: ["summary"], ...opts })).status, 200);
    const reviewerHtml = (await review(w, reviewer, draft.id)).html;
    check("reviewer", reviewerHtml);
    // The snapshot also never gives the secrets to the digest's inputs: it is the same on a second read.
    assert.equal(await shownSnapshot(w, reviewer, reviewPath(draft.id)), await shownSnapshot(w, reviewer, reviewPath(draft.id)));
  });

  it("binds the editor's whole-listing confirmation to the exact version and revision shown, and refuses an omitted, stale or superseded digest without submitting", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const row = await openRow(w);
    const first = await shownSnapshot(w, editor, draftPath());
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.equal(await shownSnapshot(w, editor, draftPath()), first, "reading again shows the same digest");
    // Every changed field has its evidence in each attempt, so the digest is the only thing in question.
    let groups = ["recurringCost"];
    const refuse = async (label, snapshot) => {
      const before = await state(w);
      const response = await submit(w, editor, { groups, whole: true, snapshot });
      assert.equal(response.status, 400, label);
      assert.match(response.html, REFUSAL, label);
      assert.doesNotMatch(response.html, /Choose what supports this change/, `${label}: the digest is the only problem`);
      assert.doesNotMatch(response.html, /id="whole"[^>]*checked/, `${label}: the confirmation is unticked so it must be given again`);
      assert.match(response.html, /name="snapshot" value="[0-9a-f]{64}"/, `${label}: the page offers the current digest`);
      assert.equal(await state(w), before, `${label}: nothing is written`);
      assert.equal((await openRow(w)).status, "DRAFT", label);
      assert.equal((await submissionsOf(w, row.id)).length, 0, label);
    };
    await refuse("omitted", "");
    await refuse("not a digest", "not-a-digest");
    await refuse("another version's", "0".repeat(64));
    // A save changes the revision and the content, so a digest read earlier no longer binds.
    assert.equal((await saveDraft(w, editor, { ...COST, summary: "A shared residence near public transit and jobs (fictional)." })).status, 200);
    groups = ["summary", "recurringCost"];
    const second = await shownSnapshot(w, editor, draftPath());
    assert.notEqual(second, first);
    await refuse("a superseded revision's", first);
    // A typed value changed without a revision change still changes what was shown.
    const wait = await w.db.listingWaitPeriod.findFirst({ where: { listingVersionId: row.id, state: "CONFIRMED" } });
    await w.db.listingWaitPeriod.update({ where: { id: wait.id }, data: { days: wait.days + 1 } });
    assert.equal((await openRow(w)).revision, row.revision + 1, "the revision did not move for the typed edit");
    const third = await shownSnapshot(w, editor, draftPath());
    assert.notEqual(third, second);
    await refuse("a digest from before a typed value changed", second);
    // The digest the page shows now binds, and is recorded with the submission.
    const accepted = await submit(w, editor, { groups, whole: true, snapshot: third });
    assert.equal(accepted.status, 200, accepted.html.slice(0, 300));
    const [sub] = await submissionsOf(w, row.id);
    assert.equal(sub.confirmsWholeListing, true);
    assert.equal(sub.confirmedSnapshotDigest, third);
    assert.equal(sub.submittedRevision, row.revision + 1);
  });

  it("records no digest for a submission without a whole-listing confirmation, and a confirmation is not made by a digest alone", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const row = await openRow(w);
    const digest = await shownSnapshot(w, editor, draftPath());
    // A digest posted without ticking the confirmation confirms nothing and is not stored.
    const response = await submit(w, editor, { groups: ["recurringCost"], over: { snapshot: digest } });
    assert.equal(response.status, 200, response.html.slice(0, 300));
    const [sub] = await submissionsOf(w, row.id);
    assert.deepEqual([sub.confirmsWholeListing, sub.confirmedSnapshotDigest], [false, null]);
  });

  it("binds a reviewer's whole-listing review of a research listing to the exact version and revision shown", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer } = people;
    await grantEditor(w, editor, RIVERBEND);
    const opts = { program: RIVERBEND, location: RIVERBEND_LOCATION };
    assert.equal((await startDraft(w, editor, opts)).status, 200);
    assert.equal((await saveDraft(w, editor, { summary: "A shared residence near public transit (fictional)." }, opts)).status, 200);
    assert.equal((await submit(w, editor, { ...opts, groups: ["summary"] })).status, 200);
    const row = await openRow(w, RIVERBEND_LOCATION);
    const [submission] = await submissionsOf(w, row.id);
    assert.equal(submission.confirmedSnapshotDigest, null, "an editor has no whole-listing confirmation to give for a research listing");
    const html = (await review(w, reviewer, row.id)).html;
    const snapshot = snapshotHtml(html);
    // The research listing's copied source details (addresses of public sources) are in the snapshot, before the box.
    assert.ok(snapshot.includes("https://riverbend.fictional-demo.example/rates"), "public source address from the base version");
    assert.match(textOf(snapshot), /Carried over from the base version/);
    assert.match(textOf(snapshot), /Listing type/);
    assert.ok(html.indexOf(snapshot) < html.indexOf('id="check_WHOLE_LISTING_REVIEW"'), "the box follows the snapshot it binds");
    const whole = allChecks({ check_WHOLE_LISTING_REVIEW: "yes" });
    const shown = await shownSnapshot(w, reviewer, reviewPath(row.id));
    const refuse = async (label, snapshotValue) => {
      const before = await state(w);
      const response = await publishChanges(w, reviewer, row.id, { checks: whole, snapshot: snapshotValue });
      assert.equal(response.status, 400, label);
      assert.match(response.html, REFUSAL, label);
      assert.doesNotMatch(response.html, /id="check_WHOLE_LISTING_REVIEW"[^>]*checked/, `${label}: the review is unticked so it must be given again`);
      assert.equal(await state(w), before, `${label}: nothing is written`);
      assert.equal((await openRow(w, RIVERBEND_LOCATION)).status, "IN_REVIEW", label);
    };
    await refuse("omitted", "");
    await refuse("another version's", "f".repeat(64));
    // A typed value changed after the reviewer read the page: the digest they saw no longer binds.
    const wait = await w.db.listingWaitPeriod.findFirst({ where: { listingVersionId: row.id } });
    if (wait) await w.db.listingWaitPeriod.update({ where: { id: wait.id }, data: wait.state === "UNKNOWN" ? { state: "CONFIRMED", days: 3 } : { state: "UNKNOWN", days: null, note: null } });
    else await w.db.listingWaitPeriod.create({ data: { listingVersionId: row.id, activity: "VISITORS", state: "CONFIRMED", days: 3 } });
    await refuse("a digest from before a typed value changed", shown);
    // A review made against the digest now on the page publishes, dated at the decision, and records what it covered.
    const current = await shownSnapshot(w, reviewer, reviewPath(row.id));
    assert.notEqual(current, shown);
    w.advance(60 * 1000);
    const accepted = await publishChanges(w, reviewer, row.id, { checks: whole, snapshot: current });
    assert.equal(accepted.status, 200, accepted.html.slice(0, 300));
    const [decided] = await submissionsOf(w, row.id);
    assert.equal(decided.confirmationBasis, "REVIEWER_REVIEW");
    const check = await w.db.listingReviewCheck.findFirst({ where: { submissionId: decided.id, checkKey: "WHOLE_LISTING_REVIEW" } });
    assert.equal(check.observed.snapshotDigest, current);
    assert.equal(check.observed.revision, row.revision);
    const live = await publishedRow(w, RIVERBEND_LOCATION);
    assert.equal(+live.lastValidConfirmationAt, +live.publishedAt);
  });
});

describe("public isolation", () => {
  it("shows participants only the approved version through submission, return and publication", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { editor, reviewer } = people;
    const clock = () => w.now();
    const catalog = createDatabaseCatalog(async () => w.db, { clock });
    const pub = await startTestServer({ catalog });
    t.after(pub.close);
    const places = Object.values(ids.programLocations);
    const view = async () => ({
      listed: json(await catalog.listPublished()),
      profiles: json(await Promise.all(places.map((id) => catalog.getProfile(id)))),
      pages: await Promise.all(places.map(async (id) => (await fetch(`${pub.baseUrl}/programs/${id}`)).text())),
      results: await (await fetch(`${pub.baseUrl}/search`, { method: "POST", body: new URLSearchParams({ place: "86442", radius: "50", intent: "apply" }) })).text(),
      compare: await (await fetch(`${pub.baseUrl}/compare`, { method: "POST", body: new URLSearchParams({ comparison: places.slice(0, 2).join(",") }) })).text(),
    });
    const initial = await view();
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, { ...COST, summary: "DRAFT-ONLY OVERVIEW", publicPhone: "928-555-0199" })).status, 200);
    assert.deepEqual(await view(), initial, "a draft is invisible");
    assert.equal((await submit(w, editor, { groups: ["summary", "publicPhone", "recurringCost"] })).status, 200);
    assert.deepEqual(await view(), initial, "a submission is invisible");
    const id = (await openRow(w)).id;
    assert.equal((await returnChanges(w, reviewer, id)).status, 200);
    assert.deepEqual(await view(), initial, "a returned draft is invisible");
    assert.equal((await saveDraft(w, editor, { summary: "FINAL OVERVIEW", publicPhone: "928-555-0142" })).status, 200);
    assert.equal((await submit(w, editor, { groups: ["summary", "publicPhone"] })).status, 200);
    assert.deepEqual(await view(), initial, "a resubmission is invisible");
    assert.equal((await publishChanges(w, reviewer, id)).status, 200);

    const after = await view();
    const text = JSON.stringify(after);
    assert.equal(text.includes("DRAFT-ONLY"), false, "an unpublished earlier proposal never appears");
    assert.equal(text.includes("928-555-0199"), false);
    const canyon = after.pages[places.indexOf(LOCATION)];
    assert.ok(canyon.includes("FINAL OVERVIEW") || canyon.includes("928-555-0142"));
    assert.ok(canyon.includes("928-555-0142"));
    assert.ok(canyon.includes("$180"));
    assert.ok(after.results.includes("$180") && !after.results.includes("$175"));
    assert.ok(after.compare.includes("$180") && !after.compare.includes("$175"));
    // Other programs' public pages are unchanged by this publication.
    for (const [index, id] of places.entries()) if (id !== LOCATION) assert.equal(after.pages[index], initial.pages[index]);
    const profile = await catalog.getProfile(LOCATION);
    assert.equal(profile.listing.lastValidConfirmationAt.toISOString(), BASE_CONFIRMED.toISOString());
    assert.equal(profile.evidence.filter((e) => e.fieldKey === "recurringCost").length, 1, "only the evidence recorded for the approved cost is shown");
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
  });

  it("keeps an overdue listing out of search, and a decision never reinstates it", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const { reviewer } = people;
    const row = await submitted(w, people);
    const base = await publishedRow(w);
    await w.db.listingVersion.update({ where: { id: base.id }, data: { lastValidConfirmationAt: new Date(+w.now() - 61 * DAY) } });
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false);
    const before = await state(w);
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 409);
    assert.equal(await state(w), before);
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false, "refusing publication changes nothing public");
    assert.equal(await catalog.getProfile(LOCATION), null);
  });
});

