-- DOC review decisions on participant applications already in the facility queue (PRD sections 3, 6, 11, 12 and 13), step
-- 2 of 2. Additive: a facility policy column (default off: assisted review permitted), a correction link on the
-- participant's application rows, two tables with their CHECKs, indexes, foreign keys and guard triggers, and replaced
-- application-row and review-item guards. The enum values these rules use were added by the previous migration. No
-- existing row changes meaning and nothing is backfilled. Nothing here delivers anything to a provider or makes anything
-- provider-readable.
--
-- application_review_authorizations: the required review permission for applications, recorded by a facility supervisor
--   on one COIII facility assignment. Separate from question review authority and from the capability delegation.
-- application_review_decisions: the one decision per review item (approve for delivery, return for correction, reject),
--   with reviewer, assignment, authorization, facility, policy, overlap, time and reason.
-- participant_application_drafts.corrects_draft_id: the RETURNED version a new draft row corrects (one correction each).
-- application_review_items: the one permitted update moves status from AWAITING_REVIEW to its decision's outcome.
--
-- Lifecycle of the participant's application row (participant_application_drafts), now:
--   DRAFT -> APPROVED -> SUBMITTED (as before)   SUBMITTED -> RETURNED (only with a recorded return decision)
--   RETURNED never changes again. A correction is a new DRAFT row (corrects_draft_id) on the same recipient and form
--   version; the participant approves it afresh, a COIII submits it, and it gets its own review item and decision.
--   A rejected or approved-for-delivery application stays SUBMITTED.

-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "independent_application_review" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "participant_application_drafts" ADD COLUMN     "corrects_draft_id" UUID;

-- CreateTable
CREATE TABLE "application_review_authorizations" (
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

    CONSTRAINT "application_review_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_review_decisions" (
    "id" UUID NOT NULL,
    "review_item_id" UUID NOT NULL,
    "outcome" "ApplicationReviewStatus" NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "reviewer_assignment_id" UUID NOT NULL,
    "review_authorization_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "independent_review_required" BOOLEAN NOT NULL,
    "reviewer_submitted" BOOLEAN NOT NULL,
    "decided_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_review_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "participant_application_drafts_corrects_draft_id_key" ON "participant_application_drafts"("corrects_draft_id");

-- CreateIndex
CREATE INDEX "application_review_authorizations_facility_id_granted_at_idx" ON "application_review_authorizations"("facility_id", "granted_at");

-- CreateIndex
CREATE UNIQUE INDEX "application_review_authorizations_one_open" ON "application_review_authorizations"("assignment_id") WHERE (revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "application_review_decisions_review_item_id_key" ON "application_review_decisions"("review_item_id");

-- CreateIndex
CREATE INDEX "application_review_decisions_facility_id_decided_at_idx" ON "application_review_decisions"("facility_id", "decided_at");

-- AddForeignKey
ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_corrects_draft_id_fkey" FOREIGN KEY ("corrects_draft_id") REFERENCES "participant_application_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_authorizations" ADD CONSTRAINT "application_review_authorizations_assignment_id_facility_i_fkey" FOREIGN KEY ("assignment_id", "facility_id", "account_id") REFERENCES "access_assignments"("id", "facility_id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_authorizations" ADD CONSTRAINT "application_review_authorizations_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_authorizations" ADD CONSTRAINT "application_review_authorizations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_authorizations" ADD CONSTRAINT "application_review_authorizations_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_authorizations" ADD CONSTRAINT "application_review_authorizations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_decisions" ADD CONSTRAINT "application_review_decisions_review_item_id_fkey" FOREIGN KEY ("review_item_id") REFERENCES "application_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_decisions" ADD CONSTRAINT "application_review_decisions_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_decisions" ADD CONSTRAINT "application_review_decisions_reviewer_assignment_id_facili_fkey" FOREIGN KEY ("reviewer_assignment_id", "facility_id", "reviewer_id") REFERENCES "access_assignments"("id", "facility_id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_decisions" ADD CONSTRAINT "application_review_decisions_review_authorization_id_fkey" FOREIGN KEY ("review_authorization_id") REFERENCES "application_review_authorizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_decisions" ADD CONSTRAINT "application_review_decisions_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------------------------------
-- Review authorization: real reasons, a revocation recorded once by one actor, time and reason, and nobody authorizes
-- themselves.
ALTER TABLE "application_review_authorizations"
  ADD CONSTRAINT "application_review_authorizations_reason_check" CHECK (btrim("grant_reason") <> ''),
  ADD CONSTRAINT "application_review_authorizations_revocation_record_check" CHECK (
    ("revoked_by_id" IS NULL AND "revoked_at" IS NULL AND "revocation_reason" IS NULL)
    OR ("revoked_by_id" IS NOT NULL AND "revoked_at" IS NOT NULL AND btrim(COALESCE("revocation_reason", '')) <> '' AND "revoked_at" >= "granted_at")),
  ADD CONSTRAINT "application_review_authorizations_not_self_check" CHECK ("granted_by_id" <> "account_id");

-- Only a COIII facility assignment carries application review authority, and only an active supervisor of that facility
-- grants it. It starts open.
CREATE FUNCTION "application_review_authorizations_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NEW."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'application_review_authorizations: an authorization starts open';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "id" = NEW."assignment_id" AND "permission_group" = 'COIII' AND "scope_type" = 'FACILITY'
  ) THEN
    RAISE EXCEPTION 'application_review_authorizations require a COIII facility assignment';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "account_id" = NEW."granted_by_id" AND "facility_id" = NEW."facility_id"
      AND "permission_group" = 'SUPERVISOR' AND "scope_type" = 'FACILITY' AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'application_review_authorizations: only an active supervisor of the facility grants review authority';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_authorizations_check_insert"
  BEFORE INSERT ON "application_review_authorizations"
  FOR EACH ROW EXECUTE FUNCTION "application_review_authorizations_check_insert"();

-- Never deleted. The one permitted update records its revocation, once, by an active supervisor of the facility.
CREATE FUNCTION "application_review_authorizations_guard_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'application_review_authorizations is append-only';
  END IF;
  IF OLD."revoked_at" IS NOT NULL
    OR NEW."id" IS DISTINCT FROM OLD."id" OR NEW."assignment_id" IS DISTINCT FROM OLD."assignment_id"
    OR NEW."facility_id" IS DISTINCT FROM OLD."facility_id" OR NEW."account_id" IS DISTINCT FROM OLD."account_id"
    OR NEW."granted_by_id" IS DISTINCT FROM OLD."granted_by_id" OR NEW."granted_at" IS DISTINCT FROM OLD."granted_at"
    OR NEW."grant_reason" IS DISTINCT FROM OLD."grant_reason" THEN
    RAISE EXCEPTION 'application_review_authorizations is append-only';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "account_id" = NEW."revoked_by_id" AND "facility_id" = OLD."facility_id"
      AND "permission_group" = 'SUPERVISOR' AND "scope_type" = 'FACILITY' AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'application_review_authorizations: only an active supervisor of the facility revokes review authority';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_authorizations_guard_history"
  BEFORE UPDATE OR DELETE ON "application_review_authorizations"
  FOR EACH ROW EXECUTE FUNCTION "application_review_authorizations_guard_history"();

-- ---------------------------------------------------------------------------------------------------------------------
-- Review decisions: a decided outcome, a real reason (the same character rules as a question's), and never a reviewer who
-- submitted the application under an independent-review policy.
ALTER TABLE "application_review_decisions"
  ADD CONSTRAINT "application_review_decisions_outcome_check" CHECK ("outcome" <> 'AWAITING_REVIEW'),
  ADD CONSTRAINT "application_review_decisions_reason_check" CHECK (
    char_length("reason") BETWEEN 1 AND 1000
    AND "reason" !~ '^\s' AND "reason" !~ '\s$'
    AND "reason" !~ '[\u0001-\u0008\u000B-\u001F\u007F]'
  ),
  ADD CONSTRAINT "application_review_decisions_independence_check" CHECK (NOT ("independent_review_required" AND "reviewer_submitted"));

-- A decision is recorded only for an item awaiting review, at its participant's CURRENT facility, after queue entry, by a
-- reviewer whose open application review authorization rests on their own active COIII assignment at that facility,
-- with the facility's independence policy and the reviewer's overlap with submission recorded exactly.
CREATE FUNCTION "application_review_decisions_check_insert"() RETURNS trigger AS $$
DECLARE
  item RECORD;
BEGIN
  SELECT "status", "account_id", "submitted_by_id", "submitted_at" INTO item FROM "application_review_items" WHERE "id" = NEW."review_item_id";
  IF NOT FOUND OR item."status" <> 'AWAITING_REVIEW' THEN
    RAISE EXCEPTION 'application_review_decisions: the item must be awaiting review';
  END IF;
  IF NEW."decided_at" < item."submitted_at" THEN
    RAISE EXCEPTION 'application_review_decisions: a decision follows queue entry';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "participant_profiles" WHERE "account_id" = item."account_id" AND "current_facility_id" = NEW."facility_id") THEN
    RAISE EXCEPTION 'application_review_decisions: review happens at the participant''s current facility';
  END IF;
  IF NEW."reviewer_submitted" IS DISTINCT FROM (item."submitted_by_id" = NEW."reviewer_id") THEN
    RAISE EXCEPTION 'application_review_decisions: the reviewer''s overlap with submission must be recorded exactly';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "facilities" WHERE "id" = NEW."facility_id" AND "independent_application_review" = NEW."independent_review_required") THEN
    RAISE EXCEPTION 'application_review_decisions: the facility''s independence policy must be recorded exactly';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "application_review_authorizations" AS review_grant
    JOIN "access_assignments" AS assignment ON assignment."id" = review_grant."assignment_id"
    WHERE review_grant."id" = NEW."review_authorization_id" AND review_grant."assignment_id" = NEW."reviewer_assignment_id"
      AND review_grant."account_id" = NEW."reviewer_id" AND review_grant."facility_id" = NEW."facility_id"
      AND review_grant."revoked_at" IS NULL AND review_grant."granted_at" <= NEW."decided_at"
      AND assignment."permission_group" = 'COIII' AND assignment."scope_type" = 'FACILITY' AND assignment."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'application_review_decisions: the reviewer needs open application review authority on their own active COIII assignment at the facility';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_decisions_check_insert"
  BEFORE INSERT ON "application_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "application_review_decisions_check_insert"();

CREATE FUNCTION "application_review_decisions_guard_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'application_review_decisions: a recorded decision never changes';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_decisions_guard_change"
  BEFORE UPDATE OR DELETE ON "application_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "application_review_decisions_guard_change"();

-- ---------------------------------------------------------------------------------------------------------------------
-- The review item guard, replaced: never deleted; the submitted version, its attribution and its review clock never
-- change; the one permitted update moves status from AWAITING_REVIEW to the outcome of its recorded decision, once.
CREATE OR REPLACE FUNCTION "application_review_items_guard_change"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'application_review_items: a submitted version and its review clock never change';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."consent_id" IS DISTINCT FROM OLD."consent_id" OR NEW."draft_id" IS DISTINCT FROM OLD."draft_id"
     OR NEW."account_id" IS DISTINCT FROM OLD."account_id" OR NEW."program_location_id" IS DISTINCT FROM OLD."program_location_id"
     OR NEW."form_version_id" IS DISTINCT FROM OLD."form_version_id"
     OR NEW."submitted_by_id" IS DISTINCT FROM OLD."submitted_by_id" OR NEW."submitted_facility_id" IS DISTINCT FROM OLD."submitted_facility_id"
     OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" OR NEW."review_due_at" IS DISTINCT FROM OLD."review_due_at" THEN
    RAISE EXCEPTION 'application_review_items: a submitted version and its review clock never change';
  END IF;
  IF OLD."status" <> 'AWAITING_REVIEW' OR NEW."status" = 'AWAITING_REVIEW'
     OR NOT EXISTS (SELECT 1 FROM "application_review_decisions" WHERE "review_item_id" = OLD."id" AND "outcome" = NEW."status") THEN
    RAISE EXCEPTION 'application_review_items: status changes only once, to the outcome of its recorded decision';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------------------------------------------------
-- The application-row guard, replaced. It keeps everything the previous guard enforced and adds the return lifecycle:
--   * a correction (corrects_draft_id) is inserted only for the same participant's RETURNED application, on the same
--     program-location and form version, and the link never changes;
--   * a SUBMITTED application moves only to RETURNED, with its information untouched, and only when a return decision is
--     recorded for its review item; every other change to a submitted application is refused;
--   * a RETURNED application never changes again.
CREATE OR REPLACE FUNCTION "participant_application_drafts_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."account_id" AND "category" = 'PARTICIPANT') THEN
      RAISE EXCEPTION 'participant_application_drafts requires a participant account';
    END IF;
    IF NEW."status" <> 'DRAFT' OR NEW."revision" <> 1 THEN
      RAISE EXCEPTION 'an application draft starts as a DRAFT at revision 1';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "application_form_versions"
      WHERE "id" = NEW."form_version_id" AND "program_location_id" = NEW."program_location_id" AND "status" = 'PUBLISHED'
    ) THEN
      RAISE EXCEPTION 'an application draft starts on its program-location''s published form version';
    END IF;
    IF NEW."corrects_draft_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "participant_application_drafts" AS earlier
      WHERE earlier."id" = NEW."corrects_draft_id" AND earlier."status" = 'RETURNED' AND earlier."account_id" = NEW."account_id"
        AND earlier."program_location_id" = NEW."program_location_id" AND earlier."form_version_id" = NEW."form_version_id"
    ) THEN
      RAISE EXCEPTION 'a correction is a new draft for the same participant, program-location and form version as a returned application';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."account_id", NEW."program_location_id", NEW."form_version_id", NEW."created_at", NEW."corrects_draft_id")
     IS DISTINCT FROM (OLD."id", OLD."account_id", OLD."program_location_id", OLD."form_version_id", OLD."created_at", OLD."corrects_draft_id") THEN
    RAISE EXCEPTION 'an application draft keeps its participant, program-location, form version, creation time and correction link';
  END IF;
  IF OLD."status" = 'RETURNED' THEN
    RAISE EXCEPTION 'a returned application never changes';
  END IF;
  IF OLD."status" = 'SUBMITTED' THEN
    IF NEW."status" <> 'RETURNED'
       OR (NEW."info_preferred_name", NEW."info_destination", NEW."info_employment_plan", NEW."info_transportation_plan",
           NEW."info_payment_ability", NEW."info_communication_needs", NEW."info_release_date", NEW."info_release_date_certainty",
           NEW."info_confirmed_revision", NEW."last_edited_at")
          IS DISTINCT FROM
          (OLD."info_preferred_name", OLD."info_destination", OLD."info_employment_plan", OLD."info_transportation_plan",
           OLD."info_payment_ability", OLD."info_communication_needs", OLD."info_release_date", OLD."info_release_date_certainty",
           OLD."info_confirmed_revision", OLD."last_edited_at")
       OR NEW."revision" <> OLD."revision" + 1
       OR NOT EXISTS (
         SELECT 1 FROM "application_review_decisions" AS decision JOIN "application_review_items" AS item ON item."id" = decision."review_item_id"
         WHERE item."draft_id" = OLD."id" AND decision."outcome" = 'RETURNED_FOR_CORRECTION'
       ) THEN
      RAISE EXCEPTION 'a submitted application never changes, except to be returned after a recorded return decision';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('DRAFT', 'APPROVED'))
       OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('APPROVED', 'DRAFT', 'SUBMITTED'))) THEN
    RAISE EXCEPTION 'that application status change is not allowed';
  END IF;
  IF OLD."status" = 'APPROVED' AND (
       NEW."info_preferred_name", NEW."info_destination", NEW."info_employment_plan", NEW."info_transportation_plan",
       NEW."info_payment_ability", NEW."info_communication_needs", NEW."info_release_date", NEW."info_release_date_certainty",
       NEW."info_confirmed_revision"
     ) IS DISTINCT FROM (
       OLD."info_preferred_name", OLD."info_destination", OLD."info_employment_plan", OLD."info_transportation_plan",
       OLD."info_payment_ability", OLD."info_communication_needs", OLD."info_release_date", OLD."info_release_date_certainty",
       OLD."info_confirmed_revision"
     ) THEN
    RAISE EXCEPTION 'an approved application is locked';
  END IF;
  IF NEW."revision" <> OLD."revision" + 1 THEN
    RAISE EXCEPTION 'each change to an application draft advances the revision by one';
  END IF;
  IF NEW."last_edited_at" < OLD."last_edited_at" THEN
    RAISE EXCEPTION 'an application draft''s last edit time never moves back';
  END IF;
  IF NEW."status" = 'APPROVED' THEN
    IF NEW."info_confirmed_revision" IS NULL THEN
      RAISE EXCEPTION 'an application is approved only after the participant confirmed their information';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "application_form_versions" WHERE "id" = NEW."form_version_id" AND "status" = 'PUBLISHED') THEN
      RAISE EXCEPTION 'an application is approved only on its program-location''s published form version';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "application_form_questions" AS question
      WHERE question."form_version_id" = NEW."form_version_id" AND question."required"
        AND NOT EXISTS (SELECT 1 FROM "participant_application_answers" AS answer WHERE answer."draft_id" = NEW."id" AND answer."question_id" = question."id")
    ) THEN
      RAISE EXCEPTION 'an application is approved only when every required question has an answer';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
