// Manual: adds the additional fictional listings to an already initialized hosted fictional demonstration database.
//
//   npm run hosted-demo:add-listings -- --target <database name> [--check]
//
// Reads DATABASE_URL and DEPLOYMENT_PROFILE from the process environment only (never .env). Inserts only. See
// scripts/lib/hosted-listings.js for exactly what it does and when it refuses.
import { createPrismaClient } from "../src/db.js";
import { runAddListings } from "./lib/hosted-listings.js";

const clients = [];
const code = await runAddListings({
  argv: process.argv.slice(2), env: process.env, stdout: process.stdout, stderr: process.stderr,
  connect: async (url) => { const client = await createPrismaClient(url); clients.push(client); return client; },
});
for (const client of clients) await client.$disconnect().catch(() => {});
process.exit(code);
