import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { COPIED_VERSION_TABLES, UNCOPIED_VERSION_TABLES } from "../src/provider/listing-drafts.js";
import { editableValues, formStrings, parseForm, parseMoney } from "../src/provider/listing-draft.js";
import { startTestServer } from "./helpers.js";
import { address, web } from "./enrollment-fixture.js";
import { team } from "./provider-draft-fixture.js";

// Provider listing drafts in the fictional enrollment demo (PRD sections 8, 9, 23). The database is PGlite through
// Prisma and the real migrations: one connection, so simultaneous requests are serialized by this engine rather
// than racing between connections. Everything is fictional.
const CANYON = ids.programs.canyon;
const DESERT = ids.programs.desert;
const LOCATION = ids.programLocations.canyon;
const DESERT_LOCATION = ids.programLocations.desert;
const ADMIN = ids.accounts.administrator;
const FIXTURE = { status: "ACTIVE", grantedAt: new Date("2026-12-01T00:00:00Z"), grantSource: "ACCOUNT", grantedById: ADMIN, verificationReference: "Fictional test fixture" };
const plain = (html) => html.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
const draftPath = (program = CANYON, location = LOCATION) => `/provider/programs/${program}/listing/${location}/draft`;

const page = async (w, path, actor, origin = w.inside) => {
  const response = await w.get(origin, path, actor?.session);
  return { status: response.status, location: response.headers.get("location"), html: response.status === 303 ? "" : plain(await response.text()) };
};
const send = async (w, path, actor, body, origin = w.inside) => {
  const response = await w.post(origin, path, actor?.session, body);
  const raw = await response.text();
  return { status: response.status, html: plain(raw), raw };
};
const publishedRow = (w) => w.db.listingVersion.findFirst({ where: { programLocationId: LOCATION, status: "PUBLISHED" } });
const draftRow = (w, location = LOCATION) => w.db.listingVersion.findFirst({ where: { programLocationId: location, status: "DRAFT" } });
const drafts = (w) => w.db.listingVersion.count({ where: { status: { in: ["DRAFT", "IN_REVIEW"] } } });
const edits = (w, id) => w.db.listingDraftEdit.findMany({ where: { listingVersionId: id }, include: { editor: true }, orderBy: { fieldKey: "asc" } });

async function start(w, actor, { program = CANYON, location = LOCATION, csrf } = {}) {
  return send(w, `${draftPath(program, location)}/start`, actor, { csrf: csrf ?? w.ptoken("draft-start", location, actor.session) });
}
// A complete valid form built from the saved draft, with overrides.
const blankForm = formStrings(editableValues({}));
async function formOf(w, over = {}, location = LOCATION) {
  const row = await draftRow(w, location);
  return { ...(row ? formStrings(editableValues(row)) : blankForm), ...over };
}
// `draftId` defaults to the location's current draft (the form's hidden field); pass another ID, or null to omit it.
async function save(w, actor, over = {}, { program = CANYON, location = LOCATION, revision, csrf, extra = {}, draftId } = {}) {
  const row = await draftRow(w, location);
  const fields = await formOf(w, over, location);
  const id = draftId === undefined ? row?.id : draftId;
  return send(w, `${draftPath(program, location)}/save`, actor, {
    csrf: csrf ?? w.ptoken("draft-save", location, actor.session), ...(id === null || id === undefined ? {} : { draftId: id }),
    revision: String(revision ?? row?.revision ?? 1), ...fields, ...extra,
  });
}
async function started(t) {
  const w = await web(t);
  const people = await team(w);
  const response = await start(w, people.editor);
  assert.equal(response.status, 200, "draft started");
  return { w, ...people };
}

describe("draft validation", () => {
  const body = (over = {}) => ({
    summary: "", publicPhone: "", publicWebsite: "", recurringState: "UNKNOWN", recurringAmount: "", recurringMaxAmount: "", recurringPeriod: "", recurringBasis: "", recurringNote: "",
    upfrontState: "UNKNOWN", upfrontAmount: "", upfrontNote: "", ...over,
  });
  it("keeps unknown costs unknown and never turns a blank amount into zero", () => {
    const { values, errors } = parseForm(body());
    assert.deepEqual(errors, {});
    assert.deepEqual(values.recurringCost, { state: "UNKNOWN", minCents: null, maxCents: null, billingPeriod: null, basis: null, note: null });
    assert.deepEqual(values.upfrontCost, { state: "UNKNOWN", cents: null, note: null });
    const blank = parseForm(body({ recurringState: "CONFIRMED", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON" }));
    assert.match(blank.errors.recurringAmount, /not zero/);
    assert.equal(parseForm(body({ upfrontState: "CONFIRMED" })).errors.upfrontAmount.includes("not zero"), true);
    assert.match(parseForm(body({ recurringAmount: "100" })).errors.recurringState, /no amount/);
    assert.match(parseForm(body({ upfrontAmount: "0" })).errors.upfrontState, /no amount/);
  });
  it("preserves billing period, basis, a range and separate upfront charges as typed", () => {
    const { values, errors } = parseForm(body({
      recurringState: "CONFIRMED", recurringAmount: "$1,100.50", recurringMaxAmount: "1200", recurringPeriod: "CALENDAR_MONTH", recurringBasis: "PER_HOUSEHOLD", recurringNote: "Utilities included",
      upfrontState: "CONFIRMED", upfrontAmount: "250", upfrontNote: "Deposit",
    }));
    assert.deepEqual(errors, {});
    assert.deepEqual(values.recurringCost, { state: "CONFIRMED", minCents: 110050, maxCents: 120000, billingPeriod: "CALENDAR_MONTH", basis: "PER_HOUSEHOLD", note: "Utilities included" });
    assert.deepEqual(values.upfrontCost, { state: "CONFIRMED", cents: 25000, note: "Deposit" });
    // A single amount is a fixed price: both bounds equal, in the original billing period (never converted).
    assert.deepEqual(parseForm(body({ recurringState: "CONFIRMED", recurringAmount: "175", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON" })).values.recurringCost,
      { state: "CONFIRMED", minCents: 17500, maxCents: 17500, billingPeriod: "WEEKLY", basis: "PER_PERSON", note: null });
    // Zero is accepted only when typed.
    assert.equal(parseForm(body({ upfrontState: "CONFIRMED", upfrontAmount: "0" })).values.upfrontCost.cents, 0);
  });
  it("rejects malformed amounts, inverted ranges, missing conditions and unsafe text", () => {
    for (const amount of ["-5", "1e3", "12.345", "abc", "1,00", "$", "0x10", "1000000.01", "99999999999999999999", "٣"]) {
      assert.ok(parseForm(body({ recurringState: "CONFIRMED", recurringAmount: amount, recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON" })).errors.recurringAmount, `amount ${amount}`);
    }
    assert.equal(parseMoney("1000000"), 100_000_000);
    assert.equal(parseMoney(".5"), null);
    assert.match(parseForm(body({ recurringState: "CONFIRMED", recurringAmount: "300", recurringMaxAmount: "200", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON" })).errors.recurringMaxAmount, /at least/);
    assert.ok(parseForm(body({ recurringState: "CONFIRMED", recurringMaxAmount: "200", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON" })).errors.recurringAmount);
    assert.ok(parseForm(body({ recurringState: "CONFIRMED", recurringAmount: "200", recurringPeriod: "FORTNIGHT", recurringBasis: "PER_PERSON" })).errors.recurringPeriod);
    assert.ok(parseForm(body({ recurringState: "CONFIRMED", recurringAmount: "200", recurringPeriod: "WEEKLY" })).errors.recurringBasis);
    assert.ok(parseForm(body({ recurringState: "MAYBE" })).errors.recurringState);
    assert.match(parseForm(body({ recurringState: "CONDITIONAL" })).errors.recurringNote, /conditions/);
    assert.match(parseForm(body({ upfrontState: "CONDITIONAL" })).errors.upfrontNote, /conditions/);
    assert.ok(parseForm(body({ recurringState: "CONDITIONAL", recurringNote: "Sliding scale", recurringAmount: "100" })).errors.recurringPeriod);
    assert.equal(parseForm(body({ recurringState: "CONDITIONAL", recurringNote: "Sliding scale" })).values.recurringCost.minCents, null);
    for (const [name, text] of [["summary", "x".repeat(2001)], ["publicPhone", "5".repeat(41)], ["recurringNote", "n".repeat(501)], ["upfrontNote", "n".repeat(501)], ["publicWebsite", `https://example.org/${"a".repeat(500)}`]]) {
      assert.ok(parseForm(body({ [name]: text })).errors[name], name);
    }
    assert.equal(parseForm(body({ summary: "x".repeat(2000) })).errors.summary, undefined);
    assert.ok(parseForm(body({ summary: "bad\u0000text" })).errors.summary);
    assert.ok(parseForm(body({ summary: "spoof‮text" })).errors.summary);
    assert.ok(parseForm(body({ recurringNote: "two\nlines" })).errors.recurringNote);
    assert.equal(parseForm(body({ summary: "two\r\nlines" })).values.summary, "two\nlines");
    assert.ok(parseForm({ ...body(), summary: ["a", "b"] }).errors.summary);
    assert.ok(parseForm({ ...body(), recurringState: { toString: "x" } }).errors.recurringState);
  });
  it("accepts only plausible public phone numbers and web addresses", () => {
    for (const phone of ["928-555-0100", "(928) 555-0100", "+1 928 555 0100", "928.555.0100 x12"]) assert.equal(parseForm(body({ publicPhone: phone })).errors.publicPhone, undefined, phone);
    for (const phone of ["12345", "call us", "928-555-0100; DROP", "<b>9285550100</b>", "1".repeat(16)]) assert.ok(parseForm(body({ publicPhone: phone })).errors.publicPhone, phone);
    for (const url of ["https://example.org", "http://program.example.org/path?q=1"]) assert.equal(parseForm(body({ publicWebsite: url })).errors.publicWebsite, undefined, url);
    for (const url of ["javascript:alert(1)", "//example.org", "ftp://example.org", "https://localhost", "https://intranet", "https://127.0.0.1", "https://[::1]", "https://10.0.0.5/admin", "https://a.local",
      "https://user:pw@example.org", "https://example.org/a b", "example.org", "https://", "data:text/html,x"]) {
      assert.ok(parseForm(body({ publicWebsite: url })).errors.publicWebsite, url);
    }
  });
});

describe("listing draft authorization", () => {
  it("lets only a verified listing editor for the program open, start and save a draft", async (t) => {
    const w = await web(t);
    const { manager, editor, intake } = await team(w);
    for (const actor of [manager, intake]) {
      assert.equal((await page(w, draftPath(), actor)).status, 403);
      assert.equal((await start(w, actor)).status, 403);
    }
    assert.equal(await drafts(w), 0);
    assert.equal((await page(w, draftPath(), editor)).status, 200);
    assert.equal((await start(w, editor)).status, 200);
    for (const actor of [manager, intake]) {
      assert.equal((await save(w, actor, { summary: "Not allowed" })).status, 403);
      assert.equal((await page(w, draftPath(), actor)).status, 403);
    }
    assert.equal((await draftRow(w)).summary, (await publishedRow(w)).summary);
    assert.equal((await save(w, editor, { summary: "Editor change" })).status, 200);
  });

  it("honors an explicit combination of manager and editor roles, but only for that program", async (t) => {
    const w = await web(t);
    const { manager } = await team(w);
    const account = (await w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: manager.email }, permissionGroup: "PROVIDER_MANAGER" } })).accountId;
    assert.equal((await page(w, draftPath(), manager)).status, 403);
    await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: account, permissionGroup: "LISTING_EDITOR", scopeType: "PROGRAM", programId: DESERT } });
    assert.equal((await page(w, draftPath(), manager)).status, 403, "an editor role for another program does not carry over");
    assert.equal((await page(w, draftPath(DESERT, DESERT_LOCATION), manager)).status, 200);
    await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: account, permissionGroup: "LISTING_EDITOR", scopeType: "PROGRAM", programId: CANYON } });
    assert.equal((await page(w, draftPath(), manager)).status, 200);
    assert.equal((await start(w, manager)).status, 200);
    assert.equal((await draftRow(w)).createdById, account);
  });

  it("refuses another program's locations, other organizations' editors, forged tokens and non-editor sessions", async (t) => {
    const w = await web(t);
    const { editor, reviewer } = await team(w);
    // Another program's location through this program's URL, and another program's URL outright.
    assert.equal((await page(w, draftPath(CANYON, DESERT_LOCATION), editor)).status, 403);
    assert.equal((await start(w, editor, { location: DESERT_LOCATION, program: CANYON })).status, 403);
    assert.equal((await page(w, draftPath(DESERT, DESERT_LOCATION), editor)).status, 403);
    assert.equal((await start(w, editor, { location: DESERT_LOCATION, program: DESERT })).status, 403);
    assert.equal((await page(w, draftPath(CANYON, "not-an-id"), editor)).status, 403);
    assert.equal((await page(w, draftPath(CANYON, "00000000-0000-4000-8000-00000000ffff"), editor)).status, 403);
    assert.equal((await page(w, draftPath(CANYON, LOCATION), reviewer)).status, 403, "a designated reviewer is not a listing editor");
    assert.equal((await page(w, draftPath(CANYON, LOCATION), { session: w.admin.session })).status, 403, "an administrator is not a listing editor");
    assert.equal(await drafts(w), 0);

    // Tokens are bound to the session, the action and the location.
    assert.equal((await start(w, editor, { csrf: "forged" })).status, 403);
    assert.equal((await start(w, editor, { csrf: w.ptoken("draft-save", LOCATION, editor.session) })).status, 403);
    assert.equal((await start(w, editor, { csrf: w.ptoken("draft-start", DESERT_LOCATION, editor.session) })).status, 403);
    assert.equal((await start(w, editor, { csrf: w.ptoken("draft-start", LOCATION, w.admin.session) })).status, 403);
    assert.equal((await send(w, `${draftPath()}/start`, editor, {})).status, 403);
    assert.equal(await drafts(w), 0);
    assert.equal((await start(w, editor)).status, 200);
    assert.equal((await save(w, editor, { summary: "x" }, { csrf: "forged" })).status, 403);
    assert.equal((await save(w, editor, { summary: "x" }, { csrf: w.ptoken("draft-start", LOCATION, editor.session) })).status, 403);
    assert.equal((await draftRow(w)).revision, 1);
  });

  it("answers without a session, from the outside listener and without the approved workstation", async (t) => {
    const w = await web(t);
    const { editor } = await team(w);
    const noSession = await page(w, draftPath(), null);
    assert.equal(noSession.status, 303);
    assert.equal(noSession.location, "/professional");
    assert.equal((await send(w, `${draftPath()}/start`, null, {})).status, 401);
    // The outside listener refuses even a valid session and token.
    assert.equal((await page(w, draftPath(), editor, w.outside)).status, 403);
    assert.equal((await send(w, `${draftPath()}/start`, editor, { csrf: w.ptoken("draft-start", LOCATION, editor.session) }, w.outside)).status, 403);
    assert.equal(await drafts(w), 0);
    assert.equal((await start(w, editor)).status, 200);
    assert.equal((await save(w, editor, { summary: "Outside" }, { revision: 1 }).then(() => draftRow(w))).summary, "Outside");
    assert.equal((await send(w, `${draftPath()}/save`, editor, { csrf: w.ptoken("draft-save", LOCATION, editor.session), revision: "2", ...await formOf(w, { summary: "Blocked" }) }, w.outside)).status, 403);
    assert.equal((await draftRow(w)).summary, "Outside");
  });

  it("rechecks authority at every save: a suspended, expired, unverified or removed editor cannot save from an open page", async (t) => {
    const w = await web(t);
    const { editor, editor2, manager, enroll } = await team(w);
    assert.equal((await start(w, editor)).status, 200);
    const grant = (actor) => w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: actor.email }, permissionGroup: "LISTING_EDITOR" } });
    // Each case uses its own editor: signs in, opens the page while authorized, then loses authority before the save.
    const cases = [
      ["suspended", { status: "SUSPENDED", suspendedAt: new Date("2026-12-05T00:00:00Z"), suspendedById: ADMIN, suspensionReason: "Fictional" }],
      ["expired", { effectiveUntil: new Date("2026-12-04T00:00:00Z") }],
      ["unverified", { verificationReference: null }],
      ["revoked", { status: "REVOKED", revokedAt: new Date("2026-12-05T00:00:00Z"), revokedById: ADMIN, revocationReason: "Fictional" }],
    ];
    for (const [label, data] of cases) {
      const actor = await enroll(address(`editor.${label}.drafts`), "LISTING_EDITOR", `Fictional Editor ${label}`);
      assert.equal((await page(w, draftPath(), actor)).status, 200, `${label}: authorized before the change`);
      const form = await formOf(w, { summary: `Attempt while ${label}` });
      await w.db.accessAssignment.update({ where: { id: (await grant(actor)).id }, data });
      const response = await send(w, `${draftPath()}/save`, actor, { csrf: w.ptoken("draft-save", LOCATION, actor.session), revision: "1", ...form });
      // The only role is gone, so the session itself ends (401) or the workspace is closed (403): never a save.
      assert.ok([401, 403].includes(response.status), `${label}: ${response.status}`);
      assert.equal((await draftRow(w)).revision, 1, label);
      assert.equal((await draftRow(w)).summary, (await publishedRow(w)).summary, label);
    }
    // An unaffected colleague still saves; then account state and organization status are rechecked too.
    assert.equal((await save(w, editor2, { summary: "Still authorized" })).status, 200);
    assert.equal((await draftRow(w)).revision, 2);
    await w.db.account.update({ where: { id: (await grant(editor)).accountId }, data: { status: "SUSPENDED" } });
    assert.ok([401, 403].includes((await save(w, editor, { summary: "Suspended account" })).status));
    assert.equal((await draftRow(w)).summary, "Still authorized");
    await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } });
    assert.ok([401, 403].includes((await page(w, draftPath(), editor2)).status));
    assert.ok([401, 403].includes((await save(w, editor2, { summary: "Inactive organization" })).status));
    assert.equal((await draftRow(w)).summary, "Still authorized");
    assert.equal((await draftRow(w)).revision, 2);
    assert.ok(manager);
  });

  it("ignores spoofed program, location, role, editor and status fields in a save", async (t) => {
    const w = await web(t);
    const { editor, intake } = await team(w);
    await start(w, editor);
    const before = await draftRow(w);
    const response = await save(w, editor, { summary: "Legit" }, { extra: {
      programId: DESERT, locationId: DESERT_LOCATION, role: "PROVIDER_MANAGER", editorId: ids.accounts.reviewer, status: "PUBLISHED", listingType: "RESEARCH",
      recurringCostState: "CONFIRMED", publishedAt: "2026-01-01", lastValidConfirmationAt: "2026-12-05", versionNumber: "99",
    } });
    assert.ok([200, 413].includes(response.status));
    const after = await draftRow(w);
    if (response.status === 200) {
      assert.equal(after.summary, "Legit");
      assert.equal(after.status, "DRAFT");
      assert.equal(after.listingType, before.listingType);
      assert.equal(after.versionNumber, before.versionNumber);
      assert.equal(after.publishedAt, null);
      assert.equal(after.lastValidConfirmationAt, null);
      assert.equal(after.recurringCostState, before.recurringCostState);
      const [row] = await edits(w, after.id);
      assert.equal(row.editor.organizationalEmail, editor.email);
    }
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: DESERT_LOCATION, status: "DRAFT" } }), 0);
    assert.equal((await save(w, intake, { summary: "No" }, { extra: { role: "LISTING_EDITOR" } })).status, 403);
  });
});

describe("starting, saving and reopening a draft", () => {
  it("starts from the published listing, copies its facts and provenance, and leaves the published version untouched", async (t) => {
    const w = await web(t);
    const { editor } = await team(w);
    const before = await publishedRow(w);
    const tables = { listing_facts: "listingFact", ...COPIED_VERSION_TABLES };
    const counts = async (versionId) => Object.fromEntries(await Promise.all(Object.entries(tables).map(async ([table, delegate]) => [table, await w.db[delegate].count({ where: { listingVersionId: versionId } })])));
    const baseCounts = await counts(before.id);
    assert.ok(Object.values(baseCounts).some((n) => n > 0));
    const snapshot = async () => JSON.stringify({ version: await publishedRow(w), counts: await counts(before.id), location: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }) });
    const frozen = await snapshot();

    const opened = await page(w, draftPath(), editor);
    assert.match(opened.html, /No draft yet/);
    assert.equal(await drafts(w), 0, "opening the page creates nothing");
    const response = await start(w, editor);
    assert.equal(response.status, 200);
    assert.match(response.html, /Pending changes\. Not published\./);
    const draft = await draftRow(w);
    assert.equal(draft.versionNumber, before.versionNumber + 1);
    assert.equal(draft.baseVersionId, before.id);
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.revision, 1);
    assert.equal(draft.createdById, (await w.db.account.findFirst({ where: { organizationalEmail: editor.email } })).id);
    assert.equal(draft.publishedAt, null);
    assert.equal(draft.reviewedAt, null);
    assert.equal(draft.lastValidConfirmationAt, null);
    assert.equal(draft.listingType, before.listingType);
    assert.equal(draft.intakeStatus, before.intakeStatus);
    for (const key of ["summary", "publicPhone", "publicWebsite", "recurringCostState", "recurringCostMinCents", "recurringCostMaxCents", "recurringBillingPeriod", "recurringCostBasis", "recurringCostNote", "upfrontCostState", "upfrontCostCents", "upfrontCostNote"]) {
      assert.equal(draft[key], before[key], key);
    }
    assert.deepEqual(await counts(draft.id), baseCounts, "every per-version table is copied");
    assert.deepEqual(await edits(w, draft.id), [], "nothing is proposed yet");
    // Provenance rows keep their recorder, reviewer and values.
    const original = await w.db.sourceEvidence.findMany({ where: { listingVersionId: before.id }, orderBy: { fieldKey: "asc" } });
    const copied = await w.db.sourceEvidence.findMany({ where: { listingVersionId: draft.id }, orderBy: { fieldKey: "asc" } });
    const pick = ({ id, listingVersionId, createdAt, updatedAt, ...rest }) => rest;
    assert.deepEqual(copied.map(pick), original.map(pick));
    assert.deepEqual((await w.db.listingFact.findMany({ where: { listingVersionId: draft.id }, orderBy: { factKey: "asc" } })).map(({ factKey, state, statement }) => [factKey, state, statement]),
      (await w.db.listingFact.findMany({ where: { listingVersionId: before.id }, orderBy: { factKey: "asc" } })).map(({ factKey, state, statement }) => [factKey, state, statement]));
    assert.equal(await snapshot(), frozen, "the published version, its facts and participation are unchanged");
  });

  it("refuses a second draft, a start with nothing published and a start while changes are in review", async (t) => {
    const w = await web(t);
    const { editor, editor2 } = await team(w);
    assert.equal((await start(w, editor)).status, 200);
    const again = await start(w, editor2);
    assert.equal(again.status, 409);
    assert.match(again.html, /already exists/);
    assert.equal(await drafts(w), 1);
    // A version in review also blocks a new draft.
    await w.db.listingVersion.update({ where: { id: (await draftRow(w)).id }, data: { status: "IN_REVIEW" } });
    const review = await start(w, editor2);
    assert.equal(review.status, 409);
    assert.match(review.html, /in review/);
    assert.match((await page(w, draftPath(), editor)).html, /In review. Locked against editing/);
    assert.equal((await save(w, editor, { summary: "No longer editable" }, { revision: 1 })).status, 409);
    // With the draft removed and nothing published, there is nothing to start from.
    await w.db.listingVersion.update({ where: { id: (await w.db.listingVersion.findFirst({ where: { status: "IN_REVIEW" } })).id }, data: { status: "REJECTED" } });
    await w.db.listingVersion.updateMany({ where: { programLocationId: LOCATION, status: "PUBLISHED" }, data: { status: "SUPERSEDED" } });
    const none = await start(w, editor);
    assert.equal(none.status, 409);
    assert.match(none.html, /no published listing/i);
    assert.match((await page(w, draftPath(), editor)).html, /No published listing to start from/);
  });

  it("creates exactly one draft when two editors start at the same time", async (t) => {
    const w = await web(t);
    const { editor, editor2 } = await team(w);
    const results = await Promise.all([start(w, editor), start(w, editor2), start(w, editor)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal(await drafts(w), 1);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: LOCATION } }), 3);
  });

  it("saves, reopens across sessions, attributes each changed field and removes attribution when changed back", async (t) => {
    const { w, editor, editor2 } = await started(t);
    const baseline = await publishedRow(w);
    const saved = await save(w, editor, {
      summary: "A calmer residence with weekly house meetings.", publicPhone: "928-555-0142", publicWebsite: "https://canyon-path.fictional-demo.example/contact",
      recurringState: "CONFIRMED", recurringAmount: "180", recurringMaxAmount: "", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON",
    });
    assert.equal(saved.status, 200);
    assert.match(saved.html, /Draft saved\. Changed: Program overview, Public phone number, Public website, Mandatory recurring housing cost\./);
    const row = await draftRow(w);
    assert.equal(row.revision, 2);
    assert.equal(row.summary, "A calmer residence with weekly house meetings.");
    assert.equal(row.recurringCostMinCents, 18000);
    assert.equal(row.recurringCostMaxCents, 18000);
    assert.equal(row.upfrontCostCents, baseline.upfrontCostCents);

    // A different editor, in a different session, reopens it and sees the proposals with their author.
    const reopened = await page(w, draftPath(), editor2);
    assert.equal(reopened.status, 200);
    assert.match(reopened.html, /A calmer residence with weekly house meetings\./);
    assert.match(reopened.html, /928-555-0142/);
    assert.match(reopened.html, /Proposed change, not published\.<\/strong> Proposed by Fictional Editor One/);
    assert.match(reopened.html, /\$180 a week/);
    assert.match(reopened.html, /Base version 2 \(published when this draft started\)[\s\S]*\$175 a week/, "the base amount stays visible beside it, labeled as the base");
    assert.equal(reopened.html.includes("Published now"), false);
    assert.match(reopened.html, /Upfront costs[\s\S]*Unchanged from base version 2/);
    assert.deepEqual((await edits(w, row.id)).map((e) => e.fieldKey), ["publicPhone", "publicWebsite", "recurringCost", "summary"]);

    // Editor two changes a different group; attribution stays per field.
    assert.equal((await save(w, editor2, { upfrontState: "CONFIRMED", upfrontAmount: "200", upfrontNote: "Security deposit" })).status, 200);
    const byField = Object.fromEntries((await edits(w, row.id)).map((e) => [e.fieldKey, e.editor.displayName]));
    assert.deepEqual(byField, { publicPhone: "Fictional Editor One", publicWebsite: "Fictional Editor One", recurringCost: "Fictional Editor One", summary: "Fictional Editor One", upfrontCost: "Fictional Editor Two" });
    // Saving the same values again is not a change: no new revision, attribution unchanged.
    const revision = (await draftRow(w)).revision;
    const same = await save(w, editor, {});
    assert.match(same.html, /Nothing was saved because nothing changed/);
    assert.equal((await draftRow(w)).revision, revision);
    // Changing a field back to the published value drops its proposal.
    assert.equal((await save(w, editor, { publicPhone: baseline.publicPhone ?? "" })).status, 200);
    assert.ok(!(await edits(w, row.id)).some((e) => e.fieldKey === "publicPhone"));
    assert.equal((await draftRow(w)).publicPhone, baseline.publicPhone);
    assert.equal((await draftRow(w)).lastEditedById, (await w.db.account.findFirst({ where: { organizationalEmail: editor.email } })).id);
    // The listing page points at the draft.
    assert.match((await page(w, `/provider/programs/${CANYON}/listing`, editor2)).html, /Draft 3 in progress\. Not published\./);
  });

  it("shows validation errors with the typed values kept and nothing saved", async (t) => {
    const { w, editor } = await started(t);
    const before = await draftRow(w);
    const bad = await save(w, editor, { summary: "Kept <b>as typed</b>", recurringState: "CONFIRMED", recurringAmount: "", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON", publicWebsite: "javascript:alert(1)" });
    assert.equal(bad.status, 400);
    assert.match(bad.html, /There is a problem with this draft/);
    assert.match(bad.html, /href="#recurringAmount"/);
    assert.match(bad.html, /href="#publicWebsite"/);
    assert.match(bad.raw, /Kept &lt;b&gt;as typed&lt;\/b&gt;/);
    assert.match(bad.raw, /value="javascript:alert\(1\)"/);
    assert.equal(bad.raw.includes("<b>as typed</b>"), false, "typed text is escaped");
    const after = await draftRow(w);
    assert.equal(after.revision, before.revision);
    assert.equal(after.summary, before.summary);
    assert.equal(after.recurringCostState, before.recurringCostState);
    assert.deepEqual(await edits(w, after.id), []);
  });

  it("escapes saved text everywhere and stores it exactly as typed", async (t) => {
    const { w, editor, editor2 } = await started(t);
    const text = `<script>alert("x")</script> & "quotes" 'single'`;
    assert.equal((await save(w, editor, { summary: text, recurringNote: "<img src=x onerror=1>" })).status, 200);
    assert.equal((await draftRow(w)).summary, text);
    const raw = await (await w.get(w.inside, draftPath(), editor2.session)).text();
    assert.equal(raw.includes("<script>alert"), false);
    assert.equal(raw.includes("<img src=x"), false);
    assert.match(raw, /&lt;script&gt;/);
  });
});

describe("competing editors", () => {
  it("refuses a stale save, keeps both sets of entries visible and writes nothing", async (t) => {
    const { w, editor, editor2 } = await started(t);
    const opened = (await draftRow(w)).revision;
    assert.equal((await save(w, editor, { summary: "Editor one's overview", publicPhone: "928-555-0100" }, { revision: opened })).status, 200);
    const stale = await save(w, editor2, { summary: "Editor two's overview", publicPhone: "928-555-0111", upfrontState: "CONFIRMED", upfrontAmount: "300" }, { revision: opened });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /Nothing was saved/);
    assert.match(stale.html, /Your entries differ from the newer saved draft/);
    assert.match(stale.html, /Fictional Editor One/);
    assert.match(stale.html, /Editor one's overview/, "the saved text is shown");
    assert.match(stale.html, /Editor two's overview/, "the typed text is kept");
    assert.match(stale.html, /\$300/);
    assert.match(stale.html, /name="resolving" value="1"/);
    assert.match(stale.html, new RegExp(`name="revision" value="${opened + 1}"`));
    const row = await draftRow(w);
    assert.equal(row.summary, "Editor one's overview");
    assert.equal(row.publicPhone, "928-555-0100");
    assert.equal(row.revision, opened + 1);
    assert.equal(row.upfrontCostCents, (await publishedRow(w)).upfrontCostCents);
    // A malformed, missing or future revision is also refused.
    for (const revision of ["", "abc", "0", "-1", "9999", "1.5", `${opened + 2}`, "1e1"]) {
      assert.equal((await save(w, editor2, { summary: "No" }, { revision })).status, 409, `revision ${revision}`);
    }
    assert.equal((await draftRow(w)).summary, "Editor one's overview");
  });

  it("lets an editor save over a newer draft only after reviewing and confirming it", async (t) => {
    const { w, editor, editor2 } = await started(t);
    const opened = (await draftRow(w)).revision;
    await save(w, editor, { summary: "First" }, { revision: opened });
    const stale = await save(w, editor2, { summary: "Second" }, { revision: opened });
    assert.equal(stale.status, 409);
    const current = (await draftRow(w)).revision;
    // The conflict form resubmits with the current revision and the conflict marker, but needs the confirmation.
    const unconfirmed = await save(w, editor2, { summary: "Second" }, { revision: current, extra: { resolving: "1" } });
    assert.equal(unconfirmed.status, 400);
    assert.match(unconfirmed.html, /href="#overwrite"/);
    assert.match(unconfirmed.html, /id="overwrite"/, "the confirmation control is still on the page");
    assert.match(unconfirmed.html, /Your entries differ from the newer saved draft/);
    assert.equal((await draftRow(w)).summary, "First");
    const confirmed = await save(w, editor2, { summary: "Second" }, { revision: current, extra: { resolving: "1", overwrite: "yes" } });
    assert.equal(confirmed.status, 200);
    assert.equal((await draftRow(w)).summary, "Second");
    const proposals = await edits(w, (await draftRow(w)).id);
    assert.equal(proposals.find((e) => e.fieldKey === "summary").editor.displayName, "Fictional Editor Two");
  });

  it("lets exactly one of several simultaneous saves from the same revision win", async (t) => {
    const { w, editor, editor2 } = await started(t);
    const revision = (await draftRow(w)).revision;
    const results = await Promise.all([
      save(w, editor, { summary: "A" }, { revision }), save(w, editor2, { summary: "B" }, { revision }), save(w, editor, { summary: "C" }, { revision }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    const row = await draftRow(w);
    assert.equal(row.revision, revision + 1);
    assert.ok(["A", "B", "C"].includes(row.summary));
    assert.equal((await edits(w, row.id)).length, 1);
  });

  it("reports a save whose draft disappeared and offers a fresh start", async (t) => {
    const { w, editor } = await started(t);
    const row = await draftRow(w);
    const revision = row.revision;
    await w.db.listingDraftEdit.deleteMany({ where: { listingVersionId: row.id } });
    await w.db.listingVersion.update({ where: { id: row.id }, data: { status: "REJECTED" } });
    const response = await save(w, editor, { summary: "Orphan" }, { revision });
    assert.equal(response.status, 409);
    assert.match(response.html, /no longer has an open draft/);
    assert.match(response.html, /Start a draft from version/);
  });

  // The form names the exact draft it was built from. Closing a draft and starting another resets the revision
  // number, so a revision match alone must never let an old form write to the new draft.
  async function replaceDraft(w, editor, editor2, { saveInB = false } = {}) {
    const a = await draftRow(w);
    const formA = { csrf: w.ptoken("draft-save", LOCATION, editor.session), draftId: a.id, revision: String(a.revision), ...await formOf(w, { summary: "From the closed draft A" }) };
    await w.db.listingDraftEdit.deleteMany({ where: { listingVersionId: a.id } });
    await w.db.listingVersion.update({ where: { id: a.id }, data: { status: "REJECTED" } });
    assert.equal((await start(w, editor2)).status, 200, "draft B started");
    let b = await draftRow(w);
    assert.notEqual(b.id, a.id);
    if (saveInB) {
      assert.equal((await save(w, editor2, { summary: "Draft B's own overview" })).status, 200);
      b = await draftRow(w);
    }
    return { a, b, formA };
  }
  const bState = async (w, id) => JSON.stringify({ row: await w.db.listingVersion.findUnique({ where: { id } }), edits: await edits(w, id) });

  it("refuses an old form for a closed draft after a new draft starts at the same revision, leaving the new draft and its attribution unchanged", async (t) => {
    const { w, editor, editor2 } = await started(t);
    const { a, b, formA } = await replaceDraft(w, editor, editor2);
    assert.equal(a.revision, b.revision, "both drafts are at revision 1");
    const before = await bState(w, b.id);
    const response = await send(w, `${draftPath()}/save`, editor, formA);
    assert.equal(response.status, 409);
    assert.match(response.html, /no longer the open draft/);
    assert.match(response.html, /Your entries differ from the newer saved draft/, "the typed text is kept with a comparison");
    assert.match(response.html, /From the closed draft A/);
    assert.match(response.html, new RegExp(`name="draftId" value="${b.id}"`), "the page now carries the open draft's ID");
    assert.equal(await bState(w, b.id), before);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: a.id } })).summary, a.summary, "the closed draft is not written either");
    assert.deepEqual(await edits(w, b.id), []);
    // Resubmitting the old form again changes nothing.
    assert.equal((await send(w, `${draftPath()}/save`, editor, formA)).status, 409);
    assert.equal(await bState(w, b.id), before);
  });

  it("refuses an old form whose revision also matches a later revision of the new draft, keeping its attribution", async (t) => {
    const { w, editor, editor2 } = await started(t);
    await save(w, editor, { summary: "Draft A at revision 2" });
    const { a, b, formA } = await replaceDraft(w, editor, editor2, { saveInB: true });
    assert.equal(a.revision, 2);
    assert.equal(b.revision, 2, "the new draft reached the same revision number");
    const before = await bState(w, b.id);
    assert.equal(JSON.parse(before).edits.length, 1);
    const response = await send(w, `${draftPath()}/save`, editor, { ...formA, summary: "From the closed draft A, revision 2" });
    assert.equal(response.status, 409);
    assert.equal(await bState(w, b.id), before);
    assert.equal((await draftRow(w)).summary, "Draft B's own overview");
    assert.equal((await edits(w, b.id))[0].editor.displayName, "Fictional Editor Two");
    // Even with the overwrite confirmation, an old draft's form cannot write to the new draft.
    assert.equal((await send(w, `${draftPath()}/save`, editor, { ...formA, resolving: "1", overwrite: "yes" })).status, 409);
    assert.equal(await bState(w, b.id), before);
  });

  it("refuses a missing, malformed or other-location draft ID without writing, and still saves with the right one", async (t) => {
    const { w, editor } = await started(t);
    const canyon = await draftRow(w);
    // Another location's draft: a real DRAFT on a program the editor does not hold, with a matching revision.
    const desertBase = await w.db.listingVersion.findFirst({ where: { programLocationId: DESERT_LOCATION, status: "PUBLISHED" } });
    const other = await w.db.listingVersion.create({ data: {
      programLocationId: DESERT_LOCATION, versionNumber: desertBase.versionNumber + 1, listingType: desertBase.listingType, status: "DRAFT", baseVersionId: desertBase.id,
      summary: desertBase.summary, createdById: ADMIN, lastEditedById: ADMIN, lastEditedAt: new Date(),
    } });
    const otherBefore = await bState(w, other.id);
    const canyonBefore = await bState(w, canyon.id);
    for (const [label, draftId] of [
      ["missing", null], ["empty", ""], ["malformed", "not-a-draft-id"], ["another location's draft", other.id],
      ["the published version", (await publishedRow(w)).id], ["a random UUID", "00000000-0000-4000-8000-00000000ffff"], ["an array", ["a", "b"]],
    ]) {
      const response = await save(w, editor, { summary: `Attempt with ${label}` }, { draftId, revision: canyon.revision });
      assert.ok([409, 400].includes(response.status), `${label}: ${response.status}`);
      assert.equal(await bState(w, canyon.id), canyonBefore, `${label}: the draft is unchanged`);
      assert.equal(await bState(w, other.id), otherBefore, `${label}: the other location's draft is unchanged`);
    }
    // Saving through the other location's URL is refused outright, and its own draft ID does not help.
    assert.equal((await save(w, editor, { summary: "Cross" }, { location: DESERT_LOCATION, program: DESERT, draftId: other.id, revision: other.revision })).status, 403);
    assert.equal(await bState(w, other.id), otherBefore);
    // The same session saves normally with the matching ID (upper case is the same ID).
    assert.equal((await save(w, editor, { summary: "With the right ID" }, { draftId: canyon.id.toUpperCase() })).status, 200);
    assert.equal((await draftRow(w)).summary, "With the right ID");
  });

  it("notices when the published listing moved on after a draft started", async (t) => {
    const { w, editor } = await started(t);
    const published = await publishedRow(w);
    const draft = await draftRow(w);
    await w.db.listingVersion.update({ where: { id: published.id }, data: { status: "SUPERSEDED" } });
    await w.db.listingVersion.create({ data: {
      programLocationId: LOCATION, versionNumber: 9, listingType: "PROVIDER_MANAGED", status: "PUBLISHED", reviewedById: ADMIN, reviewedAt: new Date(), publishedById: ADMIN, publishedAt: new Date(), lastValidConfirmationAt: new Date(),
    } });
    const html = (await page(w, draftPath(), editor)).html;
    assert.match(html, /The published listing has changed since this draft started/);
    assert.match(html, /Version 9 is now published/);
    // The comparison is labeled as the draft's base, never as the current published version.
    assert.match(html, /comparisons below are against base version 2/);
    assert.equal(html.includes("Published now"), false);
    assert.equal(html.includes("Unchanged from the published version"), false);
    await save(w, editor, { summary: "Changed after the base moved", upfrontState: "CONFIRMED", upfrontAmount: "151", upfrontNote: "Deposit" });
    const moved = (await page(w, draftPath(), editor)).html;
    assert.match(moved, /Base version 2 \(not the current published version\)/);
    assert.match(moved, /Unchanged from base version 2\./);
    assert.equal(moved.includes("Published now"), false);
    assert.equal(moved.includes("Unchanged from the published version"), false);
    assert.equal((await draftRow(w)).baseVersionId, draft.baseVersionId);
  });
});

describe("cost semantics in saved drafts", () => {
  it("stores ranges, billing periods and bases in the original period and shows the catalog's weekly equivalent", async (t) => {
    const { w, editor } = await started(t);
    const response = await save(w, editor, { recurringState: "CONFIRMED", recurringAmount: "800", recurringMaxAmount: "910", recurringPeriod: "CALENDAR_MONTH", recurringBasis: "PER_HOUSEHOLD", recurringNote: "Utilities included" });
    assert.equal(response.status, 200);
    const row = await draftRow(w);
    assert.deepEqual([row.recurringCostState, row.recurringCostMinCents, row.recurringCostMaxCents, row.recurringBillingPeriod, row.recurringCostBasis, row.recurringCostNote],
      ["CONFIRMED", 80000, 91000, "CALENDAR_MONTH", "PER_HOUSEHOLD", "Utilities included"]);
    // Catalog conversion: monthly x 12 / 52, a range uses both bounds, shown for the saved draft only.
    assert.match(response.html, /\$184\.62 to \$210 a week/);
    assert.match(response.html, /billed \$800 to \$910 per calendar month/);
    assert.equal(row.upfrontCostCents, (await publishedRow(w)).upfrontCostCents, "upfront charges stay separate and unchanged");
  });

  it("saves unknown costs as unknown with no amount, period or basis, and conditional costs without a fixed amount", async (t) => {
    const { w, editor } = await started(t);
    assert.equal((await save(w, editor, { recurringState: "UNKNOWN", recurringAmount: "", recurringMaxAmount: "", recurringPeriod: "", recurringBasis: "", upfrontState: "UNKNOWN", upfrontAmount: "", upfrontNote: "Deposit not yet confirmed" })).status, 200);
    let row = await draftRow(w);
    assert.deepEqual([row.recurringCostState, row.recurringCostMinCents, row.recurringCostMaxCents, row.recurringBillingPeriod, row.recurringCostBasis], ["UNKNOWN", null, null, null, null]);
    assert.deepEqual([row.upfrontCostState, row.upfrontCostCents, row.upfrontCostNote], ["UNKNOWN", null, "Deposit not yet confirmed"]);
    const page1 = (await page(w, draftPath(), editor)).html;
    assert.match(page1, /Not yet confirmed/);
    assert.equal(/\$0\b/.test(page1.split("Edit the draft")[0]), false, "unknown is never shown as zero");
    assert.equal((await save(w, editor, { recurringState: "CONDITIONAL", recurringNote: "Sliding scale by income", upfrontState: "CONDITIONAL", upfrontNote: "Depends on length of stay" })).status, 200);
    row = await draftRow(w);
    assert.deepEqual([row.recurringCostState, row.recurringCostMaxCents, row.recurringCostNote], ["CONDITIONAL", null, "Sliding scale by income"]);
    assert.deepEqual([row.upfrontCostState, row.upfrontCostCents], ["CONDITIONAL", null]);
    // A rejected combination writes nothing.
    const revision = row.revision;
    assert.equal((await save(w, editor, { recurringState: "UNKNOWN", recurringAmount: "50", recurringNote: "" })).status, 400);
    assert.equal((await draftRow(w)).revision, revision);
  });

  it("accepts an explicit zero only when typed and distinguishes it from unknown", async (t) => {
    const { w, editor } = await started(t);
    assert.equal((await save(w, editor, { upfrontState: "CONFIRMED", upfrontAmount: "0", upfrontNote: "" })).status, 200);
    const row = await draftRow(w);
    assert.deepEqual([row.upfrontCostState, row.upfrontCostCents], ["CONFIRMED", 0]);
    assert.match((await page(w, draftPath(), editor)).html, /None \(confirmed\)/);
  });
});

describe("public isolation", () => {
  it("never changes the published version, search data, profiles, comparison or participation, however a draft is edited", async (t) => {
    const w = await web(t);
    const { editor } = await team(w);
    const clock = () => new Date("2026-11-24T19:00:00.000Z");
    const catalog = createDatabaseCatalog(async () => w.db, { clock });
    const pub = await startTestServer({ catalog });
    t.after(pub.close);
    const ids4 = Object.values(ids.programLocations);
    const publicView = async () => ({
      listed: JSON.stringify(await catalog.listPublished()),
      profiles: JSON.stringify(await Promise.all(ids4.map((id) => catalog.getProfile(id)))),
      pages: await Promise.all(ids4.map(async (id) => (await fetch(`${pub.baseUrl}/programs/${id}`)).text())),
      results: await (await fetch(`${pub.baseUrl}/search`, { method: "POST", body: new URLSearchParams({ place: "86442", radius: "50", intent: "apply" }) })).text(),
      compare: await (await fetch(`${pub.baseUrl}/compare`, { method: "POST", body: new URLSearchParams({ selected: ids4.slice(0, 2).join(",") }) })).text(),
    });
    const internal = async () => JSON.stringify({
      published: await w.db.listingVersion.findMany({ where: { status: { not: "DRAFT" } }, orderBy: { id: "asc" } }),
      locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
      evidence: await w.db.sourceEvidence.findMany({ where: { listingVersion: { status: { not: "DRAFT" } } }, orderBy: { id: "asc" } }),
      facts: await w.db.listingFact.findMany({ where: { listingVersion: { status: { not: "DRAFT" } } }, orderBy: { id: "asc" } }),
    });
    const publicBefore = await publicView();
    const internalBefore = await internal();

    assert.equal((await start(w, editor)).status, 200);
    assert.equal((await save(w, editor, {
      summary: "DRAFT-ONLY OVERVIEW", publicPhone: "928-555-0199", publicWebsite: "https://draft-only.fictional-demo.example",
      recurringState: "CONFIRMED", recurringAmount: "1", recurringPeriod: "DAILY", recurringBasis: "PER_PERSON", upfrontState: "CONFIRMED", upfrontAmount: "9999", upfrontNote: "DRAFT-ONLY DEPOSIT",
    })).status, 200);
    assert.equal((await save(w, editor, { summary: "DRAFT-ONLY OVERVIEW 2" })).status, 200);
    assert.equal((await save(w, editor, { summary: "" })).status, 200);

    const publicAfter = await publicView();
    assert.deepEqual(publicAfter, publicBefore);
    assert.equal(await internal(), internalBefore);
    const everything = JSON.stringify(publicAfter);
    assert.equal(/DRAFT-ONLY|928-555-0199|draft-only/.test(everything), false);
    const published = await publishedRow(w);
    assert.equal(published.lastValidConfirmationAt.toISOString(), new Date("2026-11-19T17:00:00.000Z").toISOString());
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "PUBLISHED" } }), 1);
    const draft = await draftRow(w);
    assert.equal(draft.lastValidConfirmationAt, null);
    assert.equal(draft.reviewedAt, null);
    assert.equal(draft.publishedAt, null);
    // Opening, starting and saving read or write no other program's listing.
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: { not: LOCATION }, status: { in: ["DRAFT", "IN_REVIEW"] } } }), 0);
  });

  it("does not let a draft change the freshness decision, the participation state or a day-60 listing's visibility", async (t) => {
    const { w, editor } = await started(t);
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => new Date("2027-02-01T00:00:00.000Z") });
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false, "the Canyon listing is past day 60");
    await save(w, editor, { summary: "Editing does not confirm anything" });
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false, "a draft edit is not a confirmation");
    assert.equal(await catalog.getProfile(LOCATION), null);
    const location = await w.db.programLocation.findUnique({ where: { id: LOCATION } });
    // The seed's fictional question setting for Canyon is unchanged by the draft.
    assert.deepEqual([location.participationStatus, location.inquiriesEnabled, location.applicationsEnabled], ["PARTICIPATING", true, false]);
  });
});

describe("draft data integrity", () => {
  it("copies every table that holds per-version rows (a new table cannot be forgotten)", async (t) => {
    const w = await web(t);
    const rows = await w.db.$queryRaw`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'listing_version_id' ORDER BY table_name`;
    const actual = rows.map((r) => r.table_name).sort();
    assert.deepEqual(actual, [...Object.keys(COPIED_VERSION_TABLES), ...UNCOPIED_VERSION_TABLES].sort());
  });

  it("rejects, in the database itself, a draft that carries a publication date or a second open draft", async (t) => {
    const { w } = await started(t);
    const draft = await draftRow(w);
    await assert.rejects(w.db.listingVersion.update({ where: { id: draft.id }, data: { lastValidConfirmationAt: new Date() } }), /listing_versions_open_version_check|check/i);
    // A second revision draft (with the same base) is refused by the one-open-draft index. A draft with no base version on
    // a published location is refused even earlier, by the first-listing guard (test/provider-first-listing.test.js).
    await assert.rejects(w.db.listingVersion.create({ data: { programLocationId: LOCATION, versionNumber: 50, listingType: "PROVIDER_MANAGED", status: "DRAFT", baseVersionId: draft.baseVersionId } }), /one_open_draft|Unique/i);
    assert.equal(await drafts(w), 1);
  });
});
