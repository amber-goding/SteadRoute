// Browser journey for provider listing drafts: a listing editor starts a draft, hits validation errors, saves and
// reopens it, a second editor at phone width sees the proposal and loses a stale save, then resolves it. Everything
// is done with the keyboard. The app is the real Express app and provider service on PGlite through Prisma and the
// real migrations (the fictional enrollment fixtures), with each person's session set as a cookie so the journey
// does not repeat authenticator enrollment, which other browser files cover.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { PROJECT_ROOT } from "../../src/config.js";
import { web } from "../enrollment-fixture.js";
import { team } from "../provider-draft-fixture.js";

const SHOTS = path.join(PROJECT_ROOT, "test-results", "browser");
const COOKIE = "demo-enroll-steadroute-professional";
const CANYON = ids.programs.canyon;
const LOCATION = ids.programLocations.canyon;

describe("browser: provider listing drafts", () => {
  let browser;
  before(async () => {
    await mkdir(SHOTS, { recursive: true });
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  });
  after(async () => { await browser?.close(); });

  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const activeId = (page) => page.evaluate(() => document.activeElement.id);
  // Moves keyboard focus to a control with real Tab presses (bounded), the way a keyboard user would.
  async function tabTo(page, locator, limit = 120) {
    const handle = await locator.elementHandle();
    for (let i = 0; i < limit; i++) {
      if (await page.evaluate((el) => document.activeElement === el, handle)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail("could not reach the control by keyboard");
  }
  async function fillByKeyboard(page, locator, text) {
    await tabTo(page, locator);
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(text);
  }
  async function choose(page, label, option) {
    const select = page.getByLabel(label, { exact: true });
    await tabTo(page, select);
    await select.selectOption(option);
  }
  const person = async (w, actor, options = {}) => {
    const context = await browser.newContext(options);
    await context.addCookies([{ name: COOKIE, value: actor.session, url: w.inside }]);
    return { context, page: await context.newPage() };
  };

  it("start, validate, save, reopen and resolve a stale save by keyboard on desktop and at phone width, and with JavaScript off", async (t) => {
    const w = await web(t);
    const { editor, editor2 } = await team(w);
    const desktop = await person(w, editor, { viewport: { width: 1280, height: 900 } });
    const phone = await person(w, editor2, { viewport: { width: 390, height: 800 } });
    const plain = await person(w, editor, { viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
    t.after(async () => { await desktop.context.close(); await phone.context.close(); await plain.context.close(); });
    const errors = [];
    for (const { page } of [desktop, phone]) {
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("requestfailed", (r) => errors.push(r.url()));
    }
    const base = `${w.inside}/provider/programs/${CANYON}/listing`;
    const d = desktop.page;

    // Start from the listing page with the keyboard.
    await d.goto(base);
    await tabTo(d, d.getByRole("link", { name: /Start a draft for Bullhead City/ }));
    await d.keyboard.press("Enter");
    await d.getByRole("heading", { name: "Listing draft" }).waitFor();
    await tabTo(d, d.getByRole("button", { name: /Start a draft from version/ }));
    await d.keyboard.press("Enter");
    await d.getByRole("status").filter({ hasText: "Draft 3 started" }).waitFor();
    assert.match(await d.locator("#pending-banner").innerText(), /Pending changes\. Not published\./);

    // Validation: confirmed cost with no amount; the error links move focus to the field; nothing is lost.
    await fillByKeyboard(d, d.getByLabel("Program overview"), "A quieter house with weekly meetings.");
    // Only the checked radio is a tab stop; arrow keys move within the group.
    const checkedState = d.locator('input[name="recurringState"]:checked');
    assert.equal(await checkedState.inputValue(), "CONFIRMED");
    await tabTo(d, checkedState);
    await d.keyboard.press("ArrowDown");
    assert.equal(await d.locator('input[name="recurringState"]:checked').inputValue(), "CONDITIONAL");
    await d.keyboard.press("ArrowUp");
    assert.equal(await d.locator('input[name="recurringState"]:checked').inputValue(), "CONFIRMED");
    await fillByKeyboard(d, d.getByLabel(/^Amount, or lowest amount if it varies/), "");
    await choose(d, "Billed", "WEEKLY");
    await choose(d, "Charged", "PER_PERSON");
    await tabTo(d, d.getByRole("button", { name: "Save draft" }));
    await d.keyboard.press("Enter");
    const summary = d.locator(".error-summary");
    await summary.waitFor();
    assert.match(await summary.innerText(), /There is a problem with this draft/);
    assert.match(await summary.innerText(), /A blank amount is not zero/);
    await tabTo(d, summary.getByRole("link").first());
    await d.keyboard.press("Enter");
    assert.equal(await activeId(d), "recurringAmount");
    assert.equal(await d.getByLabel("Program overview").inputValue(), "A quieter house with weekly meetings.");
    await d.screenshot({ path: path.join(SHOTS, "provider-draft-validation-1280.png"), fullPage: true });

    // Fix and save, then see the proposal with its author.
    await fillByKeyboard(d, d.getByLabel(/^Amount, or lowest amount if it varies/), "180");
    await fillByKeyboard(d, d.getByLabel("Public phone number"), "928-555-0142");
    await tabTo(d, d.getByRole("button", { name: "Save draft" }));
    await d.keyboard.press("Enter");
    const saved = d.getByRole("status").filter({ hasText: "Draft saved" });
    await saved.waitFor();
    assert.match(await saved.innerText(), /not published/);
    const change = d.locator("#change-recurringCost");
    assert.match(await change.innerText(), /Proposed change, not published\./);
    assert.match(await change.innerText(), /Proposed by Fictional Editor One/);
    assert.match(await change.innerText(), /\$180 a week/);
    assert.match(await change.innerText(), /Base version 2 \(published when this draft started\)[\s\S]*\$175 a week/);
    assert.equal((await change.innerText()).includes("Published now"), false);
    assert.match(await d.locator("#change-upfrontCost").innerText(), /Unchanged from base version 2/);
    await d.screenshot({ path: path.join(SHOTS, "provider-draft-saved-1280.png"), fullPage: true });

    // Reopen: a fresh page load shows the saved values; participants' pages never show them.
    await d.goto(`${base}/${LOCATION}/draft`);
    assert.equal(await d.getByLabel("Public phone number").inputValue(), "928-555-0142");
    assert.equal(await d.locator("#recurringAmount").inputValue(), "180.00");
    const publicPage = await (await fetch(`${w.outside}/programs/${LOCATION}`)).text().catch(() => "");
    assert.equal(publicPage.includes("928-555-0142"), false);

    // A second editor at phone width opens the draft, then loses a stale save to the first editor.
    const p = phone.page;
    await p.goto(`${base}/${LOCATION}/draft`);
    assert.match(await p.locator("#change-recurringCost").innerText(), /Proposed by Fictional Editor One/);
    assert.equal(await noOverflow(p), true);
    await p.screenshot({ path: path.join(SHOTS, "provider-draft-390.png"), fullPage: true });
    await fillByKeyboard(d, d.getByLabel("Public phone number"), "928-555-0177");
    await tabTo(d, d.getByRole("button", { name: "Save draft" }));
    await d.keyboard.press("Enter");
    await d.getByRole("status").filter({ hasText: "Draft saved" }).waitFor();

    await fillByKeyboard(p, p.getByLabel("Public phone number"), "928-555-0188");
    await tabTo(p, p.getByRole("button", { name: "Save draft" }));
    await p.keyboard.press("Enter");
    const conflict = p.locator("#conflict");
    await conflict.waitFor();
    assert.match(await p.locator(".error-summary").innerText(), /Nothing was saved/);
    assert.match(await conflict.innerText(), /928-555-0177/);
    assert.match(await conflict.innerText(), /928-555-0188/);
    assert.equal(await p.getByLabel("Public phone number").inputValue(), "928-555-0188");
    assert.equal(await noOverflow(p), true);
    await p.screenshot({ path: path.join(SHOTS, "provider-draft-conflict-390.png"), fullPage: true });
    // Saving over it without the confirmation is refused; with it, the save succeeds.
    await tabTo(p, p.getByRole("button", { name: "Save draft" }));
    await p.keyboard.press("Enter");
    await p.locator(".error-summary").filter({ hasText: "problem with this draft" }).waitFor();
    assert.equal((await w.db.listingVersion.findFirst({ where: { programLocationId: LOCATION, status: "DRAFT" } })).publicPhone, "928-555-0177");
    await tabTo(p, p.getByLabel(/I reviewed the newer saved changes/));
    await p.keyboard.press("Space");
    await tabTo(p, p.getByRole("button", { name: "Save draft" }));
    await p.keyboard.press("Enter");
    await p.getByRole("status").filter({ hasText: "Draft saved" }).waitFor();
    assert.equal((await w.db.listingVersion.findFirst({ where: { programLocationId: LOCATION, status: "DRAFT" } })).publicPhone, "928-555-0188");
    assert.equal(await noOverflow(p), true);

    // Touch targets of the phone form's controls are at least 44 px.
    const small = await p.evaluate(() => [...document.querySelectorAll("form input:not([type=hidden]):not([type=checkbox]):not([type=radio]), form select, form textarea, form button")]
      .filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.id || el.name || el.textContent));
    assert.deepEqual(small, []);

    // JavaScript off: the same form, validation and save work with plain posts.
    const j = plain.page;
    await j.goto(`${base}/${LOCATION}/draft`);
    await j.getByLabel("Program overview").fill("Plain post overview.");
    await j.getByLabel("Public website").fill("not a url");
    await j.getByRole("button", { name: "Save draft" }).click();
    await j.locator(".error-summary").waitFor();
    assert.match(await j.locator(".error-summary").innerText(), /public web address/);
    await j.getByLabel("Public website").fill("https://canyon-path.fictional-demo.example/about");
    await j.getByRole("button", { name: "Save draft" }).click();
    await j.getByRole("status").filter({ hasText: "Draft saved" }).waitFor();
    assert.equal((await w.db.listingVersion.findFirst({ where: { programLocationId: LOCATION, status: "DRAFT" } })).summary, "Plain post overview.");
    // The published version stayed as it was throughout.
    const published = await w.db.listingVersion.findFirst({ where: { programLocationId: LOCATION, status: "PUBLISHED" } });
    assert.equal(published.publicPhone, null);
    assert.equal(published.recurringCostMaxCents, 17500);
    assert.deepEqual(errors, []);
  });
});
