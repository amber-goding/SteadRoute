-- AlterTable
ALTER TABLE "facilities" ADD COLUMN     "channel_revision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "program_locations" ADD COLUMN     "channel_revision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "channel_changes" (
    "id" UUID NOT NULL,
    "facility_id" UUID,
    "program_location_id" UUID,
    "assignment_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "prior_questions" BOOLEAN NOT NULL,
    "prior_applications" BOOLEAN NOT NULL,
    "questions" BOOLEAN NOT NULL,
    "applications" BOOLEAN NOT NULL,

    CONSTRAINT channel_change_valid CHECK (
      num_nonnulls(facility_id,program_location_id) = 1 AND revision > 0 AND length(btrim(reason)) > 0
      AND (prior_questions,prior_applications) <> (questions,applications)
    ),
    CONSTRAINT "channel_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_changes_facility_id_revision_key" ON "channel_changes"("facility_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "channel_changes_program_location_id_revision_key" ON "channel_changes"("program_location_id", "revision");

-- AddForeignKey
ALTER TABLE "channel_changes" ADD CONSTRAINT "channel_changes_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_changes" ADD CONSTRAINT "channel_changes_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_changes" ADD CONSTRAINT "channel_changes_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
