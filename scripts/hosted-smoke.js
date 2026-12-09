// Read-only smoke check of the two hosted fictional demonstration entries (deployment plan H7, §8 check 10). Usage:
//
//   npm run demo:smoke                                  the running local rehearsal (.rehearsal/main)
//   npm run demo:smoke -- --data <folder>               another running local rehearsal folder
//   npm run demo:smoke -- --web <url> --doc <url>       any two entries (for example the hosted addresses at H8)
//
// Prints one PASS or FAIL line per check and exits 0 only when every check passes. It changes no data: see
// scripts/lib/hosted-smoke.js.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_DATA_DIR, rehearsalPaths } from "./lib/rehearsal-paths.js";
import { runSmoke } from "./lib/hosted-smoke.js";

const USAGE = "Usage: npm run demo:smoke [-- --data <folder> | --web <url> --doc <url>]";
const argv = process.argv.slice(2);
const options = { data: DEFAULT_DATA_DIR, web: null, doc: null };
for (let i = 0; i < argv.length; i += 1) {
  const [arg, value] = [argv[i], argv[i + 1]];
  if (arg === "--help") {
    console.log(USAGE);
    process.exit(0);
  }
  if (!["--data", "--web", "--doc"].includes(arg) || value === undefined || value.startsWith("--")) {
    console.error(`Argument ${i + 1} is not recognized (its text is not shown). ${USAGE}`);
    process.exit(2);
  }
  options[arg.slice(2)] = arg === "--data" ? path.resolve(value) : value;
  i += 1;
}

let targets;
if (options.web || options.doc) {
  try {
    targets = { web: new URL(options.web).origin, doc: new URL(options.doc).origin };
  } catch {
    console.error(`Give both --web and --doc as full addresses. ${USAGE}`);
    process.exit(2);
  }
} else {
  const runtime = rehearsalPaths(options.data).runtime;
  if (!existsSync(runtime)) {
    console.error(`No running rehearsal was found in ${options.data}. Start it with npm run demo:rehearse first, or pass --web and --doc.`);
    process.exit(2);
  }
  const { web, doc } = JSON.parse(readFileSync(runtime, "utf8"));
  targets = { web, doc };
}

console.log(`Smoke check (read-only). Web: ${targets.web}  DOC: ${targets.doc}`);
const results = await runSmoke(targets);
for (const result of results) console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.ok ? "" : `\n      ${result.detail}`}`);
const failed = results.filter((result) => !result.ok).length;
console.log(failed === 0 ? `All ${results.length} checks passed.` : `${failed} of ${results.length} checks failed.`);
process.exitCode = failed === 0 ? 0 : 1;
