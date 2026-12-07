// The capability_delegations migration backfills revisions and before-values for history that already
// exists. Applies every earlier migration to a fresh in-memory PGlite database, inserts old-shape history,
// then applies the new migration (PostgreSQL compiled to WebAssembly; not a real PostgreSQL server).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PROJECT_ROOT } from "../src/config.js";

const NEW_MIGRATION = "20261206120000_capability_delegations";
const id = (suffix) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const [AGENCY, FACILITY, STAFF, P1, P2, PROFILE1, PROFILE2, CAP1, CAP2] = ["a1", "f1", "51", "91", "92", "d1", "d3", "c1", "c2"].map(id);
const change = (n, capability, inquiries, applications, minute) =>
  `INSERT INTO participant_capability_changes (id, capability_id, inquiries_enabled, applications_enabled, changed_by_id, changed_at, reason)
   VALUES ('${id("e" + n)}', '${capability}', ${inquiries}, ${applications}, '${STAFF}', '2026-11-20T16:0${minute}:00Z', 'Fictional: change ${n}')`;

describe("capability_delegations migration on existing history (PGlite)", () => {
  let db;
  before(async () => {
    db = await PGlite.create();
    const dir = path.join(PROJECT_ROOT, "prisma", "migrations");
    const names = readdirSync(dir).filter((n) => /^\d{14}_/.test(n)).sort();
    const position = names.indexOf(NEW_MIGRATION);
    assert.ok(position > 0, "the migration under test exists");
    // Later migrations are not applied: this checks the backfill against the history that existed then.
    for (const name of names.slice(0, position)) await db.exec(readFileSync(path.join(dir, name, "migration.sql"), "utf8"));
    await db.exec(`
      INSERT INTO agencies (id, code, name, is_fictional, updated_at) VALUES ('${AGENCY}','T1','Test agency',true,now());
      INSERT INTO facilities (id, agency_id, code, name, city, state, is_fictional, updated_at) VALUES ('${FACILITY}','${AGENCY}','F1','Test facility','Flagstaff','AZ',true,now());
      INSERT INTO accounts (id, display_name, category, organizational_email, is_fictional, updated_at) VALUES ('${STAFF}','Staff','PROFESSIONAL','staff@fictional-demo.example',true,now());
      INSERT INTO accounts (id, display_name, category, issuing_agency_id, doc_number, is_fictional, updated_at) VALUES
        ('${P1}','Participant one','PARTICIPANT','${AGENCY}','00123',true,now()), ('${P2}','Participant two','PARTICIPANT','${AGENCY}','00124',true,now());
      INSERT INTO participant_profiles (id, account_id, current_facility_id, updated_at) VALUES ('${PROFILE1}','${P1}','${FACILITY}',now()), ('${PROFILE2}','${P2}','${FACILITY}',now());
      INSERT INTO participant_capabilities (id, participant_profile_id, facility_id, updated_at, inquiries_enabled, applications_enabled, last_changed_by_id, last_changed_at)
        VALUES ('${CAP1}','${PROFILE1}','${FACILITY}',now(), false, true, '${STAFF}', now()), ('${CAP2}','${PROFILE2}','${FACILITY}',now(), false, false, NULL, NULL);
      ${change(1, CAP1, true, false, 1)}; ${change(2, CAP1, true, true, 2)}; ${change(3, CAP1, false, true, 3)};
    `);
    await db.exec(readFileSync(path.join(dir, NEW_MIGRATION, "migration.sql"), "utf8"));
  });
  after(async () => { await db?.close(); });

  it("numbers existing history per record in time order and derives each before value from the previous change", async () => {
    const { rows } = await db.query("SELECT revision, previous_inquiries_enabled AS pi, previous_applications_enabled AS pa, inquiries_enabled AS i, applications_enabled AS a FROM participant_capability_changes ORDER BY revision");
    assert.deepEqual(rows.map((r) => [r.revision, r.pi, r.pa, r.i, r.a]), [
      [1, false, false, true, false],   // a missing record counts as disabled
      [2, true, false, true, true],
      [3, true, true, false, true],
    ]);
  });

  it("starts each record at its own number of recorded changes", async () => {
    const { rows } = await db.query("SELECT id, revision FROM participant_capabilities ORDER BY id");
    assert.deepEqual(rows.map((r) => [r.id, r.revision]), [[CAP1, 3], [CAP2, 0]]);
  });

  it("keeps the columns required and the history append-only afterwards", async () => {
    await assert.rejects(db.exec(`UPDATE participant_capability_changes SET reason = 'edited'`), /append-only/);
    await assert.rejects(db.exec(`DELETE FROM participant_capability_changes`), /append-only/);
    await assert.rejects(db.exec(`INSERT INTO participant_capability_changes (id, capability_id, inquiries_enabled, applications_enabled, changed_by_id, changed_at, reason) VALUES ('${id("e9")}', '${CAP1}', true, true, '${STAFF}', now(), 'Fictional: no before values')`), /previous_inquiries_enabled/);
  });
});
