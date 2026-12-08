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

it("browser: invited staff reach their own facility workspaces, a supervisor suspends and restores access, and denied, invalid and expired states read clearly", async () => {
  const adminPassword = randomBytes(20).toString("hex");
  const storage = await mkdtemp(path.join(os.tmpdir(), "steadroute-staff-"));
  const child = spawn(process.execPath, ["scripts/professional-demo.js"], { cwd: PROJECT_ROOT, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? "", NODE_ENV: "test",
    DEMO_PROFESSIONAL_ADMIN_PASSWORD: adminPassword, DEMO_ENROLLMENT_PORT: "0", PRIVATE_STORAGE_DIR: storage,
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
    const person = async (options = {}) => { const context = await browser.newContext(options); return { context, page: await context.newPage() }; };
    const admin = await person();
    const supervisor = await person();
    const officer = await person({ viewport: { width: 390, height: 800 } });
    const noScript = await person({ javaScriptEnabled: false });
    const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const secrets = [adminPassword];
    const password = () => { const value = randomBytes(20).toString("hex"); secrets.push(value); return value; };

    async function signIn(page, email, secret) {
      await page.goto(base + "/professional/sign-in");
      await page.getByLabel("Organizational email").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(secret);
      await page.getByRole("button", { name: "Sign in" }).click();
    }
    const mailbox = async () => { const [dir] = await readdir(storage); return path.join(storage, dir); };
    async function invite(page, email, name, choice) {
      await page.goto(base + "/professional/access/manage");
      await page.getByLabel("Professional name").fill(name);
      await page.getByLabel("Fictional organizational email").fill(email);
      await page.getByLabel("Requested role and scope").selectOption(choice);
      await page.getByRole("button", { name: "Issue invitation" }).click();
      await page.getByRole("status").waitFor();
    }
    async function redeem(page, email, secret) {
      const dir = await mailbox();
      const file = (await readdir(dir)).find((name) => name.startsWith(email + "-"));
      assert.ok(file, "mail preview for " + email);
      const link = (await readFile(path.join(dir, file), "utf8")).split("\n")[2];
      await page.goto(link);
      await page.getByLabel("New password", { exact: true }).fill(secret);
      await page.getByLabel("Confirm password").fill(secret);
      await page.getByRole("button", { name: "Confirm and set password" }).click();
      await page.getByRole("status").waitFor();
    }
    async function approve(page) {
      await page.goto(base + "/professional/access/manage");
      await page.getByLabel("Verification evidence", { exact: true }).fill("Fictional personnel record");
      await page.getByLabel("Independently established authority contact").fill("Fictional facility records office");
      await page.getByRole("button", { name: "Approve verification" }).click();
      await page.getByRole("status").waitFor();
    }

    // The designated demo administrator invites and approves a Saguaro supervisor.
    const supervisorEmail = "supervisor.new@fictional-demo.example";
    const officerEmail = "officer.new@fictional-demo.example";
    const supervisorPassword = password();
    const officerPassword = password();
    await signIn(admin.page, "administrator@fictional-demo.example", adminPassword);
    await admin.page.getByRole("heading", { name: "Professional workspace" }).waitFor();
    await invite(admin.page, supervisorEmail, "Fictional Saguaro Supervisor", facilityChoiceKey("SUPERVISOR", ids.facilities.saguaro));
    await redeem(supervisor.page, supervisorEmail, supervisorPassword);
    await approve(admin.page);

    // The supervisor chooses a workspace, sees only their own facility, and invites a COIII through enrollment.
    await signIn(supervisor.page, supervisorEmail, supervisorPassword);
    await supervisor.page.getByRole("heading", { name: "Your workspaces" }).waitFor();
    const workspaces = await supervisor.page.locator("main").textContent();
    assert.match(workspaces, /Facility coverage and authorizations · Saguaro/);
    assert.doesNotMatch(workspaces, /Mesquite|Facility work queue/);
    await supervisor.page.getByRole("link", { name: /Facility coverage and authorizations · Saguaro/ }).click();
    await supervisor.page.getByRole("heading", { name: "Facility coverage and authorizations" }).waitFor();
    assert.equal(new URL(supervisor.page.url()).pathname, "/staff/coverage/" + ids.facilities.saguaro);
    await supervisor.page.getByRole("heading", { name: "Fictional COIII, Saguaro" }).first().waitFor();
    await supervisor.page.getByRole("link", { name: "Invite a COIII and review enrollment" }).click();
    await invite(supervisor.page, officerEmail, "Fictional Saguaro Officer", facilityChoiceKey("COIII", ids.facilities.saguaro));
    await redeem(officer.page, officerEmail, officerPassword);
    await signIn(officer.page, officerEmail, officerPassword);
    await officer.page.getByRole("alert").waitFor();
    await approve(supervisor.page);

    // The approved COIII lands directly on their own facility's queue, in a narrow window.
    await signIn(officer.page, officerEmail, officerPassword);
    await officer.page.getByRole("heading", { name: "Facility work queue" }).waitFor();
    assert.equal(new URL(officer.page.url()).pathname, "/staff/queue/" + ids.facilities.saguaro);
    const queueText = await officer.page.locator("main").textContent();
    assert.match(queueText, /Saguaro Demonstration Facility \(fictional\)/);
    assert.match(queueText, /Demonstration example/);
    assert.match(queueText, /Fictional demonstration/);
    assert.equal(await noOverflow(officer.page), true);

    // Another facility's direct URL and a supervisor-only page are refused.
    const other = await officer.page.goto(base + "/staff/queue/" + ids.facilities.mesquite);
    assert.equal(other.status(), 403);
    await officer.page.getByRole("heading", { name: "This workspace isn't available" }).waitFor();
    assert.equal((await officer.page.goto(base + "/staff/coverage/" + ids.facilities.saguaro)).status(), 403);
    assert.equal(await noOverflow(officer.page), true);
    await officer.page.goto(base + "/staff/queue/" + ids.facilities.saguaro);

    // Keyboard only: open the suspension form, submit without a reason, then suspend.
    const coverage = base + "/staff/coverage/" + ids.facilities.saguaro;
    await supervisor.page.goto(coverage);
    const row = supervisor.page.locator('li.staff-row[id^="assignment-"]', { hasText: "Fictional Saguaro Officer" });
    await row.locator("summary").focus();
    await supervisor.page.keyboard.press("Enter");
    await row.getByLabel("Reason (required)").focus();
    await supervisor.page.keyboard.press("Enter");
    await supervisor.page.getByRole("alert").waitFor();
    assert.match(await supervisor.page.getByRole("alert").textContent(), /Nothing was changed/);
    assert.match(await row.textContent(), /Enter a reason/);
    assert.equal(await row.getByLabel("Reason (required)").getAttribute("aria-invalid"), "true");
    assert.equal(await row.locator("details").getAttribute("open") !== null, true);
    await row.getByLabel("Reason (required)").fill("Fictional: leave pending review");
    await supervisor.page.keyboard.press("Enter");
    await supervisor.page.getByRole("status").filter({ hasText: "Access suspended for Fictional Saguaro Officer" }).waitFor();
    assert.match(await supervisor.page.locator('li.staff-row[id^="assignment-"]', { hasText: "Fictional Saguaro Officer" }).textContent(), /Suspended.*Fictional: leave pending review/s);
    assert.equal(await noOverflow(supervisor.page), true);

    // The officer's live session is denied on the next request.
    await officer.page.reload();
    await officer.page.getByRole("status").filter({ hasText: /session ended/ }).waitFor();
    assert.equal(new URL(officer.page.url()).pathname, "/professional");

    // Restoration needs the explicit confirmation as well as a reason.
    const suspended = supervisor.page.locator('li.staff-row[id^="assignment-"]', { hasText: "Fictional Saguaro Officer" });
    await suspended.locator("summary").focus();
    await supervisor.page.keyboard.press("Enter");
    await suspended.getByLabel("Reason (required)").fill("Fictional: authority checked");
    await suspended.getByRole("button", { name: "Restore access" }).click();
    await supervisor.page.getByRole("alert").waitFor();
    assert.match(await supervisor.page.getByRole("alert").textContent(), /Confirm that you checked/);
    const retry = supervisor.page.locator('li.staff-row[id^="assignment-"]', { hasText: "Fictional Saguaro Officer" });
    assert.equal(await retry.getByLabel("Reason (required)").inputValue(), "Fictional: authority checked");
    await retry.getByLabel(/I checked this person's current authority/).focus();
    await supervisor.page.keyboard.press("Space");
    await retry.getByRole("button", { name: "Restore access" }).click();
    await supervisor.page.getByRole("status").filter({ hasText: "Access restored for Fictional Saguaro Officer" }).waitFor();
    assert.match(await supervisor.page.getByRole("status").filter({ hasText: "Access restored" }).textContent(), /does not reclaim it/);
    assert.match(await supervisor.page.locator("main").textContent(), /Recent access changes[\s\S]*Restored[\s\S]*Suspended/);
    await signIn(officer.page, officerEmail, officerPassword);
    await officer.page.getByRole("heading", { name: "Facility work queue" }).waitFor();

    // Narrow supervisor layout, the same page without JavaScript, and an expired session on submit.
    await supervisor.page.setViewportSize({ width: 390, height: 800 });
    await supervisor.page.goto(coverage);
    assert.equal(await noOverflow(supervisor.page), true);
    await signIn(noScript.page, supervisorEmail, supervisorPassword);
    await noScript.page.goto(coverage);
    const plain = noScript.page.locator('li.staff-row[id^="assignment-"]', { hasText: "Fictional Saguaro Officer" });
    await plain.locator("summary").click();
    await plain.getByLabel("Reason (required)").fill("Fictional: no-script check");
    await plain.getByRole("button", { name: "Suspend access" }).click();
    await noScript.page.getByRole("status").filter({ hasText: "Access suspended" }).waitFor();
    const expired = supervisor.page.locator('li.staff-row[id^="assignment-"]', { hasText: "Fictional Saguaro Officer" });
    await supervisor.page.reload();
    await expired.locator("summary").click();
    await expired.getByLabel("Reason (required)").fill("Fictional: expired session");
    await supervisor.context.clearCookies();
    await expired.getByLabel(/I checked this person's current authority/).check();
    await expired.getByRole("button", { name: "Restore access" }).click();
    await supervisor.page.getByRole("heading", { name: "Your session ended" }).waitFor();
    assert.match(await supervisor.page.locator("main").textContent(), /Nothing was changed/);
    for (const secret of [...secrets, supervisorEmail, officerEmail]) assert.ok(!stdout.includes(secret));
  } finally {
    await browser?.close();
    child.kill();
    await exited;
    await rm(storage, { recursive: true, force: true });
  }
});
