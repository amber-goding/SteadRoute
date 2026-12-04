import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { createDemoParticipantStore } from "../../src/auth/demo-store.js";
import { PROFESSIONAL_IDLE_MS, PROFESSIONAL_WARNING_MS } from "../../src/auth/professional-auth.js";
import { startTestServer } from "../helpers.js";
import { authenticatorCode, demoProfessionalFixture, DEMO_PROFESSIONAL_EMAIL } from "../professional-fixtures.js";

for (const [width, javaScriptEnabled] of [[320, false], [1280, true]]) {
  it(`browser: professional setup, MFA sign-in and sign-out at ${width}px with JavaScript ${javaScriptEnabled ? "on" : "off"}`, async () => {
    let now = Date.parse("2026-12-04T15:00:00Z");
    const passphrase = `fictional office ${randomBytes(14).toString("hex")}`;
    const { consumeAttempt } = await createDemoParticipantStore();
    const { auth } = await demoProfessionalFixture(consumeAttempt, passphrase, () => new Date(now));
    const server = await startTestServer({ professionalAuth: auth });
    let browser;
    try {
      browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
      const context = await browser.newContext({ viewport: { width, height: 810 }, javaScriptEnabled });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const activeId = () => page.evaluate(() => document.activeElement.id);
      const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

      async function enterPassword() {
        await page.goto(server.baseUrl + "/professional/sign-in");
        for (let i = 0; i < 7 && (await activeId()) !== "professional-email"; i += 1) await page.keyboard.press("Tab");
        assert.equal(await activeId(), "professional-email");
        await page.keyboard.insertText(DEMO_PROFESSIONAL_EMAIL);
        await page.keyboard.press("Tab");
        assert.equal(await activeId(), "professional-password");
        await page.keyboard.insertText(passphrase);
        await page.keyboard.press("Enter");
        await page.waitForURL("**/professional/factor");
        await fits();
        for (let i = 0; i < 7 && (await activeId()) !== "authenticator-code"; i += 1) await page.keyboard.press("Tab");
        assert.equal(await activeId(), "authenticator-code");
      }

      await enterPassword();
      const key = await page.locator("#authenticator-setup-key").textContent();
      await page.keyboard.insertText(authenticatorCode(key, now));
      await page.keyboard.press("Enter");
      await page.getByRole("heading", { name: "Save your recovery codes" }).waitFor();
      assert.equal(await page.locator("#professional-recovery-codes li").count(), 8);
      await fits();
      await page.getByRole("link", { name: "Open professional workspace" }).click();
      await page.getByRole("heading", { name: "Professional workspace" }).waitFor();
      await page.getByRole("button", { name: "Sign out", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("status").filter({ hasText: "You've signed out" }).waitFor();
      await page.goBack({ waitUntil: "load" });
      await page.getByRole("heading", { name: "Professional sign-in" }).waitFor();

      now += 30_000;
      if (javaScriptEnabled) await page.clock.install();
      await enterPassword();
      assert.equal(await page.locator("#authenticator-setup-key").count(), 0);
      await page.keyboard.insertText(authenticatorCode(key, now));
      await page.keyboard.press("Enter");
      await page.getByRole("heading", { name: "Professional workspace" }).waitFor();
      await fits();
      if (javaScriptEnabled) {
        now += PROFESSIONAL_IDLE_MS - PROFESSIONAL_WARNING_MS;
        await page.clock.fastForward(PROFESSIONAL_IDLE_MS - PROFESSIONAL_WARNING_MS);
        await page.getByRole("status").filter({ hasText: "Choose Continue session" }).waitFor();
        now += PROFESSIONAL_WARNING_MS;
        await page.clock.fastForward(PROFESSIONAL_WARNING_MS);
        await page.getByRole("status").filter({ hasText: "Your session ended" }).waitFor();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  });
}
