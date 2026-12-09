// Manual initialization of the hosted fictional demonstration database (deployment plan H4). Usage:
//
//   npm run hosted-demo:init -- --target <database name> [--check]
//
// Reads DATABASE_URL and DEPLOYMENT_PROFILE from the process environment only; it never loads .env, so a local
// development database cannot be picked up by accident. --target must repeat the database name in DATABASE_URL.
// --check reports what a run would do and verifies an initialized baseline, writing nothing. The first administrator's
// passphrase is asked for only when a fresh baseline will be created. See scripts/lib/hosted-init-command.js for the
// inputs and scripts/lib/hosted-init.js for what a run writes. Never run by startup, deployment or a test of another
// feature.
import { createPrismaClient } from "../src/db.js";
import { runCommand } from "./lib/hosted-init-command.js";

const clients = [];
const code = await runCommand({
  argv: process.argv.slice(2), env: process.env, stdin: process.stdin, stdout: process.stdout, stderr: process.stderr,
  connect: async (url) => {
    const client = await createPrismaClient(url);
    clients.push(client);
    return client;
  },
});
for (const client of clients) await client.$disconnect().catch(() => {});
process.exit(code);
