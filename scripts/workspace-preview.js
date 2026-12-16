import { rm } from "node:fs/promises";
import path from "node:path";
import { PROJECT_ROOT } from "../src/config.js";
import { SAGUARO_ID, readState, startRehearsal } from "./lib/rehearsal.js";
import { openWorkspaceBrowser } from "./lib/workspace-browser.js";
import { CANYON_LOCATION, previewPreparation } from "./lib/preview-application.js";

const check = process.argv.includes("--check");
// This preview owns its fictional data. The ordinary rehearsal and its pending participant stay separate.
const dataDir = path.join(PROJECT_ROOT, ".rehearsal", check ? "workspace-preview-check" : "workspace-preview");
let rehearsal;
let preview;
let stopping;

function stop() {
  stopping ??= (async () => {
    await preview?.browser.close().catch(() => {});
    await rehearsal?.stop();
  })();
  return stopping;
}

try {
  // The check owns its own throwaway fictional data, so each run starts from the same state.
  if (check) await rm(dataDir, { recursive: true, force: true });
  console.log("Opening SteadRoute's local workspace preview…");
  rehearsal = await startRehearsal({ dataDir, webPort: 0, docPort: 0, say: console.log });
  const state = readState(rehearsal.paths);
  let example = null;
  // The fictional application example (scripts/lib/preview-application.js) is made ready before any window opens. Each
  // step runs once and is recorded in this preview's private state, so a later change (a setting turned off) is kept;
  // an unfinished step is resumed. Existing preview work is kept.
  const prepare = previewPreparation({ rehearsal, state, say: console.log, onResult: (result) => { example = result; } });
  preview = await openWorkspaceBrowser({ urls: rehearsal.urls, state, headless: check, prepare });
  if (check) {
    for (const id of ["editor", "coiii", "participant", "reviewer"]) {
      if (!(await preview.open(id))) throw new Error(`Workspace check failed: ${id}`);
      console.log(`Workspace check passed: ${id}`);
    }
    const pages = preview.browser.contexts().flatMap((context) => context.pages());
    const provider = pages.find((page) => new URL(page.url()).pathname.startsWith("/provider/programs/"));
    const bar = (page) => page.getByRole("navigation", { name: "Demo workspaces" });
    await provider.getByRole("link", { name: "Listing responsibilities" }).first().click();
    await provider.getByRole("link", { name: /^Application form for / }).first().waitFor();
    const listingUrl = provider.url();
    await bar(provider).getByRole("button", { name: "Participant" }).click();
    await bar(provider).getByRole("status").filter({ hasText: /^$/ }).waitFor({ state: "attached" });
    const participant = pages.find((page) => new URL(page.url()).pathname === "/participant");
    await bar(participant).getByRole("button", { name: "Provider" }).click();
    await bar(participant).getByRole("status").filter({ hasText: /^$/ }).waitFor({ state: "attached" });
    if (provider.url() !== listingUrl) throw new Error("Workspace check failed: provider page was not preserved");
    console.log("Workspace check passed: toggle preserves the open provider screen");
    // The application example: the participant's program page offers Start application (or the draft already started).
    if (!example?.ready) throw new Error("Workspace check failed: application example not ready");
    const programPage = await participant.context().newPage();
    await programPage.goto(`${rehearsal.urls.web}/programs/${CANYON_LOCATION}`);
    const action = programPage.locator("[data-application-action] a").first();
    const label = await action.innerText();
    if (!/^(Start application|Continue your application)/.test(label)) throw new Error("Workspace check failed: no application action for the participant");
    if (label.startsWith("Start application")) {
      await Promise.all([programPage.waitForURL(/\/participant\/applications\/new\//), action.click()]);
      await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: /^Start application/ }).click()]);
    } else {
      await Promise.all([programPage.waitForURL(/\/participant\/applications\/[0-9a-f-]{36}$/), action.click()]);
    }
    // An incomplete save on the draft page, then the draft in My workspace.
    await programPage.getByRole("heading", { level: 1, name: "Your application" }).waitFor();
    await programPage.getByLabel("Not sure yet").check();
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Save draft" }).click()]);
    const saved = await programPage.locator("#application-status").innerText();
    if (!/^(Application draft saved\.|There were no changes to save\.)/.test(saved)) throw new Error("Workspace check failed: the application draft was not saved");
    await programPage.goto(`${rehearsal.urls.web}/participant`);
    if (!/Canyon Path Residence[\s\S]*Draft · Not sent/.test(await programPage.locator("section.applications").innerText())) throw new Error("Workspace check failed: the draft is not in My applications");
    console.log("Workspace check passed: the participant starts, saves and finds the fictional application draft");
    // Your information, the review and the planning page are reachable by their links (read only: nothing is saved).
    await Promise.all([programPage.waitForURL(/\/participant\/applications\/[0-9a-f-]{36}$/), programPage.getByRole("link", { name: /^Continue application/ }).first().click()]);
    await Promise.all([programPage.waitForURL(/\/information$/), programPage.getByRole("link", { name: "Review your information" }).click()]);
    await programPage.getByRole("heading", { level: 1, name: "Your information" }).waitFor();
    await programPage.getByRole("group", { name: /^Release date/ }).waitFor();
    await Promise.all([programPage.waitForURL(/\/review$/), programPage.getByRole("link", { name: "Review application" }).click()]);
    await programPage.getByRole("heading", { level: 1, name: "Review your application" }).waitFor();
    if (!/Canyon Path Residence[\s\S]*Application form version \d+/.test(await programPage.locator('[data-review="recipient"]').innerText())) throw new Error("Workspace check failed: the review doesn't name the program and form version");
    // Approval and submission: finish the required answers, confirm the information, approve the exact version, then the
    // Saguaro COIII in the DOC workstation enters it into DOC review. Nothing is delivered to the program.
    const reviewUrl = programPage.url();
    await Promise.all([programPage.waitForURL(/\/participant\/applications\/[0-9a-f-]{36}$/), programPage.getByRole("link", { name: "Back to your application" }).click()]);
    await programPage.locator('input[type="text"]').first().fill("Kingman (fictional)");
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Save draft" }).click()]);
    await Promise.all([programPage.waitForURL(/\/information$/), programPage.getByRole("link", { name: "Review your information" }).click()]);
    await programPage.locator("#information-confirm").check();
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Save your information" }).click()]);
    await programPage.goto(reviewUrl);
    await programPage.getByRole("heading", { level: 1, name: "Review your application" }).waitFor();
    if (!/Nothing is missing/.test(await programPage.locator("main").innerText())) throw new Error("Workspace check failed: the completed application still lists something missing");
    await programPage.locator("#confirm").check();
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Approve this version" }).click()]);
    if (!/^Approved — awaiting staff submission\./.test(await programPage.locator("#application-status").innerText())) throw new Error("Workspace check failed: the application was not approved");
    console.log("Workspace check passed: the participant approves the exact application version");
    const staffPage = preview.browser.contexts().flatMap((context) => context.pages()).find((page) => new URL(page.url()).pathname.startsWith("/staff/queue/"));
    if (!staffPage) throw new Error("Workspace check failed: the DOC workstation page is not open");
    await staffPage.reload();
    await Promise.all([staffPage.waitForURL(/\/applications\/[0-9a-f-]{36}$/), staffPage.getByRole("link", { name: /^Open application submission step/ }).first().click()]);
    if (/Kingman|Not sure yet/.test(await staffPage.locator("main").innerText())) throw new Error("Workspace check failed: the submission step shows the participant's answers");
    await Promise.all([staffPage.waitForLoadState(), staffPage.getByRole("button", { name: "Submit for DOC review" }).click()]);
    if (!/^Submitted .*'s application for DOC review at .* Nothing has been sent to the program\.$/.test(await staffPage.locator("#queue-status").innerText())) throw new Error("Workspace check failed: the COIII's submission was not confirmed");
    await programPage.goto(`${rehearsal.urls.web}/participant`);
    if (!/Canyon Path Residence[\s\S]*Awaiting DOC review/.test(await programPage.locator("section.applications").innerText())) throw new Error("Workspace check failed: the participant doesn't see Awaiting DOC review");
    console.log("Workspace check passed: the Saguaro COIII submits the approved application and the participant sees Awaiting DOC review");
    // DOC review decisions: the COIII holds application review authority (granted by the Saguaro supervisor during preparation).
    // First a return for correction, then the participant's correction, fresh approval and resubmission, then approval for
    // delivery. Nothing is delivered to the program at any point.
    const decide = async (outcome, reason, label) => {
      await staffPage.goto(`${rehearsal.urls.doc}/staff/queue/${SAGUARO_ID}`);
      await Promise.all([staffPage.waitForURL(/\/application-reviews\/[0-9a-f-]{36}$/), staffPage.getByRole("link", { name: /^Open application review/ }).first().click()]);
      const shown = await staffPage.locator("main").innerText();
      if (!/Kingman|Within a month|Not sure yet|Canyon Path Residence/.test(shown)) throw new Error("Workspace check failed: the review doesn't show the submitted version");
      await staffPage.getByLabel("Outcome").selectOption(outcome);
      await staffPage.getByLabel(/^Reason/).fill(reason);
      await staffPage.getByLabel(/^I checked authority/).check();
      await Promise.all([staffPage.waitForLoadState(), staffPage.getByRole("button", { name: "Record review decision" }).click()]);
      if (!new RegExp(`^Decision recorded for .*: ${label}, at .* (?:[Nn]othing has been sent to the program\\.|It was delivered to the program's inbox at .* The program has not acknowledged it yet\\.)$`).test(await staffPage.locator("#queue-status").innerText())) throw new Error("Workspace check failed: the decision was not confirmed for " + label);
    };
    await decide("return", "Fictional preview reason: please name the employer in the city answer.", "Returned for correction");
    await programPage.goto(`${rehearsal.urls.web}/participant`);
    const returned = await programPage.locator("section.applications").innerText();
    if (!/Returned for correction[\s\S]*Fictional preview reason: please name the employer/.test(returned)) throw new Error("Workspace check failed: the participant doesn't see the return and its reason");
    await Promise.all([programPage.waitForURL(/\/review$/), programPage.getByRole("link", { name: /^Open application to correct it/ }).click()]);
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Start a correction" }).click()]);
    await programPage.getByRole("heading", { name: "This is a correction" }).waitFor();
    await programPage.locator('input[type="text"]').first().fill("Kingman, working at a fictional bakery");
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Save draft" }).click()]);
    await Promise.all([programPage.waitForURL(/\/information$/), programPage.getByRole("link", { name: "Review your information" }).click()]);
    const correctionUrl = programPage.url().replace(/\/information$/, "");
    await programPage.locator("#information-confirm").check();
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Save your information" }).click()]);
    await programPage.goto(`${correctionUrl}/review`);
    await programPage.locator("#confirm").check();
    await Promise.all([programPage.waitForLoadState(), programPage.getByRole("button", { name: "Approve this version" }).click()]);
    if (!/^Approved — awaiting staff submission\./.test(await programPage.locator("#application-status").innerText())) throw new Error("Workspace check failed: the correction was not freshly approved");
    await staffPage.goto(`${rehearsal.urls.doc}/staff/queue/${SAGUARO_ID}`);
    await Promise.all([staffPage.waitForURL(/\/applications\/[0-9a-f-]{36}$/), staffPage.getByRole("link", { name: /^Open application submission step/ }).first().click()]);
    await Promise.all([staffPage.waitForLoadState(), staffPage.getByRole("button", { name: "Submit for DOC review" }).click()]);
    if (!/Corrected version/.test(await staffPage.locator("main").innerText())) throw new Error("Workspace check failed: the queue doesn't mark the corrected version");
    await decide("approve", "Fictional preview reason: the corrected answer is complete.", "Approved for delivery");
    await programPage.goto(`${rehearsal.urls.web}/participant`);
    if (!/Delivered · Awaiting the program's acknowledgment[\s\S]*Delivered to the program on /.test(await programPage.locator("section.applications").innerText())) throw new Error("Workspace check failed: the participant doesn't see the delivery awaiting acknowledgment");
    console.log("Workspace check passed: the COIII returns the application, the participant corrects and freshly approves it, and approval for delivery is followed by a delivery the participant sees with its time");
    // The program's intake staff (an ordinary intake assignment) receives exactly that version, opens it (logged) and acknowledges receipt.
    if (!(await preview.open("intake"))) throw new Error("Workspace check failed: intake");
    const intakePage = preview.browser.contexts().flatMap((context) => context.pages()).find((page) => /\/inbox$/.test(new URL(page.url()).pathname));
    if (!intakePage) throw new Error("Workspace check failed: the intake inbox page is not open");
    await intakePage.reload();
    const inboxText = await intakePage.locator("main").innerText();
    if (!/Applications\s+1 delivered · 1 awaiting acknowledgment[\s\S]*Questions\s+0 delivered/.test(inboxText)) throw new Error("Workspace check failed: the inbox doesn't show one delivered application and no questions");
    await Promise.all([intakePage.waitForURL(/\/inbox\/[0-9a-f-]{36}$/), intakePage.getByRole("link", { name: /^Open delivered application/ }).first().click()]);
    const delivered = await intakePage.locator("main").innerText();
    if (!/Kingman, working at a fictional bakery/.test(delivered) || /Fictional preview reason|DOC number|C0007733|0007733/.test(delivered)) throw new Error("Workspace check failed: the delivered item is not exactly the approved version");
    await Promise.all([intakePage.waitForLoadState(), intakePage.getByRole("button", { name: "Acknowledge receipt" }).click()]);
    if (!/acknowledged at .* It is not a reply, an admission decision or an offer\./.test(await intakePage.locator("main").innerText())) throw new Error("Workspace check failed: the acknowledgment was not recorded");
    console.log("Workspace check passed: the intake staff open the delivered application and acknowledge receipt");
    await programPage.goto(`${rehearsal.urls.web}/participant`);
    if (!/Delivered · Program acknowledged receipt[\s\S]*acknowledged receipt on /.test(await programPage.locator("section.applications").innerText())) throw new Error("Workspace check failed: the participant doesn't see the acknowledgment");
    await staffPage.goto(`${rehearsal.urls.doc}/staff/queue/${SAGUARO_ID}`);
    if (!/Delivery: Delivered · Program acknowledged receipt/.test(await staffPage.locator("main").innerText())) throw new Error("Workspace check failed: DOC doesn't see the acknowledgment");
    console.log("Workspace check passed: the participant and DOC see the acknowledged delivery");
    await intakePage.getByRole("link", { name: /^Open delivered application/ }).first().click();
    await intakePage.locator("#category").selectOption({ label: "Offer" });
    await intakePage.locator("#responses summary").click();
    await intakePage.fill('[name="conditions"]', "Attend orientation");
    await intakePage.fill('[name="arrival"]', "Meet at the desk on Monday");
    await intakePage.fill("#response-body", "Preview offer at the listed weekly cost");
    await intakePage.check('#responses input[name="confirm"]');
    await intakePage.getByRole("button", { name: "Send for DOC review" }).click();
    await intakePage.getByText(/Waiting for DOC review/).first().waitFor();
    await staffPage.reload();
    await staffPage.getByRole("link", { name: "Review response", exact: true }).click();
    await staffPage.check('[value="Approved"]');
    await staffPage.fill('[name="reason"]', "Fictional offer reviewed");
    await staffPage.check('[name="confirm"]');
    await staffPage.getByRole("button", { name: "Record decision" }).click();
    await programPage.reload();
    await programPage.locator("section.applications").getByRole("link", { name: /^View application/ }).first().click();
    await programPage.check('#offer [value="Proceed"]');
    await programPage.check('#offer [name="confirm"]');
    await programPage.getByRole("button", { name: "Record response for review" }).click();
    await programPage.getByText(/Your response is waiting/).waitFor();
    await staffPage.goto(`${rehearsal.urls.doc}/staff/queue/${SAGUARO_ID}`);
    await staffPage.getByRole("link", { name: "Review offer response" }).click();
    await staffPage.check('[value="Approved"]');
    await staffPage.fill('[name="reason"]', "Fictional response reviewed");
    await staffPage.check('[name="confirm"]');
    await staffPage.getByRole("button", { name: "Record review" }).click();
    await staffPage.getByRole("link", { name: "Coordinate placement" }).click();
    for (const key of ["participant","provider","external","confirm"]) await staffPage.check(`[name="${key}"]`);
    for (const [key,value] of Object.entries({authorization:"Fictional authorization for preview only",arrangements:"Confirm bus time",cost:"Unknown",arrival:"Monday morning"})) await staffPage.fill(`[name="${key}"]`,value);
    await staffPage.getByRole("button", { name: "Record coordinated placement" }).click();
    await staffPage.getByText("Transportation: Pending").first().waitFor();
    await programPage.goto(`${rehearsal.urls.web}/participant`);
    await programPage.getByText(/Transportation: Pending/).first().waitFor();
    await intakePage.reload();
    await intakePage.getByText(/Participant chose Proceed/).first().waitFor();
    console.log("Workspace check passed: reviewed offer, Proceed, placement and pending transportation");
    await Promise.all([programPage.waitForURL(/\/participant\/planning$/), programPage.getByRole("link", { name: "Update planning information" }).click()]);
    await programPage.getByRole("heading", { level: 1, name: "Your planning information" }).waitFor();
    await programPage.close();
    console.log("Workspace check passed: the participant reaches Your information, the application review and the planning page");
    await stop();
  } else {
    const closed = new Promise((resolve) => preview.browser.once("disconnected", resolve));
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => { void stop(); });
    console.log("Ready. Use the buttons in Chrome. Close the Overview window when finished.");
    await closed;
    await stop();
  }
} catch (error) {
  // API and browser errors can carry request details. Keep the terminal free of fictional credentials too.
  console.error(check && error?.message?.startsWith("Workspace check failed:") ? error.message : "The workspace preview could not start. Check that Chrome is installed and that a preview is not already open.");
  await stop();
  process.exitCode = 1;
}
