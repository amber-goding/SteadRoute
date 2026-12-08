import assert from "node:assert/strict";
import { it } from "node:test";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { facilityChoiceKey } from "../../src/services.js";
import { ids } from "../../prisma/seed-data.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");

it("browser: a supervisor delegates, the COIII manages a participant's permissions, and validation, stale, denied and expired states read clearly", async () => {
  const adminPassword = randomBytes(20).toString("hex");
  const storage = await mkdtemp(path.join(os.tmpdir(), "steadroute-capabilities-"));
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
    const plain = await person({ javaScriptEnabled: false });
    await mkdir(SHOTS, { recursive: true });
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

    // The designated demo administrator seats a Saguaro supervisor, who invites a COIII.
    const supervisorEmail = "supervisor.caps@fictional-demo.example";
    const officerEmail = "officer.caps@fictional-demo.example";
    const supervisorPassword = password();
    const officerPassword = password();
    await signIn(admin.page, "administrator@fictional-demo.example", adminPassword);
    await admin.page.getByRole("heading", { name: "Professional workspace" }).waitFor();
    await invite(admin.page, supervisorEmail, "Fictional Saguaro Supervisor", facilityChoiceKey("SUPERVISOR", ids.facilities.saguaro));
    await redeem(supervisor.page, supervisorEmail, supervisorPassword);
    await approve(admin.page);
    await signIn(supervisor.page, supervisorEmail, supervisorPassword);
    await supervisor.page.getByRole("heading", { name: "Your workspaces" }).waitFor();
    await invite(supervisor.page, officerEmail, "Fictional Saguaro Officer", facilityChoiceKey("COIII", ids.facilities.saguaro));
    await redeem(officer.page, officerEmail, officerPassword);
    await approve(supervisor.page);

    // Before delegation the COIII goes straight to the queue and the capability workspace refuses them.
    await signIn(officer.page, officerEmail, officerPassword);
    await officer.page.getByRole("heading", { name: "Facility work queue" }).waitFor();
    assert.doesNotMatch(await officer.page.locator("main").textContent(), /participant inquiry and application permissions/i);
    const capabilities = base + "/staff/capabilities/" + ids.facilities.saguaro;
    assert.equal((await officer.page.goto(capabilities)).status(), 403);
    await officer.page.getByRole("heading", { name: "This workspace isn't available" }).waitFor();

    // Keyboard only: the supervisor opens the authorization form, submits without a reason, then authorizes.
    const coverage = base + "/staff/coverage/" + ids.facilities.saguaro;
    await supervisor.page.goto(coverage);
    const row = () => supervisor.page.locator('li.staff-row[id^="delegation-"]', { hasText: "Fictional Saguaro Officer" });
    assert.match(await row().textContent(), /Not authorized to manage participant permissions/);
    await row().locator("summary").focus();
    await supervisor.page.keyboard.press("Enter");
    await row().getByLabel("Reason for authorization (required)").focus();
    await supervisor.page.keyboard.press("Enter");
    await supervisor.page.getByRole("alert").waitFor();
    assert.match(await supervisor.page.getByRole("alert").textContent(), /Nothing was changed/);
    assert.match(await row().textContent(), /Enter a reason/);
    assert.equal(await row().getByLabel("Reason for authorization (required)").getAttribute("aria-invalid"), "true");
    assert.equal(await row().locator("details").getAttribute("open") !== null, true);
    await row().getByLabel("Reason for authorization (required)").fill("Fictional: completed permission training");
    await supervisor.page.keyboard.press("Enter");
    await supervisor.page.getByRole("status").filter({ hasText: "can now manage participant inquiry and application permissions" }).waitFor();
    assert.match(await row().textContent(), /Authorized to manage participant permissions[\s\S]*Fictional: completed permission training/);
    assert.match(await supervisor.page.locator("main").textContent(), /Recent permission-management authorizations[\s\S]*Authorized[\s\S]*Fictional Saguaro Supervisor/);
    assert.equal(await noOverflow(supervisor.page), true);
    await supervisor.page.screenshot({ path: path.join(SHOTS, "capability-delegation-desktop.png"), fullPage: true });

    // The delegated COIII now sees the workspace, in a narrow window, and searches by keyboard.
    await signIn(officer.page, officerEmail, officerPassword);
    await officer.page.getByRole("heading", { name: "Your workspaces" }).waitFor();
    await officer.page.getByRole("link", { name: /Participant permissions · Saguaro/ }).click();
    await officer.page.getByRole("heading", { name: "Participant permissions", level: 1 }).waitFor();
    assert.equal(new URL(officer.page.url()).pathname, "/staff/capabilities/" + ids.facilities.saguaro);
    await officer.page.getByLabel("Name or DOC number").fill("A");
    await officer.page.keyboard.press("Enter");
    await officer.page.getByRole("alert").waitFor();
    assert.match(await officer.page.getByRole("alert").textContent(), /Enter at least 2 characters/);
    assert.equal(await officer.page.getByLabel("Name or DOC number").getAttribute("aria-invalid"), "true");
    await officer.page.getByLabel("Name or DOC number").fill("Participant A");
    await officer.page.keyboard.press("Enter");
    await officer.page.getByRole("heading", { name: "Search results" }).waitFor();
    const found = await officer.page.locator("main").textContent();
    assert.match(found, /Fictional Participant A[\s\S]*DOC number 000417A[\s\S]*Primary COIII: Fictional COIII, Saguaro/);
    assert.doesNotMatch(found, /Participant B|0090215|Mesquite/);
    assert.equal(new URL(officer.page.url()).search, "", "no search criteria in the address");
    assert.equal(await noOverflow(officer.page), true);
    await officer.page.getByRole("link", { name: /Manage permissions for Fictional Participant A/ }).click();
    await officer.page.getByRole("heading", { name: "New applications" }).waitFor();
    const participantUrl = officer.page.url();
    assert.match(participantUrl, /\/participants\/[0-9a-f-]{36}$/);

    // Inquiries and applications are separate, with the facility setting and the effective result.
    const inquiries = officer.page.locator("#permission-inquiries");
    const applications = officer.page.locator("#permission-applications");
    assert.match(await inquiries.textContent(), /Facility setting[\s\S]*On[\s\S]*Available/);
    assert.match(await applications.textContent(), /This participant's permission\s*Off[\s\S]*Facility setting\s*Off[\s\S]*Not available[\s\S]*The facility setting is off/);
    assert.match(await officer.page.locator("main").textContent(), /Turning a permission on is not consent/);
    assert.equal(await noOverflow(officer.page), true);
    await officer.page.screenshot({ path: path.join(SHOTS, "capability-participant-390.png"), fullPage: true });

    // Keyboard only: applications on, first without a reason.
    await applications.locator("summary").focus();
    await officer.page.keyboard.press("Enter");
    await applications.getByLabel("Reason (required)").focus();
    await officer.page.keyboard.press("Enter");
    await officer.page.getByRole("alert").waitFor();
    assert.match(await officer.page.getByRole("alert").textContent(), /Nothing was changed[\s\S]*Enter a reason/);
    assert.equal(await applications.getByLabel("Reason (required)").getAttribute("aria-invalid"), "true");
    await applications.getByLabel("Reason (required)").fill("Fictional: reviewed with the participant");
    await officer.page.keyboard.press("Enter");
    await officer.page.getByRole("status").filter({ hasText: "New applications turned on" }).waitFor();
    assert.match(await officer.page.locator("p.notice").textContent(), /still not available: The facility setting is off/);
    assert.match(await officer.page.locator("#permission-applications").textContent(), /This participant's permission\s*On[\s\S]*Not available[\s\S]*cannot override the facility setting/);
    // The other permission is unchanged; now turn inquiries off.
    assert.match(await officer.page.locator("#permission-inquiries").textContent(), /This participant's permission\s*On/);

    // A second window holds an older form. Another session decides first, so the old form is rejected.
    const staleInquiries = officer.page.locator("#permission-inquiries");
    await staleInquiries.locator("summary").click();
    await staleInquiries.getByLabel("Reason (required)").fill("Fictional: stale form");
    await signIn(plain.page, officerEmail, officerPassword);
    await plain.page.goto(participantUrl);
    const plainInquiries = plain.page.locator("#permission-inquiries");
    await plainInquiries.locator("summary").click();
    await plainInquiries.getByLabel("Reason (required)").fill("Fictional: no-script check");
    await plainInquiries.getByRole("button", { name: /Turn off new inquiries/ }).click();
    await plain.page.getByRole("status").filter({ hasText: "New inquiries turned off" }).waitFor();
    assert.match(await plain.page.locator("p.notice").textContent(), /Drafts and any permitted existing responses or withdrawal are not affected/);
    await staleInquiries.getByRole("button", { name: /Turn off new inquiries/ }).click();
    await officer.page.getByRole("alert").waitFor();
    assert.match(await officer.page.getByRole("alert").textContent(), /This change was not made[\s\S]*changed after you opened the page/);
    assert.match(await officer.page.locator("#permission-inquiries").textContent(), /This participant's permission\s*Off/);
    await officer.page.screenshot({ path: path.join(SHOTS, "capability-stale-390.png"), fullPage: true });
    assert.match(await officer.page.locator("main").textContent(), /Recent permission changes[\s\S]*New inquiries: On to Off[\s\S]*Reason: Fictional: no-script check/);
    assert.equal(await noOverflow(officer.page), true);

    // Without JavaScript, an expired session on submit says nothing was saved.
    await plainInquiries.locator("summary").click();
    await plain.page.goto(participantUrl);
    const lapsed = plain.page.locator("#permission-inquiries");
    await lapsed.locator("summary").click();
    await lapsed.getByLabel("Reason (required)").fill("Fictional: expired session");
    await plain.context.clearCookies();
    await lapsed.getByRole("button", { name: /Turn on new inquiries/ }).click();
    await plain.page.getByRole("heading", { name: "Your session ended" }).waitFor();
    assert.match(await plain.page.locator("main").textContent(), /Nothing was changed/);

    // Revoking the delegation takes effect on the officer's next request; they keep their queue.
    await supervisor.page.goto(coverage);
    const revokeRow = () => supervisor.page.locator('li.staff-row[id^="delegation-"]', { hasText: "Fictional Saguaro Officer" });
    await revokeRow().locator("summary").click();
    await revokeRow().getByLabel("Reason for revocation (required)").fill("Fictional: role change");
    await revokeRow().getByRole("button", { name: "Revoke permission management" }).click();
    await supervisor.page.getByRole("status").filter({ hasText: "can no longer manage participant inquiry and application permissions" }).waitFor();
    assert.match(await supervisor.page.locator("main").textContent(), /Revoked[\s\S]*Authorized/);
    assert.equal((await officer.page.goto(participantUrl)).status(), 403);
    await officer.page.getByRole("heading", { name: "This workspace isn't available" }).waitFor();
    assert.equal(await noOverflow(officer.page), true);
    await officer.page.goto(base + "/professional");
    await officer.page.getByRole("heading", { name: "Facility work queue" }).waitFor();
    for (const secret of [...secrets, supervisorEmail, officerEmail]) assert.ok(!stdout.includes(secret));
  } finally {
    await browser?.close();
    child.kill();
    await exited;
    await rm(storage, { recursive: true, force: true });
  }
});
