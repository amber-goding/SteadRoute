import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { editableValues, formStrings } from "../src/provider/listing-draft.js";
import { CONDITIONS_LIMIT, evaluateMinimums, proposalBlock } from "../src/provider/listing-review.js";
import {
  CHOICE, CONDITIONS, KEEP, confirmedNote, describeReentryStrings, meaningChanged, parseReentry, publicReentryWording, reentryDiffers, reentryStrings, supportName,
} from "../src/provider/listing-reentry.js";
import { startTestServer } from "./helpers.js";
import { address, web } from "./enrollment-fixture.js";
import {
  COST, LOCATION, NO_REENTRY_SUPPORT, RIVERBEND, RIVERBEND_LOCATION, allChecks, discard, draftPath, grantEditor, openRow, page, phoenixDay, plain, publishChanges, publishedRow, returnChanges, review,
  reviewTeam, saveDraft, send, setReentry, shownSnapshot, startDraft, submissionsOf, submit, withdraw,
} from "./provider-review-fixture.js";

// Manual reentry acceptance proposals in the listing draft and publication workflow (PRD sections 8, 9, 23) in the
// fictional enrollment demo. The database is PGlite through Prisma and the real migrations: one connection, so
// simultaneous requests are serialized by this engine rather than racing between connections. Everything is fictional.
const DAY = 24 * 60 * 60 * 1000;
const SEED_REVIEWER = "Fictional SteadRoute Reviewer";
const SUPPORT_TITLE = "Office letter about reentry acceptance (fictional)";
const CONDITION = "A referral from a case manager is needed (fictional)";
const WORDING = "Accepts people returning from incarceration";
const json = (value) => JSON.stringify(value);
const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const accountOf = async (w, person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
const ready = async (t) => { const w = await web(t); return { w, people: await reviewTeam(w) }; };
// Professional sessions end after 15 idle minutes, so a person signs in again after the clock moves hours or days.
const again = async (w, person) => ({ ...person, ...await w.login(person.email, person.password, person.key) });

const proposalsOf = (w, versionId) => w.db.listingReentryProposal.findMany({ where: { listingVersionId: versionId }, orderBy: [{ proposedAt: "asc" }, { id: "asc" }] });
const currentOf = async (w, versionId) => (await proposalsOf(w, versionId)).filter((p) => p.withdrawnAt === null);
const factOf = (w, versionId) => w.db.listingReentryFact.findUnique({ where: { listingVersionId: versionId } });
const wordingOf = (w, versionId) => w.db.listingFact.findUnique({ where: { listingVersionId_factKey: { listingVersionId: versionId, factKey: "REENTRY_ACCEPTANCE" } } });

// Everything a proposal action must leave alone (or change exactly), as one comparable string.
const state = async (w) => json({
  versions: await w.db.listingVersion.findMany({ orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
  evidence: await w.db.sourceEvidence.findMany({ orderBy: { id: "asc" } }),
  submissions: await w.db.listingSubmission.findMany({ orderBy: { id: "asc" } }),
  checks: await w.db.listingReviewCheck.count(),
  edits: await w.db.listingDraftEdit.findMany({ orderBy: { id: "asc" } }),
  proposals: await w.db.listingReentryProposal.findMany({ orderBy: { id: "asc" } }),
  reentry: await w.db.listingReentryFact.findMany({ orderBy: { id: "asc" } }),
  facts: await w.db.listingFact.findMany({ orderBy: { id: "asc" } }),
});
// What participants rely on: the published versions with their typed reentry values and wording, and the settings.
const publicState = async (w) => json({
  published: await w.db.listingVersion.findMany({ where: { status: "PUBLISHED" }, orderBy: { id: "asc" } }),
  reentry: await w.db.listingReentryFact.findMany({ where: { listingVersion: { status: "PUBLISHED" } }, orderBy: { id: "asc" } }),
  facts: await w.db.listingFact.findMany({ where: { listingVersion: { status: "PUBLISHED" } }, orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
});

// The reentry section of the draft form: the choice, the conditions and the support, as a browser would post them.
const supportFields = (w, over = {}) => ({
  [supportName("type")]: "PROVIDER_CONFIRMATION", [supportName("title")]: SUPPORT_TITLE, [supportName("url")]: "", [supportName("date")]: phoenixDay(w.now()), ...over,
});
const STATED = ["ACCEPTS", "ACCEPTS_WITH_CONDITIONS", "DOES_NOT_ACCEPT"];
const propose = (w, choice, over = {}) => ({
  [CHOICE]: choice, [CONDITIONS]: choice === "ACCEPTS_WITH_CONDITIONS" ? CONDITION : "", ...(STATED.includes(choice) ? supportFields(w) : {}), ...over,
});
const ok = (response, label = "") => { assert.equal(response.status, 200, `${label} ${response.html.slice(0, 300)}`); return response; };
// A started draft and the editor's saved proposal.
async function proposed(w, editor, choice = "ACCEPTS", over = {}) {
  ok(await startDraft(w, editor), "start");
  ok(await saveDraft(w, editor, propose(w, choice, over)), "save");
  return openRow(w);
}
// A proposal submitted for review (nothing else changed, so no evidence entry is needed).
async function proposedAndSubmitted(w, editor, choice = "ACCEPTS", over = {}) {
  const row = await proposed(w, editor, choice, over);
  ok(await submit(w, editor, { groups: [] }), "submit");
  return row;
}
const failing = async (w, table, when) => {
  await w.db.$executeRawUnsafe(`CREATE FUNCTION fictional_failure() RETURNS trigger AS $$ BEGIN IF ${when} THEN RAISE EXCEPTION 'fictional failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
  await w.db.$executeRawUnsafe(`CREATE TRIGGER zz_fictional_failure BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION fictional_failure()`);
  return async () => {
    await w.db.$executeRawUnsafe(`DROP TRIGGER zz_fictional_failure ON ${table}`);
    await w.db.$executeRawUnsafe("DROP FUNCTION fictional_failure()");
  };
};

describe("reentry proposal rule units", () => {
  const now = new Date("2026-12-07T19:00:00.000Z");
  const support = (over = {}) => ({ [supportName("type")]: "PROVIDER_CONFIRMATION", [supportName("title")]: "Office letter (fictional)", [supportName("url")]: "", [supportName("date")]: "2026-12-06", ...over });
  const form = (choice, over = {}) => ({ [CHOICE]: choice, [CONDITIONS]: "", ...over });
  const parse = (body, current = null) => parseReentry(body, now, current);
  const row = (over = {}) => ({
    acceptance: "ACCEPTS", conditions: null, supportSourceType: "PROVIDER_CONFIRMATION", supportTitle: "Office letter (fictional)", supportUrl: null,
    supportDatedAt: new Date("2026-12-06T07:00:00.000Z"), proposedBy: { displayName: "Fictional Editor" }, ...over,
  });

  it("leaves the proposal alone for a form with no reentry section, and treats a section equal to the saved proposal as unchanged", () => {
    assert.deepEqual(parse({ summary: "We accept everyone returning from prison" }), { present: false });
    assert.deepEqual(parse(form(KEEP)), { present: true, unchanged: true });
    assert.deepEqual(parse(form("ACCEPTS", support()), row()), { present: true, unchanged: true });
    assert.deepEqual(reentryStrings(null), { [CHOICE]: KEEP, [CONDITIONS]: "", [supportName("type")]: "", [supportName("title")]: "", [supportName("url")]: "", [supportName("date")]: "" });
    assert.equal(reentryStrings(row())[supportName("date")], "2026-12-06");
  });

  it("types each of the four states from the explicit choice, never from prose", () => {
    const unknown = parse(form("UNKNOWN"));
    assert.deepEqual(unknown.errors, {});
    assert.deepEqual(unknown.proposal, { acceptance: "UNKNOWN", conditions: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null });
    const accepts = parse(form("ACCEPTS", support()));
    assert.deepEqual(accepts.errors, {});
    assert.deepEqual(
      [accepts.proposal.acceptance, accepts.proposal.conditions, accepts.proposal.supportSourceType, accepts.proposal.supportTitle, accepts.proposal.supportUrl, accepts.proposal.supportDatedAt.toISOString()],
      ["ACCEPTS", null, "PROVIDER_CONFIRMATION", "Office letter (fictional)", null, "2026-12-06T07:00:00.000Z"],
    );
    const conditional = parse(form("ACCEPTS_WITH_CONDITIONS", { ...support(), [CONDITIONS]: "A referral is needed (fictional)" }));
    assert.deepEqual([conditional.errors, conditional.proposal.acceptance, conditional.proposal.conditions], [{}, "ACCEPTS_WITH_CONDITIONS", "A referral is needed (fictional)"]);
    const negative = parse(form("DOES_NOT_ACCEPT", support()));
    assert.deepEqual([negative.errors, negative.proposal.acceptance, negative.proposal.conditions], [{}, "DOES_NOT_ACCEPT", null]);
    // Words that say "accepts" in a field that is not the choice never choose the value.
    const keep = parse(form(KEEP, { summary: "Accepts everyone", [CONDITIONS]: "" }));
    assert.deepEqual(keep, { present: true, unchanged: true });
    const prose = parse(form("UNKNOWN", { [CONDITIONS]: "Accepts everyone returning from prison" }));
    assert.ok(prose.errors[CHOICE], "text where none belongs is refused, not read as a value");
  });

  it("requires conditions where acceptance depends on them and support for every stated value", () => {
    assert.match(parse(form("ACCEPTS_WITH_CONDITIONS", support())).errors[CONDITIONS], /State the conditions/);
    assert.match(parse(form("ACCEPTS_WITH_CONDITIONS", { ...support(), [CONDITIONS]: "   " })).errors[CONDITIONS], /State the conditions/);
    assert.match(parse(form("ACCEPTS", { ...support(), [CONDITIONS]: "A referral" })).errors[CONDITIONS], /Conditions apply only to/);
    assert.match(parse(form("DOES_NOT_ACCEPT", { ...support(), [CONDITIONS]: "A referral" })).errors[CONDITIONS], /Conditions apply only to/);
    for (const stated of STATED) {
      const body = form(stated, stated === "ACCEPTS_WITH_CONDITIONS" ? { [CONDITIONS]: "A referral is needed (fictional)" } : {});
      const errors = parse(body).errors;
      for (const part of ["type", "title", "date"]) assert.ok(errors[supportName(part)], `${stated} without support: ${part}`);
      for (const part of ["type", "title", "date"]) {
        const partial = parse({ ...body, ...support(), [supportName(part)]: "" }).errors;
        assert.ok(partial[supportName(part)], `${stated} missing ${part}`);
      }
    }
    assert.ok(parse(form("UNKNOWN", support())).errors[CHOICE], "an unknown value has no support to give");
    assert.ok(parse(form(KEEP, support())).errors[CHOICE], "keeping the confirmed value has no support to give");
    assert.ok(parse(form("ACCEPTS_EVERYONE", support())).errors[CHOICE]);
    assert.ok(parse({ ...form("ACCEPTS", support()), [CHOICE]: ["ACCEPTS", "UNKNOWN"] }).errors[CHOICE]);
    assert.ok(parse(form("ACCEPTS", support({ [supportName("type")]: "REVIEWER_CONTACT" }))).errors[supportName("type")], "a reviewer's own contact is not an editor's support");
    assert.ok(parse(form("ACCEPTS", support({ [supportName("date")]: "2026-10-01" }))).errors[supportName("date")], "support older than 60 days");
    assert.ok(parse(form("ACCEPTS", support({ [supportName("date")]: "2026-12-08" }))).errors[supportName("date")], "support from the future");
    assert.ok(parse(form("ACCEPTS", support({ [supportName("url")]: "https://example.org/x" }))).errors[supportName("url")], "a provider confirmation has no address");
    assert.ok(parse(form("ACCEPTS", support({ [supportName("type")]: "PUBLIC_WEBPAGE" }))).errors[supportName("url")], "a public web page needs one");
  });

  it("sets a saved proposal's own entries aside when it is cleared or made unknown, but refuses anything newly typed there", () => {
    const saved = row({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A referral is needed (fictional)" });
    const prefilled = { ...support(), [CONDITIONS]: "A referral is needed (fictional)" };
    // The form still carries the saved proposal's conditions and support, so choosing another value starts from them.
    assert.deepEqual(parse(form(KEEP, prefilled), saved), { present: true, errors: {}, proposal: null }, "clearing the proposal");
    assert.deepEqual(parse(form("UNKNOWN", prefilled), saved).proposal, { acceptance: "UNKNOWN", conditions: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null });
    assert.deepEqual(parse(form("UNKNOWN", prefilled), saved).errors, {});
    // New text typed beside "keep" or "not yet confirmed" is refused rather than dropped.
    assert.ok(parse(form(KEEP, { ...prefilled, [supportName("title")]: "A different letter (fictional)" }), saved).errors[CHOICE]);
    assert.ok(parse(form("UNKNOWN", { ...prefilled, [CONDITIONS]: "Something new" }), saved).errors[CHOICE]);
    // A stated value never inherits the old conditions silently: a plain acceptance with them is still refused.
    assert.match(parse(form("ACCEPTS", prefilled), saved).errors[CONDITIONS], /Conditions apply only to/);
  });

  it("bounds and cleans the conditions that become public wording", () => {
    const conditional = (text) => parse(form("ACCEPTS_WITH_CONDITIONS", { ...support(), [CONDITIONS]: text }));
    assert.deepEqual(conditional("x".repeat(CONDITIONS_LIMIT)).errors, {});
    assert.match(conditional("x".repeat(CONDITIONS_LIMIT + 1)).errors[CONDITIONS], /400 characters or fewer/);
    assert.match(conditional("two\nlines").errors[CONDITIONS], /one line/);
    assert.match(conditional(`disguised ${String.fromCharCode(0x202e)}text`).errors[CONDITIONS], /one line/);
    assert.match(conditional(`tab${String.fromCharCode(9)}inside`).errors[CONDITIONS], /one line/);
    assert.equal(parse(form("ACCEPTS_WITH_CONDITIONS", { ...support(), [CONDITIONS]: ["a", "b"] })).errors[CONDITIONS], "Enter a single value.");
  });

  it("blocks publication for every proposal that is not a supported acceptance, and says why", () => {
    assert.equal(proposalBlock(row(), now), null);
    assert.equal(proposalBlock(row({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A referral" }), now), null);
    assert.match(proposalBlock(row({ acceptance: "UNKNOWN", supportSourceType: null, supportTitle: null, supportDatedAt: null }), now), /Not yet confirmed\. It can be saved, but it can't be submitted or published/);
    assert.match(proposalBlock(row({ acceptance: "DOES_NOT_ACCEPT" }), now), /does not accept people returning from incarceration\. It can be saved, but it can't be submitted or published here.*no route in this build yet/);
    assert.match(proposalBlock(row({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "  " }), now), /states none/);
    assert.match(proposalBlock(row({ supportDatedAt: new Date(+now - 61 * DAY) }), now), /no longer qualifies/);
    assert.match(proposalBlock(row({ supportTitle: " " }), now), /no longer qualifies/);
    assert.match(proposalBlock(row({ supportDatedAt: new Date(+now + DAY) }), now), /no longer qualifies/);
    assert.equal(proposalBlock(row({ supportDatedAt: new Date(+now - 59 * DAY) }), now), null);
  });

  it("lets only a supported positive proposal satisfy the publication minimum, whatever value is confirmed", () => {
    const confirmed = { acceptance: "ACCEPTS", conditions: null, reviewedBy: { displayName: "Fictional Reviewer" }, reviewedAt: new Date("2026-11-19T17:00:00.000Z"), supportSourceType: "PROVIDER_CONFIRMATION", supportTitle: "Letter (fictional)", supportUrl: null, supportDatedAt: new Date("2026-11-19T17:00:00.000Z") };
    const base = {
      program: { name: "Program", category: "SOBER_LIVING" }, organization: { legalName: "Org", status: "ACTIVE" }, location: { city: "Kingman", state: "AZ" },
      reentry: confirmed, version: { publicPhone: "928-555-0100", publicWebsite: null }, evidenceCount: 1, now,
    };
    const minimum = (reentryProposal) => evaluateMinimums({ ...base, reentryProposal }).REENTRY_ACCEPTANCE;
    assert.equal(minimum(null).met, true, "no proposal: the carried-forward confirmed value is judged as before");
    assert.equal(minimum(row()).met, true);
    assert.equal(minimum(row({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A referral" })).met, true);
    for (const [label, proposal] of [
      ["unknown", row({ acceptance: "UNKNOWN", supportSourceType: null, supportTitle: null, supportDatedAt: null })],
      ["negative", row({ acceptance: "DOES_NOT_ACCEPT" })],
      ["conditional without conditions", row({ acceptance: "ACCEPTS_WITH_CONDITIONS" })],
      ["aged support", row({ supportDatedAt: new Date(+now - 61 * DAY) })],
    ]) {
      const result = minimum(proposal);
      assert.equal(result.met, false, `${label}: an earlier positive confirmed value does not stand in for it`);
      assert.equal(result.observed.stage, "PROPOSED", label);
      assert.equal(result.observed.reviewedBy, null, `${label}: no reviewer is recorded for a proposal`);
    }
  });

  it("derives public wording from the typed value only, rewriting it only when the meaning changes", () => {
    assert.deepEqual(publicReentryWording({ acceptance: "ACCEPTS", conditions: null }), { state: "CONFIRMED", statement: WORDING });
    assert.deepEqual(publicReentryWording({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A referral" }), { state: "CONDITIONAL", statement: `${WORDING}, depending on these conditions: A referral` });
    assert.equal(publicReentryWording({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: null }), null);
    assert.equal(publicReentryWording({ acceptance: "UNKNOWN", conditions: null }), null);
    assert.equal(publicReentryWording({ acceptance: "DOES_NOT_ACCEPT", conditions: null }), null);
    const accepted = { acceptance: "ACCEPTS", conditions: null };
    assert.equal(meaningChanged(accepted, { acceptance: "ACCEPTS", conditions: null, supportTitle: "A new letter" }), false, "new support alone changes no meaning");
    assert.equal(meaningChanged(accepted, { acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A referral" }), true);
    assert.equal(meaningChanged({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A" }, { acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "B" }), true);
    assert.equal(meaningChanged(null, accepted), true, "nothing confirmed before");
    assert.equal(confirmedNote(accepted), null);
    assert.equal(confirmedNote({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "A" }), null);
    assert.match(confirmedNote({ acceptance: "DOES_NOT_ACCEPT" }), /does not accept people returning from incarceration/);
    assert.match(confirmedNote(null), /Not yet confirmed/);
  });

  it("compares the reentry section for a stale save only when the form has one", () => {
    const saved = reentryStrings(row());
    assert.equal(reentryDiffers(saved, { summary: "x" }), false);
    assert.equal(reentryDiffers(saved, { ...saved }), false);
    assert.equal(reentryDiffers(saved, { ...saved, [CHOICE]: "DOES_NOT_ACCEPT" }), true);
    assert.deepEqual(describeReentryStrings({ [CHOICE]: KEEP }), ["No proposal. The last confirmed value stays."]);
    assert.deepEqual(describeReentryStrings(saved).slice(0, 1), ["Accepts people returning from incarceration"]);
  });
});

describe("who may propose a reentry acceptance value", () => {
  it("lets only a current verified listing editor for the program propose, and records the actual editor", async (t) => {
    const { w, people } = await ready(t);
    const { editor, manager, intake, reviewer } = people;
    ok(await startDraft(w, editor));
    const before = await state(w);
    // A manager, intake staff, a designated reviewer and an administrator hold no listing-editor role: nothing is written.
    for (const [label, actor] of [["manager", manager], ["intake", intake], ["reviewer", reviewer], ["administrator", { session: w.admin.session }]]) {
      const refused = await saveDraft(w, actor, propose(w, "ACCEPTS"));
      assert.equal(refused.status, 403, label);
      assert.equal((await page(w, draftPath(), actor)).status, 403, label);
    }
    assert.equal(await state(w), before);
    assert.equal((await proposalsOf(w, (await openRow(w)).id)).length, 0);

    // The editor proposes. Spoofed attribution, reviewer and time fields in the form change nothing.
    const row = await openRow(w);
    const spoof = {
      proposedById: ids.accounts.reviewer, proposedAt: "2020-01-01T00:00:00Z", reviewedById: ids.accounts.reviewer, reviewedAt: "2020-01-01T00:00:00Z", reviewedBy: "Fictional Reviewer",
      withdrawnAt: "2020-01-01T00:00:00Z", listingVersionId: ids.programLocations.desert,
    };
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS", spoof)));
    const [saved] = await proposalsOf(w, row.id);
    assert.equal(saved.proposedById, await accountOf(w, editor));
    assert.equal(saved.proposedAt.toISOString(), w.now().toISOString());
    assert.equal(saved.withdrawnAt, null);
    assert.deepEqual(Object.keys(saved).filter((key) => /review/i.test(key)), [], "a proposal has no reviewer columns");
    const confirmed = await factOf(w, row.id);
    assert.equal(confirmed.reviewedById, ids.accounts.reviewer, "the confirmed value is still the seeded reviewer's");
    assert.equal(confirmed.reviewedAt.toISOString(), "2026-11-19T17:00:00.000Z");
  });

  it("honors an explicit combination of manager and editor roles, and only for that program and location", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, manager } = people;
    ok(await startDraft(w, editor));
    assert.equal((await saveDraft(w, manager, propose(w, "ACCEPTS"))).status, 403, "manager alone");
    const managerAccount = await grantEditor(w, manager);
    ok(await saveDraft(w, manager, propose(w, "ACCEPTS")));
    const row = await openRow(w);
    assert.equal((await currentOf(w, row.id))[0].proposedById, managerAccount);

    // Another program or location: the Canyon editors can't reach Riverbend's draft, whatever draft ID the form carries.
    const riverbendEditor = await grantEditor(w, editor2, RIVERBEND);
    ok(await startDraft(w, editor2, { program: RIVERBEND, location: RIVERBEND_LOCATION }), "riverbend draft");
    const riverbendDraft = await openRow(w, RIVERBEND_LOCATION);
    const form = (draftId) => ({ draftId, revision: "1", ...formStrings(editableValues(riverbendDraft)), ...propose(w, "ACCEPTS") });
    const forged = (actor, program, location, draftId) => send(w, `${draftPath(program, location)}/save`, actor, { csrf: w.ptoken("draft-save", location, actor.session), ...form(draftId) });
    const before = await state(w);
    assert.equal((await forged(editor, RIVERBEND, RIVERBEND_LOCATION, riverbendDraft.id)).status, 403, "a Canyon editor on Riverbend's path");
    assert.equal((await forged(editor, ids.programs.canyon, RIVERBEND_LOCATION, riverbendDraft.id)).status, 403, "Canyon's path with Riverbend's location");
    assert.equal((await forged(editor, ids.programs.canyon, LOCATION, riverbendDraft.id)).status, 409, "Riverbend's draft ID on Canyon's own path is not Canyon's draft");
    assert.equal(await state(w), before);
    ok(await saveDraft(w, editor2, propose(w, "ACCEPTS"), { program: RIVERBEND, location: RIVERBEND_LOCATION }), "the Riverbend editor");
    assert.equal((await currentOf(w, riverbendDraft.id))[0].proposedById, riverbendEditor);
    assert.equal((await currentOf(w, row.id)).length, 1, "Canyon's proposal is untouched");
    assert.equal((await currentOf(w, row.id))[0].proposedById, managerAccount);
  });

  it("rechecks authority at every save: a suspended, expired, unverified or removed editor cannot propose from an open page", async (t) => {
    const { w, people } = await ready(t);
    const { editor, enroll } = people;
    ok(await startDraft(w, editor));
    const grant = (actor) => w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: actor.email }, permissionGroup: "LISTING_EDITOR" } });
    const cases = [
      ["suspended", { status: "SUSPENDED", suspendedAt: new Date("2026-12-05T00:00:00Z"), suspendedById: ids.accounts.administrator, suspensionReason: "Fictional" }],
      ["expired", { effectiveUntil: new Date("2026-12-04T00:00:00Z") }],
      ["unverified", { verificationReference: null }],
      ["revoked", { status: "REVOKED", revokedAt: new Date("2026-12-05T00:00:00Z"), revokedById: ids.accounts.administrator, revocationReason: "Fictional" }],
    ];
    for (const [label, data] of cases) {
      const actor = await enroll(address(`editor.${label}.reentry`), "LISTING_EDITOR", `Fictional Editor ${label}`);
      assert.equal((await page(w, draftPath(), actor)).status, 200, `${label}: authorized before the change`);
      await w.db.accessAssignment.update({ where: { id: (await grant(actor)).id }, data });
      const before = await state(w);
      const response = await saveDraft(w, actor, propose(w, "ACCEPTS"));
      assert.ok([401, 403].includes(response.status), `${label}: ${response.status}`);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    assert.equal((await currentOf(w, (await openRow(w)).id)).length, 0);
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS")), "an unaffected editor still proposes");
  });
});

describe("the four typed states", () => {
  it("saves an unknown proposal with nothing else, and explains that publication is blocked", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, "UNKNOWN");
    const [saved] = await currentOf(w, row.id);
    assert.deepEqual(
      [saved.acceptance, saved.conditions, saved.supportSourceType, saved.supportTitle, saved.supportUrl, saved.supportDatedAt],
      ["UNKNOWN", null, null, null, null, null],
    );
    const html = (await page(w, draftPath(), editor)).html;
    const text = textOf(html);
    assert.match(text, /Publication is blocked for this proposal\./);
    assert.match(text, /records reentry acceptance as Not yet confirmed\. It can be saved, but it can't be submitted or published/);
    assert.match(text, /Proposed by Fictional Editor One/);
    assert.match(text, /If confirmed: not applicable\. This proposal can't be published\./);
    const before = await state(w);
    const refused = await submit(w, editor, { groups: [] });
    assert.equal(refused.status, 409);
    assert.match(refused.html, /It can be saved, but it can't be submitted or published/);
    assert.match(refused.html, /Nothing was submitted\./);
    assert.equal(await state(w), before);
    assert.equal((await submissionsOf(w, row.id)).length, 0);
  });

  it("saves a negative proposal with its support, and blocks its submission with a clear explanation", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, "DOES_NOT_ACCEPT");
    const [saved] = await currentOf(w, row.id);
    assert.deepEqual([saved.acceptance, saved.conditions, saved.supportSourceType, saved.supportTitle], ["DOES_NOT_ACCEPT", null, "PROVIDER_CONFIRMATION", SUPPORT_TITLE]);
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Publication is blocked for this proposal\./);
    assert.match(text, /does not accept people returning from incarceration\. It can be saved, but it can't be submitted or published here/);
    assert.match(text, /To submit this draft's other changes without the reentry proposal, choose "Keep the last confirmed value"/);
    const before = await state(w);
    assert.equal((await submit(w, editor, { groups: [] })).status, 409);
    assert.equal(await state(w), before);
    // The editor can set it aside to submit other changes: the proposal is withdrawn and kept.
    ok(await saveDraft(w, editor, { ...COST, [CHOICE]: KEEP }), "keep the confirmed value");
    assert.equal((await currentOf(w, row.id)).length, 0);
    assert.equal((await proposalsOf(w, row.id)).length, 1, "the earlier proposal is kept");
    ok(await submit(w, editor, { groups: ["recurringCost"] }), "other changes submit without it");
    assert.deepEqual((await submissionsOf(w, row.id))[0].changedFields, ["recurringCost"]);
  });

  it("saves, submits and publishes an accepting proposal as a supported acceptance", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS");
    const [sub] = await submissionsOf(w, row.id);
    assert.deepEqual([sub.changedFields, sub.outcome], [["reentryAcceptance"], "PENDING"]);
    ok(await publishChanges(w, reviewer2, row.id));
    const fact = await factOf(w, row.id);
    assert.deepEqual([fact.acceptance, fact.conditions, fact.reviewedById, fact.supportSourceType, fact.supportTitle], ["ACCEPTS", null, await accountOf(w, reviewer2), "PROVIDER_CONFIRMATION", SUPPORT_TITLE]);
  });

  it("saves, submits and publishes an accepting-with-conditions proposal with its conditions as public wording", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    const [saved] = await currentOf(w, row.id);
    assert.deepEqual([saved.acceptance, saved.conditions], ["ACCEPTS_WITH_CONDITIONS", CONDITION]);
    ok(await publishChanges(w, reviewer2, row.id));
    const fact = await factOf(w, row.id);
    assert.deepEqual([fact.acceptance, fact.conditions], ["ACCEPTS_WITH_CONDITIONS", CONDITION]);
    const wording = await wordingOf(w, row.id);
    assert.deepEqual([wording.state, wording.statement], ["CONDITIONAL", `${WORDING}, depending on these conditions: ${CONDITION}`]);
  });
});

describe("saving a proposal", () => {
  it("refuses missing conditions, missing or ineligible support and unlisted values, writes nothing and keeps the entries", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    ok(await startDraft(w, editor));
    const before = await state(w);
    const cases = [
      ["conditions missing", propose(w, "ACCEPTS_WITH_CONDITIONS", { [CONDITIONS]: "" }), CONDITIONS, /State the conditions/],
      ["conditions too long", propose(w, "ACCEPTS_WITH_CONDITIONS", { [CONDITIONS]: "x".repeat(CONDITIONS_LIMIT + 1) }), CONDITIONS, /400 characters or fewer/],
      ["conditions on a plain acceptance", propose(w, "ACCEPTS", { [CONDITIONS]: "A referral" }), CONDITIONS, /Conditions apply only to/],
      ["support type missing", propose(w, "ACCEPTS", { [supportName("type")]: "" }), supportName("type"), /Choose what supports/],
      ["support description missing", propose(w, "DOES_NOT_ACCEPT", { [supportName("title")]: "  " }), supportName("title"), /Describe the source/],
      ["support date missing", propose(w, "ACCEPTS", { [supportName("date")]: "" }), supportName("date"), /date/i],
      ["support too old", propose(w, "ACCEPTS", { [supportName("date")]: phoenixDay(new Date(+w.now() - 61 * DAY)) }), supportName("date"), /60 days|older|recent|current/i],
      ["support from the future", propose(w, "ACCEPTS", { [supportName("date")]: phoenixDay(new Date(+w.now() + 2 * DAY)) }), supportName("date"), /future/i],
      ["a public page without an address", propose(w, "ACCEPTS", { [supportName("type")]: "PUBLIC_WEBPAGE" }), supportName("url"), /address/i],
      ["support on an unknown value", propose(w, "UNKNOWN", { ...supportFields(w) }), CHOICE, /no conditions or support/],
      ["support while keeping the confirmed value", { [CHOICE]: KEEP, ...supportFields(w) }, CHOICE, /no proposal to support/],
      ["an unlisted value", propose(w, "ACCEPTS_EVERYONE"), CHOICE, /Choose one of the listed values/],
    ];
    for (const [label, over, field, message] of cases) {
      const refused = await saveDraft(w, editor, over);
      assert.equal(refused.status, 400, label);
      assert.match(refused.html, /There is a problem with this draft/, label);
      assert.match(refused.html, /Nothing was saved or submitted\. Your entries are still in the form\./, label);
      assert.match(textOf(refused.html), message, label);
      assert.ok(refused.html.includes(`id="${field}-error"`) || (field === CHOICE && refused.html.includes('id="reentryChoice-error"')), `${label}: the error is on the field`);
      assert.ok(refused.html.includes(`href="#${field === CHOICE ? `${CHOICE}-${KEEP}` : field}"`), `${label}: the summary links to the field`);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    // The entries stay in the form, and the saved page is not changed by the refusal.
    const retyped = await saveDraft(w, editor, propose(w, "ACCEPTS_WITH_CONDITIONS", { [CONDITIONS]: "", [supportName("title")]: "My typed description" }));
    assert.equal(retyped.status, 400);
    assert.ok(retyped.html.includes('value="My typed description"'));
    assert.ok(retyped.html.includes(`id="${CHOICE}-ACCEPTS_WITH_CONDITIONS" name="${CHOICE}" value="ACCEPTS_WITH_CONDITIONS" checked`));
  });

  it("keeps an unchanged section, a save without the section and a cleared proposal apart, and never rewrites anything else", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, "ACCEPTS");
    const [first] = await currentOf(w, row.id);
    // The same section again changes nothing and bumps no revision.
    const same = await saveDraft(w, editor, propose(w, "ACCEPTS"));
    assert.match(same.html, /Nothing was saved because nothing changed\./);
    assert.deepEqual([(await openRow(w)).revision, (await proposalsOf(w, row.id)).length], [2, 1]);
    // A form with no reentry section (another group saved) leaves the proposal exactly as it was.
    ok(await saveDraft(w, editor, { summary: "A different overview (fictional)." }));
    assert.deepEqual([(await openRow(w)).revision, json(await currentOf(w, row.id))], [3, json([first])]);
    // Choosing to keep the confirmed value withdraws the proposal and keeps its row.
    w.advance(60_000);
    ok(await saveDraft(w, editor, { [CHOICE]: KEEP }));
    const [kept] = await proposalsOf(w, row.id);
    assert.deepEqual([kept.id, kept.withdrawnAt?.toISOString(), (await currentOf(w, row.id)).length], [first.id, w.now().toISOString(), 0]);
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(text, /Earlier proposals on this draft, kept for the record/);
  });

  it("never refreshes the freshness clock or changes participation: drafting, proposing and submitting leave them alone", async (t) => {
    const { w, people } = await ready(t);
    const published = await publishedRow(w);
    const publicBefore = await publicState(w);
    w.advance(3 * DAY);
    const editor = await again(w, people.editor);
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    assert.equal(await publicState(w), publicBefore, "participants' version, its typed values, wording and the settings");
    const draft = await openRow(w);
    assert.equal(draft.id, row.id);
    assert.equal(draft.lastValidConfirmationAt, null, "a draft in review has no confirmation of its own");
    assert.equal((await publishedRow(w)).lastValidConfirmationAt.toISOString(), published.lastValidConfirmationAt.toISOString());
  });
});

describe("what the reviewer sees and confirms", () => {
  it("shows the proposed value, conditions, support, proposer and the previous confirmed value, and confirms only the exact proposal", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    const detail = await review(w, reviewer2, row.id);
    assert.equal(detail.status, 200);
    const text = textOf(detail.html);
    assert.match(text, /Reentry acceptance Last confirmed value, base version 2/);
    assert.match(text, new RegExp(`${WORDING} Confirmed by ${SEED_REVIEWER} on`));
    assert.match(text, /Proposed value \(not confirmed by a reviewer\) Accepts people returning from incarceration, depending on conditions Conditions: A referral from a case manager is needed \(fictional\)/);
    assert.match(text, /Proposed by Fictional Editor One on .* No reviewer is recorded for a proposal/);
    assert.ok(text.includes(`Support recorded with the proposal Provider confirmation · ${SUPPORT_TITLE}`));
    assert.match(text, /Now: Accepts people returning from incarceration If confirmed and published: Accepts people returning from incarceration, depending on these conditions: A referral from a case manager is needed \(fictional\)/);
    assert.match(text, /I confirm this exact proposed value as the listing's reentry acceptance, with the support shown/);
    assert.match(text, /Covers Reentry acceptance/);
    assert.match(text, /Proposed by Fictional Editor One; no reviewer has confirmed it yet\. Ticking this check confirms exactly this value/);

    // Without the reviewer's own confirmation of the exact value, nothing is published or confirmed.
    const { check_REENTRY_ACCEPTANCE, ...withoutIt } = allChecks();
    assert.ok(check_REENTRY_ACCEPTANCE);
    const before = await state(w);
    const refused = await publishChanges(w, reviewer2, row.id, { checks: withoutIt });
    assert.equal(refused.status, 400);
    assert.equal(await state(w), before);
    assert.equal((await factOf(w, row.id)).reviewedById, ids.accounts.reviewer);
    ok(await publishChanges(w, reviewer2, row.id), "with every check");
  });

  it("records the actual actor and time at each stage: proposed, submitted, then confirmed by the deciding reviewer", async (t) => {
    const { w, people } = await ready(t);
    let { editor, reviewer2 } = people;
    const published = await publishedRow(w);
    const row = await proposed(w, editor, "ACCEPTS_WITH_CONDITIONS");
    const proposedAt = w.now();
    const baseFact = await factOf(w, published.id);
    const valuesOf = (fact) => json([fact.acceptance, fact.conditions, fact.reviewedById, fact.reviewedAt, fact.supportSourceType, fact.supportTitle, fact.supportUrl, fact.supportDatedAt]);
    assert.equal(valuesOf(await factOf(w, row.id)), valuesOf(baseFact), "saving leaves the carried-forward confirmed value exactly as it was");
    w.advance(2 * 60 * 60 * 1000);
    editor = await again(w, editor);
    ok(await submit(w, editor, { groups: [] }));
    const submittedAt = w.now();
    assert.equal(valuesOf(await factOf(w, row.id)), valuesOf(baseFact), "submitting does not confirm it");
    w.advance(3 * 60 * 60 * 1000);
    reviewer2 = await again(w, reviewer2);
    const decidedAt = w.now();
    ok(await publishChanges(w, reviewer2, row.id));

    const [proposal] = await proposalsOf(w, row.id);
    assert.deepEqual([proposal.proposedById, proposal.proposedAt.toISOString(), proposal.withdrawnAt], [await accountOf(w, editor), proposedAt.toISOString(), null], "the proposal stays as the editor wrote it");
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual([submission.submittedById, submission.submittedAt.toISOString()], [await accountOf(w, editor), submittedAt.toISOString()]);
    assert.deepEqual([submission.decidedById, submission.decidedAt.toISOString()], [await accountOf(w, reviewer2), decidedAt.toISOString()]);
    const fact = await factOf(w, row.id);
    assert.deepEqual([fact.reviewedById, fact.reviewedAt.toISOString()], [await accountOf(w, reviewer2), decidedAt.toISOString()], "the confirmed fact names the deciding reviewer and the decision time");
    assert.notEqual(fact.reviewedById, proposal.proposedById);
    assert.notEqual(fact.reviewedAt.toISOString(), proposal.proposedAt.toISOString());
    // The confirmed value is the proposal's exact value and support.
    assert.deepEqual(
      [fact.acceptance, fact.conditions, fact.supportSourceType, fact.supportTitle, fact.supportUrl, fact.supportDatedAt?.toISOString()],
      [proposal.acceptance, proposal.conditions, proposal.supportSourceType, proposal.supportTitle, proposal.supportUrl, proposal.supportDatedAt?.toISOString()],
    );
    // The version published, and the earlier one is kept with its own values.
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: row.id } })).status, "PUBLISHED");
    const earlier = await w.db.listingVersion.findUnique({ where: { id: published.id } });
    assert.equal(earlier.status, "SUPERSEDED");
    assert.equal(json(await factOf(w, published.id)), json(baseFact), "the earlier version's confirmed value, reviewer and time are preserved");
  });

  it("returns changes to the editor with the proposal still theirs, and a replacement keeps the earlier proposal in the history", async (t) => {
    const { w, people } = await ready(t);
    let { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    const [first] = await currentOf(w, row.id);
    w.advance(60 * 60 * 1000);
    reviewer2 = await again(w, reviewer2);
    ok(await returnChanges(w, reviewer2, row.id, { reason: "Please confirm the conditions with the office." }));
    assert.equal((await openRow(w)).status, "DRAFT");
    const [still] = await currentOf(w, row.id);
    assert.deepEqual([still.id, still.proposedById, still.withdrawnAt], [first.id, first.proposedById, null], "returning changes confirms nothing and keeps the proposal as written");
    assert.equal((await factOf(w, row.id)).reviewedById, ids.accounts.reviewer);
    editor = await again(w, editor);
    const draftText = textOf((await page(w, draftPath(), editor)).html);
    assert.match(draftText, /A reviewer returned these changes\./);
    w.advance(60 * 60 * 1000);
    editor = await again(w, editor);
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS")));
    const all = await proposalsOf(w, row.id);
    assert.deepEqual(all.map((p) => [p.acceptance, p.withdrawnAt !== null]), [["ACCEPTS_WITH_CONDITIONS", true], ["ACCEPTS", false]]);
    assert.equal(all[0].withdrawnAt.toISOString(), w.now().toISOString());
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Earlier proposals on this draft, kept for the record/);
    assert.ok(text.includes(`Accepts people returning from incarceration, depending on conditions (conditions: ${CONDITION}), proposed by Fictional Editor One`));
    ok(await submit(w, editor, { groups: [] }));
    reviewer2 = await again(w, reviewer2);
    const detail = textOf((await review(w, reviewer2, row.id)).html);
    assert.match(detail, /Proposed value \(not confirmed by a reviewer\) Accepts people returning from incarceration Proposed by Fictional Editor One/, "the replacement is the proposal under review");
    assert.match(detail, /Changes requested · draft revision 2/, "the returned submission stays in the history");
    assert.equal(detail.includes(CONDITION), false, "the replaced proposal's conditions are not shown as proposed");
  });
});

describe("independent review of a reentry proposal", () => {
  it("lets nobody decide a reentry value they proposed, even when someone else submitted it, but lets another reviewer decide", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer, reviewer2 } = people;
    // The reviewer is also a listing editor. They propose the value; another editor submits the draft.
    await grantEditor(w, reviewer);
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, reviewer, propose(w, "ACCEPTS")));
    ok(await submit(w, editor, { groups: [] }));
    const row = await openRow(w);
    assert.equal((await submissionsOf(w, row.id))[0].submittedById, await accountOf(w, editor));
    assert.equal((await currentOf(w, row.id))[0].proposedById, await accountOf(w, reviewer));

    const own = await review(w, reviewer, row.id);
    assert.match(own.html, /You proposed the reentry acceptance in these changes\./);
    assert.match(own.html, /A proposal is confirmed only by someone who did not propose it\./);
    assert.equal(own.html.includes("Approve publication"), false);
    assert.equal(own.html.includes("Return for changes"), false);
    const before = await state(w);
    const published = await publishChanges(w, reviewer, row.id);
    assert.equal(published.status, 409);
    assert.match(published.html, /You proposed the reentry acceptance in these changes, so another designated reviewer must decide them\./);
    assert.equal((await returnChanges(w, reviewer, row.id)).status, 409);
    assert.equal(await state(w), before, "nothing was decided or confirmed");
    ok(await publishChanges(w, reviewer2, row.id), "another designated reviewer decides");
    assert.equal((await factOf(w, row.id)).reviewedById, await accountOf(w, reviewer2));
  });
});

describe("stale pages and competing actions", () => {
  it("refuses a stale save without overwriting, shows the reentry difference, and replaces only after an explicit confirmation", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    ok(await startDraft(w, editor));
    const opened = await openRow(w);
    // The first editor's page was built at this revision. Another editor saves a proposal first.
    ok(await saveDraft(w, editor2, propose(w, "ACCEPTS_WITH_CONDITIONS")));
    const mid = await state(w);
    const stale = await saveDraft(w, editor, propose(w, "DOES_NOT_ACCEPT"), { revision: opened.revision });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /This draft was saved by someone else after you opened it\. Nothing was saved\./);
    assert.equal(await state(w), mid, "the newer proposal is not overwritten");
    const text = textOf(stale.html);
    assert.match(text, /Your entries differ from the newer saved draft/);
    assert.match(text, /Reentry acceptance Saved draft now: Accepts people returning from incarceration, depending on conditions Conditions: A referral from a case manager is needed \(fictional\)/);
    assert.match(text, /Your entries: Does not accept people returning from incarceration/);
    assert.ok(stale.html.includes(`id="${CHOICE}-DOES_NOT_ACCEPT" name="${CHOICE}" value="DOES_NOT_ACCEPT" checked`), "the entries are kept in the form");

    // Confirming without ticking the box is refused; ticking it replaces the saved proposal, which is kept in the history.
    const now = await openRow(w);
    const unconfirmed = await saveDraft(w, editor, propose(w, "DOES_NOT_ACCEPT", { resolving: "1" }), { revision: now.revision });
    assert.equal(unconfirmed.status, 400);
    assert.match(unconfirmed.html, /Confirm that you reviewed the newer saved changes/);
    assert.equal(await state(w), mid);
    ok(await saveDraft(w, editor, propose(w, "DOES_NOT_ACCEPT", { resolving: "1", overwrite: "yes" }), { revision: now.revision }));
    const all = await proposalsOf(w, opened.id);
    assert.deepEqual(all.map((p) => [p.acceptance, p.withdrawnAt !== null]), [["ACCEPTS_WITH_CONDITIONS", true], ["DOES_NOT_ACCEPT", false]]);
    assert.deepEqual([all[0].proposedById, all[1].proposedById], [await accountOf(w, editor2), await accountOf(w, editor)]);
  });

  it("lets exactly one of two simultaneous saves win, with one current proposal", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    ok(await startDraft(w, editor));
    const row = await openRow(w);
    const results = await Promise.all([
      saveDraft(w, editor, propose(w, "ACCEPTS"), { revision: row.revision }),
      saveDraft(w, editor2, propose(w, "ACCEPTS_WITH_CONDITIONS"), { revision: row.revision }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await currentOf(w, row.id)).length, 1);
    assert.equal((await proposalsOf(w, row.id)).length, 1);
    assert.equal((await openRow(w)).revision, row.revision + 1);
  });

  it("refuses a form built for a draft that has since been discarded, and writes nothing to the new draft", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    ok(await startDraft(w, editor));
    const old = await openRow(w);
    ok(await discard(w, editor));
    ok(await startDraft(w, editor));
    const fresh = await openRow(w);
    const before = await state(w);
    const stale = await send(w, `${draftPath()}/save`, editor, {
      csrf: w.ptoken("draft-save", LOCATION, editor.session), draftId: old.id, revision: "1", ...formStrings(editableValues(fresh)), ...propose(w, "ACCEPTS"),
    });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /no longer the open draft for this listing/);
    assert.equal(await state(w), before);
    assert.equal((await proposalsOf(w, fresh.id)).length, 0);
  });
});

describe("the exact version a whole-listing confirmation binds", () => {
  const REFUSAL = /The listing details shown to you have changed, or were not shown/;
  it("changes the snapshot digest with the proposal, so a confirmation made on an earlier view is refused", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, { ...COST, ...propose(w, "ACCEPTS") }));
    const html = (await page(w, draftPath(), editor)).html;
    const snapshot = /<section class="snapshot" id="snapshot"[\s\S]*?<\/section>/.exec(html)[0];
    const text = textOf(snapshot);
    assert.match(text, /Reentry acceptance, proposed value \(not confirmed by a reviewer\) Accepts people returning from incarceration/);
    assert.match(text, /Proposed by Fictional Editor One/);
    assert.match(text, new RegExp(`Reentry acceptance, recorded value ${WORDING}`), "the carried-forward confirmed value is still shown as such");
    assert.match(text, new RegExp(`Recorded by ${SEED_REVIEWER}`));
    assert.match(text, /Public wording if confirmed and published/);
    assert.equal(/<(input|textarea|select|button)\b/.test(snapshot), false);

    const first = await shownSnapshot(w, editor, draftPath());
    ok(await saveDraft(w, editor2, propose(w, "ACCEPTS_WITH_CONDITIONS")));
    const second = await shownSnapshot(w, editor, draftPath());
    assert.notEqual(second, first, "replacing the proposal changes what the confirmation covers");
    const before = await state(w);
    const refused = await submit(w, editor, { groups: ["recurringCost"], whole: true, snapshot: first });
    assert.equal(refused.status, 400);
    assert.match(refused.html, REFUSAL);
    assert.equal(await state(w), before, "nothing is submitted");
    assert.equal((await submissionsOf(w, (await openRow(w)).id)).length, 0);
    const accepted = ok(await submit(w, editor, { groups: ["recurringCost"], whole: true, snapshot: second }), "the digest the page shows now binds");
    assert.ok(accepted);
    const [submission] = await submissionsOf(w, (await openRow(w)).id);
    assert.deepEqual([submission.confirmsWholeListing, submission.confirmedSnapshotDigest, submission.changedFields], [true, second, ["recurringCost", "reentryAcceptance"]]);
  });
});

describe("locking, withdrawal, discard and new drafts", () => {
  it("locks a proposal in review, shows it as submitted, and keeps it as written through a withdrawal", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    const [proposal] = await currentOf(w, row.id);
    const inReview = textOf((await page(w, draftPath(), editor)).html);
    assert.match(inReview, /Proposal submitted for review\. Not confirmed by a reviewer\./);
    assert.match(inReview, /Locked against editing/);
    assert.equal((await page(w, draftPath(), editor)).html.includes(`name="${CHOICE}"`), false, "there is no form to change it");
    const before = await state(w);
    const locked = await saveDraft(w, editor, propose(w, "DOES_NOT_ACCEPT"), { revision: row.revision });
    assert.equal(locked.status, 409);
    assert.match(locked.html, /locked against editing/);
    assert.equal(await state(w), before);

    // The editor withdraws: the draft is editable again at the next revision with the proposal exactly as written.
    ok(await withdraw(w, editor));
    const back = await openRow(w);
    assert.deepEqual([back.status, back.revision], ["DRAFT", row.revision + 1]);
    assert.equal(json(await currentOf(w, row.id)), json([proposal]));
    // The reviewer sees a closed submission, not the proposal as current content.
    const closed = await review(w, reviewer2, row.id);
    assert.match(closed.html, /The editor withdrew these changes from review\./);
    assert.equal(closed.html.includes(CONDITION), false);
    assert.equal(textOf(closed.html).includes("Proposed value"), false);
    // The editor may replace it, then submit again; the earlier submission stays in the history.
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS")));
    ok(await submit(w, editor, { groups: [] }));
    assert.deepEqual((await submissionsOf(w, row.id)).map((s) => [s.outcome, s.changedFields]), [["WITHDRAWN", ["reentryAcceptance"]], ["PENDING", ["reentryAcceptance"]]]);
    ok(await publishChanges(w, reviewer2, row.id));
    assert.equal((await factOf(w, row.id)).acceptance, "ACCEPTS");
  });

  it("withdraws the proposal when its draft is discarded, keeps it for the record, and never carries it into a new draft", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const published = await publishedRow(w);
    const row = await proposed(w, editor, "ACCEPTS_WITH_CONDITIONS");
    const [proposal] = await currentOf(w, row.id);
    w.advance(60_000);
    ok(await discard(w, editor));
    const [closed] = await proposalsOf(w, row.id);
    assert.deepEqual([closed.id, closed.acceptance, closed.conditions, closed.withdrawnAt.toISOString()], [proposal.id, "ACCEPTS_WITH_CONDITIONS", CONDITION, w.now().toISOString()], "kept as written, now withdrawn");
    assert.equal((await currentOf(w, row.id)).length, 0);
    assert.equal(await w.db.listingVersion.findUnique({ where: { id: row.id } }).then((v) => v.status), "DISCARDED");

    // A new draft starts from the published version: its confirmed value is the base's, and it has no proposal.
    ok(await startDraft(w, editor));
    const fresh = await openRow(w);
    assert.notEqual(fresh.id, row.id);
    assert.equal((await proposalsOf(w, fresh.id)).length, 0);
    const baseFact = await factOf(w, published.id);
    const copied = await factOf(w, fresh.id);
    assert.deepEqual([copied.acceptance, copied.reviewedById, copied.reviewedAt.toISOString(), copied.supportTitle], [baseFact.acceptance, baseFact.reviewedById, baseFact.reviewedAt.toISOString(), baseFact.supportTitle]);
    const html = (await page(w, draftPath(), editor)).html;
    assert.equal(html.includes(CONDITION), false, "the discarded draft's proposal is not shown again");
    assert.match(textOf(html), /No proposal\. This draft keeps the last confirmed value\./);
    assert.equal(textOf(html).includes("Earlier proposals on this draft"), false);
  });

  it("keeps the whole history of replaced proposals with who proposed each and when", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    const row = await proposed(w, editor, "UNKNOWN");
    w.advance(60_000);
    ok(await saveDraft(w, editor2, propose(w, "DOES_NOT_ACCEPT")));
    w.advance(60_000);
    ok(await saveDraft(w, editor, { [CHOICE]: KEEP }));
    w.advance(60_000);
    ok(await saveDraft(w, editor2, propose(w, "ACCEPTS")));
    const all = await proposalsOf(w, row.id);
    assert.deepEqual(all.map((p) => [p.acceptance, p.withdrawnAt !== null]), [["UNKNOWN", true], ["DOES_NOT_ACCEPT", true], ["ACCEPTS", false]]);
    assert.deepEqual(all.map((p) => p.proposedById), [await accountOf(w, editor), await accountOf(w, editor2), await accountOf(w, editor2)]);
    assert.equal((await currentOf(w, row.id)).length, 1);
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Not yet confirmed, proposed by Fictional Editor One on .*, replaced or cleared on .*\. Not confirmed\./);
    assert.match(text, /Does not accept people returning from incarceration, proposed by Fictional Editor Two on .*, replaced or cleared on .*\. Not confirmed\./);
    assert.match(text, /Proposed by Fictional Editor Two on /);
  });
});

describe("typed acceptance and public wording stay consistent", () => {
  it("fixes an unconfirmed listing through a proposal, rewrites the wording from the typed value, and keeps the earlier version intact", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const base = await publishedRow(w);
    // The base version's reentry acceptance was never confirmed: the typed value and its wording are unknown.
    await setReentry(w, base.id, { acceptance: "UNKNOWN", ...NO_REENTRY_SUPPORT });
    await w.db.listingFact.update({ where: { listingVersionId_factKey: { listingVersionId: base.id, factKey: "REENTRY_ACCEPTANCE" } }, data: { state: "UNKNOWN", statement: null } });
    ok(await startDraft(w, editor));
    const note = textOf((await page(w, draftPath(), editor)).html);
    assert.match(note, /Reentry acceptance is Not yet confirmed for this listing, so changes to it can't be published until a supported .accepts. value is proposed, submitted and confirmed by a designated reviewer\./);
    const earlier = json({ fact: await factOf(w, base.id), wording: await wordingOf(w, base.id) });
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS_WITH_CONDITIONS")));
    ok(await submit(w, editor, { groups: [] }));
    const row = await openRow(w);
    ok(await publishChanges(w, reviewer2, row.id));

    const fact = await factOf(w, row.id);
    const wording = await wordingOf(w, row.id);
    assert.deepEqual([fact.acceptance, fact.conditions], ["ACCEPTS_WITH_CONDITIONS", CONDITION]);
    assert.deepEqual([wording.state, wording.statement], ["CONDITIONAL", `${WORDING}, depending on these conditions: ${CONDITION}`], "the wording follows the typed value and its conditions");
    assert.equal(json({ fact: await factOf(w, base.id), wording: await wordingOf(w, base.id) }), earlier, "the earlier version keeps its own typed value, wording and decisions");
    assert.deepEqual((await w.db.listingVersion.findUnique({ where: { id: base.id } })).status, "SUPERSEDED");
    // The next draft carries the newly confirmed value and the reviewer who confirmed it.
    ok(await startDraft(w, editor));
    const next = await openRow(w);
    const carried = await factOf(w, next.id);
    assert.deepEqual([carried.acceptance, carried.reviewedById], ["ACCEPTS_WITH_CONDITIONS", await accountOf(w, reviewer2)]);
    assert.equal((await wordingOf(w, next.id)).statement, wording.statement);
  });

  it("rewrites the wording only when the meaning changes: new support alone leaves the reviewed wording as it is", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    ok(await startDraft(w, editor));
    const draft = await openRow(w);
    const REVIEWED = "Reviewed wording kept exactly as written (fictional)";
    await w.db.listingFact.update({ where: { listingVersionId_factKey: { listingVersionId: draft.id, factKey: "REENTRY_ACCEPTANCE" } }, data: { statement: REVIEWED } });
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS", { [supportName("title")]: "A newer office letter (fictional)" })));
    ok(await submit(w, editor, { groups: [] }));
    ok(await publishChanges(w, reviewer2, draft.id));
    assert.equal((await wordingOf(w, draft.id)).statement, REVIEWED, "the reviewed wording is untouched when only the support changed");
    const fact = await factOf(w, draft.id);
    assert.deepEqual([fact.supportTitle, fact.reviewedById], ["A newer office letter (fictional)", await accountOf(w, reviewer2)], "the typed value records the new support and the confirming reviewer");
  });

  it("shows participants only the published wording, never a proposal, its conditions or its support, until a reviewer publishes it", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
    const pub = await startTestServer({ catalog });
    t.after(pub.close);
    const everything = async () => {
      const pages = [`/programs/${LOCATION}`, "/search", `/compare?ids=${LOCATION}`];
      return (await Promise.all(pages.map(async (path) => plain(await (await fetch(`${pub.baseUrl}${path}`)).text())))).join("\n");
    };
    const TOKEN_CONDITION = "ZZ-PROPOSED-CONDITION-TOKEN";
    const TOKEN_SUPPORT = "ZZ-PROPOSED-SUPPORT-TOKEN";
    const hidden = [TOKEN_CONDITION, TOKEN_SUPPORT, "Fictional Editor One", "depending on these conditions"];
    const before = await everything();
    assert.ok(before.includes(WORDING), "participants read the published wording");
    for (const text of hidden) assert.equal(before.includes(text), false, text);
    const publicBefore = await publicState(w);
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS_WITH_CONDITIONS", { [CONDITIONS]: TOKEN_CONDITION, [supportName("title")]: TOKEN_SUPPORT })));
    for (const stage of ["saved", "submitted"]) {
      const text = await everything();
      for (const token of hidden) assert.equal(text.includes(token), false, `${stage}: ${token}`);
      assert.equal(await publicState(w), publicBefore, `${stage}: nothing public changed`);
      if (stage === "saved") ok(await submit(w, editor, { groups: [] }));
    }
    // Reviewers and editors of another program don't see it either.
    const detail = await review(w, reviewer2, (await openRow(w)).id);
    assert.ok(detail.html.includes(TOKEN_CONDITION) && detail.html.includes(TOKEN_SUPPORT), "the reviewer reads it");
    assert.equal((await page(w, draftPath(RIVERBEND, RIVERBEND_LOCATION), editor)).status, 403);
    ok(await publishChanges(w, reviewer2, (await openRow(w)).id));
    const after = await everything();
    assert.ok(after.includes(`${WORDING}, depending on these conditions: ${TOKEN_CONDITION}`), "the conditions are public wording once published");
    for (const token of [TOKEN_SUPPORT, "Fictional Editor One"]) assert.equal(after.includes(token), false, `still private after publication: ${token}`);
  });
});

describe("aging support and atomic publication", () => {
  it("judges the support again at submission and at publication, so it can age out", async (t) => {
    const { w, people } = await ready(t);
    let { editor, reviewer2 } = people;
    const dated = phoenixDay(new Date(+w.now() - 58 * DAY));
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS", { [supportName("date")]: dated })));
    const row = await openRow(w);
    // Three days later the support is past 60 days: other saves still work, but it can't be submitted.
    w.advance(3 * DAY);
    editor = await again(w, editor);
    const draftText = textOf((await page(w, draftPath(), editor)).html);
    assert.match(draftText, /The support recorded for this proposal no longer qualifies/);
    ok(await saveDraft(w, editor, { summary: "Another overview while the support has aged (fictional)." }));
    const before = await state(w);
    const refused = await submit(w, editor, { groups: ["summary"] });
    assert.equal(refused.status, 409);
    assert.match(refused.html, /The support recorded for this proposal no longer qualifies/);
    assert.equal(await state(w), before);
    // Recording current support in the draft makes it submittable again.
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS")));
    ok(await submit(w, editor, { groups: ["summary"] }));
    // Within the review window the support is current; once it ages out before the decision, publication is refused.
    w.advance(61 * DAY);
    reviewer2 = await again(w, reviewer2);
    const detail = await review(w, reviewer2, row.id);
    assert.match(textOf(detail.html), /The support recorded for this proposal no longer qualifies/);
    const mid = await state(w);
    const publishAttempt = await publishChanges(w, reviewer2, row.id);
    assert.ok([400, 409].includes(publishAttempt.status), String(publishAttempt.status));
    assert.equal(await state(w), mid, "nothing is published or confirmed");
    assert.equal((await factOf(w, row.id)).reviewedById, ids.accounts.reviewer);
  });

  it("leaves nothing partial when the last write of a publication fails", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    // Confirming the proposal rewrites the public wording last: a failure there undoes the whole publication.
    const restore = await failing(w, "listing_facts", "NEW.fact_key = 'REENTRY_ACCEPTANCE'");
    const before = await state(w);
    assert.ok((await publishChanges(w, reviewer2, row.id)).status >= 500);
    assert.equal(await state(w), before, "the version is still in review, the confirmed value unchanged, the submission pending");
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    await restore();
    ok(await publishChanges(w, reviewer2, row.id), "the same action then succeeds");
    assert.equal((await factOf(w, row.id)).reviewedById, await accountOf(w, reviewer2));
  });

  it("lets only one of two simultaneous decisions succeed and confirms the proposal once", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS");
    const results = await Promise.all([publishChanges(w, reviewer, row.id), publishChanges(w, reviewer2, row.id), returnChanges(w, reviewer, row.id)]);
    const wins = results.filter((r) => r.status === 200).length;
    assert.equal(wins, 1);
    const [submission] = await submissionsOf(w, row.id);
    assert.notEqual(submission.outcome, "PENDING");
    const fact = await factOf(w, row.id);
    if (submission.outcome === "PUBLISHED") assert.equal(fact.reviewedById, submission.decidedById, "the confirmed value names the reviewer who decided");
    else assert.equal(fact.reviewedById, ids.accounts.reviewer, "a returned proposal confirms nothing");
  });
});

describe("source evidence for a superseded reentry meaning", () => {
  // Public evidence recorded for the base version's reentry wording says that no referral is needed. A proposal that
  // requires a referral changes what the value means, so that source must not certify the new published version.
  const NO_REFERRAL = "ZZ-SOURCE-SAYS-NO-REFERRAL-IS-NEEDED";
  const UNRELATED = "ZZ-UNRELATED-SOURCE-FOR-THE-OVERVIEW";
  const NEWER = "ZZ-NEWER-SOURCE-FOR-THE-SAME-MEANING";
  const addressOf = (name) => `https://canyon-path.fictional-demo.example/${name}`;
  const evidenceOf = (w, versionId) => w.db.sourceEvidence.findMany({ where: { listingVersionId: versionId }, orderBy: [{ sourceTitle: "asc" }, { id: "asc" }] });
  // The seeded cost evidence has no title, so it is listed by its field.
  const liveTitles = async (w, versionId) => (await evidenceOf(w, versionId)).filter((row) => row.withdrawnAt === null).map((row) => row.sourceTitle ?? `(${row.fieldKey})`);
  const rowTitled = async (w, versionId, title) => (await evidenceOf(w, versionId)).find((row) => row.sourceTitle === title);
  // A reviewed public source on a version, as a reviewer would have recorded it, with its own address.
  const record = (w, versionId, fieldKey, title, over = {}) => w.db.sourceEvidence.create({
    data: {
      listingVersionId: versionId, fieldKey, sourceType: "PUBLIC_WEBPAGE", sourceUrl: addressOf(title.toLowerCase()), sourceTitle: title,
      retrievedAt: new Date("2026-11-18T18:00:00.000Z"), recordedById: ids.accounts.reviewer, reviewedById: ids.accounts.reviewer, reviewedAt: new Date("2026-11-19T17:00:00.000Z"), ...over,
    },
  });
  // Whether the reviewer's page tells them that publishing withdraws this one source (the note sits in the source's own item).
  const withdrawalNoted = (html, title) => new RegExp(`${title}(?!-)(?:(?!ZZ-).){0,700}?withdrawn from the published version`).test(textOf(html));
  async function publicSite(t, w) {
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
    const pub = await startTestServer({ catalog });
    t.after(pub.close);
    return {
      profile: async () => (await catalog.getProfile(LOCATION)).evidence.map((row) => row.sourceTitle),
      text: async () => plain(await (await fetch(`${pub.baseUrl}/programs/${LOCATION}`)).text()),
    };
  }

  it("withdraws copied evidence for the previous meaning from the new version only, publicly and for later drafts", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const site = await publicSite(t, w);
    const base = await publishedRow(w);
    await record(w, base.id, "REENTRY_ACCEPTANCE", NO_REFERRAL);
    await record(w, base.id, "reentryAcceptance", `${NO_REFERRAL}-GROUP-KEY`);
    await record(w, base.id, "summary", UNRELATED);
    const baseEvidence = json(await evidenceOf(w, base.id));
    const baseLive = (await liveTitles(w, base.id)).sort();
    assert.ok(baseLive.includes(NO_REFERRAL) && baseLive.includes(UNRELATED));
    const before = await site.text();
    assert.ok(before.includes(NO_REFERRAL) && before.includes(UNRELATED), "participants see the base version's sources");

    // Drafting, proposing and submitting retire nothing: evidence only changes with a published decision.
    ok(await startDraft(w, editor));
    const draft = await openRow(w);
    assert.ok((await liveTitles(w, draft.id)).includes(NO_REFERRAL), "the draft copied the base version's evidence");
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS_WITH_CONDITIONS", { [supportName("title")]: "ZZ-PRIVATE-PROPOSAL-SUPPORT" })));
    ok(await submit(w, editor, { groups: [] }));
    assert.deepEqual((await liveTitles(w, draft.id)).sort(), baseLive, "nothing retired before a reviewer publishes");
    const detail = await review(w, reviewer2, draft.id);
    assert.ok(withdrawalNoted(detail.html, NO_REFERRAL) && withdrawalNoted(detail.html, `${NO_REFERRAL}-GROUP-KEY`), "the reviewer is told what publication will do with each copied reentry source");
    assert.equal(withdrawalNoted(detail.html, UNRELATED), false, "and nothing of the unrelated one");
    assert.equal(await site.text(), before);

    ok(await publishChanges(w, reviewer2, draft.id));
    const published = new Date(w.now());

    // The new version no longer carries the obsolete sources, and keeps the unrelated one.
    const retired = [await rowTitled(w, draft.id, NO_REFERRAL), await rowTitled(w, draft.id, `${NO_REFERRAL}-GROUP-KEY`)];
    for (const row of retired) {
      assert.ok(row, "the row is kept, not deleted");
      assert.equal(+row.withdrawnAt, +published, "withdrawn at the publication time");
    }
    const live = await liveTitles(w, draft.id);
    assert.deepEqual(live.filter((title) => title.startsWith(NO_REFERRAL)), []);
    assert.ok(live.includes(UNRELATED) && live.includes("(recurringCost)"), "unrelated sources stay");
    assert.equal((await rowTitled(w, draft.id, UNRELATED)).withdrawnAt, null);
    // The superseded version keeps exactly what it had, including the sources that supported its own meaning.
    assert.equal(json(await evidenceOf(w, base.id)), baseEvidence);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: base.id } })).status, "SUPERSEDED");
    assert.deepEqual((await liveTitles(w, base.id)).sort(), baseLive);

    // Public isolation: the database catalog and the profile page show the new wording and only current sources.
    const profile = await site.profile();
    assert.deepEqual(profile.filter((title) => title?.startsWith(NO_REFERRAL)), []);
    assert.ok(profile.includes(UNRELATED));
    const after = await site.text();
    assert.equal(after.includes(NO_REFERRAL), false, "the obsolete source is not on the profile");
    assert.ok(after.includes(UNRELATED));
    assert.ok(after.includes(`${WORDING}, depending on these conditions: ${CONDITION}`), "the new wording is public");
    // The proposal's private support never becomes a source record, and is not shown.
    assert.equal(after.includes("ZZ-PRIVATE-PROPOSAL-SUPPORT"), false);
    assert.equal((await w.db.sourceEvidence.count({ where: { sourceTitle: "ZZ-PRIVATE-PROPOSAL-SUPPORT" } })), 0);

    // A later draft starts from the published version and does not copy the obsolete sources.
    ok(await startDraft(w, editor));
    const later = await openRow(w);
    assert.notEqual(later.id, draft.id);
    const copied = await evidenceOf(w, later.id);
    assert.deepEqual(copied.filter((row) => row.sourceTitle?.startsWith(NO_REFERRAL)), [], "no copy of the obsolete source");
    assert.deepEqual((await liveTitles(w, later.id)).sort(), live.sort());
    // The earlier versions' history is unchanged by all of it.
    assert.equal(json(await evidenceOf(w, base.id)), baseEvidence);
    assert.equal(+(await rowTitled(w, draft.id, NO_REFERRAL)).withdrawnAt, +published);
  });

  it("keeps the copied evidence while only the support changes, because the meaning that it supports is unchanged", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const site = await publicSite(t, w);
    const base = await publishedRow(w);
    await record(w, base.id, "REENTRY_ACCEPTANCE", NO_REFERRAL);
    ok(await startDraft(w, editor));
    const draft = await openRow(w);
    // The base confirms ACCEPTS: a newer source for the same value changes its support, not its meaning.
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS", { [supportName("title")]: NEWER })));
    ok(await submit(w, editor, { groups: [] }));
    const detail = await review(w, reviewer2, draft.id);
    assert.ok(textOf(detail.html).includes(NO_REFERRAL), "the reviewer still sees the copied source");
    assert.equal(withdrawalNoted(detail.html, NO_REFERRAL), false, "and is not told it will be withdrawn");
    ok(await publishChanges(w, reviewer2, draft.id));
    assert.equal((await rowTitled(w, draft.id, NO_REFERRAL)).withdrawnAt, null, "still-applicable evidence stays");
    assert.ok((await site.profile()).includes(NO_REFERRAL));
    assert.equal((await factOf(w, draft.id)).supportTitle, NEWER, "the typed value records the new support");
    ok(await startDraft(w, editor));
    assert.ok((await liveTitles(w, (await openRow(w)).id)).includes(NO_REFERRAL), "a later draft copies it");
  });

  it("retires evidence for a listing that was not yet confirmed once a supported value is confirmed", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const site = await publicSite(t, w);
    const base = await publishedRow(w);
    await setReentry(w, base.id, { acceptance: "UNKNOWN", ...NO_REENTRY_SUPPORT });
    await w.db.listingFact.update({ where: { listingVersionId_factKey: { listingVersionId: base.id, factKey: "REENTRY_ACCEPTANCE" } }, data: { state: "UNKNOWN", statement: null } });
    await record(w, base.id, "REENTRY_ACCEPTANCE", NO_REFERRAL, { reviewedValue: { state: "UNKNOWN", reason: "The source does not state it." } });
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, propose(w, "ACCEPTS")));
    ok(await submit(w, editor, { groups: [] }));
    const draft = await openRow(w);
    ok(await publishChanges(w, reviewer2, draft.id));
    assert.notEqual((await rowTitled(w, draft.id, NO_REFERRAL)).withdrawnAt, null);
    assert.equal((await site.profile()).includes(NO_REFERRAL), false);
    assert.equal((await rowTitled(w, base.id, NO_REFERRAL)).withdrawnAt, null, "the earlier version keeps it");
  });

  it("leaves the evidence and the publication unchanged when the publication fails, then retires it when it succeeds", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const site = await publicSite(t, w);
    const base = await publishedRow(w);
    await record(w, base.id, "REENTRY_ACCEPTANCE", NO_REFERRAL);
    const row = await proposedAndSubmitted(w, editor, "ACCEPTS_WITH_CONDITIONS");
    // The submission's own outcome is the last write of a publication: a failure there undoes the evidence retirement too.
    const restore = await failing(w, "listing_submissions", "NEW.outcome = 'PUBLISHED'");
    const before = await state(w);
    const publicBefore = await publicState(w);
    const profileBefore = await site.profile();
    assert.ok((await publishChanges(w, reviewer2, row.id)).status >= 500);
    assert.equal(await state(w), before, "evidence, versions, facts and the pending submission are exactly as they were");
    assert.equal(await publicState(w), publicBefore);
    assert.equal((await rowTitled(w, row.id, NO_REFERRAL)).withdrawnAt, null);
    assert.deepEqual(await site.profile(), profileBefore, "participants still read the base version and its sources");
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    await restore();
    ok(await publishChanges(w, reviewer2, row.id), "the same action then succeeds");
    assert.notEqual((await rowTitled(w, row.id, NO_REFERRAL)).withdrawnAt, null);
    assert.equal((await site.profile()).includes(NO_REFERRAL), false);
  });
});
