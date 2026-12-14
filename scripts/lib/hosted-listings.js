// Adds the additional fictional demonstration listings (prisma/seed-data-showcase.js) to a hosted fictional
// baseline that the H4 initialization command already created. Manual only, like the initialization: it is run by
// scripts/hosted-demo-add-listings.js and by the local preview, never by startup, deployment or tests of other
// features. It only inserts; it never updates, deletes or resets anything.
//
// - A baseline that does not hold the additional listings yet: in ONE transaction, inserts them with every simulated
//   date moved by the same whole number of days the baseline itself was moved by, so their review and confirmation
//   dates keep their spacing with the core listings and expire with them (day 60 on the real clock, PRD section 9).
// - A baseline that already holds all of them: writes nothing and says so.
// - Some but not all present, a database that is not an initialized hosted baseline, a schema that is not current, or
//   a baseline whose listings have already passed day 60: refused before any write.
import * as showcase from "../../prisma/seed-data-showcase.js";
import { applyFixtures } from "../../prisma/seed-apply.js";
import { checkedInMigrationNames } from "../../src/hosted/checks.js";
import { freshnessExpiresAt } from "../../src/catalog/freshness.js";
import { InitializationRefused, classify, guard, recordedOffsetDays, shiftRow } from "./hosted-init.js";
import { hostedDatabaseTlsAccepted } from "../../src/config.js";

// The tables the additional listings fill, with their Prisma delegates, in the order they are written.
const TABLES = Object.freeze({
  organizations: "organization", programs: "program", locations: "location", programLocations: "programLocation",
  listingVersions: "listingVersion", sourceEvidence: "sourceEvidence", listingFacts: "listingFact",
  listingWaitPeriods: "listingWaitPeriod", listingFamilyFacts: "listingFamilyFact", listingEmploymentFacts: "listingEmploymentFact",
  listingTransportFacts: "listingTransportFact", listingAccessibilityFacts: "listingAccessibilityFact",
  listingAidFacts: "listingAidFact", listingReentryFacts: "listingReentryFact",
});
// Every other table applyFixtures writes, left empty.
const OTHER_TABLES = ["agencies", "facilities", "accounts", "locationConfidentialDetails", "participantProfiles", "accessAssignments", "participantCapabilities", "participantCapabilityChanges"];

export function additionalListingFixtures(days) {
  const data = Object.fromEntries(OTHER_TABLES.map((table) => [table, []]));
  for (const table of Object.keys(TABLES)) data[table] = showcase[table].map((row) => shiftRow(row, days));
  return data;
}

async function presence(db, data) {
  let wanted = 0;
  let present = 0;
  for (const [table, delegate] of Object.entries(TABLES)) {
    const ids = data[table].map((row) => row.id);
    wanted += ids.length;
    present += await db[delegate].count({ where: { id: { in: ids } } });
  }
  return { wanted, present };
}

export async function addDemoListings({ db, clock = () => new Date(), check = false, expected = checkedInMigrationNames() }) {
  await guard(db, expected);
  const state = await classify(db);
  if (state.state !== "initialized") throw new InitializationRefused("This database is not an initialized hosted fictional baseline, so no listings were added. Initialize it first (npm run hosted-demo:init). Nothing was written.");
  const days = await recordedOffsetDays(db);
  if (days === null) throw new InitializationRefused("The baseline's dates are not a whole-day move of the seed's, so the additional listings cannot be dated to match. Nothing was written.");
  const data = additionalListingFixtures(days);
  const now = clock();

  const before = await presence(db, data);
  if (before.present === before.wanted) return { status: "present", written: false, listings: showcase.listingVersions.length };
  if (before.present !== 0) throw new InitializationRefused(`Some of the additional listings' records are already present (${before.present} of ${before.wanted}). Nothing was written; resolve this by hand.`);

  const stale = data.listingVersions.filter((version) => { const expires = freshnessExpiresAt(version); return !expires || +expires <= +now; });
  if (stale.length > 0) throw new InitializationRefused("The baseline's listings have already passed day 60 on the real clock, so new listings would leave search at once. A fresh baseline needs a separately authorized reset. Nothing was written.");

  if (check) return { status: "ready", written: false, listings: showcase.listingVersions.length };

  try {
    await db.$transaction(async (tx) => {
      await applyFixtures(tx, data, { insertOnly: true });
      const after = await presence(tx, data);
      if (after.present !== after.wanted) throw new InitializationRefused("The new listings failed verification, so nothing was written.");
    }, { timeout: 60000 });
  } catch (error) {
    if (error?.code === "P2002") throw new InitializationRefused("Another writer created one of these records while this command was running. The transaction was rolled back, so nothing was written.");
    throw error;
  }
  return { status: "added", written: true, listings: showcase.listingVersions.length };
}

export function reportLines(report) {
  if (report.status === "present") return [`This baseline already holds the ${report.listings} additional fictional listings. Nothing was written.`];
  if (report.status === "ready") return [`The baseline is ready for ${report.listings} additional fictional listings. Run without --check to add them. Nothing was written.`];
  return [`Added ${report.listings} additional fictional listings (transitional housing and sober living), dated to match the baseline.`];
}

export const USAGE = "Usage: npm run hosted-demo:add-listings -- --target <database name> [--check]";

// The command-line behavior as a function: 0 done, 1 refused or failed, 2 refused before connecting.
export async function runAddListings({ argv, env, stdout, stderr, connect, clock }) {
  const options = { target: null, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") options.check = true;
    else if (arg === "--target" && i + 1 < argv.length && !argv[i + 1].startsWith("--")) options.target = argv[++i];
    else if (arg.startsWith("--target=")) options.target = arg.slice("--target=".length);
    else { stderr.write(`Add listings refused: argument ${i + 1} is not recognized. ${USAGE}\nNothing was written.\n`); return 2; }
  }
  const refuse = (message) => { stderr.write(`Add listings refused: ${message}\nNothing was written.\n`); return 2; };
  if (!options.target) return refuse(`name the target database with --target. ${USAGE}`);
  if (env.DEPLOYMENT_PROFILE !== "hosted-fictional-demo") return refuse("set DEPLOYMENT_PROFILE=hosted-fictional-demo in this command's environment to confirm the hosted fictional demonstration target.");
  const value = env.DATABASE_URL?.trim();
  if (!value) return refuse("DATABASE_URL is not set in this command's environment. This command does not read .env.");
  let url;
  try { url = new URL(value); } catch { return refuse("DATABASE_URL is not a PostgreSQL connection URL. (Its value is not shown.)"); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) return refuse("DATABASE_URL is not a PostgreSQL connection URL. (Its value is not shown.)");
  if (decodeURIComponent(url.pathname.replace(/^\//, "")) !== options.target) return refuse("--target does not match the database named in DATABASE_URL.");
  if (!hostedDatabaseTlsAccepted(url)) return refuse("DATABASE_URL must use exactly one sslmode=verify-full, as the hosted profile requires.");

  stdout.write(`Additional fictional listings${options.check ? " (check only; nothing will be written)" : ""}. Target database: ${options.target}.\n`);
  try {
    const db = await connect(value);
    const report = await addDemoListings({ db, check: options.check, ...(clock && { clock }) });
    stdout.write(`${reportLines(report).join("\n")}\n`);
    return 0;
  } catch (error) {
    if (error instanceof InitializationRefused) stderr.write(`Add listings refused: ${error.message}\n`);
    else stderr.write(`Add listings could not complete (${error?.name ?? "Error"}${error?.code ? `, ${error.code}` : ""}). A transaction that did not finish was rolled back; nothing was partly written.\n`);
    return 1;
  }
}
