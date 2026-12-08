import assert from "node:assert/strict";
import { it } from "node:test";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { facilityChoiceKey } from "../../src/services.js";
import { ids } from "../../prisma/seed-data.js";

it("browser: the designated fictional administrator signs in by password, approves an invitation and a reset ends old access while others keep MFA", async () => {
  const adminPassword = randomBytes(20).toString("hex");
  const operatorPassword = randomBytes(20).toString("hex");
  const storage = await mkdtemp(path.join(os.tmpdir(), "steadroute-enrollment-"));
  const child = spawn(process.execPath, ["scripts/professional-demo.js"], { cwd: PROJECT_ROOT, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? "", NODE_ENV: "test",
    DEMO_PROFESSIONAL_ADMIN_PASSWORD: adminPassword, DEMO_RECOVERY_OPERATOR_PASSWORD: operatorPassword, DEMO_ENROLLMENT_PORT: "0", PRIVATE_STORAGE_DIR: storage,
  }, stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  let stdout = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  let browser;
  try {
    const deadline = Date.now() + 20000;
    while (!stdout.includes("Fictional local mail previews:") && Date.now() < deadline && child.exitCode === null) {
      await new Promise((done) => setTimeout(done, 60));
    }
    const base = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(base, "local enrollment workstation started");
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
    const admin = await (await browser.newContext()).newPage();
    const person = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
    async function signIn(page, email, password) {
      await page.goto(base + "/professional/sign-in");
      await page.getByLabel("Organizational email").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
    }
    const email = "staff.new@fictional-demo.example";
    const adminEmail = "administrator@fictional-demo.example";
    await signIn(admin, adminEmail, adminPassword);
    // Administrator email and password go straight to the workspace: no authenticator setup is offered.
    await admin.getByRole("heading", { name: "Professional workspace" }).waitFor();
    assert.equal(new URL(admin.url()).pathname, "/professional");
    assert.equal(await admin.locator("#authenticator-setup-key").count(), 0);
    await admin.getByRole("link", { name: "Manage enrollment and recovery" }).click();
    await admin.getByLabel("Professional name").fill("Fictional Saguaro supervisor");
    await admin.getByLabel("Fictional organizational email").fill(email);
    await admin.getByLabel("Requested role and scope").selectOption(facilityChoiceKey("SUPERVISOR", ids.facilities.saguaro));
    await admin.getByRole("button", { name: "Issue invitation" }).click();
    await admin.getByRole("status").waitFor();
    const [mailDir] = await readdir(storage);
    const mailbox = path.join(storage, mailDir);
    const tokens = [];
    async function redeem(purpose, pass, page = person, manual = false) {
      const files = await readdir(mailbox);
      const messages = await Promise.all(files.map((file) => readFile(path.join(mailbox, file), "utf8")));
      const message = messages.find((m) => m.split("\n")[1] === purpose);
      assert.ok(message?.startsWith("Fictional local message for " + email));
      const link = message.split("\n")[2];
      tokens.push(new URL(link).hash.slice(1));
      if (manual) {
        await page.goto(base + "/professional/access/redeem");
        await page.getByLabel("Account link code").fill(message.split("Manual entry: ")[1]);
      } else {
        await page.goto(link);
        assert.equal(await page.getByLabel("Account link code").inputValue(), tokens.at(-1));
      }
      assert.equal(new URL(page.url()).hash, "");
      await page.getByLabel("New password", { exact: true }).fill(pass);
      await page.getByLabel("Confirm password").fill(pass);
      await page.getByRole("button", { name: "Confirm and set password" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("status").waitFor();
    }
    const password = randomBytes(20).toString("hex");
    await redeem("INVITE", password);
    assert.match(await person.getByRole("status").textContent(), /pending an independent review/);
    await signIn(person, email, password);
    await person.getByRole("alert").waitFor();
    await admin.goto(base + "/professional/access/manage");
    await admin.getByLabel("Verification evidence", { exact: true }).fill("Fictional personnel record");
    await admin.getByLabel("Independently established authority contact").fill("Fictional facility records office");
    await admin.getByRole("button", { name: "Approve verification" }).click();
    await admin.getByRole("status").waitFor();
    await signIn(person, email, password);
    await person.getByRole("heading", { name: "Professional workspace" }).waitFor();
    assert.match(await person.locator("main").textContent(), /Facility supervisor/);
    await person.goto(base + "/professional/access");
    await person.getByLabel("Account email", { exact: true }).fill(email);
    await person.getByRole("button", { name: "Request password reset" }).click();
    await person.getByRole("status").waitFor();
    const replacement = randomBytes(20).toString("hex");
    const offlineScriptPage = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
    await redeem("RESET", replacement, offlineScriptPage, true);
    await person.goto(base + "/professional");
    assert.match(await person.getByRole("status").textContent(), /session ended/);
    await signIn(person, email, password);
    await person.getByRole("alert").waitFor();
    // The same single-use link is refused a second time.
    await offlineScriptPage.goto(base + "/professional/access/redeem");
    await offlineScriptPage.getByLabel("Account link code").fill(tokens.at(-1));
    await offlineScriptPage.getByLabel("New password", { exact: true }).fill(randomBytes(20).toString("hex"));
    await offlineScriptPage.getByLabel("Confirm password").fill(await offlineScriptPage.getByLabel("New password", { exact: true }).inputValue());
    await offlineScriptPage.getByRole("button", { name: "Confirm and set password" }).click();
    assert.match(await offlineScriptPage.getByRole("status").textContent(), /This action is unavailable/);
    await signIn(person, email, replacement);
    await person.getByRole("heading", { name: "Professional workspace" }).waitFor();
    // The independent recovery operator is another administrator and still needs an authenticator.
    const operator = await (await browser.newContext()).newPage();
    await signIn(operator, "operator@fictional-demo.example", operatorPassword);
    await operator.getByRole("heading", { name: "Set up your authenticator" }).waitFor();
    assert.equal(await operator.locator("#authenticator-setup-key").count(), 1);
    await operator.goto(base + "/professional");
    assert.equal(await operator.getByRole("heading", { name: "Professional workspace" }).count(), 0);
    assert.equal(await person.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    for (const secret of [...tokens, password, replacement, adminPassword, operatorPassword, email]) assert.ok(!stdout.includes(secret));
  } finally {
    await browser?.close();
    child.kill();
    await exited;
    await rm(storage, { recursive: true, force: true });
  }
});
