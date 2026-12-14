// Your information, the participant's planning page and the read-only application review (PRD sections 7, 11 and 12;
// wireframes 06, 07 and 09). Each case uses ONE disposable fictional database (PGlite by default; see
// test/application-drafts-fixture.js for the labeled fixtures). Participants use the hosted web address exactly as
// src/server.js builds it. A staff-recorded release date is changed directly in the database, LABELED as the stand-in
// for the staff screen that doesn't exist yet. On PGlite there is one connection, so the compare-and-set writes, locks
// and database guards are verified, not multi-connection contention. Nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { actionToken } from "../src/auth/browser-tokens.js";
import { answerText } from "../src/participant/application-answers.js";
import { PLANNING_FIELDS, planningText, readPlanning, releaseText, samePlanning } from "../src/participant/planning-fields.js";
import { address, facilityKey } from "./enrollment-fixture.js";
import { page as providerPage, plain } from "./provider-review-fixture.js";
import { formPath } from "./application-forms-fixture.js";
import { captureLogger } from "./helpers.js";
import {
  A, B, CANYON, PARTICIPANT_SESSION, activeDraft, answersOf, applicationScene, draftPath, fieldIn, participantAt, save, startDraft, text,
} from "./application-drafts-fixture.js";

const MARKER = `fictional-plan-${randomBytes(6).toString("hex")}`;
const DAY = 24 * 60 * 60 * 1000;
const infoPath = (id) => `${draftPath(id)}/information`;
const reviewPath = (id) => `${draftPath(id)}/review`;
const PLANNING = "/participant/planning";
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The value a page's form shows for one planning field: a text input's value or the checked radio's.
function shownValue(html, key) {
  const typed = new RegExp(`name="${key}" type="text"[^>]*value="([^"]*)"`).exec(html)?.[1];
  const checked = new RegExp(`name="${key}" value="([^"]*)" checked`).exec(html)?.[1];
  return plain(typed ?? checked ?? "");
}

// The Your information form exactly as the page builds it, as key/value pairs (copy may repeat). `values` replace the
// shown field values; `copy` lists the fields to copy; `release` and `confirm` replace the shown choices.
async function infoForm(p, draftId, { page, values = {}, copy = [], release, confirm } = {}) {
  const shown = page ?? await p.get(infoPath(draftId));
  const action = infoPath(draftId);
  const pairs = [
    ["csrf", fieldIn(shown.html, action) ?? "none"],
    ["revision", fieldIn(shown.html, action, "revision") ?? ""],
    ["profileRevision", fieldIn(shown.html, action, "profileRevision") ?? ""],
  ];
  for (const f of PLANNING_FIELDS) pairs.push([f.key, values[f.key] ?? shownValue(shown.html, f.key)]);
  for (const key of copy) pairs.push(["copy", key]);
  pairs.push(["release", release ?? /name="release" value="(\w+)" checked/.exec(shown.html)?.[1] ?? "none"]);
  const confirmed = confirm ?? /name="confirm" value="yes"[^>]*checked/.test(shown.html);
  if (confirmed) pairs.push(["confirm", "yes"]);
  return pairs;
}
const saveInfo = async (p, draftId, options) => p.post(infoPath(draftId), await infoForm(p, draftId, options));

async function planningForm(p, { page, values = {} } = {}) {
  const shown = page ?? await p.get(PLANNING);
  const body = { csrf: fieldIn(shown.html, PLANNING) ?? "none", revision: fieldIn(shown.html, PLANNING, "revision") ?? "" };
  for (const f of PLANNING_FIELDS) body[f.key] = values[f.key] ?? shownValue(shown.html, f.key);
  return body;
}
const savePlanningAs = async (p, options) => p.post(PLANNING, await planningForm(p, options));

const profileOf = (s, who = A) => s.db.participantProfile.findUnique({ where: { accountId: who.id } });
const infoColumns = (draft) => ({
  values: Object.fromEntries(PLANNING_FIELDS.map((f) => [f.key, draft[f.info]])),
  release: [draft.infoReleaseDate?.toISOString() ?? null, draft.infoReleaseDateCertainty],
  confirmed: draft.infoConfirmedRevision,
});
const stateOf = async (s) => JSON.stringify([await s.db.participantApplicationDraft.findMany({ orderBy: { id: "asc" } }), await s.db.participantApplicationAnswer.findMany({ orderBy: { id: "asc" } })]);

// The rows of one review list (data-review="…"): [label, shown value] in order.
function reviewRows(html, name) {
  const block = new RegExp(`<dl class="profile-facts" data-review="${name}">([\\s\\S]*?)</dl>`).exec(html)?.[1];
  assert.ok(block, `review list ${name}`);
  return [...block.matchAll(/<dt>([\s\S]*?)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map(([, dt, dd]) => [text(dt).trim(), text(dd).trim()]);
}

async function started(s, p) {
  const result = await startDraft(p);
  assert.equal(result.status, 200, text(result.html).slice(0, 300));
  return (await activeDraft(s)).id;
}

// A's planning information with every field filled in (fictional).
const PLAN = Object.freeze({
  preferredName: "Alex", destination: `Bullhead City, Arizona ${MARKER}`, employmentPlan: "Seek daytime warehouse work after release",
  transportationPlan: "Public transit until I can buy a bicycle", paymentAbility: "PARTLY_ABLE", communicationNeeds: "Spanish preferred for paperwork",
});

describe("planning fields (units)", () => {
  it("reads blank fields as not filled in and refuses values that don't fit", () => {
    const blank = readPlanning({});
    assert.deepEqual([blank.errors, Object.values(blank.data).every((v) => v === null)], [[], true]);
    const ok = readPlanning({ preferredName: "  Alex  ", paymentAbility: "NEEDS_HELP" });
    assert.deepEqual([ok.data.preferredName, ok.data.paymentAbility, ok.values.preferredName], ["Alex", "NEEDS_HELP", "  Alex  "]);
    const bad = readPlanning({ preferredName: "x".repeat(101), destination: "two\nlines", paymentAbility: "RICH", employmentPlan: ["a", "b"] });
    assert.deepEqual(bad.errors.map((e) => e.field), ["plan-preferred-name", "plan-destination", "plan-employment-plan", "plan-payment-ability"]);
    assert.match(bad.errors[0].message, /^Preferred name: Shorten this to 100 characters or fewer\. It has 101 characters now\.$/);
    assert.equal(readPlanning({ communicationNeeds: "hidden‮text" }).errors.length, 1);
  });
  it("always states a release date's certainty, in the date's own calendar day", () => {
    assert.equal(releaseText(new Date("2027-03-15T00:00:00Z"), "ESTIMATED"), "Estimated: March 15, 2027 (not yet confirmed)");
    assert.equal(releaseText(new Date("2027-04-02T00:00:00Z"), "CONFIRMED"), "Confirmed: April 2, 2027");
    assert.equal(releaseText(null, "UNKNOWN"), "Not yet known");
    assert.equal(releaseText(null, null), null, "left out of an application");
    assert.equal(samePlanning({ preferredName: "A" }, { preferredName: "A", destination: null }), true);
    assert.equal(samePlanning({ preferredName: "A" }, { preferredName: "B" }), false);
  });
});

describe("planning information and Your information (HTTP)", () => {
  it("copies only the fields the participant selects, keeps the release date's certainty, and needs a separate confirmation after copying", async (t) => {
    const capture = captureLogger();
    const s = await applicationScene(t, { logger: capture.logger });
    const p = await participantAt(s);

    // The planning page: A's own fields, and the staff-recorded release date read only with its certainty.
    const planningPage = await p.get(PLANNING);
    assert.equal(planningPage.status, 200);
    const planningText0 = text(planningPage.html);
    assert.match(planningText0, /Recorded by facility staff Release date Estimated: March 15, 2027 \(not yet confirmed\)/);
    assert.match(planningText0, /Your official name and DOC number are kept on your facility record\. You can't change these here\./);
    assert.ok(!/name="release/.test(planningPage.html), "no release date field on the participant's form");
    const saved = await savePlanningAs(p, { page: planningPage, values: PLAN });
    assert.equal(saved.status, 200, text(saved.html).slice(0, 300));
    assert.match(text(saved.html), /Your planning information is saved\. Applications you already started keep their own information\./);
    const profile = await profileOf(s);
    assert.deepEqual([profile.destination, profile.paymentAbility, profile.planningRevision, profile.lastUpdatedById], [PLAN.destination, "PARTLY_ABLE", 1, A.id]);
    // A release date posted anyway is ignored.
    assert.equal((await p.post(PLANNING, { ...(await planningForm(p)), releaseDate: "2026-12-20", releaseDateCertainty: "CONFIRMED" })).status, 200);
    assert.equal((await profileOf(s)).releaseDateCertainty, "ESTIMATED");

    // A new draft starts with empty information: opening the step copies nothing.
    const draftId = await started(s, p);
    const page = await p.get(infoPath(draftId));
    assert.equal(page.status, 200);
    const pageText = text(page.html);
    assert.match(pageText, /Your information Canyon Path Residence .*Draft · Not sent Application form version 1/);
    assert.match(pageText, /Needs your review/);
    assert.match(page.html, new RegExp(`name="copy" value="destination">\\s*<label[^>]*><span>Use my planning information<span class="visually-hidden"> for where you plan to live after release</span> instead: <span class="information-copy__value">${escapeRe(PLAN.destination)}</span></span>`));
    assert.match(pageText, /Use my planning information: Estimated: March 15, 2027 \(not yet confirmed\)/);
    assert.deepEqual(infoColumns(await activeDraft(s)), { values: Object.fromEntries(PLANNING_FIELDS.map((f) => [f.key, null])), release: [null, null], confirmed: null });

    // Copy the preferred name, destination and release date only; confirming in the same save is not recorded.
    const copied = await saveInfo(p, draftId, { page, copy: ["preferredName", "destination"], release: "profile", confirm: true });
    assert.equal(copied.status, 200, text(copied.html).slice(0, 400));
    assert.match(text(copied.html), /Copied from your profile and saved in this application only\. Check the copied information below, then confirm you reviewed it and save again\./);
    let draft = await activeDraft(s);
    assert.deepEqual(infoColumns(draft), {
      values: { preferredName: "Alex", destination: PLAN.destination, employmentPlan: null, transportationPlan: null, paymentAbility: null, communicationNeeds: null },
      release: ["2027-03-15T00:00:00.000Z", "ESTIMATED"], confirmed: null,
    });
    assert.equal(draft.revision, 2);
    assert.equal(shownValue(copied.html, "destination"), PLAN.destination, "the copied value is shown in the application's field");
    assert.ok(!/name="confirm" value="yes"[^>]*checked/.test(copied.html), "not confirmed yet");

    // Confirm on the next save: the confirmation names that revision.
    const confirmed = await saveInfo(p, draftId, { page: copied, confirm: true });
    assert.equal(confirmed.status, 200);
    assert.match(text(confirmed.html), /Your information is saved and confirmed for this application\./);
    draft = await activeDraft(s);
    assert.deepEqual([draft.revision, draft.infoConfirmedRevision], [3, 3]);
    assert.ok(!capture.lines.some((line) => line.includes(MARKER)), "no log line carries planning information");
  });

  it("never changes a draft when the profile changes later, and keeps application-only edits out of the profile", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    assert.equal((await savePlanningAs(p, { values: PLAN })).status, 200);
    const draftId = await started(s, p);
    assert.equal((await saveInfo(p, draftId, { copy: PLANNING_FIELDS.map((f) => f.key), release: "profile" })).status, 200);
    assert.equal((await saveInfo(p, draftId, { confirm: true })).status, 200);
    const before = await activeDraft(s);

    // The participant changes the profile, and staff confirm a release date (labeled direct write: no staff screen yet).
    assert.equal((await savePlanningAs(p, { values: { destination: "Kingman, Arizona", paymentAbility: "NEEDS_HELP" } })).status, 200);
    await s.db.participantProfile.update({ where: { accountId: A.id }, data: { releaseDate: new Date("2027-04-02T00:00:00Z"), releaseDateCertainty: "CONFIRMED" } });
    assert.equal((await profileOf(s)).planningRevision, 3, "the trigger advanced the revision for the staff change too");
    const after = await activeDraft(s);
    assert.deepEqual(after, before, "the draft row is untouched, including its confirmation");

    // The step shows the profile's newer values beside the application's own, each copyable; keeping changes nothing.
    const page = await p.get(infoPath(draftId));
    const pageText = text(page.html);
    assert.match(pageText, /Use my planning information for where you plan to live after release instead: Kingman, Arizona/);
    assert.match(pageText, /Keep in this application: Estimated: March 15, 2027 \(not yet confirmed\) Use my planning information instead: Confirmed: April 2, 2027/);
    assert.equal(shownValue(page.html, "destination"), PLAN.destination);
    assert.match(text((await p.get(reviewPath(draftId))).html), new RegExp(`Where you plan to live after release ${escapeRe(PLAN.destination)}.*Release date Estimated: March 15, 2027 \\(not yet confirmed\\)`));

    // An application-only edit: the profile keeps its value, and the confirmation is cleared because it wasn't renewed.
    const edited = await saveInfo(p, draftId, { page, values: { employmentPlan: "Kitchen work near the program" }, confirm: false });
    assert.equal(edited.status, 200, text(edited.html).slice(0, 300));
    assert.equal((await activeDraft(s)).infoEmploymentPlan, "Kitchen work near the program");
    assert.equal((await activeDraft(s)).infoConfirmedRevision, null);
    assert.equal((await profileOf(s)).employmentPlan, PLAN.employmentPlan, "the profile is unchanged");
    // An edit confirmed in the same save is confirmed at its own revision; leaving the release date out is an edit too.
    const out = await saveInfo(p, draftId, { values: { employmentPlan: "Kitchen work" }, release: "none", confirm: true });
    assert.equal(out.status, 200);
    const last = await activeDraft(s);
    assert.deepEqual([last.infoReleaseDate, last.infoReleaseDateCertainty, last.infoConfirmedRevision, last.revision], [null, null, last.revision, last.revision]);
    assert.match(text((await p.get(reviewPath(draftId))).html), /Release date Not included/);
  });

  it("never pre-ticks the confirmation: reopening a confirmed draft and saving an edit without a fresh tick leaves it unconfirmed", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    assert.equal((await savePlanningAs(p, { values: PLAN })).status, 200);
    const draftId = await started(s, p);
    assert.equal((await saveInfo(p, draftId, { copy: ["destination"] })).status, 200);
    assert.equal((await saveInfo(p, draftId, { confirm: true })).status, 200);
    const confirmed = await activeDraft(s);
    assert.equal(confirmed.infoConfirmedRevision, confirmed.revision);
    const ticked = (html) => /id="information-confirm"[^>]*checked/.test(html);

    // Reopened: the earlier confirmation is status, and the box is empty.
    const reopened = await p.get(infoPath(draftId));
    assert.equal(reopened.status, 200);
    assert.match(text(reopened.html), /Reviewed You confirmed the saved information for this application\. Changing it will need your confirmation again\./);
    assert.equal(ticked(reopened.html), false, "the box is not pre-ticked");

    // An unchanged save with the box empty keeps the confirmation and writes nothing.
    const same = await saveInfo(p, draftId, { page: reopened });
    assert.match(text(same.html), /There were no changes to save\./);
    assert.deepEqual(await activeDraft(s), confirmed);

    // The regression: edit one field on the reopened page and save without touching the box.
    const edited = await saveInfo(p, draftId, { page: reopened, values: { employmentPlan: `Night shift work ${MARKER}` } });
    assert.equal(edited.status, 200, text(edited.html).slice(0, 300));
    assert.match(text(edited.html), /Because it changed, it needs your confirmation again: tick I reviewed this information for this application and save\./);
    assert.match(text(edited.html), /Needs your review/);
    assert.equal(ticked(edited.html), false);
    const after = await activeDraft(s);
    assert.deepEqual([after.infoEmploymentPlan, after.infoConfirmedRevision, after.revision], [`Night shift work ${MARKER}`, null, confirmed.revision + 1]);
    assert.match(text((await p.get(reviewPath(draftId))).html), /What's still needed Your information: confirm you reviewed it for this application .*Not confirmed for this application yet\./);
    assert.match(text((await p.get("/participant")).html), /Your information: needs your review\./);

    // A stale page whose box was ticked: refused, and shown again with the box empty; replacing the saved values from
    // it without a fresh tick leaves them unconfirmed.
    const older = await p.get(infoPath(draftId));
    const newer = await p.get(infoPath(draftId));
    assert.equal((await saveInfo(p, draftId, { page: newer, values: { destination: "Flagstaff, Arizona" }, confirm: true })).status, 200);
    assert.notEqual((await activeDraft(s)).infoConfirmedRevision, null);
    const before = await stateOf(s);
    const stale = await saveInfo(p, draftId, { page: older, values: { destination: "Prescott, Arizona" }, confirm: true });
    assert.equal(stale.status, 409);
    assert.equal(ticked(stale.html), false, "a stale conflict clears the carried tick");
    assert.equal(await stateOf(s), before);
    assert.equal((await saveInfo(p, draftId, { page: stale })).status, 200);
    assert.deepEqual([(await activeDraft(s)).infoDestination, (await activeDraft(s)).infoConfirmedRevision], ["Prescott, Arizona", null]);

    // An invalid save with the box ticked: nothing saved, the box is empty again.
    const invalid = await saveInfo(p, draftId, { values: { preferredName: "x".repeat(101) }, confirm: true });
    assert.equal(invalid.status, 400);
    assert.equal(ticked(invalid.html), false);
    // A fresh tick confirms the unchanged information.
    assert.equal((await saveInfo(p, draftId, { confirm: true })).status, 200);
    const last = await activeDraft(s);
    assert.equal(last.infoConfirmedRevision, last.revision);
  });

  it("refuses an older page, a copy from a profile that changed after the page opened, and an older answers page after an information save", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    assert.equal((await savePlanningAs(p, { values: PLAN })).status, 200);
    const draftId = await started(s, p);
    const answersPage = await p.get(draftPath(draftId));
    const older = await p.get(infoPath(draftId));
    const newer = await p.get(infoPath(draftId));
    assert.equal((await saveInfo(p, draftId, { page: newer, values: { destination: "Flagstaff, Arizona" } })).status, 200);
    let before = await stateOf(s);

    // The older Your information page: nothing written, saved values shown above, typed values kept.
    const stale = await saveInfo(p, draftId, { page: older, values: { destination: `Prescott ${MARKER}` } });
    assert.equal(stale.status, 409);
    assert.match(text(stale.html), /This application was changed on another page, so your information was not saved\. .*Your saved information Preferred name Not filled in Where you plan to live after release Flagstaff, Arizona/);
    assert.equal(shownValue(stale.html, "destination"), `Prescott ${MARKER}`);
    assert.equal(await stateOf(s), before);
    // Saving again from that page replaces the saved value knowingly.
    assert.equal((await saveInfo(p, draftId, { page: stale })).status, 200);
    assert.equal((await activeDraft(s)).infoDestination, `Prescott ${MARKER}`);

    // The answers page opened before both saves is stale too: the draft has one revision for answers and information.
    const answers = await save(s, p, draftId, { 1: "Kingman" }, { page: answersPage });
    assert.equal(answers.status, 409);
    assert.match(text(answers.html), /This application was changed on another page, so your answers were not saved\./);

    // A copy from a page that showed an earlier profile: nothing copied or saved.
    const copyPage = await p.get(infoPath(draftId));
    assert.equal((await savePlanningAs(p, { values: { preferredName: "Alexis" } })).status, 200);
    before = await stateOf(s);
    const changed = await saveInfo(p, draftId, { page: copyPage, copy: ["preferredName"] });
    assert.equal(changed.status, 409);
    assert.match(text(changed.html), /Your planning information changed after this page opened, so nothing was copied or saved\./);
    assert.match(text(changed.html), /instead: Alexis/, "the current profile value is offered");
    assert.equal(await stateOf(s), before);
    assert.equal((await saveInfo(p, draftId, { page: changed, copy: ["preferredName"] })).status, 200);
    assert.equal((await activeDraft(s)).infoPreferredName, "Alexis");

    // Two planning pages: the older one writes nothing.
    const planA = await p.get(PLANNING);
    const planB = await p.get(PLANNING);
    assert.equal((await savePlanningAs(p, { page: planB, values: { employmentPlan: "Landscaping" } })).status, 200);
    const profileBefore = await profileOf(s);
    const stalePlan = await savePlanningAs(p, { page: planA, values: { employmentPlan: "Cooking" } });
    assert.equal(stalePlan.status, 409);
    assert.match(text(stalePlan.html), /Your planning information was changed on another page, so it was not saved\./);
    assert.deepEqual(await profileOf(s), profileBefore);

    // Forged token or missing revision: nothing written.
    const body = await infoForm(p, draftId, { values: { destination: "Yuma" } });
    before = await stateOf(s);
    assert.equal((await p.post(infoPath(draftId), body.map(([k, v]) => [k, k === "csrf" ? "forged" : v]))).status, 403);
    assert.equal((await p.post(infoPath(draftId), body.map(([k, v]) => [k, k === "revision" ? "x" : v]))).status, 400);
    assert.equal(await stateOf(s), before);
  });

  it("keeps Your information and the review private to the draft's owner", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    assert.equal((await savePlanningAs(p, { values: PLAN })).status, 200);
    const draftId = await started(s, p);
    assert.equal((await saveInfo(p, draftId, { copy: ["destination"] })).status, 200);
    const before = await stateOf(s);

    // Participant B: a missing page for reading, saving with B's own valid token, and the review.
    const b = await participantAt(s, B);
    for (const path of [infoPath(draftId), reviewPath(draftId)]) {
      const shown = await b.get(path);
      assert.equal(shown.status, 404, path);
      assert.ok(!shown.html.includes(MARKER));
    }
    const forged = [["csrf", actionToken(`application:information:${draftId}`, b.cookie(PARTICIPANT_SESSION))], ["revision", "2"], ["profileRevision", "0"], ["destination", "Taken over"], ["release", "none"]];
    assert.equal((await b.post(infoPath(draftId), forged)).status, 404);
    assert.equal(await stateOf(s), before);
    // B's planning page shows B's own information only.
    assert.ok(!(await b.get(PLANNING)).html.includes(MARKER));

    // Signed out, or a professional session in place of a participant one: the sign-in page, never the values.
    for (const path of [infoPath(draftId), reviewPath(draftId), PLANNING]) {
      const anonymous = await s.main.send(path);
      assert.equal(anonymous.status, 200, path);
      assert.ok(!(await anonymous.text()).includes(MARKER), path);
      const professional = await s.main.send(path, { cookie: `${PARTICIPANT_SESSION}=${s.people.editor.session}` });
      assert.equal(professional.status, 401, path);
      assert.ok(!(await professional.text()).includes(MARKER), path);
    }
    assert.equal((await s.main.send(infoPath(draftId), { method: "POST", cookie: `${PARTICIPANT_SESSION}=${s.people.editor.session}`, body: Object.fromEntries(forged) })).status, 401);
    assert.equal((await s.main.send(PLANNING, { method: "POST", body: { destination: "Taken over" } })).status, 401);
    assert.equal(await stateOf(s), before);
    assert.equal((await profileOf(s)).destination, PLAN.destination);

    // Provider, reviewer and facility staff pages show none of it.
    for (const [who, path] of [[s.people.editor, formPath()], [s.people.reviewer, `/provider/form-reviews/${s.v1.id}`]]) {
      assert.ok(!(await providerPage(s.w, path, who)).html.includes(MARKER), path);
    }
    const supervisor = await s.w.onboard(s.w.admin.session, address("sup.information"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Information Supervisor");
    const officer = await s.w.invite(supervisor.session, address("officer.information"), facilityKey("COIII", "saguaro"), "Fictional Information Officer");
    await s.w.approve(supervisor.session, officer.id);
    const coiii = await s.w.login(officer.email, officer.password);
    for (const path of [`/staff/queue/${A.facility}`, `/staff/capabilities/${A.facility}/participants/${A.profile}`]) {
      const shown = await providerPage(s.w, path, coiii);
      assert.ok(!shown.html.includes(MARKER), `${path} (${shown.status})`);
    }

    // Only the participant application store reads or writes the planning columns and the draft's information.
    const readers = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) { if (entry.name !== "generated") walk(path); continue; }
        if (/\.js$/.test(entry.name) && /PLANNING_SELECT|INFO_SELECT|planning_revision|info_(preferred_name|destination|release_date)|\b(employment_plan|transportation_plan|communication_needs|payment_ability)\b|\.participantProfile\.update/.test(readFileSync(path, "utf8"))) readers.push(path);
      }
    };
    walk("src");
    assert.deepEqual(readers.sort(), ["src/participant/application-store.js"]);
  });

  it("shows exactly the saved values on the review, lists what is missing with links back, and writes nothing", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    assert.equal((await savePlanningAs(p, { values: PLAN })).status, 200);
    const draftId = await started(s, p);
    assert.equal((await saveInfo(p, draftId, { copy: ["preferredName", "paymentAbility", "transportationPlan"], release: "profile", values: { destination: "Lake Havasu City, Arizona" } })).status, 200);
    assert.equal((await save(s, p, draftId, { 2: "Within a month", 4: "6" })).status, 200);
    const before = await stateOf(s);

    const review = await p.get(reviewPath(draftId));
    assert.equal(review.status, 200);
    assert.ok(!new RegExp(`<form[^>]*action="${escapeRe(draftPath(draftId))}(/information)?"`).test(review.html), "the review has no form that edits this draft");
    assert.equal(await stateOf(s), before, "opening the review writes nothing");
    const reviewText = text(review.html);
    assert.match(reviewText, /Review your application Draft · Not sent .*Approval locks this exact version\. It does not send the application\. Only you can see this application\. It has not been sent/);
    assert.deepEqual(reviewRows(review.html, "recipient"), [
      ["Program", "Canyon Path Residence"], ["Organization", "Canyon Path"], ["Location", "Bullhead City, AZ"],
      ["Receiving team", "Verified program staff who receive applications through SteadRoute, after DOC review"], ["Form", "Application form version 1"],
      ["Documents", "None. This application includes no documents. Staff-assisted documents aren't available in SteadRoute yet."],
    ]);

    // Every information row is the draft's saved value, read back from the database.
    const draft = await activeDraft(s);
    const expected = [
      ...PLANNING_FIELDS.map((f) => [f.label, planningText(f, draft[f.info]) ?? "Not filled in"]),
      ["Release date", releaseText(draft.infoReleaseDate, draft.infoReleaseDateCertainty) ?? "Not included"],
    ];
    assert.deepEqual(reviewRows(review.html, "information"), expected);
    assert.deepEqual(expected.map(([, v]) => v), ["Alex", "Lake Havasu City, Arizona", "Not filled in", PLAN.transportationPlan, "I expect to be able to pay part of the costs", "Not filled in", "Estimated: March 15, 2027 (not yet confirmed)"]);
    // Every answer row is the saved answer.
    const rows = await answersOf(s, draftId);
    const byQuestion = new Map(rows.map((r) => [r.questionId, r.answerNumber ?? r.answerText]));
    assert.deepEqual(reviewRows(review.html, "answers"), s.questions.map((q, i) => [`${i + 1}. ${q.prompt} (${q.required ? "Required" : "Optional"})`, answerText(q, byQuestion.get(q.id)) ?? "Not answered"]));

    // What's still missing links back to where it is edited.
    assert.match(reviewText, /What's still needed Your information: confirm you reviewed it for this application Question 1: Which city do you plan to work in after release\?/);
    assert.match(review.html, new RegExp(`href="${escapeRe(infoPath(draftId))}#information-confirm"`));
    assert.match(review.html, new RegExp(`href="${escapeRe(draftPath(draftId))}#q-${s.questions[0].id}"`));
    assert.match(review.html, new RegExp(`href="${escapeRe(infoPath(draftId))}">Edit your information`));
    assert.match(review.html, new RegExp(`href="${escapeRe(draftPath(draftId))}#program-questions">Edit answers`));

    // Once complete: nothing missing from the parts available, and still nothing can be sent.
    assert.equal((await save(s, p, draftId, { 1: "Kingman" })).status, 200);
    assert.equal((await saveInfo(p, draftId, { confirm: true })).status, 200);
    const complete = text((await p.get(reviewPath(draftId))).html);
    assert.match(complete, /What's still needed Nothing is missing\. You can approve this version below\./);
    assert.match(complete, /You confirmed this information for this application\./);
    // The draft page and the workspace link to the review and show the information's state.
    const draftPage = await p.get(draftPath(draftId));
    assert.match(draftPage.html, new RegExp(`href="${escapeRe(reviewPath(draftId))}">Review application`));
    assert.match(text(draftPage.html), /Your information You confirmed this information for this application\./);
    assert.match(text((await p.get("/participant")).html), /Your information: confirmed for this application\./);
    // A review page can't be posted to: refused, nothing written.
    const settled = await stateOf(s);
    assert.ok([403, 404].includes((await p.post(reviewPath(draftId), { csrf: "x" })).status));
    assert.equal(await stateOf(s), settled);
  });

  it("refuses information saves after the session ends and while the listing isn't shown, and guards the values at the database", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    const page = await p.get(infoPath(draftId));

    // Session ended (idle limit): nothing saved, no values on the page.
    s.w.advance(6 * 60 * 1000);
    const before = await stateOf(s);
    const ended = await saveInfo(p, draftId, { page, values: { destination: `Yuma ${MARKER}` } });
    assert.equal(ended.status, 401);
    assert.ok(!ended.html.includes(MARKER));
    assert.equal(await stateOf(s), before);

    // Past day 60: read only, names no program, refuses a save; the review names no program and offers no edit links.
    s.w.advance(50 * DAY);
    const late = await participantAt(s);
    const readOnly = await late.get(infoPath(draftId));
    assert.equal(readOnly.status, 200);
    assert.ok(!text(readOnly.html).includes("Canyon Path Residence"));
    assert.ok(!readOnly.html.includes(`action="${infoPath(draftId)}`));
    const refused = await late.post(infoPath(draftId), [["csrf", actionToken(`application:information:${draftId}`, late.cookie(PARTICIPANT_SESSION))], ["revision", "1"], ["profileRevision", "0"], ["destination", "Yuma"], ["release", "none"]]);
    assert.equal(refused.status, 409);
    assert.equal(await stateOf(s), before);
    const lateReview = await late.get(reviewPath(draftId));
    assert.equal(lateReview.status, 200);
    assert.ok(!text(lateReview.html).includes("Canyon Path Residence") && !lateReview.html.includes("Edit answers"));

    // The database: a release date not exactly as the profile records it, a carried-over confirmation, and a new draft
    // with information are refused; the profile's revision counts only real changes.
    const change = (data) => s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { revision: { increment: 1 }, ...data } });
    await assert.rejects(change({ infoReleaseDate: new Date("2026-12-20T00:00:00Z"), infoReleaseDateCertainty: "CONFIRMED" }), /copied unchanged from the participant's profile/);
    await assert.rejects(change({ infoReleaseDate: new Date("2027-03-15T00:00:00Z"), infoReleaseDateCertainty: "CONFIRMED" }), /copied unchanged/, "an estimate can't become confirmed");
    await assert.rejects(change({ infoReleaseDate: null, infoReleaseDateCertainty: "ESTIMATED" }), /info_release_check|copied unchanged/, "certainty without its date");
    await change({ infoReleaseDate: new Date("2027-03-15T00:00:00Z"), infoReleaseDateCertainty: "ESTIMATED", infoConfirmedRevision: 2 });
    await assert.rejects(change({ infoDestination: "Yuma" }), /fresh confirmation/);
    await assert.rejects(change({ infoDestination: " Yuma", infoConfirmedRevision: null }), /info_text_check/);
    await assert.rejects(s.db.participantApplicationDraft.create({ data: { accountId: B.id, programLocationId: CANYON, formVersionId: s.v1.id, createdAt: s.w.now(), lastEditedAt: s.w.now(), infoDestination: "Yuma" } }), /starts empty/);
    const profile = await profileOf(s, B);
    await s.db.participantProfile.update({ where: { accountId: B.id }, data: { currentFacilityId: B.facility, destination: null } });
    assert.equal((await profileOf(s, B)).planningRevision, profile.planningRevision, "no change, no new revision");
    await s.db.participantProfile.update({ where: { accountId: B.id }, data: { destination: "Yuma", planningRevision: 40 } });
    assert.equal((await profileOf(s, B)).planningRevision, profile.planningRevision + 1, "a change advances by exactly one");
    await assert.rejects(s.db.participantProfile.update({ where: { accountId: B.id }, data: { destination: "two\nlines" } }), /planning_text_check/);
  });
});
