// Accessibility filters in a real browser, by keyboard only, on desktop and
// narrow screens, with JavaScript enabled and disabled: Canyon Path's step-free
// entry leaving its bathroom features unknown, Desert Crossing's ground-floor
// room leaving its step-free route and elevator unknown, explicit inclusion
// flagging the feature, the accessibility disclosure, and the profile round
// trip back to the same results. Every navigation is recorded to check that
// accessibility choices never reach a URL. Uses the installed Google Chrome
// through playwright-core.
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
const CRITERIA_IN_URL = /[?&](place|radius|applied|intent|sort|wait\w*|stepFree|groundFloor|elevator|rollInShower|showerSeat|grabBars|wideBathDoor|writtenInstructions|largePrint|signInterpreter|textContact|accessibilityUnknown)=|86442/i;
const DESERT = ids.programLocations.desert;
// The accessibility disclosure.
const ACCESS_DETAILS = "details[data-accessibility-filters]";

describe("browser: accessibility filters", () => {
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
  const flagsOf = (page, name) => cardOf(page, name).locator(".result-card__flag").allTextContents();
  async function tabUntil(page, predicate, { max = 120, reverse = false } = {}) {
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
  async function toggle(page, id, expected) {
    const state = await tabUntil(page, (s) => s.id === id);
    assert.ok(state.outline, `${id} shows a focus outline`);
    assert.equal(await page.locator(`#${id}`).isChecked(), !expected, `${id} starts ${expected ? "unchecked" : "checked"}`);
    await page.keyboard.press("Space");
    assert.equal(await page.locator(`#${id}`).isChecked(), expected);
  }
  async function applyFilters(page) {
    await tabUntil(page, (s) => s.text === "Apply filters");
    await submitWithEnter(page);
    assertPath(page, "/search");
  }

  for (const viewport of VIEWPORTS) {
    for (const javaScriptEnabled of [true, false]) {
      const mode = javaScriptEnabled ? "with JavaScript" : "without JavaScript";

      it(`matches step-free entry without its bathroom features, matches a ground-floor room without a step-free route or elevator, flags included features, and round-trips a profile, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/", { javaScriptEnabled });
        try {
          await tabUntil(page, (s) => s.id === "place");
          await page.keyboard.type("86442");
          await page.keyboard.press("Tab");
          await page.keyboard.press("ArrowDown"); // 10 -> 25 miles
          await tabUntil(page, (s) => s.text === "Search programs");
          await submitWithEnter(page);
          assert.equal((await cardTitles(page)).length, 4);

          // Open the accessibility disclosure by keyboard and require step-free entry.
          assert.equal(await page.locator(ACCESS_DETAILS).getAttribute("open"), null, "closed until used");
          const summary = await tabUntil(page, (s) => s.tag === "SUMMARY" && s.text === "Accessibility features");
          assert.ok(summary.outline, "the disclosure summary shows a focus outline");
          await page.keyboard.press("Enter");
          assert.equal(await page.locator(ACCESS_DETAILS).getAttribute("open"), "");
          await toggle(page, "stepFree", true);
          const pending = await page.locator("[data-pending-status]").textContent();
          if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/);
          else assert.equal(pending, "Showing your applied filters.", "no script ran");
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence"]);
          assert.deepEqual(await flagsOf(page, "Canyon Path Residence"), []);
          assert.match(await cardOf(page, "Canyon Path Residence").locator('[data-accessibility="STEP_FREE_ENTRY"]').innerText(), /Step-free entry\s+Available\s+Scope: Entry \(extent not specified in the reviewed listing\)\./);
          assert.ok((await appliedItems(page)).includes("Accessibility features needed: step-free entry"));
          assert.equal(await page.locator(ACCESS_DETAILS).getAttribute("open"), "", "open again because it holds a choice");

          // The bathroom features at Canyon Path are unknown, so a roll-in shower is not a match.
          await toggle(page, "rollInShower", true);
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), []);
          assert.match(await page.locator(".results").innerText(), /Also show programs whose accessibility details are not confirmed \(4 published programs\)/);
          await toggle(page, "accessibilityUnknown", true);
          await applyFilters(page);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
          assert.deepEqual(await flagsOf(page, "Canyon Path Residence"), ["Accessibility details not confirmed for a roll-in shower. Shown because you chose to include unconfirmed accessibility details. It is not a confirmed match for the features you chose."], "the flag names the bathroom feature only");
          assert.match(await cardOf(page, "Canyon Path Residence").locator('[data-accessibility="ROLL_IN_SHOWER"]').innerText(), /Roll-in shower\s+Not yet confirmed/);

          // Desert Crossing's ground-floor room leaves its step-free route and elevator unknown.
          await toggle(page, "stepFree", false);
          await toggle(page, "groundFloor", true);
          await toggle(page, "elevator", true);
          await toggle(page, "rollInShower", false);
          await applyFilters(page);
          assert.deepEqual(await flagsOf(page, "Desert Crossing Living"), ["Accessibility details not confirmed for elevator access. Shown because you chose to include unconfirmed accessibility details. It is not a confirmed match for the features you chose."], "the ground-floor room is confirmed; only the elevator is named");
          assert.match(await cardOf(page, "Desert Crossing Living").locator('[data-accessibility="GROUND_FLOOR_ACCESS"]').innerText(), /Ground-floor access\s+Available\s+Scope: A ground-floor room\./);
          assert.ok((await appliedItems(page)).includes("Accessibility features needed: ground-floor access and elevator access"));
          if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, `accessibility-filters-${viewport.name}.png`), fullPage: true });

          // Profile round trip.
          await tabUntil(page, (s) => s.text === "View program: Desert Crossing Living");
          await submitWithEnter(page);
          assertPath(page, `/programs/${DESERT}`);
          const movement = await page.locator('[data-accessibility-group="movement"]').innerText();
          assert.match(movement, /Step-free entry\s+Not yet confirmed/);
          assert.match(movement, /Ground-floor access\s+Available\s+Scope: A ground-floor room\./);
          assert.match(movement, /Elevator access\s+Not yet confirmed/);
          assert.match(await page.locator('[data-accessibility-group="bathroom"]').innerText(), /Roll-in shower\s+Not yet confirmed/);
          assert.match(await page.locator("main").innerText(), /A feature is not a statement that the whole program is accessible/);
          assert.doesNotMatch(await page.locator("main").innerText(), /Accessibility features needed|Unconfirmed accessibility/, "the profile does not echo the accessibility choices");
          await tabUntil(page, (s) => s.text === "Back to results");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(new URL(page.url()).hash, `#result-${DESERT}`);
          assert.deepEqual(await cardTitles(page), ["Canyon Path Residence", "Riverbend Transition House", "Desert Crossing Living", "Mesa Grove House"]);
          assert.equal(await page.locator("#groundFloor").isChecked(), true);
          assert.equal(await page.locator("#elevator").isChecked(), true);
          assert.equal(await page.locator("#accessibilityUnknown").isChecked(), true);
          assert.equal(await page.locator("#stepFree").isChecked(), false);
          assert.equal(await page.locator(ACCESS_DETAILS).getAttribute("open"), "");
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
    it(`lays out the open accessibility section without overflow at ${viewport.width}px`, async () => {
      const { context, page } = await openPage(viewport, "/search");
      try {
        await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const section = document.querySelector("details[data-accessibility-filters]");
          const small = [...section.querySelectorAll("label.checkbox-label, summary")]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => ({ name: el.id || el.textContent.trim().slice(0, 30), height: el.getBoundingClientRect().height }))
            .filter((t) => t.height < 44);
          return { overflow: doc.scrollWidth > doc.clientWidth, small, boxes: section.querySelectorAll("input[type=checkbox]").length, text: section.querySelectorAll("input[type=text], textarea, select").length };
        });
        assert.ok(!metrics.overflow, "no horizontal overflow");
        assert.deepEqual(metrics.small, [], "targets at least 44px high");
        assert.equal(metrics.boxes, 12, "eleven features and the unconfirmed-inclusion choice");
        assert.equal(metrics.text, 0, "nothing is typed: no diagnosis or condition is asked for");
        await page.locator(ACCESS_DETAILS).screenshot({ path: path.join(SHOTS, `accessibility-panel-${viewport.name}.png`) });
      } finally {
        await context.close();
      }
    });
  }

  it("never put accessibility choices in a URL: every navigation was a bare page, and filter submissions were POSTs", () => {
    assert.ok(navigations.length > 10, `navigations recorded: ${navigations.length}`);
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
