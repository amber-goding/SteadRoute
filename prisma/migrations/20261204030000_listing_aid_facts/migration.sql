-- Typed financial assistance facts for the financial assistance filters
-- (milestone 2, financial assistance filters): one row per listing version and
-- option. Generated with `prisma migrate diff` from the previous schema, plus
-- the hand-written rules below. Additive: no existing table changes.

-- CreateEnum
CREATE TYPE "AidTopic" AS ENUM ('HOUSING_COST_GRANT', 'PAYMENT_ARRANGEMENT', 'INSURANCE_COUNSELING', 'INSURANCE_SUBSTANCE_USE_TREATMENT', 'INSURANCE_MEDICAL_CARE');

-- CreateEnum
CREATE TYPE "AidFactState" AS ENUM ('UNKNOWN', 'AVAILABLE', 'NOT_AVAILABLE', 'CONDITIONAL');

-- CreateTable
CREATE TABLE "listing_aid_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "topic" "AidTopic" NOT NULL,
    "state" "AidFactState" NOT NULL DEFAULT 'UNKNOWN',
    "documentation" VARCHAR(300),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_aid_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_aid_facts_listing_version_id_topic_key" ON "listing_aid_facts"("listing_version_id", "topic");

-- AddForeignKey
ALTER TABLE "listing_aid_facts" ADD CONSTRAINT "listing_aid_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. No expression can be NULL.
--
-- Documentation: an AVAILABLE or CONDITIONAL option states what the reviewed
-- listing documents (the grant or arrangement, or what the insurance may
-- cover), with a visible character, so a documented option is never read as a
-- guarantee of individual funding or coverage. Every other row has none.
--
-- Note: an unknown fact has none. A conditional fact must explain the
-- condition. Any note needs a visible character, using the same pattern as
-- listing_facts_statement_check (anything outside the whitespace that
-- JavaScript's trim() removes).
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_aid_facts" ADD CONSTRAINT "listing_aid_facts_documentation_check" CHECK (
  CASE
    WHEN "state" IN ('AVAILABLE', 'CONDITIONAL') THEN "documentation" IS NOT NULL AND "documentation" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "documentation" IS NULL
  END
);
ALTER TABLE "listing_aid_facts" ADD CONSTRAINT "listing_aid_facts_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONDITIONAL' THEN "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "note" IS NULL OR "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  END
);
