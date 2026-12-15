// Waiting-period and intake filters in a real browser, by keyboard only, on
// desktop and narrow screens, with JavaScript enabled and disabled: a 7-day
// visitor limit, then 14 days, then Accepting applications only, a profile
// round trip, and an explicit inclusion of unconfirmed waits. Every
// navigation is recorded to check that criteria never reach a URL. Uses the
// installed Google Chrome through playwright-core. Screenshots go to
// test-results/browser/ (untracked).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startTestServer } from "../helpers.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { ids } from "../../prisma/seed-data.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "narrow", width: 390, height: 844 },
];
const CRITERIA_IN_URL = /[?&](place|radius|maxWeekly|unknownCost|applied|intent|sort|wait\w*|accepting)=|86442/i;
const CANYON = ids.programLocations.canyon;

describe("browser: waiting-period and intake filters", () => {
  let server;
  let browser;
  const external = [];
  const consoleErrors = [];
  const navigations = [];

  before(async () => {
    mkdirSync(SHOTS, { recursive: true });
    server = await startTestServer();
    try {
      browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
    } catch (error) {
      throw new Error(`Could not launch Chrome for browser checks. Install Google Chrome or set CHROME_PATH. (${error.message.split("\n")[0]})`);
    }
  });

  after(async () => {
    await browser?.close();
    await server?.close();
  });

  async function openPage(viewport, urlPath, { javaScriptEnabled = true } = {}) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, javaScriptEnabled });
    const page = await context.newPage();
    page.on("request", (req) => {
      if (!req.url().startsWith(server.baseUrl)) external.push(req.url());
      if (req.isNavigationRequest()) navigations.push({ method: req.method(), url: req.url() });
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`${urlPath}: ${msg.text()}`);
    });
    page.on("pageerror", (error) => consoleErrors.push(`${urlPath}: ${error.message}`));
    await page.goto(`${server.baseUrl}${urlPath}`);
    return { context, page };
  }

  const focused = (page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      return {
        id: el.id,
        text: (el.textContent ?? "").trim().replace(/\s+/g, " "),
        outline: style.outlineStyle === "solid" && parseFloat(style.outlineWidth) >= 2,
      };
    });
  const cardTitles = (page) => page.locator(".result-card__title").allTextContents();
  const appliedItems = (page) => page.locator(".applied-summary__item").allTextContents();
  const cardFact = (page, programName, activity) =>
    page.locator(".result-card", { has: page.locator(".result-card__title", { hasText: programName }) }).locator(`[data-wait="${activity}"] dd`).innerText();

  async function tabUntil(page, predicate, { max = 80, reverse = false } = {}) {
    for (let i = 0; i < max; i += 1) {
      await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
      const state = await focused(page);
      if (predicate(state)) return state;
    }
    throw new Error("Element not reached by keyboard");
  }
  async function submitWithEnter(page) {
    await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
  }
  function assertPath(page, pathname) {
    const url = new URL(page.url());
    assert.equal(url.pathname, pathname);
    assert.equal(url.search, "");
    assert.doesNotMatch(page.url(), CRITERIA_IN_URL);
  }
  // Reaches a wait field with Tab and replaces its value by typing.
  async function typeWait(page, id, text) {
    if (!(await page.locator("[data-waits]").evaluate(el => el.open))) {
      await tabUntil(page, (s) => s.id === "wait-policy");
      await page.keyboard.press("Enter");
    }
    const state = await tabUntil(page, (s) => s.id === id);
    assert.ok(state.outline, `${id} shows a focus outline`);
    await page.keyboard.press("Control+A");
    if (text === "") await page.keyboard.press("Delete");
    else await page.keyboard.type(text);
    assert.equal(await page.locator(`#${id}`).inputValue(), text);
  }
  async function applyFilters(page) {
    await tabUntil(page, (s) => s.text === "Apply filters");
    await submitWithEnter(page);
    assertPath(page, "/search");
  }

  for (const viewport of VIEWPORTS) {
    for (const javaScriptEnabled of [true, false]) {
      const mode = javaScriptEnabled ? "with JavaScript" : "without JavaScript";

      it(`filters by visitor wait and intake by keyboard, then round-trips a profile, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/", { javaScriptEnabled });
        try {
          // Search 86442 within 25 miles from the homepage.
          await tabUntil(page, (s) => s.id === "place");
          await page.keyboard.type("86442");
          await page.keyboard.press("Tab");
          await page.keyboard.press("ArrowDown"); // 10 -> 25 miles
          await tabUntil(page, (s) => s.text === "Find housing");
          await submitWithEnter(page);
          assert.equal((await cardTitles(page)).length, 4);

          // Visitors: at most 7 days.
          await typeWait(page, "waitVisitors", "7");
          const pending = await page.locator("[data-pending-status]").textContent();
          if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/);
          else assert.equal(pending, "Showing your applied filters.", "no script ran");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"], "7 days includes Canyon Path and excludes Riverbend");
          assert.ok((await appliedItems(page)).includes("Visitors: within 7 days"));
          assert.equal(await cardFact(page, "Canyon Path Residence", "VISITORS"), "Allowed after 7 days");

          // Widen to 14 days.
          await typeWait(page, "waitVisitors", "14");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House"], "14 days includes both");
          assert.equal(await cardFact(page, "Riverbend Transition House", "VISITORS"), "Allowed after 14 days");

          // Accepting applications only.
          const accepting = await tabUntil(page, (s) => s.id === "accepting");
          assert.ok(accepting.outline);
          await page.keyboard.press("Space");
          assert.equal(await page.locator("#accepting").isChecked(), true);
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"], "Riverbend's intake is not confirmed");
          assert.ok((await appliedItems(page)).includes("Accepting applications only"));
          if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, `wait-filters-${viewport.name}.png`), fullPage: true });

          // Profile round trip.
          await tabUntil(page, (s) => s.text === "View program: Canyon Path Residence");
          await submitWithEnter(page);
          assertPath(page, `/programs/${CANYON}`);
          await tabUntil(page, (s) => s.text === "Back to results");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"]);
          assert.equal(await page.locator("#waitVisitors").inputValue(), "14");
          assert.equal(await page.locator("#accepting").isChecked(), true);
          assert.deepEqual(await appliedItems(page), ["Within 25 miles of ZIP 86442", "Any weekly cost", "Visitors: within 14 days", "Accepting applications only", "Sort: Nearest first (automatic)"]);
          if (javaScriptEnabled) assert.equal((await focused(page)).id, `result-${CANYON}`);
          await page.keyboard.press("Tab");
          assert.equal((await focused(page)).text, "View program: Canyon Path Residence");
        } finally {
          await context.close();
        }
      });

      it(`includes unconfirmed waits only when the box is ticked, and marks them, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/search", { javaScriptEnabled });
        try {
          // Work: immediately (0 days).
          await typeWait(page, "waitWork", "0");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Desert Crossing Living"]);
          assert.equal((await cardFact(page, "Desert Crossing Living", "WORK_START")).replace(/\s+/g, " "), "May begin immediately Overnight shifts require staff approval.", "immediate work, with the overnight limit shown");
          assert.equal(await page.locator(".result-card__flag").count(), 0);

          const include = await tabUntil(page, (s) => s.id === "waitUnknown");
          assert.ok(include.outline);
          await page.keyboard.press("Space");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
          assert.ok((await appliedItems(page)).includes("Unconfirmed waiting periods included"));
          const flags = await page.locator(".result-card__flag").allTextContents();
          assert.deepEqual(flags, ["Waiting period not confirmed for work. Shown because you chose to include unconfirmed waiting periods. It is not a confirmed match for your limit."]);
        } finally {
          await context.close();
        }
      });

      it(`keeps a custom 10-day limit through a validation error, Apply, Cancel and a profile round trip, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/", { javaScriptEnabled });
        try {
          await tabUntil(page, (s) => s.id === "place");
          await page.keyboard.type("86442");
          await page.keyboard.press("Tab");
          await page.keyboard.press("ArrowDown"); // 10 -> 25 miles
          await tabUntil(page, (s) => s.text === "Find housing");
          await submitWithEnter(page);
          assert.equal((await cardTitles(page)).length, 4);

          // A fractional limit is refused; the typed value and the last results stay.
          await typeWait(page, "waitVisitors", "10.5");
          await applyFilters(page);
          assert.match(await page.title(), /^Error:/);
          assert.equal(await page.locator("#waitVisitors").inputValue(), "10.5", "the entered value is kept");
          assert.match(await page.locator("#waitVisitors-error").textContent(), /as a whole number, such as 0, 10 or 30/);
          assert.equal((await cardTitles(page)).length, 4, "the last applied results stay");
          assert.match(await page.evaluate(() => document.activeElement.className), /error-summary/, "focus starts on the error summary");

          // Correct it to 10 days and apply.
          await typeWait(page, "waitVisitors", "10");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"], "7 days fits within 10; Riverbend's 14 does not");
          assert.ok((await appliedItems(page)).includes("Visitors: within 10 days"));

          // Cancel an unapplied change back to the applied 10 days.
          await typeWait(page, "waitVisitors", "20");
          const pending = await page.locator("[data-pending-status]").textContent();
          if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/);
          else assert.equal(pending, "Showing your applied filters.", "no script ran");
          await tabUntil(page, (s) => s.text === "Cancel changes");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(await page.locator("#waitVisitors").inputValue(), "10");
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"]);

          // Profile round trip.
          await tabUntil(page, (s) => s.text === "View program: Canyon Path Residence");
          await submitWithEnter(page);
          assertPath(page, `/programs/${CANYON}`);
          await tabUntil(page, (s) => s.text === "Back to results");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(await page.locator("#waitVisitors").inputValue(), "10");
          assert.ok((await appliedItems(page)).includes("Visitors: within 10 days"));
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"]);
          await page.keyboard.press("Tab");
          assert.equal((await focused(page)).text, "View program: Canyon Path Residence");
        } finally {
          await context.close();
        }
      });
    }
  }

  it("never put criteria in a URL: every navigation was a bare page, and filter submissions were POSTs", () => {
    assert.ok(navigations.length > 30, `navigations recorded: ${navigations.length}`);
    for (const nav of navigations) {
      assert.doesNotMatch(nav.url, CRITERIA_IN_URL, `${nav.method} ${nav.url}`);
      assert.equal(new URL(nav.url).search, "", `${nav.method} ${nav.url}`);
    }
    assert.ok(navigations.filter((n) => n.method === "POST").length >= 28);
  });

  it("loaded no external resources and raised no console, CSP or script errors", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
