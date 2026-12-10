// Participant consent and COIII submission into DOC review in a real browser (Chrome through playwright-core): the
// hosted web and DOC addresses (hosted fictional demonstration profile, production cookie rules) served in-process on
// 127.0.0.1 from one disposable fictional PGlite database, as in the H6 browser check. Fictional Participant A works in
// a tablet-sized browser on the web address; the Saguaro COIII works in the presenter-authorized DOC browser at desktop
// width. Both use the keyboard only. Participant A's password is a labeled test fixture. Nothing connects to a hosted
// service and nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { hashParticipantPassword } from "../../src/auth/secrets.js";
import { address, facilityKey, web } from "../enrollment-fixture.js";
import { hostedSurface } from "../hosted-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const SAGUARO = ids.facilities.saguaro;
const CANYON = ids.programLocations.canyon;
const A = ids.accounts.participantA;
const QUESTION = "Can I keep an evening job while living at the program? (fictional)";

it("browser: Participant A approves a question by keyboard at tablet size, makes changes and approves again, and the Saguaro COIII submits it for DOC review by keyboard", async (t) => {
  await mkdir(SHOTS, { recursive: true });
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.consent.b"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Browser Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.consent.b"), facilityKey("COIII", "saguaro"), "Fictional Browser Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc");
  const main = await hostedSurface(t, w, "web");
  const password = `fictional passphrase ${randomBytes(9).toString("hex")}`;
  await w.db.participantCredential.create({ data: { accountId: A, passwordHash: await hashParticipantPassword(password) } });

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
  async function tabTo(page, match, limit = 60) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (match(now)) return now;
    }
    throw new Error("Focus never reached the expected element.");
  }
  const enter = (page) => Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);

  // ---- Participant A: sign in, ask, save (keyboard after sign-in).
  const p = tablet;
  await p.goto(`${main.base}/participant/sign-in/${SAGUARO}`);
  await p.locator("#doc-number").fill("000417A");
  await p.locator("#participant-password").fill(password);
  await Promise.all([p.waitForURL("**/participant"), p.getByRole("button", { name: "Sign in" }).click()]);
  await p.goto(`${main.base}/programs/${CANYON}`);
  await p.getByRole("link", { name: /^Ask a question\s*:\s*Canyon Path Residence$/ }).focus();
  await enter(p);
  await p.locator(".question-page__back a").focus();
  await tabTo(p, (f) => f.id === "topic");
  for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowDown");
  assert.equal(await p.locator("#topic").inputValue(), "EMPLOYMENT");
  await tabTo(p, (f) => f.id === "question");
  await p.keyboard.type(QUESTION);
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Save draft");
  await enter(p);
  assert.equal(await p.locator("#question-status").innerText(), "Draft saved. Only you can see it. It has not been sent.");

  // Final review: the box is required; the error summary takes focus and its link leads to the box.
  const review = await tabTo(p, (f) => f.tag === "A" && f.text === "Review and approve");
  assert.notEqual(review.outline, "none", "the focused link shows a focus indicator");
  await enter(p);
  assert.equal(await p.getByRole("heading", { level: 1 }).innerText(), "Review before you approve");
  const reviewText = await p.locator("main").innerText();
  for (const expected of ["Canyon Path Residence", "Canyon Path · Bullhead City, AZ", "Employment rules", QUESTION, "Approval does not send your question."]) assert.ok(reviewText.includes(expected), expected);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "consent-review-tablet.png"), fullPage: true });
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Approve this version");
  await enter(p);
  assert.match((await focused(p)).className, /error-summary/, "focus moves to the error summary");
  await tabTo(p, (f) => f.tag === "A" && /Check the box to confirm/.test(f.text));
  await p.keyboard.press("Enter");
  assert.equal((await focused(p)).id, "confirm");
  await p.keyboard.press("Space");
  assert.equal(await p.locator("#confirm").isChecked(), true);
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Approve this version");
  await enter(p);

  // Approved: locked, with the original deadline; the outcome is announced and focused.
  const status = p.locator("#question-status");
  assert.equal(await status.innerText(), "Approved — awaiting staff submission. Nothing has been sent yet.");
  assert.equal(await status.getAttribute("role"), "status");
  assert.equal((await focused(p)).id, "question-status");
  assert.match(await p.locator(".question-status").innerText(), /Approved — awaiting staff submission[\s\S]*Staff must submit it for DOC review by: Dec 6, 2026/);
  assert.equal(await p.locator("textarea#question").count(), 0, "the approved text is not editable");
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "consent-approved-tablet.png"), fullPage: true });

  // Make changes by keyboard: the approval is withdrawn and the same text is editable; then approve again.
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Make changes");
  await enter(p);
  assert.equal(await p.locator("#question-status").innerText(), "Your approval was withdrawn. Nothing was sent. Edit your question, then review and approve it again.");
  assert.equal(await p.locator("#question").inputValue(), QUESTION);
  await tabTo(p, (f) => f.tag === "A" && f.text === "Review and approve");
  await enter(p);
  await tabTo(p, (f) => f.id === "confirm");
  await p.keyboard.press("Space");
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Approve this version");
  await enter(p);
  assert.equal(await p.locator("#question-status").innerText(), "Approved — awaiting staff submission. Nothing has been sent yet.");
  const consents = await w.db.participantInquiryConsent.findMany({ orderBy: { approvedAt: "asc" } });
  assert.deepEqual(consents.map((c) => c.status), ["REVOKED", "APPROVED"]);

  // ---- The Saguaro COIII (offscreen setup, then keyboard): open the submission step and submit.
  const s = staff;
  await s.goto(doc.base + "/workstation");
  await s.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await s.getByRole("button", { name: "Authorize this browser" }).click();
  await s.getByRole("link", { name: "Facility staff sign-in" }).click();
  await s.getByLabel("Organizational email").fill(officer.email);
  await s.getByLabel("Password", { exact: true }).fill(officer.password);
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();
  const queueText = await s.locator("main").innerText();
  assert.match(queueText, /Fictional Participant A · DOC 000417A[\s\S]*Approved · Not submitted[\s\S]*Submit by/);
  assert.ok(!queueText.includes("evening job"), "the queue never shows the question text");
  const openStep = await tabTo(s, (f) => f.tag === "A" && f.text === "Open submission step for Fictional Participant A");
  assert.notEqual(openStep.outline, "none");
  await enter(s);
  assert.equal(await s.getByRole("heading", { level: 1 }).innerText(), "Submit a question for DOC review");
  const stepText = await s.locator("main").innerText();
  assert.match(stepText, /Canyon Path Residence[\s\S]*Employment rules/);
  assert.ok(!stepText.includes("evening job"), "the submitting COIII does not see the question text");
  await s.screenshot({ path: path.join(SHOTS, "consent-submission-step-desktop.png"), fullPage: true });
  const button = await tabTo(s, (f) => f.tag === "BUTTON" && f.text === "Submit for DOC review");
  assert.notEqual(button.outline, "none");
  await enter(s);
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.match(await s.locator("#queue-status").innerText(), /^Submitted Fictional Participant A's question for DOC review at .* Nothing has been sent to the program\.$/);
  assert.equal((await focused(s)).id, "queue-status", "the outcome is focused");
  assert.match(await s.locator("main").innerText(), /Questions awaiting DOC review[\s\S]*Fictional Participant A · DOC 000417A[\s\S]*Awaiting DOC review[\s\S]*Due/);
  assert.equal(await noOverflow(s), true);
  await s.screenshot({ path: path.join(SHOTS, "consent-queue-desktop.png"), fullPage: true });

  // ---- Participant A sees Awaiting DOC review in the workspace.
  await p.goto(`${main.base}/participant`);
  const section = await p.locator("section.questions").innerText();
  assert.match(section, /Canyon Path Residence · Employment rules[\s\S]*Awaiting DOC review[\s\S]*Entered into DOC review .* It has not been sent to the program\./);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "consent-workspace-tablet.png"), fullPage: true });

  assert.deepEqual(errors, [], "no page errors");
  assert.ok(!urls.some((url) => url.includes("evening")), "the question text never appears in an address");
  assert.equal(await w.db.inquiryReviewItem.count(), 1);
});
