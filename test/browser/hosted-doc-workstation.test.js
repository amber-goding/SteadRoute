import assert from "node:assert/strict";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { address, facilityKey, web } from "../enrollment-fixture.js";
import { hostedSurface } from "../hosted-fixture.js";

// Deployment plan H3 in a real browser: the hosted DOC address (hosted fictional demonstration profile, production cookie
// rules) served in-process on 127.0.0.1 from one disposable fictional PGlite database. The Saguaro supervisor and COIII
// are enrolled through the existing local demo workflow on the same database. Nothing connects to a hosted service.
it("browser: the presenter authorizes one browser at the DOC address, the Saguaro COIII signs in with their own password, opens Saguaro's queue and signs out; a fresh browser and a revoked browser are refused", async (t) => {
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.h3b"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Browser Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.h3b"), facilityKey("COIII", "saguaro"), "Fictional Browser Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc");
  const base = doc.base;
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => browser.close());
  const person = async (options = {}) => { const context = await browser.newContext(options); return { context, page: await context.newPage() }; };
  const station = await person({ viewport: { width: 390, height: 800 } });
  const fresh = await person();
  const presenter = await person();
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const urls = [];
  station.page.on("request", (request) => urls.push(request.url()));

  // The dedicated DOC browser starts unauthorized; the presenter authorizes it offscreen with the setup secret.
  const { page } = station;
  await page.goto(base + "/");
  await page.getByText("Simulated approved DOC workstation.").waitFor();
  await page.getByText("This browser is not authorized as the demonstration workstation").waitFor();
  await page.getByRole("link", { name: "Presenter: authorize this browser" }).click();
  await page.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await page.getByRole("button", { name: "Authorize this browser" }).click();
  await page.getByText(/This browser is the authorized demonstration workstation until/).waitFor();
  assert.equal(new URL(page.url()).pathname, "/");
  const grant = (await station.context.cookies()).find((c) => c.name === "__Host-steadroute-doc-workstation");
  assert.ok(grant, "the grant cookie was stored");
  assert.deepEqual([grant.httpOnly, grant.secure, grant.sameSite, grant.path, grant.domain], [true, true, "Strict", "/", "127.0.0.1"]);
  assert.ok(await noOverflow(page), "the entry page fits 390 px");

  // The COIII signs in with their own password, with no authenticator step, and lands on Saguaro's queue.
  await page.getByRole("link", { name: "Facility staff sign-in" }).click();
  await page.getByRole("heading", { name: "DOC workstation sign-in" }).waitFor();
  assert.equal(await page.getByText(/authenticator/i).count(), 0);
  await page.getByLabel("Organizational email").fill(officer.email);
  await page.getByLabel("Password", { exact: true }).fill(officer.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Facility work queue" }).waitFor();
  assert.equal(new URL(page.url()).pathname, `/staff/queue/${ids.facilities.saguaro}`);
  await page.getByText("Saguaro Demonstration Facility (fictional)").first().waitFor();
  assert.equal(await page.getByText("Mesquite").count(), 0);
  assert.ok(await noOverflow(page), "the queue fits 390 px");
  // Keyboard: the skip link is the first focus stop and the banner stays visible.
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Skip to main content");
  assert.ok(await page.getByText("Simulated approved DOC workstation.").isVisible());

  // Another facility's queue is refused in the authorized browser.
  await page.goto(base + `/staff/queue/${ids.facilities.mesquite}`);
  await page.getByRole("heading", { name: "This workspace isn't available" }).waitFor();

  // A fresh browser at the same address gets neither the sign-in page nor the queue.
  for (const path of ["/professional/sign-in", `/staff/queue/${ids.facilities.saguaro}`]) {
    const response = await fresh.page.goto(base + path);
    assert.equal(response.status(), 403, path);
    await fresh.page.getByRole("heading", { name: "DOC workstation required" }).waitFor();
  }

  // Sign out, then the queue needs a new sign-in.
  await page.goto(base + `/staff/queue/${ids.facilities.saguaro}`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByText("You've signed out.").waitFor();
  await page.goto(base + `/staff/queue/${ids.facilities.saguaro}`);
  await page.getByRole("heading", { name: "DOC workstation sign-in" }).waitFor();

  // Signed in again; the presenter revokes from another device; the next request in the station browser is refused.
  await page.getByLabel("Organizational email").fill(officer.email);
  await page.getByLabel("Password", { exact: true }).fill(officer.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Facility work queue" }).waitFor();
  await presenter.page.goto(base + "/workstation");
  await presenter.page.getByLabel("DOC workstation setup secret").nth(1).fill(doc.secret);
  await presenter.page.getByRole("button", { name: "Revoke every authorization" }).click();
  await presenter.page.getByText("Revoked 1 workstation authorization.", { exact: false }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "DOC workstation required" }).waitFor();

  // The setup secret and the grant value never appeared in any URL the station browser requested.
  for (const url of urls) {
    assert.equal(url.includes(doc.secret) || url.includes(encodeURIComponent(doc.secret)) || url.includes(grant.value), false, url);
  }
});
