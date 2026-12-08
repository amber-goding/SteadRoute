// Browser journey for the provider listing draft lifecycle: a listing editor takes a submission back from review
// (validation first, then cancelling, then confirming) while a reviewer at phone width has the review open, and the
// reviewer's old form is refused; the editor then discards a draft at phone width (validation, cancelling,
// confirming) and starts again from the published version. Everything is done with the keyboard. A last journey
// repeats withdraw, discard and start-again with JavaScript off. The app is the real Express app and provider service
// on PGlite through Prisma and the real migrations (the fictional enrollment fixtures), with each person's session
// set as a cookie so the journey does not repeat authenticator enrollment, which other browser files cover.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { web } from "../enrollment-fixture.js";
import { startTestServer } from "../helpers.js";
import { COST, LOCATION, CANYON, WITHDRAW_REASON, openRow, publishedRow, reviewTeam, saveDraft, startDraft, submissionsOf, submitted } from "../provider-review-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";
const DRAFT = `/provider/programs/${CANYON}/listing/${LOCATION}/draft`;
const events = (w) => w.db.listingLifecycleEvent.findMany({ orderBy: { revision: "asc" } });

describe("browser: provider draft withdrawal and discard", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => { await browser?.close(); });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  // Moves keyboard focus to a control with real Tab presses (bounded), the way a keyboard user would.
  async function tabTo(page, locator, limit = 300) {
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
  const person = async (w, actor, options = {}) => {
    const context = await browser.newContext(options);
    await context.addCookies([{ name: COOKIE, value: actor.session, url: w.inside }]);
    return { context, page: await context.newPage() };
  };
  // The public site (search, profile, comparison) reads the same database through the real catalog, with the test clock.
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
  // Every control of the confirmation form (and the link that opens it) is a comfortable touch target.
  const smallTargets = (page) => page.evaluate(() => [...document.querySelectorAll("form input:not([type=hidden]):not([type=checkbox]), form select, form textarea, form button, form label.checkbox-label, a.button")]
    .filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.id || el.name || el.textContent.trim().slice(0, 40)));
  const waitingLink = (page) => page.getByRole("heading", { level: 3 }).getByRole("link", { name: /Bullhead City.*draft 3/ });
  const body = (page) => page.locator("body").innerText();

  it("withdraws a submission by keyboard (validation, cancel, confirm) and refuses the reviewer's open form", async (t) => {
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

    const row = await submitted(w, people);
    assert.equal(row.status, "IN_REVIEW");

    // The reviewer opens the proposal and confirms every required check, ready to publish.
    await r.goto(`${w.inside}/provider/reviews`);
    await press(r, waitingLink(r));
    await r.getByRole("heading", { name: "Review listing changes" }).waitFor();
    assert.match(await r.locator("#change-recurringCost").innerText(), /\$180 a week/);
    for (const key of ["IDENTITY", "ARIZONA_LOCATION", "CATEGORY", "REENTRY_ACCEPTANCE", "CONTACT_OR_SOURCE", "CHANGES_AND_EVIDENCE"]) {
      await press(r, r.locator(`#check_${key}`), "Space");
    }

    // The editor finds the way out on the draft page and opens the confirmation by keyboard.
    await d.goto(`${w.inside}${DRAFT}`);
    assert.match(await d.locator("#review-banner").innerText(), /In review\. Locked against editing\./);
    await press(d, d.getByRole("link", { name: "Withdraw from review…" }));
    await d.getByRole("heading", { level: 1, name: "Withdraw from review" }).waitFor();
    assert.match(await body(d), /Nothing is published/);
    assert.match(await body(d), /Participants keep seeing the published version/);
    await d.screenshot({ path: path.join(SHOTS, "provider-withdraw-confirm-1280.png"), fullPage: true });

    // Nothing entered: both the reason and the confirmation are named, and the links move focus to them.
    await press(d, d.getByRole("button", { name: "Withdraw from review", exact: true }));
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /There is a problem with this withdrawal/);
    assert.match(await summary.innerText(), /Nothing was withdrawn\. Your entries are still in the form\./);
    assert.equal(await summary.getByRole("link").count(), 2);
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), "reason");
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal((await events(w)).length, 0);
    await d.screenshot({ path: path.join(SHOTS, "provider-withdraw-validation-1280.png"), fullPage: true });

    // A reason without the confirmation is still refused, and the reason typed is kept.
    await d.keyboard.type(WITHDRAW_REASON);
    await d.keyboard.press("Enter");
    await d.locator(".error-summary").waitFor();
    assert.equal(await d.locator("#reason").inputValue(), WITHDRAW_REASON);
    assert.equal(await d.locator("#confirm").isChecked(), false);
    assert.match(await d.locator(".error-summary").innerText(), /confirm/i);
    assert.equal(await d.locator("#reason-error").count(), 0, "the reason itself is fine now");
    assert.equal((await openRow(w)).status, "IN_REVIEW");

    // Cancelling goes back to the draft page and changes nothing.
    await press(d, d.getByRole("link", { name: "Cancel and go back to the draft" }));
    await d.locator("#review-banner").waitFor();
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal((await events(w)).length, 0);
    assert.equal((await submissionsOf(w, row.id))[0].outcome, "PENDING");

    // Confirm for real: reason, the checkbox with Space, then the button.
    await press(d, d.getByRole("link", { name: "Withdraw from review…" }));
    await tabTo(d, d.locator("#reason"));
    await d.keyboard.type(WITHDRAW_REASON);
    await press(d, d.locator("#confirm"), "Space");
    assert.equal(await d.locator("#confirm").isChecked(), true);
    await press(d, d.getByRole("button", { name: "Withdraw from review", exact: true }));
    const notice = d.getByRole("status").filter({ hasText: "was withdrawn from review" });
    await notice.waitFor();
    assert.match(await notice.innerText(), /Draft 3 was withdrawn from review\. It is editable again at revision 3\./);
    assert.match(await notice.innerText(), /Nothing was published, and participants still see the published version/);
    assert.match(await d.locator("#withdrawn-banner").innerText(), new RegExp(WITHDRAW_REASON));
    assert.equal(await d.getByRole("button", { name: "Save draft" }).count(), 1);
    assert.equal(await d.getByRole("button", { name: "Submit for review" }).count(), 1);
    assert.match(await d.locator("body").innerText(), /Earlier submissions of draft 3[\s\S]*Withdrawn/);
    await d.screenshot({ path: path.join(SHOTS, "provider-withdrawn-1280.png"), fullPage: true });

    const [event] = await events(w);
    assert.deepEqual([event.action, event.reason, event.confirmed, event.actorPermissionGroup], ["WITHDRAWN", WITHDRAW_REASON, true, "LISTING_EDITOR"]);
    const [first] = await submissionsOf(w, row.id);
    assert.equal(first.outcome, "WITHDRAWN");
    const open = await openRow(w);
    assert.deepEqual([open.id, open.status, open.revision], [row.id, "DRAFT", 3]);

    // Submitting again is a new submission: the accuracy confirmation must be given again.
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /confirm/i);
    assert.equal((await submissionsOf(w, row.id)).length, 1, "nothing new was submitted");
    assert.equal((await openRow(w)).status, "DRAFT");

    // The reviewer's page was opened before the withdrawal: approving from it is refused and explains why.
    await press(r, r.getByRole("button", { name: "Approve publication" }));
    const refused = r.locator(".error-summary");
    await refused.waitFor();
    assert.match(await refused.innerText(), /The editor withdrew these changes from review, so there is nothing to decide/);
    assert.equal((await publishedRow(w)).versionNumber, 2);
    assert.equal((await openRow(w)).status, "DRAFT");
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-review-after-withdrawal-390.png"), fullPage: true });

    // The queue now lists it as withdrawn by the editor (not as a decision), and its page shows no content.
    await r.goto(`${w.inside}/provider/reviews`);
    assert.match(await body(r), /Withdrawn by editors/);
    assert.equal(await waitingLink(r).count(), 0, "it is no longer waiting for review");
    await press(r, r.getByRole("link", { name: /Bullhead City.*draft 3/ }));
    const closed = r.locator("#closed-notice");
    await closed.waitFor();
    assert.match(await closed.innerText(), /The editor withdrew these changes from review\./);
    assert.match(await body(r), /Withdrawn by the editor/);
    assert.equal(await r.getByRole("button", { name: "Approve publication" }).count(), 0);
    assert.equal(await r.getByRole("button", { name: "Return for changes" }).count(), 0);
    assert.doesNotMatch(await body(r), /\$180/, "the withdrawn content is not shown as current");
    assert.equal(await noOverflow(r), true);

    // Participants never saw any of it.
    assert.equal(await site.text(`/programs/${LOCATION}`), publicBefore);
    assert.deepEqual(errors, []);
  });

  it("discards a draft at phone width by keyboard (validation, cancel, confirm) and starts again from the published version", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const site = await publicSite(t, w);
    const editorPage = await person(w, people.editor, { viewport: { width: 390, height: 800 } });
    t.after(async () => { await editorPage.context.close(); });
    const errors = [];
    watch(errors, editorPage);
    const d = editorPage.page;
    const publicBefore = await site.text(`/programs/${LOCATION}`);
    const base = await publishedRow(w);

    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);
    const row = await openRow(w);
    assert.equal(row.recurringCostMinCents, 18000);

    // The way out is on the draft page; it opens the confirmation by keyboard.
    await d.goto(`${w.inside}${DRAFT}`);
    assert.match(await d.locator("#pending-banner").innerText(), /Pending changes\. Not published\./);
    assert.match(await d.locator("#discard").innerText(), /Discarding closes this draft for good/);
    assert.deepEqual((await smallTargets(d)).filter((name) => /Discard this draft/.test(name)), [], "the link that opens the confirmation is a comfortable touch target");
    await press(d, d.getByRole("link", { name: "Discard this draft…" }));
    await d.getByRole("heading", { level: 1, name: "Discard this draft" }).waitFor();
    assert.match(await body(d), /Discarding is final: a discarded draft cannot be reopened/);
    assert.equal(await noOverflow(d), true);
    assert.deepEqual(await smallTargets(d), []);
    await d.screenshot({ path: path.join(SHOTS, "provider-discard-confirm-390.png"), fullPage: true });

    // Nothing entered, then only a reason: each is named and nothing is discarded.
    await press(d, d.getByRole("button", { name: "Discard draft" }));
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /There is a problem with this discard/);
    assert.equal(await d.locator(".error-summary").getByRole("link").count(), 2);
    assert.equal(await noOverflow(d), true);
    await d.screenshot({ path: path.join(SHOTS, "provider-discard-validation-390.png"), fullPage: true });
    await tabTo(d, d.locator(".error-summary").getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), "reason");
    await d.keyboard.type("Fictional: not needed");
    await d.keyboard.press("Enter");
    await d.locator(".error-summary").waitFor();
    assert.equal(await d.locator("#reason").inputValue(), "Fictional: not needed");
    assert.equal(await d.locator("#confirm").isChecked(), false);
    assert.equal((await openRow(w)).status, "DRAFT");
    assert.equal((await events(w)).length, 0);

    // Cancel: back on the draft page with the draft intact and editable.
    await press(d, d.getByRole("link", { name: "Cancel and go back to the draft" }));
    await d.locator("#pending-banner").waitFor();
    assert.equal(await d.getByRole("button", { name: "Save draft" }).count(), 1);
    const kept = await openRow(w);
    assert.deepEqual([kept.id, kept.status, kept.revision], [row.id, "DRAFT", row.revision]);
    assert.equal((await events(w)).length, 0);

    // Confirm: reason, checkbox by Space, button by Enter.
    await press(d, d.getByRole("link", { name: "Discard this draft…" }));
    await tabTo(d, d.locator("#reason"));
    await d.keyboard.type("Fictional: this change is not needed any more");
    await press(d, d.locator("#confirm"), "Space");
    await press(d, d.getByRole("button", { name: "Discard draft" }));
    const notice = d.getByRole("status").filter({ hasText: "was discarded" });
    await notice.waitFor();
    assert.match(await notice.innerText(), /Draft 3 was discarded\. Nothing was published, and participants still see the published version\./);
    assert.match(await notice.innerText(), /You can start a new draft from the current published version/);

    // The draft page now shows no draft and nothing of the discarded content as current; its record is metadata only.
    assert.equal(await d.getByRole("button", { name: "Save draft" }).count(), 0);
    assert.match(await d.locator("body").innerText(), /No draft yet\./);
    assert.match(await d.locator("body").innerText(), /Nothing from an earlier discarded draft/);
    assert.match(await d.locator("#closed-title").innerText(), /Discarded drafts/);
    assert.doesNotMatch(await body(d), /\$180/, "the discarded content is not shown as current");
    assert.equal(await noOverflow(d), true);
    await d.screenshot({ path: path.join(SHOTS, "provider-discarded-390.png"), fullPage: true });
    const [event] = await events(w);
    assert.deepEqual([event.action, event.confirmed, event.actorPermissionGroup, event.submissionId], ["DISCARDED", true, "LISTING_EDITOR", null]);
    const closed = await w.db.listingVersion.findUnique({ where: { id: row.id } });
    assert.equal(closed.status, "DISCARDED");
    assert.equal(await openRow(w), null, "the open-draft slot is released");

    // Start again from the published version: nothing from the discarded draft comes with it.
    await press(d, d.getByRole("button", { name: "Start a draft from version 2" }));
    await d.locator("#pending-banner").waitFor();
    const fresh = await openRow(w);
    assert.notEqual(fresh.id, row.id);
    assert.deepEqual([fresh.status, fresh.baseVersionId, fresh.recurringCostMinCents], ["DRAFT", base.id, base.recurringCostMinCents]);
    assert.equal(await w.db.listingLifecycleEvent.count({ where: { listingVersionId: fresh.id } }), 0, "no lifecycle record is carried over");
    // The new draft has none of the discarded draft's changes: there is nothing to submit yet, and it can be edited.
    assert.match(await d.locator("#submit").innerText(), /Nothing to review yet: this draft has no changes from its base version/);
    assert.equal(await d.getByRole("button", { name: "Submit for review" }).count(), 0);
    assert.equal(await d.getByRole("button", { name: "Save draft" }).count(), 1);
    assert.doesNotMatch(await body(d), /\$180/);
    assert.equal(await noOverflow(d), true);
    await d.screenshot({ path: path.join(SHOTS, "provider-started-again-390.png"), fullPage: true });
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: row.id } })).status, "DISCARDED", "the old draft stays closed");

    // Participants saw nothing of any of it.
    assert.equal(await site.text(`/programs/${LOCATION}`), publicBefore);
    assert.deepEqual(errors, []);
  });

  it("withdraws, discards and starts again with JavaScript off", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const site = await publicSite(t, w);
    const editorPage = await person(w, people.editor, { viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
    t.after(async () => { await editorPage.context.close(); });
    const d = editorPage.page;
    const publicBefore = await site.text(`/programs/${LOCATION}`);
    const row = await submitted(w, people);

    // Withdraw: refused empty, then confirmed.
    await d.goto(`${w.inside}${DRAFT}`);
    await d.getByRole("link", { name: "Withdraw from review…" }).click();
    await d.getByRole("button", { name: "Withdraw from review", exact: true }).click();
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /Nothing was withdrawn/);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    await d.getByLabel(/^Reason for withdrawing/).fill(WITHDRAW_REASON);
    await d.getByLabel(/I confirm I want to withdraw draft 3 from review/).check();
    await d.getByRole("button", { name: "Withdraw from review", exact: true }).click();
    await d.getByRole("status").filter({ hasText: "was withdrawn from review" }).waitFor();
    assert.deepEqual([(await openRow(w)).status, (await submissionsOf(w, row.id))[0].outcome], ["DRAFT", "WITHDRAWN"]);

    // Discard: cancelled once, then confirmed.
    await d.getByRole("link", { name: "Discard this draft…" }).click();
    await d.getByRole("link", { name: "Cancel and go back to the draft" }).click();
    await d.locator("#withdrawn-banner").waitFor();
    assert.equal((await openRow(w)).status, "DRAFT");
    await d.getByRole("link", { name: "Discard this draft…" }).click();
    await d.getByRole("button", { name: "Discard draft" }).click();
    await d.locator(".error-summary").waitFor();
    assert.match(await d.locator(".error-summary").innerText(), /Nothing was discarded/);
    await d.getByLabel(/^Reason for discarding/).fill("Fictional: this change is not needed any more");
    await d.getByLabel(/I confirm I want to discard draft 3/).check();
    await d.getByRole("button", { name: "Discard draft" }).click();
    await d.getByRole("status").filter({ hasText: "was discarded" }).waitFor();
    assert.equal(await openRow(w), null);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: row.id } })).status, "DISCARDED");
    assert.deepEqual((await events(w)).map((e) => e.action), ["WITHDRAWN", "DISCARDED"]);

    // Start again from the published version.
    await d.getByRole("button", { name: "Start a draft from version 2" }).click();
    await d.locator("#pending-banner").waitFor();
    const fresh = await openRow(w);
    assert.notEqual(fresh.id, row.id);
    assert.equal(fresh.recurringCostMinCents, (await publishedRow(w)).recurringCostMinCents);
    assert.equal(await site.text(`/programs/${LOCATION}`), publicBefore);
  });
});
