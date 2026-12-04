// Repeatable fictional development seed. Run with `npm run db:seed` after
// `npm run db:migrate`. It upserts fixed IDs, so running it twice leaves the
// same records. It never deletes or resets data.
//
// Safety guards:
// - refuses to run when NODE_ENV is production;
// - refuses to run when the database already holds records not marked
//   fictional (so it cannot mix demo data into real data).
import { existsSync } from "node:fs";
import { createPrismaClient } from "../src/db.js";
import * as data from "./seed-data.js";
import { applyFixtures } from "./seed-apply.js";

if (existsSync(".env")) process.loadEnvFile(".env");

function fail(message) {
  process.stderr.write(`Seed refused: ${message}\n`);
  process.exit(1);
}

if (process.env.NODE_ENV === "production") {
  fail("NODE_ENV is production. The fictional seed is for development and demonstration databases only.");
}
if (!process.env.DATABASE_URL) {
  fail("DATABASE_URL is not set. Configure an authorized development database in your untracked .env file.");
}

const prisma = await createPrismaClient(process.env.DATABASE_URL);

try {
  const nonFictional = {
    agencies: await prisma.agency.count({ where: { isFictional: false } }),
    facilities: await prisma.facility.count({ where: { isFictional: false } }),
    accounts: await prisma.account.count({ where: { isFictional: false } }),
    organizations: await prisma.organization.count({ where: { isFictional: false } }),
    locations: await prisma.location.count({ where: { isFictional: false } }),
  };
  const found = Object.entries(nonFictional).filter(([, count]) => count > 0);
  if (found.length > 0) {
    fail(`the database contains records not marked fictional (${found.map(([table, count]) => `${table}: ${count}`).join(", ")}).`);
  }

  const counts = await prisma.$transaction((tx) => applyFixtures(tx, data), { timeout: 30000 });

  process.stdout.write(`Fictional seed applied (upserted by fixed ID):\n${Object.entries(counts).map(([table, count]) => `  ${table}: ${count}`).join("\n")}\n`);
} finally {
  await prisma.$disconnect();
}
