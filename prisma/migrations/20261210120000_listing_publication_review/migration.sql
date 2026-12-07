-- Listing publication review (PRD sections 8, 9 and 23). Additive: one enum, two tables, two source_evidence
-- columns, CHECKs and triggers. No existing row changes meaning.
--
-- listing_submissions: one row per submission of a draft for review, kept for history. A decision (changes
-- requested or published) is recorded once on the row and is final. listing_review_checks: the structured checks a
-- reviewer completed for a publication decision; a submission cannot become PUBLISHED unless all six required
-- checks exist. source_evidence.value_digest marks evidence recorded for a proposed value and binds it to that
-- exact value, so evidence copied from the base version never certifies a proposal.

CREATE TYPE "ListingSubmissionOutcome" AS ENUM ('PENDING', 'CHANGES_REQUESTED', 'PUBLISHED');

CREATE TABLE "listing_submissions" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "base_version_id" UUID NOT NULL,
    "submitted_revision" INTEGER NOT NULL,
    "submitted_by_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "attestation_confirmed" BOOLEAN NOT NULL,
    "confirms_whole_listing" BOOLEAN NOT NULL DEFAULT false,
    "changed_fields" TEXT[],
    "outcome" "ListingSubmissionOutcome" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_reason" VARCHAR(500),
    "applied_confirmation_at" TIMESTAMPTZ(3),
    "confirmation_basis" VARCHAR(30),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_submissions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "listing_submissions_listing_version_id_submitted_revision_key" ON "listing_submissions"("listing_version_id", "submitted_revision");
-- One undecided submission per draft, however two reviewers or editors race.
CREATE UNIQUE INDEX "listing_submissions_one_pending_per_version" ON "listing_submissions"("listing_version_id") WHERE ("outcome" = 'PENDING');
CREATE INDEX "listing_submissions_outcome_submitted_at_idx" ON "listing_submissions"("outcome", "submitted_at");
CREATE INDEX "listing_submissions_base_version_id_idx" ON "listing_submissions"("base_version_id");
CREATE INDEX "listing_submissions_submitted_by_id_idx" ON "listing_submissions"("submitted_by_id");

ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_base_version_id_fkey" FOREIGN KEY ("base_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_revision_check" CHECK ("submitted_revision" >= 1);
-- A submission always names at least one changed field group, and only the five editable groups.
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_changed_fields_check" CHECK (
  "changed_fields" IS NOT NULL
  AND cardinality("changed_fields") >= 1
  AND "changed_fields" <@ ARRAY['summary', 'publicPhone', 'publicWebsite', 'recurringCost', 'upfrontCost']::text[]
);
-- The editor's accuracy attestation is mandatory; a submission without it cannot exist.
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_attestation_check" CHECK ("attestation_confirmed" = true);
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_decision_check" CHECK (
  ("outcome" = 'PENDING' AND "decided_by_id" IS NULL AND "decided_at" IS NULL AND "decision_reason" IS NULL
     AND "applied_confirmation_at" IS NULL AND "confirmation_basis" IS NULL)
  OR ("outcome" = 'CHANGES_REQUESTED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
     AND "decision_reason" IS NOT NULL AND btrim("decision_reason") <> ''
     AND "applied_confirmation_at" IS NULL AND "confirmation_basis" IS NULL)
  OR ("outcome" = 'PUBLISHED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
     AND "applied_confirmation_at" IS NOT NULL
     AND "confirmation_basis" IS NOT NULL
     AND "confirmation_basis" IN ('PROVIDER_ATTESTATION', 'REVIEWER_REVIEW', 'CARRIED_FORWARD'))
);
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_decided_after_check" CHECK ("decided_at" IS NULL OR "decided_at" >= "submitted_at");
-- Independent review: nobody decides their own submission.
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_independent_review_check" CHECK ("decided_by_id" IS NULL OR "decided_by_id" <> "submitted_by_id");

CREATE TABLE "listing_review_checks" (
    "id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "check_key" VARCHAR(40) NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    -- The structured values the reviewer confirmed, as the service read them in the deciding transaction.
    "observed" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_review_checks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "listing_review_checks_submission_id_check_key_key" ON "listing_review_checks"("submission_id", "check_key");
CREATE INDEX "listing_review_checks_reviewer_id_idx" ON "listing_review_checks"("reviewer_id");
ALTER TABLE "listing_review_checks" ADD CONSTRAINT "listing_review_checks_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "listing_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_review_checks" ADD CONSTRAINT "listing_review_checks_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_review_checks" ADD CONSTRAINT "listing_review_checks_key_check" CHECK (
  "check_key" IN ('IDENTITY', 'ARIZONA_LOCATION', 'CATEGORY', 'REENTRY_ACCEPTANCE', 'CONTACT_OR_SOURCE', 'CHANGES_AND_EVIDENCE', 'WHOLE_LISTING_REVIEW')
);

-- Evidence recorded for a proposed value carries a digest of exactly that value and its recorder. Copied
-- evidence has neither, so it can never certify a proposal. withdrawn_at marks a row kept for history that no
-- longer applies to the version's published content (evidence for a value that was not published, or copied
-- evidence for a field whose value changed): it is never shown publicly and never counts as support.
ALTER TABLE "source_evidence" ADD COLUMN "value_digest" VARCHAR(64);
ALTER TABLE "source_evidence" ADD COLUMN "withdrawn_at" TIMESTAMPTZ(3);
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_value_digest_check" CHECK (
  "value_digest" IS NULL OR ("value_digest" ~ '^[0-9a-f]{64}$' AND "recorded_by_id" IS NOT NULL)
);

-- A submission exists only for a version that is IN_REVIEW at the draft's own revision and base. After it is
-- decided it is final and never deleted. A submission becomes PUBLISHED only when every required check exists.
CREATE FUNCTION "listing_submissions_guard"() RETURNS trigger AS $$
DECLARE
  version RECORD;
  found_checks INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'listing_submissions is append-only';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "status", "base_version_id", "revision" INTO version FROM "listing_versions" WHERE "id" = NEW."listing_version_id";
    IF NOT FOUND OR version."status" <> 'IN_REVIEW' THEN
      RAISE EXCEPTION 'listing_submissions requires an IN_REVIEW listing version';
    END IF;
    IF version."base_version_id" IS DISTINCT FROM NEW."base_version_id" OR version."revision" <> NEW."submitted_revision" THEN
      RAISE EXCEPTION 'listing_submissions must name the draft''s base version and revision';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."outcome" <> 'PENDING' THEN
    RAISE EXCEPTION 'a decided listing submission is final';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."listing_version_id" <> OLD."listing_version_id" OR NEW."base_version_id" <> OLD."base_version_id"
     OR NEW."submitted_revision" <> OLD."submitted_revision" OR NEW."submitted_by_id" <> OLD."submitted_by_id"
     OR NEW."submitted_at" <> OLD."submitted_at" OR NEW."attestation_confirmed" <> OLD."attestation_confirmed"
     OR NEW."confirms_whole_listing" <> OLD."confirms_whole_listing" OR NEW."changed_fields" <> OLD."changed_fields" THEN
    RAISE EXCEPTION 'a listing submission''s content cannot change after it is submitted';
  END IF;
  IF NEW."outcome" = 'PUBLISHED' THEN
    SELECT count(DISTINCT "check_key") INTO found_checks FROM "listing_review_checks"
      WHERE "submission_id" = NEW."id"
        AND "check_key" IN ('IDENTITY', 'ARIZONA_LOCATION', 'CATEGORY', 'REENTRY_ACCEPTANCE', 'CONTACT_OR_SOURCE', 'CHANGES_AND_EVIDENCE');
    IF found_checks <> 6 THEN
      RAISE EXCEPTION 'a listing submission is published only after every required review check is recorded';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_submissions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "listing_submissions"
  FOR EACH ROW EXECUTE FUNCTION "listing_submissions_guard"();

-- Review checks are recorded once, only against an undecided submission, and are never edited.
CREATE FUNCTION "listing_review_checks_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'listing_review_checks is append-only';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "listing_submissions" WHERE "id" = NEW."submission_id" AND "outcome" = 'PENDING') THEN
    RAISE EXCEPTION 'listing_review_checks requires an undecided listing submission';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_review_checks_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "listing_review_checks"
  FOR EACH ROW EXECUTE FUNCTION "listing_review_checks_guard"();
