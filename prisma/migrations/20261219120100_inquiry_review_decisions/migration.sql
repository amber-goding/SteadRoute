-- DOC review decisions for participant questions already in the facility queue (PRD sections 3, 6, 12 and 13; AC07),
-- step 2 of 2. Additive: two enums, a facility policy column (default off: assisted review permitted), three tables
-- with their CHECKs, indexes, foreign keys and guard triggers, and a replaced review-item guard. The three decided
-- review statuses these rules use were added by the previous migration. No existing row changes meaning and nothing is
-- backfilled. Nothing here delivers anything to a provider or makes anything provider-readable.
--
-- inquiry_review_authorizations: the required review permission, recorded by a facility supervisor on one COIII
--   facility assignment (separate from the capability-management delegation).
-- inquiry_review_decisions: the one decision per review item (approve for delivery, return for correction, reject),
--   with reviewer, assignment, authorization, facility, policy, overlap, time and reason.
-- sensitive_access_events: the append-only access log (actor, permission context, record, action, time; no content).
-- inquiry_review_items: the one permitted update moves status from AWAITING_REVIEW to its decision's outcome.

-- CreateEnum
CREATE TYPE "SensitiveRecordType" AS ENUM ('INQUIRY_REVIEW_ITEM');

-- CreateEnum
CREATE TYPE "SensitiveAccessAction" AS ENUM ('OPENED_FOR_REVIEW');

-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "independent_inquiry_review" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "inquiry_review_authorizations" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "granted_by_id" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL,
    "grant_reason" VARCHAR(500) NOT NULL,
    "revoked_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "revocation_reason" VARCHAR(500),

    CONSTRAINT "inquiry_review_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inquiry_review_decisions" (
    "id" UUID NOT NULL,
    "review_item_id" UUID NOT NULL,
    "outcome" "InquiryReviewStatus" NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "reviewer_assignment_id" UUID NOT NULL,
    "review_authorization_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "independent_review_required" BOOLEAN NOT NULL,
    "reviewer_submitted" BOOLEAN NOT NULL,
    "decided_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inquiry_review_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sensitive_access_events" (
    "id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "permission_group" "PermissionGroup" NOT NULL,
    "assignment_id" UUID NOT NULL,
    "facility_id" UUID,
    "record_type" "SensitiveRecordType" NOT NULL,
    "record_id" UUID NOT NULL,
    "action" "SensitiveAccessAction" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sensitive_access_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inquiry_review_authorizations_facility_id_granted_at_idx" ON "inquiry_review_authorizations"("facility_id", "granted_at");

-- CreateIndex
CREATE UNIQUE INDEX "inquiry_review_authorizations_one_open" ON "inquiry_review_authorizations"("assignment_id") WHERE (revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "inquiry_review_decisions_review_item_id_key" ON "inquiry_review_decisions"("review_item_id");

-- CreateIndex
CREATE INDEX "inquiry_review_decisions_facility_id_decided_at_idx" ON "inquiry_review_decisions"("facility_id", "decided_at");

-- CreateIndex
CREATE INDEX "sensitive_access_events_record_type_record_id_occurred_at_idx" ON "sensitive_access_events"("record_type", "record_id", "occurred_at");

-- CreateIndex
CREATE INDEX "sensitive_access_events_facility_id_occurred_at_idx" ON "sensitive_access_events"("facility_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "inquiry_review_authorizations" ADD CONSTRAINT "inquiry_review_authorizations_assignment_id_facility_id_ac_fkey" FOREIGN KEY ("assignment_id", "facility_id", "account_id") REFERENCES "access_assignments"("id", "facility_id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_authorizations" ADD CONSTRAINT "inquiry_review_authorizations_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_authorizations" ADD CONSTRAINT "inquiry_review_authorizations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_authorizations" ADD CONSTRAINT "inquiry_review_authorizations_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_authorizations" ADD CONSTRAINT "inquiry_review_authorizations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_decisions" ADD CONSTRAINT "inquiry_review_decisions_review_item_id_fkey" FOREIGN KEY ("review_item_id") REFERENCES "inquiry_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_decisions" ADD CONSTRAINT "inquiry_review_decisions_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_decisions" ADD CONSTRAINT "inquiry_review_decisions_reviewer_assignment_id_facility_i_fkey" FOREIGN KEY ("reviewer_assignment_id", "facility_id", "reviewer_id") REFERENCES "access_assignments"("id", "facility_id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_decisions" ADD CONSTRAINT "inquiry_review_decisions_review_authorization_id_fkey" FOREIGN KEY ("review_authorization_id") REFERENCES "inquiry_review_authorizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_decisions" ADD CONSTRAINT "inquiry_review_decisions_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensitive_access_events" ADD CONSTRAINT "sensitive_access_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensitive_access_events" ADD CONSTRAINT "sensitive_access_events_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensitive_access_events" ADD CONSTRAINT "sensitive_access_events_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------------------------------
-- Review authorization: real reasons, a revocation recorded once by one actor, time and reason, and nobody authorizes
-- themselves.
ALTER TABLE "inquiry_review_authorizations"
  ADD CONSTRAINT "inquiry_review_authorizations_reason_check" CHECK (btrim("grant_reason") <> ''),
  ADD CONSTRAINT "inquiry_review_authorizations_revocation_record_check" CHECK (
    ("revoked_by_id" IS NULL AND "revoked_at" IS NULL AND "revocation_reason" IS NULL)
    OR ("revoked_by_id" IS NOT NULL AND "revoked_at" IS NOT NULL AND btrim(COALESCE("revocation_reason", '')) <> '' AND "revoked_at" >= "granted_at")),
  ADD CONSTRAINT "inquiry_review_authorizations_not_self_check" CHECK ("granted_by_id" <> "account_id");

-- Only a COIII facility assignment carries review authority, and only an active supervisor of that facility grants it.
-- It starts open.
CREATE FUNCTION "inquiry_review_authorizations_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NEW."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'inquiry_review_authorizations: an authorization starts open';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "id" = NEW."assignment_id" AND "permission_group" = 'COIII' AND "scope_type" = 'FACILITY'
  ) THEN
    RAISE EXCEPTION 'inquiry_review_authorizations require a COIII facility assignment';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "account_id" = NEW."granted_by_id" AND "facility_id" = NEW."facility_id"
      AND "permission_group" = 'SUPERVISOR' AND "scope_type" = 'FACILITY' AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'inquiry_review_authorizations: only an active supervisor of the facility grants review authority';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_authorizations_check_insert"
  BEFORE INSERT ON "inquiry_review_authorizations"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_authorizations_check_insert"();

-- Never deleted. The one permitted update records its revocation, once, by an active supervisor of the facility.
CREATE FUNCTION "inquiry_review_authorizations_guard_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inquiry_review_authorizations is append-only';
  END IF;
  IF OLD."revoked_at" IS NOT NULL
    OR NEW."id" IS DISTINCT FROM OLD."id" OR NEW."assignment_id" IS DISTINCT FROM OLD."assignment_id"
    OR NEW."facility_id" IS DISTINCT FROM OLD."facility_id" OR NEW."account_id" IS DISTINCT FROM OLD."account_id"
    OR NEW."granted_by_id" IS DISTINCT FROM OLD."granted_by_id" OR NEW."granted_at" IS DISTINCT FROM OLD."granted_at"
    OR NEW."grant_reason" IS DISTINCT FROM OLD."grant_reason" THEN
    RAISE EXCEPTION 'inquiry_review_authorizations is append-only';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "account_id" = NEW."revoked_by_id" AND "facility_id" = OLD."facility_id"
      AND "permission_group" = 'SUPERVISOR' AND "scope_type" = 'FACILITY' AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'inquiry_review_authorizations: only an active supervisor of the facility revokes review authority';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_authorizations_guard_history"
  BEFORE UPDATE OR DELETE ON "inquiry_review_authorizations"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_authorizations_guard_history"();

-- ---------------------------------------------------------------------------------------------------------------------
-- Review decisions: a decided outcome, a real reason (the same character rules as the question), and never a reviewer
-- who submitted the question under an independent-review policy.
ALTER TABLE "inquiry_review_decisions"
  ADD CONSTRAINT "inquiry_review_decisions_outcome_check" CHECK ("outcome" <> 'AWAITING_REVIEW'),
  ADD CONSTRAINT "inquiry_review_decisions_reason_check" CHECK (
    char_length("reason") BETWEEN 1 AND 1000
    AND "reason" !~ '^\s' AND "reason" !~ '\s$'
    AND "reason" !~ '[\u0001-\u0008\u000B-\u001F\u007F]'
  ),
  ADD CONSTRAINT "inquiry_review_decisions_independence_check" CHECK (NOT ("independent_review_required" AND "reviewer_submitted"));

-- A decision is recorded only for an item awaiting review, at its participant's CURRENT facility, after queue entry,
-- by a reviewer whose open review authorization rests on their own active COIII assignment at that facility, with the
-- facility's independence policy and the reviewer's overlap with submission recorded exactly.
CREATE FUNCTION "inquiry_review_decisions_check_insert"() RETURNS trigger AS $$
DECLARE
  item RECORD;
BEGIN
  SELECT "status", "account_id", "submitted_by_id", "submitted_at" INTO item FROM "inquiry_review_items" WHERE "id" = NEW."review_item_id";
  IF NOT FOUND OR item."status" <> 'AWAITING_REVIEW' THEN
    RAISE EXCEPTION 'inquiry_review_decisions: the item must be awaiting review';
  END IF;
  IF NEW."decided_at" < item."submitted_at" THEN
    RAISE EXCEPTION 'inquiry_review_decisions: a decision follows queue entry';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "participant_profiles" WHERE "account_id" = item."account_id" AND "current_facility_id" = NEW."facility_id") THEN
    RAISE EXCEPTION 'inquiry_review_decisions: review happens at the participant''s current facility';
  END IF;
  IF NEW."reviewer_submitted" IS DISTINCT FROM (item."submitted_by_id" = NEW."reviewer_id") THEN
    RAISE EXCEPTION 'inquiry_review_decisions: the reviewer''s overlap with submission must be recorded exactly';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "facilities" WHERE "id" = NEW."facility_id" AND "independent_inquiry_review" = NEW."independent_review_required") THEN
    RAISE EXCEPTION 'inquiry_review_decisions: the facility''s independence policy must be recorded exactly';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "inquiry_review_authorizations" AS review_grant
    JOIN "access_assignments" AS assignment ON assignment."id" = review_grant."assignment_id"
    WHERE review_grant."id" = NEW."review_authorization_id" AND review_grant."assignment_id" = NEW."reviewer_assignment_id"
      AND review_grant."account_id" = NEW."reviewer_id" AND review_grant."facility_id" = NEW."facility_id"
      AND review_grant."revoked_at" IS NULL AND review_grant."granted_at" <= NEW."decided_at"
      AND assignment."permission_group" = 'COIII' AND assignment."scope_type" = 'FACILITY' AND assignment."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'inquiry_review_decisions: the reviewer needs open review authority on their own active COIII assignment at the facility';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_decisions_check_insert"
  BEFORE INSERT ON "inquiry_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_decisions_check_insert"();

CREATE FUNCTION "inquiry_review_decisions_guard_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'inquiry_review_decisions: a recorded decision never changes';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_decisions_guard_change"
  BEFORE UPDATE OR DELETE ON "inquiry_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_decisions_guard_change"();

-- The review item guard, replaced: never deleted; the submitted version, its attribution and its review clock never
-- change; the one permitted update moves status from AWAITING_REVIEW to the outcome of its recorded decision, once.
CREATE OR REPLACE FUNCTION "inquiry_review_items_guard_change"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inquiry_review_items: a submitted version and its review clock never change';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."consent_id" IS DISTINCT FROM OLD."consent_id" OR NEW."draft_id" IS DISTINCT FROM OLD."draft_id"
     OR NEW."account_id" IS DISTINCT FROM OLD."account_id" OR NEW."program_location_id" IS DISTINCT FROM OLD."program_location_id"
     OR NEW."topic" IS DISTINCT FROM OLD."topic" OR NEW."question" IS DISTINCT FROM OLD."question"
     OR NEW."submitted_by_id" IS DISTINCT FROM OLD."submitted_by_id" OR NEW."submitted_facility_id" IS DISTINCT FROM OLD."submitted_facility_id"
     OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" OR NEW."review_due_at" IS DISTINCT FROM OLD."review_due_at" THEN
    RAISE EXCEPTION 'inquiry_review_items: a submitted version and its review clock never change';
  END IF;
  IF OLD."status" <> 'AWAITING_REVIEW' OR NEW."status" = 'AWAITING_REVIEW'
     OR NOT EXISTS (SELECT 1 FROM "inquiry_review_decisions" WHERE "review_item_id" = OLD."id" AND "outcome" = NEW."status") THEN
    RAISE EXCEPTION 'inquiry_review_items: status changes only once, to the outcome of its recorded decision';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------------------------------------------------
-- The access log is append-only.
CREATE FUNCTION "sensitive_access_events_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'sensitive_access_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "sensitive_access_events_append_only"
  BEFORE UPDATE OR DELETE ON "sensitive_access_events"
  FOR EACH ROW EXECUTE FUNCTION "sensitive_access_events_append_only"();
