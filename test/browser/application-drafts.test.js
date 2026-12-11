// Browser journey for participant application drafts on the hosted web address (PGlite, fictional seed, Canyon Path's
// form published through the ordinary editor and reviewer routes; see test/application-drafts-fixture.js for the
// labeled fixtures): from the program page, start an application, fix a validation error, save an incomplete draft,
// follow the "still needed" link, save again and resume from My workspace, with the keyboard only, at phone width and
// desktop width, with JavaScript on and off. Chrome through playwright-core.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { A, CANYON, activeDraft, answersOf, applicationScene } from "../application-drafts-fixture.js";
import { QUESTIONS } from "../application-forms-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const PROGRAM = "Canyon Path Residence";

describe("browser: participant application drafts", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => {
    await browser?.close();
  });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (page) => page.evaluate(() => ({ id: document.activeElement.id, tag: document.activeElement.tagName, type: document.activeElement.type ?? "", text: document.activeElement.textContent.trim().slice(0, 160) }));
  async function pressEnterOn(page, locator) {
    await locator.focus();
    await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
  }
  async function tabTo(page, matches, limit = 60) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (matches(now)) return now;
    }
    throw new Error("The control was not reachable with Tab.");
  }
  const submitWithEnter = async (page) => Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);

  for (const [width, javaScriptEnabled] of [[390, true], [390, false], [1280, true]]) {
    const label = `${width}-${javaScriptEnabled ? "js" : "nojs"}`;
    it(`starts, saves incomplete, fixes and resumes an application with the keyboard at ${width}px, JavaScript ${javaScriptEnabled ? "on" : "off"}`, async (t) => {
      const s = await applicationScene(t);
      const [textQ, choiceQ, , numberQ] = s.questions;
      const context = await browser.newContext({ viewport: { width, height: 844 }, javaScriptEnabled });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${s.main.base}/participant/sign-in/${A.facility}`);
        await page.locator("#doc-number").fill(A.doc);
        await page.locator("#participant-password").fill(s.passwords[A.id]);
        await Promise.all([page.waitForURL("**/participant"), page.getByRole("button", { name: "Sign in" }).click()]);

        // The program page: Start application sits in Questions and applications.
        await page.goto(`${s.main.base}/programs/${CANYON}`);
        const start = page.getByRole("link", { name: new RegExp(String.raw`^Start application\s*:\s*${PROGRAM}$`) });
        assert.ok(await start.isVisible());
        assert.equal(await noOverflow(page), true);
        await pressEnterOn(page, start);

        // The start page lists the reviewed questions; Tab to Start application and press Enter.
        assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Start an application");
        assert.match(await page.locator(".application-preview").innerText(), new RegExp(QUESTIONS.text.prompt.replace("?", "\\?")));
        assert.equal(await noOverflow(page), true);
        await page.locator(".question-page__back a").focus();
        await tabTo(page, (f) => f.tag === "BUTTON" && f.text.startsWith("Start application"));
        await submitWithEnter(page);

        // Started: the outcome is announced and focused; the address carries only the program-location's ID.
        const status = page.locator("#application-status");
        assert.equal(await status.innerText(), "Application draft started. Only you can see it. Nothing has been sent.");
        assert.equal((await focused(page)).id, "application-status");
        assert.equal(new URL(page.url()).pathname, `/participant/applications/new/${CANYON}`);
        assert.equal(new URL(page.url()).search, "");
        assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Your application");
        await page.screenshot({ path: path.join(SHOTS, `application-started-${label}.png`), fullPage: true });

        // Keyboard only: choose a move-in window with the arrow keys (from "Not answered yet", ArrowUp selects the last
        // choice), type a bad number, and save. The city stays blank.
        await tabTo(page, (f) => f.id === `q-${choiceQ.id}-blank`);
        await page.keyboard.press("ArrowUp");
        assert.equal(await page.locator(`input[name="q_${choiceQ.id}"]:checked`).inputValue(), "Not sure yet");
        await tabTo(page, (f) => f.id === `q-${numberQ.id}`);
        await page.keyboard.type("fifty");
        await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save draft");
        await submitWithEnter(page);

        // The error summary takes focus, keeps every typed answer, and its link leads to the field.
        assert.match(await page.locator(".error-summary").innerText(), /There is a problem with your answers[\s\S]*Question 4: Enter a whole number from 1 to 52, using digits only\.[\s\S]*Nothing was saved\./);
        assert.equal((await focused(page)).tag, "DIV", "the error summary has focus");
        assert.equal(await page.locator(`#q-${numberQ.id}`).inputValue(), "fifty");
        assert.equal(await page.locator(`input[name="q_${choiceQ.id}"]:checked`).inputValue(), "Not sure yet", "the chosen answer is kept");
        assert.equal(await page.locator(`#q-${numberQ.id}`).getAttribute("aria-invalid"), "true");
        assert.equal((await answersOf(s, (await activeDraft(s)).id)).length, 0, "nothing was saved");
        await tabTo(page, (f) => f.tag === "A" && f.text.startsWith("Question 4:"));
        await page.keyboard.press("Enter");
        assert.equal((await focused(page)).id, `q-${numberQ.id}`);
        await page.keyboard.press("Control+A");
        await page.keyboard.type("12");
        await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save draft");
        await submitWithEnter(page);

        // Saved incomplete: announced and focused; the required city is listed as still needed, with a link to it.
        assert.equal(await page.locator("#application-status").innerText(), "Application draft saved. Only you can see it. It has not been sent.");
        assert.equal((await focused(page)).id, "application-status");
        const needed = await page.locator(".application-needed").innerText();
        assert.match(needed, /1 required question is still blank:\s*Question 1: Which city do you plan to work in after release\?/);
        assert.match(needed, /2 of 4 questions answered\./);
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `application-incomplete-${label}.png`), fullPage: true });
        await tabTo(page, (f) => f.tag === "A" && f.text.startsWith("Question 1:"));
        await page.keyboard.press("Enter");
        assert.equal((await focused(page)).id, `q-${textQ.id}`);
        await page.keyboard.type("Kingman (fictional)");
        await submitWithEnter(page); // Enter in a text field submits the form.
        assert.equal(await page.locator("#application-status").innerText(), "Application draft saved. Only you can see it. It has not been sent.");
        assert.match(await page.locator(".application-needed").innerText(), /Every required question has an answer\./);

        // My workspace lists it; resume it from there with every saved answer in place.
        await pressEnterOn(page, page.getByRole("link", { name: "Back to my workspace" }));
        const section = await page.locator("section.applications").innerText();
        assert.match(section, /My applications[\s\S]*Canyon Path Residence[\s\S]*Draft · Not sent[\s\S]*Every required question has an answer\. 3 of 4 questions answered\./);
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `application-workspace-${label}.png`), fullPage: true });
        await pressEnterOn(page, page.getByRole("link", { name: new RegExp(String.raw`^Continue application\s*:\s*${PROGRAM}$`) }));
        assert.equal(await page.locator(`#q-${textQ.id}`).inputValue(), "Kingman (fictional)");
        assert.equal(await page.locator(`#q-${numberQ.id}`).inputValue(), "12");
        assert.equal(await page.locator(`input[name="q_${choiceQ.id}"]:checked`).inputValue(), "Not sure yet");
        const row = await activeDraft(s);
        assert.deepEqual([row.revision, row.formVersionId], [3, s.v1.id]);
        assert.ok(!page.url().includes("Kingman"), "answers are never in the address");
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
});
