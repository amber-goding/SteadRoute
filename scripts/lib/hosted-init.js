// Initialization of the hosted fictional demonstration database (deployment plan H4; D2, D7). Manual only: it is run
// by scripts/hosted-demo-init.js and never by startup, deployment or tests of other features. It never deletes,
// resets or rewrites existing data.
//
// What one run does, on a dedicated database that `prisma migrate deploy` has already brought up to date:
// - Fresh database (no rows in any application table): in ONE transaction, creates the fictional baseline from the
//   seed fixtures with every simulated date moved by the same whole number of days, so the baseline's review,
//   evidence, confirmation, enrollment and grant dates keep their spacing and end shortly before the run; sets the
//   fictional facility settings (Saguaro inquiries on and applications off, Mesquite both on); records the one
//   setup-command administrator grant and that administrator's password credential; then verifies the result. Any
//   failed check rolls the whole transaction back. The administrator completes authenticator setup through the
//   ordinary hosted web sign-in (D2), never here.
// - A database this command already initialized: writes nothing. It verifies what rehearsal cannot legitimately
//   change and reports the baseline state. Rehearsal work, credentials and the original fixture dates are preserved
//   because nothing is written; the administrator password is not asked for.
// - Anything else (records but no hosted baseline, for example the development seed, or any record not marked
//   fictional, or a schema that is not current): refused before any write.
//
// The day-60 freshness rule is unchanged. The baseline is fresh when created and expires on the real clock, like any
// listing (PRD section 9). A later presentation needs a separately authorized reset (D7), which this command never does.
import * as fixtures from "../../prisma/seed-data.js";
import { applyFixtures } from "../../prisma/seed-apply.js";
import { checkedInMigrationNames, migrationStatus, nonFictionalCounts } from "../../src/hosted/checks.js";
import { freshnessExpiresAt } from "../../src/catalog/freshness.js";
import { hashParticipantPassword, validProfessionalPassword } from "../../src/auth/secrets.js";
import { isCommonPassword } from "../../src/auth/password-policy.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// The instant the seed fixtures describe ("as of"): one day after the latest seeded event (a capability change on
// November 20, 2026 at 16:00 UTC). The baseline moves every fixture date by the whole days between this instant and
// the run, so the latest simulated event lands at least a day before the run and times of day stay as written.
export const SEED_AS_OF = new Date("2026-11-21T16:00:00.000Z");

// Identifies the one setup-command grant this command records. A database whose setup-command grant has any other
// reference (the development seed's included) is not a hosted baseline and is refused.
export const HOSTED_BASELINE_REFERENCE = "Fictional hosted demo baseline from the H4 initialization command. Simulated dates; no real verification was performed.";

export const ADMINISTRATOR_ID = fixtures.ids.accounts.administrator;
export const ADMINISTRATOR_EMAIL = fixtures.accounts.find((account) => account.id === ADMINISTRATOR_ID).organizationalEmail;

// The fictional facility settings for the walkthrough. Facility settings management is not built, so the baseline
// sets them once; a repeat run does not change them.
export const FACILITY_SETTINGS = Object.freeze({
  [fixtures.ids.facilities.saguaro]: Object.freeze({ inquiriesEnabled: true, applicationsEnabled: false }),
  [fixtures.ids.facilities.mesquite]: Object.freeze({ inquiriesEnabled: true, applicationsEnabled: true }),
});

// The fixture tables applyFixtures writes, with their Prisma delegate names.
const TABLES = Object.freeze({
  agencies: "agency", facilities: "facility", accounts: "account", organizations: "organization", programs: "program",
  locations: "location", locationConfidentialDetails: "locationConfidentialDetail", programLocations: "programLocation",
  listingVersions: "listingVersion", listingFacts: "listingFact", listingWaitPeriods: "listingWaitPeriod",
  listingFamilyFacts: "listingFamilyFact", listingEmploymentFacts: "listingEmploymentFact",
  listingTransportFacts: "listingTransportFact", listingAccessibilityFacts: "listingAccessibilityFact",
  listingAidFacts: "listingAidFact", listingReentryFacts: "listingReentryFact", sourceEvidence: "sourceEvidence",
  participantProfiles: "participantProfile", accessAssignments: "accessAssignment",
  participantCapabilities: "participantCapability", participantCapabilityChanges: "participantCapabilityChange",
});

export class InitializationRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "InitializationRefused";
  }
}

// Whole days from the seed's "as of" instant to `now`, rounded down.
export function baselineOffsetDays(now) {
  if (!(now instanceof Date) || Number.isNaN(+now)) throw new TypeError("A valid `now` Date is required.");
  return Math.floor((+now - +SEED_AS_OF) / DAY_MS);
}

const shift = (value, days) => (value instanceof Date ? new Date(+value + days * DAY_MS) : value);
export function shiftRow(row, days) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, shift(value, days)]));
}

// The seed fixtures as the hosted baseline: every Date field (simulated review, evidence, confirmation, enrollment,
// grant, capability and release dates) moved by `days`, the facility settings applied, and the administrator's
// setup-command grant attributed to this command. IDs and every other value are the seed's own. The rows' created
// and updated columns are not fixture fields: they record when the rows were actually written.
export function hostedBaselineFixtures(days, data = fixtures) {
  const shifted = {};
  for (const table of Object.keys(TABLES)) shifted[table] = data[table].map((row) => shiftRow(row, days));
  shifted.facilities = shifted.facilities.map((row) => ({ ...row, ...FACILITY_SETTINGS[row.id] }));
  shifted.accessAssignments = shifted.accessAssignments.map((row) => (row.grantSource === "SETUP_COMMAND"
    ? { ...row, verificationReference: HOSTED_BASELINE_REFERENCE } : row));
  return { ...data, ...shifted };
}

// The administrator passphrase rule (professional accounts: 12 to 64 characters, not a known common password).
export function administratorPasswordProblem(password) {
  if (typeof password !== "string" || !validProfessionalPassword(password)) return "Choose an administrator passphrase of 12 to 64 characters.";
  if (isCommonPassword(password)) return "That passphrase is too common. Choose another.";
  return null;
}

// Row counts of every application table in the connection's current schema (Prisma's migration history excluded).
async function tableRowCounts(db) {
  const tables = await db.$queryRaw`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename`;
  const counts = {};
  for (const { name } of tables) {
    const [{ count }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM "${name.replaceAll('"', '""')}"`);
    counts[name] = Number(count);
  }
  return counts;
}

// "fresh", "initialized" or "foreign", with the reason for "foreign". Read-only.
export async function classify(db) {
  const setup = await db.accessAssignment.findMany({ where: { grantSource: "SETUP_COMMAND" }, select: { accountId: true, verificationReference: true } });
  if (setup.length === 1 && setup[0].accountId === ADMINISTRATOR_ID && setup[0].verificationReference === HOSTED_BASELINE_REFERENCE) {
    return { state: "initialized" };
  }
  if (setup.length > 0) {
    return { state: "foreign", reason: "It already has a setup-command administrator grant that this command did not record (for example, from the development seed)." };
  }
  const counts = await tableRowCounts(db);
  const occupied = Object.entries(counts).filter(([, count]) => count > 0).map(([name]) => name);
  if (occupied.length > 0) return { state: "foreign", reason: `It already holds rows (${occupied.length} table(s): ${occupied.join(", ")}) but no hosted baseline.` };
  return { state: "fresh", tables: Object.keys(counts).length };
}

// Checks every run makes before deciding anything: the schema is current and every record is fictional.
export async function guard(db, expected) {
  const migrations = await migrationStatus(db, expected);
  if (!migrations.current) {
    const parts = [];
    if (migrations.missing > 0) parts.push(`${migrations.missing} checked-in migration(s) not applied`);
    if (migrations.unfinished > 0) parts.push(`${migrations.unfinished} failed or unfinished migration(s)`);
    throw new InitializationRefused(`The database schema is not current (${parts.join("; ")}). Apply the migrations first (npm run db:migrate).`);
  }
  const found = Object.entries(await nonFictionalCounts(db)).filter(([, count]) => count > 0);
  if (found.length > 0) {
    throw new InitializationRefused(`The database contains records not marked fictional (${found.map(([table, count]) => `${table}: ${count}`).join(", ")}). Only a dedicated fictional demonstration database can be initialized.`);
  }
}

const iso = (date) => (date instanceof Date ? date.toISOString() : String(date));
const sameInstant = (a, b) => (a === null && b === null) || (a instanceof Date && b instanceof Date && +a === +b);

// The fixture rows that are missing, per table.
async function missingFixtures(db, baseline) {
  const missing = [];
  for (const [table, delegate] of Object.entries(TABLES)) {
    const wanted = baseline[table].map((row) => row.id);
    const present = await db[delegate].count({ where: { id: { in: wanted } } });
    if (present !== wanted.length) missing.push(`${table}: ${wanted.length - present} of ${wanted.length} baseline rows missing`);
  }
  return missing;
}

// Simulated dates rehearsal never changes: each fixture listing version's review and publication, each evidence
// review, and each fixture grant. They must equal the baseline's.
async function changedFixtureDates(db, baseline) {
  const problems = [];
  const compare = async (table, delegate, fields) => {
    const rows = await db[delegate].findMany({ where: { id: { in: baseline[table].map((row) => row.id) } }, select: { id: true, ...Object.fromEntries(fields.map((f) => [f, true])) } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const expected of baseline[table]) {
      const actual = byId.get(expected.id);
      if (!actual) continue;
      for (const field of fields) {
        if (!sameInstant(actual[field] ?? null, expected[field] ?? null)) problems.push(`${table} ${expected.id}: ${field} is not the baseline's date`);
      }
    }
  };
  await compare("listingVersions", "listingVersion", ["reviewedAt", "publishedAt"]);
  await compare("sourceEvidence", "sourceEvidence", ["reviewedAt", "retrievedAt", "confirmedAt"]);
  await compare("accessAssignments", "accessAssignment", ["grantedAt", "effectiveFrom"]);
  await compare("listingReentryFacts", "listingReentryFact", ["reviewedAt", "supportDatedAt"]);
  return problems;
}

// Fresh-baseline checks, inside the creating transaction: exact contents, coherent dates, settings and the
// administrator's starting state. Returns problem messages (an empty list passes).
async function freshProblems(tx, baseline, now) {
  const problems = [];
  for (const [table, delegate] of Object.entries(TABLES)) {
    const total = await tx[delegate].count();
    if (total !== baseline[table].length) problems.push(`${table}: ${total} rows, expected exactly ${baseline[table].length}`);
  }
  // Every simulated date is in the past.
  for (const table of Object.keys(TABLES)) {
    for (const row of baseline[table]) {
      for (const [field, value] of Object.entries(row)) {
        if (value instanceof Date && field !== "releaseDate" && +value > +now) problems.push(`${table} ${row.id}: ${field} is after the run`);
      }
    }
  }
  // Each published version: reviewed, then published, then confirmed; its evidence and reentry support are no later
  // than its review; it is before day 60 now.
  const versions = await tx.listingVersion.findMany({ where: { id: { in: baseline.listingVersions.map((v) => v.id) } },
    include: { sourceEvidence: true, reentryFact: true } });
  for (const v of versions) {
    if (v.reviewedAt && v.publishedAt && +v.publishedAt < +v.reviewedAt) problems.push(`listing version ${v.id}: published before it was reviewed`);
    if (v.reviewedAt && v.lastValidConfirmationAt && +v.lastValidConfirmationAt < +v.reviewedAt) problems.push(`listing version ${v.id}: confirmed before it was reviewed`);
    for (const e of v.sourceEvidence) {
      for (const field of ["retrievedAt", "confirmedAt", "reviewedAt"]) {
        if (e[field] && v.reviewedAt && +e[field] > +v.reviewedAt) problems.push(`evidence ${e.id}: ${field} is after its version's review`);
      }
    }
    if (v.reentryFact && v.reviewedAt && +v.reentryFact.supportDatedAt > +v.reviewedAt) problems.push(`reentry fact ${v.reentryFact.id}: support is dated after the review`);
    if (v.status === "PUBLISHED") {
      const expires = freshnessExpiresAt(v);
      if (!expires || +expires <= +now) problems.push(`listing version ${v.id}: not before day 60 at initialization`);
    }
  }
  // Grants follow the authority chain in time: a grantor's own grant is effective before the grant it makes.
  const grants = await tx.accessAssignment.findMany({ where: { id: { in: baseline.accessAssignments.map((a) => a.id) } } });
  const grantedAtOf = new Map();
  for (const a of grants) if (a.status === "ACTIVE") grantedAtOf.set(a.accountId, Math.min(grantedAtOf.get(a.accountId) ?? Infinity, +a.grantedAt));
  for (const a of grants) {
    if (a.grantedById && !(grantedAtOf.get(a.grantedById) < +a.grantedAt)) problems.push(`assignment ${a.id}: granted before its grantor held a grant`);
    if (a.revokedAt && +a.revokedAt <= +a.grantedAt) problems.push(`assignment ${a.id}: revoked before it was granted`);
  }
  // Facility settings.
  for (const [id, expected] of Object.entries(FACILITY_SETTINGS)) {
    const facility = await tx.facility.findUnique({ where: { id }, select: { inquiriesEnabled: true, applicationsEnabled: true } });
    if (facility?.inquiriesEnabled !== expected.inquiriesEnabled || facility?.applicationsEnabled !== expected.applicationsEnabled) problems.push(`facility ${id}: settings are not the baseline's`);
  }
  // Participant C is pending staff-assisted activation, with no password and no code.
  const c = await tx.account.findUnique({ where: { id: fixtures.ids.accounts.participantC }, include: { participantCredential: true } });
  if (c?.status !== "PENDING" || c.activatedAt || c.participantCredential) problems.push("Participant C is not pending activation without a password");
  if (await tx.participantAccessCode.count() !== 0) problems.push("participant activation or reset codes exist");
  if (await tx.participantCredential.count() !== 0) problems.push("participant passwords exist");
  // The administrator holds the only professional credential, with no authenticator yet and no proof in use.
  const credentials = await tx.professionalCredential.findMany();
  if (credentials.length !== 1 || credentials[0].accountId !== ADMINISTRATOR_ID) problems.push("the administrator's must be the only professional credential");
  else if (credentials[0].authenticatorCiphertext || credentials[0].confirmedAt) problems.push("the administrator's authenticator must be set up through hosted web sign-in");
  for (const [name, delegate] of [["recovery codes", "professionalRecoveryCode"], ["sign-in challenges", "professionalChallenge"], ["professional sessions", "professionalSession"], ["workstation grants", "workstationGrant"], ["enrollment cases", "professionalAccessCase"]]) {
    if (await tx[delegate].count() !== 0) problems.push(`${name} exist in a new baseline`);
  }
  return problems;
}

// The baseline's current state for the report. Read-only.
async function describe(db, baseline, now) {
  const facilities = await db.facility.findMany({ where: { id: { in: Object.keys(FACILITY_SETTINGS) } }, select: { code: true, inquiriesEnabled: true, applicationsEnabled: true }, orderBy: { code: "asc" } });
  const onOff = (value) => (value ? "on" : "off");
  const published = await db.listingVersion.findMany({ where: { status: "PUBLISHED", id: { in: baseline.listingVersions.map((v) => v.id) } }, select: { lastValidConfirmationAt: true } });
  const expiries = published.map((v) => freshnessExpiresAt(v)).filter(Boolean).sort((a, b) => a - b);
  const credential = await db.professionalCredential.findUnique({ where: { accountId: ADMINISTRATOR_ID }, select: { confirmedAt: true } });
  const c = await db.account.findUnique({ where: { id: fixtures.ids.accounts.participantC }, select: { status: true } });
  return {
    facilities: facilities.map((f) => `${f.code}: inquiries ${onOff(f.inquiriesEnabled)}, applications ${onOff(f.applicationsEnabled)}`),
    publishedFixtureListings: published.length,
    freshFixtureListings: expiries.filter((date) => +date > +now).length,
    earliestExpiry: expiries[0] ?? null,
    administrator: !credential ? "no credential" : credential.confirmedAt ? "password set; authenticator confirmed" : "password set; authenticator setup pending (complete it through hosted web sign-in)",
    participantC: c?.status ?? "missing",
  };
}

// The baseline offset a database was initialized with, read from the setup-command grant's simulated date.
export async function recordedOffsetDays(db) {
  const grant = await db.accessAssignment.findFirst({ where: { grantSource: "SETUP_COMMAND" }, select: { grantedAt: true } });
  const seeded = fixtures.accessAssignments.find((a) => a.grantSource === "SETUP_COMMAND").grantedAt;
  const days = (+grant.grantedAt - +seeded) / DAY_MS;
  return Number.isInteger(days) ? days : null;
}

// Runs the initialization. `db` is a Prisma client on the target database; `readAdminPassword` is called only when a
// fresh baseline will be created (never on a repeat run or with `check`). Returns a report; throws
// InitializationRefused, before any write, for an unsafe or unexpected target.
export async function initializeHostedDemo({ db, clock = () => new Date(), readAdminPassword, check = false, expected = checkedInMigrationNames(), hashPassword = hashParticipantPassword }) {
  await guard(db, expected);
  const before = await classify(db);
  if (before.state === "foreign") throw new InitializationRefused(`This database is not a fresh or initialized hosted fictional baseline. ${before.reason} Use a dedicated database: create it, apply the migrations, then run this command. Nothing was written.`);

  if (before.state === "initialized") {
    const days = await recordedOffsetDays(db);
    const problems = [];
    if (days === null) problems.push("the setup-command grant's date is not a whole-day move of the seed's");
    const baseline = hostedBaselineFixtures(days ?? 0);
    problems.push(...await missingFixtures(db, baseline));
    if (days !== null) problems.push(...await changedFixtureDates(db, baseline));
    const credentials = await db.professionalCredential.count({ where: { accountId: ADMINISTRATOR_ID } });
    if (credentials !== 1) problems.push("the administrator has no password credential");
    const administratorGrants = await db.accessAssignment.count({ where: { accountId: ADMINISTRATOR_ID, permissionGroup: "ADMINISTRATOR" } });
    if (administratorGrants !== 1) problems.push(`the administrator has ${administratorGrants} administrator grants, expected 1`);
    const now = clock();
    return { status: "verified", written: false, problems, offsetDays: days, anchor: days === null ? null : new Date(+SEED_AS_OF + days * DAY_MS), ...await describe(db, baseline, now) };
  }

  if (check) return { status: "fresh", written: false, problems: [], tables: before.tables };

  if (typeof readAdminPassword !== "function") throw new InitializationRefused("A fresh baseline needs the administrator passphrase. Nothing was written.");
  const password = await readAdminPassword();
  const problem = administratorPasswordProblem(password);
  if (problem) throw new InitializationRefused(`${problem} Nothing was written.`);
  const passwordHash = await hashPassword(password);

  const now = clock();
  const days = baselineOffsetDays(now);
  const baseline = hostedBaselineFixtures(days);
  try {
    await db.$transaction(async (tx) => {
      // Serializes concurrent runs: the second waits here, then finds the first one's baseline and stops.
      await tx.$executeRaw`LOCK TABLE access_assignments IN SHARE ROW EXCLUSIVE MODE`;
      const current = await classify(tx);
      if (current.state !== "fresh") throw new InitializationRefused("The database changed while this command was starting, so nothing was written. Run the command again to verify it.");
      // Insert only: a fixture ID that another writer creates meanwhile (outside this lock) fails the insert and rolls
      // the whole transaction back, leaving that writer's row as it is. An upsert would overwrite it.
      await applyFixtures(tx, baseline, { insertOnly: true });
      await tx.professionalCredential.create({ data: { accountId: ADMINISTRATOR_ID, passwordHash } });
      const problems = [...await missingFixtures(tx, baseline), ...await freshProblems(tx, baseline, now)];
      if (problems.length > 0) {
        throw new InitializationRefused(`The new baseline failed verification, so nothing was written:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
      }
    }, { timeout: 60000 });
  } catch (error) {
    if (error?.code === "P2002") {
      throw new InitializationRefused("Another writer created a record with one of the baseline's IDs while this command was running. The baseline transaction was rolled back, so nothing was written and that record was left as it is. Run the command again (or with --check) to see the database's state.");
    }
    throw error;
  }
  return { status: "initialized", written: true, problems: [], offsetDays: days, anchor: new Date(+SEED_AS_OF + days * DAY_MS), ...await describe(db, baseline, now) };
}

// Report lines safe to print: no passphrase, hash, connection detail or token.
export function reportLines(report) {
  if (report.status === "fresh") return [`The database is migrated, fictional-only and empty (${report.tables} application tables). Running without --check will create the baseline. Nothing was written.`];
  const lines = [report.status === "initialized"
    ? "Created the hosted fictional baseline and the first administrator's password credential."
    : "This database already holds the hosted fictional baseline. Nothing was written; rehearsal work, credentials and fixture dates are unchanged."];
  if (report.anchor) lines.push(`Simulated dates: the seed's dates moved by ${report.offsetDays} day(s) (the seed's "as of" instant becomes ${iso(report.anchor)}).`);
  lines.push(`Fixture listings published: ${report.publishedFixtureListings}; before day 60 now: ${report.freshFixtureListings}.`);
  if (report.earliestExpiry) lines.push(`Earliest day-60 expiry of a fixture listing: ${iso(report.earliestExpiry)}. Normal expiry applies; a later presentation needs a separately authorized reset.`);
  lines.push(`Facility settings: ${report.facilities.join("; ")}.`);
  lines.push(`Participant C: ${report.participantC}.`);
  lines.push(`Administrator (${ADMINISTRATOR_EMAIL}): ${report.administrator}.`);
  if (report.problems.length > 0) lines.push(`Verification found ${report.problems.length} problem(s):`, ...report.problems.map((p) => `  - ${p}`));
  else lines.push("Verification passed.");
  return lines;
}
