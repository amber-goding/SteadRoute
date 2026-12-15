// The provider delivery migrations (20261226120000 and 20261226120100) are additive: an application that DOC review
// approved for delivery under the previous schema (decision, consent, review item and all) keeps every column and gains
// exactly one PENDING delivery, due when it was decided, carrying the digest its participant consented to; nothing is
// delivered by the migration; five tables are added and no existing table is changed; and the new database rules apply to
// the migrated row. Applies every earlier migration to a fresh in-memory PGlite database (PostgreSQL compiled to
// WebAssembly; not a real PostgreSQL server), writes old-shape fictional rows directly (LABELED FIXTURE: triggers and
// foreign keys are bypassed for that setup only), then applies the two migrations in order with the rules on.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { applyMigrations, migrationNames } from "../scripts/lib/migrations.js";

const FIRST = "20261226120000_provider_delivery_enums";
const SECOND = "20261226120100_provider_delivery_inbox";
const id = (suffix) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const [AGENCY, FACILITY, STAFF, PART, PROFILE, ORG, PROGRAM, LOCATION, PLACE, FORM, QUESTION, DRAFT, ANSWER, CONSENT, ITEM, ASSIGNMENT, AUTHORIZATION, DECISION] =
  ["a1", "f1", "51", "91", "d1", "b1", "c1", "c2", "c3", "e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9"].map(id);
const DIGEST = "a".repeat(64);
const DECIDED_AT = "2026-12-15T10:00:00Z";

describe("provider delivery migrations on an application approved for delivery before they existed (PGlite)", () => {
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
        VALUES ('${QUESTION}','${FORM}','${id("ea")}',1,'SHORT_TEXT','Where will you work?',true,'{}',now());
      INSERT INTO participant_application_drafts (id, account_id, program_location_id, form_version_id, status, revision, created_at, last_edited_at, info_destination, info_confirmed_revision)
        VALUES ('${DRAFT}','${PART}','${PLACE}','${FORM}','SUBMITTED',3,now(),now(),'Fictional: Flagstaff',2);
      INSERT INTO participant_application_answers (id, draft_id, question_id, answer_text) VALUES ('${ANSWER}','${DRAFT}','${QUESTION}','Fictional: warehouse');
      INSERT INTO participant_application_consents (id, draft_id, account_id, program_location_id, form_version_id, draft_revision, content_digest, status, approved_at, expires_at, ended_at)
        VALUES ('${CONSENT}','${DRAFT}','${PART}','${PLACE}','${FORM}',3,'${DIGEST}','CONSUMED','2026-12-14T14:00:00Z','2026-12-15T14:00:00Z','2026-12-14T15:00:00Z');
      INSERT INTO application_review_items (id, consent_id, draft_id, account_id, program_location_id, form_version_id, submitted_by_id, submitted_facility_id, submitted_at, review_due_at, status)
        VALUES ('${ITEM}','${CONSENT}','${DRAFT}','${PART}','${PLACE}','${FORM}','${STAFF}','${FACILITY}','2026-12-14T15:00:00Z','2026-12-16T15:00:00Z','APPROVED_FOR_DELIVERY');
      INSERT INTO application_review_decisions (id, review_item_id, outcome, reason, reviewer_id, reviewer_assignment_id, review_authorization_id, facility_id, independent_review_required, reviewer_submitted, decided_at)
        VALUES ('${DECISION}','${ITEM}','APPROVED_FOR_DELIVERY','Fictional reason.','${STAFF}','${ASSIGNMENT}','${AUTHORIZATION}','${FACILITY}',false,false,'${DECIDED_AT}');
    `);
    await db.exec("SET session_replication_role = origin");
    tablesBefore = await tables();
    await applyMigrations((sql) => db.exec(sql), [FIRST, SECOND]);
  });
  after(async () => { await db?.close(); });

  it("adds exactly the delivery, attempt, inbox, acknowledgment and withdrawal tables, and changes no existing row", async () => {
    const added = (await tables()).filter((name) => !tablesBefore.includes(name)).sort();
    assert.deepEqual(added, ["participant_withdrawals", "provider_deliveries", "provider_delivery_attempts", "provider_inbox_items", "provider_receipt_acknowledgments"]);
    const { rows: [item] } = await db.query("SELECT status, submitted_at, review_due_at FROM application_review_items WHERE id = $1", [ITEM]);
    assert.deepEqual([item.status, item.submitted_at.toISOString(), item.review_due_at.toISOString()], ["APPROVED_FOR_DELIVERY", "2026-12-14T15:00:00.000Z", "2026-12-16T15:00:00.000Z"]);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM provider_inbox_items")).rows[0].n), 0, "the migration delivers nothing");
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM provider_receipt_acknowledgments")).rows[0].n), 0);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM participant_withdrawals")).rows[0].n), 0);
  });

  it("gives the already approved item one pending delivery, due when it was decided, with the digest it was consented to under", async () => {
    const { rows } = await db.query("SELECT kind, application_review_item_id, inquiry_review_item_id, account_id, program_location_id, content_digest, status, attempts, failures, next_attempt_at, delivered_at FROM provider_deliveries");
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.deepEqual([row.kind, row.application_review_item_id, row.inquiry_review_item_id, row.account_id, row.program_location_id, row.content_digest, row.status, row.attempts, row.failures, row.next_attempt_at.toISOString(), row.delivered_at],
      ["APPLICATION", ITEM, null, PART, PLACE, DIGEST, "PENDING", 0, 0, "2026-12-15T10:00:00.000Z", null]);
  });

  it("enforces the delivery rules on the migrated row: one delivery per item, no delivery without an inbox record, exact digest only, nothing after withdrawal", async () => {
    const { rows: [delivery] } = await db.query("SELECT id FROM provider_deliveries");
    await assert.rejects(db.exec(`INSERT INTO provider_deliveries (id, kind, application_review_item_id, account_id, program_location_id, content_digest, next_attempt_at)
      VALUES ('${id("f1")}','APPLICATION','${ITEM}','${PART}','${PLACE}','${DIGEST}',now())`), /.+/, "one delivery per item");
    await assert.rejects(db.exec(`UPDATE provider_deliveries SET status = 'DELIVERED', delivered_at = now(), next_attempt_at = NULL, attempts = 1 WHERE id = '${delivery.id}'`), /.+/, "delivered needs its inbox record");
    const inbox = (digest) => `INSERT INTO provider_inbox_items (id, delivery_id, kind, account_id, program_location_id, form_version_id, applicant_name, content_digest, content, delivered_at)
      VALUES ('${id("f2")}','${delivery.id}','APPLICATION','${PART}','${PLACE}','${FORM}','Participant one','${digest}','{}','2026-12-15T11:00:00Z')`;
    await assert.rejects(db.exec(inbox("b".repeat(64))), /.+/, "an inbox record must carry the consented digest");
    // A withdrawal (before delivery) cancels; the database then refuses any inbox record for the item.
    await db.exec(`INSERT INTO participant_withdrawals (id, kind, application_review_item_id, account_id, stage, withdrawn_at) VALUES ('${id("f3")}','APPLICATION','${ITEM}','${PART}','BEFORE_DELIVERY','2026-12-15T10:30:00Z')`);
    await assert.rejects(db.exec(inbox(DIGEST)), /.+/, "nothing is delivered after withdrawal");
    await assert.rejects(db.exec(`UPDATE participant_withdrawals SET stage = 'BEFORE_REVIEW_DECISION' WHERE id = '${id("f3")}'`), /.+/, "a withdrawal never changes");
    await db.exec(`UPDATE provider_deliveries SET status = 'CANCELLED', cancelled_at = '2026-12-15T10:30:00Z', next_attempt_at = NULL WHERE id = '${delivery.id}'`);
    await assert.rejects(db.exec(`UPDATE provider_deliveries SET status = 'PENDING', cancelled_at = NULL, next_attempt_at = now() WHERE id = '${delivery.id}'`), /.+/, "a cancelled delivery stays cancelled");
  });
});
