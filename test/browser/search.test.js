// Search journey in a real browser. Every flow (Search, Apply, Cancel,
// broadening and validation errors) runs with JavaScript enabled and with it
// disabled, using the keyboard, and checks that criteria never reach a URL:
// each navigation request is recorded, and search submissions must be POSTs
// to a bare /search. Also covers pending versus applied filters, the
// narrow-screen jump link, and wide and narrow layouts. Uses the installed
// Google Chrome through playwright-core. Screenshots go to
// test-results/browser/ (untracked) for manual review.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startTestServer } from "../helpers.js";
import { PROJECT_ROOT } from "../../src/config.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const DESKTOP = { width: 1280, height: 900 };
const CRITERIA_IN_URL = /[?&](place|radius|maxWeekly|unknownCost|applied|intent)=|86442|Phoenix|Atlantis|20,00|20%2C00/i;

describe("browser: housing search", () => {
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

  async function openPage(viewport, urlPath = "/", { javaScriptEnabled = true } = {}) {
    const context = await browser.newContext({ viewport, javaScriptEnabled });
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
        className: typeof el.className === "string" ? el.className : "",
        text: (el.textContent ?? "").trim().replace(/\s+/g, " "),
        value: el.value ?? null,
        outline: style.outlineStyle === "solid" && parseFloat(style.outlineWidth) >= 2,
      };
    });
  const cardTitles = (page) => page.locator(".result-card__title").allTextContents();
  const appliedItems = (page) => page.locator(".applied-summary__item").allTextContents();

  async function tabUntil(page, predicate, max = 40) {
    for (let i = 0; i < max; i += 1) {
      await page.keyboard.press("Tab");
      const state = await focused(page);
      if (predicate(state)) return state;
    }
    throw new Error("Element not reached by keyboard");
  }

  // Presses Enter on the focused control and waits for the resulting page.
  async function submitWithEnter(page) {
    await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
  }

  // The address bar after a flow: /search with no query string (a fragment
  // such as #results-heading is fine), and nothing that names criteria.
  function assertCleanUrl(page) {
    const url = new URL(page.url());
    assert.equal(url.pathname, "/search");
    assert.equal(url.search, "", `no query string in ${page.url()}`);
    assert.doesNotMatch(page.url(), CRITERIA_IN_URL);
  }

  // Fills the homepage form with the keyboard and submits it.
  async function searchFromHome(page, { place = "", maxWeekly = "", radius = null, unknownCost = false }) {
    await page.locator("#place").focus();
    await page.keyboard.press("Control+A");
    if (place) await page.keyboard.type(place);
    if (radius) await page.locator("#radius").selectOption(radius);
    await page.locator("#maxWeekly").focus();
    await page.keyboard.press("Control+A");
    if (maxWeekly) await page.keyboard.type(maxWeekly);
    if (unknownCost) await page.locator("#unknownCost").check();
    await page.locator("#maxWeekly").focus();
    await submitWithEnter(page);
  }

  for (const javaScriptEnabled of [true, false]) {
    const mode = javaScriptEnabled ? "with JavaScript" : "without JavaScript";

    it(`searches from the homepage using only the keyboard, ${mode}`, async () => {
      const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled });
      try {
        const place = await tabUntil(page, (s) => s.id === "place");
        assert.ok(place.outline, "place field shows a focus outline");
        await page.keyboard.type("86442");
        await page.keyboard.press("Tab");
        const radius = await focused(page);
        assert.equal(radius.id, "radius");
        assert.equal(radius.value, "10");
        await page.keyboard.press("Tab");
        assert.equal((await focused(page)).id, "maxWeekly");
        await page.keyboard.type("200");
        await page.keyboard.press("Tab");
        assert.equal((await focused(page)).id, "unknownCost");
        await page.keyboard.press("Tab");
        const submit = await focused(page);
        assert.equal(submit.text, "Search programs");
        assert.ok(submit.outline, "submit button shows a focus outline");
        await submitWithEnter(page);

        assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House"]);
        assert.deepEqual(await appliedItems(page), ["Within 10 miles of ZIP 86442", "Up to $200 a week", "Sort: Nearest first (automatic)"]);
        assert.match(await page.title(), /^2 programs: Housing search results/);
        assertCleanUrl(page);
        assert.equal(navigations.at(-1).method, "POST", "the search was submitted as a POST");
        if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, "search-results-desktop.png"), fullPage: true });
      } finally {
        await context.close();
      }
    });

    it(`applies changed filters and cancels unapplied ones, ${mode}`, async () => {
      const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled });
      try {
        await searchFromHome(page, { place: "86442", maxWeekly: "200" });
        assert.equal((await cardTitles(page)).length, 2);

        // Apply: raise the budget and press Enter in the field.
        await page.locator("#maxWeekly").focus();
        await page.keyboard.press("Control+A");
        await page.keyboard.type("300");
        await submitWithEnter(page);
        assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living"]);
        assert.ok((await appliedItems(page)).includes("Up to $300 a week"));
        assertCleanUrl(page);

        // Cancel: edit fields, then activate Cancel changes from the keyboard.
        await page.locator("#place").focus();
        await page.keyboard.press("Control+A");
        await page.keyboard.type("Phoenix");
        await page.locator("#radius").selectOption("50");
        // Confirms the mode: only the JavaScript enhancement announces pending edits.
        const pending = await page.locator("[data-pending-status]").textContent();
        if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/);
        else assert.equal(pending, "Showing your applied filters.", "no script ran");
        const cancel = await tabUntil(page, (s) => s.text === "Cancel changes");
        assert.ok(cancel.outline);
        await submitWithEnter(page);
        assert.equal(await page.locator("#place").inputValue(), "86442", "edits discarded");
        assert.equal(await page.locator("#radius").inputValue(), "10");
        assert.equal(await page.locator("#maxWeekly").inputValue(), "300");
        assert.equal((await cardTitles(page)).length, 3, "applied results unchanged");
        assert.equal(await page.locator("[data-pending-status]").textContent(), "Showing your applied filters.");
        assertCleanUrl(page);
      } finally {
        await context.close();
      }
    });

    it(`keeps the criteria when nothing matches and broadens from the keyboard, ${mode}`, async () => {
      const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled });
      try {
        await searchFromHome(page, { place: "Phoenix" });
        assert.equal(await page.locator("#results-heading").textContent(), "No published programs match all of your criteria");
        assert.deepEqual(await cardTitles(page), []);
        assert.equal(await page.locator("#place").inputValue(), "Phoenix", "criteria preserved in the form");
        assert.equal(await page.locator("#radius").inputValue(), "10");
        assert.deepEqual(await appliedItems(page), ["Within 10 miles of Phoenix", "Any weekly cost", "Sort: Nearest first (automatic)"]);
        assertCleanUrl(page);
        if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, "search-no-matches-desktop.png"), fullPage: true });

        const broaden = await tabUntil(page, (s) => s.text === "Search all of Arizona, without a city or ZIP");
        assert.ok(broaden.outline, "broadening button shows a focus outline");
        await submitWithEnter(page);
        assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House", "Riverbend Transition House"]);
        assert.deepEqual(await appliedItems(page), ["All of Arizona (no city or ZIP)", "Any weekly cost", "Sort: Program name, A to Z (automatic)"]);
        assertCleanUrl(page);
      } finally {
        await context.close();
      }
    });

    it(`keeps the typed value and the last results after invalid input, ${mode}`, async () => {
      const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled });
      try {
        await searchFromHome(page, { place: "86442", maxWeekly: "200" });

        // A malformed budget is rejected, not reinterpreted as $2,000.
        await page.locator("#maxWeekly").focus();
        await page.keyboard.press("Control+A");
        await page.keyboard.type("20,00");
        await submitWithEnter(page);
        assert.match(await page.title(), /^Error:/);
        assert.equal(await page.locator("#maxWeekly").inputValue(), "20,00", "typed value kept");
        assert.match(await page.locator("#maxWeekly-error").textContent(), /commas only between thousands/);
        assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House"], "last applied results kept");
        assert.ok((await appliedItems(page)).includes("Up to $200 a week"), "the applied budget is still $200");
        assert.match(await page.locator("#results-heading").textContent(), /From your last applied search/);
        assertCleanUrl(page);
        // The summary's HTML autofocus places focus there even without scripts.
        assert.match((await focused(page)).className, /error-summary/, "focus starts on the error summary");
        if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, "search-error-desktop.png"), fullPage: true });

        // The error summary link leads to the field, with or without JavaScript.
        const link = await tabUntil(page, (s) => /commas only between thousands/.test(s.text));
        assert.ok(link.outline);
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => document.activeElement?.id === "maxWeekly");
        assert.equal((await focused(page)).value, "20,00");
        assert.equal(new URL(page.url()).search, "", "the fragment link adds no query string");

        // A second invalid field: the place, with the budget still invalid.
        await page.locator("#place").focus();
        await page.keyboard.press("Control+A");
        await page.keyboard.type("Atlantis");
        await submitWithEnter(page);
        assert.equal(await page.locator(".error-summary li").count(), 2);
        assert.equal(await page.locator("#place").inputValue(), "Atlantis");
        assert.equal(await page.locator("#maxWeekly").inputValue(), "20,00");
        assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House"]);
        assertCleanUrl(page);
      } finally {
        await context.close();
      }
    });
  }

  it("marks unapplied changes without changing results (JavaScript enhancement)", async () => {
    const { context, page } = await openPage(DESKTOP, "/");
    try {
      await searchFromHome(page, { place: "86442", maxWeekly: "200" });
      const status = page.locator("[data-pending-status]");
      assert.equal(await status.textContent(), "Showing your applied filters.");
      await page.locator("#maxWeekly").focus();
      await page.keyboard.press("Control+A");
      await page.keyboard.type("300");
      assert.match(await status.textContent(), /Changes waiting to be applied/);
      assert.ok(await page.locator("form[data-search-form].is-dirty").count());
      assert.ok((await appliedItems(page)).includes("Up to $200 a week"), "applied summary unchanged");
      assert.equal((await cardTitles(page)).length, 2, "results unchanged until applied");
    } finally {
      await context.close();
    }
  });

  it("offers a jump to the results on narrow screens only, and it moves focus there", async () => {
    const narrow = await openPage({ width: 390, height: 844 }, "/");
    try {
      await searchFromHome(narrow.page, { place: "86442", maxWeekly: "200" });
      const jump = await tabUntil(narrow.page, (s) => s.text === "Go to results");
      assert.ok(jump.outline);
      await narrow.page.keyboard.press("Enter");
      assert.equal((await focused(narrow.page)).id, "results-heading");
      const top = await narrow.page.evaluate(() => document.getElementById("results-heading").getBoundingClientRect().top);
      assert.ok(top > -2 && top < 200, `results heading scrolled into view (top ${top})`);
      assert.equal(new URL(narrow.page.url()).hash, "#results-heading");
      assert.equal(new URL(narrow.page.url()).search, "");
    } finally {
      await narrow.context.close();
    }
    const wide = await openPage(DESKTOP, "/search");
    try {
      assert.equal(await wide.page.locator(".results-jump").isVisible(), false, "not shown beside the two-column layout");
    } finally {
      await wide.context.close();
    }
  });

  const STATES = {
    results: async (page) => searchFromHome(page, { place: "86442", radius: "25", maxWeekly: "200", unknownCost: true }),
    "no-matches": async (page) => searchFromHome(page, { place: "Phoenix", maxWeekly: "150" }),
    error: async (page) => {
      await searchFromHome(page, { place: "86442" });
      await page.locator("#place").fill("Atlantis");
      await page.locator("#maxWeekly").fill("lots");
      await page.locator("#maxWeekly").focus();
      await submitWithEnter(page);
    },
    home: async () => {},
  };

  for (const viewport of [
    { name: "320", width: 320, height: 640 },
    { name: "390", width: 390, height: 844 },
    { name: "768", width: 768, height: 1024 },
    { name: "1280", width: 1280, height: 900 },
  ]) {
    it(`lays out results, no-match, error and home pages without overflow at ${viewport.width}px`, async () => {
      for (const [label, reach] of Object.entries(STATES)) {
        const { context, page } = await openPage({ width: viewport.width, height: viewport.height }, "/");
        try {
          await reach(page);
          const metrics = await page.evaluate(() => {
            const doc = document.documentElement;
            const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
            const small = [...document.querySelectorAll("main input:not([type=hidden]):not([type=checkbox]), main select, main .button, main .link-button, main label.checkbox-label, main .action-link")]
              .filter((el) => el.getClientRects().length > 0)
              .map((el) => ({ name: el.id || el.textContent.trim().slice(0, 30), height: el.getBoundingClientRect().height }))
              .filter((t) => t.height < 44);
            return {
              overflow: doc.scrollWidth > doc.clientWidth,
              offenders: [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > doc.clientWidth + 1).map((el) => el.className || el.tagName).slice(0, 5),
              bodyFont: parseFloat(getComputedStyle(document.body).fontSize),
              small,
              form: box("form[data-search-form]"),
              results: box(".results"),
            };
          });
          assert.ok(!metrics.overflow, `${label} at ${viewport.width}px overflows: ${metrics.offenders.join(", ")}`);
          assert.ok(metrics.bodyFont >= 16, `${label}: body text at least 16px`);
          assert.deepEqual(metrics.small, [], `${label} at ${viewport.width}px: targets at least 44px high`);
          if (metrics.form && metrics.results) {
            if (viewport.width >= 1280) assert.ok(metrics.form.right <= metrics.results.left, `${label}: filters beside results on wide screens`);
            if (viewport.width <= 390) assert.ok(metrics.form.bottom <= metrics.results.top, `${label}: filters stacked above results on narrow screens`);
          }
          await page.screenshot({ path: path.join(SHOTS, `search-${label}-${viewport.name}.png`), fullPage: true });
        } finally {
          await context.close();
        }
      }
    });
  }

  it("never put criteria in a URL: every navigation was a bare page, and searches were POSTs", () => {
    assert.ok(navigations.length > 40, `navigations recorded: ${navigations.length}`);
    for (const nav of navigations) {
      assert.doesNotMatch(nav.url, CRITERIA_IN_URL, `${nav.method} ${nav.url}`);
      assert.equal(new URL(nav.url).search, "", `${nav.method} ${nav.url}`);
    }
    const posts = navigations.filter((n) => n.method === "POST");
    assert.ok(posts.length > 20 && posts.every((n) => new URL(n.url).pathname === "/search"), "search submissions are POSTs to /search");
  });

  it("loaded no external resources and raised no console, CSP or script errors", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
