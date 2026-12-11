-- Participant application drafts (PRD sections 11, 12 and 23; wireframes 04 to 07): a participant's private, unsent
-- application to one program-location, pinned to the exact published form version it was started on, and its saved
-- answers. Additive: one enum, two tables, CHECKs, partial unique index, foreign keys and guard triggers. No existing
-- row, column or constraint changes, and nothing is backfilled.
--
-- A draft creates no consent, submission, review case, queue task, delivery or provider notification. Answers live only
-- in participant_application_answers: never in a URL, a log line or another table. A later form publication supersedes
-- the version a draft uses but never changes it, so the draft keeps exactly the questions and answers it had.

-- CreateEnum
CREATE TYPE "ApplicationDraftStatus" AS ENUM ('DRAFT');

-- CreateTable
CREATE TABLE "participant_application_drafts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "status" "ApplicationDraftStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "last_edited_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "participant_application_drafts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "participant_application_drafts_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "participant_application_drafts_times_check" CHECK ("last_edited_at" >= "created_at")
);

-- CreateTable
CREATE TABLE "participant_application_answers" (
    "id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "answer_text" VARCHAR(300),
    "answer_number" INTEGER,

    CONSTRAINT "participant_application_answers_pkey" PRIMARY KEY ("id"),
    -- Exactly one value: text for short text, single choice and yes/no/unsure; a whole number for a number question.
    CONSTRAINT "participant_application_answers_value_check" CHECK (("answer_text" IS NULL) <> ("answer_number" IS NULL)),
    -- Plain one-line text, stored trimmed and non-blank, with no control characters. A blank answer has no row.
    CONSTRAINT "participant_application_answers_text_check" CHECK (
      "answer_text" IS NULL OR (btrim("answer_text") = "answer_text" AND "answer_text" <> '' AND "answer_text" !~ '[[:cntrl:]]')
    )
);

-- CreateIndex
CREATE INDEX "participant_application_drafts_account_id_last_edited_at_idx" ON "participant_application_drafts"("account_id", "last_edited_at");

-- CreateIndex
CREATE INDEX "participant_application_drafts_program_location_id_idx" ON "participant_application_drafts"("program_location_id");

-- CreateIndex
CREATE INDEX "participant_application_drafts_form_version_id_idx" ON "participant_application_drafts"("form_version_id");

-- One active application per participant and program-location (PRD sections 11 and 23), however two pages race. Only
-- DRAFT exists so far; the later approved, submitted, delivered and waitlisted statuses must join this index.
CREATE UNIQUE INDEX "participant_application_drafts_one_active" ON "participant_application_drafts"("account_id", "program_location_id") WHERE (status = 'DRAFT');

-- CreateIndex
CREATE INDEX "participant_application_answers_question_id_idx" ON "participant_application_answers"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "participant_application_answers_draft_id_question_id_key" ON "participant_application_answers"("draft_id", "question_id");

-- AddForeignKey
ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_answers" ADD CONSTRAINT "participant_application_answers_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "participant_application_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_application_answers" ADD CONSTRAINT "participant_application_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "application_form_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Guards --------------------------------------------------------------------------------------------------

-- A draft starts as a participant's DRAFT at revision 1 on its program-location's PUBLISHED form version. It keeps its
-- participant, program-location, form version and creation time; every change advances the revision by exactly one, so
-- a path that skips the service cannot rewrite a draft without invalidating every page that showed the earlier one.
CREATE FUNCTION "participant_application_drafts_guard"() RETURNS trigger AS $$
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
  IF NEW."revision" <> OLD."revision" + 1 THEN
    RAISE EXCEPTION 'each change to an application draft advances the revision by one';
  END IF;
  IF NEW."last_edited_at" < OLD."last_edited_at" THEN
    RAISE EXCEPTION 'an application draft''s last edit time never moves back';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_application_drafts_guard"
  BEFORE INSERT OR UPDATE ON "participant_application_drafts"
  FOR EACH ROW EXECUTE FUNCTION "participant_application_drafts_guard"();

-- Answers change only while their application is a DRAFT, keep their draft and question, answer a question of the
-- draft's own form version, and fit that question: a listed choice, exactly Yes, No or Unsure, a short one-line text, or
-- a whole number from 0 to 1,000,000 inside the question's own bounds.
CREATE FUNCTION "participant_application_answers_guard"() RETURNS trigger AS $$
DECLARE
  draft RECORD;
  question RECORD;
  row_draft UUID;
BEGIN
  row_draft := CASE WHEN TG_OP = 'DELETE' THEN OLD."draft_id" ELSE NEW."draft_id" END;
  IF TG_OP = 'UPDATE' AND (NEW."draft_id" <> OLD."draft_id" OR NEW."question_id" <> OLD."question_id") THEN
    RAISE EXCEPTION 'an application answer keeps its draft and question';
  END IF;
  SELECT "status", "form_version_id" INTO draft FROM "participant_application_drafts" WHERE "id" = row_draft;
  IF draft."status" IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'application answers change only while their application is a DRAFT';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT "form_version_id", "question_type", "choices", "number_min", "number_max" INTO question
    FROM "application_form_questions" WHERE "id" = NEW."question_id";
  IF question."form_version_id" IS DISTINCT FROM draft."form_version_id" THEN
    RAISE EXCEPTION 'an application answer belongs to a question of its draft''s own form version';
  END IF;
  IF question."question_type" = 'NUMBER' THEN
    IF NEW."answer_number" IS NULL OR NEW."answer_number" < 0 OR NEW."answer_number" > 1000000
       OR (question."number_min" IS NOT NULL AND NEW."answer_number" < question."number_min")
       OR (question."number_max" IS NOT NULL AND NEW."answer_number" > question."number_max") THEN
      RAISE EXCEPTION 'a number answer is a whole number inside its question''s bounds';
    END IF;
  ELSIF NEW."answer_text" IS NULL THEN
    RAISE EXCEPTION 'this question takes a text answer';
  ELSIF question."question_type" = 'SINGLE_CHOICE' AND NOT (NEW."answer_text" = ANY (question."choices")) THEN
    RAISE EXCEPTION 'a single-choice answer is one of its question''s choices';
  ELSIF question."question_type" = 'YES_NO_UNSURE' AND NEW."answer_text" NOT IN ('Yes', 'No', 'Unsure') THEN
    RAISE EXCEPTION 'a yes/no/unsure answer is Yes, No or Unsure';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_application_answers_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "participant_application_answers"
  FOR EACH ROW EXECUTE FUNCTION "participant_application_answers_guard"();
