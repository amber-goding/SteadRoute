// The landing page in a real browser: the landing-to-search journey, keyboard use and visible focus,
// the example profile's motion, reduced motion, no JavaScript, and the layout every page shares.
// Uses the installed Google Chrome through playwright-core. Screenshots go to test-results/browser/.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startTestServer } from "../helpers.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { ids } from "../../prisma/seed-data.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const DESKTOP = { name: "desktop", width: 1440, height: 900 };
const LAPTOP = { name: "laptop", width: 1280, height: 800 };
const PHONE = { name: "phone", width: 390, height: 844 };

describe("browser: landing page and shared layout", () => {
  let server;
  let browser;
  const external = [];
  const consoleErrors = [];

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

  async function openPage(viewport, urlPath, options = {}) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, ...options });
    const page = await context.newPage();
    page.on("request", (req) => {
      if (!req.url().startsWith(server.baseUrl)) external.push(req.url());
    });
    page.on("console", (msg) => {
      if (msg.type() === "error" && !/Failed to load resource: the server responded with a status of (403|404)/.test(msg.text())) consoleErrors.push(`${urlPath}: ${msg.text()}`);
    });
    page.on("pageerror", (error) => consoleErrors.push(`${urlPath}: ${error.message}`));
    await page.goto(`${server.baseUrl}${urlPath}`);
    return { context, page };
  }

  const focusState = (page) => page.evaluate(() => {
    const el = document.activeElement;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const target = el.type === "checkbox" && el.labels?.[0] ? el.labels[0].getBoundingClientRect() : rect;
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id,
      targetHeight: target.height,
      text: (el.textContent ?? "").trim().replace(/\s+/g, " "),
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth),
      outlineColor: style.outlineColor,
      height: rect.height,
      top: rect.top,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
    };
  });

  // ---- landing to search ----

  for (const javaScriptEnabled of [true, false]) {
    const mode = javaScriptEnabled ? "with JavaScript" : "without JavaScript";

    it(`goes from the landing page to results with Find housing, using only the keyboard, ${mode}`, async () => {
      const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled });
      try {
        const order = [];
        for (let i = 0; i < 12; i += 1) {
          await page.keyboard.press("Tab");
          const state = await focusState(page);
          order.push(state.id || state.text);
          assert.equal(state.outlineStyle, "solid", `${state.id || state.text} shows a focus outline`);
          assert.ok(state.outlineWidth >= 2, `${state.id || state.text} outline is at least 2px`);
          assert.ok(state.targetHeight >= 44, `${state.id || state.text} has a target at least 44px high (got ${state.targetHeight})`);
          if (state.text === "Browse all programs") break;
        }
        assert.deepEqual(order, ["Skip to main content", "SteadRoute", "Find housing", "place", "radius", "maxWeekly", "unknownCost", "Find housing", "Browse all programs"]);

        // Search from the keyboard: place, then the button.
        await page.locator("#place").focus();
        await page.keyboard.type("86442");
        await page.locator("#maxWeekly").focus();
        await page.keyboard.type("200");
        await page.getByRole("button", { name: "Find housing" }).focus();
        await Promise.all([page.waitForURL(/\/search$/), page.keyboard.press("Enter")]);
        assert.deepEqual(await page.locator(".result-card__title").allInnerTexts(), ["Canyon Path Residence", "Riverbend Transition House"]);
        assert.equal(await page.locator("h1").innerText(), "Housing search results");
        assert.match(page.url(), /\/search$/, "no criteria in the address");
      } finally {
        await context.close();
      }
    });
  }

  it("shows Find housing on the first screen of a desktop and a laptop, and a click searches", async () => {
    for (const viewport of [DESKTOP, LAPTOP]) {
      const { context, page } = await openPage(viewport, "/");
      try {
        const button = page.getByRole("button", { name: "Find housing" });
        const box = await button.boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, `${viewport.name}: the button is on the first screen (bottom ${Math.round(box.y + box.height)} of ${viewport.height})`);
        await page.locator("#place").fill("86442");
        await Promise.all([page.waitForURL(/\/search$/), button.click()]);
        assert.equal((await page.locator(".result-card").count()) > 0, true);
        await page.goto(`${server.baseUrl}/`);
        await page.screenshot({ path: path.join(SHOTS, `landing-first-screen-${viewport.name}.png`) });
      } finally {
        await context.close();
      }
    }
  });

  it("brings the closing Find housing link back to the search form", async () => {
    const { context, page } = await openPage(DESKTOP, "/");
    try {
      const link = page.locator(".cta-band").getByRole("link", { name: "Find housing" });
      await link.focus();
      const ring = await focusState(page);
      assert.equal(ring.outlineStyle, "solid");
      assert.ok(ring.outlineWidth >= 2);
      assert.equal(ring.outlineColor, "rgb(12, 15, 31)", "the dark ink ring shows on the violet band");
      await page.keyboard.press("Enter");
      assert.equal(new URL(page.url()).hash, "#find-housing");
      await page.keyboard.press("Tab");
      assert.equal((await focusState(page)).id, "place", "the next Tab enters the search form");
    } finally {
      await context.close();
    }
  });

  // ---- the example comparison and the way sections arrive ----

  const columns = (page) => page.locator(".compare-demo__table thead th:not([hidden])").allTextContents();
  const lowestAt = (page) => page.evaluate(() => [...document.querySelectorAll("td[data-cost]")].filter((c) => !c.hidden && !c.querySelector("[data-lowest]").hidden).map((c) => c.dataset.program));
  const visibleFacts = (page) => page.locator(".compare-demo__table tbody tr:not([hidden]) th").allTextContents();

  it("lets a visitor choose up to three programs, hide shared facts, and see the lowest known cost", async () => {
    for (const viewport of [DESKTOP, PHONE]) {
      const { context, page } = await openPage(viewport, "/");
      try {
        const compare = page.locator("[data-compare]");
        await compare.scrollIntoViewIfNeeded();
        assert.equal(await compare.locator("[data-controls]").isVisible(), true, "the controls appear once the script runs");
        assert.equal((await columns(page)).length, 3);
        assert.equal(await page.locator("[data-pick]:checked").count(), 3);
        assert.equal(await page.locator("[data-pick][value=d]").isDisabled(), true, "a fourth program cannot be added while three are chosen");
        assert.deepEqual(await lowestAt(page), ["a"]);
        assert.equal(await page.locator(".compare-demo__tag--unknown:visible").count() > 0, true, "unknown values are marked, not guessed");

        // Swap one program for another: the table follows, and so does the lowest known cost.
        await page.locator("[data-pick][value=a]").uncheck();
        await page.locator("[data-pick][value=d]").check();
        assert.equal(await page.locator("[data-pick]:checked").count(), 3);
        assert.deepEqual(await lowestAt(page), ["c"], "the lowest known cost moves to the cheapest program on show");
        assert.match(await page.locator("[data-status]").textContent(), /Comparing 3 programs\./);

        // Facts the programs share can be hidden. Willow Bend's family visits are unknown, so that row differs.
        const all = await visibleFacts(page);
        assert.equal(all.length, 6);
        await page.locator("[data-pick][value=d]").uncheck();
        await page.locator("[data-pick][value=a]").check();
        await page.locator(".compare-demo__switch").click();
        const different = await visibleFacts(page);
        assert.equal(different.includes("Family visits"), false, "a fact every chosen program shares is hidden");
        assert.equal(different.length, 5);
        assert.match(await page.locator("[data-status]").textContent(), /Showing 5 of 6 facts\./);
        await page.locator("[data-pick][value=c]").uncheck();
        await page.locator("[data-pick][value=d]").check();
        assert.equal((await visibleFacts(page)).includes("Family visits"), true, "the row returns when programs differ");
        await page.screenshot({ path: path.join(SHOTS, `landing-compare-${viewport.name}.png`) });
      } finally {
        await context.close();
      }
    }
  });

  it("settles each section into place as it arrives, and leaves nothing hidden at the end", async () => {
    const { context, page } = await openPage(DESKTOP, "/");
    try {
      const below = await page.locator("[data-reveal].reveal").count();
      assert.ok(below > 5, `sections below the first screen wait to arrive (${below})`);
      const target = page.locator(".paper h2");
      assert.equal(await target.evaluate((el) => el.classList.contains("is-in")), false);
      await target.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelector(".paper h2").classList.contains("is-in"));
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForFunction(() => [...document.querySelectorAll("[data-reveal]")].every((el) => !el.classList.contains("reveal") || el.classList.contains("is-in")));
      await page.waitForTimeout(1200);
      const faded = await page.evaluate(() => [...document.querySelectorAll("[data-reveal]")].filter((el) => getComputedStyle(el).opacity !== "1").length);
      assert.equal(faded, 0, "every section is fully visible once reached");
      await page.screenshot({ path: path.join(SHOTS, "landing-end-desktop.png"), fullPage: true });
    } finally {
      await context.close();
    }
  });

  it("shows everything at once and keeps the map still when motion is reduced", async () => {
    const { context, page } = await openPage(DESKTOP, "/", { reducedMotion: "reduce" });
    try {
      assert.equal(await page.locator("[data-reveal].reveal").count(), 0, "nothing waits to arrive");
      const faded = await page.evaluate(() => [...document.querySelectorAll("[data-reveal]")].filter((el) => getComputedStyle(el).opacity !== "1").length);
      assert.equal(faded, 0);
      const names = await page.evaluate(() => [".art-route", ".art-stop", ".art-dest", ".art-pulse"].map((s) => getComputedStyle(document.querySelector(s)).animationName));
      assert.deepEqual(names, ["none", "none", "none", "none"], "nothing on the map animates");
      assert.equal(await page.locator(".art-route").first().evaluate((el) => getComputedStyle(el).strokeDashoffset), "0px", "the route is simply drawn");
    } finally {
      await context.close();
    }
  });

  it("shows the example comparison and every section without JavaScript", async () => {
    const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled: false });
    try {
      assert.equal(await page.locator("[data-controls]").isVisible(), false, "controls that need the script stay out of sight");
      assert.equal((await columns(page)).length, 3, "three example programs are shown");
      assert.deepEqual(await lowestAt(page), ["a"]);
      assert.equal(await page.locator(".compare-demo__tag--unknown:visible").count() > 0, true);
      const faded = await page.evaluate(() => [...document.querySelectorAll("[data-reveal]")].filter((el) => getComputedStyle(el).opacity !== "1").length);
      assert.equal(faded, 0, "nothing is left faded out");
    } finally {
      await context.close();
    }
  });

  // ---- one shared layout ----

  const PAGES = [
    { name: "landing", path: "/" },
    { name: "results", path: "/search" },
    { name: "program", path: `/programs/${ids.programLocations.riverbend}` },
    { name: "not-found", path: "/no-such-page" },
  ];

  for (const viewport of [DESKTOP, PHONE]) {
    it(`gives every page the same type, ground, header and focus ring, ${viewport.name}`, async () => {
      for (const target of PAGES) {
        const { context, page } = await openPage(viewport, target.path);
        try {
          await page.evaluate(async () => { await document.fonts.ready; });
          const look = await page.evaluate(() => ({
            geist: document.fonts.check("600 20px Geist"),
            family: getComputedStyle(document.body).fontFamily.split(",")[0].replaceAll('"', ""),
            ground: getComputedStyle(document.body).backgroundColor,
            headerGround: getComputedStyle(document.querySelector(".site-header")).backgroundColor,
            mark: !!document.querySelector(".site-header .wordmark__mark"),
            footer: document.querySelector(".site-footer")?.textContent.trim(),
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            h1Font: getComputedStyle(document.querySelector("h1")).fontFamily.split(",")[0].replaceAll('"', ""),
          }));
          assert.equal(look.geist, true, `${target.name}: Geist is loaded`);
          assert.equal(look.family, "Geist");
          assert.equal(look.h1Font, "Geist");
          assert.equal(look.ground, "rgb(12, 15, 31)", `${target.name}: the Midnight Violet ground`);
          assert.notEqual(look.headerGround, "rgba(0, 0, 0, 0)", `${target.name}: the header has its own ground`);
          assert.equal(look.mark, true, `${target.name}: the SteadRoute mark`);
          assert.match(look.footer, /^SteadRoute does not make admission, placement or release decisions\./);
          assert.equal(look.overflow, 0, `${target.name}: no horizontal overflow at ${viewport.width}px`);
          // Every interactive element on the page shows a clear focus ring.
          const stops = await page.evaluate(() => [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary")].filter((el) => el.getClientRects().length > 0).length);
          assert.ok(stops > 0);
          for (let i = 0; i < Math.min(stops, 14); i += 1) {
            await page.keyboard.press("Tab");
            const state = await focusState(page);
            assert.equal(state.outlineStyle, "solid", `${target.name}: ${state.id || state.text} has a focus outline`);
            assert.ok(state.outlineWidth >= 2, `${target.name}: ${state.id || state.text} outline width`);
          }
          await page.screenshot({ path: path.join(SHOTS, `shared-${target.name}-${viewport.name}.png`), fullPage: true });
        } finally {
          await context.close();
        }
      }
    });
  }

  it("loaded no outside resource and raised no console, security-policy or script error", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
