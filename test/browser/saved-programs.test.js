// Browser journeys for participant saved programs on the fictional demo store: sign in, search, save and remove
// from results and a program page, reopen from My workspace, with the keyboard, at phone width and desktop width,
// with JavaScript on and off.
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import { chromium } from "playwright-core";
import * as data from "../../prisma/seed-data.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { createDemoParticipantStore, DEMO_DOC_NUMBER, DEMO_FACILITIES } from "../../src/auth/demo-store.js";
import { createParticipantAuth } from "../../src/auth/participant-auth.js";
import { participantCookies } from "../../src/auth/participant-cookies.js";
import { createDemoCatalog } from "../../src/catalog/demo-catalog.js";
import { createSavedPrograms } from "../../src/participant/saved-programs.js";
import { startTestServer, testConfig } from "../helpers.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const pl = data.ids.programLocations;
const CANYON = "Canyon Path Residence";
const RIVERBEND = data.programs.find((program) => program.id === data.ids.programs.riverbend).name;

describe("browser: participant saved programs", () => {
  const password = `fictional demo ${randomBytes(16).toString("hex")}`;
  let browser;
  let server;

  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => {
    await browser?.close();
  });
  // A new in-memory demo store for each journey, so a failure cannot leave a shortlist behind for the next one.
  beforeEach(async () => {
    const store = await createDemoParticipantStore([password, password]);
    const auth = createParticipantAuth(store, { isDemo: true });
    const catalog = createDemoCatalog();
    const savedPrograms = createSavedPrograms({ store, auth, catalog, cookies: participantCookies(testConfig()) });
    server = await startTestServer({ participantAuth: auth, savedPrograms, catalog });
  });
  afterEach(async () => {
    await server?.close();
  });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focusedId = (page) => page.evaluate(() => document.activeElement.id);
  const focusedName = (page) => page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent.trim());
  const savedNotice = (page, id) => page.locator(`#saved-status-${id}`);
  const describedBy = (page) => page.evaluate(() => {
    const ids = (document.activeElement.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
    return ids.map((id) => document.getElementById(id)?.textContent.trim()).join(" ");
  });

  async function signIn(page, index) {
    await page.goto(`${server.baseUrl}/participant/sign-in/${DEMO_FACILITIES[index].id}`);
    await page.locator("#doc-number").fill(DEMO_DOC_NUMBER);
    await page.locator("#participant-password").fill(password);
    await Promise.all([page.waitForURL("**/participant"), page.getByRole("button", { name: "Sign in" }).click()]);
  }

  // The keyboard path through a form submission: focus the control, press Enter.
  async function pressEnterOn(page, locator) {
    await locator.focus();
    await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
  }

  for (const [width, javaScriptEnabled, user] of [[390, true, 0], [390, false, 1], [1280, true, 0]]) {
    it(`saves, removes and reopens with the keyboard at ${width}px, JavaScript ${javaScriptEnabled ? "on" : "off"}`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 844 }, javaScriptEnabled });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));

        // Signed out: a clear way to sign in, and no Save control.
        await page.goto(`${server.baseUrl}/search`);
        assert.equal(await page.getByRole("button", { name: /^Save program/ }).count(), 0);
        assert.ok(await page.getByRole("link", { name: new RegExp(String.raw`Sign in to save\s*:\s*${CANYON}`) }).isVisible());
        assert.equal(await noOverflow(page), true);

        await signIn(page, user);
        await page.goto(`${server.baseUrl}/search`);
        // Apply a budget and a sort, and choose a program to compare, so the round trip has something to keep.
        await page.locator("#maxWeekly").fill("400");
        await page.locator("#sort").selectOption("name");
        await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Apply filters" }).click()]);
        await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: `Compare: ${RIVERBEND}` }).click()]);
        const applied = await page.locator("#applied-summary").innerText();
        assert.match(applied, /Up to \$400 a week/);
        assert.match(await page.getByText(/of 3 programs selected/).first().innerText(), /1 of 3/);

        // Save from results, by keyboard. The outcome is announced next to the control and focus lands on it.
        await pressEnterOn(page, page.getByRole("button", { name: `Save program: ${CANYON}` }));
        const notice = savedNotice(page, pl.canyon);
        assert.match(await notice.innerText(), /Saved Canyon Path Residence\. It is in your saved programs\./);
        assert.equal(await notice.getAttribute("role"), "status");
        // Focus stays on the control, which now reads Remove, and it is described by the outcome.
        assert.equal(await focusedId(page), `save-${pl.canyon}`);
        assert.equal(await focusedName(page), `Remove from saved programs: ${CANYON}`);
        assert.match(await describedBy(page), /Saved Canyon Path Residence\. It is in your saved programs\./);
        assert.equal(await page.locator("#applied-summary").innerText(), applied);
        assert.match(await page.getByText(/of 3 programs selected/).first().innerText(), /1 of 3/);
        assert.match(await page.locator(".site-nav").innerText(), /Saved programs\s*1/);
        assert.ok(await page.locator(".badge--saved").first().isVisible());
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `saved-results-${width}-${javaScriptEnabled ? "js" : "nojs"}.png`), fullPage: true });

        // Remove, then save again from the program page.
        await pressEnterOn(page, page.getByRole("button", { name: `Remove from saved programs: ${CANYON}` }));
        assert.match(await savedNotice(page, pl.canyon).innerText(), /Removed Canyon Path Residence from your saved programs\./);
        assert.equal(await page.getByRole("button", { name: `Save program: ${CANYON}` }).count(), 1);
        await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: new RegExp(String.raw`View program\s*:\s*${CANYON}`) }).click()]);
        await pressEnterOn(page, page.getByRole("button", { name: `Save program: ${CANYON}` }));
        assert.match(await savedNotice(page, pl.canyon).innerText(), /Saved Canyon Path Residence/);
        assert.equal(await focusedId(page), `save-${pl.canyon}`);
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `saved-program-${width}-${javaScriptEnabled ? "js" : "nojs"}.png`), fullPage: true });
        // Back to results keeps the search, the sort and the comparison, and shows the saved state.
        await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Back to results" }).click()]);
        assert.equal(await page.locator("#applied-summary").innerText(), applied);
        assert.match(await page.getByText(/of 3 programs selected/).first().innerText(), /1 of 3/);
        assert.ok(await page.getByRole("button", { name: `Remove from saved programs: ${CANYON}` }).isVisible());

        // My workspace lists it; reopen the program from there.
        await page.locator(".site-nav").getByRole("link", { name: /Saved programs/ }).focus();
        await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
        assert.match(await page.locator("h2#saved-programs").innerText(), /Saved programs/);
        assert.ok(await page.getByRole("link", { name: CANYON }).isVisible());
        assert.equal(await noOverflow(page), true);
        await page.screenshot({ path: path.join(SHOTS, `saved-workspace-${width}-${javaScriptEnabled ? "js" : "nojs"}.png`), fullPage: true });
        await Promise.all([page.waitForNavigation(), page.getByRole("link", { name: CANYON }).click()]);
        assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), CANYON);

        // Remove from My workspace; the honest empty state returns.
        await page.goto(`${server.baseUrl}/participant`);
        await pressEnterOn(page, page.getByRole("button", { name: `Remove from saved programs: ${CANYON}` }));
        assert.match(await page.locator("#saved-status").innerText(), /Removed Canyon Path Residence/);
        assert.equal(await focusedId(page), "saved-status");
        assert.match(await page.locator("#saved-programs").locator("..").innerText(), /You haven't saved any programs yet/);
        assert.equal(await noOverflow(page), true);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }

  it("keeps the shortlist after signing out and back in, and never shows another participant's", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await context.newPage();
      await signIn(page, 0);
      await page.goto(`${server.baseUrl}/search`);
      await pressEnterOn(page, page.getByRole("button", { name: `Save program: ${RIVERBEND}` }));
      await page.goto(`${server.baseUrl}/participant`);
      await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign out" }).click()]);
      await signIn(page, 0);
      assert.ok(await page.getByRole("link", { name: RIVERBEND }).isVisible());
      await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign out" }).click()]);
      await signIn(page, 1);
      assert.equal(await page.getByRole("link", { name: RIVERBEND }).count(), 0);
      assert.ok(await page.getByText("You haven't saved any programs yet").isVisible());
      await signIn(page, 0);
      await pressEnterOn(page, page.getByRole("button", { name: `Remove from saved programs: ${RIVERBEND}` }));
    } finally {
      await context.close();
    }
  });
});
