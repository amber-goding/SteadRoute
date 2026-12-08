// Browser journey for publication review of provider listing drafts: a listing editor submits a saved draft for
// review with evidence (validation errors first), a different designated reviewer at phone width reads the
// proposal, is refused when the required checks are not confirmed, returns the draft with a reason, the editor
// revises and resubmits, and the reviewer publishes it, after which the public profile shows only the approved
// version. Everything is done with the keyboard. A second journey repeats submit and publish with JavaScript off.
// The app is the real Express app and provider service on PGlite through Prisma and the real migrations (the
// fictional enrollment fixtures), with each person's session set as a cookie so the journey does not repeat
// authenticator enrollment, which other browser files cover.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { web } from "../enrollment-fixture.js";
import { startTestServer } from "../helpers.js";
import { COST, LOCATION, CANYON, openRow, phoenixDay, publishedRow, reviewTeam, saveDraft, startDraft, submissionsOf } from "../provider-review-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";
const DRAFT = `/provider/programs/${CANYON}/listing/${LOCATION}/draft`;

describe("browser: provider publication review", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => { await browser?.close(); });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  // Moves keyboard focus to a control with real Tab presses (bounded), the way a keyboard user would.
  async function tabTo(page, locator, limit = 200) {
    const handle = await locator.elementHandle();
    for (let i = 0; i < limit; i++) {
      if (await page.evaluate((el) => document.activeElement === el, handle)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail("could not reach the control by keyboard");
  }
  async function fillByKeyboard(page, locator, text) {
    await tabTo(page, locator);
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(text);
  }
  async function press(page, locator, key = "Enter") {
    await tabTo(page, locator);
    await page.keyboard.press(key);
  }
  const person = async (w, actor, options = {}) => {
    const context = await browser.newContext(options);
    await context.addCookies([{ name: COOKIE, value: actor.session, url: w.inside }]);
    return { context, page: await context.newPage() };
  };
  // The public site (search, profile, comparison) reads the same database through the real catalog, with the test clock.
  async function publicSite(t, w) {
    const pub = await startTestServer({ catalog: createDatabaseCatalog(async () => w.db, { clock: () => w.now() }) });
    t.after(pub.close);
    return { text: async (path) => (await fetch(`${pub.baseUrl}${path}`)).text() };
  }
  // The queue also lists a decided submission for the same draft, so look only at the waiting row (an h3).
  const waitingLink = (page) => page.getByRole("heading", { level: 3 }).getByRole("link", { name: /Bullhead City.*draft 3/ });
  const watch = (errors, ...pages) => {
    for (const { page } of pages) {
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("requestfailed", (r) => errors.push(r.url()));
    }
  };
  // The draft page also has the reentry acceptance proposal's support fields, with the same labels, in their own named
  // group. A changed cost's support is looked up only inside its own group.
  const costSupport = (page) => page.getByRole("group", { name: /^Support for: Mandatory/ });
  // Fills the one evidence group a changed cost needs.
  async function recordEvidence(page, w, { type, title, url = "" }) {
    const group = costSupport(page);
    const select = group.getByLabel("What supports it", { exact: true });
    await tabTo(page, select);
    await select.selectOption(type);
    await fillByKeyboard(page, group.getByLabel("Describe the source"), title);
    if (url) await fillByKeyboard(page, group.getByLabel("Public web address (public sources only)"), url);
    await fillByKeyboard(page, group.getByLabel("Date of the confirmation or of viewing the source"), phoenixDay(w.now()));
  }

  it("submit with evidence, review at phone width, return, resubmit and publish by keyboard", async (t) => {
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

    // A saved draft changing the weekly cost (starting and saving a draft is covered by its own browser file).
    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);

    // The editor opens the draft and tries to submit with nothing recorded: every missing entry is named.
    await d.goto(`${w.inside}${DRAFT}`);
    assert.match(await d.locator("#pending-banner").innerText(), /Pending changes\. Not published\./);
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /Nothing was saved or submitted/);
    assert.equal(await d.getByRole("button", { name: "Save draft" }).count(), 1);
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), "evidence_recurringCost_type");
    assert.equal((await openRow(w)).status, "DRAFT");
    await d.screenshot({ path: path.join(SHOTS, "provider-submit-validation-1280.png"), fullPage: true });

    // Evidence recorded but the accuracy attestation left out: still refused, and what was typed is kept.
    await recordEvidence(d, w, { type: "PROVIDER_CONFIRMATION", title: "Rate sheet from the program office (fictional)" });
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /confirm/i);
    assert.equal(await costSupport(d).getByLabel("Describe the source").inputValue(), "Rate sheet from the program office (fictional)");
    assert.equal(await costSupport(d).getByLabel("What supports it", { exact: true }).inputValue(), "PROVIDER_CONFIRMATION");
    assert.equal((await openRow(w)).status, "DRAFT");

    // Attest and submit: the draft locks and shows its read-only state.
    await press(d, d.getByLabel(/I confirm these changes are accurate/), "Space");
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    const submittedNotice = d.getByRole("status").filter({ hasText: "submitted for review" });
    await submittedNotice.waitFor();
    assert.match(await submittedNotice.innerText(), /locked while it is reviewed/);
    assert.match(await d.locator("body").innerText(), /In review\. Locked against editing\./);
    assert.equal(await d.getByRole("button", { name: "Save draft" }).count(), 0);
    assert.equal(await d.getByRole("button", { name: "Submit for review" }).count(), 0);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    await d.screenshot({ path: path.join(SHOTS, "provider-in-review-1280.png"), fullPage: true });

    // The reviewer (a different person, at phone width) finds it in the queue and reads the proposal.
    await r.goto(`${w.inside}/provider/reviews`);
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-review-queue-390.png"), fullPage: true });
    await press(r, waitingLink(r));
    await r.getByRole("heading", { name: "Review listing changes" }).waitFor();
    // The exact version under review is on the page, read-only, with a keyboard way past it to the checks.
    const exact = await r.locator("#snapshot").innerText();
    assert.match(exact, /Read-only\. This is version 3, revision \d+/);
    assert.match(exact, /Reentry acceptance, recorded value\s+Accepts people returning from incarceration/);
    assert.match(exact, /Recorded for the proposed value/);
    await press(r, r.getByRole("link", { name: "Skip to the confirmation" }));
    assert.equal(await activeId(r), "checks-title");
    const change = r.locator("#change-recurringCost");
    const text = await change.innerText();
    assert.match(text, /\$180 a week/);
    assert.match(text, /Base version 2[\s\S]*\$175 a week/);
    assert.match(text, /Proposed by\s+Fictional Editor One/);
    assert.match(text, /Provider confirmation · Rate sheet from the program office \(fictional\)/);
    assert.match(await r.locator("body").innerText(), /Published now[\s\S]*Version 2/);
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-review-detail-390.png"), fullPage: true });

    // Approving without confirming the checks publishes nothing and names each check.
    await press(r, r.getByRole("button", { name: "Approve publication" }));
    const refused = r.locator(".error-summary");
    await refused.waitFor();
    assert.match(await refused.innerText(), /Nothing was published or returned/);
    await tabTo(r, refused.getByRole("link").first());
    await r.keyboard.press("Enter");
    assert.equal(await activeId(r), "check_IDENTITY");
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal((await publishedRow(w)).versionNumber, 2);
    assert.equal(await noOverflow(r), true);

    // Returning needs a reason; with one, the draft goes back to the editors.
    await press(r, r.getByRole("button", { name: "Return for changes" }));
    await r.locator(".error-summary").waitFor();
    assert.match(await r.locator(".error-summary").innerText(), /Enter a reason/);
    await tabTo(r, r.locator(".error-summary").getByRole("link", { name: /Enter a reason/ }));
    await r.keyboard.press("Enter");
    assert.equal(await activeId(r), "reason");
    await r.keyboard.type("Please confirm the weekly amount with the office.");
    await r.keyboard.press("Enter");
    const returnedNotice = r.getByRole("status").filter({ hasText: "Changes requested for draft 3" });
    await returnedNotice.waitFor();
    assert.match(await returnedNotice.innerText(), /participants still see the published version/);
    assert.match(await r.locator("body").innerText(), /Review history[\s\S]*Changes requested[\s\S]*Please confirm the weekly amount/);
    assert.equal((await openRow(w)).status, "DRAFT");

    // The editor sees the reason, revises the amount, saves, and resubmits: the old evidence is for the old value.
    await d.goto(`${w.inside}${DRAFT}`);
    assert.match(await d.locator("#returned-banner").innerText(), /Please confirm the weekly amount with the office\./);
    await fillByKeyboard(d, d.getByLabel(/^Amount, or lowest amount if it varies/), "185");
    await press(d, d.getByRole("button", { name: "Save draft" }));
    await d.getByRole("status").filter({ hasText: "Draft saved" }).waitFor();
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /evidence|supports|source/i);
    await recordEvidence(d, w, { type: "PUBLIC_WEBPAGE", title: "Published rate page (fictional)", url: "https://canyon-path.fictional-demo.example/rates" });
    await press(d, d.getByLabel(/I confirm these changes are accurate/), "Space");
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await d.getByRole("status").filter({ hasText: "submitted for review" }).waitFor();
    assert.equal((await openRow(w)).status, "IN_REVIEW");

    // The reviewer reads the resubmission: new value, new evidence, and the earlier evidence kept only as history.
    await r.goto(`${w.inside}/provider/reviews`);
    await press(r, waitingLink(r));
    const second =await r.locator("#change-recurringCost").innerText();
    assert.match(second, /\$185 a week/);
    assert.match(second, /Public web page · Published rate page \(fictional\)/);
    assert.match(second, /canyon-path\.fictional-demo\.example\/rates/);
    assert.match(second, /1 earlier evidence record for a different value/);
    assert.match(await r.locator("body").innerText(), /Review history[\s\S]*Waiting for review[\s\S]*Changes requested/);

    // Public pages still show the published version while it waits.
    const waiting = await site.text(`/programs/${LOCATION}`);
    assert.equal(waiting.includes("$185"), false);

    // Confirm each required check with the keyboard, then publish.
    for (const key of ["IDENTITY", "ARIZONA_LOCATION", "CATEGORY", "REENTRY_ACCEPTANCE", "CONTACT_OR_SOURCE", "CHANGES_AND_EVIDENCE"]) {
      await press(r, r.locator(`#check_${key}`), "Space");
      assert.equal(await r.locator(`#check_${key}`).isChecked(), true);
    }
    // Touch targets of the phone review form are at least 44 px.
    const small = await r.evaluate(() => [...document.querySelectorAll("form input:not([type=hidden]):not([type=checkbox]), form select, form textarea, form button, form label.checkbox-label")]
      .filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.id || el.name || el.textContent.slice(0, 40)));
    assert.deepEqual(small, []);
    await press(r, r.getByRole("button", { name: "Approve publication" }));
    const publishedNotice = r.getByRole("status").filter({ hasText: "is published for" });
    await publishedNotice.waitFor();
    assert.match(await publishedNotice.innerText(), /Version 3 is published for .*replacing version 2/);
    assert.match(await publishedNotice.innerText(), /Participation and inquiry and application settings are unchanged/);
    assert.match(await r.locator("body").innerText(), /Review history[\s\S]*Published[\s\S]*Changes requested/);
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-review-published-390.png"), fullPage: true });

    // Exactly the reviewed version is published and the old one superseded; the public profile shows only it.
    const now = await publishedRow(w);
    assert.equal(now.versionNumber, 3);
    assert.equal(now.recurringCostMinCents, 18500);
    assert.equal((await w.db.listingVersion.findFirst({ where: { programLocationId: LOCATION, versionNumber: 2 } })).status, "SUPERSEDED");
    assert.equal(await openRow(w), null);
    const publicPage = await site.text(`/programs/${LOCATION}`);
    assert.equal(publicPage.includes("$185"), true);
    assert.equal(publicPage.includes("$175"), false);
    assert.equal(publicPage.includes("Please confirm the weekly amount"), false);
    assert.deepEqual(errors, []);
  });

  it("confirms the whole listing against the exact version shown, by keyboard at phone width, and must confirm again after it changes", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const editorPage = await person(w, people.editor, { viewport: { width: 390, height: 800 } });
    t.after(async () => { await editorPage.context.close(); });
    const errors = [];
    watch(errors, editorPage);
    const d = editorPage.page;
    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);
    const row = await openRow(w);

    // The exact version is shown read-only, as real headings and lists, before the confirmation it binds.
    await d.goto(`${w.inside}${DRAFT}`);
    const snapshot = d.locator("#snapshot");
    await snapshot.waitFor();
    assert.match(await snapshot.innerText(), new RegExp(`Read-only\\. This is version ${row.versionNumber}, revision ${row.revision}`));
    assert.ok((await snapshot.getByRole("heading", { level: 4 }).count()) >= 10);
    assert.equal(await snapshot.locator("input, select, textarea, button").count(), 0, "nothing in it can be edited");
    assert.equal(await noOverflow(d), true);
    await d.screenshot({ path: path.join(SHOTS, "provider-whole-snapshot-390.png"), fullPage: true });
    await press(d, d.getByRole("link", { name: "Skip to the confirmation" }));
    assert.equal(await activeId(d), "whole");

    // Evidence, the whole-listing confirmation and the attestation. Then the listing changes under the editor.
    await recordEvidence(d, w, { type: "PROVIDER_CONFIRMATION", title: "Rate sheet from the program office (fictional)" });
    await press(d, d.getByLabel(/I also confirm the whole listing/), "Space");
    await press(d, d.getByLabel(/I confirm these changes are accurate/), "Space");
    const wait = await w.db.listingWaitPeriod.findFirst({ where: { listingVersionId: row.id, state: "CONFIRMED" } });
    await w.db.listingWaitPeriod.update({ where: { id: wait.id }, data: { days: wait.days + 1 } });
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /listing details shown to you have changed/);
    assert.equal((await openRow(w)).status, "DRAFT");
    assert.equal((await submissionsOf(w, row.id)).length, 0);
    assert.equal(await d.getByLabel(/I also confirm the whole listing/).isChecked(), false, "the confirmation must be given again");
    assert.equal(await d.getByLabel(/I confirm these changes are accurate/).isChecked(), true, "the rest of what was typed is kept");
    assert.equal(await costSupport(d).getByLabel("Describe the source").inputValue(), "Rate sheet from the program office (fictional)");
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), "whole");

    // Confirm again against the version now shown, then submit.
    await d.keyboard.press("Space");
    assert.equal(await d.getByLabel(/I also confirm the whole listing/).isChecked(), true);
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await d.getByRole("status").filter({ hasText: "submitted for review" }).waitFor();
    const [submission] = await submissionsOf(w, row.id);
    assert.equal(submission.confirmsWholeListing, true);
    assert.match(submission.confirmedSnapshotDigest, /^[0-9a-f]{64}$/);
    assert.deepEqual(errors, []);
  });

  it("submits and publishes with JavaScript off", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const site = await publicSite(t, w);
    const editorPage = await person(w, people.editor, { viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
    const reviewerPage = await person(w, people.reviewer, { viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
    t.after(async () => { await editorPage.context.close(); await reviewerPage.context.close(); });
    const d = editorPage.page;
    const r = reviewerPage.page;
    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);

    await d.goto(`${w.inside}${DRAFT}`);
    await d.getByRole("button", { name: "Submit for review" }).click();
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /Nothing was saved or submitted/);
    await costSupport(d).getByLabel("What supports it", { exact: true }).selectOption("PROVIDER_CONFIRMATION");
    await costSupport(d).getByLabel("Describe the source").fill("Rate sheet from the program office (fictional)");
    await costSupport(d).getByLabel("Date of the confirmation or of viewing the source").fill(phoenixDay(w.now()));
    await d.getByLabel(/I confirm these changes are accurate/).check();
    await d.getByRole("button", { name: "Submit for review" }).click();
    await d.getByRole("status").filter({ hasText: "submitted for review" }).waitFor();
    assert.equal((await openRow(w)).status, "IN_REVIEW");

    await r.goto(`${w.inside}/provider/reviews`);
    await waitingLink(r).click();
    await r.getByRole("button", { name: "Approve publication" }).click();
    await r.locator(".error-summary").waitFor();
    assert.match(await r.locator(".error-summary").innerText(), /Nothing was published or returned/);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    for (const label of [/I confirmed: /, /I reviewed the changed information/]) {
      for (const box of await r.getByLabel(label).all()) await box.check();
    }
    await r.getByRole("button", { name: "Approve publication" }).click();
    await r.getByRole("status").filter({ hasText: "is published for" }).waitFor();
    assert.equal((await publishedRow(w)).versionNumber, 3);
    assert.equal((await publishedRow(w)).recurringCostMinCents, 18000);
    const publicPage = await site.text(`/programs/${LOCATION}`);
    assert.equal(publicPage.includes("$180"), true);
  });
});
