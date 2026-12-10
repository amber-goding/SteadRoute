// The presenter's workspace switcher (scripts/lib/presenter-switcher.js) in a real browser, against the hosted web and DOC
// entries composed exactly as the local rehearsal composes them (hosted fictional demonstration profile, production cookie
// rules), served in-process on 127.0.0.1 from one disposable fictional PGlite database. Separate Chrome browser contexts
// stand in for the presenter's four Chrome profiles: each has its own cookies, as a profile does. The switcher's launcher
// is the one substitution: instead of starting chrome.exe --profile-directory=<folder> <address>, it opens that address in
// a new tab of the context standing in for that profile folder (the exact arguments are checked in
// test/presenter-switcher.test.js). The presenter presses the switcher's buttons by keyboard. Everything is fictional.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { chromium } from "playwright-core";
import { ids } from "../../prisma/seed-data.js";
import { createSwitcherServer, readChromeProfiles, REHEARSAL_KIND } from "../../scripts/lib/presenter-switcher.js";
import { hashParticipantPassword } from "../../src/auth/secrets.js";
import { address, facilityKey, web } from "../enrollment-fixture.js";
import { hostedSurface } from "../hosted-fixture.js";
import { team } from "../provider-draft-fixture.js";

const FOLDERS = Object.freeze({ "SR Participant": "Profile 1", "SR Canyon Path editor": "Profile 2", "SR DOC workstation": "Profile 3", "SR SteadRoute reviewer": "Profile 4" });
const PARTICIPANT_PASSWORD = "fictional switcher meadow 31";

it("browser: the switcher opens each workspace in its own profile, reuses active sessions, shows the normal sign-in once they end, and the DOC entry still needs the workstation grant", { timeout: 10 * 60_000 }, async (t) => {
  // Fictional people through the existing enrollment flows; a labeled fixture password for seeded Participant A.
  const w = await web(t);
  const people = await team(w);
  const supervisor = await w.onboard(w.admin.session, address("sup.switcher"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Switcher Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.switcher"), facilityKey("COIII", "saguaro"), "Fictional Switcher Officer");
  await w.approve(supervisor.session, officer.id);
  await w.db.participantCredential.create({ data: { accountId: ids.accounts.participantA, passwordHash: await hashParticipantPassword(PARTICIPANT_PASSWORD) } });
  const doc = await hostedSurface(t, w, "doc");
  const main = await hostedSurface(t, w, "web");

  // The running rehearsal's address file (no secrets) and Chrome's profile list (names only), as the switcher reads them.
  const rehearsal = mkdtempSync(path.join(tmpdir(), "steadroute-switcher-browser-"));
  writeFileSync(path.join(rehearsal, "runtime.json"), JSON.stringify({ kind: REHEARSAL_KIND, web: main.base, doc: doc.base, pid: process.pid }));
  const chromeData = mkdtempSync(path.join(tmpdir(), "steadroute-switcher-browser-chrome-"));
  writeFileSync(path.join(chromeData, "Local State"), JSON.stringify({ profile: { info_cache: Object.fromEntries(Object.entries(FOLDERS).map(([name, folder]) => [folder, { name }])) } }));

  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  t.after(() => browser.close());
  // One context per profile folder; each launch opens a new tab in it, as Chrome does for an already open profile.
  const profiles = {};
  for (const folder of Object.values(FOLDERS)) profiles[folder] = { context: await browser.newContext({ viewport: { width: 1000, height: 900 } }), last: null };
  const launches = [];
  const launch = async (program, args) => {
    assert.equal(args.length, 2);
    const folder = /^--profile-directory=(.+)$/.exec(args[0])[1];
    const page = await profiles[folder].context.newPage();
    const response = await page.goto(args[1]);
    profiles[folder].last = { page, status: response.status() };
    launches.push([folder, new URL(args[1]).pathname]);
    return true;
  };
  const switcher = createSwitcherServer({ dataDir: rehearsal, chromePath: "C:\\fictional\\chrome.exe", readProfiles: () => readChromeProfiles(chromeData), launch });
  const origin = await switcher.listen(0);
  t.after(switcher.close);

  // The presenter's switcher window. Buttons are reached and pressed by keyboard.
  const presenter = await (await browser.newContext({ viewport: { width: 480, height: 900 } })).newPage();
  await presenter.goto(origin + "/");
  await presenter.getByRole("heading", { name: "Rehearsal workspace switcher" }).waitFor();
  assert.equal((await presenter.context().cookies()).length, 0, "the switcher sets no cookie");
  async function press(label, profile) {
    const button = presenter.getByRole("button", { name: label, exact: true });
    const handle = await button.elementHandle();
    for (let i = 0; i < 40 && !(await presenter.evaluate((el) => document.activeElement === el, handle)); i++) await presenter.keyboard.press("Tab");
    assert.equal(await presenter.evaluate((el) => document.activeElement === el, handle), true, `reached ${label} by keyboard`);
    await Promise.all([presenter.waitForResponse((r) => r.request().method() === "POST"), presenter.keyboard.press("Enter")]);
    await presenter.getByRole("status").filter({ hasText: `Opened ${label} in the Chrome profile "${profile}"` }).waitFor();
    return profiles[FOLDERS[profile]].last;
  }
  const heading = (opened) => opened.page.locator("h1").first().innerText();

  // 1. Nobody is signed in: each workspace shows the application's own entry or sign-in in its own profile.
  let opened = await press("Participant", "SR Participant");
  assert.equal(await heading(opened), "Participant access");
  assert.match(await opened.page.locator("main").innerText(), /Use the sign-in link provided by your facility/);
  opened = await press("Participant sign-in (Saguaro)", "SR Participant");
  assert.equal(await heading(opened), "Participant sign-in");
  opened = await press("Provider", "SR Canyon Path editor");
  assert.equal(new URL(opened.page.url()).pathname, "/professional");
  await opened.page.getByLabel("Organizational email").waitFor();
  opened = await press("Publication reviewer", "SR SteadRoute reviewer");
  assert.equal(new URL(opened.page.url()).pathname, "/professional");
  await opened.page.getByLabel("Organizational email").waitFor();
  // The DOC profile has no workstation grant yet: the DOC entry refuses it, exactly as it refuses any such browser.
  opened = await press("DOC workstation", "SR DOC workstation");
  assert.equal(opened.status, 403);
  assert.equal(await heading(opened), "DOC workstation required");

  // 2. Each person signs in through the normal pages, in their own profile.
  const participantTab = (await press("Participant sign-in (Saguaro)", "SR Participant")).page;
  await participantTab.getByLabel("DOC number").fill("000417A");
  await participantTab.getByLabel("Password", { exact: true }).fill(PARTICIPANT_PASSWORD);
  await participantTab.getByRole("button", { name: "Sign in" }).click();
  await participantTab.getByRole("heading", { name: "My workspace" }).waitFor();
  // Labeled fixture: the editor's and reviewer's authenticator-verified sessions (made by the fixtures' own sign-in) are
  // placed in their profiles as the hosted web session cookie. The hosted test composition has its own random authenticator
  // key, so an authenticator set up through the fixtures can't be verified on it; professional sign-in itself is covered
  // by test/browser/professional-auth.test.js and test/browser/local-rehearsal.test.js. Nothing about sessions changes.
  for (const [profile, person] of [["SR Canyon Path editor", people.editor], ["SR SteadRoute reviewer", people.reviewer]]) {
    await profiles[FOLDERS[profile]].context.addCookies([{ name: "__Host-steadroute-professional", value: person.session, domain: "127.0.0.1", path: "/", secure: true, httpOnly: true, sameSite: "Strict" }]);
  }
  // The presenter authorizes the DOC profile offscreen (docs/LOCAL_REHEARSAL.md); then the COIII signs in there.
  const station = await profiles[FOLDERS["SR DOC workstation"]].context.newPage();
  await station.goto(doc.base + "/workstation");
  await station.getByLabel("DOC workstation setup secret").first().fill(doc.secret);
  await station.getByRole("button", { name: "Authorize this browser" }).click();
  await station.getByText(/This browser is the authorized demonstration workstation until/).waitFor();
  const docTab = (await press("DOC workstation", "SR DOC workstation")).page;
  assert.equal(await docTab.locator("h1").first().innerText(), "DOC workstation sign-in");
  await docTab.getByLabel("Organizational email").fill(officer.email);
  await docTab.getByLabel("Password", { exact: true }).fill(officer.password);
  await docTab.getByRole("button", { name: "Sign in" }).click();
  await docTab.getByRole("heading", { name: "Facility work queue" }).waitFor();

  // 3. Pressing each button again reuses that profile's active session: no sign-in is shown.
  assert.equal(await heading(await press("Participant", "SR Participant")), "My workspace");
  assert.equal(await heading(await press("Provider", "SR Canyon Path editor")), "Program workspace");
  assert.equal(await heading(await press("Publication reviewer", "SR SteadRoute reviewer")), "Publication review");
  assert.equal(await heading(await press("DOC workstation", "SR DOC workstation")), "Facility work queue");

  // 4. The sessions stay separate: each profile holds only its own person's sign-in, and only the DOC profile the grant.
  const visit = async (profile, url) => {
    const page = await profiles[FOLDERS[profile]].context.newPage();
    const response = await page.goto(url);
    return { status: response.status(), h1: await page.locator("h1").first().innerText(), path: new URL(page.url()).pathname };
  };
  assert.deepEqual(await visit("SR Canyon Path editor", main.base + "/provider/reviews"), { status: 403, h1: "This workspace isn't available", path: "/provider/reviews" }, "the editor is not the reviewer");
  assert.equal((await visit("SR SteadRoute reviewer", main.base + "/participant")).h1, "Participant access", "the participant's sign-in is not in the reviewer's profile");
  assert.equal((await visit("SR Participant", main.base + "/provider")).path, "/professional", "no professional session in the participant's profile");
  for (const profile of ["SR Participant", "SR Canyon Path editor", "SR SteadRoute reviewer"]) {
    const refused = await visit(profile, doc.base + "/professional");
    assert.deepEqual([refused.status, refused.h1], [403, "DOC workstation required"], `${profile} has no workstation grant`);
  }
  const names = async (profile) => (await profiles[FOLDERS[profile]].context.cookies()).map((c) => c.name).sort();
  assert.ok((await names("SR DOC workstation")).includes("__Host-steadroute-doc-workstation"));
  for (const profile of ["SR Participant", "SR Canyon Path editor", "SR SteadRoute reviewer"]) assert.equal((await names(profile)).includes("__Host-steadroute-doc-workstation"), false, profile);

  // 5. After the idle limits (participant 5 minutes, professional 15), each button shows the normal sign-in again.
  w.advance(16 * 60_000);
  opened = await press("Participant", "SR Participant");
  assert.equal(await heading(opened), "Participant access");
  assert.match(await opened.page.locator("main").innerText(), /Your session ended\. Sign in again to continue\./);
  for (const [label, profile] of [["Provider", "SR Canyon Path editor"], ["Publication reviewer", "SR SteadRoute reviewer"]]) {
    opened = await press(label, profile);
    assert.equal(new URL(opened.page.url()).pathname, "/professional", label);
    await opened.page.getByLabel("Organizational email").waitFor();
  }
  opened = await press("DOC workstation", "SR DOC workstation");
  assert.equal(await heading(opened), "DOC workstation sign-in", "the grant is still current, so the DOC sign-in shows");

  // Every launch named one of the four profile folders and one of the documented addresses; nothing else was opened.
  assert.ok(launches.every(([folder, pathname]) => Object.values(FOLDERS).includes(folder) && ["/participant", "/provider", "/provider/reviews", "/professional", `/participant/sign-in/${ids.facilities.saguaro}`].includes(pathname)));
});
