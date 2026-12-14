// Participant approval and COIII submission of an application into DOC review in a real browser (Chrome through
// playwright-core): the hosted web and DOC addresses (production cookie rules) served in-process on 127.0.0.1 from one
// disposable fictional PGlite database (see test/application-drafts-fixture.js for the labeled fixtures). Fictional
// Participant A works in a tablet-sized browser on the web address (fields are filled directly; the approval controls
// are reached by keyboard); the Saguaro COIII works in the presenter-authorized DOC browser at desktop width by
// keyboard. Nothing connects to a hosted service and nothing is sent to anyone.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { address, facilityKey } from "../enrollment-fixture.js";
import { hostedSurface } from "../hosted-fixture.js";
import { questionsOf } from "../application-forms-fixture.js";
import { A, CANYON, applicationScene } from "../application-drafts-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const CITY = "Kingman (fictional)";

it("browser: Participant A completes, approves, changes and re-approves an application at tablet size, and the Saguaro COIII submits it for DOC review by keyboard", async (t) => {
  await mkdir(SHOTS, { recursive: true });
  const s = await applicationScene(t);
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.apply.b"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Browser Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.apply.b"), facilityKey("COIII", "saguaro"), "Fictional Browser Officer");
  await s.w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, s.w, "doc");
  const [textQ, choiceQ] = await questionsOf(s.w, s.v1.id);

  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => browser.close());
  const open = async (options) => (await browser.newContext(options)).newPage();
  const tablet = await open({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  const staff = await open({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  const urls = [];
  for (const page of [tablet, staff]) {
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => urls.push(request.url()));
  }
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (page) => page.evaluate(() => ({ id: document.activeElement?.id, tag: document.activeElement?.tagName,
    text: document.activeElement?.textContent?.trim().replace(/\s+/g, " ").slice(0, 160), className: document.activeElement?.className,
    outline: getComputedStyle(document.activeElement).outlineStyle }));
  async function tabTo(page, match, limit = 80) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (match(now)) return now;
    }
    throw new Error("Focus never reached the expected element.");
  }
  const enter = (page) => Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);

  // ---- Participant A: sign in, start, answer, confirm information, save.
  const p = tablet;
  await p.goto(`${s.main.base}/participant/sign-in/${A.facility}`);
  await p.locator("#doc-number").fill(A.doc);
  await p.locator("#participant-password").fill(s.passwords[A.id]);
  await Promise.all([p.waitForURL("**/participant"), p.getByRole("button", { name: "Sign in" }).click()]);
  await p.goto(`${s.main.base}/programs/${CANYON}`);
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: /^Start application\s*:\s*Canyon Path Residence$/ }).click()]);
  await Promise.all([p.waitForNavigation(), p.getByRole("button", { name: /^Start application/ }).click()]);
  assert.equal(await p.getByRole("heading", { level: 1 }).innerText(), "Your application");
  await p.locator(`#q-${textQ.id}`).fill(CITY);
  await p.locator(`input[name="q_${choiceQ.id}"][value="Within a month"]`).check();
  await Promise.all([p.waitForNavigation(), p.getByRole("button", { name: "Save draft" }).click()]);
  assert.equal(await p.locator("#application-status").innerText(), "Application draft saved. Only you can see it. It has not been sent.");
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: "Review your information" }).click()]);
  await p.locator("#information-confirm").check();
  await Promise.all([p.waitForNavigation(), p.getByRole("button", { name: "Save your information" }).click()]);

  // ---- Review: the exact version, what's missing (nothing), and the approval; the box is required.
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: "Review application" }).first().click()]);
  assert.equal(await p.getByRole("heading", { level: 1 }).innerText(), "Review your application");
  const reviewText = await p.locator("main").innerText();
  for (const expected of ["Canyon Path Residence", "Application form version 1", "Nothing is missing. You can approve this version below.", CITY, "Within a month",
    "Approval locks this exact version. It does not send the application."]) assert.ok(reviewText.includes(expected), expected);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "application-consent-review-tablet.png"), fullPage: true });
  const approve = await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Approve this version");
  assert.notEqual(approve.outline, "none", "the focused button shows a focus indicator");
  await enter(p);
  assert.match((await focused(p)).className, /error-summary/, "focus moves to the error summary");
  await tabTo(p, (f) => f.tag === "A" && /Check the box to confirm/.test(f.text));
  await p.keyboard.press("Enter");
  assert.equal((await focused(p)).id, "confirm");
  await p.keyboard.press("Space");
  assert.equal(await p.locator("#confirm").isChecked(), true);
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Approve this version");
  await enter(p);

  // ---- Approved: locked, with the original deadline; announced and focused.
  const status = p.locator("#application-status");
  assert.equal(await status.innerText(), "Approved — awaiting staff submission. Nothing has been sent yet.");
  assert.equal(await status.getAttribute("role"), "status");
  assert.equal((await focused(p)).id, "application-status");
  assert.match(await p.locator(".question-status").innerText(), /Approved — awaiting staff submission[\s\S]*Staff must enter it into DOC review by: Dec 6, 2026/);
  assert.equal(await p.locator('input[type="text"]').count(), 0, "the approved answers are not editable");
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "application-consent-approved-tablet.png"), fullPage: true });

  // ---- Make changes by keyboard: the approval is withdrawn and the answers are editable again; then approve again.
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Make changes");
  await enter(p);
  assert.equal(await p.locator("#application-status").innerText(), "Your approval was withdrawn. Nothing was sent. Edit your application, then review and approve it again.");
  assert.equal(await p.locator(`#q-${textQ.id}`).inputValue(), CITY);
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: "Review application" }).first().click()]);
  await p.locator("#confirm").check();
  await Promise.all([p.waitForNavigation(), p.getByRole("button", { name: "Approve this version" }).click()]);
  assert.equal(await p.locator("#application-status").innerText(), "Approved — awaiting staff submission. Nothing has been sent yet.");
  assert.deepEqual((await s.db.participantApplicationConsent.findMany({ orderBy: { approvedAt: "asc" } })).map((c) => c.status), ["REVOKED", "APPROVED"]);

  // ---- The Saguaro COIII (offscreen setup, then keyboard): open the submission step and submit.
  const c = staff;
  await c.goto(doc.base + "/workstation");
  await c.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await c.getByRole("button", { name: "Authorize this browser" }).click();
  await c.getByRole("link", { name: "Facility staff sign-in" }).click();
  await c.getByLabel("Organizational email").fill(officer.email);
  await c.getByLabel("Password", { exact: true }).fill(officer.password);
  await c.getByRole("button", { name: "Sign in" }).click();
  await c.getByRole("heading", { name: "Facility work queue" }).waitFor();
  const queueText = await c.locator("main").innerText();
  assert.match(queueText, /Applications approved by participants[\s\S]*Fictional Participant A · DOC 000417A[\s\S]*Approved · Not submitted[\s\S]*Submit by/);
  assert.ok(!queueText.includes("Kingman"), "the queue never shows an answer");
  const openStep = await tabTo(c, (f) => f.tag === "A" && f.text === "Open application submission step for Fictional Participant A");
  assert.notEqual(openStep.outline, "none");
  await enter(c);
  assert.equal(await c.getByRole("heading", { level: 1 }).innerText(), "Submit an application for DOC review");
  const stepText = await c.locator("main").innerText();
  assert.match(stepText, /Canyon Path Residence[\s\S]*Version 1[\s\S]*None included/);
  assert.ok(!stepText.includes("Kingman") && !stepText.includes("Within a month"), "the submitting COIII does not see the answers");
  await c.screenshot({ path: path.join(SHOTS, "application-consent-submission-step-desktop.png"), fullPage: true });
  const button = await tabTo(c, (f) => f.tag === "BUTTON" && f.text === "Submit for DOC review");
  assert.notEqual(button.outline, "none");
  await enter(c);
  await c.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.match(await c.locator("#queue-status").innerText(), /^Submitted Fictional Participant A's application for DOC review at .* Nothing has been sent to the program\.$/);
  assert.equal((await focused(c)).id, "queue-status", "the outcome is focused");
  assert.match(await c.locator("main").innerText(), /Applications awaiting DOC review[\s\S]*Fictional Participant A · DOC 000417A[\s\S]*Awaiting DOC review[\s\S]*Due/);
  assert.equal(await noOverflow(c), true);
  await c.screenshot({ path: path.join(SHOTS, "application-consent-queue-desktop.png"), fullPage: true });

  // ---- Participant A sees Awaiting DOC review in the workspace and on the review page.
  await p.goto(`${s.main.base}/participant`);
  const section = await p.locator("main").innerText();
  assert.match(section, /My applications[\s\S]*Canyon Path Residence[\s\S]*Awaiting DOC review/);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "application-consent-workspace-tablet.png"), fullPage: true });
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: /View application/ }).first().click()]);
  assert.equal(await p.getByRole("heading", { level: 1 }).innerText(), "Application awaiting DOC review");
  assert.equal(await p.getByRole("button", { name: "Make changes" }).count(), 0);

  assert.deepEqual(errors, [], "no page errors");
  assert.ok(!urls.some((url) => url.includes("Kingman") || url.includes("Within")), "answers never appear in an address");
  assert.equal(await s.db.applicationReviewItem.count(), 1);
});
