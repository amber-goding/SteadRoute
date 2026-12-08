-- Provider waiting-period proposals (PRD sections 8, 9, 10 and 23). Additive: reviewer and support columns on the
-- confirmed waiting periods, one table with its indexes, CHECKs and a trigger, plus replacements of one CHECK and one
-- trigger function. No existing row changes meaning, and nothing is backfilled or inferred: a seeded or earlier reviewed
-- value keeps no individual reviewer or support (those columns stay empty), and a confirmed wait is never read from a
-- listing's wording.
--
-- listing_wait_periods (the confirmed value, one row per version and activity) gains who confirmed it, when, and what
-- supported it. They are written only when a designated reviewer publishes the proposal that named the value; the
-- submission guard below refuses to publish unless they match that proposal.
--
-- listing_wait_proposals: the value an authorized listing editor proposes for ONE activity of a draft's waiting periods
-- (work start, personal outings, visitors, phone use), kept apart from the reviewer-confirmed value. A proposal names who
-- proposed it and when and has no reviewer columns, so saving one cannot assign a reviewer identity. It becomes the
-- draft's confirmed wait only when a designated reviewer, who did not propose it, publishes the submission that names it.
-- Rows are append-only history: the current proposal of an activity is the one with withdrawn_at NULL, and replacing or
-- clearing it, or discarding the draft, sets withdrawn_at and keeps the row.
--
-- "Has a visible character" is the rule of listing_wait_periods and listing_facts: not only the whitespace that
-- JavaScript's trim() removes. The characters are written as regular-expression escapes here.

-- ---------------------------------------------------------------------------
-- The confirmed value: who confirmed it and what supported it.
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_wait_periods" ADD COLUMN "reviewed_by_id" UUID;
ALTER TABLE "listing_wait_periods" ADD COLUMN "reviewed_at" TIMESTAMPTZ(3);
ALTER TABLE "listing_wait_periods" ADD COLUMN "support_source_type" "EvidenceSourceType";
ALTER TABLE "listing_wait_periods" ADD COLUMN "support_title" VARCHAR(300);
ALTER TABLE "listing_wait_periods" ADD COLUMN "support_url" VARCHAR(2000);
ALTER TABLE "listing_wait_periods" ADD COLUMN "support_dated_at" TIMESTAMPTZ(3);

CREATE INDEX "listing_wait_periods_reviewed_by_id_idx" ON "listing_wait_periods"("reviewed_by_id");
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A reviewer and the time go together.
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_review_check" CHECK (
  ("reviewed_by_id" IS NULL) = ("reviewed_at" IS NULL)
);
-- A value nobody individually confirmed (seeded, or reviewed with its whole version) records no support. A value a
-- reviewer confirmed as "not yet confirmed" records none either. Any other confirmed value names its support: a source
-- type, a visible description and a date.
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_support_check" CHECK (
  CASE
    WHEN "reviewed_by_id" IS NULL OR "state" = 'UNKNOWN'
      THEN "support_source_type" IS NULL AND "support_title" IS NULL AND "support_url" IS NULL AND "support_dated_at" IS NULL
    ELSE "support_source_type" IS NOT NULL AND "support_dated_at" IS NOT NULL AND "support_title" IS NOT NULL
      AND "support_title" ~ '[^\t\n\v\f\r    -     　﻿]'
  END
);
-- An editor gives provider confirmation, a public web page or a public document; a reviewer's own contact is a
-- reviewer's record, not an editor's.
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_support_source_check" CHECK (
  "support_source_type" IS NULL OR "support_source_type" IN ('PROVIDER_CONFIRMATION', 'PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT')
);
-- Only a public source has an address; a public webpage always does; an address is http(s) with no spaces.
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_support_url_check" CHECK (
  ("support_url" IS NULL
    OR ("support_source_type" IS NOT NULL AND "support_source_type" IN ('PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT') AND "support_url" ~ '^https?://[^[:space:]]+$'))
  AND ("support_source_type" IS NULL OR "support_source_type" <> 'PUBLIC_WEBPAGE' OR "support_url" IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- The proposal.
-- ---------------------------------------------------------------------------
CREATE TABLE "listing_wait_proposals" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "activity" "WaitActivity" NOT NULL,
    "state" "WaitPeriodState" NOT NULL,
    "days" INTEGER,
    "note" VARCHAR(300),
    "support_source_type" "EvidenceSourceType",
    "support_title" VARCHAR(300),
    "support_url" VARCHAR(2000),
    "support_dated_at" TIMESTAMPTZ(3),
    "proposed_by_id" UUID NOT NULL,
    "proposed_at" TIMESTAMPTZ(3) NOT NULL,
    -- The draft revision this proposal produced.
    "revision" INTEGER NOT NULL,
    "withdrawn_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_wait_proposals_pkey" PRIMARY KEY ("id")
);

-- One current proposal per draft and activity, however two editors race.
CREATE UNIQUE INDEX "listing_wait_proposals_one_current_per_activity" ON "listing_wait_proposals"("listing_version_id", "activity") WHERE ("withdrawn_at" IS NULL);
CREATE INDEX "listing_wait_proposals_listing_version_id_proposed_at_idx" ON "listing_wait_proposals"("listing_version_id", "proposed_at");
CREATE INDEX "listing_wait_proposals_proposed_by_id_idx" ON "listing_wait_proposals"("proposed_by_id");

ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_proposed_by_id_fkey" FOREIGN KEY ("proposed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_revision_check" CHECK ("revision" >= 1);
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_withdrawn_check" CHECK ("withdrawn_at" IS NULL OR "withdrawn_at" >= "proposed_at");

-- Days: only a confirmed wait has a number of days, a whole number of 0 (a confirmed immediate start) or more, up to the
-- INTEGER column's own limit (2,147,483,647). An unknown, conditional or indefinite proposal stores no days, so it can
-- never pass for a confirmed one, and an unknown never becomes zero.
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_days_check" CHECK (
  ("state" = 'CONFIRMED' AND "days" IS NOT NULL AND "days" >= 0)
  OR ("state" <> 'CONFIRMED' AND "days" IS NULL)
);
-- Note: an unknown proposal has none. A conditional or indefinite one must explain itself. A confirmed one may carry a
-- limitation that does not delay the start (for example, overnight shifts need approval). Any note needs a visible
-- character.
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONFIRMED' THEN "note" IS NULL OR "note" ~ '[^\t\n\v\f\r    -     　﻿]'
    ELSE "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r    -     　﻿]'
  END
);
-- An unknown proposal stores nothing else: no support.
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_unknown_check" CHECK (
  "state" <> 'UNKNOWN'
  OR ("support_source_type" IS NULL AND "support_title" IS NULL AND "support_url" IS NULL AND "support_dated_at" IS NULL)
);
-- A stated value (a number of days, conditions, or no set end) names what supports it: a source type, a visible
-- description and a date.
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_support_check" CHECK (
  "state" = 'UNKNOWN'
  OR ("support_source_type" IS NOT NULL AND "support_dated_at" IS NOT NULL AND "support_title" IS NOT NULL
      AND "support_title" ~ '[^\t\n\v\f\r    -     　﻿]')
);
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_source_check" CHECK (
  "support_source_type" IS NULL OR "support_source_type" IN ('PROVIDER_CONFIRMATION', 'PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT')
);
ALTER TABLE "listing_wait_proposals" ADD CONSTRAINT "listing_wait_proposals_url_check" CHECK (
  ("support_url" IS NULL
    OR ("support_source_type" IS NOT NULL AND "support_source_type" IN ('PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT') AND "support_url" ~ '^https?://[^[:space:]]+$'))
  AND ("support_source_type" IS NULL OR "support_source_type" <> 'PUBLIC_WEBPAGE' OR "support_url" IS NOT NULL)
);

-- A proposal belongs only to a draft. A new row is a current one, written while the version is a DRAFT (an editable
-- state: a version in review is locked). After that only withdrawn_at may change, once, and only while the version is
-- still a DRAFT or has been discarded: a proposal on a published version is final, and nothing is ever deleted.
CREATE FUNCTION "listing_wait_proposals_guard"() RETURNS trigger AS $$
DECLARE
  version RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'listing_wait_proposals is append-only';
  END IF;
  SELECT "status" INTO version FROM "listing_versions" WHERE "id" = NEW."listing_version_id";
  IF TG_OP = 'INSERT' THEN
    IF NOT FOUND OR version."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'listing_wait_proposals requires a DRAFT listing version';
    END IF;
    IF NEW."withdrawn_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a new waiting-period proposal is current, not withdrawn';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."withdrawn_at" IS NOT NULL OR NEW."withdrawn_at" IS NULL
     OR NEW."id" <> OLD."id" OR NEW."listing_version_id" <> OLD."listing_version_id" OR NEW."activity" <> OLD."activity"
     OR NEW."state" <> OLD."state" OR NEW."days" IS DISTINCT FROM OLD."days" OR NEW."note" IS DISTINCT FROM OLD."note"
     OR NEW."support_source_type" IS DISTINCT FROM OLD."support_source_type" OR NEW."support_title" IS DISTINCT FROM OLD."support_title"
     OR NEW."support_url" IS DISTINCT FROM OLD."support_url" OR NEW."support_dated_at" IS DISTINCT FROM OLD."support_dated_at"
     OR NEW."proposed_by_id" <> OLD."proposed_by_id" OR NEW."proposed_at" <> OLD."proposed_at" OR NEW."revision" <> OLD."revision" THEN
    RAISE EXCEPTION 'a waiting-period proposal is kept as written and can only be withdrawn';
  END IF;
  IF NOT FOUND OR version."status" NOT IN ('DRAFT', 'DISCARDED') THEN
    RAISE EXCEPTION 'a waiting-period proposal is withdrawn only while its listing version is a DRAFT or discarded';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_wait_proposals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "listing_wait_proposals"
  FOR EACH ROW EXECUTE FUNCTION "listing_wait_proposals_guard"();

-- ---------------------------------------------------------------------------
-- Submissions: a submission may name a waiting-period proposal as a changed group.
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_submissions" DROP CONSTRAINT "listing_submissions_changed_fields_check";
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_changed_fields_check" CHECK (
  "changed_fields" IS NOT NULL
  AND cardinality("changed_fields") >= 1
  AND "changed_fields" <@ ARRAY[
    'summary', 'publicPhone', 'publicWebsite', 'recurringCost', 'upfrontCost', 'reentryAcceptance',
    'waitWorkStart', 'waitPersonalOutings', 'waitVisitors', 'waitPhoneUse'
  ]::text[]
);

-- The submission guard, replaced. Everything is as in 20261213120000_listing_reentry_proposals, plus three rules about the
-- waiting-period proposals (one group per activity: waitWorkStart, waitPersonalOutings, waitVisitors, waitPhoneUse):
--   * a submission names a waiting-period group exactly when its draft has a current proposal for that activity, so the
--     list of what was submitted cannot hide a proposal or invent one;
--   * nobody decides a submission containing a waiting-period value they proposed (independent review);
--   * a submission naming a waiting-period group is PUBLISHED only when the version's confirmed wait for that activity is
--     exactly that proposal's value, with its support, and carries the deciding reviewer and the decision time: a
--     proposal becomes a confirmed value only through the reviewer's decision, never by a path that skips it.
-- The reentry acceptance rules are unchanged, so a listing whose reentry acceptance is unknown or negative still cannot
-- be published, whatever else a submission carries.
CREATE OR REPLACE FUNCTION "listing_submissions_guard"() RETURNS trigger AS $$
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
    IF COALESCE('reentryAcceptance' = ANY(NEW."changed_fields"), false) IS DISTINCT FROM EXISTS (
      SELECT 1 FROM "listing_reentry_proposals" WHERE "listing_version_id" = NEW."listing_version_id" AND "withdrawn_at" IS NULL
    ) THEN
      RAISE EXCEPTION 'a listing submission names the reentry acceptance proposal exactly when its draft has one';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM (VALUES ('waitWorkStart', 'WORK_START'), ('waitPersonalOutings', 'PERSONAL_OUTINGS'), ('waitVisitors', 'VISITORS'), ('waitPhoneUse', 'PHONE_USE')) AS g("grp", "act")
      WHERE COALESCE(g."grp" = ANY(NEW."changed_fields"), false) IS DISTINCT FROM EXISTS (
        SELECT 1 FROM "listing_wait_proposals" p
        WHERE p."listing_version_id" = NEW."listing_version_id" AND p."activity"::text = g."act" AND p."withdrawn_at" IS NULL
      )
    ) THEN
      RAISE EXCEPTION 'a listing submission names a waiting-period proposal exactly when its draft has one for that activity';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."outcome" <> 'PENDING' THEN
    RAISE EXCEPTION 'a decided listing submission is final';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."listing_version_id" <> OLD."listing_version_id" OR NEW."base_version_id" <> OLD."base_version_id"
     OR NEW."submitted_revision" <> OLD."submitted_revision" OR NEW."submitted_by_id" <> OLD."submitted_by_id"
     OR NEW."submitted_at" <> OLD."submitted_at" OR NEW."attestation_confirmed" <> OLD."attestation_confirmed"
     OR NEW."confirms_whole_listing" <> OLD."confirms_whole_listing" OR NEW."changed_fields" <> OLD."changed_fields"
     OR NEW."confirmed_snapshot_digest" IS DISTINCT FROM OLD."confirmed_snapshot_digest" THEN
    RAISE EXCEPTION 'a listing submission''s content cannot change after it is submitted';
  END IF;
  IF NEW."outcome" = 'WITHDRAWN' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "listing_lifecycle_events"
      WHERE "submission_id" = NEW."id" AND "action" = 'WITHDRAWN' AND "revision" = OLD."submitted_revision"
    ) THEN
      RAISE EXCEPTION 'a listing submission is withdrawn only after the withdrawal is recorded';
    END IF;
  END IF;
  IF NEW."outcome" IN ('CHANGES_REQUESTED', 'PUBLISHED') AND EXISTS (
    SELECT 1 FROM "listing_reentry_proposals"
    WHERE "listing_version_id" = NEW."listing_version_id" AND "withdrawn_at" IS NULL AND "proposed_by_id" = NEW."decided_by_id"
  ) THEN
    RAISE EXCEPTION 'nobody decides a listing submission containing a reentry acceptance value they proposed';
  END IF;
  IF NEW."outcome" IN ('CHANGES_REQUESTED', 'PUBLISHED') AND EXISTS (
    SELECT 1 FROM "listing_wait_proposals"
    WHERE "listing_version_id" = NEW."listing_version_id" AND "withdrawn_at" IS NULL AND "proposed_by_id" = NEW."decided_by_id"
  ) THEN
    RAISE EXCEPTION 'nobody decides a listing submission containing a waiting-period value they proposed';
  END IF;
  IF NEW."outcome" = 'PUBLISHED' THEN
    SELECT count(DISTINCT "check_key") INTO found_checks FROM "listing_review_checks"
      WHERE "submission_id" = NEW."id"
        AND "check_key" IN ('IDENTITY', 'ARIZONA_LOCATION', 'CATEGORY', 'REENTRY_ACCEPTANCE', 'CONTACT_OR_SOURCE', 'CHANGES_AND_EVIDENCE');
    IF found_checks <> 6 THEN
      RAISE EXCEPTION 'a listing submission is published only after every required review check is recorded';
    END IF;
    IF COALESCE('reentryAcceptance' = ANY(NEW."changed_fields"), false) AND NOT EXISTS (
      SELECT 1 FROM "listing_reentry_proposals" p
      JOIN "listing_reentry_facts" f ON f."listing_version_id" = p."listing_version_id"
      WHERE p."listing_version_id" = NEW."listing_version_id" AND p."withdrawn_at" IS NULL
        AND f."acceptance" = p."acceptance" AND f."conditions" IS NOT DISTINCT FROM p."conditions"
        AND f."support_source_type" IS NOT DISTINCT FROM p."support_source_type" AND f."support_title" IS NOT DISTINCT FROM p."support_title"
        AND f."support_url" IS NOT DISTINCT FROM p."support_url" AND f."support_dated_at" IS NOT DISTINCT FROM p."support_dated_at"
        AND f."reviewed_by_id" = NEW."decided_by_id" AND f."reviewed_at" = NEW."decided_at"
    ) THEN
      RAISE EXCEPTION 'a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM (VALUES ('waitWorkStart', 'WORK_START'), ('waitPersonalOutings', 'PERSONAL_OUTINGS'), ('waitVisitors', 'VISITORS'), ('waitPhoneUse', 'PHONE_USE')) AS g("grp", "act")
      WHERE COALESCE(g."grp" = ANY(NEW."changed_fields"), false) AND NOT EXISTS (
        SELECT 1 FROM "listing_wait_proposals" p
        JOIN "listing_wait_periods" w ON w."listing_version_id" = p."listing_version_id" AND w."activity" = p."activity"
        WHERE p."listing_version_id" = NEW."listing_version_id" AND p."activity"::text = g."act" AND p."withdrawn_at" IS NULL
          AND w."state" = p."state" AND w."days" IS NOT DISTINCT FROM p."days" AND w."note" IS NOT DISTINCT FROM p."note"
          AND w."support_source_type" IS NOT DISTINCT FROM p."support_source_type" AND w."support_title" IS NOT DISTINCT FROM p."support_title"
          AND w."support_url" IS NOT DISTINCT FROM p."support_url" AND w."support_dated_at" IS NOT DISTINCT FROM p."support_dated_at"
          AND w."reviewed_by_id" = NEW."decided_by_id" AND w."reviewed_at" = NEW."decided_at"
      )
    ) THEN
      RAISE EXCEPTION 'a waiting-period proposal is published only when the deciding reviewer has confirmed that exact value';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "listing_reentry_facts"
      WHERE "listing_version_id" = NEW."listing_version_id" AND "acceptance" IN ('ACCEPTS', 'ACCEPTS_WITH_CONDITIONS')
    ) THEN
      RAISE EXCEPTION 'a listing submission is published only when reentry acceptance is recorded as accepted';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
