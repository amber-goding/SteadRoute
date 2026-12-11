-- Provider application forms (PRD section 11 "Controlled form builder", AC12, table 13, wireframes 13 and 15). Additive:
-- three enums, four tables, CHECKs and guard triggers. No existing table, column or row changes; nothing is backfilled.
-- program_locations.applications_enabled and inquiries_enabled are not touched: publishing a form turns on no channel.
--
-- application_form_versions: one row per version of a program-location's form. A DRAFT is edited by listing editors
-- (compare-and-set on revision) and copied from the published version when there is one; IN_REVIEW is locked; PUBLISHED
-- is set only by a designated reviewer's decision on its pending submission; publishing a later version makes the earlier
-- one SUPERSEDED. Published and superseded versions, their questions and their authors never change again.
-- application_form_questions: the questions of one version (four controlled, non-sensitive types so far).
-- application_form_authors: everyone who changed a version's content, so none of them can decide it.
-- application_form_submissions: each submission for review, with the digest of the exact questions submitted and the
-- reviewer's final decision.

CREATE TYPE "FormVersionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'SUPERSEDED');
CREATE TYPE "FormQuestionType" AS ENUM ('SHORT_TEXT', 'SINGLE_CHOICE', 'YES_NO_UNSURE', 'NUMBER');
CREATE TYPE "FormSubmissionOutcome" AS ENUM ('PENDING', 'RETURNED', 'PUBLISHED');

CREATE TABLE "application_form_versions" (
    "id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "FormVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "base_version_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "started_by_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "last_edited_by_id" UUID,
    "last_edited_at" TIMESTAMPTZ(3),
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "superseded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_form_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "application_form_versions_program_location_id_version_number_key" ON "application_form_versions"("program_location_id", "version_number");
-- One open version and one published version per program-location, however two editors or reviewers race.
CREATE UNIQUE INDEX "application_form_versions_one_open_per_program_location" ON "application_form_versions"("program_location_id") WHERE (status IN ('DRAFT', 'IN_REVIEW'));
CREATE UNIQUE INDEX "application_form_versions_one_published_per_program_location" ON "application_form_versions"("program_location_id") WHERE (status = 'PUBLISHED');
CREATE INDEX "application_form_versions_base_version_id_idx" ON "application_form_versions"("base_version_id");

ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_base_version_id_fkey" FOREIGN KEY ("base_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_started_by_id_fkey" FOREIGN KEY ("started_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_last_edited_by_id_fkey" FOREIGN KEY ("last_edited_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_numbers_check" CHECK ("version_number" >= 1 AND "revision" >= 1);
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_base_check" CHECK ("base_version_id" IS NULL OR "base_version_id" <> "id");
-- Publication columns follow the status: an open version has none; a published one has its publisher and time; a
-- superseded one keeps them and adds when it was replaced.
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_publication_check" CHECK (
  ("status" IN ('DRAFT', 'IN_REVIEW') AND "published_by_id" IS NULL AND "published_at" IS NULL AND "superseded_at" IS NULL)
  OR ("status" = 'PUBLISHED' AND "published_by_id" IS NOT NULL AND "published_at" IS NOT NULL AND "superseded_at" IS NULL)
  OR ("status" = 'SUPERSEDED' AND "published_by_id" IS NOT NULL AND "published_at" IS NOT NULL AND "superseded_at" IS NOT NULL)
);
ALTER TABLE "application_form_versions" ADD CONSTRAINT "application_form_versions_edit_check" CHECK (("last_edited_by_id" IS NULL) = ("last_edited_at" IS NULL));

CREATE TABLE "application_form_questions" (
    "id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "question_key" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "question_type" "FormQuestionType" NOT NULL,
    "prompt" VARCHAR(200) NOT NULL,
    "help_text" VARCHAR(300),
    "required" BOOLEAN NOT NULL,
    "choices" TEXT[],
    "number_min" INTEGER,
    "number_max" INTEGER,
    "number_unit" VARCHAR(30),
    "sensitive" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_form_questions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "application_form_questions_form_version_id_position_key" ON "application_form_questions"("form_version_id", "position");
CREATE UNIQUE INDEX "application_form_questions_form_version_id_question_key_key" ON "application_form_questions"("form_version_id", "question_key");

ALTER TABLE "application_form_questions" ADD CONSTRAINT "application_form_questions_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "application_form_questions" ADD CONSTRAINT "application_form_questions_position_check" CHECK ("position" >= 1);
-- Plain one-line text only: no blank prompt, no control characters (the application never renders it as HTML).
ALTER TABLE "application_form_questions" ADD CONSTRAINT "application_form_questions_text_check" CHECK (
  btrim("prompt") <> '' AND "prompt" !~ '[[:cntrl:]]'
  AND ("help_text" IS NULL OR (btrim("help_text") <> '' AND "help_text" !~ '[[:cntrl:]]'))
);
-- Each type carries only its own settings: choices for a single choice (2 to 10; each choice is checked by the trigger),
-- whole-number bounds (0 to 1,000,000, min <= max) and a unit for a number, nothing for short text or yes/no/unsure.
ALTER TABLE "application_form_questions" ADD CONSTRAINT "application_form_questions_type_check" CHECK (
  "choices" IS NOT NULL
  AND (
    ("question_type" = 'SINGLE_CHOICE' AND cardinality("choices") BETWEEN 2 AND 10
       AND "number_min" IS NULL AND "number_max" IS NULL AND "number_unit" IS NULL)
    OR ("question_type" = 'NUMBER' AND cardinality("choices") = 0
       AND ("number_min" IS NULL OR "number_min" BETWEEN 0 AND 1000000)
       AND ("number_max" IS NULL OR "number_max" BETWEEN 0 AND 1000000)
       AND ("number_min" IS NULL OR "number_max" IS NULL OR "number_min" <= "number_max")
       AND ("number_unit" IS NULL OR (btrim("number_unit") <> '' AND "number_unit" !~ '[[:cntrl:]]')))
    OR ("question_type" IN ('SHORT_TEXT', 'YES_NO_UNSURE') AND cardinality("choices") = 0
       AND "number_min" IS NULL AND "number_max" IS NULL AND "number_unit" IS NULL)
  )
);
-- Sensitive questions need a documented housing purpose and a separately authorized reviewer (PRD section 11), which
-- this build does not have, so none can be stored.
ALTER TABLE "application_form_questions" ADD CONSTRAINT "application_form_questions_sensitive_check" CHECK ("sensitive" = false);

CREATE TABLE "application_form_authors" (
    "id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "first_edited_at" TIMESTAMPTZ(3) NOT NULL,
    "last_edited_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_form_authors_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "application_form_authors_form_version_id_account_id_key" ON "application_form_authors"("form_version_id", "account_id");
CREATE INDEX "application_form_authors_account_id_idx" ON "application_form_authors"("account_id");

ALTER TABLE "application_form_authors" ADD CONSTRAINT "application_form_authors_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_authors" ADD CONSTRAINT "application_form_authors_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_authors" ADD CONSTRAINT "application_form_authors_dates_check" CHECK ("first_edited_at" <= "last_edited_at");

CREATE TABLE "application_form_submissions" (
    "id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "submitted_revision" INTEGER NOT NULL,
    "submitted_by_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "content_digest" VARCHAR(64) NOT NULL,
    "attestation_confirmed" BOOLEAN NOT NULL,
    "outcome" "FormSubmissionOutcome" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_reason" VARCHAR(500),
    "reviewed_digest" VARCHAR(64),
    "confirmed_checks" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_form_submissions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "application_form_submissions_form_version_id_submitted_revision_key" ON "application_form_submissions"("form_version_id", "submitted_revision");
-- One undecided submission per version, however two editors race.
CREATE UNIQUE INDEX "application_form_submissions_one_pending_per_version" ON "application_form_submissions"("form_version_id") WHERE (outcome = 'PENDING');
CREATE INDEX "application_form_submissions_outcome_submitted_at_idx" ON "application_form_submissions"("outcome", "submitted_at");
CREATE INDEX "application_form_submissions_submitted_by_id_idx" ON "application_form_submissions"("submitted_by_id");

ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_revision_check" CHECK ("submitted_revision" >= 1);
ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_attestation_check" CHECK ("attestation_confirmed" = true);
ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_digest_check" CHECK (
  "content_digest" ~ '^[0-9a-f]{64}$' AND ("reviewed_digest" IS NULL OR "reviewed_digest" ~ '^[0-9a-f]{64}$')
);
-- A decision is the reviewer's: a reason to return, or the three confirmed checks on exactly the submitted questions to
-- publish. Nobody decides their own submission.
ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_decision_check" CHECK (
  ("outcome" = 'PENDING' AND "decided_by_id" IS NULL AND "decided_at" IS NULL AND "decision_reason" IS NULL
     AND "reviewed_digest" IS NULL AND COALESCE(cardinality("confirmed_checks"), 0) = 0)
  OR ("outcome" = 'RETURNED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
     AND "decision_reason" IS NOT NULL AND btrim("decision_reason") <> ''
     AND "reviewed_digest" IS NULL AND COALESCE(cardinality("confirmed_checks"), 0) = 0)
  OR ("outcome" = 'PUBLISHED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL AND "decision_reason" IS NULL
     AND "reviewed_digest" = "content_digest"
     AND "confirmed_checks" @> ARRAY['EXACT_QUESTIONS', 'NOT_SENSITIVE', 'HOUSING_PURPOSE']::text[]
     AND "confirmed_checks" <@ ARRAY['EXACT_QUESTIONS', 'NOT_SENSITIVE', 'HOUSING_PURPOSE']::text[])
);
ALTER TABLE "application_form_submissions" ADD CONSTRAINT "application_form_submissions_independent_check" CHECK ("decided_by_id" IS NULL OR "decided_by_id" <> "submitted_by_id");

-- ---- Guards --------------------------------------------------------------------------------------------------

-- Versions: start as a DRAFT (from the published version, or with no base); a draft goes to review at the same
-- revision; a review returns it at the next revision or publishes it; a published version can only be superseded; a
-- superseded one is final. Identity columns never change, published content never changes, nothing is deleted.
-- Publishing needs the pending submission at that revision and a publisher who neither submitted nor authored it.
CREATE FUNCTION "application_form_versions_guard"() RETURNS trigger AS $$
DECLARE
  pending RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'application form versions are kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'an application form version starts as a DRAFT';
    END IF;
    IF NEW."base_version_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "application_form_versions"
      WHERE "id" = NEW."base_version_id" AND "program_location_id" = NEW."program_location_id" AND "status" = 'PUBLISHED'
    ) THEN
      RAISE EXCEPTION 'an application form draft starts from its program-location''s published version';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW."id", NEW."program_location_id", NEW."version_number", NEW."base_version_id", NEW."started_by_id", NEW."started_at")
     IS DISTINCT FROM (OLD."id", OLD."program_location_id", OLD."version_number", OLD."base_version_id", OLD."started_by_id", OLD."started_at") THEN
    RAISE EXCEPTION 'an application form version keeps its identity';
  END IF;
  IF NEW."revision" < OLD."revision" THEN
    RAISE EXCEPTION 'an application form revision never goes back';
  END IF;

  IF OLD."status" IN ('PUBLISHED', 'SUPERSEDED') THEN
    IF OLD."status" = 'SUPERSEDED' OR NEW."status" <> 'SUPERSEDED'
       OR (NEW."revision", NEW."last_edited_by_id", NEW."last_edited_at", NEW."published_by_id", NEW."published_at")
          IS DISTINCT FROM (OLD."revision", OLD."last_edited_by_id", OLD."last_edited_at", OLD."published_by_id", OLD."published_at") THEN
      RAISE EXCEPTION 'a published application form version is immutable; it can only be superseded';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'DRAFT' THEN
    IF NEW."status" NOT IN ('DRAFT', 'IN_REVIEW') THEN
      RAISE EXCEPTION 'an application form draft goes to review before anything else';
    END IF;
    IF NEW."status" = 'IN_REVIEW' AND NEW."revision" <> OLD."revision" THEN
      RAISE EXCEPTION 'an application form draft goes to review at the revision that was read';
    END IF;
    RETURN NEW;
  END IF;

  -- IN_REVIEW: locked against editing; only a decision on its pending submission moves it.
  IF (NEW."last_edited_by_id", NEW."last_edited_at") IS DISTINCT FROM (OLD."last_edited_by_id", OLD."last_edited_at") THEN
    RAISE EXCEPTION 'an application form in review is locked against editing';
  END IF;
  IF NEW."status" = 'IN_REVIEW' THEN
    IF NEW."revision" <> OLD."revision" THEN
      RAISE EXCEPTION 'an application form in review is locked against editing';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "submitted_by_id" INTO pending FROM "application_form_submissions"
    WHERE "form_version_id" = OLD."id" AND "outcome" = 'PENDING' AND "submitted_revision" = OLD."revision";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an application form leaves review only by a decision on its pending submission';
  END IF;
  IF NEW."status" = 'DRAFT' THEN
    IF NEW."revision" <> OLD."revision" + 1 THEN
      RAISE EXCEPTION 'a returned application form comes back at the next revision';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."status" <> 'PUBLISHED' OR NEW."revision" <> OLD."revision" THEN
    RAISE EXCEPTION 'an application form in review is returned or published';
  END IF;
  IF NEW."published_by_id" = pending."submitted_by_id" OR EXISTS (
    SELECT 1 FROM "application_form_authors" WHERE "form_version_id" = OLD."id" AND "account_id" = NEW."published_by_id"
  ) THEN
    RAISE EXCEPTION 'an application form is published only by someone who neither submitted nor authored it';
  END IF;
  IF OLD."base_version_id" IS NULL THEN
    IF EXISTS (SELECT 1 FROM "application_form_versions" WHERE "program_location_id" = OLD."program_location_id" AND "id" <> OLD."id" AND "status" IN ('PUBLISHED', 'SUPERSEDED')) THEN
      RAISE EXCEPTION 'a first application form is published only while no other form was ever published';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM "application_form_versions" WHERE "id" = OLD."base_version_id" AND "status" = 'SUPERSEDED') THEN
    RAISE EXCEPTION 'an application form is published only after the version it replaces is superseded';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_form_versions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "application_form_versions"
  FOR EACH ROW EXECUTE FUNCTION "application_form_versions_guard"();

-- Questions change only while their version is a DRAFT, so a version in review, published or superseded keeps exactly
-- the questions it had. Each choice is one non-blank line of at most 100 characters, and no two are the same.
CREATE FUNCTION "application_form_questions_guard"() RETURNS trigger AS $$
DECLARE
  state "FormVersionStatus";
  row_version UUID;
BEGIN
  row_version := CASE WHEN TG_OP = 'DELETE' THEN OLD."form_version_id" ELSE NEW."form_version_id" END;
  IF TG_OP = 'UPDATE' AND (NEW."form_version_id" <> OLD."form_version_id" OR NEW."question_key" <> OLD."question_key") THEN
    RAISE EXCEPTION 'an application form question keeps its version and key';
  END IF;
  SELECT "status" INTO state FROM "application_form_versions" WHERE "id" = row_version;
  IF state IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'application form questions change only while their version is a DRAFT';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW."choices") AS c WHERE c IS NULL OR btrim(c) = '' OR char_length(c) > 100 OR c ~ '[[:cntrl:]]')
     OR (SELECT count(DISTINCT lower(btrim(c))) FROM unnest(NEW."choices") AS c) <> cardinality(NEW."choices") THEN
    RAISE EXCEPTION 'application form choices are distinct, non-blank single lines of at most 100 characters';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_form_questions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "application_form_questions"
  FOR EACH ROW EXECUTE FUNCTION "application_form_questions_guard"();

-- Authorship is recorded only while the version is a DRAFT and is never removed or moved to someone else.
CREATE FUNCTION "application_form_authors_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'application form authorship is kept';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."form_version_id" <> OLD."form_version_id" OR NEW."account_id" <> OLD."account_id" OR NEW."first_edited_at" <> OLD."first_edited_at") THEN
    RAISE EXCEPTION 'application form authorship keeps its version, account and first edit';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "application_form_versions" WHERE "id" = NEW."form_version_id" AND "status" = 'DRAFT') THEN
    RAISE EXCEPTION 'application form authorship is recorded only while the version is a DRAFT';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_form_authors_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "application_form_authors"
  FOR EACH ROW EXECUTE FUNCTION "application_form_authors_guard"();

-- Submissions: made only for a version in review at that revision with at least one question; decided once, by
-- someone who did not author the version, and only in step with the version (returned at the next revision, or
-- published by that reviewer at that time); never deleted.
CREATE FUNCTION "application_form_submissions_guard"() RETURNS trigger AS $$
DECLARE
  version RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'application_form_submissions is append-only';
  END IF;
  SELECT "status", "revision", "published_by_id", "published_at" INTO version FROM "application_form_versions" WHERE "id" = NEW."form_version_id";
  IF TG_OP = 'INSERT' THEN
    IF NEW."outcome" <> 'PENDING' OR version."status" IS DISTINCT FROM 'IN_REVIEW' OR version."revision" <> NEW."submitted_revision" THEN
      RAISE EXCEPTION 'an application form submission needs its version in review at the submitted revision';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "application_form_questions" WHERE "form_version_id" = NEW."form_version_id") THEN
      RAISE EXCEPTION 'an application form submission needs at least one question';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."outcome" <> 'PENDING' THEN
    RAISE EXCEPTION 'an application form decision is final';
  END IF;
  IF (NEW."form_version_id", NEW."submitted_revision", NEW."submitted_by_id", NEW."submitted_at", NEW."content_digest", NEW."attestation_confirmed")
     IS DISTINCT FROM (OLD."form_version_id", OLD."submitted_revision", OLD."submitted_by_id", OLD."submitted_at", OLD."content_digest", OLD."attestation_confirmed") THEN
    RAISE EXCEPTION 'an application form submission keeps what was submitted';
  END IF;
  IF NEW."outcome" = 'PENDING' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "application_form_authors" WHERE "form_version_id" = NEW."form_version_id" AND "account_id" = NEW."decided_by_id") THEN
    RAISE EXCEPTION 'an author of an application form cannot decide it';
  END IF;
  IF NEW."outcome" = 'RETURNED' AND (version."status" <> 'DRAFT' OR version."revision" <> OLD."submitted_revision" + 1) THEN
    RAISE EXCEPTION 'a returned application form is a DRAFT at the next revision';
  END IF;
  IF NEW."outcome" = 'PUBLISHED' AND (version."status" <> 'PUBLISHED' OR version."revision" <> OLD."submitted_revision"
     OR version."published_by_id" <> NEW."decided_by_id" OR version."published_at" <> NEW."decided_at") THEN
    RAISE EXCEPTION 'a published application form submission matches its published version, reviewer and time';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_form_submissions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "application_form_submissions"
  FOR EACH ROW EXECUTE FUNCTION "application_form_submissions_guard"();
