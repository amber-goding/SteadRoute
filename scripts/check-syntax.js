// Syntax-checks every project JavaScript file with `node --check`.
// Skips dependencies and the generated Prisma client.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { PROJECT_ROOT } from "../src/config.js";

const ROOTS = ["src", "scripts", "prisma", "test", "public"];
const SKIP = new Set([path.join(PROJECT_ROOT, "src", "generated")]);

function* jsFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (SKIP.has(full)) continue;
    if (entry.isDirectory()) yield* jsFiles(full);
    else if (entry.name.endsWith(".js")) yield full;
  }
}

const files = [path.join(PROJECT_ROOT, "prisma.config.js")];
for (const root of ROOTS) {
  files.push(...jsFiles(path.join(PROJECT_ROOT, root)));
}

let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    failed += 1;
    process.stderr.write(`${path.relative(PROJECT_ROOT, file)}\n${result.stderr}\n`);
  }
}

console.log(`Syntax check: ${files.length - failed}/${files.length} files passed.`);
process.exitCode = failed > 0 ? 1 : 0;
