// Browser journey for planning information, Your information and the read-only review on the hosted web address
// (PGlite, fictional seed, Canyon Path's form published through the ordinary editor and reviewer routes; see
// test/application-drafts-fixture.js for the labeled fixtures). Keyboard only, at phone width with JavaScript on:
// update planning information, start an application, copy selected values (including the staff-recorded release date)
// into it, confirm them, open the review, then change the planning information and see the application keep its own
// values. The review is also checked for overflow at desktop width. Chrome through playwright-core.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { A, CANYON, activeDraft, applicationScene } from "../application-drafts-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const DESTINATION = "Bullhead City, Arizona (fictional)";

describe("browser: Your information and the application review", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => {
    await browser?.close();
  });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (page) => page.evaluate(() => ({ id: document.activeElement.id, tag: document.activeElement.tagName, type: document.activeElement.type ?? "", checked: !!document.activeElement.checked, value: document.activeElement.value ?? "", text: document.activeElement.textContent.trim().slice(0, 160) }));
  async function tabTo(page, matches, limit = 80) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (matches(now)) return now;
    }
    throw new Error("The control was not reachable with Tab.");
  }
  const enter = async (page) => Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
  const fromTop = (page) => page.evaluate(() => { document.activeElement?.blur(); window.getSelection()?.removeAllRanges(); });
  const reviewValue = (page, key) => page.locator(`[data-review="information"] [data-key="${key}"] dd`).innerText();

  it("copies selected planning information, confirms it, reviews the application and keeps it after a later profile change, with the keyboard at 390px", async (t) => {
    const s = await applicationScene(t);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${s.main.base}/participant/sign-in/${A.facility}`);
      await page.locator("#doc-number").fill(A.doc);
      await page.locator("#participant-password").fill(s.passwords[A.id]);
      await Promise.all([page.waitForURL("**/participant"), page.getByRole("button", { name: "Sign in" }).click()]);

      // My workspace → Update planning information.
      await fromTop(page);
      await tabTo(page, (f) => f.tag === "A" && f.text === "Update planning information");
      await enter(page);
      assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Your planning information");
      assert.match(await page.locator("main").innerText(), /Release date\s*Estimated: March 15, 2027 \(not yet confirmed\)/);
      await tabTo(page, (f) => f.id === "plan-destination");
      await page.keyboard.type(DESTINATION);
      await tabTo(page, (f) => f.id === "plan-employment-plan");
      await page.keyboard.type("Seek daytime warehouse work");
      await enter(page); // Enter in a text field submits the form.
      assert.match(await page.locator("#planning-status").innerText(), /^Your planning information is saved\./);
      assert.equal((await focused(page)).id, "planning-status");
      assert.equal(await noOverflow(page), true);
      await page.screenshot({ path: path.join(SHOTS, "planning-saved-390.png"), fullPage: true });

      // Start an application from the program page.
      await page.goto(`${s.main.base}/programs/${CANYON}`);
      await page.getByRole("link", { name: /^Start application/ }).focus();
      await enter(page);
      await page.locator(".question-page__back a").focus();
      await tabTo(page, (f) => f.tag === "BUTTON" && f.text.startsWith("Start application"));
      await enter(page);
      assert.equal(await page.locator("#application-status").innerText(), "Application draft started. Only you can see it. Nothing has been sent.");

      // The draft page → Review your information.
      await tabTo(page, (f) => f.tag === "A" && f.text === "Review your information");
      await enter(page);
      assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Your information");
      assert.equal(await page.locator("#plan-destination").inputValue(), "", "nothing is copied until the participant chooses");
      assert.equal(await noOverflow(page), true);

      // Choose to copy the destination (Space), and the release date (arrow keys in its group), then save.
      await tabTo(page, (f) => f.id === "copy-plan-destination");
      await page.keyboard.press("Space");
      assert.equal((await focused(page)).checked, true);
      const release = await tabTo(page, (f) => f.type === "radio" && f.id.startsWith("plan-release-date"));
      assert.equal(release.value, "none", "the release date starts left out");
      await page.keyboard.press("ArrowUp");
      assert.equal(await page.locator('input[name="release"]:checked').inputValue(), "profile");
      await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save your information");
      await enter(page);
      assert.equal(await page.locator("#application-status").innerText(), "Your information is saved in this application only. Only you can see it. It has not been sent.");
      assert.equal((await focused(page)).id, "application-status");
      assert.equal(await page.locator("#plan-destination").inputValue(), DESTINATION, "the copied value is in the application's field");
      assert.equal(await page.locator("#plan-employment-plan").inputValue(), "", "an unselected field was not copied");
      assert.match(await page.locator("main").innerText(), /Keep in this application: Estimated: March 15, 2027 \(not yet confirmed\)/);
      await page.screenshot({ path: path.join(SHOTS, "information-copied-390.png"), fullPage: true });

      // Confirm (Space on the checkbox), save, then open the review.
      await tabTo(page, (f) => f.id === "information-confirm");
      await page.keyboard.press("Space");
      await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save your information");
      await enter(page);
      assert.equal(await page.locator("#application-status").innerText(), "Your information is saved and confirmed for this application. Only you can see it. It has not been sent.");
      assert.equal(await page.locator("#information-confirm").isChecked(), false, "the confirmation is status, never a pre-ticked box");
      assert.equal(await page.locator("#information-state").innerText(), "Reviewed");
      await tabTo(page, (f) => f.tag === "A" && f.text === "Review application");
      await enter(page);

      // The review: the program, form version, saved information and what is missing, with links back.
      assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Review your application");
      const recipient = await page.locator('[data-review="recipient"]').innerText();
      assert.match(recipient, /Canyon Path Residence[\s\S]*Bullhead City, AZ[\s\S]*Application form version 1/);
      assert.equal(await reviewValue(page, "destination"), DESTINATION);
      assert.equal(await reviewValue(page, "employmentPlan"), "Not filled in");
      assert.equal(await reviewValue(page, "release"), "Estimated: March 15, 2027 (not yet confirmed)");
      const needed = await page.locator(".application-needed").innerText();
      assert.match(needed, /Question 1: Which city do you plan to work in after release\?/);
      assert.ok(!/Your information: confirm/.test(needed), "the confirmed information is not missing");
      assert.equal(await noOverflow(page), true);
      await page.screenshot({ path: path.join(SHOTS, "application-review-390.png"), fullPage: true });
      await tabTo(page, (f) => f.tag === "A" && f.text.startsWith("Question 1:"));
      await enter(page);
      const draft = await activeDraft(s);
      assert.equal(new URL(page.url()).pathname, `/participant/applications/${draft.id}`);
      assert.equal(new URL(page.url()).hash, `#q-${s.questions[0].id}`, "the link leads to the blank question");

      // A later change to the planning information leaves the application's own values as they were.
      await page.goto(`${s.main.base}/participant/planning`);
      await tabTo(page, (f) => f.id === "plan-destination");
      await page.keyboard.press("Control+A");
      await page.keyboard.type("Kingman, Arizona (fictional)");
      await enter(page);
      assert.match(await page.locator("#planning-status").innerText(), /^Your planning information is saved\./);
      await page.goto(`${s.main.base}/participant/applications/${draft.id}/review`);
      assert.equal(await reviewValue(page, "destination"), DESTINATION);
      const row = await activeDraft(s);
      assert.deepEqual([row.infoDestination, row.infoReleaseDateCertainty, row.infoConfirmedRevision], [DESTINATION, "ESTIMATED", row.revision]);
      assert.ok(!page.url().includes("Bullhead"), "values are never in the address");

      // Desktop width: no overflow on the review.
      await page.setViewportSize({ width: 1280, height: 900 });
      assert.equal(await noOverflow(page), true);
      await page.screenshot({ path: path.join(SHOTS, "application-review-1280.png"), fullPage: true });
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
});
