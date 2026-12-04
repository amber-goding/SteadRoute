import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { createDemoParticipantStore, DEMO_ACTIVATION_DOC_NUMBER, DEMO_FACILITIES } from "../../src/auth/demo-store.js";
import { createParticipantAuth } from "../../src/auth/participant-auth.js";
import { createParticipantEnrollment } from "../../src/auth/participant-enrollment.js";
import { startTestServer } from "../helpers.js";
import { demoProfessionalFixture, DEMO_PROFESSIONAL_EMAIL } from "../professional-fixtures.js";

const phrase = () => `demo river ${randomBytes(14).toString("hex")}`;

for (const [width, javaScriptEnabled] of [[320, false], [1280, true]]) {
  it(`browser: fictional activation and reset at ${width}px with JavaScript ${javaScriptEnabled ? "on" : "off"}`, async () => {
    const store = await createDemoParticipantStore();
    const staffPassword = phrase();
    const { auth: professionalAuth } = await demoProfessionalFixture(store.consumeAttempt, staffPassword, undefined, { workstationOnly: true });
    const services = {
      participantAuth: createParticipantAuth(store, { isDemo: true }),
      participantEnrollment: createParticipantEnrollment(store),
      professionalAuth,
    };
    const server = await startTestServer({ ...services, approvedDemoWorkstation: true });
    const outside = await startTestServer(services);
    let browser;
    try {
      browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
      const options = { viewport: { width, height: 780 }, javaScriptEnabled };
      const staff = await (await browser.newContext(options)).newPage();
      const participant = await (await browser.newContext(options)).newPage();
      await staff.goto(server.baseUrl + "/demo-staff");
      const active = (page) => page.evaluate(() => document.activeElement.id);
      for (let index = 0; index < 7 && (await active(staff)) !== "professional-email"; index += 1) {
        await staff.keyboard.press("Tab");
      }
      assert.equal(await active(staff), "professional-email");
      await staff.keyboard.insertText(DEMO_PROFESSIONAL_EMAIL);
      await staff.keyboard.press("Tab");
      await staff.keyboard.insertText(staffPassword);
      await staff.keyboard.press("Enter");
      await staff.getByRole("heading", { name: "COIII queue" }).waitFor();
      assert.match(await staff.locator("main").innerText(), /Saguaro Demo Facility/);
      const blocked = await staff.goto(outside.baseUrl + "/staff/queue");
      assert.equal(blocked.status(), 403);
      await staff.getByRole("heading", { name: "DOC workstation required" }).waitFor();
      assert.doesNotMatch(await staff.locator("main").innerText(), /Saguaro|work items/i);
      await staff.goto(server.baseUrl + "/staff/queue");
      await staff.getByRole("link", { name: "Open fictional participant access console" }).click();
      await staff.getByRole("heading", { name: "Fictional participant access console" }).waitFor();
      const assertFits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

      async function issue(type) {
        await staff.getByLabel("Participant DOC number").fill(DEMO_ACTIVATION_DOC_NUMBER);
        await staff.getByLabel("Code type").selectOption(type);
        await staff.getByRole("checkbox").check();
        await staff.getByRole("button", { name: "Issue code" }).click();
        const code = staff.locator("#issued-code");
        await code.waitFor();
        await assertFits(staff);
        return code.textContent();
      }

      const signIn = server.baseUrl + "/participant/sign-in/" + DEMO_FACILITIES[0].id;
      await participant.goto(signIn);
      await participant.getByRole("link", { name: "Activate with a staff code" }).focus();
      await participant.keyboard.press("Enter");
      await participant.getByRole("heading", { name: "Activate your participant account" }).waitFor();
      await assertFits(participant);
      const activation = await issue("ACTIVATION");
      const initialPassword = phrase();
      const nextPassword = phrase();
      for (let index = 0; index < 8 && (await active(participant)) !== "access-doc"; index += 1) {
        await participant.keyboard.press("Tab");
      }
      for (const [id, value] of [
        ["access-doc", DEMO_ACTIVATION_DOC_NUMBER], ["access-code", activation],
        ["access-password", initialPassword], ["access-confirmation", initialPassword],
      ]) {
        assert.equal(await active(participant), id);
        await participant.keyboard.insertText(value);
        await participant.keyboard.press("Tab");
      }
      assert.equal(await participant.evaluate(() => document.activeElement.textContent.trim()), "Activate account");
      await participant.keyboard.press("Enter");
      await participant.getByRole("heading", { name: "Participant account activated" }).waitFor();
      await participant.getByRole("link", { name: "Sign in", exact: true }).click();
      await participant.getByLabel("DOC number").fill(DEMO_ACTIVATION_DOC_NUMBER);
      await participant.getByLabel("Password", { exact: true }).fill(initialPassword);
      await participant.getByRole("button", { name: "Sign in", exact: true }).click();
      await participant.getByRole("heading", { name: "My workspace" }).waitFor();

      const reset = await issue("RESET");
      await participant.goto(signIn);
      await participant.getByRole("link", { name: "Reset with a staff code" }).click();
      await participant.getByLabel("DOC number").fill(DEMO_ACTIVATION_DOC_NUMBER);
      await participant.getByLabel("Reset code").fill(reset);
      await participant.getByLabel("New password", { exact: true }).fill(nextPassword);
      await participant.getByLabel("Confirm new password").fill(nextPassword);
      await participant.getByRole("button", { name: "Reset password" }).click();
      await participant.getByRole("heading", { name: "Password reset" }).waitFor();
      assert.ok(!participant.url().includes(reset));
      await participant.goto(server.baseUrl + "/participant");
      await participant.getByRole("status").filter({ hasText: "Your session ended" }).waitFor();
    } finally {
      await browser?.close();
      await server.close();
      await outside.close();
    }
  });
}
