// Browser journey for first-time provider listing publication, by keyboard only: an organization-wide provider manager
// records a new program and its Arizona location (a refused empty form first); a participant's 5-mile search from ZIP
// 86401 doesn't find it; an organization-wide listing editor starts the location's first listing, fills its details and a
// supported reentry acceptance, is refused without the whole-listing confirmation, then submits it; a different designated
// reviewer at phone width reads it, is refused without the required checks and publishes it; and the participant's search
// and the program profile then show it, with its unknowns as "Not yet confirmed" and questions and applications off.
// The app is the real Express app, provider service and public catalog on PGlite through Prisma and the real migrations
// (the fictional enrollment fixtures). Each professional's session is set as a cookie, so the journey does not repeat
// authenticator enrollment, which other browser files cover. The participant browses signed out.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { web } from "../enrollment-fixture.js";
import { startTestServer } from "../helpers.js";
import { NAME, firstTeam, placeOf } from "../provider-first-listing-fixture.js";
import { openRow, phoenixDay } from "../provider-review-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";

describe("browser: first-time provider listing publication", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => { await browser?.close(); });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  // Moves keyboard focus to a control with real Tab presses (bounded), the way a keyboard user would.
  async function tabTo(page, locator, limit = 400) {
    const handle = await locator.elementHandle();
    for (let i = 0; i < limit; i++) {
      if (await page.evaluate((el) => document.activeElement === el, handle)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail("could not reach the control by keyboard");
  }
  async function press(page, locator, key = "Enter") {
    await tabTo(page, locator);
    await page.keyboard.press(key);
  }
  // Presses a control that submits a form and waits for the page its POST returns.
  async function pressAndWait(page, locator, pattern) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && pattern.test(r.url())),
      press(page, locator),
    ]);
    await page.waitForLoadState("domcontentloaded");
    return response.status();
  }
  async function typeInto(page, locator, text) {
    await tabTo(page, locator);
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(text);
  }
  // Picks a select option by typing its start, as a keyboard user does.
  async function pick(page, locator, start) {
    await tabTo(page, locator);
    await page.keyboard.type(start);
  }
  // Chooses a radio: Tab reaches the group's checked (or first) radio, then the arrow keys move within the group.
  async function choose(page, name, value) {
    const group = page.locator(`input[type="radio"][name="${name}"]`);
    const checked = page.locator(`input[type="radio"][name="${name}"]:checked`);
    await tabTo(page, (await checked.count()) ? checked : group.first());
    const target = page.locator(`[id="${name}-${value}"]`);
    if (!(await target.isChecked())) await page.keyboard.press("Space");
    for (let i = 0; i < 8 && !(await target.isChecked()); i++) await page.keyboard.press("ArrowDown");
    assert.equal(await target.isChecked(), true, `chose ${name} ${value}`);
  }
  const person = async (w, actor, options = {}) => {
    const context = await browser.newContext(options);
    await context.addCookies([{ name: COOKIE, value: actor.session, url: w.inside }]);
    return { context, page: await context.newPage() };
  };
  const watch = (errors, ...pages) => {
    for (const page of pages) {
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("requestfailed", (r) => errors.push(r.url()));
    }
  };
  // A support group on the submit form (fieldset "Support for: <label>"): what supports it, its description and its date.
  async function support(page, label, w, title) {
    const group = page.getByRole("group", { name: `Support for: ${label}` });
    await pick(page, group.getByLabel("What supports it", { exact: true }), "Provider");
    await typeInto(page, group.getByLabel("Describe the source"), title);
    await typeInto(page, group.getByLabel("Date of the confirmation or of viewing the source"), phoenixDay(w.now()));
  }
  // The participant's 5-mile search from a ZIP code on the public homepage, by keyboard.
  async function search(page, baseUrl, zip) {
    await page.goto(`${baseUrl}/`);
    await typeInto(page, page.locator("#place"), zip);
    // 5 miles is the first distance; Home selects it from the keyboard (type-ahead from 10 would reach 50).
    await press(page, page.locator("#radius"), "Home");
    assert.equal(await page.locator("#radius").inputValue(), "5");
    await pressAndWait(page, page.getByRole("button", { name: "Search programs" }), /\/search$/);
    return page.locator("main").innerText();
  }

  it("records a program, drafts and submits its first listing, publishes it after independent review, and participants then find it", async (t) => {
    const w = await web(t);
    const people = await firstTeam(w);
    const site = await startTestServer({ catalog: createDatabaseCatalog(async () => w.db, { clock: () => w.now() }) });
    t.after(site.close);
    const managerTab = await person(w, people.manager, { viewport: { width: 1280, height: 900 } });
    const editorTab = await person(w, people.editor, { viewport: { width: 1280, height: 900 } });
    const reviewerTab = await person(w, people.reviewer, { viewport: { width: 390, height: 800 } });
    const participantContext = await browser.newContext({ viewport: { width: 800, height: 1000 } });
    const p = await participantContext.newPage();
    t.after(async () => { for (const c of [managerTab.context, editorTab.context, reviewerTab.context, participantContext]) await c.close(); });
    const m = managerTab.page, d = editorTab.page, r = reviewerTab.page;
    const errors = [];
    watch(errors, m, d, r, p);

    // 1. The organization-wide manager opens "Add a program" from the program list.
    await m.goto(`${w.inside}/provider`);
    await press(m, m.getByRole("link", { name: "Add a program to Canyon Path" }));
    await m.getByRole("heading", { name: "Add a program" }).waitFor();
    // An empty form is refused, every problem is named, and the summary's links lead to the fields.
    assert.equal(await pressAndWait(m, m.getByRole("button", { name: "Add program" }), /\/programs\/new$/), 400);
    const summary = m.locator(".error-summary");
    assert.match(await summary.innerText(), /Nothing was recorded/);
    assert.match(await summary.innerText(), /Enter the program's name[\s\S]*Choose transitional housing[\s\S]*Enter the Arizona city/);
    await press(m, summary.getByRole("link").first());
    assert.equal(await activeId(m), "name");
    await m.keyboard.type(NAME);
    await choose(m, "category", "SOBER_LIVING");
    await typeInto(m, m.getByLabel("City or town"), "Kingman");
    await typeInto(m, m.getByLabel("ZIP code (optional)"), "86401");
    await press(m, m.getByLabel(/I confirm this program is operated by/), "Space");
    assert.equal(await m.getByLabel(/I confirm this program is operated by/).isChecked(), true);
    assert.equal(await pressAndWait(m, m.getByRole("button", { name: "Add program" }), /\/programs\/new$/), 200);
    const recorded = m.getByRole("status").filter({ hasText: "is recorded for Canyon Path" });
    await recorded.waitFor();
    assert.match(await recorded.innerText(), /It is not published[\s\S]*Inquiries and applications are off[\s\S]*ZIP 86401/);
    // The overview states both channels as they are set: off, so interactions are not available.
    const overviewText = await m.locator("main").innerText();
    assert.match(overviewText, /Provider interactions:\s*Not available[\s\S]*Questions through SteadRoute\s+Off[\s\S]*Applications through SteadRoute\s+Off[\s\S]*Questions and applications are both off for this location\./);
    await m.screenshot({ path: path.join(SHOTS, "provider-first-program-recorded-1280.png"), fullPage: true });
    const place = await placeOf(w);
    assert.ok(place);

    // 2. A participant searching within 5 miles of ZIP 86401 finds nothing: the program has no published listing.
    const before = await search(p, site.baseUrl, "86401");
    assert.match(before, /No published programs match all of your criteria/);
    assert.equal(before.includes(NAME), false);
    const direct = await p.goto(`${site.baseUrl}/programs/${place.location}`);
    assert.equal(direct.status(), 404);

    // 3. The organization-wide editor starts the location's first listing.
    await d.goto(`${w.inside}/provider/programs/${place.program}/listing`);
    await press(d, d.getByRole("link", { name: "Start the first listing for Kingman, AZ" }));
    await d.getByRole("heading", { name: "First listing" }).waitFor();
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Start the first listing" }), /\/draft\/start$/), 200);
    await d.getByRole("status").filter({ hasText: "First listing started as draft 1" }).waitFor();
    assert.match(await d.locator("#pending-banner").innerText(), /First listing\. Not published\./);
    const blocked = await d.locator("#submit").innerText();
    assert.match(blocked, /needs reentry acceptance proposed as accepted[\s\S]*needs a legitimate contact or source/);

    // Its details: overview, public phone and a confirmed weekly cost. Upfront costs are left Not yet confirmed.
    await typeInto(d, d.getByLabel("Program overview", { exact: true }), "A shared sober-living residence in Kingman for people returning from incarceration (fictional).");
    await typeInto(d, d.getByLabel("Public phone number", { exact: true }), "928-555-0142");
    await choose(d, "recurringState", "CONFIRMED");
    await typeInto(d, d.getByLabel(/^Amount, or lowest amount if it varies/), "165");
    await pick(d, d.getByLabel("Billed", { exact: true }), "Per w");
    assert.equal(await d.getByLabel("Billed", { exact: true }).inputValue(), "WEEKLY");
    await pick(d, d.getByLabel("Charged", { exact: true }), "Per p");
    assert.equal(await d.getByLabel("Charged", { exact: true }).inputValue(), "PER_PERSON");
    // A supported reentry acceptance proposal.
    await choose(d, "reentryChoice", "ACCEPTS");
    const reentryGroup = d.getByRole("group", { name: /^Reentry acceptance \(a proposal/ });
    await pick(d, reentryGroup.getByLabel("What supports it", { exact: true }), "Provider");
    await typeInto(d, reentryGroup.getByLabel("Describe the source"), "Letter from the program office about reentry acceptance (fictional)");
    await typeInto(d, reentryGroup.getByLabel("Date of the confirmation or of viewing the source"), phoenixDay(w.now()));
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Save draft" }), /\/draft\/save$/), 200);
    await d.getByRole("status").filter({ hasText: "Draft saved" }).waitFor();
    assert.match(await d.locator("#change-summary").innerText(), /Before this listing \(nothing published\)[\s\S]*Not provided[\s\S]*Proposed/);
    assert.match(await d.locator("#change-upfrontCost").innerText(), /Not entered\. Participants will see it as "Not yet confirmed"/);

    // Submitting without the whole-listing confirmation is refused, and what was typed is kept.
    await support(d, "Program overview", w, "Program description confirmed by the office (fictional)");
    await support(d, "Public phone number", w, "Office phone confirmed by the program (fictional)");
    await support(d, "Mandatory recurring housing cost", w, "Rate sheet from the program office (fictional)");
    await press(d, d.getByLabel(/I confirm these changes are accurate/), "Space");
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Submit for review" }), /\/draft\/submit$/), 400);
    const refusedSubmit = d.locator(".error-summary");
    assert.match(await refusedSubmit.innerText(), /A first listing needs it/);
    await press(d, refusedSubmit.getByRole("link", { name: /A first listing needs it/ }));
    assert.equal(await activeId(d), "whole");
    assert.equal(await d.getByRole("group", { name: "Support for: Program overview" }).getByLabel("Describe the source").inputValue(), "Program description confirmed by the office (fictional)");
    assert.equal((await openRow(w, place.location)).status, "DRAFT");
    // The exact version is shown read-only above the confirmation, with every unknown named.
    assert.match(await d.locator("#snapshot").innerText(), /Not yet confirmed \(\d+\):[\s\S]*Upfront charges/);
    await d.keyboard.press("Space");
    assert.equal(await d.getByLabel(/I confirm the whole listing, exactly as shown above/).isChecked(), true);
    assert.equal(await pressAndWait(d, d.getByRole("button", { name: "Submit for review" }), /\/draft\/submit$/), 200);
    const submitted = d.getByRole("status").filter({ hasText: "submitted for review with your whole-listing confirmation" });
    await submitted.waitFor();
    assert.match(await d.locator("#review-banner").innerText(), /participants can't find this location until it is published/);
    await d.screenshot({ path: path.join(SHOTS, "provider-first-listing-submitted-1280.png"), fullPage: true });

    // 4. A different designated reviewer, at phone width, finds it marked as a first listing and reads it.
    await r.goto(`${w.inside}/provider/reviews`);
    assert.match(await r.locator("body").innerText(), /First listing · nothing published for this location yet/);
    await press(r, r.getByRole("link", { name: /Canyon Path North Residence.*Kingman, AZ.*draft 1/ }));
    await r.getByRole("heading", { name: "Review a first listing" }).waitFor();
    const facts = await r.locator("main").innerText();
    assert.match(facts, /Program recorded\s+By Fictional Organization Manager/);
    assert.match(facts, /Base version\s+None\. This is the location's first listing/);
    assert.match(facts, /the provider's whole-listing confirmation when it was submitted/);
    assert.equal(await noOverflow(r), true);
    await r.screenshot({ path: path.join(SHOTS, "provider-first-listing-review-390.png"), fullPage: true });
    // Without the checks nothing is published.
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), /\/publish$/), 400);
    assert.match(await r.locator(".error-summary").innerText(), /Nothing was published or returned/);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: place.location, status: "PUBLISHED" } }), 0);
    for (const key of ["IDENTITY", "ARIZONA_LOCATION", "CATEGORY", "REENTRY_ACCEPTANCE", "CONTACT_OR_SOURCE", "CHANGES_AND_EVIDENCE"]) {
      await press(r, r.locator(`#check_${key}`), "Space");
      assert.equal(await r.locator(`#check_${key}`).isChecked(), true, key);
    }
    assert.equal(await pressAndWait(r, r.getByRole("button", { name: "Approve publication" }), /\/publish$/), 200);
    const published = r.getByRole("status").filter({ hasText: "its first listing" });
    await published.waitFor();
    assert.match(await published.innerText(), /Version 1 is published for Canyon Path North Residence \(fictional\), its first listing\. Participants can now find it/);
    assert.equal(await noOverflow(r), true);
    const live = await w.db.listingVersion.findFirst({ where: { programLocationId: place.location, status: "PUBLISHED" } });
    assert.equal(live.versionNumber, 1);

    // 5. The participant's same search now finds it, and its profile states what is confirmed and what is not.
    const afterSearch = await search(p, site.baseUrl, "86401");
    assert.match(afterSearch, /Canyon Path North Residence \(fictional\)/);
    await press(p, p.getByRole("button", { name: /View program\s*: Canyon Path North Residence/ }));
    await p.getByRole("heading", { level: 1, name: /Canyon Path North Residence/ }).waitFor();
    const profile = await p.locator("main").innerText();
    assert.match(profile, /Accepts people returning from incarceration/);
    assert.match(profile, /\$165/);
    assert.match(profile, /Not yet confirmed/);
    assert.match(profile, /doesn't take questions through SteadRoute right now/);
    assert.equal(await noOverflow(p), true);
    await p.screenshot({ path: path.join(SHOTS, "participant-first-listing-profile-800.png"), fullPage: true });

    assert.deepEqual(errors, []);
  });
});
