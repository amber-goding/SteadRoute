// Browser journey for participant question drafts on the database store (PGlite, fictional seed): sign in, ask from a
// program page, fix a validation error, save, reopen from My workspace, edit and discard, with the keyboard only, at
// phone width and desktop width, with JavaScript on and off. Chrome through playwright-core.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import { chromium } from "playwright-core";
import * as data from "../../prisma/seed-data.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { startTestServer } from "../helpers.js";
import { PARTICIPANT_A, createInquiryWorld } from "../inquiry-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const pl = data.ids.programLocations;
const CANYON = "Canyon Path Residence";

describe("browser: participant question drafts", () => {
  let browser;
  let world;
  let server;

  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
    world = await createInquiryWorld();
  });
  after(async () => {
    await browser?.close();
    await world?.close();
  });
  // A fresh server and no drafts for each journey; a new sign-in window so the attempt limit never interferes.
  beforeEach(async () => {
    await world.db.participantInquiryDraft.deleteMany({});
    world.state.now += 16 * 60_000;
    server = await startTestServer(world.app());
  });
  afterEach(async () => {
    await server?.close();
  });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (page) => page.evaluate(() => ({ id: document.activeElement.id, tag: document.activeElement.tagName, text: document.activeElement.textContent.trim().slice(0, 120) }));

  async function signIn(page) {
    await page.goto(`${server.baseUrl}/participant/sign-in/${PARTICIPANT_A.facility}`);
    await page.locator("#doc-number").fill(PARTICIPANT_A.doc);
    await page.locator("#participant-password").fill(world.passwords[PARTICIPANT_A.id]);
    await Promise.all([page.waitForURL("**/participant"), page.getByRole("button", { name: "Sign in" }).click()]);
  }
  // The keyboard path: focus the control, press Enter, wait for the next page.
  async function pressEnterOn(page, locator) {
    await locator.focus();
    await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
  }
  // Tab forward from the current focus until the named control has focus (at most `limit` presses).
  async function tabTo(page, matches, limit = 40) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (matches(now)) return now;
    }
    throw new Error("The control was not reachable with Tab.");
  }

  for (const [width, javaScriptEnabled] of [[390, true], [390, false], [1280, true]]) {
    const label = `${width}-${javaScriptEnabled ? "js" : "nojs"}`;
    it(`asks, saves, reopens, edits and discards a draft with the keyboard at ${width}px, JavaScript ${javaScriptEnabled ? "on" : "off"}`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 844 }, javaScriptEnabled });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await signIn(page);

        // The program page: the question action sits in Questions and applications.
        await page.goto(`${server.baseUrl}/programs/${pl.canyon}`);
        const ask = page.getByRole("link", { name: new RegExp(String.raw`^Ask a question\s*:\s*${CANYON}$`) });
        assert.ok(await ask.isVisible());
        assert.equal(await noOverflow(page), true);
        await pressEnterOn(page, ask);

        // The form names the exact program and location and says who can see the draft.
        assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Ask a question");
        assert.equal(await page.locator(".question-program__name").innerText(), CANYON);
        assert.match(await page.locator(".question-program__meta").innerText(), /Canyon Path · Bullhead City, AZ · Fictional demonstration program/);
        assert.match(await page.locator(".question-private").innerText(), /Only you can see this draft\./);

        // Keyboard only: from the back link, Tab to the topic, choose with the arrow keys, Tab past the question to Save.
        await page.locator(".question-page__back a").focus();
        assert.equal((await tabTo(page, (f) => f.id === "topic")).id, "topic");
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
        assert.equal(await page.locator("#topic").inputValue(), "EMPLOYMENT", "three steps down is Employment rules");
        await tabTo(page, (f) => f.id === "question");
        await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save draft");
        await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);

        // A blank question: the error summary takes focus and its link leads to the field.
        assert.match(await page.locator(".error-summary").innerText(), /There is a problem with your question[\s\S]*Write your question\.[\s\S]*Nothing was saved\./);
        assert.equal((await focused(page)).tag, "DIV", "the error summary has focus");
        assert.equal(await page.locator("#topic").inputValue(), "EMPLOYMENT", "the chosen topic is kept");
        assert.equal(await page.locator("#question").getAttribute("aria-invalid"), "true");
        await tabTo(page, (f) => f.text === "Write your question.");
        await page.keyboard.press("Enter");
        assert.equal((await focused(page)).id, "question");
        await page.keyboard.type("Can I start work in my first week? (fictional)");
        await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save draft");
        await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);

        // Saved: the outcome is announced and focused; nothing was sent.
        const status = page.locator("#question-status");
        assert.equal(await status.innerText(), "Draft saved. Only you can see it. It has not been sent.");
        assert.equal(await status.getAttribute("role"), "status");
        assert.equal((await focused(page)).id, "question-status");
        assert.equal(new URL(page.url()).search, "", "nothing in the address but the program");
        assert.ok(!page.url().includes("fictional"), "the question text is not in the address");
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `question-saved-${label}.png`), fullPage: true });

        // My workspace lists it with its status; reopen it from there.
        await pressEnterOn(page, page.getByRole("link", { name: "Back to my workspace" }));
        const entry = page.getByRole("link", { name: `${CANYON} · Employment rules` });
        assert.ok(await entry.isVisible());
        const section = await page.locator("section.questions").innerText();
        assert.match(section, /Draft · Not sent/);
        assert.match(section, /Only you can see this draft\. Last saved Dec 3, 2026/);
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `question-workspace-${label}.png`), fullPage: true });
        await pressEnterOn(page, entry);

        // Edit with the keyboard: add to the end of the question, save.
        assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Your question draft");
        await page.locator("#question").focus();
        await page.keyboard.press("Control+End");
        await page.keyboard.type(" Are overnight shifts allowed?");
        await tabTo(page, (f) => f.tag === "BUTTON" && f.text === "Save draft");
        await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
        assert.equal(await page.locator("#question-status").innerText(), "Draft saved. Only you can see it. It has not been sent.");
        assert.equal(await page.locator("#question").inputValue(), "Can I start work in my first week? (fictional) Are overnight shifts allowed?");
        const [row] = await world.db.participantInquiryDraft.findMany({ where: { accountId: PARTICIPANT_A.id } });
        assert.deepEqual([row.topic, row.revision, row.status], ["EMPLOYMENT", 2, "DRAFT"]);

        // Discard: Tab from Save to Discard draft, confirm on the next page, and the draft leaves the workspace.
        await tabTo(page, (f) => f.text === "Discard draft");
        await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
        assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Discard this question draft?");
        assert.equal(await noOverflow(page), true);
        await pressEnterOn(page, page.getByRole("button", { name: "Discard draft" }));
        assert.equal(await page.locator("#question-status").innerText(), "Draft discarded. It is no longer in your workspace.");
        assert.equal((await focused(page)).id, "question-status");
        assert.match(await page.locator("section.questions").innerText(), /You don't have any question drafts\./);
        assert.equal((await world.db.participantInquiryDraft.findFirst({ where: { id: row.id } })).status, "DISCARDED");
        assert.equal(await noOverflow(page), true);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
});
