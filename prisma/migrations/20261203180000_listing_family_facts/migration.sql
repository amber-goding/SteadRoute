-- Typed family facts for the household and family support filters
-- (milestone 2, family filters): one row per listing version and topic.
-- Generated with `prisma migrate diff` from the previous schema, plus the
-- hand-written rules below. Additive: no existing table changes.

-- CreateEnum
CREATE TYPE "FamilyTopic" AS ENUM ('PARTICIPANT_ALONE', 'CHILDREN', 'PARTNER', 'OTHER_MEMBERS', 'COMBINED_HOUSEHOLD', 'CHILDCARE', 'PARENTING_SUPPORT', 'REUNIFICATION_SUPPORT');

-- CreateEnum
CREATE TYPE "FamilySupportState" AS ENUM ('UNKNOWN', 'AVAILABLE', 'NOT_AVAILABLE', 'CONDITIONAL');

-- CreateTable
CREATE TABLE "listing_family_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "topic" "FamilyTopic" NOT NULL,
    "state" "FamilySupportState" NOT NULL DEFAULT 'UNKNOWN',
    "max_count" INTEGER,
    "min_age_years" INTEGER,
    "max_age_years" INTEGER,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_family_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_family_facts_listing_version_id_topic_key" ON "listing_family_facts"("listing_version_id", "topic");

-- AddForeignKey
ALTER TABLE "listing_family_facts" ADD CONSTRAINT "listing_family_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. Neither expression can be NULL.
--
-- Limits: a confirmed "children may live here" states how many children (1
-- or more) and their age range in whole years, from 0 to 17. A confirmed
-- "other household members may live here" states how many (1 or more). A
-- confirmed "these kinds of member may live together" (COMBINED_HOUSEHOLD)
-- states the shared maximum of people besides the resident (2 or more);
-- separate permissions for each kind never imply that they combine.
-- Every other row stores no limits, so a limit can never be left unknown on
-- a confirmed fact and then read as "no limit".
--
-- Note: an unknown fact has none. A conditional fact must explain itself.
-- Any note needs a visible character, using the same pattern as
-- listing_facts_statement_check (anything outside the whitespace that
-- JavaScript's trim() removes).
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_family_facts" ADD CONSTRAINT "listing_family_facts_limits_check" CHECK (
  CASE
    WHEN "state" = 'AVAILABLE' AND "topic" = 'CHILDREN' THEN
      "max_count" IS NOT NULL AND "max_count" >= 1
      AND "min_age_years" IS NOT NULL AND "max_age_years" IS NOT NULL
      AND "min_age_years" >= 0 AND "max_age_years" <= 17 AND "min_age_years" <= "max_age_years"
    WHEN "state" = 'AVAILABLE' AND "topic" = 'COMBINED_HOUSEHOLD' THEN
      "max_count" IS NOT NULL AND "max_count" >= 2
      AND "min_age_years" IS NULL AND "max_age_years" IS NULL
    WHEN "state" = 'AVAILABLE' AND "topic" = 'OTHER_MEMBERS' THEN
      "max_count" IS NOT NULL AND "max_count" >= 1
      AND "min_age_years" IS NULL AND "max_age_years" IS NULL
    ELSE
      "max_count" IS NULL AND "min_age_years" IS NULL AND "max_age_years" IS NULL
  END
);
ALTER TABLE "listing_family_facts" ADD CONSTRAINT "listing_family_facts_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONDITIONAL' THEN "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "note" IS NULL OR "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  END
);
