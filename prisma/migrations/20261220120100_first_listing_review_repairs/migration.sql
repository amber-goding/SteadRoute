-- First-time listing review repairs (Codex review, December 10). Additive: a replacement of the submission guard and one
-- new trigger. No existing row changes meaning; nothing is backfilled.
--
-- Independent review of the exact submitted values. A listing_draft_edits row names who entered the current value of one
-- field group (overview, public phone, public website, recurring cost, upfront costs). Nobody decides (publishes or
-- returns) a submission that names a field group whose recorded editor they are, in addition to the existing rules for
-- the submitter, the proposers of reentry and waiting-period values, and a first listing's recorders. The edit records
-- therefore change only while their draft is editable: once it is in review (or published, superseded or discarded),
-- they are the record of who entered what was submitted.

CREATE FUNCTION "listing_draft_edits_lock"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "listing_versions" WHERE "id" = OLD."listing_version_id" AND "status" = 'DRAFT') THEN
    RAISE EXCEPTION 'listing_draft_edits change only while their listing version is a DRAFT';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_draft_edits_lock"
  BEFORE UPDATE OR DELETE ON "listing_draft_edits"
  FOR EACH ROW EXECUTE FUNCTION "listing_draft_edits_lock"();

-- The submission guard, replaced. Everything is as in 20261220120000_first_listing_publication, plus: nobody decides a
-- submission containing a field-group value they entered.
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
  IF NEW."outcome" IN ('CHANGES_REQUESTED', 'PUBLISHED') AND EXISTS (
    SELECT 1 FROM "listing_draft_edits"
    WHERE "listing_version_id" = NEW."listing_version_id" AND "editor_id" = NEW."decided_by_id" AND "field_key" = ANY(NEW."changed_fields")
  ) THEN
    RAISE EXCEPTION 'nobody decides a listing submission containing a value they entered';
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
