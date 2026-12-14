-- Participant application consent and COIII submission into DOC review (PRD sections 6, 11, 12, 13 and 23), step 2 of
-- 2. Additive: four enums, three tables with their CHECKs, indexes, foreign keys and guard triggers, a widened
-- one-active-application index and a replaced draft update guard. The two draft statuses these rules use were added by
-- the previous migration. No existing row changes and nothing is backfilled. Nothing here delivers anything to a
-- provider: there is no delivery, notification or provider-readable record, and no DOC review decision.
--
-- Lifecycle of the participant's own application row (participant_application_drafts):
--   DRAFT -> APPROVED (participant approval locks the exact version)         APPROVED -> DRAFT (Make changes revokes it)
--   APPROVED -> APPROVED (fresh approval of the same version after expiry)   APPROVED -> SUBMITTED (queue entry)
--   SUBMITTED never changes again.
-- A consent (participant_application_consents) authorizes ONE draft revision, its form version and its content digest
-- for 24 hours. Queue entry consumes it once and creates the review item (application_review_items), which starts the
-- facility review clock. Every approval, Make changes and queue entry is also written to application_events.

-- CreateEnum
CREATE TYPE "ApplicationConsentStatus" AS ENUM ('APPROVED', 'REVOKED', 'EXPIRED', 'CONSUMED');

-- CreateEnum
CREATE TYPE "ApplicationConsentMethod" AS ENUM ('DIGITAL');

-- CreateEnum
CREATE TYPE "ApplicationReviewStatus" AS ENUM ('AWAITING_REVIEW');

-- CreateEnum
CREATE TYPE "ApplicationEventKind" AS ENUM ('APPROVED', 'CHANGES_MADE', 'SUBMITTED');

-- One active application per participant and program-location (PRD sections 11 and 23): a draft, an approved
-- application awaiting staff submission, or one awaiting DOC review.
DROP INDEX "participant_application_drafts_one_active";
CREATE UNIQUE INDEX "participant_application_drafts_one_active" ON "participant_application_drafts"("account_id", "program_location_id") WHERE (status IN ('DRAFT', 'APPROVED', 'SUBMITTED'));

-- CreateTable
CREATE TABLE "participant_application_consents" (
    "id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "draft_revision" INTEGER NOT NULL,
    -- SHA-256 of the recipient program-location, form version, confirmed information, answers and attachments (none
    -- exist yet), in a fixed order. Compared again at queue entry, beside the draft revision.
    "content_digest" CHAR(64) NOT NULL,
    "method" "ApplicationConsentMethod" NOT NULL DEFAULT 'DIGITAL',
    "status" "ApplicationConsentStatus" NOT NULL DEFAULT 'APPROVED',
    "approved_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "participant_application_consents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "participant_application_consents_revision_check" CHECK ("draft_revision" >= 1),
    CONSTRAINT "participant_application_consents_digest_check" CHECK ("content_digest" ~ '^[0-9a-f]{64}$'),
    -- The window to enter facility review is exactly 24 hours after approval.
    CONSTRAINT "participant_application_consents_window_check" CHECK ("expires_at" = "approved_at" + interval '24 hours'),
    -- Only an unused approval is open; every other status records when it ended.
    CONSTRAINT "participant_application_consents_ended_check" CHECK (("status" = 'APPROVED') = ("ended_at" IS NULL)),
    CONSTRAINT "participant_application_consents_times_check" CHECK ("ended_at" IS NULL OR "ended_at" >= "approved_at"),
    -- Consumed (entered into review) strictly inside the window; marked expired only once the window has passed.
    CONSTRAINT "participant_application_consents_consumed_check" CHECK ("status" <> 'CONSUMED' OR "ended_at" < "expires_at"),
    CONSTRAINT "participant_application_consents_expired_check" CHECK ("status" <> 'EXPIRED' OR "ended_at" >= "expires_at")
);

-- CreateTable
CREATE TABLE "application_review_items" (
    "id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "status" "ApplicationReviewStatus" NOT NULL DEFAULT 'AWAITING_REVIEW',
    "submitted_by_id" UUID NOT NULL,
    "submitted_facility_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "review_due_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_review_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "application_review_items_due_check" CHECK ("review_due_at" > "submitted_at")
);

-- CreateTable
CREATE TABLE "application_events" (
    "id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "facility_id" UUID,
    "kind" "ApplicationEventKind" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_events_pkey" PRIMARY KEY ("id"),
    -- Only a queue entry is a facility act.
    CONSTRAINT "application_events_facility_check" CHECK (("kind" = 'SUBMITTED') = ("facility_id" IS NOT NULL))
);

-- Only one version of an application can be authorized for submission at a time.
CREATE UNIQUE INDEX "participant_application_consents_one_open" ON "participant_application_consents"("draft_id") WHERE (status = 'APPROVED');

-- CreateIndex
CREATE INDEX "participant_application_consents_draft_id_approved_at_idx" ON "participant_application_consents"("draft_id", "approved_at");

-- CreateIndex
CREATE INDEX "participant_application_consents_account_id_idx" ON "participant_application_consents"("account_id");

-- CreateIndex
CREATE INDEX "participant_application_consents_status_expires_at_idx" ON "participant_application_consents"("status", "expires_at");

-- A consent is consumed at most once: one review item per consent, and one fixed submitted version per application.
CREATE UNIQUE INDEX "application_review_items_consent_id_key" ON "application_review_items"("consent_id");

-- CreateIndex
CREATE UNIQUE INDEX "application_review_items_draft_id_key" ON "application_review_items"("draft_id");

-- CreateIndex
CREATE INDEX "application_review_items_account_id_idx" ON "application_review_items"("account_id");

-- CreateIndex
CREATE INDEX "application_review_items_status_review_due_at_idx" ON "application_review_items"("status", "review_due_at");

-- CreateIndex
CREATE INDEX "application_events_draft_id_occurred_at_idx" ON "application_events"("draft_id", "occurred_at");

-- CreateIndex
CREATE INDEX "application_events_facility_id_occurred_at_idx" ON "application_events"("facility_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "participant_application_consents" ADD CONSTRAINT "participant_application_consents_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "participant_application_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_consents" ADD CONSTRAINT "participant_application_consents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_consents" ADD CONSTRAINT "participant_application_consents_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_consents" ADD CONSTRAINT "participant_application_consents_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "participant_application_consents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "participant_application_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_review_items" ADD CONSTRAINT "application_review_items_submitted_facility_id_fkey" FOREIGN KEY ("submitted_facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "participant_application_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "participant_application_consents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Guards --------------------------------------------------------------------------------------------------

-- The draft guard, replaced. It keeps everything the earlier guard enforced (a participant's DRAFT at revision 1 on its
-- program-location's PUBLISHED form version to start; the participant, program-location, form version and creation time
-- never change; every change advances the revision by one; the last edit time never moves back) and adds the lifecycle:
-- only the transitions above are allowed; an APPROVED application's information and confirmation never change (its
-- answers are locked by participant_application_answers_guard, which allows changes only while DRAFT); SUBMITTED never
-- changes again. An approval, including a fresh one after expiry, is only possible for a complete application: the
-- participant confirmed the information, every required question of the form version has an answer, and that form
-- version is still the program-location's PUBLISHED version.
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
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."account_id", NEW."program_location_id", NEW."form_version_id", NEW."created_at")
     IS DISTINCT FROM (OLD."id", OLD."account_id", OLD."program_location_id", OLD."form_version_id", OLD."created_at") THEN
    RAISE EXCEPTION 'an application draft keeps its participant, program-location, form version and creation time';
  END IF;
  IF OLD."status" = 'SUBMITTED' THEN
    RAISE EXCEPTION 'a submitted application never changes';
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

-- A consent is created open, by the participant who owns the application, for its own program-location, form version
-- and current approved revision.
CREATE FUNCTION "participant_application_consents_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" <> 'APPROVED' THEN
    RAISE EXCEPTION 'participant_application_consents: a consent starts open';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "participant_application_drafts" AS draft JOIN "accounts" AS account ON account."id" = draft."account_id"
    WHERE draft."id" = NEW."draft_id" AND draft."account_id" = NEW."account_id" AND account."category" = 'PARTICIPANT'
      AND draft."program_location_id" = NEW."program_location_id" AND draft."form_version_id" = NEW."form_version_id"
      AND draft."status" = 'APPROVED' AND draft."revision" = NEW."draft_revision"
  ) THEN
    RAISE EXCEPTION 'participant_application_consents: the consent must match the participant''s approved application revision';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_application_consents_check_insert"
  BEFORE INSERT ON "participant_application_consents"
  FOR EACH ROW EXECUTE FUNCTION "participant_application_consents_check_insert"();

-- A consent's facts never change. It ends once (revoked, expired or consumed) and never reopens or changes again.
CREATE FUNCTION "participant_application_consents_guard_update"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."draft_id" IS DISTINCT FROM OLD."draft_id" OR NEW."account_id" IS DISTINCT FROM OLD."account_id"
     OR NEW."program_location_id" IS DISTINCT FROM OLD."program_location_id" OR NEW."form_version_id" IS DISTINCT FROM OLD."form_version_id"
     OR NEW."draft_revision" IS DISTINCT FROM OLD."draft_revision" OR NEW."content_digest" IS DISTINCT FROM OLD."content_digest"
     OR NEW."method" IS DISTINCT FROM OLD."method"
     OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at" OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at" THEN
    RAISE EXCEPTION 'participant_application_consents: what was approved never changes';
  END IF;
  IF OLD."status" <> 'APPROVED' THEN
    RAISE EXCEPTION 'participant_application_consents: an ended consent never changes';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_application_consents_guard_update"
  BEFORE UPDATE ON "participant_application_consents"
  FOR EACH ROW EXECUTE FUNCTION "participant_application_consents_guard_update"();

CREATE FUNCTION "participant_application_consents_no_delete"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'participant_application_consents: consent history is not deleted here';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_application_consents_no_delete"
  BEFORE DELETE ON "participant_application_consents"
  FOR EACH ROW EXECUTE FUNCTION "participant_application_consents_no_delete"();

-- A review item is the consumed consent's exact version: same application, participant, program-location and form
-- version, entered strictly inside the consent's 24-hour window by a professional account, for the application row that
-- was locked as SUBMITTED at the revision after the approved one.
CREATE FUNCTION "application_review_items_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "participant_application_consents" AS consent
    JOIN "participant_application_drafts" AS draft ON draft."id" = consent."draft_id"
    WHERE consent."id" = NEW."consent_id" AND consent."status" = 'CONSUMED' AND consent."ended_at" = NEW."submitted_at"
      AND consent."draft_id" = NEW."draft_id" AND consent."account_id" = NEW."account_id"
      AND consent."program_location_id" = NEW."program_location_id" AND consent."form_version_id" = NEW."form_version_id"
      AND NEW."submitted_at" >= consent."approved_at" AND NEW."submitted_at" < consent."expires_at"
      AND draft."status" = 'SUBMITTED' AND draft."revision" = consent."draft_revision" + 1
  ) THEN
    RAISE EXCEPTION 'application_review_items: a review item needs its consent consumed inside the window, for the exact submitted version';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."submitted_by_id" AND "category" = 'PROFESSIONAL') THEN
    RAISE EXCEPTION 'application_review_items: only facility staff submit into review';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_items_check_insert"
  BEFORE INSERT ON "application_review_items"
  FOR EACH ROW EXECUTE FUNCTION "application_review_items_check_insert"();

-- DOC review decisions are not built: the submitted version, its attribution and its review clock never change here.
CREATE FUNCTION "application_review_items_guard_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'application_review_items: a submitted version and its review clock never change';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_items_guard_change"
  BEFORE UPDATE OR DELETE ON "application_review_items"
  FOR EACH ROW EXECUTE FUNCTION "application_review_items_guard_change"();

-- An event names the consent it belongs to (same application and participant). The participant's own approval and Make
-- changes are acts of that participant; a queue entry is an act of a professional account, on a consumed consent.
CREATE FUNCTION "application_events_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "participant_application_consents" AS consent
    WHERE consent."id" = NEW."consent_id" AND consent."draft_id" = NEW."draft_id" AND consent."account_id" = NEW."account_id"
  ) THEN
    RAISE EXCEPTION 'application_events: the event must belong to the consent''s application and participant';
  END IF;
  IF NEW."kind" = 'SUBMITTED' THEN
    IF NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."actor_id" AND "category" = 'PROFESSIONAL') THEN
      RAISE EXCEPTION 'application_events: only facility staff enter an application into review';
    END IF;
  ELSIF NEW."actor_id" <> NEW."account_id" THEN
    RAISE EXCEPTION 'application_events: approval and Make changes are the participant''s own acts';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_events_check_insert"
  BEFORE INSERT ON "application_events"
  FOR EACH ROW EXECUTE FUNCTION "application_events_check_insert"();

CREATE FUNCTION "application_events_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'application_events: application history is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_events_append_only"
  BEFORE UPDATE OR DELETE ON "application_events"
  FOR EACH ROW EXECUTE FUNCTION "application_events_append_only"();
