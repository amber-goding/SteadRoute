-- Publication review repairs (PRD sections 8 and 9). Additive: one enum, one table, one listing_submissions column,
-- CHECKs, and a replacement of the submission guard trigger function. No existing row changes meaning, and nothing
-- is backfilled: a listing's reentry acceptance is never inferred from its reviewed wording.
--
-- listing_reentry_facts: the reentry acceptance publication minimum as an explicit typed value per listing
-- version, with the reviewer and support that stand behind it. ACCEPTS and ACCEPTS_WITH_CONDITIONS permit
-- publication; DOES_NOT_ACCEPT and UNKNOWN (or a missing row) block it. The reviewed profile statement in
-- listing_facts stays public wording only.
--
-- listing_submissions.confirmed_snapshot_digest: a whole-listing confirmation is bound to the SHA-256 of the exact
-- read-only snapshot (version, revision and every fact shown) the editor saw when confirming it.

CREATE TYPE "ReentryAcceptance" AS ENUM ('UNKNOWN', 'ACCEPTS', 'ACCEPTS_WITH_CONDITIONS', 'DOES_NOT_ACCEPT');

CREATE TABLE "listing_reentry_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "acceptance" "ReentryAcceptance" NOT NULL DEFAULT 'UNKNOWN',
    "conditions" VARCHAR(500),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "support_source_type" "EvidenceSourceType",
    "support_title" VARCHAR(300),
    "support_url" VARCHAR(2000),
    "support_dated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_reentry_facts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "listing_reentry_facts_listing_version_id_key" ON "listing_reentry_facts"("listing_version_id");
CREATE INDEX "listing_reentry_facts_reviewed_by_id_idx" ON "listing_reentry_facts"("reviewed_by_id");

ALTER TABLE "listing_reentry_facts" ADD CONSTRAINT "listing_reentry_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_reentry_facts" ADD CONSTRAINT "listing_reentry_facts_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- "Has a visible character" is the same rule as listing_facts: not only spaces, tabs, line breaks or other
-- whitespace that JavaScript's trim() removes.

-- UNKNOWN stores nothing else: no conditions, reviewer or support.
ALTER TABLE "listing_reentry_facts" ADD CONSTRAINT "listing_reentry_facts_unknown_check" CHECK (
  "acceptance" <> 'UNKNOWN'
  OR ("conditions" IS NULL AND "reviewed_by_id" IS NULL AND "reviewed_at" IS NULL AND "support_source_type" IS NULL
      AND "support_title" IS NULL AND "support_url" IS NULL AND "support_dated_at" IS NULL)
);
-- A stated value (accepted, accepted with conditions, or not accepted) names who reviewed it, when, and what supports it.
ALTER TABLE "listing_reentry_facts" ADD CONSTRAINT "listing_reentry_facts_support_check" CHECK (
  "acceptance" = 'UNKNOWN'
  OR ("reviewed_by_id" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "support_source_type" IS NOT NULL
      AND "support_dated_at" IS NOT NULL AND "support_title" IS NOT NULL
      AND "support_title" ~ '[^\t\n\v\f\r    -     　﻿]')
);
-- Conditions exist exactly when acceptance depends on them.
ALTER TABLE "listing_reentry_facts" ADD CONSTRAINT "listing_reentry_facts_conditions_check" CHECK (
  CASE "acceptance"
    WHEN 'ACCEPTS_WITH_CONDITIONS' THEN "conditions" IS NOT NULL AND "conditions" ~ '[^\t\n\v\f\r    -     　﻿]'
    ELSE "conditions" IS NULL
  END
);
-- Only a public source has an address; a public webpage always does; an address is http(s) with no spaces.
ALTER TABLE "listing_reentry_facts" ADD CONSTRAINT "listing_reentry_facts_url_check" CHECK (
  ("support_url" IS NULL
    OR ("support_source_type" IS NOT NULL AND "support_source_type" IN ('PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT') AND "support_url" ~ '^https?://[^[:space:]]+$'))
  AND ("support_source_type" IS NULL OR "support_source_type" <> 'PUBLIC_WEBPAGE' OR "support_url" IS NOT NULL)
);

-- Whole-listing confirmation carries the digest of the snapshot it was made against; without it there is none.
ALTER TABLE "listing_submissions" ADD COLUMN "confirmed_snapshot_digest" VARCHAR(64);
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_whole_snapshot_check" CHECK (
  ("confirms_whole_listing" = true AND "confirmed_snapshot_digest" IS NOT NULL AND "confirmed_snapshot_digest" ~ '^[0-9a-f]{64}$')
  OR ("confirms_whole_listing" = false AND "confirmed_snapshot_digest" IS NULL)
);

-- The submission guard, replaced: the snapshot digest is immutable with the rest of the submitted content, and a
-- submission becomes PUBLISHED only when its version's reentry acceptance is recorded as accepted (with or
-- without conditions). Everything else is as in 20261210120000_listing_publication_review.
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
  IF NEW."outcome" = 'PUBLISHED' THEN
    SELECT count(DISTINCT "check_key") INTO found_checks FROM "listing_review_checks"
      WHERE "submission_id" = NEW."id"
        AND "check_key" IN ('IDENTITY', 'ARIZONA_LOCATION', 'CATEGORY', 'REENTRY_ACCEPTANCE', 'CONTACT_OR_SOURCE', 'CHANGES_AND_EVIDENCE');
    IF found_checks <> 6 THEN
      RAISE EXCEPTION 'a listing submission is published only after every required review check is recorded';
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
