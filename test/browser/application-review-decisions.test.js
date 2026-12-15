// DOC review decisions on applications, and the participant's correction, in a real browser (Chrome through playwright-core):
// the hosted web and DOC addresses (production cookie rules) served in-process on 127.0.0.1 from one disposable fictional
// PGlite database (see test/application-review-fixture.js for the labeled fixtures: the first submission is made through the
// real routes and the application review authority through the supervisor's coverage page). The Saguaro COIII works in the
// presenter-authorized DOC browser at desktop width by keyboard; fictional Participant A works at tablet size. Nothing
// connects to a hosted service and nothing is sent to anyone.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { PROJECT_ROOT } from "../../src/config.js";
import { A, CITY, REASON, SAGUARO, authorizeApplicationReview, queuedApplication, scene } from "../application-review-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");

it("browser: the COIII returns an application by keyboard, Participant A corrects and freshly approves it at tablet size, and the second review approves it for delivery without delivering it", async (t) => {
  await mkdir(SHOTS, { recursive: true });
  const s = await scene(t);
  await queuedApplication(s);
  await authorizeApplicationReview(s, s.officerId);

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
    text: document.activeElement?.textContent?.trim().replace(/\s+/g, " ").slice(0, 160), outline: getComputedStyle(document.activeElement).outlineStyle }));
  async function tabTo(page, match, limit = 120) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (match(now)) return now;
    }
    throw new Error("Focus never reached the expected element.");
  }
  const enter = (page) => Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);

  // ---- The Saguaro COIII: authorize this browser, sign in, open the application review by keyboard.
  const c = staff;
  await c.goto(s.doc.base + "/workstation");
  await c.getByLabel("DOC workstation setup secret").first().fill(s.doc.secret);
  await c.getByRole("button", { name: "Authorize this browser" }).click();
  await c.getByRole("link", { name: "Facility staff sign-in" }).click();
  await c.getByLabel("Organizational email").fill(s.officer.email);
  await c.getByLabel("Password", { exact: true }).fill(s.officer.password);
  await c.getByRole("button", { name: "Sign in" }).click();
  await c.getByRole("heading", { name: "Facility work queue" }).waitFor();
  const queueText = await c.locator("main").innerText();
  assert.match(queueText, /You hold application review authority here\./);
  assert.match(queueText, /Applications awaiting DOC review[\s\S]*Fictional Participant A · DOC 000417A[\s\S]*Awaiting DOC review/);
  assert.ok(!queueText.includes("Kingman"), "the queue never shows an answer");
  const link = await tabTo(c, (f) => f.tag === "A" && f.text === "Open application review for Fictional Participant A");
  assert.notEqual(link.outline, "none");
  await enter(c);
  assert.equal(await c.getByRole("heading", { level: 1 }).innerText(), "Review a participant application");
  const reviewText = await c.locator("main").innerText();
  assert.match(reviewText, /Canyon Path Residence[\s\S]*Application form version 1[\s\S]*None\. This application includes no documents\./);
  assert.ok(reviewText.includes(CITY.split(" ")[0]) && reviewText.includes("Within a month"), "the exact answers are shown");
  assert.equal(await c.locator("main input[type='text']").count(), 0, "answers can't be edited here");
  await c.screenshot({ path: path.join(SHOTS, "application-review-desktop.png"), fullPage: true });
  assert.equal(await noOverflow(c), true);
  assert.equal(await s.db.sensitiveAccessEvent.count({ where: { recordType: "APPLICATION_REVIEW_ITEM" } }), 1, "opening was logged");

  // Decision form by keyboard: outcome, reason, confirmation, record.
  await tabTo(c, (f) => f.id === "outcome");
  await c.keyboard.press("ArrowDown");
  assert.equal(await c.locator("#outcome").inputValue(), "approve", "Approve for delivery is the first option");
  await c.locator("#outcome").selectOption("return");
  await tabTo(c, (f) => f.id === "reason");
  await c.keyboard.type(REASON);
  await tabTo(c, (f) => f.id === "confirm");
  await c.keyboard.press("Space");
  const record = await tabTo(c, (f) => f.tag === "BUTTON" && f.text === "Record review decision");
  assert.notEqual(record.outline, "none");
  await enter(c);
  await c.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.match(await c.locator("#queue-status").innerText(), /^Decision recorded for Fictional Participant A's application: Returned for correction, at .* Nothing has been sent to the program\.$/);
  assert.equal((await focused(c)).id, "queue-status", "the outcome is focused");
  assert.match(await c.locator("main").innerText(), /Recently decided applications[\s\S]*Returned for correction/);
  await c.screenshot({ path: path.join(SHOTS, "application-review-decided-desktop.png"), fullPage: true });

  // ---- Participant A: sees the return and the reason, starts a correction, edits, confirms and approves again.
  const p = tablet;
  await p.goto(`${s.main.base}/participant/sign-in/${A.facility}`);
  await p.locator("#doc-number").fill(A.doc);
  await p.locator("#participant-password").fill(s.passwords[A.id]);
  await Promise.all([p.waitForURL("**/participant"), p.getByRole("button", { name: "Sign in" }).click()]);
  const section = await p.locator("section.applications").innerText();
  assert.match(section, /Canyon Path Residence[\s\S]*Returned for correction[\s\S]*Reason: Fictional reason/);
  assert.ok(!section.includes("Fictional Application Review Officer"), "the reviewer isn't named");
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "application-returned-workspace-tablet.png"), fullPage: true });
  await Promise.all([p.waitForURL(/\/review$/), p.getByRole("link", { name: /^Open application to correct it/ }).click()]);
  assert.equal(await p.getByRole("heading", { level: 1 }).innerText(), "Returned for correction");
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Start a correction");
  await Promise.all([p.waitForLoadState(), p.keyboard.press("Enter")]);
  await p.getByRole("heading", { name: "This is a correction" }).waitFor();
  assert.equal(await s.db.participantApplicationDraft.count({ where: { correctsDraftId: { not: null } } }), 1);
  const answer = p.locator('input[type="text"]').first();
  assert.equal(await answer.inputValue(), CITY, "the earlier answer is copied");
  await answer.fill("Kingman, working at a fictional bakery");
  await Promise.all([p.waitForLoadState(), p.getByRole("button", { name: "Save draft" }).click()]);
  await Promise.all([p.waitForURL(/\/information$/), p.getByRole("link", { name: "Review your information" }).click()]);
  await p.locator("#information-confirm").check();
  await Promise.all([p.waitForLoadState(), p.getByRole("button", { name: "Save your information" }).click()]);
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: "Review application" }).first().click()]);
  assert.match(await p.locator("main").innerText(), /Earlier versions[\s\S]*Returned for correction/);
  await p.locator("#confirm").check();
  await Promise.all([p.waitForNavigation(), p.getByRole("button", { name: "Approve this version" }).click()]);
  assert.equal(await p.locator("#application-status").innerText(), "Approved — awaiting staff submission. Nothing has been sent yet.");
  assert.equal(await s.db.participantApplicationConsent.count(), 2, "a fresh approval, not the spent one");
  await p.screenshot({ path: path.join(SHOTS, "application-correction-approved-tablet.png"), fullPage: true });

  // ---- The COIII submits the corrected version; the second review approves it for delivery.
  await c.goto(`${s.doc.base}/staff/queue/${SAGUARO}`);
  await c.getByRole("link", { name: /^Open application submission step/ }).first().click();
  await Promise.all([c.waitForLoadState(), c.getByRole("button", { name: "Submit for DOC review" }).click()]);
  await c.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.match(await c.locator("main").innerText(), /Awaiting DOC review Unassigned · Corrected version/);
  await Promise.all([c.waitForURL(/\/application-reviews\//), c.getByRole("link", { name: /^Open application review/ }).first().click()]);
  const second = await c.locator("main").innerText();
  assert.match(second, /This is a corrected version\. The earlier version was returned for correction on .* Reason given: Fictional reason/);
  assert.ok(second.includes("working at a fictional bakery") && !second.includes(CITY), "the corrected answer is what is reviewed");
  await c.locator("#outcome").selectOption("approve");
  await c.locator("#reason").fill("Fictional reason: the corrected answer is complete.");
  await c.locator("#confirm").check();
  await Promise.all([c.waitForLoadState(), c.getByRole("button", { name: "Record review decision" }).click()]);
  assert.match(await c.locator("#queue-status").innerText(), /: Approved for delivery, at .* It was delivered to the program's inbox at .* The program has not acknowledged it yet\.$/i);
  assert.equal(await s.db.applicationReviewDecision.count(), 2);

  // ---- Participant A: approved in DOC review, then delivered (a separate step) and awaiting the program's acknowledgment.
  await p.goto(`${s.main.base}/participant`);
  const finalSection = await p.locator("section.applications").innerText();
  assert.match(finalSection, /Delivered · Awaiting the program's acknowledgment[\s\S]*Delivered to the program on /);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "application-review-approved-workspace-tablet.png"), fullPage: true });
  await Promise.all([p.waitForNavigation(), p.getByRole("link", { name: /View application/ }).first().click()]);
  const finalPage = await p.locator("main").innerText();
  assert.match(finalPage, /Approved in DOC review[\s\S]*Approval for delivery is not delivery/);
  assert.match(finalPage, /Earlier versions[\s\S]*Returned for correction/);
  assert.equal(await p.getByRole("button", { name: "Make changes" }).count(), 0);
  assert.equal(await s.db.facility.count({ where: { id: SAGUARO } }), 1);

  assert.deepEqual(errors, [], "no page errors");
  assert.ok(!urls.some((url) => url.includes("Kingman") || url.includes("Within")), "answers never appear in an address");
});
