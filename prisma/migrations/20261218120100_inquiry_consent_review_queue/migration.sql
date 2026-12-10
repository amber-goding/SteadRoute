-- Participant consent and COIII submission of a text-only housing question into DOC review (PRD sections 6, 12, 13
-- and 23), step 2 of 2. Additive: three enums, two tables with their CHECKs, indexes, foreign keys and guard triggers,
-- a widened one-open-question index and a replaced draft update guard. The two draft statuses these rules use were
-- added by the previous migration. No existing row changes and nothing is backfilled. Nothing here delivers anything
-- to a provider: there is no delivery, notification or provider-readable record.
--
-- Lifecycle of the participant's own question row (participant_inquiry_drafts):
--   DRAFT -> APPROVED (participant approval locks the exact text)       APPROVED -> DRAFT (Make changes revokes it)
--   APPROVED -> APPROVED (fresh approval of the same text after expiry)  APPROVED -> SUBMITTED (queue entry)
--   DRAFT -> DISCARDED.  DISCARDED and SUBMITTED never change again.
-- A consent (participant_inquiry_consents) authorizes ONE draft revision for 24 hours. Queue entry consumes it once and
-- creates the fixed submitted version (inquiry_review_items), which starts the facility review clock.

-- CreateEnum
CREATE TYPE "InquiryConsentStatus" AS ENUM ('APPROVED', 'REVOKED', 'EXPIRED', 'CONSUMED');

-- CreateEnum
CREATE TYPE "InquiryConsentMethod" AS ENUM ('DIGITAL');

-- CreateEnum
CREATE TYPE "InquiryReviewStatus" AS ENUM ('AWAITING_REVIEW');

-- One active question per participant and program-location: a draft, an approved question awaiting staff submission or
-- a question awaiting DOC review. Discarded drafts do not count.
DROP INDEX "participant_inquiry_drafts_one_open";
CREATE UNIQUE INDEX "participant_inquiry_drafts_one_open" ON "participant_inquiry_drafts"("account_id", "program_location_id") WHERE (status <> 'DISCARDED');

-- CreateTable
CREATE TABLE "participant_inquiry_consents" (
    "id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "draft_revision" INTEGER NOT NULL,
    -- The approved topic: authorized metadata for the facility submission step, kept with the approval so a closed
    -- approval's page never reads the participant's later (private) draft.
    "topic" "InquiryTopic" NOT NULL,
    "content_digest" CHAR(64) NOT NULL,
    "method" "InquiryConsentMethod" NOT NULL DEFAULT 'DIGITAL',
    "status" "InquiryConsentStatus" NOT NULL DEFAULT 'APPROVED',
    "approved_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "participant_inquiry_consents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "participant_inquiry_consents_revision_check" CHECK ("draft_revision" >= 1),
    CONSTRAINT "participant_inquiry_consents_digest_check" CHECK ("content_digest" ~ '^[0-9a-f]{64}$'),
    -- The window to enter facility review is exactly 24 hours after approval.
    CONSTRAINT "participant_inquiry_consents_window_check" CHECK ("expires_at" = "approved_at" + interval '24 hours'),
    -- Only an unused approval is open; every other status records when it ended.
    CONSTRAINT "participant_inquiry_consents_ended_check" CHECK (("status" = 'APPROVED') = ("ended_at" IS NULL)),
    CONSTRAINT "participant_inquiry_consents_times_check" CHECK ("ended_at" IS NULL OR "ended_at" >= "approved_at"),
    -- Consumed (entered into review) strictly inside the window; marked expired only once the window has passed.
    CONSTRAINT "participant_inquiry_consents_consumed_check" CHECK ("status" <> 'CONSUMED' OR "ended_at" < "expires_at"),
    CONSTRAINT "participant_inquiry_consents_expired_check" CHECK ("status" <> 'EXPIRED' OR "ended_at" >= "expires_at")
);

-- Only one version of a question can be authorized for submission at a time.
CREATE UNIQUE INDEX "participant_inquiry_consents_one_open" ON "participant_inquiry_consents"("draft_id") WHERE (status = 'APPROVED');

-- CreateIndex
CREATE INDEX "participant_inquiry_consents_draft_id_approved_at_idx" ON "participant_inquiry_consents"("draft_id", "approved_at");

-- CreateIndex
CREATE INDEX "participant_inquiry_consents_account_id_idx" ON "participant_inquiry_consents"("account_id");

-- CreateIndex
CREATE INDEX "participant_inquiry_consents_status_expires_at_idx" ON "participant_inquiry_consents"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "participant_inquiry_consents" ADD CONSTRAINT "participant_inquiry_consents_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "participant_inquiry_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_inquiry_consents" ADD CONSTRAINT "participant_inquiry_consents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_inquiry_consents" ADD CONSTRAINT "participant_inquiry_consents_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "inquiry_review_items" (
    "id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "topic" "InquiryTopic" NOT NULL,
    "question" VARCHAR(1000) NOT NULL,
    "status" "InquiryReviewStatus" NOT NULL DEFAULT 'AWAITING_REVIEW',
    "submitted_by_id" UUID NOT NULL,
    "submitted_facility_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "review_due_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inquiry_review_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inquiry_review_items_question_check" CHECK (
      char_length("question") BETWEEN 1 AND 1000
      AND "question" !~ '^\s' AND "question" !~ '\s$'
      AND "question" !~ '[\u0001-\u0008\u000B-\u001F\u007F]'
    ),
    CONSTRAINT "inquiry_review_items_due_check" CHECK ("review_due_at" > "submitted_at")
);

-- A consent is consumed at most once: one review item per consent.
CREATE UNIQUE INDEX "inquiry_review_items_consent_id_key" ON "inquiry_review_items"("consent_id");

-- One fixed submitted version per question row (a later return-and-resubmit slice decides how resubmission is kept).
CREATE UNIQUE INDEX "inquiry_review_items_draft_id_key" ON "inquiry_review_items"("draft_id");

-- CreateIndex
CREATE INDEX "inquiry_review_items_account_id_idx" ON "inquiry_review_items"("account_id");

-- CreateIndex
CREATE INDEX "inquiry_review_items_status_review_due_at_idx" ON "inquiry_review_items"("status", "review_due_at");

-- AddForeignKey
ALTER TABLE "inquiry_review_items" ADD CONSTRAINT "inquiry_review_items_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "participant_inquiry_consents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_items" ADD CONSTRAINT "inquiry_review_items_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "participant_inquiry_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_items" ADD CONSTRAINT "inquiry_review_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_items" ADD CONSTRAINT "inquiry_review_items_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_items" ADD CONSTRAINT "inquiry_review_items_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_review_items" ADD CONSTRAINT "inquiry_review_items_submitted_facility_id_fkey" FOREIGN KEY ("submitted_facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The draft update guard, replaced: the participant, program and creation time never change; every change advances
-- the revision by exactly one; only the lifecycle transitions above are allowed; an approved question's topic and text
-- never change (Make changes returns it to DRAFT first); and DISCARDED and SUBMITTED rows never change again.
CREATE OR REPLACE FUNCTION "participant_inquiry_drafts_guard_update"() RETURNS trigger AS $$
BEGIN
  IF NEW."account_id" IS DISTINCT FROM OLD."account_id" OR NEW."program_location_id" IS DISTINCT FROM OLD."program_location_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: the participant, program and creation time never change';
  END IF;
  IF OLD."status" = 'DISCARDED' THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: a discarded draft never changes';
  END IF;
  IF OLD."status" = 'SUBMITTED' THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: a submitted question never changes';
  END IF;
  IF NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('DRAFT', 'APPROVED', 'DISCARDED'))
       OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('APPROVED', 'DRAFT', 'SUBMITTED'))) THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: that status change is not allowed';
  END IF;
  IF OLD."status" = 'APPROVED' AND (NEW."topic" IS DISTINCT FROM OLD."topic" OR NEW."question" IS DISTINCT FROM OLD."question") THEN
    RAISE EXCEPTION 'participant_inquiry_drafts: an approved question is locked';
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

-- A consent is created open, by the participant who owns the draft, for the draft's own program and its current
-- approved revision.
CREATE FUNCTION "participant_inquiry_consents_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" <> 'APPROVED' THEN
    RAISE EXCEPTION 'participant_inquiry_consents: a consent starts open';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "participant_inquiry_drafts" AS draft JOIN "accounts" AS account ON account."id" = draft."account_id"
    WHERE draft."id" = NEW."draft_id" AND draft."account_id" = NEW."account_id" AND account."category" = 'PARTICIPANT'
      AND draft."program_location_id" = NEW."program_location_id" AND draft."status" = 'APPROVED' AND draft."revision" = NEW."draft_revision"
      AND draft."topic" = NEW."topic"
  ) THEN
    RAISE EXCEPTION 'participant_inquiry_consents: the consent must match the participant''s approved draft revision';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_inquiry_consents_check_insert"
  BEFORE INSERT ON "participant_inquiry_consents"
  FOR EACH ROW EXECUTE FUNCTION "participant_inquiry_consents_check_insert"();

-- A consent's facts never change. It ends once (revoked, expired or consumed) and never reopens or changes again.
CREATE FUNCTION "participant_inquiry_consents_guard_update"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."draft_id" IS DISTINCT FROM OLD."draft_id" OR NEW."account_id" IS DISTINCT FROM OLD."account_id"
     OR NEW."program_location_id" IS DISTINCT FROM OLD."program_location_id" OR NEW."draft_revision" IS DISTINCT FROM OLD."draft_revision"
     OR NEW."content_digest" IS DISTINCT FROM OLD."content_digest" OR NEW."method" IS DISTINCT FROM OLD."method"
     OR NEW."topic" IS DISTINCT FROM OLD."topic"
     OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at" OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at" THEN
    RAISE EXCEPTION 'participant_inquiry_consents: what was approved never changes';
  END IF;
  IF OLD."status" <> 'APPROVED' THEN
    RAISE EXCEPTION 'participant_inquiry_consents: an ended consent never changes';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_inquiry_consents_guard_update"
  BEFORE UPDATE ON "participant_inquiry_consents"
  FOR EACH ROW EXECUTE FUNCTION "participant_inquiry_consents_guard_update"();

CREATE FUNCTION "participant_inquiry_consents_no_delete"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'participant_inquiry_consents: consent history is not deleted here';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_inquiry_consents_no_delete"
  BEFORE DELETE ON "participant_inquiry_consents"
  FOR EACH ROW EXECUTE FUNCTION "participant_inquiry_consents_no_delete"();

-- A review item is the consumed consent's exact version: same draft, participant and program, entered strictly inside
-- the consent's 24-hour window by a professional account, with text equal to the question row that was submitted.
CREATE FUNCTION "inquiry_review_items_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "participant_inquiry_consents" AS consent
    JOIN "participant_inquiry_drafts" AS draft ON draft."id" = consent."draft_id"
    WHERE consent."id" = NEW."consent_id" AND consent."status" = 'CONSUMED' AND consent."ended_at" = NEW."submitted_at"
      AND consent."draft_id" = NEW."draft_id" AND consent."account_id" = NEW."account_id" AND consent."program_location_id" = NEW."program_location_id"
      AND NEW."submitted_at" >= consent."approved_at" AND NEW."submitted_at" < consent."expires_at"
      AND draft."status" = 'SUBMITTED' AND draft."revision" = consent."draft_revision" + 1
      AND draft."topic" = NEW."topic" AND draft."question" = NEW."question"
  ) THEN
    RAISE EXCEPTION 'inquiry_review_items: a review item needs its consent consumed inside the window, for the exact submitted version';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."submitted_by_id" AND "category" = 'PROFESSIONAL') THEN
    RAISE EXCEPTION 'inquiry_review_items: only facility staff submit into review';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_items_check_insert"
  BEFORE INSERT ON "inquiry_review_items"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_items_check_insert"();

-- Reviewer decisions are not built: the submitted version, its attribution and its review clock never change here.
CREATE FUNCTION "inquiry_review_items_guard_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'inquiry_review_items: a submitted version and its review clock never change';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_items_guard_change"
  BEFORE UPDATE OR DELETE ON "inquiry_review_items"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_items_guard_change"();
