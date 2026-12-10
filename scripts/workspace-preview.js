import path from "node:path";
import { PROJECT_ROOT } from "../src/config.js";
import { readState, startRehearsal } from "./lib/rehearsal.js";
import { openWorkspaceBrowser } from "./lib/workspace-browser.js";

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
  console.log("Opening SteadRoute's local workspace preview…");
  rehearsal = await startRehearsal({ dataDir, webPort: 0, docPort: 0, say: console.log });
  preview = await openWorkspaceBrowser({ urls: rehearsal.urls, state: readState(rehearsal.paths), headless: check });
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
