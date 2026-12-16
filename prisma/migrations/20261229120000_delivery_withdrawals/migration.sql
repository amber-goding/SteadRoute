-- CreateTable
CREATE TABLE "delivery_withdrawals" (
    "inbox_item_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "review_reason" VARCHAR(500),
    "reviewer_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by_id" UUID,

    CONSTRAINT "delivery_withdrawals_pkey" PRIMARY KEY ("inbox_item_id")
);

ALTER TABLE delivery_withdrawals ADD CONSTRAINT withdrawal_timeline CHECK (
  due_at >= requested_at AND (
    (reviewer_id IS NULL AND reviewed_at IS NULL AND review_reason IS NULL AND delivered_at IS NULL)
    OR (reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL AND reviewed_at >= requested_at
      AND review_reason IS NOT NULL AND length(btrim(review_reason)) > 0 AND delivered_at IS NOT NULL AND delivered_at >= reviewed_at)
  ) AND ((acknowledged_at IS NULL AND acknowledged_by_id IS NULL)
    OR (acknowledged_at IS NOT NULL AND acknowledged_by_id IS NOT NULL AND delivered_at IS NOT NULL AND acknowledged_at >= delivered_at))
);

ALTER TABLE delivery_withdrawals
  ADD COLUMN closed_at TIMESTAMPTZ(3),
  ADD COLUMN closed_by_id UUID REFERENCES access_assignments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN closure_note VARCHAR(500),
  ADD CONSTRAINT coordinated_closure CHECK (
    (closed_at IS NULL AND closed_by_id IS NULL AND closure_note IS NULL)
    OR (closed_at IS NOT NULL AND acknowledged_at IS NOT NULL AND closed_at >= acknowledged_at
      AND closed_by_id IS NOT NULL AND closure_note IS NOT NULL AND length(btrim(closure_note)) > 0)
  );

ALTER TABLE participant_application_drafts ADD COLUMN closed_at TIMESTAMPTZ(3);
CREATE UNIQUE INDEX pending_active_application ON participant_application_drafts(account_id, program_location_id)
 WHERE closed_at IS NULL AND status IN ('DRAFT', 'APPROVED', 'SUBMITTED');
DROP INDEX participant_application_drafts_one_active;
ALTER INDEX pending_active_application RENAME TO participant_application_drafts_one_active;

CREATE OR REPLACE FUNCTION "participant_application_drafts_guard"() RETURNS trigger AS $$
BEGIN
  IF NEW.closed_at IS NOT NULL THEN
    IF TG_OP <> 'UPDATE' OR OLD.closed_at IS NOT NULL OR NEW.status <> 'SUBMITTED'
       OR (to_jsonb(NEW) - 'closed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'closed_at')
       OR NOT EXISTS (
         SELECT 1 FROM application_review_items i
         JOIN provider_deliveries d ON d.application_review_item_id=i.id
         JOIN provider_inbox_items p ON p.delivery_id=d.id
         JOIN delivery_withdrawals w ON w.inbox_item_id=p.id
         WHERE i.draft_id=NEW.id AND w.closed_at=NEW.closed_at
       ) THEN
      RAISE EXCEPTION 'closure requires coordinated withdrawal and an unchanged submission';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed application cannot be reopened';
  END IF;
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

-- CreateIndex
CREATE INDEX "delivery_withdrawals_delivered_at_due_at_idx" ON "delivery_withdrawals"("delivered_at", "due_at");

-- AddForeignKey
ALTER TABLE "delivery_withdrawals" ADD CONSTRAINT "delivery_withdrawals_inbox_item_id_fkey" FOREIGN KEY ("inbox_item_id") REFERENCES "provider_inbox_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_withdrawals" ADD CONSTRAINT "delivery_withdrawals_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_withdrawals" ADD CONSTRAINT "delivery_withdrawals_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
