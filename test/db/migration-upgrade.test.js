// Populated-database upgrade rehearsal on real PostgreSQL (deployment plan section 8, item 8; gap G13).
//
// The checked-in migrations are applied to a new disposable schema in stages, with fictional rows that match the schema
// at each stage inserted between them, so every later migration runs over populated tables:
//   stage 1, before 20261206120000_capability_delegations (the only migration that backfills existing rows): accounts,
//     facility assignments, assignment change history (re-validated by 20261208), several capability changes per
//     capability including a same-time tie, and a published listing with seeded waiting periods (re-validated by 20261214);
//   stage 2, before 20261212120000_listing_lifecycle_statuses: a draft that was returned once and resubmitted with a
//     whole-listing confirmation, its edit record, review checks and a reentry fact, so the three migrations that drop and
//     re-add listing_submissions CHECKs validate real rows.
// The rows are written as SQL for the schema of that stage, not by the application code of the commits that introduced
// it: these are the historical backfill cases (the earliest migrations predate the workflows that now write those rows).
// The companion rehearsal that starts from records created by a pinned earlier revision's own workflows is
// test/prior-revision.js (run by test/prior-revision-upgrade.test.js and test/db/prior-revision-upgrade.test.js).
// After the remaining migrations the rehearsal checks the backfill, that no earlier value changed, that every
// constraint is validated, that the schema equals one built from empty, that it has no drift from prisma/schema.prisma,
// and that the current services and the seed work on the upgraded data. Without a usable TEST_DATABASE_URL every case
// reports an explicit skip.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it as runnerIt } from "node:test";
import { fileURLToPath } from "node:url";
import * as seedData from "../../prisma/seed-data.js";
import { applyFixtures } from "../../prisma/seed-apply.js";
import { applyMigrations, migrationNames } from "../../scripts/lib/migrations.js";
import { buildSeedReport } from "../../scripts/lib/seed-report.js";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { createProfessionalAuth } from "../../src/auth/professional-auth.js";
import { createProfessionalDatabaseStore } from "../../src/auth/professional-database.js";
import { passwordOnlyDemoAccounts } from "../../src/auth/professional-enrollment.js";
import { hashParticipantPassword } from "../../src/auth/secrets.js";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { DEMO_AS_OF } from "../../src/catalog/demo-catalog.js";
import { StaffProblem } from "../../src/staff/common.js";
import { createStaffWorkspaces } from "../../src/staff/workspaces.js";
import { createPostgresqlDatabase, testDatabaseTarget } from "../postgresql-harness.js";
import { BACKFILL, COIII_EMAIL, I, LIFECYCLE, STAGE_ONE, STAGE_ONE_TABLES, STAGE_TWO, STAGE_TWO_TABLES, id } from "./upgrade-fixtures.js";

const { url, skip } = testDatabaseTarget();
// Skip each case individually so the runner's summary counts every database check that did not run.
const it = (name, fn) => runnerIt(name, { skip }, fn);
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const rowsOf = async (store, table) => store.query(`SELECT * FROM "${table}" ORDER BY id`);
async function snapshot(store, tables) {
  const out = {};
  for (const table of tables) out[table] = await rowsOf(store, table);
  return out;
}

// The schema's shape from the catalog, with its generated name replaced so two schemas compare equal.
async function shape(store) {
  const queries = {
    columns: `SELECT table_name, column_name, ordinal_position, data_type, udt_name, is_nullable, column_default, character_maximum_length, numeric_precision, numeric_scale, datetime_precision
      FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position`,
    constraints: `SELECT rel.relname AS table_name, con.conname, con.contype, pg_get_constraintdef(con.oid, true) AS definition, con.convalidated
      FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_namespace n ON n.oid = con.connamespace WHERE n.nspname = $1 ORDER BY 1, 2`,
    indexes: `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = $1 ORDER BY 1, 2`,
    triggers: `SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid, true) AS definition, t.tgenabled
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND NOT t.tgisinternal ORDER BY 1, 2`,
    functions: `SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosrc
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 ORDER BY 1, 2`,
    enums: `SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = $1 GROUP BY 1 ORDER BY 1`,
  };
  const out = {};
  for (const [name, text] of Object.entries(queries)) out[name] = await store.query(text, [store.schema]);
  return JSON.parse(JSON.stringify(out).replaceAll(store.schema, "<schema>"));
}

describe("populated database upgrade rehearsal (real PostgreSQL)", () => {
  let upgraded;
  let fresh;
  let beforeOne;
  let beforeTwo;

  before(async () => {
    if (!url) return;
    const names = await migrationNames();
    const [backfill, lifecycle] = [names.indexOf(BACKFILL), names.indexOf(LIFECYCLE)];
    assert.ok(backfill > 0 && lifecycle > backfill, "the staged migrations exist in order");
    upgraded = await createPostgresqlDatabase(url, { label: "upgrade" })();
    await applyMigrations(upgraded.exec, names.slice(0, backfill));
    await upgraded.exec(STAGE_ONE);
    beforeOne = await snapshot(upgraded, STAGE_ONE_TABLES);
    await applyMigrations(upgraded.exec, names.slice(backfill, lifecycle));
    await upgraded.exec(STAGE_TWO);
    beforeTwo = await snapshot(upgraded, STAGE_TWO_TABLES);
    await applyMigrations(upgraded.exec, names.slice(lifecycle));
    fresh = await createPostgresqlDatabase(url, { label: "fresh" })();
    await applyMigrations(fresh.exec, names);
  });
  after(async () => {
    await upgraded?.close();
    await fresh?.close();
  });

  it("numbers existing capability history per record in time-then-id order and derives each before value", async () => {
    const changes = await upgraded.query(`SELECT id, capability_id, revision, previous_inquiries_enabled AS pi, previous_applications_enabled AS pa, inquiries_enabled AS i, applications_enabled AS a
      FROM participant_capability_changes ORDER BY capability_id, revision`);
    assert.deepEqual(changes.map((r) => [r.id, r.revision, r.pi, r.pa, r.i, r.a]), [
      [I.e11, 1, false, false, true, false], // a missing record counts as disabled
      [I.e12, 2, true, false, true, true],
      [I.e13, 3, true, true, false, true],
      [I.e21, 1, false, false, false, true], // same time: the earlier id first
      [I.e22, 2, false, true, true, true],
      [I.e31, 1, false, false, true, false],
    ]);
    const records = await upgraded.query("SELECT id, revision FROM participant_capabilities ORDER BY id");
    assert.deepEqual(records.map((r) => [r.id, r.revision]), [[I.cap1, 3], [I.cap2, 2], [I.cap3, 1], [I.cap4, 0]]);
  });

  it("keeps every earlier row and value; new columns on old rows stay empty or default", async () => {
    for (const [stage, tables] of [["stage 1", beforeOne], ["stage 2", beforeTwo]]) {
      for (const [table, rows] of Object.entries(tables)) {
        const now = new Map((await rowsOf(upgraded, table)).map((row) => [row.id, row]));
        for (const row of rows) {
          const current = now.get(row.id);
          assert.ok(current, `${stage} ${table} ${row.id} still exists`);
          for (const [column, value] of Object.entries(row)) assert.deepEqual(current[column], value, `${stage} ${table}.${column} of ${row.id}`);
        }
      }
    }
    const waits = await upgraded.query("SELECT reviewed_by_id, reviewed_at, support_source_type, support_title, support_url, support_dated_at FROM listing_wait_periods");
    assert.equal(waits.length, 3);
    assert.ok(waits.every((row) => Object.values(row).every((value) => value === null)), "no reviewer or support is inferred for a seeded wait");
    const submissions = await upgraded.query("SELECT id, outcome, submitted_revision, changed_fields FROM listing_submissions ORDER BY submitted_revision");
    assert.deepEqual(submissions.map((s) => [s.id, s.outcome, s.submitted_revision, s.changed_fields]),
      [[I.s1, "CHANGES_REQUESTED", 1, ["summary"]], [I.s2, "PENDING", 2, ["summary", "recurringCost"]]]);
    assert.deepEqual((await upgraded.query("SELECT status, revision FROM listing_versions WHERE id = $1", [I.v2]))[0], { status: "IN_REVIEW", revision: 2 });
  });

  it("validates every constraint, including the re-added CHECKs, against the existing rows", async () => {
    const unvalidated = await upgraded.query(`SELECT con.conname FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace WHERE n.nspname = $1 AND NOT con.convalidated`, [upgraded.schema]);
    assert.deepEqual(unvalidated, []);
    const readded = await upgraded.query(`SELECT conname FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
      WHERE n.nspname = $1 AND conname IN ('access_assignment_changes_actor_role_check', 'listing_submissions_decision_check', 'listing_submissions_changed_fields_check') ORDER BY 1`, [upgraded.schema]);
    assert.deepEqual(readded.map((r) => r.conname), ["access_assignment_changes_actor_role_check", "listing_submissions_changed_fields_check", "listing_submissions_decision_check"]);
  });

  it("produces the same schema as applying every migration to an empty database", async () => {
    const [a, b] = [await shape(upgraded), await shape(fresh)];
    for (const part of Object.keys(b)) assert.deepEqual(a[part], b[part], part);
    assert.ok(b.enums.find((e) => e.typname === "ListingStatus").labels.includes("DISCARDED"));
  });

  it("has no drift from prisma/schema.prisma (prisma migrate diff --exit-code)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "steadroute-h0-"));
    try {
      // The datasource comes only from this child-process variable; DATABASE_URL is removed from its environment.
      const config = path.join(dir, "prisma.config.mjs");
      await writeFile(config, `export default { schema: ${JSON.stringify(path.join(ROOT, "prisma", "schema.prisma"))}, datasource: { url: process.env.STEADROUTE_H0_DIFF_URL } };\n`);
      const target = new URL(url);
      target.searchParams.set("schema", upgraded.schema);
      const { DATABASE_URL: _unused, ...env } = process.env;
      const result = spawnSync(process.execPath, [path.join(ROOT, "node_modules", "prisma", "build", "index.js"), "migrate", "diff", "--config", config,
        "--from-config-datasource", "--to-schema", path.join(ROOT, "prisma", "schema.prisma"), "--exit-code"],
      { cwd: ROOT, env: { ...env, STEADROUTE_H0_DIFF_URL: target.toString(), CHECKPOINT_DISABLE: "1" }, encoding: "utf8", timeout: 120000 });
      const secret = new URL(url).password;
      const output = `${result.stdout}\n${result.stderr}`.replaceAll(secret || "\u0000", "***");
      assert.equal(result.status, 0, `prisma migrate diff exit ${result.status} (0 no drift, 2 drift, 1 error):\n${output.slice(0, 4000)}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lets the current staff service change a backfilled capability at its next revision and refuse a stale one", async () => {
    const db = upgraded.db;
    const now = new Date("2026-12-06T12:00:00Z");
    const clock = () => now;
    const password = `fictional rehearsal ${randomBytes(8).toString("hex")}`;
    await db.professionalCredential.create({ data: { accountId: I.coiii, passwordHash: await hashParticipantPassword(password) } });
    await db.capabilityDelegation.create({ data: { assignmentId: I.aCoiii, facilityId: I.north, accountId: I.coiii, delegatedById: I.supervisor,
      delegatedAt: new Date("2026-12-01T00:00:00Z"), delegationReason: "Fictional: rehearsal delegation" } });
    // Facility staff use the fictional password-only workstation exception; no administrator is designated here.
    const passwordOnlyAccount = passwordOnlyDemoAccounts({});
    const { consumeAttempt } = createDatabaseParticipantStore(async () => db);
    const auth = createProfessionalAuth(createProfessionalDatabaseStore(async () => db, consumeAttempt), { key: randomBytes(32), isDemo: true, passwordOnlyAccount, clock });
    const begun = await auth.start({ email: COIII_EMAIL, password, ip: "fictional-h0" });
    assert.deepEqual([begun.status, begun.passwordComplete], ["ok", true]);
    const staff = createStaffWorkspaces({ db, passwordOnlyAccount, clock });
    const change = (revision) => staff.setCapability({ token: begun.token, facilityId: I.north, profileId: I.pr1, kind: "applications", enabled: false, reason: "Fictional: rehearsal change", revision });
    await assert.rejects(change(2), (error) => error instanceof StaffProblem && error.kind === "changed");
    await change(3);
    const record = await db.participantCapability.findUnique({ where: { id: I.cap1 } });
    assert.deepEqual([record.inquiriesEnabled, record.applicationsEnabled, record.revision], [false, false, 4]);
    const added = await db.participantCapabilityChange.findMany({ where: { capabilityId: I.cap1, revision: 4 } });
    assert.deepEqual(added.map((h) => [h.previousInquiriesEnabled, h.previousApplicationsEnabled, h.inquiriesEnabled, h.applicationsEnabled, h.changedById]), [[false, true, false, false, I.coiii]]);
    await assert.rejects(upgraded.query("UPDATE participant_capability_changes SET reason = 'edited' WHERE id = $1", [I.e11]), /append-only/);
  });

  it("lets a submission pending before the upgrade be withdrawn under the new lifecycle rules", async () => {
    await upgraded.exec(`BEGIN;
      INSERT INTO listing_lifecycle_events (id, listing_version_id, submission_id, action, actor_id, actor_permission_group, occurred_at, revision, reason, confirmed)
        VALUES ('${id(90)}', '${I.v2}', '${I.s2}', 'WITHDRAWN', '${I.editor}', 'LISTING_EDITOR', '2026-12-06T12:00:00Z', 2, 'Fictional: rehearsal withdrawal', true);
      UPDATE listing_submissions SET outcome = 'WITHDRAWN' WHERE id = '${I.s2}';
      UPDATE listing_versions SET status = 'DRAFT', revision = 3 WHERE id = '${I.v2}';
      COMMIT;`);
    const [s2] = await upgraded.query("SELECT outcome FROM listing_submissions WHERE id = $1", [I.s2]);
    assert.equal(s2.outcome, "WITHDRAWN");
    // A decided submission stays final.
    await assert.rejects(upgraded.query("UPDATE listing_submissions SET outcome = 'PENDING' WHERE id = $1", [I.s1]), /final/);
  });

  it("applies the seed fixtures over the upgraded data and reports the rehearsal rows only as counts", async () => {
    const db = upgraded.db;
    await db.$transaction((tx) => applyFixtures(tx, seedData), { timeout: 60000 });
    const { lines, problems } = await buildSeedReport(db, seedData);
    // Six rehearsal history rows, plus any the staff-service case above added.
    const history = await db.participantCapabilityChange.count({ where: { capabilityId: { in: [I.cap1, I.cap2, I.cap3, I.cap4] } } });
    const expected = {
      agencies: 1, facilities: 2, accounts: 9, participant_profiles: 4, access_assignments: 2, participant_capabilities: 4,
      participant_capability_changes: history, organizations: 1, programs: 1, locations: 1, program_locations: 1, listing_versions: 2,
      listing_wait_periods: 3, listing_reentry_facts: 1,
    };
    assert.deepEqual(problems.sort(), Object.entries(expected).map(([table, n]) => `${table}: ${n} unexpected rows that are not seed fixtures; their details are not displayed`).sort());
    assert.ok(!lines.join("\n").includes("Fictional H0"), "rows that are not seed fixtures are never displayed");
    const published = await createDatabaseCatalog(async () => db, { clock: () => DEMO_AS_OF }).listPublished();
    const fixtureVersions = new Set(seedData.listingVersions.map((v) => v.id));
    assert.equal(published.filter((l) => fixtureVersions.has(l.listingVersionId)).length, 4);
  });
});

describe("capability backfill failure on a no-op history row (real PostgreSQL)", () => {
  // History rows that repeat the previous values cannot satisfy the new changed_check. The migration must then fail as a
  // whole and leave the earlier schema in place rather than a partial backfill. This rehearses the failure, not a repair.
  it("rejects the migration and leaves no partial change", async () => {
    const names = await migrationNames();
    const store = await createPostgresqlDatabase(url, { label: "noop" })();
    try {
      await applyMigrations(store.exec, names.slice(0, names.indexOf(BACKFILL)));
      await store.exec(STAGE_ONE);
      await store.exec(`INSERT INTO participant_capability_changes (id, capability_id, inquiries_enabled, applications_enabled, changed_by_id, changed_at, reason)
        VALUES ('${id(99)}', '${I.cap3}', true, false, '${I.supervisor}', '2026-11-23T10:00:00Z', 'Fictional: repeats the previous values')`);
      await assert.rejects(applyMigrations(store.exec, [BACKFILL]), /participant_capability_changes_changed_check/);
      const columns = await store.query("SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'participant_capability_changes' AND column_name = 'revision'", [store.schema]);
      assert.deepEqual(columns, [], "the failed script left no new column behind");
      assert.equal((await store.query("SELECT count(*)::int AS n FROM participant_capability_changes"))[0].n, 7);
    } finally {
      await store.close();
    }
  });
});
