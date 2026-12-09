import assert from "node:assert/strict";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { facilityChoiceKey } from "../../src/services.js";
import { address, facilityKey, web } from "../enrollment-fixture.js";
import { hostedSurface } from "../hosted-fixture.js";

// Deployment plan H5 in a real browser: the hosted web and DOC addresses (hosted fictional demonstration profile,
// production cookie rules) served in-process on 127.0.0.1 from one disposable fictional PGlite database. The Saguaro
// supervisor is enrolled through the existing local demo workflow on the same database (as in the H3 browser check).
// The supervisor invites a COIII on the DOC address; the presenter opens the simulated message on the web address by
// keyboard at 390 px; the COIII redeems the link by keyboard at 390 px. No email is sent and nothing connects to a
// hosted service.
it("browser: the presenter opens the simulated invitation by keyboard at 390 px, and the invited COIII redeems it by keyboard on the web address", async (t) => {
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.h5b"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Browser Supervisor");
  const officer = { email: address("officer.h5b"), name: "Fictional Browser Officer", password: "fictional h5 browser officer passphrase" };
  const doc = await hostedSurface(t, w, "doc");
  const main = await hostedSurface(t, w, "web");
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => browser.close());
  const context = async (options = {}) => { const created = await browser.newContext(options); return { context: created, page: await created.newPage() }; };
  const narrow = { viewport: { width: 390, height: 800 } };
  const station = await context();
  const presenter = await context(narrow);
  const recipient = await context(narrow);
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (page) => page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.trim(), id: document.activeElement?.id,
    outline: getComputedStyle(document.activeElement).outlineStyle }));
  // Presses Tab until the focused element satisfies `match`, failing after `limit` presses.
  async function tabTo(page, match, limit = 40) {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      const now = await focused(page);
      if (match(now)) return now;
    }
    throw new Error("Focus never reached the expected element.");
  }
  const urls = [];
  for (const { page } of [station, presenter, recipient]) page.on("request", (request) => urls.push(request.url()));

  // The DOC browser is authorized; the supervisor signs in and invites a Saguaro COIII on the ordinary enrollment page.
  const s = station.page;
  await s.goto(doc.base + "/workstation");
  await s.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await s.getByRole("button", { name: "Authorize this browser" }).click();
  await s.getByRole("link", { name: "Facility staff sign-in" }).click();
  await s.getByLabel("Organizational email").fill(supervisor.email);
  await s.getByLabel("Password", { exact: true }).fill(supervisor.password);
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.getByRole("link", { name: "Manage enrollment and recovery" }).click();
  await s.getByRole("heading", { name: "Manage enrollment and recovery" }).waitFor();
  await s.getByLabel("Professional name").fill(officer.name);
  await s.getByLabel("Fictional organizational email").fill(officer.email);
  await s.getByLabel("Requested role and scope").selectOption(facilityChoiceKey("COIII", ids.facilities.saguaro));
  await s.getByRole("button", { name: "Issue invitation" }).click();
  await s.getByText("If eligible, the recipient can find an account link in their fictional mailbox.").waitFor();

  // The presenter opens the mailbox on the web address by keyboard at 390 px.
  const p = presenter.page;
  const refused = await p.goto(main.base + "/demo-presenter/mailbox");
  assert.equal(refused.status(), 401);
  await p.getByText("Fictional demonstration.", { exact: false }).first().waitFor();
  assert.ok(await noOverflow(p), "the key page fits 390 px");
  await p.keyboard.press("Tab");
  assert.equal((await focused(p)).text, "Skip to main content", "the skip link is the first focus stop");
  const keyField = await tabTo(p, (f) => f.id === "presenter-key");
  assert.notEqual(keyField.outline, "none", "the focused key field shows a focus indicator");
  await p.keyboard.type(main.secret);
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Presenter mailbox" }).waitFor();
  await p.getByText("Simulated delivery.", { exact: false }).waitFor();
  assert.equal(new URL(p.url()).pathname, "/demo-presenter/mailbox");
  assert.ok(await noOverflow(p), "the mailbox fits 390 px");
  const cookie = (await presenter.context.cookies()).find((c) => c.name === "__Host-steadroute-presenter");
  assert.ok(cookie, "the presenter cookie was stored");
  assert.deepEqual([cookie.httpOnly, cookie.secure, cookie.sameSite, cookie.path, cookie.domain], [true, true, "Strict", "/", "127.0.0.1"]);
  assert.equal(await p.evaluate(() => document.cookie.includes("presenter")), false, "page scripts cannot read it");
  const link = await tabTo(p, (f) => f.tag === "A" && f.text === `Invitation for ${officer.email}`);
  assert.notEqual(link.outline, "none", "the focused message link shows a focus indicator");
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Simulated message" }).waitFor();
  await p.getByText(officer.email).first().waitFor();
  assert.ok(await noOverflow(p), "the message fits 390 px");
  const href = await p.getByRole("link", { name: "Open the account link" }).getAttribute("href");
  assert.match(href, /^\/professional\/access\/redeem#[A-Za-z0-9_-]{43}$/);
  const code = href.slice(href.indexOf("#") + 1);
  await tabTo(p, (f) => f.tag === "A" && f.text === "Open the account link");

  // The invited COIII follows the link in their own browser on the web address and sets a passphrase by keyboard.
  const r = recipient.page;
  await r.goto(main.base + href);
  await r.getByRole("heading", { name: "Use your account link" }).waitFor();
  assert.equal(await r.locator("#access-token").inputValue(), code, "the code is filled in from the link");
  assert.equal(new URL(r.url()).hash, "", "the code is removed from the address bar");
  assert.ok(await noOverflow(r), "the account link page fits 390 px");
  await tabTo(r, (f) => f.tag === "INPUT" && f.id === "access-token");
  await r.keyboard.press("Tab");
  await r.keyboard.type(officer.password);
  await r.keyboard.press("Tab");
  await r.keyboard.type(officer.password);
  await r.keyboard.press("Enter");
  await r.getByText("Email verified. Your account is pending an independent review and role assignment.").waitFor();
  assert.ok(await noOverflow(r), "the result fits 390 px");
  assert.deepEqual((await recipient.context.cookies()).filter((c) => /professional/.test(c.name)), [], "redemption signs no one in");

  // The mailbox now shows the link as used, and the message no longer offers it.
  await p.goto(main.base + "/demo-presenter/mailbox");
  await p.getByText("Link used, replaced or cancelled").waitFor();
  await p.getByRole("link", { name: `Invitation for ${officer.email}` }).click();
  await p.getByText("This link has been used, replaced or cancelled, and no longer works.").waitFor();
  assert.equal(await p.getByRole("link", { name: "Open the account link" }).count(), 0);

  // Sign out by keyboard; the mailbox then asks for the key again.
  await p.goto(main.base + "/demo-presenter/mailbox");
  await tabTo(p, (f) => f.tag === "BUTTON" && f.text === "Sign out of the mailbox");
  await p.keyboard.press("Enter");
  await p.getByText("You've signed out of the presenter mailbox.").waitFor();
  assert.equal((await p.goto(main.base + "/demo-presenter/mailbox")).status(), 401);

  // The presenter key and the link code never appeared in any URL a browser sent to the server. (The fragment of the
  // followed link stays in the browser; the requested URL is checked without it.)
  for (const url of urls) {
    const sent = url.split("#")[0];
    assert.equal(sent.includes(main.secret) || sent.includes(encodeURIComponent(main.secret)) || sent.includes(code), false, sent);
  }
});
