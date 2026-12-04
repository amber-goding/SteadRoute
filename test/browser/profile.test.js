// Program profile journey in a real browser: from sorted results to a
// profile and back, by keyboard only, on desktop and narrow screens, with
// JavaScript enabled and disabled. Checks that View program and Back to
// results are POSTs that keep criteria out of every URL, that section links
// move focus to their section, that Back to results restores the filters and
// sort and returns keyboard focus to the program's card, and that profiles
// lay out without overflow at 320, 390, 768 and 1280 px. Uses the installed
// Google Chrome through playwright-core. Screenshots go to
// test-results/browser/ (untracked) for manual review.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startTestServer } from "../helpers.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { ids } from "../../prisma/seed-data.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const DESKTOP = { name: "desktop", width: 1280, height: 900 };
const NARROW = { name: "narrow", width: 390, height: 844 };
const CRITERIA_IN_URL = /[?&](place|radius|maxWeekly|unknownCost|applied|intent|sort)=|86442|cost|reviewed/i;
const DESERT = ids.programLocations.desert;
const RIVERBEND = ids.programLocations.riverbend;
const COST_ORDER = ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"];

describe("browser: program profiles", () => {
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
        tag: el.tagName,
        className: typeof el.className === "string" ? el.className : "",
        text: (el.textContent ?? "").trim().replace(/\s+/g, " "),
        value: el.value ?? null,
        outline: style.outlineStyle === "solid" && parseFloat(style.outlineWidth) >= 2,
      };
    });
  const cardTitles = (page) => page.locator(".result-card__title").allTextContents();
  const appliedItems = (page) => page.locator(".applied-summary__item").allTextContents();

  async function tabUntil(page, predicate, { max = 60, reverse = false } = {}) {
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
    assert.equal(url.search, "", `no query string in ${page.url()}`);
    assert.doesNotMatch(page.url(), CRITERIA_IN_URL);
  }

  // Homepage search by keyboard: 86442 within 25 miles, up to $300 a week,
  // unconfirmed costs included.
  async function searchFromHome(page) {
    await tabUntil(page, (s) => s.id === "place");
    await page.keyboard.type("86442");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown"); // 10 -> 25 miles
    assert.equal(await page.locator("#radius").inputValue(), "25");
    await page.keyboard.press("Tab");
    await page.keyboard.type("300");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    assert.equal(await page.locator("#unknownCost").isChecked(), true);
    await tabUntil(page, (s) => s.text === "Search programs");
    await submitWithEnter(page);
  }

  for (const viewport of [DESKTOP, NARROW]) {
    for (const javaScriptEnabled of [true, false]) {
      const mode = javaScriptEnabled ? "with JavaScript" : "without JavaScript";

      it(`goes from cost-sorted results to a profile and back by keyboard, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/", { javaScriptEnabled });
        try {
          await searchFromHome(page);
          assert.ok((await appliedItems(page)).includes("Sort: Nearest first (automatic)"), "the default order with a destination");

          // Choose "Weekly cost (low to high)" from the keyboard, then apply.
          const sort = await tabUntil(page, (s) => s.id === "sort");
          assert.ok(sort.outline, "sort control shows a focus outline");
          await page.keyboard.press("ArrowDown"); // Nearest first -> Program name
          await page.keyboard.press("ArrowDown"); // -> Weekly cost
          assert.equal(await page.locator("#sort").inputValue(), "cost");
          const pending = await page.locator("[data-pending-status]").textContent();
          if (javaScriptEnabled) assert.match(pending, /Changes waiting to be applied/, "a sort change is a pending change until applied");
          else assert.equal(pending, "Showing your applied filters.", "no script ran");
          await tabUntil(page, (s) => s.text === "Apply filters");
          await submitWithEnter(page);
          assert.deepEqual(await cardTitles(page), COST_ORDER);
          assert.ok((await appliedItems(page)).includes("Sort: Weekly cost (low to high)"));
          assertPath(page, "/search");

          // View the third result's profile.
          const view = await tabUntil(page, (s) => s.text === "View program: Desert Crossing Living");
          assert.ok(view.outline, "View program shows a focus outline");
          await submitWithEnter(page);
          assertPath(page, `/programs/${DESERT}`);
          assert.equal(navigations.at(-1).method, "POST", "View program posts the applied search instead of putting it in the URL");
          assert.equal(await page.locator("h1").textContent(), "Desert Crossing Living");
          assert.match(await page.title(), /^Desert Crossing Living: Program profile/);
          if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, `profile-desert-${viewport.name}.png`), fullPage: true });

          // A section link moves focus to its section.
          const costsLink = await tabUntil(page, (s) => s.text === "Costs" && s.className.includes("section-nav__link"));
          assert.ok(costsLink.outline, "section link shows a focus outline");
          await page.keyboard.press("Enter");
          await page.waitForFunction(() => document.activeElement?.id === "costs");
          const top = await page.evaluate(() => document.getElementById("costs").getBoundingClientRect().top);
          assert.ok(top > -2 && top < 120, `Costs heading scrolled into view (top ${top})`);
          assert.equal(new URL(page.url()).hash, "#costs");
          assert.equal(new URL(page.url()).search, "");

          // Back to results, reached backwards from the section.
          const back = await tabUntil(page, (s) => s.text === "Back to results", { reverse: true });
          assert.ok(back.outline, "Back to results shows a focus outline");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(new URL(page.url()).hash, `#result-${DESERT}`);
          assert.equal(navigations.at(-1).method, "POST");
          assert.deepEqual(await cardTitles(page), COST_ORDER, "same results in the same order");
          assert.deepEqual(await appliedItems(page), ["Within 25 miles of ZIP 86442", "Up to $300 a week", "Unconfirmed weekly costs included", "Sort: Weekly cost (low to high)"]);
          assert.equal(await page.locator("#place").inputValue(), "86442");
          assert.equal(await page.locator("#radius").inputValue(), "25");
          assert.equal(await page.locator("#maxWeekly").inputValue(), "300");
          assert.equal(await page.locator("#unknownCost").isChecked(), true);
          assert.equal(await page.locator("#sort").inputValue(), "cost");

          // Keyboard focus continues from the program's card.
          if (javaScriptEnabled) assert.equal((await focused(page)).id, `result-${DESERT}`, "focus returns to the card heading");
          const inView = await page.evaluate((id) => {
            const box = document.getElementById(id).getBoundingClientRect();
            return box.top >= -2 && box.bottom <= window.innerHeight + 2;
          }, `result-${DESERT}`);
          assert.ok(inView, "the card is scrolled into view");
          await page.keyboard.press("Tab");
          assert.equal((await focused(page)).text, "View program: Desert Crossing Living", "the next Tab reaches the same card's View program button");
          if (javaScriptEnabled) await page.screenshot({ path: path.join(SHOTS, `profile-back-to-results-${viewport.name}.png`) });
        } finally {
          await context.close();
        }
      });

      it(`keeps an explicit A to Z choice made with a new ZIP in one Apply, through a profile and back, ${viewport.name} ${viewport.width}px, ${mode}`, async () => {
        const { context, page } = await openPage(viewport, "/search", { javaScriptEnabled });
        try {
          const alphabetical = ["Canyon Path Residence", "Desert Crossing Living", "Riverbend Transition House"];
          assert.ok((await appliedItems(page)).includes("Sort: Program name, A to Z (automatic)"), "statewide results use the automatic order");
          const automaticOption = page.locator("#sort option[value='']");

          // Enter a ZIP and choose the explicit A to Z option, then apply once.
          await tabUntil(page, (s) => s.id === "place");
          await page.keyboard.type("86442");
          assert.equal(
            (await automaticOption.textContent()).trim(),
            javaScriptEnabled ? "Nearest first (automatic)" : "Program name, A to Z (automatic)",
            javaScriptEnabled ? "the automatic option says what it will do with a ZIP" : "without scripts the label updates after Apply",
          );
          await tabUntil(page, (s) => s.id === "sort");
          await page.keyboard.press("ArrowDown"); // automatic -> Program name (A to Z)
          assert.equal(await page.locator("#sort").inputValue(), "name");
          assert.equal((await page.locator("#sort option:checked").textContent()).trim(), "Program name (A to Z)");
          await tabUntil(page, (s) => s.text === "Apply filters");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.deepEqual(await cardTitles(page), alphabetical, "alphabetical, not nearest first");
          assert.ok((await appliedItems(page)).includes("Sort: Program name (A to Z)"));
          assert.equal(await page.locator("#place").inputValue(), "86442");
          assert.equal(await page.locator("#sort").inputValue(), "name");
          assert.equal((await automaticOption.textContent()).trim(), "Nearest first (automatic)", "after Apply the automatic option reflects the ZIP");

          // Open the last program's profile and come back.
          await tabUntil(page, (s) => s.text === "View program: Riverbend Transition House");
          await submitWithEnter(page);
          assertPath(page, `/programs/${RIVERBEND}`);
          await tabUntil(page, (s) => s.text === "Back to results");
          await submitWithEnter(page);
          assertPath(page, "/search");
          assert.equal(new URL(page.url()).hash, `#result-${RIVERBEND}`);
          assert.deepEqual(await cardTitles(page), alphabetical, "the same order after Back to results");
          assert.ok((await appliedItems(page)).includes("Sort: Program name (A to Z)"));
          assert.equal(await page.locator("#sort").inputValue(), "name");
          assert.equal(await page.locator("#place").inputValue(), "86442");
          if (javaScriptEnabled) assert.equal((await focused(page)).id, `result-${RIVERBEND}`);
          await page.keyboard.press("Tab");
          assert.equal((await focused(page)).text, "View program: Riverbend Transition House");
        } finally {
          await context.close();
        }
      });
    }
  }

  it("opens a profile directly and browses all programs from it by keyboard", async () => {
    const { context, page } = await openPage(DESKTOP, `/programs/${RIVERBEND}`, { javaScriptEnabled: false });
    try {
      assert.equal(await page.locator(".profile-back form").count(), 0, "no results to return to");
      const browse = await tabUntil(page, (s) => s.text === "Browse all programs");
      assert.ok(browse.outline);
      await submitWithEnter(page);
      assertPath(page, "/search");
      assert.equal((await cardTitles(page)).length, 4);
    } finally {
      await context.close();
    }
  });

  it("opens the source evidence disclosure by keyboard and keeps references as text", async () => {
    const { context, page } = await openPage(DESKTOP, `/programs/${RIVERBEND}`);
    try {
      const summary = await tabUntil(page, (s) => s.tag === "SUMMARY");
      assert.match(summary.text, /Source evidence for this version \(2 records\)/);
      await page.keyboard.press("Enter");
      assert.equal(await page.locator("details.evidence").getAttribute("open"), "");
      assert.ok(await page.locator(".reference-text", { hasText: "https://riverbend.fictional-demo.example/rates" }).isVisible());
      assert.equal(await page.locator("main a[href^='http']").count(), 0, "no clickable external reference");
    } finally {
      await context.close();
    }
  });

  for (const viewport of [
    { name: "320", width: 320, height: 640 },
    { name: "390", width: 390, height: 844 },
    { name: "768", width: 768, height: 1024 },
    { name: "1280", width: 1280, height: 900 },
  ]) {
    it(`lays out profiles without overflow at ${viewport.width}px`, async () => {
      for (const id of [DESERT, RIVERBEND]) {
        const { context, page } = await openPage(viewport, `/programs/${id}`);
        try {
          await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
          const metrics = await page.evaluate(() => {
            const doc = document.documentElement;
            const small = [...document.querySelectorAll("main .button, main .section-nav__link, main summary, main .action-link")]
              .filter((el) => el.getClientRects().length > 0)
              .map((el) => ({ name: el.textContent.trim().slice(0, 30), height: el.getBoundingClientRect().height }))
              .filter((t) => t.height < 44);
            return {
              overflow: doc.scrollWidth > doc.clientWidth,
              offenders: [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > doc.clientWidth + 1).map((el) => el.className || el.tagName).slice(0, 5),
              bodyFont: parseFloat(getComputedStyle(document.body).fontSize),
              small,
              sections: document.querySelectorAll(".profile-section").length,
            };
          });
          assert.ok(!metrics.overflow, `${id} at ${viewport.width}px overflows: ${metrics.offenders.join(", ")}`);
          assert.ok(metrics.bodyFont >= 16, "body text at least 16px");
          assert.deepEqual(metrics.small, [], `${id} at ${viewport.width}px: targets at least 44px high`);
          assert.equal(metrics.sections, 7);
          if (id === RIVERBEND) await page.screenshot({ path: path.join(SHOTS, `profile-riverbend-${viewport.name}.png`), fullPage: true });
        } finally {
          await context.close();
        }
      }
    });
  }

  it("never put criteria in a URL: profiles are /programs/<id>, and every search or profile submission was a POST", () => {
    assert.ok(navigations.length > 25, `navigations recorded: ${navigations.length}`);
    for (const nav of navigations) {
      assert.doesNotMatch(nav.url, CRITERIA_IN_URL, `${nav.method} ${nav.url}`);
      assert.equal(new URL(nav.url).search, "", `${nav.method} ${nav.url}`);
      assert.match(new URL(nav.url).pathname, /^\/(search|programs\/[0-9a-f-]{36})?$/, nav.url);
    }
    const posts = navigations.filter((n) => n.method === "POST");
    assert.ok(posts.length >= 16, `POST navigations: ${posts.length}`);
  });

  it("loaded no external resources and raised no console, CSP or script errors", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
