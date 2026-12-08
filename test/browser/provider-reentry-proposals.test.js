// Browser journey for manual reentry acceptance proposals: a listing editor proposes a value in the draft form (validation
// first, then a supported "accepts, depending on conditions" proposal), submits it, and a designated reviewer at phone
// width reads the previous confirmed value next to the proposal and confirms the exact value, which then reaches
// participants as the same wording. A second journey proposes a negative value at phone width and reads why publication
// is blocked, then sets it aside. A last journey repeats propose, submit and confirm with JavaScript off. Everything is
// done with the keyboard. The app is the real Express app and provider service on PGlite through Prisma and the real
// migrations (the fictional enrollment fixtures), with each person's session set as a cookie so the journey does not
// repeat authenticator enrollment, which other browser files cover.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { CHOICE, CONDITIONS, KEEP, supportName } from "../../src/provider/listing-reentry.js";
import { web } from "../enrollment-fixture.js";
import { startTestServer } from "../helpers.js";
import { CANYON, LOCATION, openRow, phoenixDay, reviewTeam, startDraft, submissionsOf } from "../provider-review-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";
const DRAFT = `/provider/programs/${CANYON}/listing/${LOCATION}/draft`;
const CONDITION = "A referral from a case manager is needed (fictional)";
const SUPPORT = "Office letter about reentry acceptance (fictional)";
const WORDING = "Accepts people returning from incarceration";
const CHECKS = ["IDENTITY", "ARIZONA_LOCATION", "CATEGORY", "REENTRY_ACCEPTANCE", "CONTACT_OR_SOURCE", "CHANGES_AND_EVIDENCE"];
const proposalsOf = (w, versionId) => w.db.listingReentryProposal.findMany({ where: { listingVersionId: versionId }, orderBy: [{ proposedAt: "asc" }, { id: "asc" }] });

describe("browser: reentry acceptance proposals", () => {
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
  async function tabTo(page, locator, limit = 400) {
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
  // Chooses a reentry value as a keyboard user does: Tab to the radio group, then the arrow keys inside it.
  async function choose(page, value) {
    await tabTo(page, page.locator(`input[name="${CHOICE}"]:checked`));
    for (let i = 0; i < 8 && !(await field(page, `${CHOICE}-${value}`).isChecked()); i++) await page.keyboard.press("ArrowDown");
    assert.equal(await field(page, `${CHOICE}-${value}`).isChecked(), true, `chose ${value}`);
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
    return { text: async (route) => (await fetch(`${pub.baseUrl}${route}`)).text() };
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
  const body = (page) => page.locator("body").innerText();
  const accountOf = async (w, person2) => (await w.db.account.findUnique({ where: { organizationalEmail: person2.email } })).id;

  // Fills the support fields with the keyboard (the section below the conditions).
  async function support(page, w, title = SUPPORT) {
    await pick(page, field(page, supportName("type")), "Provider");
    await typeInto(page, field(page, supportName("title")), title);
    await typeInto(page, field(page, supportName("date")), phoenixDay(w.now()));
  }

  it("proposes a value by keyboard (validation first), submits it, and a reviewer at phone width confirms the exact value", async (t) => {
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
    assert.ok(publicBefore.includes(WORDING));

    assert.equal((await startDraft(w, people.editor)).status, 200);
    const row = await openRow(w);
    await d.goto(`${w.inside}${DRAFT}`);
    // The reentry section shows the last confirmed value and its reviewer, apart from the (absent) proposal.
    const change = d.locator("#change-reentryAcceptance");
    assert.match(await change.innerText(), /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(await change.innerText(), /Confirmed by Fictional SteadRoute Reviewer/);
    assert.equal(await d.locator("#reentry-group legend").innerText(), "Reentry acceptance (a proposal for a reviewer to confirm)");
    assert.equal(await field(d, `${CHOICE}-${KEEP}`).isChecked(), true, "the form starts by keeping the confirmed value");

    // Choosing "depending on conditions" with no conditions or support names what is missing, and focus follows the links.
    await choose(d, "ACCEPTS_WITH_CONDITIONS");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 400);
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /There is a problem with this draft/);
    assert.match(await summary.innerText(), /State the conditions\./);
    assert.ok((await summary.getByRole("link").count()) >= 4, "the conditions and each missing support field are named");
    assert.equal(await field(d, `${CHOICE}-ACCEPTS_WITH_CONDITIONS`).isChecked(), true, "the choice is kept");
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), CONDITIONS);
    assert.deepEqual(await proposalsOf(w, row.id), []);
    await d.screenshot({ path: path.join(SHOTS, "provider-reentry-validation-1280.png"), fullPage: true });

    // Conditions and support typed by keyboard; the save records a proposal, not a confirmed value.
    await d.keyboard.type(CONDITION);
    await support(d, w);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    assert.match(await d.locator(".notice[role=status]").first().innerText(), /Draft saved\. Changed: Reentry acceptance\./);
    assert.match(await d.locator(".notice[role=status]").first().innerText(), /not confirmed until a designated reviewer who did not propose it confirms it/);
    const [saved] = await proposalsOf(w, row.id);
    assert.deepEqual([saved.acceptance, saved.conditions, saved.supportTitle, saved.proposedById], ["ACCEPTS_WITH_CONDITIONS", CONDITION, SUPPORT, await accountOf(w, people.editor)]);
    const text = await d.locator("#change-reentryAcceptance").innerText();
    assert.match(text, /Proposed change\. Not confirmed by a reviewer\./);
    assert.match(text, /Proposed by Fictional Editor One/);
    assert.match(text, /Last confirmed value[\s\S]*Confirmed by Fictional SteadRoute Reviewer/);
    assert.match(text, new RegExp(`If confirmed and published: ${WORDING}, depending on these conditions: A referral`));
    assert.equal(await noOverflow(d), true);
    await d.screenshot({ path: path.join(SHOTS, "provider-reentry-proposed-1280.png"), fullPage: true });
    await d.locator("#change-reentryAcceptance").screenshot({ path: path.join(SHOTS, "provider-reentry-change-1280.png") });
    await d.locator("#reentry-group").screenshot({ path: path.join(SHOTS, "provider-reentry-form-1280.png") });
    assert.equal((await site.text(`/programs/${LOCATION}`)), publicBefore, "participants still read the published version");

    // Submit for review: the attestation by keyboard.
    await press(d, d.locator("#attest"), "Space");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Submit for review" }), SUBMIT), 200);
    await d.locator("#review-banner").waitFor();
    assert.match(await d.locator("#change-reentryAcceptance").innerText(), /Proposal submitted for review\. Not confirmed by a reviewer\./);
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual([submission.changedFields, submission.outcome], [["reentryAcceptance"], "PENDING"]);

    // The reviewer at phone width reads the previous confirmed value next to the proposal.
    await r.goto(`${w.inside}/provider/reviews`);
    await press(r, waitingLink(r));
    await r.getByRole("heading", { name: "Review listing changes" }).waitFor();
    const item = await r.locator("#change-reentryAcceptance").innerText();
    assert.match(item, /Last confirmed value, base version 2/);
    assert.match(item, /Confirmed by Fictional SteadRoute Reviewer/);
    assert.match(item, /Proposed value\s*\(not confirmed by a reviewer\)[\s\S]*depending on conditions[\s\S]*A referral from a case manager/);
    assert.match(item, /Proposed by\s*Fictional Editor One/);
    assert.match(item, new RegExp(`Provider confirmation · ${SUPPORT.replace(/[()]/g, "\\$&")}`));
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-reentry-review-390.png"), fullPage: true });
    await r.locator("#change-reentryAcceptance").screenshot({ path: path.join(SHOTS, "provider-reentry-review-item-390.png") });
    // Without the reviewer's confirmation of the exact value, the decision is refused and nothing is confirmed.
    for (const key of CHECKS.filter((key2) => key2 !== "REENTRY_ACCEPTANCE")) await press(r, r.locator(`#check_${key}`), "Space");
    assert.match(await r.locator("label[for=check_REENTRY_ACCEPTANCE]").innerText(), /I confirm this exact proposed value as the listing's reentry acceptance, with the support shown/);
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), PUBLISH), 400);
    await r.locator(".error-summary").waitFor();
    assert.equal((await w.db.listingReentryFact.findUnique({ where: { listingVersionId: row.id } })).reviewedById, ids.accounts.reviewer);
    assert.equal((await submissionsOf(w, row.id))[0].outcome, "PENDING");
    // Confirming it publishes exactly that value, with this reviewer and the decision time.
    await press(r, r.locator("#check_REENTRY_ACCEPTANCE"), "Space");
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), PUBLISH), 200);
    assert.match(await r.locator(".notice[role=status]").first().innerText(), /is published for Canyon Path Residence/);
    assert.match(await r.locator(".notice[role=status]").first().innerText(), /participants now read: Accepts people returning from incarceration, depending on these conditions/);
    const fact = await w.db.listingReentryFact.findUnique({ where: { listingVersionId: row.id } });
    assert.deepEqual([fact.acceptance, fact.conditions, fact.reviewedById], ["ACCEPTS_WITH_CONDITIONS", CONDITION, await accountOf(w, people.reviewer)]);
    assert.equal(fact.reviewedAt.toISOString(), (await submissionsOf(w, row.id))[0].decidedAt.toISOString());
    const publicAfter = await site.text(`/programs/${LOCATION}`);
    assert.ok(publicAfter.includes(`${WORDING}, depending on these conditions: ${CONDITION}`));
    assert.equal(publicAfter.includes(SUPPORT), false, "the support stays with the reviewers");
    assert.deepEqual(errors, []);
  });

  it("explains at phone width why a negative proposal can't be published, and sets it aside by keyboard", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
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

    await choose(d, "DOES_NOT_ACCEPT");
    await support(d, w);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    // Saved as a proposal, with the plain explanation of what it can't do.
    const blocked = d.locator("#reentry-blocked");
    await blocked.waitFor();
    assert.match(await blocked.innerText(), /Publication is blocked for this proposal\./);
    assert.match(await blocked.innerText(), /does not accept people returning from incarceration\. It can be saved, but it can't be submitted or published here/);
    assert.match(await d.locator("#submit").innerText(), /To submit this draft's other changes without the reentry proposal/);
    assert.equal(await d.locator("#submit form").count(), 0, "there is nothing to submit");
    assert.equal(await noOverflow(d), true);
    assert.deepEqual(await smallTargets(d), []);
    await d.screenshot({ path: path.join(SHOTS, "provider-reentry-blocked-390.png"), fullPage: true });
    await d.locator("#change-reentryAcceptance").screenshot({ path: path.join(SHOTS, "provider-reentry-change-390.png") });
    await d.locator("#reentry-group").screenshot({ path: path.join(SHOTS, "provider-reentry-form-390.png") });
    assert.equal((await proposalsOf(w, row.id)).length, 1);
    assert.equal((await submissionsOf(w, row.id)).length, 0);

    // Setting it aside: keep the confirmed value and save. The proposal is kept as history, and the draft can proceed.
    await choose(d, KEEP);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    assert.match(await d.locator("#change-reentryAcceptance").innerText(), /No proposal\. This draft keeps the last confirmed value\./);
    assert.match(await d.locator("#reentry-history").innerText(), /Does not accept people returning from incarceration, proposed by Fictional Editor One/);
    const [kept] = await proposalsOf(w, row.id);
    assert.notEqual(kept.withdrawnAt, null);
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

    await choose(d, "ACCEPTS");
    await support(d, w);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), SAVE), 200);
    const [saved] = await proposalsOf(w, row.id);
    assert.deepEqual([saved.acceptance, saved.conditions, saved.proposedById], ["ACCEPTS", null, await accountOf(w, people.editor)]);
    assert.match(await d.locator("#change-reentryAcceptance").innerText(), /Proposed change\. Not confirmed by a reviewer\./);
    await press(d, d.locator("#attest"), "Space");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Submit for review" }), SUBMIT), 200);
    await d.locator("#review-banner").waitFor();

    await r.goto(`${w.inside}/provider/reviews`);
    await press(r, waitingLink(r));
    await r.getByRole("heading", { name: "Review listing changes" }).waitFor();
    assert.match(await r.locator("#change-reentryAcceptance").innerText(), /Proposed value\s*\(not confirmed by a reviewer\)/);
    for (const key of CHECKS) await press(r, r.locator(`#check_${key}`), "Space");
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), PUBLISH), 200);
    const fact = await w.db.listingReentryFact.findUnique({ where: { listingVersionId: row.id } });
    assert.deepEqual([fact.acceptance, fact.reviewedById], ["ACCEPTS", await accountOf(w, people.reviewer)]);
    assert.ok((await site.text(`/programs/${LOCATION}`)).includes(WORDING));
  });
});
