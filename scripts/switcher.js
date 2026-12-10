// The presenter's workspace switcher for the local rehearsal (docs/LOCAL_REHEARSAL.md). Usage:
//
//   npm run demo:switcher                 open the switcher for the rehearsal in .rehearsal/main
//   npm run demo:switcher -- --help       options
//
// Serves one page on 127.0.0.1 with a button per workspace (Participant, Provider, DOC workstation, Publication
// reviewer); each opens that workspace in the presenter's existing Chrome profile for it. See
// scripts/lib/presenter-switcher.js for what it reads and why, and scripts/lib/presenter-switcher-command.js for the
// options. It stores, prints and logs no credentials, and changes nothing in the application. Stop it with Ctrl+C, or by
// typing stop and pressing Enter.
import { createInterface } from "node:readline";
import { SwitcherRefused } from "./lib/presenter-switcher.js";
import { SWITCHER_USAGE, parseSwitcherArguments, startSwitcher } from "./lib/presenter-switcher-command.js";

const out = (line = "") => process.stdout.write(`${line}\n`);
const fail = (line) => process.stderr.write(`${line}\n`);

let options;
try {
  options = parseSwitcherArguments(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof SwitcherRefused)) throw error;
  fail(`The switcher did not start: ${error.message}`);
  process.exit(2);
}
if (options.help) {
  out(SWITCHER_USAGE);
  process.exit(0);
}

let started;
try {
  started = await startSwitcher(options);
} catch (error) {
  fail(`The switcher did not start: ${error instanceof SwitcherRefused ? error.message : `${error?.name ?? "Error"}${error?.code ? `, ${error.code}` : ""}`}`);
  process.exit(1);
}
for (const line of started.lines) out(line);
out("");
out("To stop, press Ctrl+C or type stop and press Enter. The rehearsal keeps running.");

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await started.switcher.close();
  out("Switcher stopped.");
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, shutdown);
const input = createInterface({ input: process.stdin, terminal: false });
input.on("line", (line) => {
  if (line.trim().toLowerCase() === "stop") shutdown();
});
