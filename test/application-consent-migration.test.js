// The application consent migrations (20261224120000 and 20261224120100) are additive: an application draft that exists
// under the previous schema keeps its status, answers and information, still blocks a second active application for
// the same program, and gains the consent, review and event tables with their rules. Applies every earlier migration
// to a fresh in-memory PGlite database (PostgreSQL compiled to WebAssembly; not a real PostgreSQL server), writes
// old-shape fictional rows directly (LABELED FIXTURE: triggers are bypassed for that setup only, because publishing a
// form needs the review workflow), then applies the two new migrations in order, and checks the rules with triggers on.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { applyMigrations, migrationNames } from "../scripts/lib/migrations.js";

const FIRST = "20261224120000_application_consent_statuses";
const SECOND = "20261224120100_application_consent_review_queue";
const id = (suffix) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const [AGENCY, FACILITY, STAFF, PART, PROFILE, ORG, PROGRAM, LOCATION, PLACE, FORM, QUESTION, DRAFT, ANSWER, FORM2] =
  ["a1", "f1", "51", "91", "d1", "b1", "c1", "c2", "c3", "e1", "e2", "e3", "e4", "e5"].map(id);

describe("application consent migrations on existing application drafts (PGlite)", () => {
  let db;
  let tablesBefore;
  const tables = async () => (await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows.map((r) => r.tablename);

  before(async () => {
    db = await PGlite.create();
    const names = await migrationNames();
    const position = names.indexOf(FIRST);
    assert.ok(position > 0 && names[position + 1] === SECOND, "the two migrations under test exist and are consecutive");
    await applyMigrations((sql) => db.exec(sql), names.slice(0, position));
    await db.exec("SET session_replication_role = replica");
    await db.exec(`
      INSERT INTO agencies (id, code, name, is_fictional, updated_at) VALUES ('${AGENCY}','T1','Test agency',true,now());
      INSERT INTO facilities (id, agency_id, code, name, city, state, is_fictional, updated_at) VALUES ('${FACILITY}','${AGENCY}','F1','Test facility','Flagstaff','AZ',true,now());
      INSERT INTO accounts (id, display_name, category, organizational_email, is_fictional, updated_at) VALUES ('${STAFF}','Staff','PROFESSIONAL','staff@fictional-demo.example',true,now());
      INSERT INTO accounts (id, display_name, category, issuing_agency_id, doc_number, is_fictional, updated_at) VALUES ('${PART}','Participant one','PARTICIPANT','${AGENCY}','00123',true,now());
      INSERT INTO participant_profiles (id, account_id, current_facility_id, updated_at) VALUES ('${PROFILE}','${PART}','${FACILITY}',now());
      INSERT INTO organizations (id, legal_name, updated_at) VALUES ('${ORG}','Fictional Org',now());
      INSERT INTO programs (id, organization_id, name, category, updated_at) VALUES ('${PROGRAM}','${ORG}','Fictional Program','SOBER_LIVING',now());
      INSERT INTO locations (id, city, state, updated_at) VALUES ('${LOCATION}','Flagstaff','AZ',now());
      INSERT INTO program_locations (id, program_id, location_id, updated_at) VALUES ('${PLACE}','${PROGRAM}','${LOCATION}',now());
      INSERT INTO application_form_versions (id, program_location_id, version_number, status, started_by_id, started_at, published_by_id, published_at, updated_at)
        VALUES ('${FORM}','${PLACE}',1,'PUBLISHED','${STAFF}',now(),'${STAFF}',now(),now());
      INSERT INTO application_form_questions (id, form_version_id, question_key, position, question_type, prompt, required, choices, updated_at)
        VALUES ('${QUESTION}','${FORM}','${id("e9")}',1,'SHORT_TEXT','Where will you work?',true,'{}',now());
      INSERT INTO participant_application_drafts (id, account_id, program_location_id, form_version_id, created_at, last_edited_at, info_destination)
        VALUES ('${DRAFT}','${PART}','${PLACE}','${FORM}',now(),now(),'Fictional: Flagstaff');
      INSERT INTO participant_application_answers (id, draft_id, question_id, answer_text) VALUES ('${ANSWER}','${DRAFT}','${QUESTION}','Fictional: warehouse');
    `);
    await db.exec("SET session_replication_role = origin");
    tablesBefore = await tables();
    await applyMigrations((sql) => db.exec(sql), [FIRST, SECOND]);
  });
  after(async () => { await db?.close(); });

  it("keeps an existing draft, its answers and its information exactly as they were", async () => {
    const { rows: [draft] } = await db.query("SELECT status, revision, info_destination, info_confirmed_revision FROM participant_application_drafts WHERE id = $1", [DRAFT]);
    assert.deepEqual([draft.status, draft.revision, draft.info_destination, draft.info_confirmed_revision], ["DRAFT", 1, "Fictional: Flagstaff", null]);
    const { rows } = await db.query("SELECT answer_text FROM participant_application_answers WHERE draft_id = $1", [DRAFT]);
    assert.deepEqual(rows.map((r) => r.answer_text), ["Fictional: warehouse"]);
  });

  it("adds the consent, review and event tables, empty, and no attachment or delivery table", async () => {
    const names = await tables();
    for (const name of ["participant_application_consents", "application_review_items", "application_events"]) {
      assert.ok(names.includes(name), name);
      assert.equal(Number((await db.query(`SELECT count(*) AS n FROM ${name}`)).rows[0].n), 0, name);
    }
    assert.deepEqual(names.filter((name) => !tablesBefore.includes(name)).sort(), ["application_events", "application_review_items", "participant_application_consents"],
      "exactly three tables were added: no attachment, scan or delivery table");
  });

  it("still allows one active application per participant and program, now including approved and submitted ones", async () => {
    await assert.rejects(db.exec(`
      INSERT INTO participant_application_drafts (id, account_id, program_location_id, form_version_id, created_at, last_edited_at)
      VALUES ('${id("f1")}','${PART}','${PLACE}','${FORM}',now(),now())`), /one_active|duplicate key/);
    const { rows } = await db.query("SELECT indexdef FROM pg_indexes WHERE indexname = 'participant_application_drafts_one_active'");
    assert.match(rows[0].indexdef, /DRAFT.*APPROVED.*SUBMITTED/s);
  });

  it("enforces the new rules on the migrated draft: unconfirmed and incomplete drafts can't be approved, and nothing is approved without consent", async () => {
    await assert.rejects(db.exec(`UPDATE participant_application_drafts SET status = 'APPROVED', revision = 2 WHERE id = '${DRAFT}'`), /approved only after the participant confirmed/);
    await db.exec(`UPDATE participant_application_drafts SET info_confirmed_revision = 2, revision = 2 WHERE id = '${DRAFT}'`);
    await db.exec(`UPDATE participant_application_drafts SET status = 'APPROVED', revision = 3 WHERE id = '${DRAFT}'`);
    await assert.rejects(db.exec(`UPDATE participant_application_answers SET answer_text = 'Rewritten' WHERE id = '${ANSWER}'`), /change only while their application is a DRAFT/);
    await assert.rejects(db.exec(`UPDATE participant_application_drafts SET info_destination = 'Rewritten', revision = 4 WHERE id = '${DRAFT}'`), /approved application is locked/);
    // The consent must name this participant, the approved revision and the form version.
    const consent = (over = {}) => `INSERT INTO participant_application_consents (id, draft_id, account_id, program_location_id, form_version_id, draft_revision, content_digest, approved_at, expires_at)
      VALUES ('${id("c9")}','${DRAFT}','${over.account ?? PART}','${PLACE}','${FORM}',${over.revision ?? 3},'${"a".repeat(64)}', '2026-12-14T12:00:00Z', '${over.expires ?? "2026-12-15T12:00:00Z"}')`;
    await assert.rejects(db.exec(consent({ revision: 2 })), /must match the participant's approved application revision/);
    await assert.rejects(db.exec(consent({ expires: "2026-12-15T12:00:01Z" })), /window_check/);
    await db.exec(consent());
    await assert.rejects(db.exec(consent()), /duplicate key|one_open|pkey/);
    await assert.rejects(db.exec(`DELETE FROM participant_application_consents`), /not deleted here/);
  });
});
