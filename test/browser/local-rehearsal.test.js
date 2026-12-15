import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { authenticatorCode } from "../../scripts/lib/rehearsal-prepare.js";
import { rehearsalPaths } from "../../scripts/lib/rehearsal-paths.js";

// Deployment plan H7 in a real browser: the presenter walkthrough in docs/LOCAL_REHEARSAL.md, run against the documented
// start command itself (`npm run demo:rehearse`, here with a temporary rehearsal folder and two free loopback ports).
// The command creates the isolated fictional database, runs the H4 initialization and the offscreen preparation, and
// serves the hosted web and DOC entries from one process. Separate Chrome contexts stand in for the presenter's browser
// profiles: the DOC workstation, a fresh unauthorized browser, the tablet-sized participant, the Canyon Path editor and
// the designated reviewer. Authenticator codes are computed from the setup keys the preparation recorded, as an
// authenticator app would. The run then stops cleanly through the command's own `stop` input, restarts on the same
// folder, passes the smoke check, and repeats the demonstration by publishing 7 days again through the ordinary
// screens. Nothing connects to a hosted service and no message is sent.
const SAGUARO = ids.facilities.saguaro;
const C_DOC = "A0007733";
const C_PASSWORD = "fictional rehearsal lantern 42";
const SUPPORT = "Letter from the Canyon Path office about visitor timing (fictional)";
const OVERVIEW_SUPPORT = "Program description confirmed by the Canyon Path office (fictional)";
// The published overview must agree with the reviewed visitor wait, and keep the separate outings policy (7 days).
const OVERVIEW = Object.freeze({
  7: "A shared residence for people returning to the Bullhead City area. Work may begin on arrival. Family visits and personal outings begin after the first week.",
  12: "A shared residence for people returning to the Bullhead City area. Work may begin on arrival. Personal outings begin after the first week, and family visits after 12 days.",
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const phoenixDay = () => new Date(Date.now() - 7 * 3600 * 1000).toISOString().slice(0, 10);

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// The documented command, as Amber types it (through npm and a shell), with its output captured.
function launch(dir, ports) {
  const child = spawn(`npm run demo:rehearse -- --data "${dir}" --web-port ${ports.web} --doc-port ${ports.doc}`, {
    cwd: PROJECT_ROOT, shell: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  const run = { child, out: "", err: "", exited: null };
  child.stdout.setEncoding("utf8").on("data", (chunk) => (run.out += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (run.err += chunk));
  run.exit = new Promise((resolve) => child.on("exit", (code) => resolve((run.exited = code))));
  return run;
}
async function ready(run, dir, timeoutMs = 240000) {
  const runtime = rehearsalPaths(dir).runtime;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (run.exited !== null) assert.fail(`the rehearsal exited (${run.exited}) before it was ready:\n${run.out}\n${run.err}`);
    if (existsSync(runtime) && run.out.includes("Ready.")) return JSON.parse(readFileSync(runtime, "utf8"));
    await sleep(250);
  }
  assert.fail(`the rehearsal was not ready within ${timeoutMs} ms:\n${run.out}\n${run.err}`);
}
// The command's own clean shutdown: type stop and press Enter.
async function stop(run) {
  run.child.stdin.write("stop\n");
  const code = await Promise.race([run.exit, sleep(30000).then(() => "timeout")]);
  assert.equal(code, 0, `clean stop:\n${run.out}\n${run.err}`);
}
function killTree(run) {
  if (run?.exited !== null || !run?.child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(run.child.pid), "/T", "/F"]);
  else run.child.kill("SIGKILL");
}

it("browser: the presenter walkthrough runs through npm run demo:rehearse on one shared fictional database, survives a clean restart, and repeats the 7-to-12 change", { timeout: 15 * 60_000 }, async (t) => {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "steadroute-rehearsal-browser-")), "rehearsal");
  const paths = rehearsalPaths(dir);
  const ports = { web: await freePort(), doc: await freePort() };
  const runs = [];
  t.after(() => {
    for (const run of runs) killTree(run);
    rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  // First run: creates, initializes and prepares the rehearsal, then reports ready.
  const first = launch(dir, ports);
  runs.push(first);
  const entries = await ready(first, dir);
  const readyAt = Date.now();
  assert.deepEqual([entries.web, entries.doc], [`http://127.0.0.1:${ports.web}`, `http://127.0.0.1:${ports.doc}`]);
  assert.match(first.out, /Creating a new rehearsal[\s\S]*Created the fictional baseline[\s\S]*Preparation finished[\s\S]*Ready\./);
  const state = JSON.parse(readFileSync(paths.secrets, "utf8"));
  const { web, doc } = entries;

  // Authenticator codes from the recorded setup keys, never reusing a 30-second step an account has already used
  // (the preparation's sign-ins all happened before "ready").
  const usedStep = new Map([["editor", Math.floor(readyAt / 30000)], ["reviewer", Math.floor(readyAt / 30000)]]);
  async function freshCode(who) {
    for (;;) {
      const now = Date.now();
      const left = 30000 - (now % 30000);
      if (Math.floor(now / 30000) > usedStep.get(who) && left > 3000) {
        usedStep.set(who, Math.floor(now / 30000));
        return authenticatorCode(state.people[who].setupKey, now);
      }
      await sleep(left + 250);
    }
  }

  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => browser.close());
  const urls = [];
  const profile = async (options = { viewport: { width: 1280, height: 900 } }) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.on("request", (request) => urls.push(request.url()));
    return { context, page };
  };
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const titles = (page) => page.locator(".result-card__title").allTextContents();
  const mainText = (page) => page.locator("main").innerText();

  // ---- Scene 1: DOC workstation ----
  const station = await profile();
  const s = station.page;
  // Offscreen: the presenter authorizes this browser with the DOC setup secret from the private credentials.
  await s.goto(`${doc}/`);
  await s.getByText("This browser is not authorized as the demonstration workstation").waitFor();
  await s.getByRole("link", { name: "Presenter: authorize this browser" }).click();
  await s.getByLabel("DOC workstation setup secret").first().fill(state.workstationSecret);
  await s.getByRole("button", { name: "Authorize this browser" }).click();
  await s.getByText("This browser is the authorized demonstration workstation until").waitFor();
  assert.equal(await s.locator(".fictional-banner").isVisible(), true);
  assert.match(await s.locator(".fictional-banner").innerText(), /Simulated approved DOC workstation/);
  assert.notEqual(await s.locator(".fictional-banner").evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)", "the stylesheet loads over loopback");
  // On screen: the COIII signs in with their own password and opens Saguaro's queue.
  await s.getByRole("link", { name: "Facility staff sign-in" }).click();
  await s.getByLabel("Organizational email").fill(state.people.coiii.email);
  await s.getByLabel("Password", { exact: true }).fill(state.people.coiii.password);
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.equal(new URL(s.url()).pathname, `/staff/queue/${SAGUARO}`);
  assert.match(await mainText(s), /Saguaro Demonstration Facility \(fictional\)[\s\S]*read-only examples[\s\S]*Example/);
  // A fresh browser at the same DOC address is refused.
  const fresh = await profile();
  await fresh.page.goto(`${doc}/`);
  await fresh.page.getByText("This browser is not authorized as the demonstration workstation").waitFor();
  const refused = await fresh.page.goto(`${doc}/professional/sign-in`);
  assert.equal(refused.status(), 403);
  await fresh.page.getByRole("heading", { name: "DOC workstation required" }).waitFor();
  assert.equal((await fresh.page.goto(`${doc}/staff/queue/${SAGUARO}`)).status(), 403);
  // First activation: identity verified by the facility process, then a code for Participant C.
  await s.getByRole("link", { name: "Participant account activation and password reset" }).click();
  await s.getByLabel("Participant DOC number").fill(C_DOC);
  await s.getByLabel("Code type").selectOption("ACTIVATION");
  await s.getByLabel("I verified this participant's identity using the facility process.").check();
  await s.getByRole("button", { name: "Issue code" }).click();
  await s.getByRole("heading", { name: "Activation code issued" }).waitFor();
  const activation = (await s.locator("#issued-code").textContent()).trim();
  // C redeems it in a separate, tablet-sized participant browser and chooses their own password.
  const tablet = await profile({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  const p = tablet.page;
  await p.goto(`${web}/participant/sign-in/${SAGUARO}`);
  await p.getByRole("link", { name: "Activate with a staff code" }).click();
  await p.locator("#access-doc").fill(C_DOC);
  await p.locator("#access-code").fill(activation);
  await p.locator("#access-password").fill(C_PASSWORD);
  await p.locator("#access-confirmation").fill(C_PASSWORD);
  await p.getByRole("button", { name: "Activate account" }).click();
  await p.getByRole("heading", { name: "Participant account activated" }).waitFor();
  async function participantSignIn(page) {
    await page.goto(`${web}/participant/sign-in/${SAGUARO}`);
    await page.getByLabel("DOC number").fill(C_DOC);
    await page.getByLabel("Password", { exact: true }).fill(C_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "My workspace" }).waitFor();
  }
  await participantSignIn(p);
  assert.ok(await noOverflow(p), "the workspace fits the tablet view");

  // ---- Scene 2: participant search, comparison and save ----
  async function applyVisitors(days) {
    if (!(await p.locator("[data-waits]").evaluate(el => el.open))) await p.locator("#wait-policy").click();
    await p.locator("#waitVisitors").fill(String(days));
    await p.getByRole("button", { name: "Apply filters" }).click();
    await p.locator("#results-heading").waitFor();
  }
  await p.getByRole("link", { name: "Find housing" }).first().click();
  await p.getByLabel("Destination city or ZIP code").fill("86442");
  await p.getByLabel("Within").selectOption("25");
  await p.getByRole("button", { name: "Find housing" }).click();
  await applyVisitors(14);
  // The preview also carries the added fictional listings, so the shortlist is checked by what it must and must not hold.
  const shortlist = await titles(p);
  assert.ok(shortlist.includes("Canyon Path Residence") && shortlist.includes("Riverbend Transition House"), "both programs with a confirmed visitor wait of 14 days or less are listed");
  assert.ok(!shortlist.includes("Mesa Grove House") && !shortlist.includes("Desert Crossing Living"), "programs whose visitor wait is longer or unknown are not listed");
  assert.ok(await noOverflow(p), "results fit the tablet view");
  await p.getByRole("button", { name: /^Compare: Canyon Path Residence/ }).click();
  await p.getByRole("button", { name: /^Compare: Riverbend Transition House/ }).click();
  await p.getByRole("button", { name: "Compare selected" }).first().click();
  await p.getByRole("heading", { name: "Compare your options" }).waitFor();
  assert.match(await mainText(p), /Canyon Path Residence\s+Visitors\s+Allowed after 7 days[\s\S]*Riverbend Transition House\s+Visitors\s+Allowed after 14 days/);
  await p.getByRole("button", { name: "Back to results" }).first().click();
  await p.getByRole("button", { name: /^Save program: Canyon Path Residence/ }).click();
  await p.getByText("Saved Canyon Path Residence. It is in your saved programs.").waitFor();
  await applyVisitors(7);
  assert.ok((await titles(p)).includes("Canyon Path Residence"), "Canyon Path still qualifies at 7 days");

  // ---- Scene 3: the editor proposes 12 days with dated fictional support and submits ----
  async function professional(who) {
    const person = await profile();
    const page = person.page;
    await page.goto(`${web}/professional/sign-in`);
    await page.getByLabel("Organizational email").fill(state.people[who].email);
    await page.getByLabel("Password", { exact: true }).fill(state.people[who].password);
    await page.getByRole("button", { name: "Continue to authenticator" }).click();
    await page.getByLabel("Authenticator code").fill(await freshCode(who));
    await page.getByRole("button", { name: "Verify authenticator code" }).click();
    return page;
  }
  // One draft changes the overview wording and the visitor wait together, each with its own dated fictional support.
  async function proposeVisitors(page, days, version, from) {
    await page.getByRole("heading", { name: "Program workspace" }).waitFor();
    await page.getByRole("link", { name: "Listing responsibilities" }).first().click();
    await page.getByRole("link", { name: "Start a draft for Bullhead City, AZ" }).click();
    await page.getByRole("button", { name: `Start a draft from version ${version}` }).click();
    assert.equal(await page.getByLabel("Program overview").inputValue(), OVERVIEW[from], "the draft starts from the published overview");
    await page.getByLabel("Program overview").fill(OVERVIEW[days]);
    const visitors = page.locator("#waitVisitors-group");
    await visitors.getByLabel(/A confirmed number of days/).check();
    await visitors.getByLabel(/Days after arrival/).fill(String(days));
    await visitors.getByLabel("What supports it").selectOption({ label: "Provider confirmation" });
    await visitors.getByLabel("Describe the source").fill(SUPPORT);
    await visitors.getByLabel(/Date of the confirmation/).fill(phoenixDay());
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.getByText("Draft saved. Changed: Program overview, Waiting period for visitors.", { exact: false }).waitFor();
    assert.match(await page.locator("#change-waitVisitors").innerText(), new RegExp(`If confirmed and published: Visits are allowed after ${days} days`));
    const overviewSupport = page.locator("fieldset[id^=evidence-]").filter({ has: page.getByText("Support for: Program overview", { exact: true }) });
    await overviewSupport.getByLabel("What supports it").selectOption({ label: "Provider confirmation" });
    await overviewSupport.getByLabel("Describe the source").fill(OVERVIEW_SUPPORT);
    await overviewSupport.getByLabel(/Date of the confirmation/).fill(phoenixDay());
    await page.getByLabel("I confirm these changes are accurate and that I'm authorized to submit them for this program").check();
    await page.getByRole("button", { name: "Submit for review" }).click();
    await page.getByText(`Draft ${version + 1} submitted for review. Changed: Program overview, Waiting period for visitors.`, { exact: false }).waitFor();
  }
  // What a participant reads on Canyon Path's profile: the overview and the typed waits agree, outings stay at 7 days.
  async function assertProfile(page, days) {
    const text = await mainText(page);
    assert.ok(text.includes(OVERVIEW[days]), `the overview matches ${days} days`);
    assert.ok(!text.includes(OVERVIEW[days === 7 ? 12 : 7]), "no overview wording from the other value remains");
    assert.match(text, new RegExp(`Visits\\s+Visits (are )?allowed after ${days} days`));
    assert.match(text, /Personal outings\s+Off-site personal outings after 7 days/, "the separate outings policy is unchanged");
  }
  const editor = await professional("editor");
  await proposeVisitors(editor, 12, 2, 7);
  // Before publication C's 7-day search still shows Canyon Path.
  await applyVisitors(7);
  assert.ok((await titles(p)).includes("Canyon Path Residence"), "submitting publishes nothing");

  // ---- Scene 4: a different, designated reviewer approves; C reruns the search ----
  async function approve(page, version) {
    await page.getByRole("heading", { name: "Professional workspace" }).waitFor();
    await page.getByRole("link", { name: "Publication review" }).click();
    await page.getByRole("link", { name: `Canyon Path Residence · Bullhead City, AZ · draft ${version}` }).click();
    await page.getByRole("heading", { name: "Review listing changes" }).waitFor();
    const review = await mainText(page);
    assert.ok(review.includes(OVERVIEW[7]) && review.includes(OVERVIEW[12]), "the reviewer sees the previous and proposed overview");
    assert.match(review, /Covers Program overview, Waiting period for visitors/);
    const checks = page.locator("input[id^=check_]");
    assert.equal(await checks.count(), 6);
    for (const box of await checks.all()) await box.check();
    await page.getByRole("button", { name: "Approve publication" }).click();
    await page.getByText(`Version ${version} is published for Canyon Path Residence`, { exact: false }).waitFor();
  }
  const reviewer = await professional("reviewer");
  await approve(reviewer, 3);
  // If C's five-minute session lapsed, the ordinary sign-in brings them back; search itself is public.
  await applyVisitors(7);
  assert.ok(!(await titles(p)).includes("Canyon Path Residence"), "Canyon Path drops out at 7 days");
  await applyVisitors(12);
  assert.ok((await titles(p)).includes("Canyon Path Residence"), "and returns at 12");
  await p.goto(`${web}/participant`);
  if (!await p.getByRole("heading", { name: "My workspace" }).isVisible()) await participantSignIn(p);
  await p.locator("#saved-programs").locator("..").getByRole("link", { name: "Canyon Path Residence" }).click();
  await p.getByText("Visits are allowed after 12 days").waitFor();
  await assertProfile(p, 12);

  // ---- Clean stop, restart on the same folder, smoke check ----
  await stop(first);
  assert.match(first.out, /Stopping \(stop typed\)[\s\S]*Stopped\. The rehearsal data is kept/);
  assert.equal(existsSync(paths.runtime), false);
  assert.equal(existsSync(paths.lock), false);
  const second = launch(dir, ports);
  runs.push(second);
  await ready(second, dir);
  assert.match(second.out, /Opening the existing rehearsal[\s\S]*nothing is reset/);
  assert.doesNotMatch(second.out, /Creating a new rehearsal|Created the fictional baseline|Preparing/);
  const smoke = spawnSync(`npm run --silent demo:smoke -- --data "${dir}"`, { cwd: PROJECT_ROOT, shell: true, encoding: "utf8" });
  assert.equal(smoke.status, 0, smoke.stdout + smoke.stderr);
  assert.match(smoke.stdout, /All 12 checks passed\./);

  // What survived: the DOC grant and the COIII's session (both within their limits), C's own password, the saved
  // program and the published 12 days.
  await s.goto(`${doc}/staff/queue/${SAGUARO}`);
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();
  const again = await profile({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  await participantSignIn(again.page);
  assert.match(await again.page.locator("#saved-programs").locator("..").innerText(), /1 saved program[\s\S]*Canyon Path Residence/);

  // Repeating the demonstration without a reset: the editor proposes 7 days again and the reviewer publishes it.
  const editor2 = await professional("editor");
  await proposeVisitors(editor2, 7, 3, 12);
  const reviewer2 = await professional("reviewer");
  await approve(reviewer2, 4);
  const q = again.page;
  await q.getByRole("link", { name: "Find housing" }).first().click();
  await q.getByLabel("Destination city or ZIP code").fill("86442");
  await q.getByLabel("Within").selectOption("25");
  await q.getByRole("button", { name: "Find housing" }).click();
  await q.locator("#wait-policy").click();
  await q.locator("#waitVisitors").fill("7");
  await q.getByRole("button", { name: "Apply filters" }).click();
  assert.ok((await titles(q)).includes("Canyon Path Residence"), "back at 7 days, ready for another 7-to-12 run");
  await q.goto(`${web}/participant`);
  await q.locator("#saved-programs").locator("..").getByRole("link", { name: "Canyon Path Residence" }).click();
  await assertProfile(q, 7);
  await stop(second);

  // Nothing secret reached the terminal output, the application log or a requested URL.
  const log = readFileSync(paths.log, "utf8");
  const secrets = [state.mfaKey, state.presenterKey, state.workstationSecret, state.adminPassword, activation, activation.replaceAll("-", ""), C_PASSWORD, encodeURIComponent(C_PASSWORD),
    ...Object.values(state.people).flatMap((person) => [person.password, encodeURIComponent(person.password ?? ""), person.setupKey, ...(person.recoveryCodes ?? [])]).filter(Boolean)];
  for (const secret of secrets) {
    for (const [where, text] of [["first run output", first.out + first.err], ["second run output", second.out + second.err], ["application log", log]]) {
      assert.equal(text.includes(secret), false, `a secret appeared in the ${where}`);
    }
  }
  for (const url of urls) {
    for (const secret of [...secrets, C_DOC]) assert.equal(url.includes(secret), false, url);
  }
});
