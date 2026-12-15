// Employment filters in a real browser, by keyboard only, on desktop and
// narrow screens, with JavaScript enabled and disabled: Desert Crossing's
// immediate work start, approval-only overnight shifts that stay unconfirmed
// until explicitly included and then marked, the employment disclosure, and
// the profile round trip back to the same results. Every navigation is
// recorded to check that employment choices never reach a URL. Uses the
// installed Google Chrome through playwright-core.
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
const CRITERIA_IN_URL = /[?&](place|radius|applied|intent|sort|wait\w*|entryNoJob|shift\w+|need\w+|employmentUnknown)=|86442/i;
const DESERT = ids.programLocations.desert;
// The employment disclosure; the household disclosure has its own test.
const EMPLOYMENT_DETAILS = "details[data-employment-filters]";

describe("browser: employment filters", () => {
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
  const cardOf = (page, name) => page.locator(".result-card", { has: page.locator(".result-card__title", { hasText: name }) });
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

      it(`matches Desert Crossing's immediate work but leaves approval-only overnight shifts unconfirmed, and round-trips a profile, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/", { javaScriptEnabled });
        try {
          await tabUntil(page, (s) => s.id === "place");
          await page.keyboard.type("86442");
          await page.keyboard.press("Tab");
          await page.keyboard.press("ArrowDown"); // 10 -> 25 miles
          await tabUntil(page, (s) => s.text === "Find housing");
          await submitWithEnter(page);
          assert.equal((await cardTitles(page)).length, 4);

          // Work may begin immediately: Canyon Path and Desert Crossing.
          await tabUntil(page, (s) => s.id === "wait-policy");
          await page.keyboard.press("Enter");
          await typeInto(page, "waitWork", "0");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Desert Crossing Living"]);
          assert.deepEqual(await cardOf(page, "Desert Crossing Living").locator(".result-card__flag").allTextContents(), [], "a confirmed immediate start is not flagged");

          // Open the employment disclosure by keyboard and require overnight shifts.
          assert.equal(await page.locator(EMPLOYMENT_DETAILS).getAttribute("open"), null, "closed until used");
          const summary = await tabUntil(page, (s) => s.tag === "SUMMARY" && s.text === "Employment");
          assert.ok(summary.outline, "the disclosure summary shows a focus outline");
          await page.keyboard.press("Enter");
          assert.equal(await page.locator(EMPLOYMENT_DETAILS).getAttribute("open"), "");
          await tick(page, "shiftOvernight");
          const pending = await page.locator("[data-pending-status]").textContent();
          if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/);
          else assert.equal(pending, "Showing your applied filters.", "no script ran");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), [], "approval-only overnight work is not a confirmed match");
          assert.ok((await appliedItems(page)).includes("Shifts needed: overnight shifts"));
          assert.equal(await page.locator(EMPLOYMENT_DETAILS).getAttribute("open"), "", "open again because it holds a choice");
          assert.match(await page.locator(".results").innerText(), /Also show programs whose employment details are not confirmed \(2 published programs\)/);

          // Explicitly include unconfirmed employment details: marked, not confirmed.
          await tick(page, "employmentUnknown");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Desert Crossing Living"]);
          assert.ok((await appliedItems(page)).includes("Unconfirmed employment details included"));
          const desert = cardOf(page, "Desert Crossing Living");
          assert.deepEqual(await desert.locator(".result-card__flag").allTextContents(), ["Employment details not confirmed for overnight shifts. Shown because you chose to include unconfirmed employment details. It is not a confirmed match for your work needs."]);
          assert.match(await desert.locator('[data-employment="SHIFT_OVERNIGHT"]').innerText(), /Overnight shifts\s+Depends on conditions\s+Overnight shifts require staff approval\./);
          assert.match(await desert.locator('[data-wait="WORK_START"]').innerText(), /Work\s+May begin immediately\s+Overnight shifts require staff approval\./);
          if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, `employment-filters-${viewport.name}.png`), fullPage: true });

          // Profile round trip.
          await tabUntil(page, (s) => s.text === "View program: Desert Crossing Living");
          await submitWithEnter(page);
          assertPath(page, `/programs/${DESERT}`);
          const work = await page.locator('[data-employment-group="work"]').innerText();
          assert.match(work, /Overnight shifts\s+Depends on conditions\s+Overnight shifts require staff approval\./);
          assert.match(work, /Job required before entry\s+Not yet confirmed/);
          assert.match(await page.locator('[data-employment-group="support"]').innerText(), /Job training\s+Not yet confirmed/);
          assert.doesNotMatch(await page.locator("main").innerText(), /Shifts needed|Unconfirmed employment/, "the profile does not echo the employment choices");
          await tabUntil(page, (s) => s.text === "Back to results");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(new URL(page.url()).hash, `#result-${DESERT}`);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Desert Crossing Living"]);
          assert.equal(await page.locator("#waitWork").inputValue(), "0");
          assert.equal(await page.locator("#shiftOvernight").isChecked(), true);
          assert.equal(await page.locator("#employmentUnknown").isChecked(), true);
          assert.equal(await page.locator("#shiftEvening").isChecked(), false);
          assert.equal(await page.locator(EMPLOYMENT_DETAILS).getAttribute("open"), "");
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
    it(`lays out the open employment section without overflow at ${viewport.width}px`, async () => {
      const { context, page } = await openPage(viewport, "/search");
      try {
        await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const section = document.querySelector("details[data-employment-filters]");
          const small = [...section.querySelectorAll("label.checkbox-label, summary")]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => ({ name: el.id || el.textContent.trim().slice(0, 30), height: el.getBoundingClientRect().height }))
            .filter((t) => t.height < 44);
          return { overflow: doc.scrollWidth > doc.clientWidth, small, boxes: section.querySelectorAll("input[type=checkbox]").length };
        });
        assert.ok(!metrics.overflow, "no horizontal overflow");
        assert.deepEqual(metrics.small, [], "targets at least 44px high");
        assert.equal(metrics.boxes, 8, "seven choices and the unconfirmed-inclusion choice");
        await page.locator(EMPLOYMENT_DETAILS).screenshot({ path: path.join(SHOTS, `employment-panel-${viewport.name}.png`) });
      } finally {
        await context.close();
      }
    });
  }

  it("never put employment choices in a URL: every navigation was a bare page, and filter submissions were POSTs", () => {
    assert.ok(navigations.length > 10, `navigations recorded: ${navigations.length}`);
    for (const nav of navigations) {
      assert.doesNotMatch(nav.url, CRITERIA_IN_URL, `${nav.method} ${nav.url}`);
      assert.equal(new URL(nav.url).search, "", `${nav.method} ${nav.url}`);
    }
    assert.ok(navigations.filter((n) => n.method === "POST").length >= 20);
  });

  it("loaded no external resources and raised no console, CSP or script errors", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
