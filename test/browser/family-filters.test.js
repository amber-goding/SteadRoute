// Household and family filters in a real browser, by keyboard only, on
// desktop and narrow screens, with JavaScript enabled and disabled: Canyon
// Path's 7-day visits, a child under 5 that excludes it even with unknowns
// included, explicit and marked inclusion, the household disclosure, and the
// profile round trip back to the same results. Every navigation is recorded
// to check that household details never reach a URL. Uses the installed
// Google Chrome through playwright-core.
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
const CRITERIA_IN_URL = /[?&](place|radius|applied|intent|sort|wait\w*|children\w*|partner|otherMembers|householdAlone|need\w+|familyUnknown)=|86442/i;
const DESERT = ids.programLocations.desert;
// The household disclosure; the employment and transportation disclosures have their own tests.
const HOUSEHOLD_DETAILS = 'details.filter-details:has(summary:text-is("Household and family support"))';

describe("browser: household and family filters", () => {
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
      return { id: el.id, tag: el.tagName, text: (el.textContent ?? "").trim().replace(/\s+/g, " "), outline: style.outlineStyle === "solid" && parseFloat(style.outlineWidth) >= 2 };
    });
  const cardTitles = (page) => page.locator(".result-card__title").allTextContents();
  const appliedItems = (page) => page.locator(".applied-summary__item").allTextContents();
  async function tabUntil(page, predicate, { max = 90, reverse = false } = {}) {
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
  async function typeInto(page, id, text, options) {
    const state = await tabUntil(page, (s) => s.id === id, options);
    assert.ok(state.outline, `${id} shows a focus outline`);
    await page.keyboard.press("Control+A");
    await page.keyboard.type(text);
    assert.equal(await page.locator(`#${id}`).inputValue(), text);
  }
  async function tick(page, id, options) {
    const state = await tabUntil(page, (s) => s.id === id, options);
    assert.ok(state.outline, `${id} shows a focus outline`);
    await page.keyboard.press("Space");
    assert.equal(await page.locator(`#${id}`).isChecked(), true);
  }
  async function applyFilters(page, options) {
    await tabUntil(page, (s) => s.text === "Apply filters", options);
    await submitWithEnter(page);
    assertPath(page, "/search");
  }

  for (const viewport of VIEWPORTS) {
    for (const javaScriptEnabled of [true, false]) {
      const mode = javaScriptEnabled ? "with JavaScript" : "without JavaScript";

      it(`keeps Canyon Path's 7-day visits apart from family housing, marks included unknowns, and round-trips a profile, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/", { javaScriptEnabled });
        try {
          await tabUntil(page, (s) => s.id === "place");
          await page.keyboard.type("86442");
          await page.keyboard.press("Tab");
          await page.keyboard.press("ArrowDown"); // 10 -> 25 miles
          await tabUntil(page, (s) => s.text === "Find housing");
          await submitWithEnter(page);

          // Visits within 7 days: Canyon Path.
          await tabUntil(page, (s) => s.id === "wait-policy");
          await page.keyboard.press("Enter");
          await typeInto(page, "waitVisitors", "7");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"]);

          // Open the household disclosure by keyboard and add a child under 5.
          assert.equal(await page.locator(HOUSEHOLD_DETAILS).getAttribute("open"), null, "closed until used");
          const summary = await tabUntil(page, (s) => s.tag === "SUMMARY" && s.text === "Household and family support");
          assert.ok(summary.outline, "the disclosure summary shows a focus outline");
          await page.keyboard.press("Enter");
          assert.equal(await page.locator(HOUSEHOLD_DETAILS).getAttribute("open"), "");
          await typeInto(page, "childrenUnder5", "1");
          const pending = await page.locator("[data-pending-status]").textContent();
          if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/);
          else assert.equal(pending, "Showing your applied filters.", "no script ran");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), [], "Canyon Path confirms it cannot house children");
          assert.ok((await appliedItems(page)).includes("Household: you, 1 child (1 under 5)"));
          assert.equal(await page.locator(HOUSEHOLD_DETAILS).getAttribute("open"), "", "open again because it holds a value");

          // Include unconfirmed family details and waits: Canyon Path stays out.
          await tick(page, "familyUnknown");
          await tick(page, "waitUnknown", { reverse: true });
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Desert Crossing Living", "Mesa Grove House"]);
          assert.ok((await appliedItems(page)).includes("Unconfirmed family details included"));
          const desertFlags = await page.locator(".result-card", { has: page.locator(".result-card__title", { hasText: "Desert Crossing Living" }) }).locator(".result-card__flag").allTextContents();
          assert.match(desertFlags[0], /^Family details not confirmed for children\./);
          if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, `family-filters-${viewport.name}.png`), fullPage: true });

          // Profile round trip.
          await tabUntil(page, (s) => s.text === "View program: Desert Crossing Living");
          await submitWithEnter(page);
          assertPath(page, `/programs/${DESERT}`);
          const household = await page.locator('[data-family-group="household"]').innerText();
          assert.match(household, /Children living with you\s+Not yet confirmed/);
          assert.doesNotMatch(await page.locator("main").innerText(), /Household: you/, "the profile does not echo the household request");
          await tabUntil(page, (s) => s.text === "Back to results");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(new URL(page.url()).hash, `#result-${DESERT}`);
          assert.deepEqual(await cardTitles(page), ["Desert Crossing Living", "Mesa Grove House"]);
          assert.equal(await page.locator("#childrenUnder5").inputValue(), "1");
          assert.equal(await page.locator("#waitVisitors").inputValue(), "7");
          assert.equal(await page.locator("#familyUnknown").isChecked(), true);
          assert.equal(await page.locator(HOUSEHOLD_DETAILS).getAttribute("open"), "");
          if (javaScriptEnabled) assert.equal((await focused(page)).id, `result-${DESERT}`);
          await page.keyboard.press("Tab");
          assert.equal((await focused(page)).text, "View program: Desert Crossing Living");
        } finally {
          await context.close();
        }
      });
    }
  }

  for (const viewport of [
    { name: "320", width: 320, height: 640 },
    { name: "1280", width: 1280, height: 900 },
  ]) {
    it(`lays out the open household section without overflow at ${viewport.width}px`, async () => {
      const { context, page } = await openPage(viewport, "/search");
      try {
        await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const small = [...document.querySelectorAll("main details input:not([type=checkbox]), main details label.checkbox-label, main details summary")]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => ({ name: el.id || el.textContent.trim().slice(0, 30), height: el.getBoundingClientRect().height }))
            .filter((t) => t.height < 44);
          return { overflow: doc.scrollWidth > doc.clientWidth, small };
        });
        assert.ok(!metrics.overflow, "no horizontal overflow");
        assert.deepEqual(metrics.small, [], "targets at least 44px high");
        await page.locator(HOUSEHOLD_DETAILS).screenshot({ path: path.join(SHOTS, `family-panel-${viewport.name}.png`) });
      } finally {
        await context.close();
      }
    });
  }

  it("never put household details in a URL: every navigation was a bare page, and filter submissions were POSTs", () => {
    assert.ok(navigations.length > 20, `navigations recorded: ${navigations.length}`);
    for (const nav of navigations) {
      assert.doesNotMatch(nav.url, CRITERIA_IN_URL, `${nav.method} ${nav.url}`);
      assert.equal(new URL(nav.url).search, "", `${nav.method} ${nav.url}`);
    }
    assert.ok(navigations.filter((n) => n.method === "POST").length >= 24);
  });

  it("loaded no external resources and raised no console, CSP or script errors", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
