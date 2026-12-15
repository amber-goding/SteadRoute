import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { startTestServer } from "../helpers.js";

const canyon = "Canyon Path Residence";
const riverbend = "Riverbend Transition House";
const desert = "Desert Crossing Living";
const mesa = "Mesa Grove House";
const screenshots = path.join(PROJECT_ROOT, "test-results", "browser");

describe("browser: compare programs", () => {
  let server;
  let browser;

  before(async () => {
    mkdirSync(screenshots, { recursive: true });
    server = await startTestServer();
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });

  after(async () => {
    await browser?.close();
    await server?.close();
  });

  for (const [width, javaScriptEnabled] of [[1280, true], [390, true], [1280, false], [320, false]]) {
    it(`compares, cancels and replaces a fourth choice, and restores results at ${width}px with JavaScript ${javaScriptEnabled ? "on" : "off"}`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.setDefaultNavigationTimeout(5000);
      const errors = [];
      const navigations = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (request.isNavigationRequest()) navigations.push(new URL(request.url()));
      });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const press = async (name) => {
        await button(name).focus();
        await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
      };
      // After a navigation the browser moves focus to the page's own target; wait for it to be there
      // natively (not set by the test) before asserting on it or pressing Tab.
      const focusedHeadingIs = (id) => page.waitForFunction((expected) => document.activeElement?.id === expected, id);
      const chosen = () => page.locator(".comparison-toggle[aria-pressed='true']").count();
      const selectedNames = () => page.locator(".comparison-selected li > span:first-child").allTextContents();

      try {
        await page.goto(server.baseUrl + "/search");
        await page.locator("#place").fill("86442");
        await page.locator("#radius").selectOption("25");
        await page.locator("#maxWeekly").fill("300");
        await page.locator("#unknownCost").check();
        await page.locator("#sort").selectOption("cost");
        await press("Apply filters");
        const original = await page.locator(".result-card__title").allTextContents();
        assert.deepEqual(original, [riverbend, canyon, desert, mesa]);
        await press(`View program: ${canyon}`);
        assert.match(await page.locator(".quick-facts").innerText(), /Allowed after 7 days/);
        await press("Compare");
        assert.equal(await chosen(), 1);
        assert.deepEqual(await page.locator(".result-card__title").allTextContents(), original);
        await press(`Compare: ${riverbend}`);
        await press("Compare selected");
        assert.deepEqual(await page.locator(".comparison-topic").first().locator("h3").allTextContents(), [canyon, riverbend]);
        await press("Back to results");
        await press(`Compare: ${desert}`);
        assert.equal(await chosen(), 3);
        assert.equal(await button(`Compare: ${mesa}`).getAttribute("aria-pressed"), "false");

        await press(`Compare: ${mesa}`);
        await focusedHeadingIs("comparison-replace");
        assert.equal(await page.evaluate(() => document.activeElement.tagName), "H2");
        await page.keyboard.press("Tab");
        assert.equal((await page.locator(":focus").textContent()).trim(), `Replace ${canyon}`);
        if (width === 390) await page.screenshot({ path: path.join(screenshots, "comparison-replacement.png"), fullPage: false });
        assert.equal(await chosen(), 3);
        await press("Keep current selections");
        assert.deepEqual(await selectedNames(), [canyon, riverbend, desert]);
        await press(`Compare: ${mesa}`);
        await press(`Replace ${riverbend}`);
        assert.equal(await chosen(), 3);
        assert.deepEqual(await selectedNames(), [canyon, mesa, desert]);
        await press("Compare selected");
        assert.equal(new URL(page.url()).pathname, "/compare");
        assert.deepEqual(await page.locator(".comparison-topic").first().locator("h3").allTextContents(), [canyon, mesa, desert]);
        const grid = await page.locator(".comparison-columns").first().evaluate((element) => ({
          columns: getComputedStyle(element).gridTemplateColumns.split(" ").length,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }));
        assert.equal(grid.columns, width >= 768 ? 3 : 1);
        assert.equal(grid.overflow, false);
        if (javaScriptEnabled) await page.screenshot({ path: path.join(screenshots, `comparison-${width}.png`), fullPage: true });
        await press(`View program: ${mesa}`);
        await press("Back to comparison");
        await press("Back to results");
        await focusedHeadingIs("comparison-selection");
        assert.deepEqual(await page.locator(".result-card__title").allTextContents(), original);
        assert.equal(await page.locator("#place").inputValue(), "86442");
        assert.equal(await page.locator("#radius").inputValue(), "25");
        assert.equal(await page.locator("#maxWeekly").inputValue(), "300");
        assert.equal(await page.locator("#unknownCost").isChecked(), true);
        assert.equal(await page.locator("#sort").inputValue(), "cost");
        assert.deepEqual(await selectedNames(), [canyon, mesa, desert]);
        assert.ok(navigations.every((url) => url.origin === server.baseUrl && !url.search));
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
});
