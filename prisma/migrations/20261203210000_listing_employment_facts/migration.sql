-- Typed employment facts for the employment filters (milestone 2,
-- employment filters): one row per listing version and topic. Generated with
-- `prisma migrate diff` from the previous schema, plus the hand-written rules
-- below. Additive: no existing table changes. When work may start is the
-- existing WORK_START waiting period, not a topic here.

-- CreateEnum
CREATE TYPE "EmploymentTopic" AS ENUM ('ENTRY_WITHOUT_JOB', 'SHIFT_EVENING', 'SHIFT_OVERNIGHT', 'SHIFT_WEEKEND', 'SHIFT_VARIABLE', 'EMPLOYMENT_ASSISTANCE', 'JOB_TRAINING');

-- CreateEnum
CREATE TYPE "EmploymentFactState" AS ENUM ('UNKNOWN', 'AVAILABLE', 'NOT_AVAILABLE', 'CONDITIONAL');

-- CreateTable
CREATE TABLE "listing_employment_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "topic" "EmploymentTopic" NOT NULL,
    "state" "EmploymentFactState" NOT NULL DEFAULT 'UNKNOWN',
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_employment_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_employment_facts_listing_version_id_topic_key" ON "listing_employment_facts"("listing_version_id", "topic");

-- AddForeignKey
ALTER TABLE "listing_employment_facts" ADD CONSTRAINT "listing_employment_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rule that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. The expression cannot be NULL.
--
-- Note: an unknown fact has none. A conditional fact must explain the
-- condition or exception. Any note needs a visible character, using the same
-- pattern as listing_facts_statement_check (anything outside the whitespace
-- that JavaScript's trim() removes).
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_employment_facts" ADD CONSTRAINT "listing_employment_facts_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONDITIONAL' THEN "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "note" IS NULL OR "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  END
);
