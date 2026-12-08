// Browser journeys for reviewed waiting-period proposals: a listing editor proposes values in the draft form (validation
// first, then supported values for visitors and phone use), submits them, and a designated reviewer at phone width reads
// each previous confirmed value next to its proposal and confirms the exact values, which then reach participants through
// the database-backed search and the profile. A second journey at phone width proposes a new number of days while keeping
// an overnight-shift limitation, sees what removing it would do, and resets a value to Not yet confirmed. A last journey
// repeats propose, submit and confirm with JavaScript off. Everything is done with the keyboard. The app is the real
// Express app and provider service on PGlite through Prisma and the real migrations (the fictional enrollment fixtures),
// with each person's session set as a cookie so the journey does not repeat authenticator enrollment, which other browser
// files cover.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { KEEP, choiceName, daysName, noteName, supportName, waitDefOf } from "../../src/provider/listing-waits.js";
import { web } from "../enrollment-fixture.js";
import { startTestServer } from "../helpers.js";
import { CANYON, LOCATION, openRow, phoenixDay, publishedRow, reviewTeam, startDraft, submissionsOf } from "../provider-review-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";
const DRAFT = `/provider/programs/${CANYON}/listing/${LOCATION}/draft`;
const WORK = waitDefOf("WORK_START");
const OUTINGS = waitDefOf("PERSONAL_OUTINGS");
const VISITORS = waitDefOf("VISITORS");
const PHONE = waitDefOf("PHONE_USE");
const CANYON_NAME = "Canyon Path Residence";
const BY_ARRANGEMENT = "By arrangement with staff (fictional).";
const OVERNIGHT = "Overnight shifts require staff approval (fictional).";
const SUPPORT = "Office letter about the waiting period (fictional)";
const CHECKS = ["IDENTITY", "ARIZONA_LOCATION", "CATEGORY", "REENTRY_ACCEPTANCE", "CONTACT_OR_SOURCE", "CHANGES_AND_EVIDENCE"];
const proposalsOf = (w, versionId) => w.db.listingWaitProposal.findMany({ where: { listingVersionId: versionId }, orderBy: [{ proposedAt: "asc" }, { id: "asc" }] });
const currentOf = async (w, versionId) => (await proposalsOf(w, versionId)).filter((p) => p.withdrawnAt === null);

describe("browser: waiting-period proposals", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => { await browser?.close(); });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  const field = (page, name) => page.locator(`[id="${name}"]`);
  // Moves keyboard focus to a control with real Tab presses (bounded), the way a keyboard user would.
  async function tabTo(page, locator, limit = 600) {
    const handle = await locator.elementHandle();
    for (let i = 0; i < limit; i++) {
      if (await page.evaluate((el) => document.activeElement === el, handle)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail("could not reach the control by keyboard");
  }
  async function press(page, locator, key = "Enter") {
    await tabTo(page, locator);
    await page.keyboard.press(key);
  }
  // Chooses a waiting-period value as a keyboard user does: Tab to the radio group, then the arrow keys inside it.
  async function choose(page, def, value) {
    await tabTo(page, page.locator(`input[name="${choiceName(def.group)}"]:checked`));
    for (let i = 0; i < 8 && !(await field(page, `${choiceName(def.group)}-${value}`).isChecked()); i++) await page.keyboard.press("ArrowDown");
    assert.equal(await field(page, `${choiceName(def.group)}-${value}`).isChecked(), true, `chose ${value} for ${def.activity}`);
  }
  // Presses a form button and waits for the page its POST returns, so a check never reads the page that was replaced.
  async function pressAndWait(page, locator, pattern) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && pattern.test(r.url())),
      press(page, locator),
    ]);
    await page.waitForLoadState("domcontentloaded");
    return response.status();
  }
  const SAVE = /\/draft\/save$/, SUBMIT = /\/draft\/submit$/, PUBLISH = /\/publish$/;
  async function typeInto(page, locator, text) {
    await tabTo(page, locator);
    await page.keyboard.press("Control+A");
    await page.keyboard.type(text);
  }
  // Picks a select option by typing its start, as a keyboard user does.
  async function pick(page, locator, start) {
    await tabTo(page, locator);
    await page.keyboard.type(start);
  }
  const person = async (w, actor, options = {}) => {
    const context = await browser.newContext(options);
    await context.addCookies([{ name: COOKIE, value: actor.session, url: w.inside }]);
    return { context, page: await context.newPage() };
  };
  async function publicSite(t, w) {
    const pub = await startTestServer({ catalog: createDatabaseCatalog(async () => w.db, { clock: () => w.now() }) });
    t.after(pub.close);
    return {
      text: async (route) => (await fetch(`${pub.baseUrl}${route}`)).text(),
      cards: async (fields) => {
        const res = await fetch(`${pub.baseUrl}/search`, { method: "POST", body: new URLSearchParams({ place: "86442", radius: "25", ...fields }) });
        return [...(await res.text()).matchAll(/class="result-card__title"[^>]*>([^<]+)</g)].map((m) => m[1]);
      },
    };
  }
  const watch = (errors, ...pages) => {
    for (const { page } of pages) {
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("requestfailed", (r) => errors.push(r.url()));
    }
  };
  // Every control of the draft form is a comfortable touch target.
  const smallTargets = (page) => page.evaluate(() => [...document.querySelectorAll("form input:not([type=hidden]):not([type=checkbox]):not([type=radio]), form select, form textarea, form button, form label.checkbox-label, a.button")]
    .filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.id || el.name || el.textContent.trim().slice(0, 40)));
  const waitingLink = (page) => page.getByRole("heading", { level: 3 }).getByRole("link", { name: /Bullhead City.*draft 3/ });
  const accountOf = async (w, person2) => (await w.db.account.findUnique({ where: { organizationalEmail: person2.email } })).id;

  // Fills one activity's support fields with the keyboard (the section below its note).
  async function support(page, w, def, title = SUPPORT) {
    await pick(page, field(page, supportName(def.group, "type")), "Provider");
    await typeInto(page, field(page, supportName(def.group, "title")), title);
    await typeInto(page, field(page, supportName(def.group, "date")), phoenixDay(w.now()));
  }

  it("proposes values by keyboard (validation first), submits them, and a reviewer at phone width confirms the exact values", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const site = await publicSite(t, w);
    const editorPage = await person(w, people.editor, { viewport: { width: 1280, height: 900 } });
    const reviewerPage = await person(w, people.reviewer, { viewport: { width: 390, height: 800 } });
    t.after(async () => { await editorPage.context.close(); await reviewerPage.context.close(); });
    const errors = [];
    watch(errors, editorPage, reviewerPage);
    const d = editorPage.page;
    const r = reviewerPage.page;
    const publicBefore = await site.text(`/programs/${LOCATION}`);
    assert.ok(publicBefore.includes("Visits allowed after 7 days"));
    assert.ok((await site.cards({ waitVisitors: "10" })).includes(CANYON_NAME), "seven days fits a ten-day maximum");

    assert.equal((await startDraft(w, people.editor)).status, 200);
    const row = await openRow(w);
    await d.goto(`${w.inside}${DRAFT}`);
    // Each activity shows the last confirmed value and its form, apart from the (absent) proposal.
    const change = d.locator("#change-waitVisitors");
    assert.match(await change.innerText(), /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(await change.innerText(), /Part of the reviewed listing\. No individual reviewer or support is recorded for this value\./);
    assert.equal(await d.locator("#waitVisitors-group legend").innerText(), "Waiting period for visitors (a proposal for a reviewer to confirm)");
    assert.equal(await field(d, `${choiceName(VISITORS.group)}-${KEEP}`).isChecked(), true, "the form starts by keeping the confirmed value");

    // A number of days past the integer limit, with no support, names what is wrong, and focus follows the links.
    await choose(d, VISITORS, "CONFIRMED");
    await typeInto(d, field(d, daysName(VISITORS.group)), "2147483648");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 400);
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /There is a problem with this draft/);
    assert.match(await summary.innerText(), /from 0 to 2,147,483,647/);
    assert.ok((await summary.getByRole("link").count()) >= 4, "the days and each missing support field are named");
    assert.equal(await field(d, `${choiceName(VISITORS.group)}-CONFIRMED`).isChecked(), true, "the choice is kept");
    assert.equal(await field(d, daysName(VISITORS.group)).inputValue(), "2147483648", "and so is what was typed");
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), daysName(VISITORS.group));
    assert.deepEqual(await proposalsOf(w, row.id), []);
    await d.screenshot({ path: path.join(SHOTS, "provider-wait-validation-1280.png"), fullPage: true });

    // Twelve days and its support by keyboard; phone use depends on conditions. The save records proposals, not confirmed values.
    await d.keyboard.press("Control+A");
    await d.keyboard.type("12");
    await support(d, w, VISITORS);
    await choose(d, PHONE, "CONDITIONAL");
    await typeInto(d, field(d, noteName(PHONE.group)), BY_ARRANGEMENT);
    await support(d, w, PHONE, `${SUPPORT} for phone use`);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    const notice = await d.locator(".notice[role=status]").first().innerText();
    assert.match(notice, /Draft saved\. Changed: Waiting period for visitors, Waiting period for phone use\./);
    assert.match(notice, /A waiting period you save is a proposal\. It is not confirmed until a designated reviewer who did not propose it confirms it/);
    const saved = await currentOf(w, row.id);
    assert.deepEqual(saved.map((p) => [p.activity, p.state, p.days, p.note, p.supportTitle, p.proposedById]), [
      ["VISITORS", "CONFIRMED", 12, null, SUPPORT, await accountOf(w, people.editor)],
      ["PHONE_USE", "CONDITIONAL", null, BY_ARRANGEMENT, `${SUPPORT} for phone use`, await accountOf(w, people.editor)],
    ]);
    const text = await d.locator("#change-waitVisitors").innerText();
    assert.match(text, /Proposed change\. Not confirmed by a reviewer\./);
    assert.match(text, /Proposed by Fictional Editor One/);
    assert.match(text, /Last confirmed value[\s\S]*Allowed after 7 days/);
    assert.match(text, /If confirmed and published: Visits are allowed after 12 days/);
    assert.equal(await noOverflow(d), true);
    await d.screenshot({ path: path.join(SHOTS, "provider-wait-proposed-1280.png"), fullPage: true });
    await d.locator("#change-waitVisitors").screenshot({ path: path.join(SHOTS, "provider-wait-change-1280.png") });
    await d.locator("#waitVisitors-group").screenshot({ path: path.join(SHOTS, "provider-wait-form-1280.png") });
    assert.equal(await site.text(`/programs/${LOCATION}`), publicBefore, "participants still read the published version");
    assert.ok((await site.cards({ waitVisitors: "10" })).includes(CANYON_NAME));

    // Submit for review: the attestation by keyboard.
    await press(d, d.locator("#attest"), "Space");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Submit for review" }), SUBMIT), 200);
    await d.locator("#review-banner").waitFor();
    assert.match(await d.locator("#change-waitVisitors").innerText(), /Proposal submitted for review\. Not confirmed by a reviewer\./);
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual([submission.changedFields, submission.outcome], [["waitVisitors", "waitPhoneUse"], "PENDING"]);
    assert.ok((await site.cards({ waitVisitors: "10" })).includes(CANYON_NAME), "submitting changes nothing public");

    // The reviewer at phone width reads each previous confirmed value next to its proposal.
    await r.goto(`${w.inside}/provider/reviews`);
    await press(r, waitingLink(r));
    await r.getByRole("heading", { name: "Review listing changes" }).waitFor();
    const visitors = await r.locator("#change-waitVisitors").innerText();
    assert.match(visitors, /Last confirmed value, base version 2/);
    assert.match(visitors, /Allowed after 7 days/);
    assert.match(visitors, /Proposed value\s*\(not confirmed by a reviewer\)[\s\S]*Allowed after 12 days/);
    assert.match(visitors, /Proposed by\s*Fictional Editor One/);
    assert.match(visitors, new RegExp(`Provider confirmation · ${SUPPORT.replace(/[()]/g, "\\$&")}`));
    assert.match(visitors, /If confirmed and published: Visits are allowed after 12 days/);
    const phone = await r.locator("#change-waitPhoneUse").innerText();
    assert.match(phone, /No value is recorded, so participants see Not yet confirmed\./);
    assert.match(phone, /Depends on conditions[\s\S]*Note: By arrangement with staff \(fictional\)\./);
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-wait-review-390.png"), fullPage: true });
    await r.locator("#change-waitVisitors").screenshot({ path: path.join(SHOTS, "provider-wait-review-item-390.png") });
    // Without the confirmation of the changed values, the decision is refused and nothing is confirmed.
    for (const key of CHECKS.filter((key2) => key2 !== "CHANGES_AND_EVIDENCE")) await press(r, r.locator(`#check_${key}`), "Space");
    assert.match(await r.locator("label[for=check_CHANGES_AND_EVIDENCE]").innerText(), /I confirm the proposed waiting-period values exactly as shown above, with the support shown/);
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), PUBLISH), 400);
    await r.locator(".error-summary").waitFor();
    assert.equal((await w.db.listingWaitPeriod.findUnique({ where: { listingVersionId_activity: { listingVersionId: row.id, activity: "VISITORS" } } })).days, 7);
    assert.equal((await submissionsOf(w, row.id))[0].outcome, "PENDING");
    // Confirming them publishes exactly those values, with this reviewer and the decision time.
    await press(r, r.locator("#check_CHANGES_AND_EVIDENCE"), "Space");
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), PUBLISH), 200);
    const published = await r.locator(".notice[role=status]").first().innerText();
    assert.match(published, /is published for Canyon Path Residence/);
    assert.match(published, /You confirmed the proposed waiting periods for visitors, phone use, with the support shown, and the typed values now carry your name\./);
    const confirmed = await w.db.listingWaitPeriod.findUnique({ where: { listingVersionId_activity: { listingVersionId: row.id, activity: "VISITORS" } } });
    assert.deepEqual([confirmed.state, confirmed.days, confirmed.reviewedById, confirmed.supportTitle], ["CONFIRMED", 12, await accountOf(w, people.reviewer), SUPPORT]);
    assert.equal(confirmed.reviewedAt.toISOString(), (await submissionsOf(w, row.id))[0].decidedAt.toISOString());
    // Participants now see the change in the profile and in search matching, and none of the private support.
    const publicAfter = await site.text(`/programs/${LOCATION}`);
    assert.ok(publicAfter.includes("Visits are allowed after 12 days"));
    assert.ok(publicAfter.includes(`When phone use is allowed depends on conditions: ${BY_ARRANGEMENT}`));
    assert.equal(publicAfter.includes(SUPPORT), false, "the support stays with the reviewers");
    assert.equal((await site.cards({ waitVisitors: "10" })).includes(CANYON_NAME), false, "twelve days no longer fits a ten-day maximum");
    assert.ok((await site.cards({ waitVisitors: "12" })).includes(CANYON_NAME), "and fits a twelve-day one");
    assert.equal((await publishedRow(w)).id, row.id);
    assert.deepEqual(errors, []);
  });

  it("keeps a limitation while the days change, says what removing it would do, and resets a value, all at phone width", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const base = await publishedRow(w);
    await w.db.listingWaitPeriod.update({ where: { listingVersionId_activity: { listingVersionId: base.id, activity: "WORK_START" } }, data: { note: OVERNIGHT } });
    await w.db.listingFact.update({ where: { listingVersionId_factKey: { listingVersionId: base.id, factKey: "EMPLOYMENT" } }, data: { state: "CONDITIONAL", statement: `Work may begin immediately. ${OVERNIGHT}` } });
    const editorPage = await person(w, people.editor, { viewport: { width: 390, height: 800 } });
    t.after(async () => { await editorPage.context.close(); });
    const errors = [];
    watch(errors, editorPage);
    const d = editorPage.page;
    assert.equal((await startDraft(w, people.editor)).status, 200);
    const row = await openRow(w);
    await d.goto(`${w.inside}${DRAFT}`);
    assert.equal(await noOverflow(d), true);
    assert.deepEqual(await smallTargets(d), [], "controls are comfortable touch targets");

    // The confirmed overnight-shift note is already in the form. Only the days change (from an immediate start to two days).
    assert.equal(await field(d, noteName(WORK.group)).inputValue(), OVERNIGHT);
    await choose(d, WORK, "CONFIRMED");
    await typeInto(d, field(d, daysName(WORK.group)), "2");
    await support(d, w, WORK);
    // Visitors is reset to Not yet confirmed; an indefinite phone value needs its explanation.
    await choose(d, VISITORS, "UNKNOWN");
    await choose(d, PHONE, "INDEFINITE");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 400);
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /Explain the waiting period that has no set end/);
    assert.equal(await currentOf(w, row.id).then((rows) => rows.length), 0, "nothing was saved");
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), noteName(PHONE.group));
    await d.keyboard.type("Personal phones are held until staff approval (fictional).");
    await support(d, w, PHONE);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);

    const work = await d.locator("#change-waitWorkStart").innerText();
    assert.match(work, /Proposed value\s*\(not confirmed by a reviewer\)[\s\S]*May begin after 2 days[\s\S]*Note: Overnight shifts require staff approval \(fictional\)\./);
    assert.match(work, /Now: Work may begin immediately\. Overnight shifts require staff approval \(fictional\)\.\s*If confirmed and published: Work may begin after 2 days\. Overnight shifts require staff approval \(fictional\)\./);
    assert.equal(await d.locator("#waitWorkStart-note-removed").count(), 0, "the limitation is kept, so there is nothing to warn about");
    const visitors = await d.locator("#change-waitVisitors").innerText();
    assert.match(visitors, /Support: none\. A value that is Not yet confirmed has none\./);
    assert.match(visitors, /If confirmed and published: No statement\. It would read Not yet confirmed\./);
    const proposals = await currentOf(w, row.id);
    assert.deepEqual(proposals.map((p) => [p.activity, p.state, p.days]), [["WORK_START", "CONFIRMED", 2], ["VISITORS", "UNKNOWN", null], ["PHONE_USE", "INDEFINITE", null]]);
    assert.equal(proposals.find((p) => p.activity === "WORK_START").note, OVERNIGHT);
    assert.equal(await noOverflow(d), true);
    assert.deepEqual(await smallTargets(d), []);
    await d.screenshot({ path: path.join(SHOTS, "provider-wait-changes-390.png"), fullPage: true });
    await d.locator("#change-waitWorkStart").screenshot({ path: path.join(SHOTS, "provider-wait-change-390.png") });
    await d.locator("#waitWorkStart-group").screenshot({ path: path.join(SHOTS, "provider-wait-form-390.png") });

    // Clearing the note is allowed, but the page says plainly what that does to the public statement.
    await tabTo(d, field(d, noteName(WORK.group)));
    await d.keyboard.press("Control+A");
    await d.keyboard.press("Backspace");
    assert.equal(await field(d, noteName(WORK.group)).inputValue(), "");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    const removed = d.locator("#waitWorkStart-note-removed");
    await removed.waitFor();
    assert.match(await removed.innerText(), /This proposal leaves out the note the confirmed value carries \(Overnight shifts require staff approval \(fictional\)\.\)\. A restriction that is not in the note is not in the public statement either\./);
    // Setting a proposal aside keeps it in the history, and the draft keeps the confirmed value.
    await choose(d, VISITORS, KEEP);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    assert.match(await d.locator("#change-waitVisitors").innerText(), /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(await d.locator("#waitVisitors-history").innerText(), /Not yet confirmed, proposed by Fictional Editor One/);
    assert.equal((await proposalsOf(w, row.id)).filter((p) => p.activity === "VISITORS" && p.withdrawnAt !== null).length, 1);
    assert.deepEqual(errors, []);
  });

  it("proposes, submits and confirms with JavaScript off", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const site = await publicSite(t, w);
    const editorPage = await person(w, people.editor, { viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
    const reviewerPage = await person(w, people.reviewer, { viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
    t.after(async () => { await editorPage.context.close(); await reviewerPage.context.close(); });
    const d = editorPage.page;
    const r = reviewerPage.page;
    assert.equal((await startDraft(w, people.editor)).status, 200);
    const row = await openRow(w);
    await d.goto(`${w.inside}${DRAFT}`);

    await choose(d, OUTINGS, "CONFIRMED");
    await typeInto(d, field(d, daysName(OUTINGS.group)), "10");
    await support(d, w, OUTINGS);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    const [saved] = await proposalsOf(w, row.id);
    assert.deepEqual([saved.activity, saved.state, saved.days, saved.proposedById], ["PERSONAL_OUTINGS", "CONFIRMED", 10, await accountOf(w, people.editor)]);
    assert.match(await d.locator("#change-waitPersonalOutings").innerText(), /Proposed change\. Not confirmed by a reviewer\./);
    await press(d, d.locator("#attest"), "Space");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Submit for review" }), SUBMIT), 200);
    await d.locator("#review-banner").waitFor();

    await r.goto(`${w.inside}/provider/reviews`);
    await press(r, waitingLink(r));
    await r.getByRole("heading", { name: "Review listing changes" }).waitFor();
    assert.match(await r.locator("#change-waitPersonalOutings").innerText(), /Proposed value\s*\(not confirmed by a reviewer\)[\s\S]*Allowed after 10 days/);
    for (const key of CHECKS) await press(r, r.locator(`#check_${key}`), "Space");
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), PUBLISH), 200);
    const wait = await w.db.listingWaitPeriod.findUnique({ where: { listingVersionId_activity: { listingVersionId: row.id, activity: "PERSONAL_OUTINGS" } } });
    assert.deepEqual([wait.state, wait.days, wait.reviewedById], ["CONFIRMED", 10, await accountOf(w, people.reviewer)]);
    assert.ok((await site.text(`/programs/${LOCATION}`)).includes("Personal outings are allowed after 10 days"));
    assert.ok((await site.cards({ waitOutings: "10" })).includes(CANYON_NAME), "ten days fits a ten-day maximum");
    assert.equal((await site.cards({ waitOutings: "9" })).includes(CANYON_NAME), false, "and not a nine-day one");
  });
});
