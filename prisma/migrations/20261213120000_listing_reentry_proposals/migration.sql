-- Provider reentry acceptance proposals (PRD sections 8, 9 and 23). Additive: one table, indexes, CHECKs and a trigger,
-- plus replacements of one CHECK and one trigger function. No existing row changes meaning, and nothing is backfilled or
-- inferred: a listing's reentry acceptance is still never read from its reviewed wording.
--
-- listing_reentry_proposals: the value an authorized listing editor proposes for a draft's reentry acceptance, kept
-- apart from the reviewer-confirmed value in listing_reentry_facts. A proposal names who proposed it and when and has no
-- reviewer columns, so saving one cannot assign a reviewer identity. It becomes the draft's confirmed fact only when a
-- designated reviewer, who did not propose it, publishes the submission that names it (the service writes the confirmed
-- fact with that reviewer and the decision time in the same transaction, and the guard below refuses to publish
-- otherwise). Rows are append-only history: the current proposal of a draft is the one with withdrawn_at NULL, and
-- replacing or clearing it, or discarding the draft, sets withdrawn_at and keeps the row.

CREATE TABLE "listing_reentry_proposals" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "acceptance" "ReentryAcceptance" NOT NULL,
    "conditions" VARCHAR(500),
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

    CONSTRAINT "listing_reentry_proposals_pkey" PRIMARY KEY ("id")
);

-- One current proposal per draft, however two editors race.
CREATE UNIQUE INDEX "listing_reentry_proposals_one_current_per_version" ON "listing_reentry_proposals"("listing_version_id") WHERE ("withdrawn_at" IS NULL);
CREATE INDEX "listing_reentry_proposals_listing_version_id_proposed_at_idx" ON "listing_reentry_proposals"("listing_version_id", "proposed_at");
CREATE INDEX "listing_reentry_proposals_proposed_by_id_idx" ON "listing_reentry_proposals"("proposed_by_id");

ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_proposed_by_id_fkey" FOREIGN KEY ("proposed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_revision_check" CHECK ("revision" >= 1);
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_withdrawn_check" CHECK ("withdrawn_at" IS NULL OR "withdrawn_at" >= "proposed_at");

-- "Has a visible character" is the rule of listing_reentry_facts and listing_facts: not only the whitespace that
-- JavaScript's trim() removes (tab, line breaks, form feed, space, no-break space, Ogham space mark, the en-to-hair
-- spaces, line and paragraph separators, narrow no-break space, medium mathematical space, ideographic space and the
-- byte order mark). The characters are written as escapes here.

-- An unknown proposal stores nothing else: no conditions and no support.
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_unknown_check" CHECK (
  "acceptance" <> 'UNKNOWN'
  OR ("conditions" IS NULL AND "support_source_type" IS NULL AND "support_title" IS NULL AND "support_url" IS NULL AND "support_dated_at" IS NULL)
);
-- A stated value (accepted, accepted with conditions, or not accepted) names what supports it: a source type, a visible
-- description and a date.
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_support_check" CHECK (
  "acceptance" = 'UNKNOWN'
  OR ("support_source_type" IS NOT NULL AND "support_dated_at" IS NOT NULL AND "support_title" IS NOT NULL
      AND "support_title" ~ E'[^\\t\\n\\v\\f\\r\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]')
);
-- Conditions exist exactly when acceptance depends on them. They are public wording once published, so they are kept
-- short enough for the whole statement to fit its 500 characters.
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_conditions_check" CHECK (
  CASE "acceptance"
    WHEN 'ACCEPTS_WITH_CONDITIONS' THEN "conditions" IS NOT NULL AND char_length("conditions") <= 400
      AND "conditions" ~ E'[^\\t\\n\\v\\f\\r\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]'
    ELSE "conditions" IS NULL
  END
);
-- An editor gives provider confirmation, a public web page or a public document; a reviewer's own contact is a
-- reviewer's record, not an editor's.
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_source_check" CHECK (
  "support_source_type" IS NULL OR "support_source_type" IN ('PROVIDER_CONFIRMATION', 'PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT')
);
-- Only a public source has an address; a public webpage always does; an address is http(s) with no spaces.
ALTER TABLE "listing_reentry_proposals" ADD CONSTRAINT "listing_reentry_proposals_url_check" CHECK (
  ("support_url" IS NULL
    OR ("support_source_type" IS NOT NULL AND "support_source_type" IN ('PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT') AND "support_url" ~ '^https?://[^[:space:]]+$'))
  AND ("support_source_type" IS NULL OR "support_source_type" <> 'PUBLIC_WEBPAGE' OR "support_url" IS NOT NULL)
);

-- A proposal belongs only to a draft. A new row is a current one, written while the version is a DRAFT (an editable
-- state: a version in review is locked). After that only withdrawn_at may change, once, and only while the version is
-- still a DRAFT or has been discarded: a proposal on a published version is final, and nothing is ever deleted.
CREATE FUNCTION "listing_reentry_proposals_guard"() RETURNS trigger AS $$
DECLARE
  version RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'listing_reentry_proposals is append-only';
  END IF;
  SELECT "status" INTO version FROM "listing_versions" WHERE "id" = NEW."listing_version_id";
  IF TG_OP = 'INSERT' THEN
    IF NOT FOUND OR version."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'listing_reentry_proposals requires a DRAFT listing version';
    END IF;
    IF NEW."withdrawn_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a new reentry acceptance proposal is current, not withdrawn';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."withdrawn_at" IS NOT NULL OR NEW."withdrawn_at" IS NULL
     OR NEW."id" <> OLD."id" OR NEW."listing_version_id" <> OLD."listing_version_id" OR NEW."acceptance" <> OLD."acceptance"
     OR NEW."conditions" IS DISTINCT FROM OLD."conditions" OR NEW."support_source_type" IS DISTINCT FROM OLD."support_source_type"
     OR NEW."support_title" IS DISTINCT FROM OLD."support_title" OR NEW."support_url" IS DISTINCT FROM OLD."support_url"
     OR NEW."support_dated_at" IS DISTINCT FROM OLD."support_dated_at" OR NEW."proposed_by_id" <> OLD."proposed_by_id"
     OR NEW."proposed_at" <> OLD."proposed_at" OR NEW."revision" <> OLD."revision" THEN
    RAISE EXCEPTION 'a reentry acceptance proposal is kept as written and can only be withdrawn';
  END IF;
  IF NOT FOUND OR version."status" NOT IN ('DRAFT', 'DISCARDED') THEN
    RAISE EXCEPTION 'a reentry acceptance proposal is withdrawn only while its listing version is a DRAFT or discarded';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_reentry_proposals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "listing_reentry_proposals"
  FOR EACH ROW EXECUTE FUNCTION "listing_reentry_proposals_guard"();

-- A submission may name the reentry acceptance proposal as a changed group.
ALTER TABLE "listing_submissions" DROP CONSTRAINT "listing_submissions_changed_fields_check";
ALTER TABLE "listing_submissions" ADD CONSTRAINT "listing_submissions_changed_fields_check" CHECK (
  "changed_fields" IS NOT NULL
  AND cardinality("changed_fields") >= 1
  AND "changed_fields" <@ ARRAY['summary', 'publicPhone', 'publicWebsite', 'recurringCost', 'upfrontCost', 'reentryAcceptance']::text[]
);

-- The submission guard, replaced. Everything is as in 20261212120100_listing_draft_lifecycle, plus three rules about the
-- reentry acceptance proposal:
--   * a submission names 'reentryAcceptance' exactly when its draft has a current proposal, so the list of what was
--     submitted cannot hide a proposal or invent one;
--   * nobody decides a submission containing a reentry value they proposed (independent review);
--   * a submission naming the proposal is PUBLISHED only when the version's confirmed reentry fact is exactly that
--     proposal's value and carries the deciding reviewer and the decision time: a proposal becomes a confirmed fact
--     only through the reviewer's decision, never by a path that skips it.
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
