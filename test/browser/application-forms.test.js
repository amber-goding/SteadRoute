// Browser journey for provider application forms (PRD section 11, AC12, wireframes 13 and 15), by keyboard only: a
// listing editor at desktop width opens the form from listing responsibilities, starts the location's first form, is
// shown a validation error and follows it, adds a single-choice and a number question, moves one, and submits the exact
// version; a different designated reviewer at phone width finds it in the queue, reads the exact questions, is refused
// with no checks confirmed, confirms them and publishes it. The editor then sees version 1 published and readable by ID,
// with applications still off. The app is the real Express app and provider service on PGlite through Prisma and the real
// migrations (the fictional enrollment fixtures), with each person's session set as a cookie so the journey does not
// repeat authenticator enrollment, which other browser files cover. Everything is fictional.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { web } from "../enrollment-fixture.js";
import { reviewTeam } from "../provider-review-fixture.js";
import { CANYON, LOCATION, openForm, publishedForm, questionsOf } from "../application-forms-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";

describe("browser: provider application forms", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => { await browser?.close(); });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  // Moves keyboard focus to a control with real Tab presses (bounded), the way a keyboard user would.
  async function tabTo(page, locator, limit = 250) {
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
  async function choose(page, label, value) {
    const select = page.getByLabel(label, { exact: true });
    await tabTo(page, select);
    await select.selectOption(value);
  }
  const person = async (w, actor, options = {}) => {
    const context = await browser.newContext(options);
    await context.addCookies([{ name: COOKIE, value: actor.session, url: w.inside }]);
    return { context, page: await context.newPage() };
  };
  const status = (page, text) => page.getByRole("status").filter({ hasText: text });

  it("draft, validate, add, move, submit, review at phone width and publish by keyboard", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const editorPage = await person(w, people.editor, { viewport: { width: 1280, height: 900 } });
    const reviewerPage = await person(w, people.reviewer, { viewport: { width: 390, height: 800 } });
    t.after(async () => { await editorPage.context.close(); await reviewerPage.context.close(); });
    const errors = [];
    for (const { page } of [editorPage, reviewerPage]) {
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("requestfailed", (r) => errors.push(r.url()));
    }
    const d = editorPage.page;
    const r = reviewerPage.page;

    // From listing responsibilities to the location's application form.
    await d.goto(`${w.inside}/provider/programs/${CANYON}/listing`);
    assert.match(await d.locator("body").innerText(), /No application form is published\./);
    await press(d, d.getByRole("link", { name: /^Application form for / }));
    await d.getByRole("heading", { level: 1, name: "Application form" }).waitFor();
    assert.match(await d.locator("body").innerText(), /Applications through SteadRoute are off for this location\./);
    await press(d, d.getByRole("button", { name: "Start the first application form" }));
    await status(d, "Draft 1 of the application form started").waitFor();

    // A single-choice question with one choice and no wording is refused; the summary links to each field.
    await choose(d, "Kind of answer", "SINGLE_CHOICE");
    await fillByKeyboard(d, d.getByLabel("Choices (single choice only)"), "Within 2 weeks");
    await press(d, d.getByRole("button", { name: "Add question" }));
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /Enter the question\./);
    assert.match(await summary.innerText(), /Enter 2 to 10 choices/);
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), "prompt");
    assert.equal(await d.getByLabel("Kind of answer", { exact: true }).inputValue(), "SINGLE_CHOICE");
    assert.equal(await d.getByLabel("Choices (single choice only)").inputValue(), "Within 2 weeks");
    assert.equal((await questionsOf(w, (await openForm(w)).id)).length, 0);
    await d.screenshot({ path: path.join(SHOTS, "form-validation-1280.png"), fullPage: true });

    // Fix it and add it, then a number question.
    await fillByKeyboard(d, d.getByLabel("Question", { exact: true }), "Which move-in window works for you?");
    await fillByKeyboard(d, d.getByLabel("Choices (single choice only)"), "Within 2 weeks\nWithin a month\nNot sure yet");
    await press(d, d.getByLabel("Applicants must answer this question"), "Space");
    await press(d, d.getByRole("button", { name: "Add question" }));
    await status(d, "Question 1 added").waitFor();
    await choose(d, "Kind of answer", "NUMBER");
    await fillByKeyboard(d, d.getByLabel("Question", { exact: true }), "How many weeks do you expect to stay?");
    await fillByKeyboard(d, d.getByLabel("Smallest allowed number"), "1");
    await fillByKeyboard(d, d.getByLabel("Largest allowed number"), "52");
    await fillByKeyboard(d, d.getByLabel("Unit, for example weeks"), "weeks");
    await press(d, d.getByRole("button", { name: "Add question" }));
    await status(d, "Question 2 added").waitFor();

    // Move the number question to the top.
    await press(d, d.getByRole("button", { name: "Move question 2 up" }));
    await status(d, "is now question 1").waitFor();
    const order = await d.locator(".form-preview__prompt").allInnerTexts();
    assert.deepEqual(order, ["Question 1. How many weeks do you expect to stay?", "Question 2. Which move-in window works for you?"]);

    // Submitting without the attestation is refused; with it, the draft locks.
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await d.locator(".error-summary").waitFor();
    assert.equal((await openForm(w)).status, "DRAFT");
    await press(d, d.getByLabel(/I confirm these questions are accurate/), "Space");
    await press(d, d.getByRole("button", { name: "Submit for review" }));
    await status(d, "submitted for review with 2 questions").waitFor();
    assert.match(await d.locator("#draft-status").innerText(), /In review\. Locked against editing\./);
    assert.equal(await d.getByRole("button", { name: "Add question" }).count(), 0);
    assert.equal((await openForm(w)).status, "IN_REVIEW");
    await d.screenshot({ path: path.join(SHOTS, "form-in-review-1280.png"), fullPage: true });

    // A different reviewer, at phone width, finds it and reads the exact questions.
    await r.goto(`${w.inside}/provider/form-reviews`);
    assert.equal(await noOverflow(r), true);
    await press(r, r.getByRole("link", { name: /form draft 1/ }));
    await r.getByRole("heading", { level: 1, name: "Review an application form" }).waitFor();
    const questions = await r.locator(".form-preview").innerText();
    assert.match(questions, /Question 1\. How many weeks do you expect to stay\?[\s\S]*A whole number from 1 to 52 \(weeks\)/);
    assert.match(questions, /Question 2\. Which move-in window works for you\?[\s\S]*Required[\s\S]*One of: Within 2 weeks, Within a month, Not sure yet/);
    assert.equal(await noOverflow(r), true);

    // Publishing with no checks is refused and the summary leads to the first check.
    await press(r, r.getByRole("button", { name: "Publish version 1" }));
    await r.locator(".error-summary").waitFor();
    await tabTo(r, r.locator(".error-summary").getByRole("link").first());
    await r.keyboard.press("Enter");
    assert.equal(await activeId(r), "check_EXACT_QUESTIONS");
    assert.equal(await publishedForm(w), null);
    await r.screenshot({ path: path.join(SHOTS, "form-review-checks-390.png"), fullPage: true });
    for (const name of [/I read every question/, /No question asks for sensitive information/, /Each question is needed/]) {
      await press(r, r.getByLabel(name), "Space");
    }
    await press(r, r.getByRole("button", { name: "Publish version 1" }));
    await status(r, "application form is published").waitFor();
    assert.match(await r.locator("#form-status").innerText(), /Published/);
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "form-published-390.png"), fullPage: true });

    // The editor sees version 1 published and can read it by its ID; applications stay off.
    await d.goto(`${w.inside}/provider/programs/${CANYON}/forms/${LOCATION}`);
    assert.match(await d.locator("body").innerText(), /Version 1 · Published by Fictional Draft Reviewer/);
    await press(d, d.getByRole("link", { name: "Read published version 1" }));
    await d.getByRole("heading", { level: 1, name: "Application form version 1" }).waitFor();
    assert.match(await d.locator("#version-status").innerText(), /Published now\./);
    assert.equal((await w.db.programLocation.findUnique({ where: { id: LOCATION } })).applicationsEnabled, false);
    assert.deepEqual(errors, []);
  });
});
