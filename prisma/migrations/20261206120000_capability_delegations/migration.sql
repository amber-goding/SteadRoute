-- Participant capability management (PRD sections 3 and 6): a revision on the current record, before-values
-- and a revision on every recorded change, and a supervisor's recorded delegation to a COIII assignment.
-- Additive. Existing history is backfilled from its own order; a missing record counts as disabled.

-- AlterTable
ALTER TABLE "participant_capabilities" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "participant_capability_changes"
  ADD COLUMN "previous_inquiries_enabled" BOOLEAN,
  ADD COLUMN "previous_applications_enabled" BOOLEAN,
  ADD COLUMN "revision" INTEGER;

UPDATE "participant_capability_changes" AS change
SET "previous_inquiries_enabled" = COALESCE(ordered."previous_inquiries", false),
    "previous_applications_enabled" = COALESCE(ordered."previous_applications", false),
    "revision" = ordered."position"
FROM (
  SELECT "id",
    lag("inquiries_enabled") OVER history AS "previous_inquiries",
    lag("applications_enabled") OVER history AS "previous_applications",
    row_number() OVER history AS "position"
  FROM "participant_capability_changes"
  WINDOW history AS (PARTITION BY "capability_id" ORDER BY "changed_at", "id")
) AS ordered
WHERE change."id" = ordered."id";

UPDATE "participant_capabilities" AS capability
SET "revision" = (SELECT count(*) FROM "participant_capability_changes" AS change WHERE change."capability_id" = capability."id");

ALTER TABLE "participant_capability_changes"
  ALTER COLUMN "previous_inquiries_enabled" SET NOT NULL,
  ALTER COLUMN "previous_applications_enabled" SET NOT NULL,
  ALTER COLUMN "revision" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "participant_capability_changes_capability_id_revision_key" ON "participant_capability_changes"("capability_id", "revision");

-- A recorded change changes a value, and revisions start at 1 and match the current record's count.
ALTER TABLE "participant_capabilities"
  ADD CONSTRAINT "participant_capabilities_revision_check" CHECK ("revision" >= 0);
ALTER TABLE "participant_capability_changes"
  ADD CONSTRAINT "participant_capability_changes_revision_check" CHECK ("revision" >= 1),
  ADD CONSTRAINT "participant_capability_changes_changed_check" CHECK (
    "inquiries_enabled" <> "previous_inquiries_enabled" OR "applications_enabled" <> "previous_applications_enabled");

-- History is append-only: a recorded change cannot be edited or removed.
CREATE FUNCTION "participant_capability_changes_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'participant_capability_changes is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_capability_changes_append_only"
  BEFORE UPDATE OR DELETE ON "participant_capability_changes"
  FOR EACH ROW EXECUTE FUNCTION "participant_capability_changes_append_only"();

-- CreateIndex
CREATE UNIQUE INDEX "access_assignments_delegation_scope_key" ON "access_assignments"("id", "facility_id", "account_id");

-- CreateTable
CREATE TABLE "capability_delegations" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "delegated_by_id" UUID NOT NULL,
    "delegated_at" TIMESTAMPTZ(3) NOT NULL,
    "delegation_reason" VARCHAR(500) NOT NULL,
    "revoked_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "revocation_reason" VARCHAR(500),

    CONSTRAINT "capability_delegations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "capability_delegations_facility_id_delegated_at_idx" ON "capability_delegations"("facility_id", "delegated_at");
CREATE UNIQUE INDEX "capability_delegations_one_open" ON "capability_delegations"("assignment_id") WHERE (revoked_at IS NULL);

-- AddForeignKey
ALTER TABLE "capability_delegations" ADD CONSTRAINT "capability_delegations_assignment_id_facility_id_account_i_fkey" FOREIGN KEY ("assignment_id", "facility_id", "account_id") REFERENCES "access_assignments"("id", "facility_id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "capability_delegations" ADD CONSTRAINT "capability_delegations_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "capability_delegations" ADD CONSTRAINT "capability_delegations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "capability_delegations" ADD CONSTRAINT "capability_delegations_delegated_by_id_fkey" FOREIGN KEY ("delegated_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "capability_delegations" ADD CONSTRAINT "capability_delegations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reasons are real, revocation is recorded as one actor, time and reason that follow the delegation, and
-- nobody delegates to themselves.
ALTER TABLE "capability_delegations"
  ADD CONSTRAINT "capability_delegations_reason_check" CHECK (btrim("delegation_reason") <> ''),
  ADD CONSTRAINT "capability_delegations_revocation_record_check" CHECK (
    ("revoked_by_id" IS NULL AND "revoked_at" IS NULL AND "revocation_reason" IS NULL)
    OR ("revoked_by_id" IS NOT NULL AND "revoked_at" IS NOT NULL AND btrim(COALESCE("revocation_reason", '')) <> '' AND "revoked_at" >= "delegated_at")),
  ADD CONSTRAINT "capability_delegations_not_self_check" CHECK ("delegated_by_id" <> "account_id");

-- Only a COIII assignment at a facility can carry the delegation. Provider, supervisor, administrator and
-- other assignments cannot, so no other role becomes capability authority by this table.
CREATE FUNCTION "capability_delegations_check_assignment"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "access_assignments"
    WHERE "id" = NEW."assignment_id" AND "permission_group" = 'COIII' AND "scope_type" = 'FACILITY'
  ) THEN
    RAISE EXCEPTION 'capability_delegations require a COIII facility assignment';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "capability_delegations_check_assignment"
  BEFORE INSERT ON "capability_delegations"
  FOR EACH ROW EXECUTE FUNCTION "capability_delegations_check_assignment"();

-- A delegation is never deleted. The one permitted update records its revocation, once.
CREATE FUNCTION "capability_delegations_guard_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'capability_delegations is append-only';
  END IF;
  IF OLD."revoked_at" IS NOT NULL
    OR NEW."id" IS DISTINCT FROM OLD."id" OR NEW."assignment_id" IS DISTINCT FROM OLD."assignment_id"
    OR NEW."facility_id" IS DISTINCT FROM OLD."facility_id" OR NEW."account_id" IS DISTINCT FROM OLD."account_id"
    OR NEW."delegated_by_id" IS DISTINCT FROM OLD."delegated_by_id" OR NEW."delegated_at" IS DISTINCT FROM OLD."delegated_at"
    OR NEW."delegation_reason" IS DISTINCT FROM OLD."delegation_reason" THEN
    RAISE EXCEPTION 'capability_delegations is append-only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "capability_delegations_guard_history"
  BEFORE UPDATE OR DELETE ON "capability_delegations"
  FOR EACH ROW EXECUTE FUNCTION "capability_delegations_guard_history"();
