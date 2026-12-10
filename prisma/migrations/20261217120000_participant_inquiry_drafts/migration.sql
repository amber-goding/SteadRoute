-- Participant inquiry drafts (PRD sections 13, 15 and 23): a participant's private, unsent question to one
-- program-location. Additive: two enums and one table with its indexes, CHECKs, foreign keys and guard triggers. No
-- existing row, column or constraint changes, and nothing is backfilled.
--
-- A draft creates no conversation, consent, review case, queue task, delivery or provider notification. The question
-- text lives only in this row: never in a URL, a log line or another table.

-- CreateEnum
CREATE TYPE "InquiryTopic" AS ENUM ('ELIGIBILITY', 'COSTS', 'EMPLOYMENT', 'DAILY_RULES', 'SERVICES', 'TRANSPORTATION', 'APPLYING', 'OTHER');

-- CreateEnum
CREATE TYPE "InquiryDraftStatus" AS ENUM ('DRAFT', 'DISCARDED');

-- CreateTable
CREATE TABLE "participant_inquiry_drafts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "topic" "InquiryTopic" NOT NULL,
    "question" VARCHAR(1000) NOT NULL,
    "status" "InquiryDraftStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "last_edited_at" TIMESTAMPTZ(3) NOT NULL,
    "discarded_at" TIMESTAMPTZ(3),

    CONSTRAINT "participant_inquiry_drafts_pkey" PRIMARY KEY ("id"),
    -- 1 to 1000 characters, stored trimmed, line breaks as LF, and no other control characters than LF and tab.
    CONSTRAINT "participant_inquiry_drafts_question_check" CHECK (
      char_length("question") BETWEEN 1 AND 1000
      AND "question" !~ '^\s' AND "question" !~ '\s$'
      AND "question" !~ '[\u0001-\u0008\u000B-\u001F\u007F]'
    ),
    CONSTRAINT "participant_inquiry_drafts_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "participant_inquiry_drafts_discarded_check" CHECK (("status" = 'DISCARDED') = ("discarded_at" IS NOT NULL)),
    CONSTRAINT "participant_inquiry_drafts_times_check" CHECK (
      "last_edited_at" >= "created_at" AND ("discarded_at" IS NULL OR "discarded_at" >= "last_edited_at")
    )
);

-- CreateIndex
CREATE INDEX "participant_inquiry_drafts_account_id_last_edited_at_idx" ON "participant_inquiry_drafts"("account_id", "last_edited_at");

-- CreateIndex
CREATE INDEX "participant_inquiry_drafts_program_location_id_idx" ON "participant_inquiry_drafts"("program_location_id");

-- One open draft per participant and program-location. Discarded drafts are kept for their retention period and do not
-- count, so a participant can start again after discarding.
CREATE UNIQUE INDEX "participant_inquiry_drafts_one_open" ON "participant_inquiry_drafts"("account_id", "program_location_id") WHERE (status = 'DRAFT');

-- AddForeignKey
ALTER TABLE "participant_inquiry_drafts" ADD CONSTRAINT "participant_inquiry_drafts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_inquiry_drafts" ADD CONSTRAINT "participant_inquiry_drafts_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only a participant account holds inquiry drafts.
CREATE FUNCTION "participant_inquiry_drafts_check_account"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."account_id" AND "category" = 'PARTICIPANT') THEN
    RAISE EXCEPTION 'participant_inquiry_drafts requires a participant account';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_inquiry_drafts_check_account"
  BEFORE INSERT ON "participant_inquiry_drafts"
  FOR EACH ROW EXECUTE FUNCTION "participant_inquiry_drafts_check_account"();

-- A draft keeps its participant, program and creation time. Every change moves the revision forward by exactly one, so
-- a path that skips the service cannot rewrite a draft without invalidating every page that showed the earlier one. A
-- discarded draft never changes again (it is not reopened; starting again creates a new draft).
CREATE FUNCTION "participant_inquiry_drafts_guard_update"() RETURNS trigger AS $$
BEGIN
  IF NEW."account_id" IS DISTINCT FROM OLD."account_id" OR NEW."program_location_id" IS DISTINCT FROM OLD."program_location_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: the participant, program and creation time never change';
  END IF;
  IF OLD."status" = 'DISCARDED' THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: a discarded draft never changes';
  END IF;
  IF NEW."revision" <> OLD."revision" + 1 THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: each change advances the revision by one';
  END IF;
  IF NEW."last_edited_at" < OLD."last_edited_at" THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: the last edit time never moves back';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_inquiry_drafts_guard_update"
  BEFORE UPDATE ON "participant_inquiry_drafts"
  FOR EACH ROW EXECUTE FUNCTION "participant_inquiry_drafts_guard_update"();
