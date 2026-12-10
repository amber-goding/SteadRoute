-- First-time provider listing publication (PRD sections 8, 9, 10 and 23; AC11). Additive: two nullable columns, one
-- relaxed NOT NULL, one relaxed CHECK, two new CHECKs, one new trigger and a replacement of the submission guard. No
-- existing row changes meaning and nothing is backfilled: seeded and earlier rows have no recorded creator.
--
-- A verified provider's organization-wide manager records a new program and its Arizona location; a listing editor drafts
-- the location's FIRST listing, a DRAFT version with no base version (nothing was ever published to start from); a
-- different designated reviewer publishes it. Until then the public catalog, which reads only PUBLISHED versions, has
-- nothing to show for the location.

-- Who recorded a program and its program-location, for the reviewer's identity, location and category checks.
ALTER TABLE "programs" ADD COLUMN "created_by_id" UUID;
ALTER TABLE "programs" ADD CONSTRAINT "programs_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "programs_created_by_id_idx" ON "programs"("created_by_id");
ALTER TABLE "program_locations" ADD COLUMN "created_by_id" UUID;
ALTER TABLE "program_locations" ADD CONSTRAINT "program_locations_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "program_locations_created_by_id_idx" ON "program_locations"("created_by_id");

-- A first listing's submission has no base version.
ALTER TABLE "listing_submissions" ALTER COLUMN "base_version_id" DROP NOT NULL;

-- A first listing is new in every detail, so the provider must confirm the whole listing (the exact snapshot, whose digest
-- the existing CHECK requires) when submitting it. That confirmation is the listing's only valid confirmation: a published
-- first listing's freshness clock starts at the submission, from the provider's attestation, never at the publication click.
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_first_listing_whole_check" CHECK (
  "base_version_id" IS NOT NULL OR "confirms_whole_listing" = true
);
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_first_listing_clock_check" CHECK (
  "base_version_id" IS NOT NULL OR "outcome" <> 'PUBLISHED'
  OR ("confirmation_basis" = 'PROVIDER_ATTESTATION' AND "applied_confirmation_at" = "submitted_at")
);

-- A discarded first-listing draft has no base version either. Everything else about a discarded version is unchanged.
ALTER TABLE "listing_versions" DROP CONSTRAINT "listing_versions_discarded_check";
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_discarded_check" CHECK (
  "status" <> 'DISCARDED'
  OR ("published_at" IS NULL AND "published_by_id" IS NULL AND "last_valid_confirmation_at" IS NULL
      AND "unpublished_at" IS NULL AND "reviewed_at" IS NULL AND "reviewed_by_id" IS NULL)
);

-- An open version (DRAFT or IN_REVIEW) with no base version is a first-listing draft (the service creates it only as a
-- provider-managed listing). It is allowed only while the program-location has never had a published version: a location
-- that was ever published keeps the existing revision workflow, which copies the published version. The one-open-draft and one-published indexes still
-- apply, so two first drafts, or two first publications, can never coexist however requests race.
CREATE FUNCTION "listing_versions_first_listing_guard"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" IN ('DRAFT', 'IN_REVIEW') AND NEW."base_version_id" IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM "listing_versions"
      WHERE "program_location_id" = NEW."program_location_id" AND "id" <> NEW."id" AND "status" IN ('PUBLISHED', 'SUPERSEDED', 'UNPUBLISHED')
    ) THEN
      RAISE EXCEPTION 'a first-listing draft is allowed only for a program-location that has never been published';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_versions_first_listing_guard"
  BEFORE INSERT OR UPDATE OF "status", "base_version_id" ON "listing_versions"
  FOR EACH ROW EXECUTE FUNCTION "listing_versions_first_listing_guard"();

-- The submission guard, replaced. Everything is as in 20261214120000_listing_wait_proposals, except:
--   * the immutability check compares base_version_id with IS DISTINCT FROM, so a first listing's NULL base can't change;
--   * a submission with no base version (a first listing) is decided only by a reviewer who recorded neither the program
--     nor its program-location: whoever recorded the identity, location and category doesn't confirm them;
--   * a first listing is PUBLISHED only while no other version of its program-location was ever published.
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
  IF NEW."id" <> OLD."id" OR NEW."listing_version_id" <> OLD."listing_version_id" OR NEW."base_version_id" IS DISTINCT FROM OLD."base_version_id"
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
  IF NEW."outcome" IN ('CHANGES_REQUESTED', 'PUBLISHED') AND OLD."base_version_id" IS NULL AND EXISTS (
    SELECT 1 FROM "listing_versions" v
    JOIN "program_locations" pl ON pl."id" = v."program_location_id"
    JOIN "programs" p ON p."id" = pl."program_id"
    WHERE v."id" = NEW."listing_version_id" AND (pl."created_by_id" = NEW."decided_by_id" OR p."created_by_id" = NEW."decided_by_id")
  ) THEN
    RAISE EXCEPTION 'nobody decides a first listing for a program or location they recorded';
  END IF;
  IF NEW."outcome" = 'PUBLISHED' THEN
    SELECT count(DISTINCT "check_key") INTO found_checks FROM "listing_review_checks"
      WHERE "submission_id" = NEW."id"
        AND "check_key" IN ('IDENTITY', 'ARIZONA_LOCATION', 'CATEGORY', 'REENTRY_ACCEPTANCE', 'CONTACT_OR_SOURCE', 'CHANGES_AND_EVIDENCE');
    IF found_checks <> 6 THEN
      RAISE EXCEPTION 'a listing submission is published only after every required review check is recorded';
    END IF;
    IF OLD."base_version_id" IS NULL AND EXISTS (
      SELECT 1 FROM "listing_versions" v
      JOIN "listing_versions" own ON own."program_location_id" = v."program_location_id"
      WHERE own."id" = NEW."listing_version_id" AND v."id" <> own."id" AND v."status" IN ('PUBLISHED', 'SUPERSEDED', 'UNPUBLISHED')
    ) THEN
      RAISE EXCEPTION 'a first listing is published only while its program-location has never been published';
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
