-- Typed accessibility facts for the accessibility filters (milestone 2,
-- accessibility filters): one row per listing version and feature. Generated
-- with `prisma migrate diff` from the previous schema, plus the hand-written
-- rules below. Additive: no existing table changes.

-- CreateEnum
CREATE TYPE "AccessibilityTopic" AS ENUM ('STEP_FREE_ENTRY', 'GROUND_FLOOR_ACCESS', 'ELEVATOR_ACCESS', 'ROLL_IN_SHOWER', 'SHOWER_SEAT', 'GRAB_BARS', 'WIDE_BATHROOM_DOORWAY', 'WRITTEN_INSTRUCTIONS', 'LARGE_PRINT_MATERIALS', 'SIGN_LANGUAGE_INTERPRETER', 'TEXT_BASED_CONTACT');

-- CreateEnum
CREATE TYPE "AccessibilityFactState" AS ENUM ('UNKNOWN', 'AVAILABLE', 'NOT_AVAILABLE', 'CONDITIONAL');

-- CreateTable
CREATE TABLE "listing_accessibility_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "topic" "AccessibilityTopic" NOT NULL,
    "state" "AccessibilityFactState" NOT NULL DEFAULT 'UNKNOWN',
    "scope" VARCHAR(200),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_accessibility_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_accessibility_facts_listing_version_id_topic_key" ON "listing_accessibility_facts"("listing_version_id", "topic");

-- AddForeignKey
ALTER TABLE "listing_accessibility_facts" ADD CONSTRAINT "listing_accessibility_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. No expression can be NULL.
--
-- Scope: an AVAILABLE or CONDITIONAL feature states where it applies (or that
-- its extent is not specified), with a visible character, so a feature is
-- never read as a broad claim about the whole program. Every other row has no
-- scope.
--
-- Note: an unknown fact has none. A conditional fact must explain the
-- condition. Any note needs a visible character, using the same pattern as
-- listing_facts_statement_check (anything outside the whitespace that
-- JavaScript's trim() removes).
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_accessibility_facts" ADD CONSTRAINT "listing_accessibility_facts_scope_check" CHECK (
  CASE
    WHEN "state" IN ('AVAILABLE', 'CONDITIONAL') THEN "scope" IS NOT NULL AND "scope" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "scope" IS NULL
  END
);
ALTER TABLE "listing_accessibility_facts" ADD CONSTRAINT "listing_accessibility_facts_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONDITIONAL' THEN "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "note" IS NULL OR "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  END
);
