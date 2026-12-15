// Keyboard and responsive-layout checks in a real browser.
// Uses the installed Google Chrome through playwright-core (no browser
// download). Set CHROME_PATH to use a different Chromium-based executable.
// Screenshots go to test-results/browser/ (untracked) for manual review.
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
  { name: "phone-320", width: 320, height: 640 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1280", width: 1280, height: 800 },
];

const PAGES = [
  { name: "home", path: "/", status: 200 },
  { name: "not-found", path: "/no-such-page", status: 404 },
  { name: "closed", path: "/staff/queue", status: 403 },
  { name: "server-error", path: "/__test/failure", status: 500 },
];

describe("browser: keyboard and layout", () => {
  let server;
  let browser;
  const external = [];
  const consoleErrors = [];

  before(async () => {
    mkdirSync(SHOTS, { recursive: true });
    server = await startTestServer({
      extraRoutes(app) {
        app.get("/__test/failure", () => {
          throw new Error("Simulated failure for layout check");
        });
      },
    });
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

  async function openPage(viewport, urlPath) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    page.on("request", (req) => {
      if (!req.url().startsWith(server.baseUrl)) external.push(req.url());
    });
    page.on("console", (msg) => {
      // The deliberate 403/404/500 responses are logged by Chrome as failed
      // resource loads; anything else (CSP violations, script errors) counts.
      if (msg.type() === "error" && !/Failed to load resource: the server responded with a status of (403|404|500)/.test(msg.text())) {
        consoleErrors.push(`${urlPath}: ${msg.text()}`);
      }
    });
    page.on("pageerror", (error) => consoleErrors.push(`${urlPath}: ${error.message}`));
    const response = await page.goto(`${server.baseUrl}${urlPath}`);
    return { context, page, response };
  }

  async function focusState(page) {
    return page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id,
        text: (el.textContent ?? "").trim().replace(/\s+/g, " "),
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
        height: rect.height,
        top: rect.top,
        bottom: rect.bottom,
        viewportHeight: window.innerHeight,
      };
    });
  }

  it("moves through the homepage in a logical order with visible focus", async () => {
    const { context, page } = await openPage(VIEWPORTS[3], "/");
    try {
      const order = [];
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press("Tab");
        const state = await focusState(page);
        order.push(state.id || state.text);
        assert.equal(state.outlineStyle, "solid", `${state.text} shows a focus outline`);
        assert.ok(state.outlineWidth >= 2, `${state.text} focus outline is at least 2px`);
        assert.ok(state.top >= 0 && state.bottom <= state.viewportHeight, `${state.text} is on screen when focused`);
        assert.ok(state.height >= 44, `${state.id || state.text} target is at least 44px high (got ${state.height})`);
      }
      assert.deepEqual(order, ["Skip to main content", "SteadRoute", "Find housing", "How it works", "For providers", "place"], "header first, then the search form");
    } finally {
      await context.close();
    }
  });

  it("skip link moves focus to the main content", async () => {
    const { context, page } = await openPage(VIEWPORTS[0], "/");
    try {
      await page.keyboard.press("Tab");
      assert.equal((await focusState(page)).text, "Skip to main content");
      await page.keyboard.press("Enter");
      assert.equal((await focusState(page)).id, "main");
      await page.keyboard.press("Tab");
      assert.equal((await focusState(page)).id, "place", "next Tab reaches the search form inside main");
    } finally {
      await context.close();
    }
  });

  // The program profile's source-evidence disclosure (the homepage no longer has one).
  it("opens and closes the disclosure with Enter and Space", async () => {
    const { context, page } = await openPage(VIEWPORTS[2], `/programs/${ids.programLocations.riverbend}`);
    try {
      const summary = page.locator("details.disclosure > summary");
      await summary.focus();
      const isOpen = () => page.locator("details.disclosure").evaluate((el) => el.open);
      assert.equal(await isOpen(), false);
      await page.keyboard.press("Enter");
      assert.equal(await isOpen(), true);
      await page.keyboard.press("Space");
      assert.equal(await isOpen(), false);
    } finally {
      await context.close();
    }
  });

  it("error pages offer a keyboard-reachable way home", async () => {
    for (const target of PAGES.filter((p) => p.name !== "home")) {
      const { context, page } = await openPage(VIEWPORTS[0], target.path);
      try {
        const link = page.locator("main a.action-link");
        assert.equal(await link.getAttribute("href"), "/");
        let reached = false;
        for (let i = 0; i < 6 && !reached; i += 1) {
          await page.keyboard.press("Tab");
          reached = (await focusState(page)).text === "Go to the home page";
        }
        assert.ok(reached, `${target.name}: home link reachable by Tab`);
        const state = await focusState(page);
        assert.ok(state.height >= 44, `${target.name}: home link is at least 44px high`);
      } finally {
        await context.close();
      }
    }
  });

  for (const viewport of VIEWPORTS) {
    it(`has no horizontal overflow and readable text at ${viewport.width}px`, async () => {
      for (const target of PAGES) {
        const { context, page, response } = await openPage(viewport, target.path);
        try {
          assert.equal(response.status(), target.status, `${target.name} status`);
          const metrics = await page.evaluate(() => {
            const doc = document.documentElement;
            const offenders = [...document.querySelectorAll("body *")]
              .filter((el) => el.getBoundingClientRect().right > doc.clientWidth + 1)
              .map((el) => el.className || el.tagName);
            return {
              scrollWidth: doc.scrollWidth,
              clientWidth: doc.clientWidth,
              offenders,
              bodyFontPx: parseFloat(getComputedStyle(document.body).fontSize),
              h1Visible: !!document.querySelector("h1")?.getBoundingClientRect().height,
            };
          });
          assert.ok(metrics.scrollWidth <= metrics.clientWidth, `${target.name} at ${viewport.width}px overflows: ${metrics.offenders.join(", ")}`);
          assert.ok(metrics.bodyFontPx >= 16, `${target.name} body text is at least 16px`);
          assert.ok(metrics.h1Visible, `${target.name} has a visible heading`);
          await page.screenshot({ path: path.join(SHOTS, `${target.name}-${viewport.name}.png`), fullPage: true });
        } finally {
          await context.close();
        }
      }
    });
  }

  it("loaded no external resources and raised no console, CSP or script errors", () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
});
