import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { createDemoParticipantStore, DEMO_DOC_NUMBER, DEMO_FACILITIES } from "../../src/auth/demo-store.js";
import { IDLE_MS, WARNING_MS, createParticipantAuth } from "../../src/auth/participant-auth.js";
import { startTestServer } from "../helpers.js";

describe("browser: participant access", () => {
  const password = `fictional demo ${randomBytes(16).toString("hex")}`;
  let browser;
  let server;
  let now = Date.parse("2026-12-03T12:00:00Z");

  before(async () => {
    const store = await createDemoParticipantStore([password]);
    server = await startTestServer({
      participantAuth: createParticipantAuth(store, { isDemo: true, clock: () => new Date(now) }),
    });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });

  after(async () => {
    await browser?.close();
    await server?.close();
  });

  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  const activeText = (page) => page.evaluate(() => document.activeElement.textContent.trim());
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth);

  async function keyboardLogin(page) {
    await page.goto(`${server.baseUrl}/participant`);
    const targetText = `${DEMO_FACILITIES[0].name} sign-in`;
    for (let index = 0; index < 7 && (await activeText(page)) !== targetText; index += 1) {
      await page.keyboard.press("Tab");
    }
    assert.equal(await activeText(page), targetText);
    await page.keyboard.press("Enter");
    await page.waitForURL("**/sign-in/*");
    assert.equal(await noOverflow(page), true);
    for (let index = 0; index < 7 && (await activeId(page)) !== "doc-number"; index += 1) {
      await page.keyboard.press("Tab");
    }
    assert.equal(await activeId(page), "doc-number");
    await page.keyboard.insertText(DEMO_DOC_NUMBER);
    await page.keyboard.press("Tab");
    assert.equal(await activeId(page), "participant-password");
    await page.keyboard.insertText(password);
    await page.keyboard.press("Tab");
    assert.equal(await activeText(page), "Sign in");
    await page.keyboard.press("Enter");
    await page.waitForURL("**/participant");
    assert.equal(await page.getByRole("heading", { name: "My workspace" }).count(), 1);
    assert.equal(await noOverflow(page), true);
  }

  for (const width of [320, 1280]) {
    for (const javaScriptEnabled of [true, false]) {
      it(`signs in and out with the keyboard at ${width}px, JavaScript ${javaScriptEnabled ? "on" : "off"}`, async () => {
        const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled });
        try {
          const page = await context.newPage();
          const errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await keyboardLogin(page);
          assert.ok(!page.url().includes(DEMO_DOC_NUMBER));
          for (let index = 0; index < 8 && (await activeText(page)) !== "Sign out"; index += 1) {
            await page.keyboard.press("Tab");
          }
          assert.equal(await activeText(page), "Sign out");
          assert.equal(await page.evaluate(() => document.activeElement.matches(":focus-visible")), true);
          await page.keyboard.press("Enter");
          await page.waitForURL("**/participant/signed-out");
          assert.match(await page.getByRole("status").textContent(), /signed out/);
          await page.goBack({ waitUntil: "load" });
          await page.getByRole("heading", { name: "Participant access" }).waitFor();
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      });
    }
  }

  it("announces the warning, resets idle time on Continue, and closes the page at expiration", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
    try {
      const page = await context.newPage();
      await page.clock.install();
      await keyboardLogin(page);
      const warning = page.getByRole("status");
      assert.equal(await warning.textContent(), "");
      now += IDLE_MS - WARNING_MS;
      await page.clock.fastForward(IDLE_MS - WARNING_MS);
      assert.match(await warning.textContent(), /Choose Continue session/);
      await Promise.all([
        page.waitForNavigation(),
        page.getByRole("button", { name: "Continue session" }).click(),
      ]);
      assert.equal(await page.getByRole("status").textContent(), "");
      now += IDLE_MS;
      await page.clock.fastForward(IDLE_MS);
      await page.getByRole("heading", { name: "Participant access" }).waitFor();
      assert.match(await page.getByRole("status").textContent(), /session ended/);
    } finally {
      await context.close();
    }
  });
});
