// Queries the seeded fictional development records and checks key
// invariants. Usage: npm run db:verify (after db:migrate and db:seed).
// Read-only. Prints person-level detail only for seeded fictional records;
// see scripts/lib/seed-report.js.
import { createPrismaClient } from "../src/db.js";
import * as data from "../prisma/seed-data.js";
import { buildSeedReport } from "./lib/seed-report.js";

if (!process.env.DATABASE_URL) {
  process.stderr.write("DATABASE_URL is not set. Configure an authorized development database in your untracked .env file.\n");
  process.exit(1);
}

const prisma = await createPrismaClient(process.env.DATABASE_URL);
try {
  const { lines, problems } = await buildSeedReport(prisma, data);
  console.log(lines.join("\n"));
  if (problems.length > 0) {
    console.error(`\nVerification found ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    console.log("\nVerification passed: every seeded record is present, only fictional records exist, and the checked invariants hold.");
  }
} finally {
  await prisma.$disconnect();
}
