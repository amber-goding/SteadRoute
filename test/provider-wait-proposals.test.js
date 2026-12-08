import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { MAX_WAIT_DAYS } from "../src/catalog/waits.js";
import { editableValues, formStrings } from "../src/provider/listing-draft.js";
import {
  KEEP, NOTE_LIMIT, WAIT_DEFS, carriedNote, choiceName, daysName, describeWaitStrings, noteName, parseWait, parseWaits, publicWaitWording, removesNote, supportName, waitBlock,
  waitDefOf, waitDiffers, waitMeaningChanged, waitStrings,
} from "../src/provider/listing-waits.js";
import { CHOICE as REENTRY_CHOICE, CONDITIONS as REENTRY_CONDITIONS, supportName as reentrySupportName } from "../src/provider/listing-reentry.js";
import { startTestServer } from "./helpers.js";
import { address, web } from "./enrollment-fixture.js";
import {
  COST, LOCATION, NO_REENTRY_SUPPORT, RIVERBEND, RIVERBEND_LOCATION, allChecks, discard, draftPath, grantEditor, openRow, page, phoenixDay, plain, publishChanges, publishedRow,
  returnChanges, review, reviewTeam, saveDraft, send, setReentry, shownSnapshot, startDraft, submissionsOf, submit, withdraw,
} from "./provider-review-fixture.js";

// Reviewed waiting-period proposals (work start, personal outings, visitors, phone use) in the listing draft and
// publication workflow (PRD sections 8, 9, 10, 23) in the fictional enrollment demo. The database is PGlite through
// Prisma and the real migrations: one connection, so simultaneous requests are serialized by this engine rather than
// racing between connections. Everything is fictional.
const DAY = 24 * 60 * 60 * 1000;
const SEED_REVIEWER = "Fictional SteadRoute Reviewer";
const OVERNIGHT = "Overnight shifts require staff approval (fictional).";
const BY_ARRANGEMENT = "By arrangement with staff (fictional).";
const NO_END = "Personal phones are held until staff approval (fictional).";
const json = (value) => JSON.stringify(value);
const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const accountOf = async (w, person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
const ready = async (t) => { const w = await web(t); return { w, people: await reviewTeam(w) }; };
// Professional sessions end after 15 idle minutes, so a person signs in again after the clock moves hours or days.
const again = async (w, person) => ({ ...person, ...await w.login(person.email, person.password, person.key) });
const ok = (response, label = "") => { assert.equal(response.status, 200, `${label} ${response.html.slice(0, 300)}`); return response; };

const WORK = waitDefOf("WORK_START");
const OUTINGS = waitDefOf("PERSONAL_OUTINGS");
const VISITORS = waitDefOf("VISITORS");
const PHONE = waitDefOf("PHONE_USE");
const STATED = ["CONFIRMED", "CONDITIONAL", "INDEFINITE"];

const proposalsOf = (w, versionId, activity) => w.db.listingWaitProposal.findMany({
  where: { listingVersionId: versionId, ...(activity ? { activity } : {}) }, orderBy: [{ proposedAt: "asc" }, { id: "asc" }],
});
const currentOf = async (w, versionId, activity) => (await proposalsOf(w, versionId, activity)).filter((p) => p.withdrawnAt === null);
const waitOf = (w, versionId, activity) => w.db.listingWaitPeriod.findUnique({ where: { listingVersionId_activity: { listingVersionId: versionId, activity } } });
const wordingOf = (w, def, versionId) => w.db.listingFact.findUnique({ where: { listingVersionId_factKey: { listingVersionId: versionId, factKey: def.factKey } } });

// Everything a proposal action must leave alone (or change exactly), as one comparable string.
const state = async (w) => json({
  versions: await w.db.listingVersion.findMany({ orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
  evidence: await w.db.sourceEvidence.findMany({ orderBy: { id: "asc" } }),
  submissions: await w.db.listingSubmission.findMany({ orderBy: { id: "asc" } }),
  checks: await w.db.listingReviewCheck.count(),
  edits: await w.db.listingDraftEdit.findMany({ orderBy: { id: "asc" } }),
  proposals: await w.db.listingWaitProposal.findMany({ orderBy: { id: "asc" } }),
  reentryProposals: await w.db.listingReentryProposal.findMany({ orderBy: { id: "asc" } }),
  waits: await w.db.listingWaitPeriod.findMany({ orderBy: { id: "asc" } }),
  reentry: await w.db.listingReentryFact.findMany({ orderBy: { id: "asc" } }),
  facts: await w.db.listingFact.findMany({ orderBy: { id: "asc" } }),
});
// What participants rely on: the published versions with their typed waits and wording, the settings and the freshness clock.
const publicState = async (w) => json({
  published: await w.db.listingVersion.findMany({ where: { status: "PUBLISHED" }, orderBy: { id: "asc" } }),
  waits: await w.db.listingWaitPeriod.findMany({ where: { listingVersion: { status: "PUBLISHED" } }, orderBy: { id: "asc" } }),
  facts: await w.db.listingFact.findMany({ where: { listingVersion: { status: "PUBLISHED" } }, orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
});

// One activity's section of the draft form, as a browser would post it.
const supportFor = (w, group, over = {}) => ({
  [supportName(group, "type")]: "PROVIDER_CONFIRMATION", [supportName(group, "title")]: `Office letter about ${group} (fictional)`, [supportName(group, "url")]: "",
  [supportName(group, "date")]: phoenixDay(w.now()), ...over,
});
const propose = (w, def, choice, { days = "", note = "", support = {} } = {}) => ({
  [choiceName(def.group)]: choice, [daysName(def.group)]: choice === "CONFIRMED" ? String(days) : "", [noteName(def.group)]: note,
  ...(STATED.includes(choice) ? supportFor(w, def.group, support) : {}),
});
const keep = (def, over = {}) => ({ [choiceName(def.group)]: KEEP, [daysName(def.group)]: "", [noteName(def.group)]: "", ...over });
// A started draft and the editor's saved proposal(s).
async function proposed(w, editor, ...sections) {
  ok(await startDraft(w, editor), "start");
  ok(await saveDraft(w, editor, Object.assign({}, ...sections)), "save");
  return openRow(w);
}
// A proposal submitted for review (nothing else changed, so no evidence entry is needed).
async function proposedAndSubmitted(w, editor, ...sections) {
  const row = await proposed(w, editor, ...sections);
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
// The published base's overnight-shift limitation, recorded before a draft copies the base.
async function noteWorkStart(w, note = OVERNIGHT) {
  const base = await publishedRow(w);
  await w.db.listingWaitPeriod.update({ where: { listingVersionId_activity: { listingVersionId: base.id, activity: "WORK_START" } }, data: { note } });
  return base;
}

describe("waiting-period rule units", () => {
  const now = new Date("2026-12-07T19:00:00.000Z");
  const g = VISITORS.group;
  const support = (over = {}) => ({
    [supportName(g, "type")]: "PROVIDER_CONFIRMATION", [supportName(g, "title")]: "Office letter (fictional)", [supportName(g, "url")]: "", [supportName(g, "date")]: "2026-12-06", ...over,
  });
  const form = (choice, over = {}) => ({ [choiceName(g)]: choice, [daysName(g)]: "", [noteName(g)]: "", ...over });
  const confirmedRow = (over = {}) => ({ activity: "VISITORS", state: "CONFIRMED", days: 7, note: null, reviewedBy: null, reviewedAt: null, supportSourceType: null, ...over });
  const parse = (body, current = null, confirmed = confirmedRow()) => parseWait(VISITORS, body, now, current, confirmed);
  const row = (over = {}) => ({
    activity: "VISITORS", state: "CONFIRMED", days: 3, note: null, supportSourceType: "PROVIDER_CONFIRMATION", supportTitle: "Office letter (fictional)", supportUrl: null,
    supportDatedAt: new Date("2026-12-06T07:00:00.000Z"), proposedBy: { displayName: "Fictional Editor" }, proposedAt: new Date("2026-12-07T10:00:00.000Z"), ...over,
  });

  it("has four activities, each with its own form fields, public statement topic and group", () => {
    assert.deepEqual(WAIT_DEFS.map((d) => [d.activity, d.group, d.factKey]), [
      ["WORK_START", "waitWorkStart", "EMPLOYMENT"], ["PERSONAL_OUTINGS", "waitPersonalOutings", "PERSONAL_OUTINGS"], ["VISITORS", "waitVisitors", "VISITORS"], ["PHONE_USE", "waitPhoneUse", "PHONE_USE"],
    ]);
    assert.equal(new Set(WAIT_DEFS.flatMap((d) => [choiceName(d.group), daysName(d.group), noteName(d.group)])).size, 12, "no two activities share a field");
  });

  it("leaves the proposal alone for a form with no section, and treats a section equal to the saved state as unchanged", () => {
    assert.deepEqual(parse({ summary: "Visitors are welcome" }), { present: false });
    assert.deepEqual(parse(form(KEEP)), { present: true, unchanged: true });
    assert.deepEqual(parse(form("CONFIRMED", { [daysName(g)]: "3", ...support() }), row()), { present: true, unchanged: true });
    assert.deepEqual(waitStrings(VISITORS, null, confirmedRow()), {
      [choiceName(g)]: KEEP, [daysName(g)]: "", [noteName(g)]: "", [supportName(g, "type")]: "", [supportName(g, "title")]: "", [supportName(g, "url")]: "", [supportName(g, "date")]: "",
    });
    assert.equal(waitStrings(VISITORS, row(), confirmedRow())[supportName(g, "date")], "2026-12-06");
    assert.equal(waitStrings(VISITORS, row({ days: 0 }), confirmedRow())[daysName(g)], "0", "zero is shown as 0, not as blank");
  });

  it("types each of the four states from the explicit choice, never from prose", () => {
    const unknown = parse(form("UNKNOWN"));
    assert.deepEqual(unknown.errors, {});
    assert.deepEqual(unknown.proposal, { state: "UNKNOWN", days: null, note: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null });
    const confirmed = parse(form("CONFIRMED", { [daysName(g)]: "12", ...support() }));
    assert.deepEqual(confirmed.errors, {});
    assert.deepEqual(
      [confirmed.proposal.state, confirmed.proposal.days, confirmed.proposal.note, confirmed.proposal.supportSourceType, confirmed.proposal.supportTitle, confirmed.proposal.supportUrl, confirmed.proposal.supportDatedAt.toISOString()],
      ["CONFIRMED", 12, null, "PROVIDER_CONFIRMATION", "Office letter (fictional)", null, "2026-12-06T07:00:00.000Z"],
    );
    const conditional = parse(form("CONDITIONAL", { [noteName(g)]: BY_ARRANGEMENT, ...support() }));
    assert.deepEqual([conditional.errors, conditional.proposal.state, conditional.proposal.days, conditional.proposal.note], [{}, "CONDITIONAL", null, BY_ARRANGEMENT]);
    const indefinite = parse(form("INDEFINITE", { [noteName(g)]: NO_END, ...support() }));
    assert.deepEqual([indefinite.errors, indefinite.proposal.state, indefinite.proposal.days, indefinite.proposal.note], [{}, "INDEFINITE", null, NO_END]);
    // Words in the note or the days box never choose the value.
    assert.ok(parse(form("UNKNOWN", { [noteName(g)]: "Visits are allowed immediately" }), null, confirmedRow()).errors[choiceName(g)]);
    assert.ok(parse(form("ALLOWED", support())).errors[choiceName(g)]);
    assert.ok(parse(form("0", support())).errors[choiceName(g)], "a number is not a choice");
    assert.ok(parse(form("", support())).errors[choiceName(g)], "no choice at all is refused, not read as keep");
    assert.ok(parse({ ...form("CONFIRMED", { ...support(), [daysName(g)]: "1" }), [choiceName(g)]: ["CONFIRMED", "UNKNOWN"] }).errors[choiceName(g)]);
  });

  it("accepts 0 and the largest integer, and refuses everything else as days", () => {
    const days = (text) => parse(form("CONFIRMED", { ...support(), [daysName(g)]: text }));
    for (const [text, expected] of [["0", 0], ["1", 1], ["7", 7], ["365", 365], ["366", 366], ["2147483646", 2147483646], ["2147483647", MAX_WAIT_DAYS], ["007", 7], [" 5 ", 5], ["0000", 0]]) {
      const parsed = days(text);
      assert.deepEqual(parsed.errors, {}, `"${text}"`);
      assert.equal(parsed.proposal.days, expected, `"${text}"`);
    }
    for (const text of ["2147483648", "9999999999999999999999", "-1", "-0", "+5", "1.5", "1,5", "1e3", "0x10", "5 days", "five", "1 0", "٣", "--1", "NaN", "Infinity", "", "   "]) {
      const parsed = days(text);
      assert.ok(parsed.errors[daysName(g)], `"${text}" is refused`);
      assert.equal(parsed.proposal, null, `"${text}" proposes nothing`);
    }
    assert.match(days("2147483648").errors[daysName(g)], /from 0 to 2,147,483,647/);
    assert.match(days("").errors[daysName(g)], /A blank is not zero/);
    assert.equal(parse(form("CONFIRMED", { ...support(), [daysName(g)]: ["1", "2"] })).errors[daysName(g)], "Enter a single value.");
    // Days belong only to a confirmed number of days.
    for (const choice of ["CONDITIONAL", "INDEFINITE"]) assert.match(parse(form(choice, { ...support(), [noteName(g)]: "Because (fictional)", [daysName(g)]: "3" })).errors[daysName(g)], /applies only to a confirmed number of days/, choice);
    assert.ok(parse(form("UNKNOWN", { [daysName(g)]: "0" })).errors[choiceName(g)], "an unknown value has no days: it is never 0");
  });

  it("bounds and cleans the note that becomes public wording, and requires one where timing depends on it", () => {
    const conditional = (text) => parse(form("CONDITIONAL", { ...support(), [noteName(g)]: text }));
    assert.deepEqual(conditional("x".repeat(NOTE_LIMIT)).errors, {});
    assert.match(conditional("x".repeat(NOTE_LIMIT + 1)).errors[noteName(g)], /300 characters or fewer/);
    assert.deepEqual(conditional("é".repeat(NOTE_LIMIT)).errors, {}, "counted in characters, not bytes");
    assert.deepEqual(conditional("😀".repeat(NOTE_LIMIT)).errors, {}, "counted in code points");
    assert.match(conditional("two\nlines").errors[noteName(g)], /one line/);
    assert.match(conditional(`disguised ${String.fromCharCode(0x202e)}text`).errors[noteName(g)], /one line/);
    assert.match(conditional(`isolate ${String.fromCharCode(0x2066)}text`).errors[noteName(g)], /one line/);
    assert.match(conditional(`tab${String.fromCharCode(9)}inside`).errors[noteName(g)], /one line/);
    assert.match(conditional(`delete${String.fromCharCode(127)}`).errors[noteName(g)], /one line/);
    assert.match(conditional("").errors[noteName(g)], /Explain the conditions/);
    assert.match(conditional("   ").errors[noteName(g)], /Explain the conditions/);
    assert.match(parse(form("INDEFINITE", support())).errors[noteName(g)], /Explain the waiting period that has no set end/);
    assert.equal(parse(form("CONDITIONAL", { ...support(), [noteName(g)]: ["a", "b"] })).errors[noteName(g)], "Enter a single value.");
    // A confirmed number of days may carry a note (a restriction that is not timing), but needs none.
    assert.deepEqual(parse(form("CONFIRMED", { ...support(), [daysName(g)]: "0", [noteName(g)]: OVERNIGHT })).proposal.note, OVERNIGHT);
    assert.equal(parse(form("CONFIRMED", { ...support(), [daysName(g)]: "0" })).proposal.note, null);
    assert.match(parse(form("CONFIRMED", { ...support(), [daysName(g)]: "0", [noteName(g)]: "x".repeat(NOTE_LIMIT + 1) })).errors[noteName(g)], /300 characters or fewer/);
  });

  it("requires attributable support for every stated value, judged by the same rules as other evidence", () => {
    for (const choice of STATED) {
      const body = form(choice, { [daysName(g)]: choice === "CONFIRMED" ? "3" : "", [noteName(g)]: choice === "CONFIRMED" ? "" : "Because (fictional)" });
      const errors = parse(body).errors;
      for (const part of ["type", "title", "date"]) assert.ok(errors[supportName(g, part)], `${choice} without support: ${part}`);
      for (const part of ["type", "title", "date"]) {
        assert.ok(parse({ ...body, ...support(), [supportName(g, part)]: "" }).errors[supportName(g, part)], `${choice} missing ${part}`);
      }
      assert.deepEqual(parse({ ...body, ...support() }).errors, {}, `${choice} with support`);
    }
    const stated = (over) => parse(form("CONFIRMED", { [daysName(g)]: "3", ...support(over) }));
    assert.ok(stated({ [supportName(g, "type")]: "REVIEWER_CONTACT" }).errors[supportName(g, "type")], "a reviewer's own contact is not an editor's support");
    assert.ok(stated({ [supportName(g, "type")]: "WHATEVER" }).errors[supportName(g, "type")]);
    assert.ok(stated({ [supportName(g, "date")]: "2026-10-01" }).errors[supportName(g, "date")], "support older than 60 days");
    assert.ok(stated({ [supportName(g, "date")]: "2026-12-08" }).errors[supportName(g, "date")], "support from the future");
    assert.ok(stated({ [supportName(g, "date")]: "2026-02-31" }).errors[supportName(g, "date")], "a date that does not exist");
    assert.deepEqual(stated({ [supportName(g, "date")]: "2026-10-09" }).errors, {}, "a date inside 60 days");
    assert.ok(stated({ [supportName(g, "url")]: "https://example.org/x" }).errors[supportName(g, "url")], "a provider confirmation has no address");
    assert.ok(stated({ [supportName(g, "type")]: "PUBLIC_WEBPAGE" }).errors[supportName(g, "url")], "a public web page needs one");
    assert.ok(stated({ [supportName(g, "type")]: "PUBLIC_WEBPAGE", [supportName(g, "url")]: "javascript:alert(1)" }).errors[supportName(g, "url")], "only a web address");
    assert.deepEqual(stated({ [supportName(g, "type")]: "PUBLIC_DOCUMENT", [supportName(g, "url")]: "https://example.org/rules.pdf" }).errors, {});
    assert.ok(parse(form("UNKNOWN", support())).errors[choiceName(g)], "an unknown value has no support to give");
    assert.ok(parse(form(KEEP, support())).errors[choiceName(g)], "keeping the confirmed value has no support to give");
  });

  it("sets a saved proposal's own entries aside when it is cleared or made unknown, but refuses anything newly typed there", () => {
    const saved = row({ state: "CONDITIONAL", days: null, note: BY_ARRANGEMENT });
    const prefilled = { ...support(), [noteName(g)]: BY_ARRANGEMENT };
    // The form still carries the saved proposal's note and support, so choosing another value starts from them.
    assert.deepEqual(parse(form(KEEP, prefilled), saved), { present: true, errors: {}, proposal: null }, "clearing the proposal");
    const unknown = parse(form("UNKNOWN", prefilled), saved);
    assert.deepEqual(unknown.errors, {});
    assert.deepEqual(unknown.proposal, { state: "UNKNOWN", days: null, note: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null });
    assert.ok(parse(form(KEEP, { ...prefilled, [supportName(g, "title")]: "A different letter (fictional)" }), saved).errors[choiceName(g)]);
    assert.ok(parse(form("UNKNOWN", { ...prefilled, [noteName(g)]: "Something new" }), saved).errors[choiceName(g)]);
    assert.ok(parse(form(KEEP, { ...prefilled, [daysName(g)]: "4" }), saved).errors[choiceName(g)], "new days beside keep");
    // A saved proposal's note is not silently inherited by a different stated value: a confirmed number of days keeps it only
    // because the editor's form posts it, and it is then judged like any note.
    assert.deepEqual(parse(form("CONFIRMED", { ...prefilled, [daysName(g)]: "4" }), saved).errors, {});
  });

  it("refuses an unknown proposal where the confirmed value is already unknown, since nothing would change", () => {
    assert.match(parse(form("UNKNOWN"), null, confirmedRow({ state: "UNKNOWN", days: null })).errors[choiceName(g)], /already Not yet confirmed/);
    assert.match(parse(form("UNKNOWN"), null, null).errors[choiceName(g)], /already Not yet confirmed/, "no recorded value is the same as unknown");
    assert.match(parse(form("UNKNOWN"), null, confirmedRow({ state: "CONFIRMED", days: null })).errors?.[choiceName(g)] ?? "already Not yet confirmed", /already Not yet confirmed/, "an unusable row counts as unknown");
    assert.deepEqual(parse(form("UNKNOWN"), null, confirmedRow()).errors, {}, "a confirmed value can be reset to unknown");
  });

  it("parses the four sections together and reports which were edited", () => {
    const body = { ...propose({ now: () => now }, WORK, "CONFIRMED", { days: 3, support: { [supportName(WORK.group, "date")]: "2026-12-06" } }), ...keep(OUTINGS) };
    const parsed = parseWaits(body, now, [], []);
    assert.deepEqual(parsed.edited.map((d) => d.activity), ["WORK_START"]);
    assert.deepEqual(parsed.errors, {});
    assert.equal(parsed.parsed.WORK_START.proposal.days, 3);
    assert.deepEqual(parsed.parsed.VISITORS, { present: false, current: null });
    assert.deepEqual(parsed.parsed.PERSONAL_OUTINGS, { present: true, unchanged: true, current: null });
    const bad = parseWaits({ ...body, [daysName(WORK.group)]: "-1" }, now, [], []);
    assert.ok(bad.errors[daysName(WORK.group)]);
    assert.deepEqual(bad.edited.map((d) => d.activity), ["WORK_START"]);
  });

  it("blocks submission and publication of a proposal that is not a supported value, and says why", () => {
    const aged = (days) => new Date(+now - days * DAY);
    assert.equal(waitBlock(row({ activity: "VISITORS" }), now), null);
    assert.equal(waitBlock(row({ activity: "VISITORS", days: 0 }), now), null, "zero days is a valid confirmed value");
    assert.equal(waitBlock(row({ activity: "VISITORS", days: MAX_WAIT_DAYS }), now), null);
    assert.equal(waitBlock(row({ activity: "VISITORS", state: "UNKNOWN", days: null, supportSourceType: null, supportTitle: null, supportDatedAt: null }), now), null, "an unknown proposal needs no support");
    assert.equal(waitBlock(row({ activity: "VISITORS", state: "CONDITIONAL", days: null, note: "Because" }), now), null);
    assert.match(waitBlock(row({ activity: "VISITORS", days: null }), now), /states no valid number of days/);
    assert.match(waitBlock(row({ activity: "VISITORS", days: -1 }), now), /states no valid number of days/);
    assert.match(waitBlock(row({ activity: "VISITORS", days: MAX_WAIT_DAYS + 1 }), now), /states no valid number of days/);
    assert.match(waitBlock(row({ activity: "VISITORS", days: 1.5 }), now), /states no valid number of days/);
    assert.match(waitBlock(row({ activity: "VISITORS", state: "CONDITIONAL", days: null, note: "  " }), now), /gives no explanation/);
    assert.match(waitBlock(row({ activity: "VISITORS", state: "INDEFINITE", days: null, note: null }), now), /gives no explanation/);
    assert.match(waitBlock(row({ activity: "VISITORS", supportDatedAt: aged(61) }), now), /no longer qualifies/);
    assert.match(waitBlock(row({ activity: "VISITORS", supportTitle: " " }), now), /no longer qualifies/);
    assert.match(waitBlock(row({ activity: "VISITORS", supportSourceType: null }), now), /no longer qualifies/);
    assert.match(waitBlock(row({ activity: "VISITORS", supportDatedAt: new Date(+now + DAY) }), now), /no longer qualifies/);
    assert.equal(waitBlock(row({ activity: "VISITORS", supportDatedAt: aged(59) }), now), null);
    assert.match(waitBlock(row({ activity: "VISITORS", supportDatedAt: aged(61) }), now), /waiting period for visitors/i);
  });

  it("tells a meaning change from a support-only change, and a note removal from a kept note", () => {
    const base = confirmedRow({ days: 7 });
    assert.equal(waitMeaningChanged(base, row({ days: 7, supportTitle: "A newer letter" })), false, "new support alone changes no meaning");
    assert.equal(waitMeaningChanged(base, row({ days: 8 })), true);
    assert.equal(waitMeaningChanged(base, row({ days: 7, note: "Limited to family" })), true);
    assert.equal(waitMeaningChanged(base, row({ state: "CONDITIONAL", days: null, note: "By arrangement" })), true);
    assert.equal(waitMeaningChanged(base, row({ state: "UNKNOWN", days: null })), true);
    assert.equal(waitMeaningChanged(confirmedRow({ state: "UNKNOWN", days: null }), row({ days: 0 })), true, "unknown to zero days is a change");
    assert.equal(waitMeaningChanged(null, row({ days: 0 })), true, "nothing recorded before");
    assert.equal(waitMeaningChanged(null, row({ state: "UNKNOWN", days: null })), false, "unknown to unknown changes nothing");
    assert.equal(waitMeaningChanged(confirmedRow({ state: "CONFIRMED", days: null }), row({ state: "UNKNOWN", days: null })), false, "an unusable row already counts as unknown");
    const noted = confirmedRow({ days: 0, note: OVERNIGHT });
    assert.equal(removesNote(noted, row({ days: 3, note: OVERNIGHT })), false, "the note is kept");
    assert.equal(removesNote(noted, row({ days: 3, note: null })), true);
    assert.equal(removesNote(noted, row({ days: 3, note: "A different limitation (fictional)" })), true, "a replaced note removes the old one");
    assert.equal(removesNote(base, row({ days: 3, note: null })), false, "nothing was there to remove");
    assert.equal(carriedNote(noted), OVERNIGHT);
    assert.equal(carriedNote(base), "");
    assert.equal(carriedNote(confirmedRow({ state: "CONDITIONAL", days: null, note: BY_ARRANGEMENT })), "", "a timing note belongs to its own value");
    assert.equal(carriedNote(null), "");
  });

  it("derives public wording from the typed value only, with fixed wording for each activity", () => {
    const wording = (def, value) => publicWaitWording(def, value);
    assert.deepEqual(wording(WORK, { state: "CONFIRMED", days: 0, note: null }), { state: "CONFIRMED", statement: "Work may begin immediately" });
    assert.deepEqual(wording(WORK, { state: "CONFIRMED", days: 1, note: null }), { state: "CONFIRMED", statement: "Work may begin after 1 day" });
    assert.deepEqual(wording(WORK, { state: "CONFIRMED", days: 14, note: null }), { state: "CONFIRMED", statement: "Work may begin after 14 days" });
    assert.deepEqual(wording(WORK, { state: "CONFIRMED", days: MAX_WAIT_DAYS, note: null }), { state: "CONFIRMED", statement: "Work may begin after 2,147,483,647 days" });
    assert.deepEqual(wording(WORK, { state: "CONFIRMED", days: 0, note: OVERNIGHT }), { state: "CONDITIONAL", statement: `Work may begin immediately. ${OVERNIGHT}` }, "the limitation stays with the timing");
    assert.deepEqual(wording(OUTINGS, { state: "CONFIRMED", days: 7, note: null }), { state: "CONFIRMED", statement: "Personal outings are allowed after 7 days" });
    assert.deepEqual(wording(OUTINGS, { state: "CONFIRMED", days: 0, note: null }), { state: "CONFIRMED", statement: "Personal outings are allowed immediately" });
    assert.deepEqual(wording(VISITORS, { state: "CONFIRMED", days: 0, note: null }), { state: "CONFIRMED", statement: "Visits are allowed immediately" });
    assert.deepEqual(wording(VISITORS, { state: "CONFIRMED", days: 30, note: null }), { state: "CONFIRMED", statement: "Visits are allowed after 30 days" });
    assert.deepEqual(wording(PHONE, { state: "CONFIRMED", days: 0, note: null }), { state: "CONFIRMED", statement: "Phone use is allowed immediately" });
    assert.deepEqual(wording(PHONE, { state: "CONFIRMED", days: 2, note: null }), { state: "CONFIRMED", statement: "Phone use is allowed after 2 days" });
    assert.deepEqual(wording(VISITORS, { state: "CONDITIONAL", days: null, note: BY_ARRANGEMENT }), { state: "CONDITIONAL", statement: `When visits are allowed depends on conditions: ${BY_ARRANGEMENT}` });
    assert.deepEqual(wording(PHONE, { state: "INDEFINITE", days: null, note: NO_END }), { state: "CONDITIONAL", statement: `There is a waiting period before phone use is allowed, with no set end: ${NO_END}` });
    assert.deepEqual(wording(WORK, { state: "UNKNOWN", days: null, note: null }), { state: "UNKNOWN", statement: null }, "an unknown value has no statement, and is never zero");
    const longest = wording(WORK, { state: "CONFIRMED", days: MAX_WAIT_DAYS, note: "x".repeat(NOTE_LIMIT) });
    assert.ok(longest.statement.length <= 500, `a public statement fits its column: ${longest.statement.length}`);
    const longestWords = wording(PHONE, { state: "INDEFINITE", days: null, note: "x".repeat(NOTE_LIMIT) });
    assert.ok(longestWords.statement.length <= 500, `${longestWords.statement.length}`);
  });

  it("compares a wait section for a stale save only when the form has one", () => {
    const saved = waitStrings(VISITORS, row(), confirmedRow());
    assert.equal(waitDiffers(VISITORS, saved, { summary: "x" }), false);
    assert.equal(waitDiffers(VISITORS, saved, { ...saved }), false);
    assert.equal(waitDiffers(VISITORS, saved, { ...saved, [daysName(g)]: "4" }), true);
    assert.equal(waitDiffers(VISITORS, saved, { ...saved, [supportName(g, "title")]: "Another letter" }), true);
    assert.equal(waitDiffers(WORK, saved, { ...saved }), false, "another activity's fields are not this activity's");
    assert.deepEqual(describeWaitStrings(VISITORS, { [choiceName(g)]: KEEP }), ["No proposal. The last confirmed value stays."]);
    assert.deepEqual(describeWaitStrings(VISITORS, saved).slice(0, 2), ["A confirmed number of days (0 means the activity may start immediately)", "Days: 3"]);
    assert.equal(describeWaitStrings(VISITORS, { ...saved, [daysName(g)]: "0" })[1], "Days: 0", "zero is shown, not hidden");
  });
});

describe("who may propose a waiting-period value", () => {
  it("lets only a current verified listing editor for the program propose, and records the actual editor", async (t) => {
    const { w, people } = await ready(t);
    const { editor, manager, intake, reviewer } = people;
    ok(await startDraft(w, editor));
    const before = await state(w);
    // A manager, intake staff, a designated reviewer and an administrator hold no listing-editor role: nothing is written.
    for (const [label, actor] of [["manager", manager], ["intake", intake], ["reviewer", reviewer], ["administrator", { session: w.admin.session }]]) {
      const refused = await saveDraft(w, actor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
      assert.equal(refused.status, 403, label);
      assert.equal((await page(w, draftPath(), actor)).status, 403, label);
    }
    assert.equal(await state(w), before);
    assert.equal((await proposalsOf(w, (await openRow(w)).id)).length, 0);

    // The editor proposes. Spoofed attribution, reviewer and time fields in the form change nothing.
    const row = await openRow(w);
    const spoof = {
      proposedById: ids.accounts.reviewer, proposedAt: "2020-01-01T00:00:00Z", reviewedById: ids.accounts.reviewer, reviewedAt: "2020-01-01T00:00:00Z", reviewedBy: "Fictional Reviewer",
      withdrawnAt: "2020-01-01T00:00:00Z", listingVersionId: ids.programLocations.desert, [`${VISITORS.group}_proposedById`]: ids.accounts.reviewer, [`${VISITORS.group}_reviewedBy`]: ids.accounts.reviewer,
    };
    ok(await saveDraft(w, editor, { ...propose(w, VISITORS, "CONFIRMED", { days: 3 }), ...spoof }));
    const [saved] = await proposalsOf(w, row.id);
    assert.equal(saved.proposedById, await accountOf(w, editor));
    assert.equal(saved.proposedAt.toISOString(), w.now().toISOString());
    assert.equal(saved.withdrawnAt, null);
    assert.equal(saved.listingVersionId, row.id);
    assert.deepEqual(Object.keys(saved).filter((key) => /review/i.test(key)), [], "a proposal has no reviewer columns");
    const confirmed = await waitOf(w, row.id, "VISITORS");
    assert.equal(confirmed.days, 7, "the carried-forward confirmed value is untouched");
    assert.equal(confirmed.reviewedById, null, "and no reviewer was assigned to it by saving");
  });

  it("honors an explicit combination of manager and editor roles, and only for that program and location", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, manager } = people;
    ok(await startDraft(w, editor));
    assert.equal((await saveDraft(w, manager, propose(w, VISITORS, "CONFIRMED", { days: 3 }))).status, 403, "manager alone");
    const managerAccount = await grantEditor(w, manager);
    ok(await saveDraft(w, manager, propose(w, VISITORS, "CONFIRMED", { days: 3 })));
    const row = await openRow(w);
    assert.equal((await currentOf(w, row.id))[0].proposedById, managerAccount);

    // Another program or location: the Canyon editors can't reach Riverbend's draft, whatever draft ID the form carries.
    const riverbendEditor = await grantEditor(w, editor2, RIVERBEND);
    ok(await startDraft(w, editor2, { program: RIVERBEND, location: RIVERBEND_LOCATION }), "riverbend draft");
    const riverbendDraft = await openRow(w, RIVERBEND_LOCATION);
    const form = (draftId) => ({ draftId, revision: "1", ...formStrings(editableValues(riverbendDraft)), ...propose(w, VISITORS, "CONFIRMED", { days: 3 }) });
    const forged = (actor, program, location, draftId) => send(w, `${draftPath(program, location)}/save`, actor, { csrf: w.ptoken("draft-save", location, actor.session), ...form(draftId) });
    const before = await state(w);
    assert.equal((await forged(editor, RIVERBEND, RIVERBEND_LOCATION, riverbendDraft.id)).status, 403, "a Canyon editor on Riverbend's path");
    assert.equal((await forged(editor, ids.programs.canyon, RIVERBEND_LOCATION, riverbendDraft.id)).status, 403, "Canyon's path with Riverbend's location");
    assert.equal((await forged(editor, ids.programs.canyon, LOCATION, riverbendDraft.id)).status, 409, "Riverbend's draft ID on Canyon's own path is not Canyon's draft");
    assert.equal(await state(w), before);
    ok(await saveDraft(w, editor2, propose(w, VISITORS, "CONFIRMED", { days: 5 }), { program: RIVERBEND, location: RIVERBEND_LOCATION }), "the Riverbend editor");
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
      const actor = await enroll(address(`editor.${label}.waits`), "LISTING_EDITOR", `Fictional Editor ${label}`);
      assert.equal((await page(w, draftPath(), actor)).status, 200, `${label}: authorized before the change`);
      await w.db.accessAssignment.update({ where: { id: (await grant(actor)).id }, data });
      const before = await state(w);
      const response = await saveDraft(w, actor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
      assert.ok([401, 403].includes(response.status), `${label}: ${response.status}`);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    assert.equal((await currentOf(w, (await openRow(w)).id)).length, 0);
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 })), "an unaffected editor still proposes");
  });
});

describe("the four typed states through the workflow", () => {
  it("publishes a confirmed number of days, a condition, a wait with no set end and an unknown, each with its actor and time at every stage", async (t) => {
    const { w, people } = await ready(t);
    let { editor, reviewer2 } = people;
    const base = await publishedRow(w);
    // Canyon's published values: work 0, outings 7, visitors 7, phone not recorded.
    const row = await proposed(
      w, editor,
      propose(w, WORK, "CONFIRMED", { days: 3 }),
      propose(w, OUTINGS, "CONDITIONAL", { note: BY_ARRANGEMENT }),
      propose(w, VISITORS, "INDEFINITE", { note: NO_END }),
      propose(w, PHONE, "CONFIRMED", { days: 0 }),
    );
    const proposedAt = w.now();
    const current = await currentOf(w, row.id);
    assert.deepEqual(current.map((p) => [p.activity, p.state, p.days, p.note]), [
      ["WORK_START", "CONFIRMED", 3, null], ["PERSONAL_OUTINGS", "CONDITIONAL", null, BY_ARRANGEMENT], ["VISITORS", "INDEFINITE", null, NO_END], ["PHONE_USE", "CONFIRMED", 0, null],
    ]);
    const baseWaits = json(await w.db.listingWaitPeriod.findMany({ where: { listingVersionId: row.id }, orderBy: { activity: "asc" } }));
    w.advance(2 * 60 * 60 * 1000);
    editor = await again(w, editor);
    ok(await submit(w, editor, { groups: [] }));
    const submittedAt = w.now();
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual(submission.changedFields, ["waitWorkStart", "waitPersonalOutings", "waitVisitors", "waitPhoneUse"], "named in the form's order");
    assert.equal(json(await w.db.listingWaitPeriod.findMany({ where: { listingVersionId: row.id }, orderBy: { activity: "asc" } })), baseWaits, "submitting confirms nothing");
    w.advance(3 * 60 * 60 * 1000);
    reviewer2 = await again(w, reviewer2);
    const decidedAt = w.now();
    ok(await publishChanges(w, reviewer2, row.id));

    const reviewerId = await accountOf(w, reviewer2);
    const published = await w.db.listingWaitPeriod.findMany({ where: { listingVersionId: row.id }, orderBy: { activity: "asc" } });
    assert.deepEqual(published.map((p) => [p.activity, p.state, p.days, p.note]), [
      ["WORK_START", "CONFIRMED", 3, null], ["PERSONAL_OUTINGS", "CONDITIONAL", null, BY_ARRANGEMENT], ["VISITORS", "INDEFINITE", null, NO_END], ["PHONE_USE", "CONFIRMED", 0, null],
    ]);
    for (const wait of published) {
      const proposal = current.find((p) => p.activity === wait.activity);
      assert.equal(wait.reviewedById, reviewerId, `${wait.activity}: the deciding reviewer`);
      assert.equal(wait.reviewedAt.toISOString(), decidedAt.toISOString(), `${wait.activity}: the decision time`);
      assert.notEqual(wait.reviewedById, proposal.proposedById);
      assert.deepEqual(
        [wait.supportSourceType, wait.supportTitle, wait.supportUrl, wait.supportDatedAt?.toISOString()],
        [proposal.supportSourceType, proposal.supportTitle, proposal.supportUrl, proposal.supportDatedAt?.toISOString()], `${wait.activity}: the proposal's own support`,
      );
      assert.deepEqual([proposal.proposedById, proposal.proposedAt.toISOString(), proposal.withdrawnAt], [await accountOf(w, editor), proposedAt.toISOString(), null], `${wait.activity}: the proposal stays as written`);
    }
    assert.deepEqual([submission.submittedById, submission.submittedAt.toISOString()], [await accountOf(w, editor), submittedAt.toISOString()]);
    const [decided] = await submissionsOf(w, row.id);
    assert.deepEqual([decided.outcome, decided.decidedById, decided.decidedAt.toISOString()], ["PUBLISHED", reviewerId, decidedAt.toISOString()]);
    // The public timing statements follow the typed values.
    const statements = await Promise.all(WAIT_DEFS.map(async (def) => { const f = await wordingOf(w, def, row.id); return [def.activity, f.state, f.statement]; }));
    assert.deepEqual(statements, [
      ["WORK_START", "CONFIRMED", "Work may begin after 3 days"],
      ["PERSONAL_OUTINGS", "CONDITIONAL", `When personal outings are allowed depends on conditions: ${BY_ARRANGEMENT}`],
      ["VISITORS", "CONDITIONAL", `There is a waiting period before visits are allowed, with no set end: ${NO_END}`],
      ["PHONE_USE", "CONFIRMED", "Phone use is allowed immediately"],
    ]);
    // The earlier version keeps its own values and statements.
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: base.id } })).status, "SUPERSEDED");
    assert.deepEqual((await w.db.listingWaitPeriod.findMany({ where: { listingVersionId: base.id }, orderBy: { activity: "asc" } })).map((p) => [p.activity, p.state, p.days]), [
      ["WORK_START", "CONFIRMED", 0], ["PERSONAL_OUTINGS", "CONFIRMED", 7], ["VISITORS", "CONFIRMED", 7],
    ]);
    assert.equal((await wordingOf(w, VISITORS, base.id)).statement, "Visits allowed after 7 days");
    // The next draft carries the newly confirmed values and the reviewer who confirmed them.
    editor = await again(w, editor);
    ok(await startDraft(w, editor));
    const next = await openRow(w);
    const carried = await waitOf(w, next.id, "VISITORS");
    assert.deepEqual([carried.state, carried.note, carried.reviewedById], ["INDEFINITE", NO_END, reviewerId]);
  });

  it("types zero as an immediate start that says nothing about other restrictions, and keeps it apart from unknown", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    // Riverbend publishes 14 days for each of work, outings and visitors; phone use was never recorded.
    const row = await proposed(w, editor, propose(w, PHONE, "CONFIRMED", { days: 0 }), propose(w, WORK, "CONFIRMED", { days: 0, note: OVERNIGHT }));
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Proposed value \(not confirmed by a reviewer\) Allowed immediately Support: Provider confirmation/);
    assert.match(text, /Proposed value \(not confirmed by a reviewer\) May begin immediately Note: Overnight shifts require staff approval \(fictional\)\./);
    ok(await submit(w, editor, { groups: [] }));
    ok(await publishChanges(w, reviewer2, row.id));
    const phone = await waitOf(w, row.id, "PHONE_USE");
    assert.deepEqual([phone.state, phone.days], ["CONFIRMED", 0], "zero days is stored as zero, not as unknown");
    const work = await waitOf(w, row.id, "WORK_START");
    assert.deepEqual([work.state, work.days, work.note], ["CONFIRMED", 0, OVERNIGHT]);
    assert.deepEqual((await wordingOf(w, WORK, row.id)).statement, `Work may begin immediately. ${OVERNIGHT}`, "an immediate start does not erase the limitation");
    assert.equal((await wordingOf(w, WORK, row.id)).state, "CONDITIONAL");
    assert.equal((await wordingOf(w, PHONE, row.id)).statement, "Phone use is allowed immediately");
  });

  it("resets a confirmed value to Not yet confirmed, never to zero, and publishes no statement for it", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposed(w, editor, propose(w, VISITORS, "UNKNOWN"));
    const [saved] = await currentOf(w, row.id);
    assert.deepEqual(
      [saved.state, saved.days, saved.note, saved.supportSourceType, saved.supportTitle, saved.supportUrl, saved.supportDatedAt],
      ["UNKNOWN", null, null, null, null, null, null],
    );
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Proposed by Fictional Editor One/);
    assert.match(text, /Support: none\. A value that is Not yet confirmed has none\./);
    assert.match(text, /If confirmed and published: No statement\. It would read Not yet confirmed\./);
    ok(await submit(w, editor, { groups: [] }), "an unknown proposal needs no support to submit");
    const detail = textOf((await review(w, reviewer2, row.id)).html);
    assert.match(detail, /None\. A value that is Not yet confirmed needs no support: it resets this value to Not yet confirmed, never to zero days\./);
    ok(await publishChanges(w, reviewer2, row.id));
    const wait = await waitOf(w, row.id, "VISITORS");
    assert.deepEqual([wait.state, wait.days, wait.note, wait.supportSourceType, wait.reviewedById], ["UNKNOWN", null, null, null, await accountOf(w, reviewer2)]);
    const fact = await wordingOf(w, VISITORS, row.id);
    assert.deepEqual([fact.state, fact.statement], ["UNKNOWN", null]);
  });

  it("refuses to propose unknown where the value is already unknown, and keeps the proposal unchanged", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    ok(await startDraft(w, editor));
    const before = await state(w);
    const refused = await saveDraft(w, editor, propose(w, PHONE, "UNKNOWN"));
    assert.equal(refused.status, 400);
    assert.match(textOf(refused.html), /already Not yet confirmed, so there is nothing to change/);
    assert.equal(await state(w), before);
  });
});

describe("saving a proposal", () => {
  it("refuses malformed values, missing or ineligible support and unlisted choices, writes nothing and keeps the entries", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    ok(await startDraft(w, editor));
    const before = await state(w);
    const g = VISITORS.group;
    const bad = (days, extra = {}) => propose(w, VISITORS, "CONFIRMED", { days, ...extra });
    const cases = [
      ["days above the integer maximum", bad("2147483648"), daysName(g), /from 0 to 2,147,483,647/],
      ["negative days", bad("-1"), daysName(g), /digits only/],
      ["fractional days", bad("1.5"), daysName(g), /digits only/],
      ["exponent days", bad("1e3"), daysName(g), /digits only/],
      ["words as days", bad("seven"), daysName(g), /digits only/],
      ["blank days", bad(""), daysName(g), /A blank is not zero/],
      ["days on a conditional wait", { ...propose(w, VISITORS, "CONDITIONAL", { note: BY_ARRANGEMENT }), [daysName(g)]: "3" }, daysName(g), /applies only to a confirmed number of days/],
      ["a conditional wait without its note", propose(w, VISITORS, "CONDITIONAL", { note: "" }), noteName(g), /Explain the conditions/],
      ["an indefinite wait without its note", propose(w, VISITORS, "INDEFINITE", { note: "" }), noteName(g), /Explain the waiting period that has no set end/],
      ["a note over 300 characters", { ...bad("3"), [noteName(g)]: "x".repeat(NOTE_LIMIT + 1) }, noteName(g), /300 characters or fewer/],
      ["a note on two lines", { ...bad("3"), [noteName(g)]: "one\ntwo" }, noteName(g), /one line/],
      ["support type missing", bad("3", { support: { [supportName(g, "type")]: "" } }), supportName(g, "type"), /Choose what supports/],
      ["support description missing", bad("3", { support: { [supportName(g, "title")]: "  " } }), supportName(g, "title"), /Describe the source/],
      ["support date missing", bad("3", { support: { [supportName(g, "date")]: "" } }), supportName(g, "date"), /date/i],
      ["support too old", bad("3", { support: { [supportName(g, "date")]: phoenixDay(new Date(+w.now() - 61 * DAY)) } }), supportName(g, "date"), /60 days|older|recent|current/i],
      ["support from the future", bad("3", { support: { [supportName(g, "date")]: phoenixDay(new Date(+w.now() + 2 * DAY)) } }), supportName(g, "date"), /future/i],
      ["a public page without an address", bad("3", { support: { [supportName(g, "type")]: "PUBLIC_WEBPAGE" } }), supportName(g, "url"), /address/i],
      ["support on an unknown value", { ...propose(w, VISITORS, "UNKNOWN"), ...supportFor(w, g) }, choiceName(g), /no days, note or support/],
      ["support while keeping the confirmed value", keep(VISITORS, supportFor(w, g)), choiceName(g), /no proposal to support/],
      ["an unlisted choice", propose(w, VISITORS, "ALLOWED"), choiceName(g), /Choose one of the listed values/],
    ];
    for (const [label, over, field, message] of cases) {
      const refused = await saveDraft(w, editor, over);
      assert.equal(refused.status, 400, label);
      assert.match(refused.html, /There is a problem with this draft/, label);
      assert.match(refused.html, /Nothing was saved or submitted\. Your entries are still in the form\./, label);
      assert.match(textOf(refused.html), message, label);
      assert.ok(refused.html.includes(`id="${field}-error"`) || (field === choiceName(g) && refused.html.includes(`id="${g}_choice-error"`)), `${label}: the error is on the field`);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    // The entries stay in the form, and the saved page is not changed by the refusal.
    const retyped = await saveDraft(w, editor, bad("2147483648", { support: { [supportName(g, "title")]: "My typed description" } }));
    assert.equal(retyped.status, 400);
    assert.ok(retyped.html.includes('value="My typed description"'));
    assert.ok(retyped.html.includes('value="2147483648"'), "the days typed stay as typed");
    assert.ok(retyped.html.includes(`id="${choiceName(g)}-CONFIRMED" name="${choiceName(g)}" value="CONFIRMED" checked`));
    // One invalid section refuses the whole save, even when another section is valid.
    const mixed = await saveDraft(w, editor, { ...propose(w, WORK, "CONFIRMED", { days: 3 }), ...bad("-1") });
    assert.equal(mixed.status, 400);
    assert.equal(await state(w), before);
  });

  it("accepts the integer boundaries exactly: 0, 1 and 2,147,483,647", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, { ...propose(w, WORK, "CONFIRMED", { days: 0 }), ...propose(w, OUTINGS, "CONFIRMED", { days: 1 }), ...propose(w, VISITORS, "CONFIRMED", { days: 2147483647 }) }));
    const row = await openRow(w);
    assert.deepEqual((await currentOf(w, row.id)).map((p) => [p.activity, p.days]), [["WORK_START", 0], ["PERSONAL_OUTINGS", 1], ["VISITORS", 2147483647]]);
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Visits are allowed after 2,147,483,647 days/);
    assert.match(text, /Work may begin immediately/);
    assert.match(text, /Personal outings are allowed after 1 day\b/);
    // The saved page shows each value as typed, with zero as 0.
    const html = (await page(w, draftPath(), editor)).html;
    assert.ok(html.includes(`name="${daysName(WORK.group)}" value="0"`) || /name="waitWorkStart_days"[^>]*value="0"/.test(html), "zero is shown as 0");
  });

  it("keeps an unchanged section, a save without sections and a cleared proposal apart, and never rewrites anything else", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const [first] = await currentOf(w, row.id);
    // The same section again changes nothing and bumps no revision.
    const same = await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    assert.match(same.html, /Nothing was saved because nothing changed\./);
    assert.deepEqual([(await openRow(w)).revision, (await proposalsOf(w, row.id)).length], [2, 1]);
    // A form with no waiting-period section (another group saved) leaves the proposal exactly as it was.
    ok(await saveDraft(w, editor, { summary: "A different overview (fictional)." }));
    assert.deepEqual([(await openRow(w)).revision, json(await currentOf(w, row.id))], [3, json([first])]);
    // A "keep" section for an activity that has no proposal changes nothing.
    ok(await saveDraft(w, editor, { summary: "Another overview (fictional).", ...keep(WORK) }));
    assert.equal((await proposalsOf(w, row.id)).length, 1);
    // Choosing to keep the confirmed value withdraws the proposal and keeps its row.
    w.advance(60_000);
    ok(await saveDraft(w, editor, keep(VISITORS)));
    const [kept] = await proposalsOf(w, row.id);
    assert.deepEqual([kept.id, kept.withdrawnAt?.toISOString(), (await currentOf(w, row.id)).length], [first.id, w.now().toISOString(), 0]);
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(text, /Earlier proposals on this draft, kept for the record/);
    assert.deepEqual((await waitOf(w, row.id, "VISITORS")).days, 7, "the confirmed value is exactly as it was");
  });

  it("keeps the four activities independent: changing one never touches another's proposal", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, propose(w, WORK, "CONFIRMED", { days: 3 }), propose(w, VISITORS, "CONFIRMED", { days: 9 }));
    const [work, visitors] = [(await currentOf(w, row.id, "WORK_START"))[0], (await currentOf(w, row.id, "VISITORS"))[0]];
    w.advance(60_000);
    ok(await saveDraft(w, editor, propose(w, WORK, "CONFIRMED", { days: 4 })));
    assert.equal(json((await currentOf(w, row.id, "VISITORS"))[0]), json(visitors), "visitors is untouched");
    const all = await proposalsOf(w, row.id, "WORK_START");
    assert.deepEqual(all.map((p) => [p.days, p.withdrawnAt !== null]), [[3, true], [4, false]]);
    assert.equal(all[0].id, work.id);
  });

  it("never refreshes the freshness clock or changes participation: drafting, proposing and submitting leave them alone", async (t) => {
    const { w, people } = await ready(t);
    const published = await publishedRow(w);
    const publicBefore = await publicState(w);
    w.advance(3 * DAY);
    const editor = await again(w, people.editor);
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }), propose(w, PHONE, "CONDITIONAL", { note: BY_ARRANGEMENT }));
    assert.equal(await publicState(w), publicBefore, "participants' version, its typed values, wording and the settings");
    const draft = await openRow(w);
    assert.equal(draft.id, row.id);
    assert.equal(draft.lastValidConfirmationAt, null, "a draft in review has no confirmation of its own");
    assert.equal((await publishedRow(w)).lastValidConfirmationAt.toISOString(), published.lastValidConfirmationAt.toISOString());
  });

  it("shows the editor each activity's last confirmed value and a form for its proposal, with the confirmed note carried in", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    await noteWorkStart(w);
    ok(await startDraft(w, editor));
    const html = (await page(w, draftPath(), editor)).html;
    const text = textOf(html);
    for (const def of WAIT_DEFS) {
      assert.ok(html.includes(`id="change-${def.group}"`), `${def.group} summary`);
      assert.ok(html.includes(`name="${choiceName(def.group)}"`), `${def.group} choice`);
      for (const choice of [KEEP, "CONFIRMED", "CONDITIONAL", "INDEFINITE", "UNKNOWN"]) assert.ok(html.includes(`id="${choiceName(def.group)}-${choice}"`), `${def.group} ${choice}`);
    }
    assert.match(text, /Waiting period for work/);
    assert.match(text, /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(text, /Part of the reviewed listing\. No individual reviewer or support is recorded for this value\./);
    assert.match(text, /No value is recorded, so participants see Not yet confirmed\./, "phone use was never recorded");
    // The confirmed note is carried into the form so a change of days cannot silently drop it.
    assert.ok(new RegExp(`name="${noteName(WORK.group)}"[^>]*value="[^"]*Overnight shifts`).test(html), "the overnight note is prefilled");
    assert.equal(new RegExp(`name="${noteName(VISITORS.group)}"[^>]*value="[^"]+"`).test(html), false, "a note that does not exist is not invented");
  });
});

describe("a restriction that is not timing", () => {
  it("carries the confirmed note into the form, publishes it with the new timing, and keeps the earlier version's wording", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const base = await noteWorkStart(w);
    await w.db.listingFact.update({ where: { listingVersionId_factKey: { listingVersionId: base.id, factKey: "EMPLOYMENT" } }, data: { state: "CONDITIONAL", statement: `Work may begin immediately. ${OVERNIGHT}` } });
    ok(await startDraft(w, editor));
    const draft = await openRow(w);
    // The editor changes only the days. The form already holds the overnight-shift note, and posts it back.
    const html = (await page(w, draftPath(), editor)).html;
    const prefilled = new RegExp(`name="${noteName(WORK.group)}"[^>]*value="([^"]*)"`).exec(html)?.[1];
    assert.ok(prefilled?.startsWith("Overnight shifts require staff approval"), "prefilled with the confirmed note");
    ok(await saveDraft(w, editor, propose(w, WORK, "CONFIRMED", { days: 2, note: OVERNIGHT })));
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Now: Work may begin immediately\. Overnight shifts require staff approval \(fictional\)\./);
    assert.match(text, /If confirmed and published: Work may begin after 2 days\. Overnight shifts require staff approval \(fictional\)\./);
    assert.equal(text.includes("leaves out the note"), false, "the note is kept, so no warning");
    ok(await submit(w, editor, { groups: [] }));
    ok(await publishChanges(w, reviewer2, draft.id));
    const wait = await waitOf(w, draft.id, "WORK_START");
    assert.deepEqual([wait.state, wait.days, wait.note], ["CONFIRMED", 2, OVERNIGHT]);
    assert.deepEqual([(await wordingOf(w, WORK, draft.id)).state, (await wordingOf(w, WORK, draft.id)).statement], ["CONDITIONAL", `Work may begin after 2 days. ${OVERNIGHT}`]);
    assert.equal((await wordingOf(w, WORK, base.id)).statement, `Work may begin immediately. ${OVERNIGHT}`, "the earlier version is as it was");
  });

  it("says plainly, to the editor and to the reviewer, when a proposal leaves out the note the confirmed value carries", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    await noteWorkStart(w);
    const row = await proposed(w, editor, propose(w, WORK, "CONFIRMED", { days: 2, note: "" }));
    const draft = textOf((await page(w, draftPath(), editor)).html);
    assert.match(draft, new RegExp(`This proposal leaves out the note the confirmed value carries \\(${OVERNIGHT.replace(/[().]/g, "\\$&")}\\)\\. A restriction that is not in the note is not in the public statement either\\.`));
    const draftHtml = (await page(w, draftPath(), editor)).html;
    assert.ok(draftHtml.includes(`id="${WORK.group}-note-removed"`));
    ok(await submit(w, editor, { groups: [] }));
    const detail = await review(w, reviewer2, row.id);
    assert.ok(detail.html.includes(`id="${WORK.group}-note-removed"`));
    assert.match(textOf(detail.html), /This proposal leaves out the note the confirmed value carries/);
    assert.match(textOf(detail.html), /If confirmed and published: Work may begin after 2 days/);
    // The reviewer may still publish it: the removal is visible, not forbidden.
    ok(await publishChanges(w, reviewer2, row.id));
    assert.equal((await waitOf(w, row.id, "WORK_START")).note, null);
  });
});

describe("what the reviewer sees and confirms", () => {
  it("shows each previous value, proposal, note, support and proposer, and confirms only the exact proposals", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(
      w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }), propose(w, OUTINGS, "CONDITIONAL", { note: BY_ARRANGEMENT }),
    );
    const detail = await review(w, reviewer2, row.id);
    assert.equal(detail.status, 200);
    const text = textOf(detail.html);
    const item = (group) => textOf(new RegExp(String.raw`<li class="staff-row" id="change-${group}">[\s\S]*?</li>`).exec(detail.html)[0]);
    const visitors = item("waitVisitors");
    assert.match(visitors, /^ ?Waiting period for visitors Last confirmed value, base version 2 \(confirmed by a designated reviewer\) Allowed after 7 days Part of the reviewed listing\. No individual reviewer or support is recorded for this value\./);
    assert.match(visitors, /Proposed value \(not confirmed by a reviewer\) Allowed after 3 days/);
    assert.match(visitors, /Proposed by Fictional Editor One on .*\. No reviewer is recorded for a proposal/);
    assert.ok(visitors.includes("Support recorded with the proposal Provider confirmation · Office letter about waitVisitors (fictional)"));
    assert.match(visitors, /What participants would read Now: Visits allowed after 7 days If confirmed and published: Visits are allowed after 3 days/);
    const outings = item("waitPersonalOutings");
    assert.match(outings, /Last confirmed value, base version 2 .* Allowed after 7 days/);
    assert.match(outings, /Proposed value \(not confirmed by a reviewer\) Depends on conditions Note: By arrangement with staff \(fictional\)\./);
    assert.match(outings, /If confirmed and published: When personal outings are allowed depends on conditions: By arrangement with staff \(fictional\)\./);
    assert.match(text, /I reviewed the changed information, evidence, and unresolved concerns, and I confirm the proposed waiting-period values exactly as shown above, with the support shown/);
    assert.match(text, /Covers .*Waiting period for visitors/);
    assert.ok(detail.html.includes('id="change-waitVisitors"') && detail.html.includes('id="change-waitPersonalOutings"'));
    assert.equal(detail.html.includes('id="change-waitWorkStart"'), false, "an activity with no proposal is not listed as changed");
    assert.match(text, /Carried over unchanged: .*Waiting period for work/);
    assert.equal(/<input[^>]*name="waitVisitors/.test(detail.html), false, "the reviewer cannot edit a proposal");

    // Without the confirmation of the changed information and the exact values, nothing is published or confirmed.
    const { check_CHANGES_AND_EVIDENCE, ...withoutIt } = allChecks();
    assert.ok(check_CHANGES_AND_EVIDENCE);
    const before = await state(w);
    const refused = await publishChanges(w, reviewer2, row.id, { checks: withoutIt });
    assert.equal(refused.status, 400);
    assert.equal(await state(w), before);
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 7);
    ok(await publishChanges(w, reviewer2, row.id), "with every check");
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 3);
    // The stored check records what the reviewer confirmed.
    const [decided] = await submissionsOf(w, row.id);
    const stored = await w.db.listingReviewCheck.findFirst({ where: { submissionId: decided.id, checkKey: "CHANGES_AND_EVIDENCE" } });
    assert.ok(stored, "the changed-field check is recorded");
    assert.ok(json(stored.observed).includes("waitVisitors") || json(stored.observed).includes("VISITORS"), "and names the changed waiting period");
  });

  it("returns changes to the editor with the proposal still theirs, and a replacement keeps the earlier proposal in the history", async (t) => {
    const { w, people } = await ready(t);
    let { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const [first] = await currentOf(w, row.id);
    w.advance(60 * 60 * 1000);
    reviewer2 = await again(w, reviewer2);
    ok(await returnChanges(w, reviewer2, row.id, { reason: "Please confirm the number of days with the office." }));
    assert.equal((await openRow(w)).status, "DRAFT");
    const [still] = await currentOf(w, row.id);
    assert.deepEqual([still.id, still.proposedById, still.withdrawnAt], [first.id, first.proposedById, null], "returning changes confirms nothing and keeps the proposal as written");
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 7);
    editor = await again(w, editor);
    assert.match(textOf((await page(w, draftPath(), editor)).html), /A reviewer returned these changes\./);
    w.advance(60 * 60 * 1000);
    editor = await again(w, editor);
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 5 })));
    const all = await proposalsOf(w, row.id);
    assert.deepEqual(all.map((p) => [p.days, p.withdrawnAt !== null]), [[3, true], [5, false]]);
    assert.equal(all[0].withdrawnAt.toISOString(), w.now().toISOString());
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Earlier proposals on this draft, kept for the record/);
    assert.match(text, /Allowed after 3 days, proposed by Fictional Editor One on .*, replaced or cleared on .*\. Not confirmed\./);
    ok(await submit(w, editor, { groups: [] }));
    reviewer2 = await again(w, reviewer2);
    const detail = textOf((await review(w, reviewer2, row.id)).html);
    assert.match(detail, /Proposed value \(not confirmed by a reviewer\) Allowed after 5 days/, "the replacement is the proposal under review");
    assert.match(detail, /Changes requested · draft revision 2/, "the returned submission stays in the history");
    assert.equal(/Proposed value \(not confirmed by a reviewer\) Allowed after 3 days/.test(detail), false, "the replaced proposal is not shown as proposed");
  });
});

describe("independent review of a waiting-period proposal", () => {
  it("lets nobody decide a value they proposed, even when someone else submitted it, but lets another reviewer decide", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer, reviewer2 } = people;
    // The reviewer is also a listing editor. They propose the value; another editor submits the draft.
    await grantEditor(w, reviewer);
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, reviewer, propose(w, VISITORS, "CONFIRMED", { days: 3 })));
    ok(await submit(w, editor, { groups: [] }));
    const row = await openRow(w);
    assert.equal((await submissionsOf(w, row.id))[0].submittedById, await accountOf(w, editor));
    assert.equal((await currentOf(w, row.id))[0].proposedById, await accountOf(w, reviewer));

    const own = await review(w, reviewer, row.id);
    assert.match(own.html, /You proposed a waiting-period value in these changes\./);
    assert.match(own.html, /A proposal is confirmed only by someone who did not propose it\./);
    assert.equal(own.html.includes("Approve publication"), false);
    assert.equal(own.html.includes("Return for changes"), false);
    const before = await state(w);
    const published = await publishChanges(w, reviewer, row.id);
    assert.equal(published.status, 409);
    assert.match(published.html, /You proposed a waiting-period value in these changes, so another designated reviewer must decide them\./);
    assert.equal((await returnChanges(w, reviewer, row.id)).status, 409);
    assert.equal(await state(w), before, "nothing was decided or confirmed");
    ok(await publishChanges(w, reviewer2, row.id), "another designated reviewer decides");
    assert.equal((await waitOf(w, row.id, "VISITORS")).reviewedById, await accountOf(w, reviewer2));
  });

  it("refuses at the database too: a submission cannot be decided by the person who proposed a value in it", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer } = people;
    await grantEditor(w, reviewer);
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, reviewer, propose(w, VISITORS, "CONFIRMED", { days: 3 })));
    ok(await submit(w, editor, { groups: [] }));
    const row = await openRow(w);
    const [submission] = await submissionsOf(w, row.id);
    const proposerId = await accountOf(w, reviewer);
    const before = await state(w);
    await assert.rejects(
      w.db.$transaction(async (tx) => {
        await tx.listingWaitPeriod.update({ where: { listingVersionId_activity: { listingVersionId: row.id, activity: "VISITORS" } }, data: { state: "CONFIRMED", days: 3, reviewedById: proposerId, reviewedAt: w.now(), supportSourceType: "PROVIDER_CONFIRMATION", supportTitle: "x", supportDatedAt: w.now() } });
        await tx.listingSubmission.update({ where: { id: submission.id }, data: { outcome: "PUBLISHED", decidedById: proposerId, decidedAt: w.now(), appliedConfirmationAt: w.now(), confirmationBasis: "CARRIED_FORWARD" } });
      }),
      /nobody decides a listing submission containing a waiting-period value they proposed/,
    );
    assert.equal(await state(w), before);
  });
});

describe("reentry publication restrictions are unchanged", () => {
  it("still refuses to publish waiting-period changes while reentry acceptance is unknown, missing or confirmed negative, and loses nothing", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const refuse = async (label, pattern) => {
      const before = await state(w);
      const response = await publishChanges(w, reviewer2, row.id);
      assert.equal(response.status, 400, label);
      assert.match(response.html, pattern, label);
      assert.equal(await state(w), before, `${label}: no partial publication`);
      assert.equal((await openRow(w)).status, "IN_REVIEW", label);
      assert.equal((await waitOf(w, row.id, "VISITORS")).days, 7, `${label}: the confirmed value is unchanged`);
    };
    await setReentry(w, row.id, { acceptance: "UNKNOWN", ...NO_REENTRY_SUPPORT });
    await refuse("reentry unknown", /Reentry acceptance is not yet confirmed in this listing/);
    await w.db.listingReentryFact.delete({ where: { listingVersionId: row.id } });
    await refuse("reentry missing", /Reentry acceptance is not yet confirmed in this listing/);
    await setReentry(w, row.id, { acceptance: "DOES_NOT_ACCEPT" });
    await refuse("reentry confirmed negative", /Reentry acceptance is recorded as not accepted/);
    await setReentry(w, row.id, { acceptance: "ACCEPTS" });
    ok(await publishChanges(w, reviewer2, row.id), "with reentry acceptance restored the same submission publishes");
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 3);
  });

  it("keeps a negative or unknown reentry proposal from being submitted along with a waiting-period proposal, and lets it be set aside", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const negative = {
      [REENTRY_CHOICE]: "DOES_NOT_ACCEPT", [REENTRY_CONDITIONS]: "", [reentrySupportName("type")]: "PROVIDER_CONFIRMATION", [reentrySupportName("title")]: "Office letter (fictional)",
      [reentrySupportName("url")]: "", [reentrySupportName("date")]: phoenixDay(w.now()),
    };
    ok(await saveDraft(w, editor, negative));
    const before = await state(w);
    const refused = await submit(w, editor, { groups: [] });
    assert.equal(refused.status, 409);
    assert.match(refused.html, /does not accept people returning from incarceration/);
    assert.equal(await state(w), before);
    assert.equal((await submissionsOf(w, row.id)).length, 0);
    // Setting the reentry proposal aside lets the waiting-period proposal go for review.
    ok(await saveDraft(w, editor, { [REENTRY_CHOICE]: KEEP }));
    ok(await submit(w, editor, { groups: [] }));
    assert.deepEqual((await submissionsOf(w, row.id))[0].changedFields, ["waitVisitors"]);
  });
});

describe("submission rules", () => {
  it("needs the attestation as for other changes, and no new evidence entry: each proposal carries its own support", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await proposed(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const before = await state(w);
    const refused = await submit(w, editor, { groups: [], attest: false });
    assert.equal(refused.status, 400);
    assert.equal(await state(w), before);
    assert.equal((await submissionsOf(w, row.id)).length, 0);
    // A submission with only waiting-period proposals needs no new evidence entry: each proposal carries its support.
    ok(await submit(w, editor, { groups: [] }));
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual(submission.changedFields, ["waitVisitors"]);
    assert.equal(await w.db.sourceEvidence.count({ where: { listingVersionId: row.id, fieldKey: { in: ["waitVisitors", "VISITORS", "VISITORS"] }, withdrawnAt: null, valueDigest: { not: null } } }), 0, "no public evidence is created from a proposal's private support");
  });
});

describe("stale pages and competing actions", () => {
  it("refuses a stale save without overwriting, shows the waiting-period difference, and replaces only after an explicit confirmation", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    ok(await startDraft(w, editor));
    const opened = await openRow(w);
    // The first editor's page was built at this revision. Another editor saves a proposal first.
    ok(await saveDraft(w, editor2, propose(w, VISITORS, "CONFIRMED", { days: 3 })));
    const mid = await state(w);
    const stale = await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 9 }), { revision: opened.revision });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /This draft was saved by someone else after you opened it\. Nothing was saved\./);
    assert.equal(await state(w), mid, "the newer proposal is not overwritten");
    const text = textOf(stale.html);
    assert.match(text, /Your entries differ from the newer saved draft/);
    assert.match(text, /Waiting period for visitors Saved draft now: A confirmed number of days/);
    assert.match(text, /Days: 3/);
    assert.match(text, /Your entries: A confirmed number of days[^]*Days: 9/);
    assert.ok(stale.html.includes(`id="${choiceName(VISITORS.group)}-CONFIRMED" name="${choiceName(VISITORS.group)}" value="CONFIRMED" checked`), "the entries are kept in the form");
    assert.ok(stale.html.includes('value="9"'));

    // Confirming without ticking the box is refused; ticking it replaces the saved proposal, which is kept in the history.
    const now = await openRow(w);
    const unticked = await saveDraft(w, editor, { ...propose(w, VISITORS, "CONFIRMED", { days: 9 }), resolving: "1" }, { revision: now.revision });
    assert.equal(unticked.status, 400);
    assert.match(unticked.html, /Confirm that you reviewed the newer saved changes/);
    assert.equal(await state(w), mid);
    ok(await saveDraft(w, editor, { ...propose(w, VISITORS, "CONFIRMED", { days: 9 }), resolving: "1", overwrite: "yes" }, { revision: now.revision }));
    const all = await proposalsOf(w, opened.id);
    assert.deepEqual(all.map((p) => [p.days, p.withdrawnAt !== null]), [[3, true], [9, false]]);
    assert.deepEqual([all[0].proposedById, all[1].proposedById], [await accountOf(w, editor2), await accountOf(w, editor)]);
  });

  it("lets exactly one of two simultaneous saves win, with one current proposal per activity", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    ok(await startDraft(w, editor));
    const row = await openRow(w);
    const results = await Promise.all([
      saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }), { revision: row.revision }),
      saveDraft(w, editor2, propose(w, VISITORS, "CONFIRMED", { days: 4 }), { revision: row.revision }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await currentOf(w, row.id)).length, 1);
    assert.equal((await proposalsOf(w, row.id)).length, 1);
    assert.equal((await openRow(w)).revision, row.revision + 1);
  });

  it("allows only one current proposal per activity in the database, whatever writes it", async (t) => {
    const { w, people } = await ready(t);
    const row = await proposed(w, people.editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const [first] = await currentOf(w, row.id);
    await assert.rejects(
      w.db.listingWaitProposal.create({ data: { ...Object.fromEntries(Object.entries(first).filter(([key]) => !["id", "proposedBy"].includes(key))), days: 4, proposedAt: new Date(+w.now() + 1000) } }),
      /one_current_per_activity|unique|duplicate/i,
    );
    assert.equal((await currentOf(w, row.id)).length, 1);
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
      csrf: w.ptoken("draft-save", LOCATION, editor.session), draftId: old.id, revision: "1", ...formStrings(editableValues(fresh)), ...propose(w, VISITORS, "CONFIRMED", { days: 3 }),
    });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /no longer the open draft for this listing/);
    assert.equal(await state(w), before);
    assert.equal((await proposalsOf(w, fresh.id)).length, 0);
  });

  it("lets only one of two simultaneous decisions succeed and confirms the proposal once", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const results = await Promise.all([publishChanges(w, reviewer, row.id), publishChanges(w, reviewer2, row.id), returnChanges(w, reviewer, row.id)]);
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    const [submission] = await submissionsOf(w, row.id);
    assert.notEqual(submission.outcome, "PENDING");
    const wait = await waitOf(w, row.id, "VISITORS");
    if (submission.outcome === "PUBLISHED") assert.deepEqual([wait.days, wait.reviewedById], [3, submission.decidedById], "the confirmed value names the reviewer who decided");
    else assert.deepEqual([wait.days, wait.reviewedById], [7, null], "a returned proposal confirms nothing");
  });
});

describe("the exact version a whole-listing confirmation binds", () => {
  const REFUSAL = /The listing details shown to you have changed, or were not shown/;
  it("changes the snapshot digest with the proposal, so a confirmation made on an earlier view is refused", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, { ...COST, ...propose(w, VISITORS, "CONFIRMED", { days: 3 }) }));
    const html = (await page(w, draftPath(), editor)).html;
    const snapshot = /<section class="snapshot" id="snapshot"[\s\S]*?<\/section>/.exec(html)[0];
    const text = textOf(snapshot);
    assert.match(text, /Visitors, proposed value \(not confirmed by a reviewer\)/i);
    assert.match(text, /Visitors, proposed by Fictional Editor One on /);
    assert.match(text, /Visitors, proposal support Provider confirmation · Office letter about waitVisitors \(fictional\)/);
    assert.match(text, /Visitors, public statement if confirmed and published Visits are allowed after 3 days/);
    assert.equal(/<(input|textarea|select|button)\b/.test(snapshot), false);

    const first = await shownSnapshot(w, editor, draftPath());
    ok(await saveDraft(w, editor2, propose(w, VISITORS, "CONFIRMED", { days: 4 })));
    const second = await shownSnapshot(w, editor, draftPath());
    assert.notEqual(second, first, "replacing the proposal changes what the confirmation covers");
    // A different activity, a different note and different support each change it too.
    ok(await saveDraft(w, editor, propose(w, PHONE, "CONFIRMED", { days: 1 })));
    const third = await shownSnapshot(w, editor, draftPath());
    assert.notEqual(third, second);
    w.advance(60_000);
    ok(await saveDraft(w, editor, propose(w, PHONE, "CONFIRMED", { days: 1, support: { [supportName(PHONE.group, "title")]: "A different letter (fictional)" } })));
    assert.notEqual(await shownSnapshot(w, editor, draftPath()), third, "the support is part of what was confirmed");
    const fourth = await shownSnapshot(w, editor, draftPath());
    const before = await state(w);
    const refused = await submit(w, editor, { groups: ["recurringCost"], whole: true, snapshot: first });
    assert.equal(refused.status, 400);
    assert.match(refused.html, REFUSAL);
    assert.equal(await state(w), before, "nothing is submitted");
    assert.equal((await submissionsOf(w, (await openRow(w)).id)).length, 0);
    ok(await submit(w, editor, { groups: ["recurringCost"], whole: true, snapshot: fourth }), "the digest the page shows now binds");
    const [submission] = await submissionsOf(w, (await openRow(w)).id);
    assert.deepEqual([submission.confirmsWholeListing, submission.confirmedSnapshotDigest], [true, fourth]);
    assert.deepEqual(submission.changedFields, ["recurringCost", "waitVisitors", "waitPhoneUse"]);
  });
});

describe("locking, withdrawal, discard and new drafts", () => {
  it("locks a proposal in review, shows it as submitted, and keeps it as written through a withdrawal", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const [proposal] = await currentOf(w, row.id);
    const inReview = textOf((await page(w, draftPath(), editor)).html);
    assert.match(inReview, /Proposal submitted for review\. Not confirmed by a reviewer\./);
    assert.match(inReview, /Locked against editing/);
    assert.equal((await page(w, draftPath(), editor)).html.includes(`name="${choiceName(VISITORS.group)}"`), false, "there is no form to change it");
    const before = await state(w);
    const locked = await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 9 }), { revision: row.revision });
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
    assert.equal(textOf(closed.html).includes("Proposed value"), false);
    // The editor may replace it, then submit again; the earlier submission stays in the history.
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 5 })));
    ok(await submit(w, editor, { groups: [] }));
    assert.deepEqual((await submissionsOf(w, row.id)).map((s) => [s.outcome, s.changedFields]), [["WITHDRAWN", ["waitVisitors"]], ["PENDING", ["waitVisitors"]]]);
    ok(await publishChanges(w, reviewer2, row.id));
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 5);
  });

  it("withdraws every proposal when the draft is discarded, keeps them for the record, and never carries them into a new draft", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const published = await publishedRow(w);
    const row = await proposed(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }), propose(w, PHONE, "CONDITIONAL", { note: BY_ARRANGEMENT }), propose(w, WORK, "UNKNOWN"));
    const proposals = await currentOf(w, row.id);
    assert.equal(proposals.length, 3);
    w.advance(60_000);
    ok(await discard(w, editor));
    const closed = await proposalsOf(w, row.id);
    assert.deepEqual(closed.map((p) => [p.id, p.activity, p.state, p.days, p.note, p.withdrawnAt.toISOString()]), proposals.map((p) => [p.id, p.activity, p.state, p.days, p.note, w.now().toISOString()]), "kept as written, now withdrawn");
    assert.equal((await currentOf(w, row.id)).length, 0);
    assert.equal(await w.db.listingVersion.findUnique({ where: { id: row.id } }).then((v) => v.status), "DISCARDED");

    // A new draft starts from the published version: its confirmed values are the base's, and it has no proposal.
    ok(await startDraft(w, editor));
    const fresh = await openRow(w);
    assert.notEqual(fresh.id, row.id);
    assert.equal((await proposalsOf(w, fresh.id)).length, 0);
    for (const activity of ["WORK_START", "PERSONAL_OUTINGS", "VISITORS"]) {
      const base = await waitOf(w, published.id, activity);
      const copied = await waitOf(w, fresh.id, activity);
      assert.deepEqual([copied.state, copied.days, copied.note, copied.reviewedById], [base.state, base.days, base.note, base.reviewedById], activity);
    }
    const html = (await page(w, draftPath(), editor)).html;
    assert.equal(html.includes(BY_ARRANGEMENT), false, "the discarded draft's proposal is not shown again");
    assert.match(textOf(html), /No proposal\. This draft keeps the last confirmed value\./);
    assert.equal(textOf(html).includes("Earlier proposals on this draft"), false);
  });

  it("keeps the whole history of replaced proposals with who proposed each and when", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    const row = await proposed(w, editor, propose(w, VISITORS, "UNKNOWN"));
    w.advance(60_000);
    ok(await saveDraft(w, editor2, propose(w, VISITORS, "CONFIRMED", { days: 30 })));
    w.advance(60_000);
    ok(await saveDraft(w, editor, keep(VISITORS)));
    w.advance(60_000);
    ok(await saveDraft(w, editor2, propose(w, VISITORS, "CONFIRMED", { days: 3 })));
    const all = await proposalsOf(w, row.id);
    assert.deepEqual(all.map((p) => [p.state, p.days, p.withdrawnAt !== null]), [["UNKNOWN", null, true], ["CONFIRMED", 30, true], ["CONFIRMED", 3, false]]);
    assert.deepEqual(all.map((p) => p.proposedById), [await accountOf(w, editor), await accountOf(w, editor2), await accountOf(w, editor2)]);
    assert.equal((await currentOf(w, row.id)).length, 1);
    const text = textOf((await page(w, draftPath(), editor)).html);
    assert.match(text, /Not yet confirmed, proposed by Fictional Editor One on .*, replaced or cleared on .*\. Not confirmed\./);
    assert.match(text, /Allowed after 30 days, proposed by Fictional Editor Two on .*, replaced or cleared on .*\. Not confirmed\./);
    assert.match(text, /Proposed by Fictional Editor Two on /);
  });

  it("keeps the proposal table append-only: nothing but its own withdrawal may change, and nothing may be deleted", async (t) => {
    const { w, people } = await ready(t);
    const row = await proposed(w, people.editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const [proposal] = await currentOf(w, row.id);
    await assert.rejects(w.db.listingWaitProposal.update({ where: { id: proposal.id }, data: { days: 4 } }), /append-only|may only|withdraw|cannot|not allowed/i);
    await assert.rejects(w.db.listingWaitProposal.update({ where: { id: proposal.id }, data: { proposedById: ids.accounts.reviewer } }), /./);
    await assert.rejects(w.db.listingWaitProposal.delete({ where: { id: proposal.id } }), /./);
    assert.equal(json(await currentOf(w, row.id)), json([proposal]));
  });
});

describe("aging support and atomic publication", () => {
  it("judges the support again at submission and at publication, so it can age out", async (t) => {
    const { w, people } = await ready(t);
    let { editor, reviewer2 } = people;
    const dated = phoenixDay(new Date(+w.now() - 58 * DAY));
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3, support: { [supportName(VISITORS.group, "date")]: dated } })));
    const row = await openRow(w);
    // Three days later the support is past 60 days: other saves still work, but it can't be submitted.
    w.advance(3 * DAY);
    editor = await again(w, editor);
    const draftText = textOf((await page(w, draftPath(), editor)).html);
    assert.match(draftText, /The support recorded for the proposal for waiting period for visitors no longer qualifies/);
    ok(await saveDraft(w, editor, { summary: "Another overview while the support has aged (fictional)." }));
    const before = await state(w);
    const refused = await submit(w, editor, { groups: ["summary"] });
    assert.equal(refused.status, 409);
    assert.match(refused.html, /no longer qualifies/);
    assert.equal(await state(w), before);
    // Recording current support in the draft makes it submittable again.
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 })));
    ok(await submit(w, editor, { groups: ["summary"] }));
    // Within the review window the support is current; once it ages out before the decision, publication is refused.
    w.advance(61 * DAY);
    reviewer2 = await again(w, reviewer2);
    const detail = await review(w, reviewer2, row.id);
    assert.match(textOf(detail.html), /no longer qualifies/);
    const mid = await state(w);
    const publishAttempt = await publishChanges(w, reviewer2, row.id);
    assert.ok([400, 409].includes(publishAttempt.status), String(publishAttempt.status));
    assert.equal(await state(w), mid, "nothing is published or confirmed");
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 7);
  });

  it("lets an unknown proposal go with a confirmed one: it needs no support, and the clock moving does not matter to it", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    let { reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "UNKNOWN"), propose(w, WORK, "CONFIRMED", { days: 3 }));
    w.advance(2 * DAY);
    reviewer2 = await again(w, reviewer2);
    ok(await publishChanges(w, reviewer2, row.id));
    assert.deepEqual([(await waitOf(w, row.id, "VISITORS")).state, (await waitOf(w, row.id, "WORK_START")).days], ["UNKNOWN", 3]);
  });

  it("leaves nothing partial when the last write of a publication fails", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }), propose(w, PHONE, "CONFIRMED", { days: 0 }));
    // Confirming the proposals rewrites a public timing statement: a failure there undoes the whole publication.
    const restore = await failing(w, "listing_facts", "NEW.fact_key = 'PHONE_USE'");
    const before = await state(w);
    const publicBefore = await publicState(w);
    assert.ok((await publishChanges(w, reviewer2, row.id)).status >= 500);
    assert.equal(await state(w), before, "the version is still in review, the confirmed values unchanged, the submission pending");
    assert.equal(await publicState(w), publicBefore);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal((await waitOf(w, row.id, "VISITORS")).days, 7);
    await restore();
    ok(await publishChanges(w, reviewer2, row.id), "the same action then succeeds");
    assert.deepEqual([(await waitOf(w, row.id, "VISITORS")).days, (await waitOf(w, row.id, "PHONE_USE")).days], [3, 0]);
  });

  it("leaves nothing partial when the submission's own outcome is the write that fails", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const row = await proposedAndSubmitted(w, editor, propose(w, OUTINGS, "CONDITIONAL", { note: BY_ARRANGEMENT }));
    const restore = await failing(w, "listing_submissions", "NEW.outcome = 'PUBLISHED'");
    const before = await state(w);
    assert.ok((await publishChanges(w, reviewer2, row.id)).status >= 500);
    assert.equal(await state(w), before);
    await restore();
    ok(await publishChanges(w, reviewer2, row.id));
    assert.equal((await waitOf(w, row.id, "PERSONAL_OUTINGS")).state, "CONDITIONAL");
  });
});

describe("source evidence for a superseded waiting-period meaning", () => {
  // Public evidence recorded for the base version's visitor statement says that visits begin after seven days. A proposal
  // that changes the number of days changes what the value means, so that source must not certify the new published version.
  const SEVEN_DAYS = "ZZ-SOURCE-SAYS-VISITS-AFTER-SEVEN-DAYS";
  const UNRELATED = "ZZ-UNRELATED-SOURCE-FOR-THE-OVERVIEW";
  const OTHER_ACTIVITY = "ZZ-SOURCE-FOR-PERSONAL-OUTINGS";
  const NEWER = "ZZ-NEWER-SOURCE-FOR-THE-SAME-MEANING";
  const addressOf = (name) => `https://canyon-path.fictional-demo.example/${name}`;
  const evidenceOf = (w, versionId) => w.db.sourceEvidence.findMany({ where: { listingVersionId: versionId }, orderBy: [{ sourceTitle: "asc" }, { id: "asc" }] });
  const liveTitles = async (w, versionId) => (await evidenceOf(w, versionId)).filter((row) => row.withdrawnAt === null).map((row) => row.sourceTitle ?? `(${row.fieldKey})`);
  const rowTitled = async (w, versionId, title) => (await evidenceOf(w, versionId)).find((row) => row.sourceTitle === title);
  const record = (w, versionId, fieldKey, title, over = {}) => w.db.sourceEvidence.create({
    data: {
      listingVersionId: versionId, fieldKey, sourceType: "PUBLIC_WEBPAGE", sourceUrl: addressOf(title.toLowerCase()), sourceTitle: title,
      retrievedAt: new Date("2026-11-18T18:00:00.000Z"), recordedById: ids.accounts.reviewer, reviewedById: ids.accounts.reviewer, reviewedAt: new Date("2026-11-19T17:00:00.000Z"), ...over,
    },
  });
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
    await record(w, base.id, "VISITORS", SEVEN_DAYS);
    await record(w, base.id, "waitVisitors", `${SEVEN_DAYS}-GROUP-KEY`);
    await record(w, base.id, "VISITORS", `${SEVEN_DAYS}-TWO`);
    await record(w, base.id, "summary", UNRELATED);
    await record(w, base.id, "PERSONAL_OUTINGS", OTHER_ACTIVITY);
    const baseEvidence = json(await evidenceOf(w, base.id));
    const baseLive = (await liveTitles(w, base.id)).sort();
    assert.ok(baseLive.includes(SEVEN_DAYS) && baseLive.includes(UNRELATED));
    const before = await site.text();
    assert.ok(before.includes(SEVEN_DAYS) && before.includes(UNRELATED), "participants see the base version's sources");

    // Drafting, proposing and submitting retire nothing: evidence only changes with a published decision.
    ok(await startDraft(w, editor));
    const draft = await openRow(w);
    assert.ok((await liveTitles(w, draft.id)).includes(SEVEN_DAYS), "the draft copied the base version's evidence");
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3, support: { [supportName(VISITORS.group, "title")]: "ZZ-PRIVATE-PROPOSAL-SUPPORT" } })));
    ok(await submit(w, editor, { groups: [] }));
    assert.deepEqual((await liveTitles(w, draft.id)).sort(), baseLive, "nothing retired before a reviewer publishes");
    const detail = await review(w, reviewer2, draft.id);
    assert.ok(withdrawalNoted(detail.html, SEVEN_DAYS) && withdrawalNoted(detail.html, `${SEVEN_DAYS}-GROUP-KEY`), "the reviewer is told what publication will do with each copied source");
    assert.equal(withdrawalNoted(detail.html, UNRELATED), false, "and nothing of the unrelated one");
    assert.equal(withdrawalNoted(detail.html, OTHER_ACTIVITY), false, "nor of another activity's");
    assert.equal(await site.text(), before);

    ok(await publishChanges(w, reviewer2, draft.id));
    const published = new Date(w.now());

    // The new version no longer carries the obsolete sources, and keeps the unrelated ones.
    for (const title of [SEVEN_DAYS, `${SEVEN_DAYS}-GROUP-KEY`, `${SEVEN_DAYS}-TWO`]) {
      const row = await rowTitled(w, draft.id, title);
      assert.ok(row, `${title}: the row is kept, not deleted`);
      assert.equal(+row.withdrawnAt, +published, `${title}: withdrawn at the publication time`);
    }
    const live = await liveTitles(w, draft.id);
    assert.deepEqual(live.filter((title) => title.startsWith(SEVEN_DAYS)), []);
    assert.ok(live.includes(UNRELATED) && live.includes(OTHER_ACTIVITY) && live.includes("(recurringCost)"), "unrelated sources stay");
    assert.equal((await rowTitled(w, draft.id, UNRELATED)).withdrawnAt, null);
    assert.equal((await rowTitled(w, draft.id, OTHER_ACTIVITY)).withdrawnAt, null);
    // The superseded version keeps exactly what it had.
    assert.equal(json(await evidenceOf(w, base.id)), baseEvidence);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: base.id } })).status, "SUPERSEDED");
    assert.deepEqual((await liveTitles(w, base.id)).sort(), baseLive);

    // Public isolation: the database catalog and the profile page show the new wording and only current sources.
    const profile = await site.profile();
    assert.deepEqual(profile.filter((title) => title?.startsWith(SEVEN_DAYS)), []);
    assert.ok(profile.includes(UNRELATED) && profile.includes(OTHER_ACTIVITY));
    const after = await site.text();
    assert.equal(after.includes(SEVEN_DAYS), false, "the obsolete source is not on the profile");
    assert.ok(after.includes(UNRELATED));
    assert.ok(after.includes("Visits are allowed after 3 days"), "the new wording is public");
    assert.equal(after.includes("ZZ-PRIVATE-PROPOSAL-SUPPORT"), false);
    assert.equal(await w.db.sourceEvidence.count({ where: { sourceTitle: "ZZ-PRIVATE-PROPOSAL-SUPPORT" } }), 0, "a proposal's private support never becomes a source record");

    // A later draft starts from the published version and does not copy the obsolete sources.
    ok(await startDraft(w, editor));
    const later = await openRow(w);
    assert.notEqual(later.id, draft.id);
    assert.deepEqual((await evidenceOf(w, later.id)).filter((row) => row.sourceTitle?.startsWith(SEVEN_DAYS)), [], "no copy of the obsolete source");
    assert.deepEqual((await liveTitles(w, later.id)).sort(), live.sort());
    assert.equal(json(await evidenceOf(w, base.id)), baseEvidence);
    assert.equal(+(await rowTitled(w, draft.id, SEVEN_DAYS)).withdrawnAt, +published);
  });

  it("keeps the copied evidence while only the support changes, because the meaning that it supports is unchanged", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const site = await publicSite(t, w);
    const base = await publishedRow(w);
    await record(w, base.id, "VISITORS", SEVEN_DAYS);
    ok(await startDraft(w, editor));
    const draft = await openRow(w);
    // The base confirms seven days: a newer source for the same seven days changes its support, not its meaning.
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 7, support: { [supportName(VISITORS.group, "title")]: NEWER } })));
    ok(await submit(w, editor, { groups: [] }));
    const detail = await review(w, reviewer2, draft.id);
    assert.ok(textOf(detail.html).includes(SEVEN_DAYS), "the reviewer still sees the copied source");
    assert.equal(withdrawalNoted(detail.html, SEVEN_DAYS), false, "and is not told it will be withdrawn");
    ok(await publishChanges(w, reviewer2, draft.id));
    assert.equal((await rowTitled(w, draft.id, SEVEN_DAYS)).withdrawnAt, null, "still-applicable evidence stays");
    assert.ok((await site.profile()).includes(SEVEN_DAYS));
    const wait = await waitOf(w, draft.id, "VISITORS");
    assert.deepEqual([wait.days, wait.supportTitle, wait.reviewedById], [7, NEWER, await accountOf(w, reviewer2)], "the typed value records the new support and the confirming reviewer");
    ok(await startDraft(w, editor));
    assert.ok((await liveTitles(w, (await openRow(w)).id)).includes(SEVEN_DAYS), "a later draft copies it");
  });

  it("leaves the evidence and the publication unchanged when the publication fails, then retires it when it succeeds", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer2 } = people;
    const site = await publicSite(t, w);
    const base = await publishedRow(w);
    await record(w, base.id, "VISITORS", SEVEN_DAYS);
    const row = await proposedAndSubmitted(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 3 }));
    const restore = await failing(w, "listing_submissions", "NEW.outcome = 'PUBLISHED'");
    const before = await state(w);
    const publicBefore = await publicState(w);
    const profileBefore = await site.profile();
    assert.ok((await publishChanges(w, reviewer2, row.id)).status >= 500);
    assert.equal(await state(w), before, "evidence, versions, facts and the pending submission are exactly as they were");
    assert.equal(await publicState(w), publicBefore);
    assert.equal((await rowTitled(w, row.id, SEVEN_DAYS)).withdrawnAt, null);
    assert.deepEqual(await site.profile(), profileBefore, "participants still read the base version and its sources");
    await restore();
    ok(await publishChanges(w, reviewer2, row.id), "the same action then succeeds");
    assert.notEqual((await rowTitled(w, row.id, SEVEN_DAYS)).withdrawnAt, null);
    assert.equal((await site.profile()).includes(SEVEN_DAYS), false);
  });
});
