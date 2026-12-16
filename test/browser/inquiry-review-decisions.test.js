// DOC review decisions in a real browser (Chrome through playwright-core): the hosted web and DOC addresses (hosted
// fictional demonstration profile, production cookie rules) served in-process on 127.0.0.1 from one disposable
// fictional PGlite database. Offscreen setup (labeled): Participant A approves a question and the Saguaro COIII submits
// it through plain HTTP requests (the keyboard journey for those steps is test/browser/inquiry-submissions.test.js).
// Then, by keyboard only, in the presenter-authorized DOC browser at desktop width: the Saguaro supervisor gives the
// COIII question review authority, and the COIII opens the review, meets the error summary, and returns the question
// for correction with a reason. Fictional Participant A then reads the outcome and the reason in a tablet-sized browser.
// Participant A's password is a labeled test fixture. Nothing connects to a hosted service and nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { actionToken } from "../../src/auth/browser-tokens.js";
import { hashParticipantPassword } from "../../src/auth/secrets.js";
import { address, facilityKey, web } from "../enrollment-fixture.js";
import { browser as httpBrowser, hostedSurface } from "../hosted-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const SAGUARO = ids.facilities.saguaro;
const CANYON = ids.programLocations.canyon;
const A = ids.accounts.participantA;
const QUESTION = "Can I keep an evening job while living at the program? (fictional review walkthrough)";
const REASON = "Please add which evening hours you work, so the program can answer. (fictional)";
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fieldIn = (html, action, name = "csrf") =>
  new RegExp(`<form[^>]*action="${escapeRe(action)}[^"]*"[^>]*>[\\s\\S]*?name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? null;

it("browser: by keyboard, a supervisor grants question review, the COIII returns a question for correction with a reason, and Participant A reads the outcome at tablet size", async (t) => {
  await mkdir(SHOTS, { recursive: true });
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.review.b"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Browser Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.review.b"), facilityKey("COIII", "saguaro"), "Fictional Browser Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc");
  const main = await hostedSurface(t, w, "web");
  const password = `fictional passphrase ${randomBytes(9).toString("hex")}`;
  await w.db.participantCredential.create({ data: { accountId: A, passwordHash: await hashParticipantPassword(password) } });

  // ---- Offscreen setup (labeled; plain HTTP): Participant A saves and approves; the COIII submits it into DOC review.
  const hp = httpBrowser(main.base);
  const signIn = await hp.get(`/participant/sign-in/${SAGUARO}`);
  assert.equal((await hp.post(`/participant/sign-in/${SAGUARO}`, { csrf: csrfOf(signIn.html), docNumber: "000417A", password })).status, 303);
  const start = `/participant/questions/new/${CANYON}`;
  const form = await hp.get(start);
  assert.equal((await hp.post(start, { csrf: fieldIn(form.html, start), topic: "EMPLOYMENT", question: QUESTION })).status, 200);
  const draft = await w.db.participantInquiryDraft.findFirst({ where: { accountId: A } });
  const reviewAction = `/participant/questions/${draft.id}/review`;
  const finalReview = await hp.get(reviewAction);
  assert.equal((await hp.post(reviewAction, { csrf: fieldIn(finalReview.html, reviewAction), revision: fieldIn(finalReview.html, reviewAction, "revision"), confirm: "yes" })).status, 200);
  const consent = await w.db.participantInquiryConsent.findFirst({ where: { draftId: draft.id } });
  const hs = httpBrowser(doc.base);
  assert.equal((await hs.post("/workstation/authorize", { secret: doc.secret })).status, 303);
  const staffSignIn = await hs.get("/professional/sign-in");
  assert.equal((await hs.post("/professional/sign-in", { csrf: csrfOf(staffSignIn.html), email: officer.email, password: officer.password })).status, 303);
  assert.equal((await hs.post(`/staff/queue/${SAGUARO}/questions/${consent.id}/submit`, { csrf: actionToken(`staff-submit-question-${consent.id}`, hs.cookie("__Host-steadroute-doc-professional")) })).status, 200);
  const item = await w.db.inquiryReviewItem.findFirst();

  const chrome = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => chrome.close());
  const open = async (options) => (await chrome.newContext(options)).newPage();
  const staff = await open({ viewport: { width: 1280, height: 900 } });
  const tablet = await open({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  const errors = [];
  const urls = [];
  for (const page of [staff, tablet]) {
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

  // ---- DOC browser: workstation authorization and sign-in (offscreen setup), then keyboard.
  const s = staff;
  await s.goto(doc.base + "/workstation");
  await s.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await s.getByRole("button", { name: "Authorize this browser" }).click();
  await s.getByRole("link", { name: "Facility staff sign-in" }).click();
  await s.getByLabel("Organizational email").fill(supervisor.email);
  await s.getByLabel("Password", { exact: true }).fill(supervisor.password);
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.goto(`${doc.base}/staff/coverage/${SAGUARO}`);
  await s.getByRole("heading", { name: "Facility coverage and authorizations" }).waitFor();

  // The supervisor authorizes question review by keyboard.
  const summary = await tabTo(s, (f) => f.tag === "SUMMARY" && f.text === "Authorize question review for Fictional Browser Officer");
  assert.notEqual(summary.outline, "none", "the focused disclosure shows a focus indicator");
  await s.keyboard.press("Enter");
  await tabTo(s, (f) => f.tag === "INPUT" && /^authorize-review-reason-/.test(f.id));
  await s.keyboard.type("Fictional: designated facility question reviewer.");
  await tabTo(s, (f) => f.tag === "BUTTON" && f.text === "Authorize question review");
  await enter(s);
  assert.match(await s.locator(".notice[role=status]").first().innerText(), /^Fictional Browser Officer can now review participant questions in DOC review at this facility\./);
  assert.match(await s.locator("main").innerText(), /Recent question review authorizations[\s\S]*Fictional Browser Officer · Authorized/);
  await s.screenshot({ path: path.join(SHOTS, "review-authority-desktop.png"), fullPage: true });
  await tabTo(s, (f) => f.tag === "BUTTON" && f.text === "Sign out");
  await enter(s);

  // The COIII signs in (offscreen) and opens the review by keyboard.
  await s.goto(doc.base + "/professional/sign-in");
  await s.getByLabel("Organizational email").fill(officer.email);
  await s.getByLabel("Password", { exact: true }).fill(officer.password);
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();
  const queueText = await s.locator("main").innerText();
  assert.match(queueText, /Questions awaiting DOC review[\s\S]*You hold question review authority here\.[\s\S]*Fictional Participant A · DOC 000417A[\s\S]*Awaiting DOC review/);
  assert.ok(!queueText.includes("evening job"), "the queue never shows the question text");
  const openReview = await tabTo(s, (f) => f.tag === "A" && f.text === "Open review for Fictional Participant A");
  assert.notEqual(openReview.outline, "none");
  await enter(s);
  assert.equal(await s.getByRole("heading", { level: 1 }).innerText(), "Review a participant question");
  const pageText = await s.locator("main").innerText();
  for (const expected of [QUESTION, "Employment rules", "Canyon Path Residence", "Facility policy: Assisted review permitted.", "Opening it was logged."]) assert.ok(pageText.includes(expected), expected);
  assert.equal(await w.db.sensitiveAccessEvent.count(), 1, "the opening was logged");
  assert.equal(await noOverflow(s), true);
  await s.screenshot({ path: path.join(SHOTS, "review-page-desktop.png"), fullPage: true });

  // Choose Return for correction, then try to record without a reason or confirmation: the error summary takes focus.
  await tabTo(s, (f) => f.id === "outcome");
  await s.keyboard.press("ArrowDown");
  await s.keyboard.press("ArrowDown");
  assert.equal(await s.locator("#outcome").inputValue(), "return");
  await tabTo(s, (f) => f.tag === "BUTTON" && f.text === "Record review decision");
  await enter(s);
  assert.match((await focused(s)).className, /error-summary/, "focus moves to the error summary");
  assert.equal(await s.locator("#outcome").inputValue(), "return", "the chosen outcome is kept");
  assert.equal(await w.db.inquiryReviewDecision.count(), 0);
  await tabTo(s, (f) => f.tag === "A" && /^Enter a reason/.test(f.text));
  await s.keyboard.press("Enter");
  assert.equal((await focused(s)).id, "reason");
  await s.keyboard.type(REASON);
  await tabTo(s, (f) => f.id === "confirm");
  await s.keyboard.press("Space");
  assert.equal(await s.locator("#confirm").isChecked(), true);
  const record = await tabTo(s, (f) => f.tag === "BUTTON" && f.text === "Record review decision");
  assert.notEqual(record.outline, "none");
  await enter(s);
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.match(await s.locator("#queue-status").innerText(), /^Decision recorded for Fictional Participant A's question: Returned for correction, at .* Nothing has been sent to the program\.$/);
  assert.equal((await focused(s)).id, "queue-status", "the outcome is focused");
  assert.match(await s.locator("main").innerText(), /No questions are awaiting DOC review\.[\s\S]*Recently decided questions[\s\S]*Fictional Participant A · DOC 000417A[\s\S]*Returned for correction/);
  assert.equal(await noOverflow(s), true);
  await s.screenshot({ path: path.join(SHOTS, "review-decided-queue-desktop.png"), fullPage: true });
  const decision = await w.db.inquiryReviewDecision.findFirst();
  assert.deepEqual([decision.reviewItemId, decision.outcome, decision.reason], [item.id, "RETURNED_FOR_CORRECTION", REASON]);

  // ---- Participant A (tablet): the outcome and reason in the workspace and on the question page, by keyboard.
  const p = tablet;
  await p.goto(`${main.base}/participant/sign-in/${SAGUARO}`);
  await p.locator("#doc-number").fill("000417A");
  await p.locator("#participant-password").fill(password);
  await Promise.all([p.waitForURL("**/participant"), p.getByRole("button", { name: "Sign in" }).click()]);
  const section = await p.locator("section.questions").innerText();
  assert.match(section, /Canyon Path Residence · Employment rules[\s\S]*Returned for correction · Not sent[\s\S]*Returned for correction in DOC review .* Nothing was sent to the program\.[\s\S]*Reviewer's reason: Please add which evening hours/);
  assert.match(section, /A corrected question needs your fresh approval before staff can submit it again\./);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "review-outcome-workspace-tablet.png"), fullPage: true });
  const link = await tabTo(p, (f) => f.tag === "A" && /^Canyon Path Residence · Employment rules/.test(f.text));
  assert.notEqual(link.outline, "none");
  await enter(p);
  const status = await p.locator(".question-status").innerText();
  assert.match(status, /Returned for correction · Not sent[\s\S]*DOC review returned your question for correction on .* Nothing was sent to the program\.[\s\S]*Reviewer's reason[\s\S]*Please add which evening hours[\s\S]*A corrected question needs your fresh approval before staff can submit it again\./);
  assert.ok((await p.locator("main").innerText()).includes(QUESTION), "the submitted question is kept as it was");
  assert.equal(await p.getByRole("button", { name: "Make changes" }).count(), 0);
  assert.equal(await noOverflow(p), true);
  await p.screenshot({ path: path.join(SHOTS, "review-outcome-question-tablet.png"), fullPage: true });

  await p.getByRole("button", {name:"Start or resume correction"}).click();
  assert.equal(await p.locator("#question").inputValue(), QUESTION);
  await p.locator("#question").fill("May I work from 3 to 9 in the evening?");
  await p.getByRole("button", {name:"Save draft"}).click();
  await p.waitForLoadState("load");
  const copy = await w.db.participantInquiryDraft.findFirstOrThrow({where:{ correctsId: draft.id }});
  assert.equal(copy.status,"DRAFT");
  assert.match(copy.question,/3 to 9/);
  assert.equal(await w.db.participantInquiryConsent.count({ where:{draftId:copy.id} }),0);
  assert.equal((await w.db.participantInquiryDraft.findUniqueOrThrow({where:{id:draft.id}})).question, QUESTION);
  await p.getByRole("link", {name:"Review and approve",exact:true}).click();
  await p.locator("#confirm").check();
  await p.getByRole("button",{name:"Approve this version"}).click();
  await p.waitForLoadState("load");
  const fresh = await w.db.participantInquiryConsent.findFirstOrThrow({where:{draftId:copy.id}});
  assert.notEqual(fresh.id,consent.id);
  assert.notEqual(fresh.contentDigest,consent.contentDigest);
  assert.equal(fresh.status,"APPROVED");
  assert.equal(await w.db.inquiryReviewItem.count({where:{draftId:copy.id}}),0);
  assert.deepEqual(errors, [], "no page errors");
  assert.ok(!urls.some((url) => url.includes("evening") || url.includes("hours")), "neither the question nor the reason appears in an address");
});
