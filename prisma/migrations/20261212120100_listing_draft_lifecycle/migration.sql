-- Provider listing draft lifecycle (PRD sections 8, 9 and 23), step 2 of 2. Additive: one enum, one table, CHECKs,
-- triggers, and replacements of one CHECK and one trigger function. No existing row changes meaning; nothing is
-- backfilled. The enum values these rules use were added by the previous migration.
--
-- listing_lifecycle_events: one append-only row each time an authorized listing editor (a) withdraws a submission
-- from review (the version returns to DRAFT at the next revision; the submission becomes WITHDRAWN) or (b) discards
-- a DRAFT (the version becomes DISCARDED, which releases the one-open-draft slot). The row names the actor, the
-- time, the exact version, revision and (for a withdrawal) submission, the reason and the explicit confirmation.
-- Earlier submissions, evidence, review checks and decisions are kept and are never rewritten.

CREATE TYPE "ListingLifecycleAction" AS ENUM ('WITHDRAWN', 'DISCARDED');

CREATE TABLE "listing_lifecycle_events" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "submission_id" UUID,
    "action" "ListingLifecycleAction" NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_permission_group" "PermissionGroup" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    -- The revision the action was made against (for a withdrawal, also the withdrawn submission's revision).
    "revision" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "confirmed" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_lifecycle_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "listing_lifecycle_events_listing_version_id_occurred_at_idx" ON "listing_lifecycle_events"("listing_version_id", "occurred_at");
CREATE INDEX "listing_lifecycle_events_actor_id_idx" ON "listing_lifecycle_events"("actor_id");
-- A draft is discarded once; a submission is withdrawn once, however two editors race.
CREATE UNIQUE INDEX "listing_lifecycle_events_one_discard_per_version" ON "listing_lifecycle_events"("listing_version_id") WHERE ("action" = 'DISCARDED');
CREATE UNIQUE INDEX "listing_lifecycle_events_one_withdrawal_per_submission" ON "listing_lifecycle_events"("submission_id") WHERE ("action" = 'WITHDRAWN');

ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "listing_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_revision_check" CHECK ("revision" >= 1);
-- Both actions need a reason a person can read and an explicit confirmation.
ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_reason_check" CHECK ("reason" IS NOT NULL AND btrim("reason") <> '');
ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_confirmed_check" CHECK ("confirmed" = true);
-- Only a listing editor withdraws or discards; a manager, intake, reviewer or administrator title confers nothing.
ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_actor_role_check" CHECK ("actor_permission_group" = 'LISTING_EDITOR');
-- A withdrawal names its submission; a discard has none (a draft has nothing in review).
ALTER TABLE "listing_lifecycle_events" ADD CONSTRAINT "listing_lifecycle_events_shape_check" CHECK (
  ("action" = 'WITHDRAWN' AND "submission_id" IS NOT NULL) OR ("action" = 'DISCARDED' AND "submission_id" IS NULL)
);

-- An event exists only for the exact state it records, written before the state changes: a discard needs the
-- version to be a DRAFT at that revision; a withdrawal needs the version IN_REVIEW at that revision and its
-- submission still pending, for the same version and revision. Events are never edited or deleted.
CREATE FUNCTION "listing_lifecycle_events_guard"() RETURNS trigger AS $$
DECLARE
  version RECORD;
  submission RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'listing_lifecycle_events is append-only';
  END IF;
  SELECT "status", "revision" INTO version FROM "listing_versions" WHERE "id" = NEW."listing_version_id";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_lifecycle_events requires a listing version';
  END IF;
  IF NEW."action" = 'DISCARDED' THEN
    IF version."status" <> 'DRAFT' OR version."revision" <> NEW."revision" THEN
      RAISE EXCEPTION 'a listing draft is discarded only while it is a DRAFT at the recorded revision';
    END IF;
  ELSE
    SELECT "listing_version_id", "outcome", "submitted_revision" INTO submission FROM "listing_submissions" WHERE "id" = NEW."submission_id";
    IF NOT FOUND OR submission."listing_version_id" <> NEW."listing_version_id" OR submission."outcome" <> 'PENDING'
       OR submission."submitted_revision" <> NEW."revision" OR version."status" <> 'IN_REVIEW' OR version."revision" <> NEW."revision" THEN
      RAISE EXCEPTION 'a listing submission is withdrawn only while it is pending, in review, at the recorded revision';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_lifecycle_events_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "listing_lifecycle_events"
  FOR EACH ROW EXECUTE FUNCTION "listing_lifecycle_events_guard"();

-- A discarded draft is a closed record: it never carries publication, review or confirmation data, so it can never
-- be read as a published version, and it is final. Only a DRAFT can be discarded, and only after the discard is recorded.
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_discarded_check" CHECK (
  "status" <> 'DISCARDED'
  OR ("base_version_id" IS NOT NULL AND "published_at" IS NULL AND "published_by_id" IS NULL AND "last_valid_confirmation_at" IS NULL
      AND "unpublished_at" IS NULL AND "reviewed_at" IS NULL AND "reviewed_by_id" IS NULL)
);

CREATE FUNCTION "listing_versions_discard_guard"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'DISCARDED' AND NEW."status" <> 'DISCARDED' THEN
    RAISE EXCEPTION 'a discarded listing draft is final';
  END IF;
  IF NEW."status" = 'DISCARDED' AND OLD."status" <> 'DISCARDED' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'only a listing draft can be discarded';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "listing_lifecycle_events"
      WHERE "listing_version_id" = NEW."id" AND "action" = 'DISCARDED' AND "revision" = OLD."revision"
    ) THEN
      RAISE EXCEPTION 'a listing draft is discarded only after the discard is recorded';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_versions_discard_guard"
  BEFORE UPDATE OF "status" ON "listing_versions"
  FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION "listing_versions_discard_guard"();

-- A withdrawn submission carries no decision, exactly like a pending one: withdrawal is the editor's, recorded in
-- listing_lifecycle_events, and is not a reviewer's decision. The other branches are unchanged from
-- 20261210120000_listing_publication_review.
ALTER TABLE "listing_submissions" DROP CONSTRAINT "listing_submissions_decision_check";
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_decision_check" CHECK (
  ("outcome" IN ('PENDING', 'WITHDRAWN') AND "decided_by_id" IS NULL AND "decided_at" IS NULL AND "decision_reason" IS NULL
     AND "applied_confirmation_at" IS NULL AND "confirmation_basis" IS NULL)
  OR ("outcome" = 'CHANGES_REQUESTED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
     AND "decision_reason" IS NOT NULL AND btrim("decision_reason") <> ''
     AND "applied_confirmation_at" IS NULL AND "confirmation_basis" IS NULL)
  OR ("outcome" = 'PUBLISHED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
     AND "applied_confirmation_at" IS NOT NULL
     AND "confirmation_basis" IS NOT NULL
     AND "confirmation_basis" IN ('PROVIDER_ATTESTATION', 'REVIEWER_REVIEW', 'CARRIED_FORWARD'))
);

-- The submission guard, replaced: a submission becomes WITHDRAWN only after its withdrawal is recorded for the same
-- revision. Everything else is as in 20261211120000_listing_publication_review_repairs.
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
  IF NEW."outcome" = 'WITHDRAWN' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "listing_lifecycle_events"
      WHERE "submission_id" = NEW."id" AND "action" = 'WITHDRAWN' AND "revision" = OLD."submitted_revision"
    ) THEN
      RAISE EXCEPTION 'a listing submission is withdrawn only after the withdrawal is recorded';
    END IF;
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
