// The local three-workspace rehearsal (deployment plan H7). Usage:
//
//   npm run demo:rehearse                 start (the first run creates and prepares .rehearsal/main)
//   npm run demo:rehearse -- --help       options
//   npm run demo:rehearse -- --code editor   print the editor's current authenticator code (off the projector)
//
// Starts the hosted web and DOC entries on 127.0.0.1 against one isolated, persistent fictional database. See
// scripts/lib/rehearsal.js for what it does and docs/LOCAL_REHEARSAL.md for the presenter guide. It never reads .env,
// prints a credential or resets a database. Stop it with Ctrl+C, or by typing stop and pressing Enter.
import path from "node:path";
import { createInterface } from "node:readline";
import { PROJECT_ROOT } from "../src/config.js";
import { RehearsalRefused, USAGE, classifyDataDir, parseRehearsalArguments, readState, rehearsalPaths, startRehearsal } from "./lib/rehearsal.js";
import { PreparationFailed, REHEARSAL_PEOPLE, authenticatorCode, codeSecondsLeft } from "./lib/rehearsal-prepare.js";

const out = (line = "") => process.stdout.write(`${line}\n`);
const fail = (line) => process.stderr.write(`${line}\n`);
const shown = (file) => path.relative(PROJECT_ROOT, file).startsWith("..") ? file : path.relative(PROJECT_ROOT, file);

let options;
try {
  options = parseRehearsalArguments(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof RehearsalRefused)) throw error;
  fail(`The rehearsal did not start: ${error.message}`);
  process.exit(2);
}
if (options.help) {
  out(USAGE);
  process.exit(0);
}

if (options.code) {
  // Reads the private state only; works whether or not the rehearsal is running.
  try {
    if (classifyDataDir(options.dataDir) !== "existing") throw new RehearsalRefused(`${options.dataDir} is not a rehearsal folder yet. Start the rehearsal first.`);
    const key = readState(rehearsalPaths(options.dataDir)).people?.[options.code]?.setupKey;
    if (!key) throw new RehearsalRefused(`The ${REHEARSAL_PEOPLE[options.code].label} has no authenticator yet.`);
    out(`${REHEARSAL_PEOPLE[options.code].label}: authenticator code ${authenticatorCode(key)} (a new code appears in ${codeSecondsLeft()} s; this one is still accepted for about 30 s after that). Keep it off the projector.`);
    process.exit(0);
  } catch (error) {
    if (!(error instanceof RehearsalRefused)) throw error;
    fail(error.message);
    process.exit(1);
  }
}

out("SteadRoute local rehearsal (fictional demonstration data only).");
let rehearsal;
try {
  rehearsal = await startRehearsal({ ...options, say: (line) => out(`  ${line}`) });
} catch (error) {
  if (error instanceof RehearsalRefused) {
    fail(`The rehearsal did not start.\n${error.message}`);
  } else if (error instanceof PreparationFailed) {
    fail(`First-time preparation stopped at: ${error.message}`);
    fail(`The rehearsal folder ${options.dataDir} is kept exactly as it is, and the next start will refuse it as incomplete.`);
    fail("Start a new rehearsal with --data <new folder>. Delete the incomplete folder yourself when you no longer need it.");
  } else {
    // Name and code only: driver messages can carry details that do not belong in a terminal.
    fail(`The rehearsal could not start (${error?.name ?? "Error"}${error?.code ? `, ${error.code}` : ""}). See the log in ${shown(rehearsalPaths(options.dataDir).log)} if it exists.`);
  }
  process.exit(1);
}

const { urls, paths } = rehearsal;
out("");
out("Ready.");
out(`  Web entry (participant, provider, reviewer):  ${urls.web}`);
out(`  DOC workstation entry (facility staff):       ${urls.doc}`);
out(`  Presenter guide:      ${shown(path.join(PROJECT_ROOT, "docs", "LOCAL_REHEARSAL.md"))}`);
out(`  Private credentials:  ${shown(paths.credentials)}  (open it off the projector)`);
out(`  Application log:      ${shown(paths.log)}`);
out("");
out("To stop cleanly, press Ctrl+C or type stop and press Enter. The rehearsal data is kept.");

let stopping = false;
async function shutdown(reason) {
  if (stopping) return;
  stopping = true;
  out(`Stopping (${reason})...`);
  const force = setTimeout(() => {
    fail("The rehearsal did not stop within 15 seconds and was ended.");
    process.exit(1);
  }, 15000);
  force.unref();
  try {
    await rehearsal.stop();
    out(`Stopped. The rehearsal data is kept in ${shown(paths.dataDir)}.`);
    process.exit(0);
  } catch (error) {
    fail(`The rehearsal did not stop cleanly (${error?.name ?? "Error"}${error?.code ? `, ${error.code}` : ""}).`);
    process.exit(1);
  }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => shutdown(signal));
// terminal: false keeps the console in its normal mode, so Ctrl+C still reaches the process as SIGINT.
const input = createInterface({ input: process.stdin, terminal: false });
input.on("line", (line) => {
  if (line.trim().toLowerCase() === "stop") shutdown("stop typed");
});
