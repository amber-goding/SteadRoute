-- Reviewed program-profile facts, one row per listing version and topic
-- (milestone 2, program profiles). Generated with `prisma migrate diff`
-- from the previous schema, plus the hand-written rule below.

-- CreateEnum
CREATE TYPE "ListingFactKey" AS ENUM ('REENTRY_ACCEPTANCE', 'ADDITIONAL_CRITERIA', 'ADDITIONAL_CHARGES', 'INSURANCE', 'HOUSING_COST_ASSISTANCE', 'EMPLOYMENT', 'PERSONAL_OUTINGS', 'VISITORS', 'FAMILY_HOUSING', 'PHONE_USE', 'SERVICES', 'TRANSPORTATION', 'ACCESSIBILITY');

-- CreateTable
CREATE TABLE "listing_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "fact_key" "ListingFactKey" NOT NULL,
    "state" "FactState" NOT NULL DEFAULT 'UNKNOWN',
    "statement" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_facts_listing_version_id_fact_key_key" ON "listing_facts"("listing_version_id", "fact_key");

-- AddForeignKey
ALTER TABLE "listing_facts" ADD CONSTRAINT "listing_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rule that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. The expression is never NULL: an
-- UNKNOWN fact stores no statement (not even an empty one), and a CONFIRMED
-- or CONDITIONAL fact stores a statement with at least one visible
-- character, so an unknown can never pass for a stated fact.
--
-- "Visible" means outside the whitespace set that JavaScript's trim()
-- removes, which the profile uses to decide whether text is present: tab,
-- line feed, vertical tab, form feed, carriage return, space, no-break
-- space, the Unicode space separators, line and paragraph separators, and
-- the byte order mark. btrim() alone strips only spaces and would accept a
-- statement made of tabs and newlines.
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_facts" ADD CONSTRAINT "listing_facts_statement_check" CHECK (
  ("state" = 'UNKNOWN' AND "statement" IS NULL)
  OR ("state" <> 'UNKNOWN' AND "statement" IS NOT NULL
      AND "statement" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]')
);
