-- Provider listing drafts (PRD sections 8, 9 and 23): a draft is a ListingVersion in DRAFT status, copied from the
-- published version it started from. Additive: four nullable or defaulted columns, one table, one index, CHECKs and
-- a trigger. No existing row changes meaning.

ALTER TABLE "listing_versions" ADD COLUMN "base_version_id" UUID;
ALTER TABLE "listing_versions" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "listing_versions" ADD COLUMN "last_edited_by_id" UUID;
ALTER TABLE "listing_versions" ADD COLUMN "last_edited_at" TIMESTAMPTZ(3);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_last_edited_by_id_fkey"
  FOREIGN KEY ("last_edited_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_base_version_id_fkey"
  FOREIGN KEY ("base_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one open (DRAFT or IN_REVIEW) version per program-location: a second draft cannot be created, however
-- two editors race.
CREATE UNIQUE INDEX "listing_versions_one_open_draft_per_program_location"
  ON "listing_versions"("program_location_id") WHERE (status IN ('DRAFT', 'IN_REVIEW'));

ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_revision_check" CHECK ("revision" >= 1);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_base_version_check" CHECK ("base_version_id" IS NULL OR "base_version_id" <> "id");
-- Editing never publishes or refreshes anything: an open version carries no publication or confirmation date,
-- and a draft carries no review either.
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_open_version_check" CHECK (
  "status" NOT IN ('DRAFT', 'IN_REVIEW')
  OR ("published_at" IS NULL AND "published_by_id" IS NULL AND "last_valid_confirmation_at" IS NULL AND "unpublished_at" IS NULL)
);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_draft_unreviewed_check" CHECK (
  "status" <> 'DRAFT' OR ("reviewed_at" IS NULL AND "reviewed_by_id" IS NULL)
);

-- CreateTable
CREATE TABLE "listing_draft_edits" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "field_key" VARCHAR(40) NOT NULL,
    "editor_id" UUID NOT NULL,
    "edited_at" TIMESTAMPTZ(3) NOT NULL,
    "revision" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_draft_edits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "listing_draft_edits_listing_version_id_field_key_key" ON "listing_draft_edits"("listing_version_id", "field_key");
CREATE INDEX "listing_draft_edits_editor_id_idx" ON "listing_draft_edits"("editor_id");

ALTER TABLE "listing_draft_edits" ADD CONSTRAINT "listing_draft_edits_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_draft_edits" ADD CONSTRAINT "listing_draft_edits_editor_id_fkey" FOREIGN KEY ("editor_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "listing_draft_edits" ADD CONSTRAINT "listing_draft_edits_field_key_check"
  CHECK ("field_key" IN ('summary', 'publicPhone', 'publicWebsite', 'recurringCost', 'upfrontCost'));
ALTER TABLE "listing_draft_edits" ADD CONSTRAINT "listing_draft_edits_revision_check" CHECK ("revision" >= 1);

-- An edit record belongs only to a draft; it can never be attached to a published or other version.
CREATE FUNCTION "listing_draft_edits_check_version"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "listing_versions" WHERE "id" = NEW."listing_version_id" AND "status" = 'DRAFT') THEN
    RAISE EXCEPTION 'listing_draft_edits requires a DRAFT listing version';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "listing_draft_edits_check_version"
  BEFORE INSERT OR UPDATE OF "listing_version_id" ON "listing_draft_edits"
  FOR EACH ROW EXECUTE FUNCTION "listing_draft_edits_check_version"();
