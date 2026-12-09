import assert from "node:assert/strict";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { address, facilityKey, web } from "../enrollment-fixture.js";
import { hostedSurface } from "../hosted-fixture.js";

// Deployment plan H6 in a real browser: the hosted DOC and web addresses (hosted fictional demonstration profile,
// production cookie rules) served in-process on 127.0.0.1 from one disposable fictional PGlite database. The Saguaro
// supervisor and COIII are enrolled through the existing local demo workflow on the same database (as in the H3 browser
// check). The COIII works in the presenter-authorized DOC browser at desktop width; fictional Participant C (A0007733)
// works in a separate tablet-sized browser on the web address. Both use the keyboard. Nothing connects to a hosted
// service and no message is sent.
const SAGUARO = ids.facilities.saguaro;
const C_DOC = "A0007733";
const FIRST = "fictional copper meadow lantern";
const SECOND = "fictional harbor willow signal";

it("browser: the Saguaro COIII issues Participant C's activation and reset codes by keyboard at the DOC address, and C activates, signs in and resets by keyboard in a tablet-sized view on the web address", async (t) => {
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.h6b"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Browser Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.h6b"), facilityKey("COIII", "saguaro"), "Fictional Browser Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc");
  const main = await hostedSurface(t, w, "web");
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => browser.close());
  const context = async (options) => { const created = await browser.newContext(options); return { context: created, page: await created.newPage() }; };
  const staff = await context({ viewport: { width: 1280, height: 900 } });
  const tablet = await context({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  const urls = [];
  for (const { page } of [staff, tablet]) page.on("request", (request) => urls.push(request.url()));
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (page) => page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.trim(),
    id: document.activeElement?.id, className: document.activeElement?.className, outline: getComputedStyle(document.activeElement).outlineStyle }));
  // Presses Tab until the focused element satisfies `match`, failing after `limit` presses.
  async function tabTo(page, match, limit = 40) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (match(now)) return now;
    }
    throw new Error("Focus never reached the expected element.");
  }

  // Offscreen: the presenter authorizes the DOC browser, and the COIII signs in with their own password.
  const s = staff.page;
  await s.goto(doc.base + "/workstation");
  await s.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await s.getByRole("button", { name: "Authorize this browser" }).click();
  await s.getByRole("link", { name: "Facility staff sign-in" }).click();
  await s.getByLabel("Organizational email").fill(officer.email);
  await s.getByLabel("Password", { exact: true }).fill(officer.password);
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.getByRole("heading", { name: "Facility work queue" }).waitFor();

  // The COIII opens the console from Saguaro's queue by keyboard.
  const link = await tabTo(s, (f) => f.tag === "A" && f.text === "Participant account activation and password reset");
  assert.notEqual(link.outline, "none", "the focused console link shows a focus indicator");
  await s.keyboard.press("Enter");
  await s.getByRole("heading", { name: "Participant account access" }).waitFor();
  assert.equal(new URL(s.url()).pathname, `/staff/participant-access/${SAGUARO}`);
  assert.equal(await s.locator("#issued-code").count(), 0);

  // Issues one code by keyboard: DOC number, code type by type-ahead, the identity confirmation, then the button.
  async function issue(letter, purpose, { confirm = true } = {}) {
    const field = await tabTo(s, (f) => f.id === "participant-doc");
    assert.notEqual(field.outline, "none", "the focused DOC number field shows a focus indicator");
    await s.keyboard.press("Control+A");
    await s.keyboard.type(C_DOC);
    await s.keyboard.press("Tab");
    assert.equal((await focused(s)).id, "code-type");
    await s.keyboard.type(letter);
    assert.equal(await s.locator("#code-type").inputValue(), purpose);
    await s.keyboard.press("Tab");
    assert.equal((await focused(s)).id, "identity-verified");
    if (confirm && !await s.locator("#identity-verified").isChecked()) await s.keyboard.press("Space");
    const button = await tabTo(s, (f) => f.tag === "BUTTON" && f.text === "Issue code");
    assert.notEqual(button.outline, "none", "the focused button shows a focus indicator");
    await s.keyboard.press("Enter");
    await s.waitForLoadState();
  }

  // Without the identity confirmation nothing is issued; focus moves to the error summary and the entries are kept.
  await issue("A", "ACTIVATION", { confirm: false });
  await s.getByRole("heading", { name: "No code was issued" }).waitFor();
  assert.match((await focused(s)).className, /error-summary/, "focus moves to the error summary");
  await s.getByRole("link", { name: "Confirm that you verified the participant's identity using the facility process." }).waitFor();
  assert.equal(await s.locator("#participant-doc").inputValue(), C_DOC);
  assert.equal(await s.locator("#code-type").inputValue(), "ACTIVATION");
  assert.equal(await s.locator("#identity-verified").getAttribute("aria-invalid"), "true");
  assert.equal(await s.locator("#issued-code").count(), 0);
  assert.equal(await w.db.participantAccessCode.count(), 0);

  // Activation, confirmed: the code appears once, with focus on it.
  await issue("A", "ACTIVATION");
  await s.getByRole("heading", { name: "Activation code issued" }).waitFor();
  assert.equal((await focused(s)).id, "issued", "focus moves to the issued code");
  const activation = (await s.locator("#issued-code").textContent()).trim();
  assert.match(activation, /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){4}$/);
  await s.getByText(`For DOC number ${C_DOC}`).waitFor();
  assert.ok(await noOverflow(s));
  assert.ok(await s.getByText("Simulated approved DOC workstation.").isVisible());

  // Participant C, on the web address in a tablet-sized view, uses Saguaro's facility entry by keyboard.
  const p = tablet.page;
  await p.goto(main.base + `/participant/sign-in/${SAGUARO}`);
  await p.getByRole("heading", { name: "Participant sign-in" }).waitFor();
  assert.ok(await noOverflow(p), "the sign-in page fits the tablet view");
  await p.keyboard.press("Tab");
  assert.equal((await focused(p)).text, "Skip to main content", "the skip link is the first focus stop");
  const activate = await tabTo(p, (f) => f.tag === "A" && f.text === "Activate with a staff code");
  assert.notEqual(activate.outline, "none");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Activate your participant account" }).waitFor();
  assert.ok(await noOverflow(p));
  await tabTo(p, (f) => f.id === "access-doc");
  for (const [id, value] of [["access-doc", C_DOC], ["access-code", activation], ["access-password", FIRST], ["access-confirmation", FIRST]]) {
    assert.equal((await focused(p)).id, id);
    await p.keyboard.type(value);
    await p.keyboard.press("Tab");
  }
  assert.equal((await focused(p)).text, "Activate account");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Participant account activated" }).waitFor();
  assert.ok(await noOverflow(p));

  // C signs in with the password they chose.
  await tabTo(p, (f) => f.tag === "A" && f.text === "Sign in");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Participant sign-in" }).waitFor();
  await tabTo(p, (f) => f.id === "doc-number");
  await p.keyboard.type(C_DOC);
  await p.keyboard.press("Tab");
  await p.keyboard.type(FIRST);
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "My workspace" }).waitFor();
  assert.ok(await noOverflow(p), "the workspace fits the tablet view");

  // Later the COIII issues a reset code. The console shows the activation code no longer.
  await s.goto(doc.base + `/staff/participant-access/${SAGUARO}`);
  await s.getByRole("heading", { name: "Participant account access" }).waitFor();
  assert.equal(await s.locator("#issued-code").count(), 0, "the activation code is not shown again");
  assert.equal((await s.content()).includes(activation), false);
  await issue("R", "RESET");
  await s.getByRole("heading", { name: "Password reset code issued" }).waitFor();
  const reset = (await s.locator("#issued-code").textContent()).trim();

  // C resets on the tablet by keyboard, from the facility entry.
  await p.goto(main.base + `/participant/sign-in/${SAGUARO}`);
  await tabTo(p, (f) => f.tag === "A" && f.text === "Reset with a staff code");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Reset your participant password" }).waitFor();
  await tabTo(p, (f) => f.id === "access-doc");
  for (const value of [C_DOC, reset, SECOND, SECOND]) {
    await p.keyboard.type(value);
    await p.keyboard.press("Tab");
  }
  assert.equal((await focused(p)).text, "Reset password");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Password reset" }).waitFor();
  await p.getByText("Your previous sessions have ended.").waitFor();
  assert.ok(await noOverflow(p));

  // The session C opened before the reset has ended, the old password fails, and the new one works.
  await p.goto(main.base + "/participant");
  await p.getByRole("status").filter({ hasText: "Your session ended" }).waitFor();
  await p.goto(main.base + `/participant/sign-in/${SAGUARO}`);
  await p.getByLabel("DOC number").fill(C_DOC);
  await p.getByLabel("Password", { exact: true }).fill(FIRST);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.getByText("We couldn't sign you in.", { exact: false }).waitFor();
  await p.getByLabel("DOC number").fill(C_DOC);
  await p.getByLabel("Password", { exact: true }).fill(SECOND);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.getByRole("heading", { name: "My workspace" }).waitFor();

  // Participants A and B were never touched, and no requested URL carried a code, DOC number or password.
  assert.equal(await w.db.participantCredential.count(), 1, "only Participant C has a password");
  assert.deepEqual((await w.db.participantAccessCode.findMany({ select: { accountId: true } })).map((r) => r.accountId), [ids.accounts.participantC, ids.accounts.participantC]);
  for (const url of urls) {
    for (const secret of [activation, activation.replaceAll("-", ""), reset, reset.replaceAll("-", ""), C_DOC, FIRST, SECOND, encodeURIComponent(FIRST), encodeURIComponent(SECOND)]) {
      assert.equal(url.includes(secret), false, url);
    }
  }
});
