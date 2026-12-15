import assert from "node:assert/strict";
import { it } from "node:test";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { PROJECT_ROOT } from "../../src/config.js";
import { ids } from "../../prisma/seed-data.js";
import { authenticatorCode } from "../professional-fixtures.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");

// Provider workspaces through `npm run demo:professionals` (scripts/professional-demo.js): fictional enrollment,
// real authenticator codes, and a separate browser profile for each person.
it("browser: a verified manager reaches their program, invites and suspends colleagues, a reviewer restores them, and each role sees only its own work", async () => {
  const adminPassword = randomBytes(20).toString("hex");
  const storage = await mkdtemp(path.join(os.tmpdir(), "steadroute-provider-"));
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
    const reviewer = await person();
    const manager = await person();
    const editor = await person({ viewport: { width: 390, height: 800 } });
    const intake = await person();
    const manager2 = await person({ javaScriptEnabled: false });
    await mkdir(SHOTS, { recursive: true });
    const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const secrets = [adminPassword];
    const password = () => { const value = randomBytes(20).toString("hex"); secrets.push(value); return value; };
    const canyon = ids.programs.canyon;
    const desert = ids.programs.desert;
    const emails = {
      reviewer: "reviewer.browser@fictional-demo.example", manager: "manager.browser@fictional-demo.example",
      editor: "editor.browser@fictional-demo.example", intake: "intake.browser@fictional-demo.example",
    };
    const secret = { reviewer: password(), manager: password(), editor: password(), intake: password() };
    const factors = {};

    async function signIn(page, email, secretValue) {
      await page.goto(base + "/professional/sign-in");
      await page.getByLabel("Organizational email").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(secretValue);
      await page.getByRole("button", { name: /Sign in|Continue to authenticator/ }).click();
    }
    // First sign-in sets up the authenticator and keeps one recovery code per later sign-in, so no sign-in
    // has to wait for the next 30-second code.
    async function firstSignIn(who, email) {
      await signIn(who.page, email, secret[who.name]);
      await who.page.waitForURL("**/professional/factor");
      const key = await who.page.locator("#authenticator-setup-key").textContent();
      secrets.push(key);
      await who.page.getByLabel("Authenticator code").fill(authenticatorCode(key, Date.now()));
      await who.page.getByRole("button", { name: "Confirm authenticator" }).click();
      await who.page.getByRole("heading", { name: "Save your recovery codes" }).waitFor();
      const codes = await who.page.locator("#professional-recovery-codes li").allTextContents();
      assert.equal(codes.length, 8);
      secrets.push(...codes);
      factors[who.name] = codes;
      await who.page.getByRole("link", { name: "Open professional workspace" }).click();
    }
    async function recoverySignIn(who, email) {
      await signIn(who.page, email, secret[who.name]);
      await who.page.waitForURL("**/professional/factor");
      await who.page.locator("summary", { hasText: "Use a recovery code" }).click();
      await who.page.getByLabel("Recovery code").fill(factors[who.name].shift());
      await who.page.getByRole("button", { name: "Verify recovery code" }).click();
    }
    const mailbox = async () => { const [dir] = await readdir(storage); return path.join(storage, dir); };
    const mailFor = async (email) => (await readdir(await mailbox())).filter((name) => name.startsWith(email + "-"));
    async function invite(page, email, name, choice) {
      await page.goto(base + "/professional/access/manage");
      await page.getByLabel("Professional name").fill(name);
      await page.getByLabel("Fictional organizational email").fill(email);
      await page.getByLabel("Requested role and scope").selectOption(choice);
      await page.getByRole("button", { name: "Issue invitation" }).click();
      await page.getByRole("status").waitFor();
    }
    async function redeem(page, email, secretValue) {
      const dir = await mailbox();
      const file = (await mailFor(email))[0];
      assert.ok(file, "mail preview for " + email);
      const link = (await readFile(path.join(dir, file), "utf8")).split("\n")[2];
      await page.goto(link);
      await page.getByLabel("New password", { exact: true }).fill(secretValue);
      await page.getByLabel("Confirm password").fill(secretValue);
      await page.getByRole("button", { name: "Confirm and set password" }).click();
      await page.getByRole("status").waitFor();
    }
    // One enrollment decision for a named person: the reviewer's verification or the manager's explicit grant.
    async function decide(page, name, button) {
      await page.goto(base + "/professional/access/manage");
      const card = page.locator("section section", { hasText: name });
      if (await card.getByLabel("Verification evidence", { exact: true }).count()) {
        await card.getByLabel("Verification evidence", { exact: true }).fill("Fictional organization record");
        await card.getByLabel("Independently established authority contact").fill("Fictional independently listed office");
      }
      await card.getByRole("button", { name: button }).click();
      await page.getByRole("status").waitFor();
    }
    const rowFor = (page, name) => page.locator('li.staff-row[id^="assignment-"]', { hasText: name });
    const deniedPage = async (page, url) => {
      const response = await page.goto(base + url);
      assert.equal(response.status(), 403, url);
      await page.getByRole("heading", { name: "This workspace isn't available" }).waitFor();
    };

    // The designated demo administrator (password only) invites and verifies the reviewer.
    reviewer.name = "reviewer"; manager.name = "manager"; editor.name = "editor"; intake.name = "intake";
    await signIn(admin.page, "administrator@fictional-demo.example", adminPassword);
    await admin.page.getByRole("heading", { name: "Professional workspace" }).waitFor();
    await invite(admin.page, emails.reviewer, "Fictional Browser Reviewer", "DESIGNATED_REVIEWER");
    await redeem(reviewer.page, emails.reviewer, secret.reviewer);
    await decide(admin.page, "Fictional Browser Reviewer", "Approve verification");
    await firstSignIn(reviewer, emails.reviewer);
    await reviewer.page.getByRole("heading", { name: "Professional workspace" }).waitFor();

    // The reviewer verifies a Canyon Path manager (MFA setup follows the first sign-in).
    await invite(reviewer.page, emails.manager, "Fictional Browser Manager", "PROVIDER_MANAGER-" + canyon);
    await redeem(manager.page, emails.manager, secret.manager);
    await signIn(manager.page, emails.manager, secret.manager);
    await manager.page.getByRole("alert").waitFor();
    await decide(reviewer.page, "Fictional Browser Manager", "Approve verification");
    await firstSignIn(manager, emails.manager);
    await manager.page.getByRole("heading", { name: "Your workspaces" }).waitFor();
    const workspaces = await manager.page.locator("main").textContent();
    assert.match(workspaces, /Program workspace · Canyon Path Residence/);
    assert.doesNotMatch(workspaces, /Desert Crossing|Riverbend|Mesa Grove|Facility work queue|Restore provider access/);
    await manager.page.getByRole("link", { name: /Program workspace · Canyon Path Residence/ }).click();
    await manager.page.getByRole("heading", { name: "Program workspace" }).waitFor();
    assert.equal(new URL(manager.page.url()).pathname, "/provider/programs/" + canyon);
    assert.match(await manager.page.locator("main").textContent(), /Provider interactions:\s*Available/);
    assert.equal(await manager.page.getByRole("link", { name: "Listing responsibilities" }).count(), 0);
    assert.equal(await manager.page.getByRole("link", { name: "Intake responsibilities" }).count(), 0);
    // A manager role alone opens neither listing nor intake work, and another program's URL is refused.
    await deniedPage(manager.page, "/provider/programs/" + canyon + "/intake");
    await deniedPage(manager.page, "/provider/programs/" + canyon + "/listing");
    await deniedPage(manager.page, "/provider/programs/" + desert);
    await deniedPage(manager.page, "/provider/restorations");
    assert.equal(await noOverflow(manager.page), true);

    // The manager invites scoped colleagues through the existing enrollment page: only this program's roles are offered.
    await manager.page.goto(base + "/provider/programs/" + canyon + "/colleagues");
    await manager.page.getByRole("heading", { name: "Colleague access" }).waitFor();
    await manager.page.getByRole("link", { name: "Invite a colleague and approve their role" }).click();
    const offered = await manager.page.getByLabel("Requested role and scope").locator("option").allTextContents();
    assert.deepEqual(offered.sort(), ["intake staff · Canyon Path Residence", "listing editor · Canyon Path Residence"]);
    await invite(manager.page, emails.editor, "Fictional Browser Editor", "LISTING_EDITOR-" + canyon);
    await invite(manager.page, emails.intake, "Fictional Browser Intake", "INTAKE_STAFF-" + canyon);
    await redeem(editor.page, emails.editor, secret.editor);
    await redeem(intake.page, emails.intake, secret.intake);
    // Neither can sign in until a reviewer verifies them and the manager grants the role, in that order.
    await signIn(editor.page, emails.editor, secret.editor);
    await editor.page.getByRole("alert").waitFor();
    await decide(reviewer.page, "Fictional Browser Editor", "Approve verification");
    await decide(reviewer.page, "Fictional Browser Intake", "Approve verification");
    await signIn(editor.page, emails.editor, secret.editor);
    await editor.page.getByRole("alert").waitFor();
    await decide(manager.page, "Fictional Browser Editor", "Grant verified role");
    await decide(manager.page, "Fictional Browser Intake", "Grant verified role");

    // A listing editor goes straight to their program and sees only listing responsibilities, in a narrow window.
    await firstSignIn(editor, emails.editor);
    await editor.page.getByRole("heading", { name: "Program workspace" }).waitFor();
    assert.equal(new URL(editor.page.url()).pathname, "/provider/programs/" + canyon);
    assert.equal(await editor.page.getByRole("link", { name: "Intake responsibilities" }).count(), 0);
    assert.equal(await editor.page.getByRole("link", { name: "Colleague access" }).count(), 0);
    await editor.page.getByRole("link", { name: "Listing responsibilities" }).first().click();
    await editor.page.getByRole("heading", { name: "Listing responsibilities" }).waitFor();
    assert.match(await editor.page.locator("main").textContent(), /A draft is not published[\s\S]*Published version/);
    await editor.page.screenshot({ path: path.join(SHOTS, "provider-listing-390.png"), fullPage: true });
    assert.equal(await noOverflow(editor.page), true);
    await deniedPage(editor.page, "/provider/programs/" + canyon + "/intake");
    await deniedPage(editor.page, "/provider/programs/" + canyon + "/colleagues");
    assert.equal(await noOverflow(editor.page), true);
    await editor.page.goto(base + "/provider/programs/" + canyon + "/listing");

    // Intake staff see only intake work, with an honest empty state.
    await firstSignIn(intake, emails.intake);
    await intake.page.getByRole("heading", { name: "Program workspace" }).waitFor();
    await intake.page.getByRole("link", { name: "Intake responsibilities" }).first().click();
    await intake.page.getByRole("heading", { name: "Intake responsibilities" }).waitFor();
    assert.match(await intake.page.locator("main").textContent(), /Delivered applications: 0 \(0 awaiting acknowledgment\)/);
    await deniedPage(intake.page, "/provider/programs/" + canyon + "/listing");
    await deniedPage(intake.page, "/provider/programs/" + canyon + "/colleagues");

    // Keyboard only: suspend the editor, first without a reason.
    const colleagues = base + "/provider/programs/" + canyon + "/colleagues";
    await manager.page.goto(colleagues);
    const row = rowFor(manager.page, "Fictional Browser Editor");
    await row.locator("summary").focus();
    await manager.page.keyboard.press("Enter");
    await row.getByLabel("Reason (required)").focus();
    await manager.page.keyboard.press("Enter");
    await manager.page.getByRole("alert").waitFor();
    assert.match(await manager.page.getByRole("alert").textContent(), /Nothing was changed/);
    assert.equal(await rowFor(manager.page, "Fictional Browser Editor").getByLabel("Reason (required)").getAttribute("aria-invalid"), "true");
    await rowFor(manager.page, "Fictional Browser Editor").getByLabel("Reason (required)").fill("Fictional: leave pending review");
    await manager.page.keyboard.press("Enter");
    await manager.page.getByRole("status").filter({ hasText: "Access suspended for Fictional Browser Editor" }).waitFor();
    const suspended = rowFor(manager.page, "Fictional Browser Editor");
    assert.match(await suspended.textContent(), /Suspended[\s\S]*Fictional: leave pending review[\s\S]*Only a designated reviewer can restore this access/);
    await manager.page.screenshot({ path: path.join(SHOTS, "provider-colleagues-1280.png"), fullPage: true });
    assert.equal(await suspended.getByRole("button", { name: "Restore access" }).count(), 0);
    assert.equal(await manager.page.getByRole("button", { name: "Restore access" }).count(), 0);
    // The editor's live session is refused on the next request.
    await editor.page.reload();
    await editor.page.getByRole("status").filter({ hasText: /session ended/ }).waitFor();
    assert.equal(new URL(editor.page.url()).pathname, "/professional");

    // An invitation does not bring the person back: the address already belongs to an account, so no message is sent.
    const before = (await mailFor(emails.editor)).length;
    await invite(manager.page, emails.editor, "Fictional Browser Editor", "LISTING_EDITOR-" + canyon);
    assert.equal((await mailFor(emails.editor)).length, before);
    // A suspended person cannot sign in with provider access while the suspension stands.
    await signIn(editor.page, emails.editor, secret.editor);
    await editor.page.getByRole("alert").waitFor();

    // Only a designated reviewer restores it, with a reason and an explicit confirmation.
    await reviewer.page.goto(base + "/professional");
    await reviewer.page.getByRole("link", { name: "Restore provider access" }).click();
    await reviewer.page.getByRole("heading", { name: "Restore provider access" }).first().waitFor();
    const pending = rowFor(reviewer.page, "Fictional Browser Editor");
    assert.match(await pending.textContent(), /Canyon Path Residence[\s\S]*Fictional: leave pending review/);
    await pending.locator("summary").focus();
    await reviewer.page.keyboard.press("Enter");
    await pending.getByLabel("Reason (required)").fill("Fictional: authority checked");
    await pending.getByRole("button", { name: "Restore access" }).click();
    await reviewer.page.getByRole("alert").waitFor();
    assert.match(await reviewer.page.getByRole("alert").textContent(), /Confirm that you checked/);
    const retry = rowFor(reviewer.page, "Fictional Browser Editor");
    assert.equal(await retry.getByLabel("Reason (required)").inputValue(), "Fictional: authority checked");
    await retry.getByLabel(/I checked this person's current authority/).focus();
    await reviewer.page.keyboard.press("Space");
    await retry.getByRole("button", { name: "Restore access" }).click();
    await reviewer.page.getByRole("status").filter({ hasText: "Access restored for Fictional Browser Editor" }).waitFor();
    assert.match(await reviewer.page.locator("main").textContent(), /Recent provider access changes[\s\S]*Restored[\s\S]*Suspended/);
    await recoverySignIn(editor, emails.editor);
    await editor.page.getByRole("heading", { name: "Program workspace" }).waitFor();
    assert.equal(await editor.page.getByRole("link", { name: "Listing responsibilities" }).count() > 0, true);

    // JavaScript off: the manager suspends intake staff with plain form posts.
    await recoverySignIn({ ...manager2, name: "manager", page: manager2.page }, emails.manager);
    await manager2.page.goto(colleagues);
    const plain = rowFor(manager2.page, "Fictional Browser Intake");
    await plain.locator("summary").click();
    await plain.getByLabel("Reason (required)").fill("Fictional: no-script check");
    await plain.getByRole("button", { name: "Suspend access" }).click();
    await manager2.page.getByRole("status").filter({ hasText: "Access suspended for Fictional Browser Intake" }).waitFor();
    await intake.page.reload();
    await intake.page.getByRole("status").filter({ hasText: /session ended/ }).waitFor();

    // Narrow manager and reviewer layouts, then an expired session on submit.
    await manager.page.setViewportSize({ width: 390, height: 800 });
    await manager.page.goto(colleagues);
    assert.equal(await noOverflow(manager.page), true);
    await reviewer.page.setViewportSize({ width: 390, height: 800 });
    await reviewer.page.goto(base + "/provider/restorations");
    assert.equal(await noOverflow(reviewer.page), true);
    await reviewer.page.screenshot({ path: path.join(SHOTS, "provider-restorations-390.png"), fullPage: true });
    const last = rowFor(reviewer.page, "Fictional Browser Intake");
    await last.locator("summary").click();
    await last.getByLabel("Reason (required)").fill("Fictional: expired session");
    await last.getByLabel(/I checked this person's current authority/).check();
    await reviewer.context.clearCookies();
    await last.getByRole("button", { name: "Restore access" }).click();
    await reviewer.page.getByRole("heading", { name: "Your session ended" }).waitFor();
    assert.match(await reviewer.page.locator("main").textContent(), /Nothing was changed/);

    for (const value of [...secrets, ...Object.values(emails)]) assert.ok(!stdout.includes(value), "output leaks a secret");
  } finally {
    await browser?.close();
    child.kill();
    await exited;
    await rm(storage, { recursive: true, force: true });
  }
});
