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

  // ---- the example profile ----

  // The card stays pinned in view while it assembles, so progress is set by how far the page has
  // scrolled past the point where the stage sticks (the script's --stick and --travel).
  async function scrollToProgress(page, p) {
    await page.evaluate((p) => {
      const gather = document.querySelector("[data-gather]");
      const read = (name) => parseFloat(gather.style.getPropertyValue(name));
      const top = gather.getBoundingClientRect().top + window.scrollY;
      const stick = read("--stick");
      const travel = parseFloat(gather.style.height) - gather.querySelector(".gather__stage").getBoundingClientRect().height;
      window.scrollTo({ top: top - stick + p * travel * 0.85, behavior: "instant" });
    }, p);
    await page.waitForTimeout(150);
  }

  const gatherState = (page) => page.evaluate(() => {
    const gather = document.querySelector("[data-gather]");
    const stage = gather.querySelector(".gather__stage").getBoundingClientRect();
    const box = gather.getBoundingClientRect();
    const rows = [...gather.querySelectorAll(".gather__row")].map((row) => row.getBoundingClientRect());
    let overlaps = 0;
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const w = Math.min(rows[i].right, rows[j].right) - Math.max(rows[i].left, rows[j].left);
        const h = Math.min(rows[i].bottom, rows[j].bottom) - Math.max(rows[i].top, rows[j].top);
        if (w > 4 && h > 4) overlaps += 1;
      }
    }
    const answers = [...gather.querySelectorAll(".gather__a")].map((a) => parseFloat(getComputedStyle(a).opacity));
    return {
      p: parseFloat(getComputedStyle(gather).getPropertyValue("--p")),
      overlaps,
      inside: rows.every((r) => r.left >= box.left - 6 && r.right <= box.right + 6),
      pinned: gather.classList.contains("gather--pinned"),
      stageTop: stage.top,
      stageBottom: stage.bottom,
      viewportHeight: window.innerHeight,
      reach: rows.at(-1).bottom - rows[0].top,
      answerOpacity: Math.min(...answers),
      mostHidden: Math.max(...answers),
      frame: parseFloat(getComputedStyle(gather.querySelector(".gather__card"), "::before").opacity),
      sameLeft: new Set(rows.map((r) => Math.round(r.left))).size === 1,
    };
  });

  for (const viewport of [DESKTOP, PHONE]) {
    it(`gathers the loose questions into one tidy card as the page scrolls, ${viewport.name}`, async () => {
      const { context, page } = await openPage(viewport, "/");
      try {
        const steps = [0, 0.2, 0.4, 0.6, 0.8, 1];
        const seen = [];
        let last = -1;
        for (const p of steps) {
          await scrollToProgress(page, p);
          const state = await gatherState(page);
          seen.push(state);
          assert.equal(state.pinned, true, `${viewport.name}: the card is held in view while it assembles`);
          assert.ok(state.stageTop >= -1 && state.stageBottom <= state.viewportHeight + 1, `${viewport.name} at ${p}: the whole stage stays on screen (${Math.round(state.stageTop)} to ${Math.round(state.stageBottom)} of ${state.viewportHeight})`);
          assert.ok(Math.abs(state.p - p) < 0.06, `progress ${p} read as ${state.p}`);
          assert.ok(state.p >= last, "progress only moves forward as the page scrolls down");
          last = state.p;
          assert.equal(state.overlaps, 0, `${viewport.name} at ${p}: no two questions overlap`);
          assert.equal(state.inside, true, `${viewport.name} at ${p}: every question stays inside the section`);
        }
        const [apart, , , , , together] = seen;
        assert.equal(apart.mostHidden, 0, "apart, no answer shows: the facts are incomplete");
        assert.equal(apart.frame, 0, "apart, there is no card around them yet");
        assert.equal(apart.sameLeft, false, "apart, the questions are scattered across the width");
        assert.ok(apart.reach > together.reach + 60, `apart the questions spread wider than the finished card (${Math.round(apart.reach)} vs ${Math.round(together.reach)})`);
        assert.equal(together.answerOpacity, 1, "every answer shows once assembled");
        assert.equal(together.frame, 1, "the card closes around them");
        assert.equal(together.sameLeft, true, "together, the rows line up");
        await page.screenshot({ path: path.join(SHOTS, `landing-example-${viewport.name}.png`) });
      } finally {
        await context.close();
      }
    });
  }

  it("shows the example profile assembled and the map still when motion is reduced", async () => {
    const { context, page } = await openPage(DESKTOP, "/", { reducedMotion: "reduce" });
    try {
      const state = await gatherState(page);
      assert.equal(state.p, 1, "assembled at the top of the page");
      assert.equal(state.pinned, false, "nothing is held or moved for someone who asks for less motion");
      assert.equal(state.answerOpacity, 1);
      assert.equal(state.sameLeft, true);
      const names = await page.evaluate(() => [".art-route", ".art-stop", ".art-dest", ".art-pulse"].map((s) => getComputedStyle(document.querySelector(s)).animationName));
      assert.deepEqual(names, ["none", "none", "none", "none"], "nothing on the map animates");
      assert.equal(await page.locator(".art-route").first().evaluate((el) => getComputedStyle(el).strokeDashoffset), "0px", "the route is simply drawn");
    } finally {
      await context.close();
    }
  });

  it("shows the example profile assembled without JavaScript", async () => {
    const { context, page } = await openPage(DESKTOP, "/", { javaScriptEnabled: false });
    try {
      const state = await gatherState(page);
      assert.equal(state.p, 1);
      assert.equal(state.overlaps, 0);
      assert.equal(state.answerOpacity, 1);
      assert.equal(await page.locator(".gather__row").count(), 6);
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
          assert.equal(look.headerGround, "rgb(12, 15, 31)");
          assert.equal(look.mark, true, `${target.name}: the SteadRoute mark`);
          assert.equal(look.footer, "SteadRoute does not make admission, placement or release decisions.");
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
