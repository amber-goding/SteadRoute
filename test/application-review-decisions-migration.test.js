// The application review decision migrations (20261225120000 and 20261225120100) are additive: a submitted application
// that exists under the previous schema, with its consumed consent and its awaiting-review item, keeps its status, answers,
// information, deadline and attribution; the facility independence policy defaults to "assisted review permitted"; the
// authorization and decision tables are added empty; and the new rules apply to the migrated rows. Applies every earlier
// migration to a fresh in-memory PGlite database (PostgreSQL compiled to WebAssembly; not a real PostgreSQL server), writes
// old-shape fictional rows directly (LABELED FIXTURE: triggers are bypassed for that setup only, because the review
// workflow needs the application), then applies the two new migrations in order and checks the rules with triggers on.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { applyMigrations, migrationNames } from "../scripts/lib/migrations.js";

const FIRST = "20261225120000_application_review_outcomes";
const SECOND = "20261225120100_application_review_decisions";
const id = (suffix) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const [AGENCY, FACILITY, STAFF, PART, PROFILE, ORG, PROGRAM, LOCATION, PLACE, FORM, QUESTION, DRAFT, ANSWER, CONSENT, ITEM, ASSIGNMENT] =
  ["a1", "f1", "51", "91", "d1", "b1", "c1", "c2", "c3", "e1", "e2", "e3", "e4", "e5", "e6", "e7"].map(id);
const SUBMITTED_AT = "2026-12-14T15:00:00Z";
const DUE_AT = "2026-12-16T15:00:00Z";

describe("application review decision migrations on an existing submitted application (PGlite)", () => {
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
      INSERT INTO participant_application_drafts (id, account_id, program_location_id, form_version_id, status, revision, created_at, last_edited_at, info_destination, info_confirmed_revision)
        VALUES ('${DRAFT}','${PART}','${PLACE}','${FORM}','SUBMITTED',3,now(),now(),'Fictional: Flagstaff',2);
      INSERT INTO participant_application_answers (id, draft_id, question_id, answer_text) VALUES ('${ANSWER}','${DRAFT}','${QUESTION}','Fictional: warehouse');
      INSERT INTO participant_application_consents (id, draft_id, account_id, program_location_id, form_version_id, draft_revision, content_digest, status, approved_at, expires_at, ended_at)
        VALUES ('${CONSENT}','${DRAFT}','${PART}','${PLACE}','${FORM}',3,'${"a".repeat(64)}','CONSUMED','2026-12-14T14:00:00Z','2026-12-15T14:00:00Z','${SUBMITTED_AT}');
      INSERT INTO application_review_items (id, consent_id, draft_id, account_id, program_location_id, form_version_id, submitted_by_id, submitted_facility_id, submitted_at, review_due_at)
        VALUES ('${ITEM}','${CONSENT}','${DRAFT}','${PART}','${PLACE}','${FORM}','${STAFF}','${FACILITY}','${SUBMITTED_AT}','${DUE_AT}');
    `);
    await db.exec("SET session_replication_role = origin");
    tablesBefore = await tables();
    await applyMigrations((sql) => db.exec(sql), [FIRST, SECOND]);
  });
  after(async () => { await db?.close(); });

  it("keeps the submitted application, its answers, consent, review item, deadline and attribution exactly as they were", async () => {
    const { rows: [draft] } = await db.query("SELECT status, revision, info_destination, info_confirmed_revision, corrects_draft_id FROM participant_application_drafts WHERE id = $1", [DRAFT]);
    assert.deepEqual([draft.status, draft.revision, draft.info_destination, draft.info_confirmed_revision, draft.corrects_draft_id], ["SUBMITTED", 3, "Fictional: Flagstaff", 2, null]);
    assert.deepEqual((await db.query("SELECT answer_text FROM participant_application_answers WHERE draft_id = $1", [DRAFT])).rows.map((r) => r.answer_text), ["Fictional: warehouse"]);
    const { rows: [consent] } = await db.query("SELECT status, draft_revision FROM participant_application_consents WHERE id = $1", [CONSENT]);
    assert.deepEqual([consent.status, consent.draft_revision], ["CONSUMED", 3]);
    const { rows: [item] } = await db.query("SELECT status, submitted_by_id, submitted_facility_id, submitted_at, review_due_at FROM application_review_items WHERE id = $1", [ITEM]);
    assert.deepEqual([item.status, item.submitted_by_id, item.submitted_facility_id, item.submitted_at.toISOString(), item.review_due_at.toISOString()],
      ["AWAITING_REVIEW", STAFF, FACILITY, "2026-12-14T15:00:00.000Z", "2026-12-16T15:00:00.000Z"]);
  });

  it("defaults the facility's independence policy to assisted review permitted, and adds only the authorization and decision tables, empty", async () => {
    const { rows: [facility] } = await db.query("SELECT independent_application_review FROM facilities WHERE id = $1", [FACILITY]);
    assert.equal(facility.independent_application_review, false);
    const added = (await tables()).filter((name) => !tablesBefore.includes(name)).sort();
    assert.deepEqual(added, ["application_review_authorizations", "application_review_decisions"], "no delivery, notification or provider table");
    for (const name of added) assert.equal(Number((await db.query(`SELECT count(*) AS n FROM ${name}`)).rows[0].n), 0, name);
  });

  it("adds the new statuses, which the previous schema didn't have", async () => {
    const values = async (type) => (await db.query("SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1", [type])).rows.map((r) => r.enumlabel);
    assert.ok((await values("ApplicationDraftStatus")).includes("RETURNED"));
    for (const value of ["APPROVED_FOR_DELIVERY", "RETURNED_FOR_CORRECTION", "REJECTED"]) assert.ok((await values("ApplicationReviewStatus")).includes(value), value);
    assert.ok((await values("SensitiveRecordType")).includes("APPLICATION_REVIEW_ITEM"));
  });

  it("applies the new rules to the migrated application: no return or decision status without a recorded decision, no deletion, no change of the submitted version", async () => {
    await assert.rejects(db.exec(`UPDATE participant_application_drafts SET status = 'RETURNED', revision = 4 WHERE id = '${DRAFT}'`), /returned after a recorded return decision|never changes/);
    await assert.rejects(db.exec(`UPDATE application_review_items SET status = 'REJECTED' WHERE id = '${ITEM}'`), /recorded decision|status changes only once/);
    await assert.rejects(db.exec(`UPDATE application_review_items SET review_due_at = review_due_at + interval '1 day' WHERE id = '${ITEM}'`), /.+/);
    await assert.rejects(db.exec(`UPDATE participant_application_drafts SET info_destination = 'Rewritten', revision = 4 WHERE id = '${DRAFT}'`), /.+/);
    await assert.rejects(db.exec(`UPDATE participant_application_answers SET answer_text = 'Rewritten' WHERE id = '${ANSWER}'`), /.+/);
    await assert.rejects(db.exec(`INSERT INTO application_review_decisions (id, review_item_id, outcome, reason, reviewer_id, reviewer_assignment_id, review_authorization_id, facility_id, independent_review_required, reviewer_submitted, decided_at)
      VALUES ('${id("d9")}','${ITEM}','REJECTED','Fictional reason.','${STAFF}','${ASSIGNMENT}','${id("d8")}','${FACILITY}',false,false,'2026-12-15T10:00:00Z')`), /.+/, "a decision needs a real authorization on a real assignment");
    const { rows: [draft] } = await db.query("SELECT status, revision FROM participant_application_drafts WHERE id = $1", [DRAFT]);
    assert.deepEqual([draft.status, draft.revision], ["SUBMITTED", 3]);
  });

  it("allows a correction only for a returned version: a plain new draft for the same program is still refused while the submitted one is active", async () => {
    await assert.rejects(db.exec(`
      INSERT INTO participant_application_drafts (id, account_id, program_location_id, form_version_id, created_at, last_edited_at)
      VALUES ('${id("f1")}','${PART}','${PLACE}','${FORM}',now(),now())`), /one_active|duplicate key/);
    await assert.rejects(db.exec(`
      INSERT INTO participant_application_drafts (id, account_id, program_location_id, form_version_id, created_at, last_edited_at, corrects_draft_id)
      VALUES ('${id("f2")}','${PART}','${PLACE}','${FORM}',now(),now(),'${DRAFT}')`), /.+/, "a submitted application can't be corrected: only a returned one");
  });
});
