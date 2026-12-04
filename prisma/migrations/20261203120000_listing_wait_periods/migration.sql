-- Typed waiting periods for the "maximum acceptable wait" filters
-- (milestone 2, policy filters): one row per listing version and activity.
-- Generated with `prisma migrate diff` from the previous schema, plus the
-- hand-written rules below. Additive: no existing table changes.

-- CreateEnum
CREATE TYPE "WaitActivity" AS ENUM ('WORK_START', 'PERSONAL_OUTINGS', 'VISITORS', 'PHONE_USE');

-- CreateEnum
CREATE TYPE "WaitPeriodState" AS ENUM ('UNKNOWN', 'CONFIRMED', 'CONDITIONAL', 'INDEFINITE');

-- CreateTable
CREATE TABLE "listing_wait_periods" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "activity" "WaitActivity" NOT NULL,
    "state" "WaitPeriodState" NOT NULL DEFAULT 'UNKNOWN',
    "days" INTEGER,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_wait_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_wait_periods_listing_version_id_activity_key" ON "listing_wait_periods"("listing_version_id", "activity");

-- AddForeignKey
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. Neither expression can be NULL.
--
-- Days: only a confirmed wait has a number of days, a whole number of 0
-- (confirmed immediate access) or more. There is no policy cap; the INTEGER
-- column's own limit (2,147,483,647) is the only upper bound. An unknown,
-- conditional or indefinite wait stores no days, so it can never pass for a
-- confirmed one.
--
-- Note: an unknown wait has none. A conditional or indefinite wait must
-- explain itself. A confirmed wait may carry a limitation that does not delay
-- the start (for example, overnight shifts need approval). Any note needs a
-- visible character, using the same pattern as listing_facts_statement_check
-- (anything outside the whitespace that JavaScript's trim() removes).
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_days_check" CHECK (
  ("state" = 'CONFIRMED' AND "days" IS NOT NULL AND "days" >= 0)
  OR ("state" <> 'CONFIRMED' AND "days" IS NULL)
);
ALTER TABLE "listing_wait_periods" ADD CONSTRAINT "listing_wait_periods_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONFIRMED' THEN "note" IS NULL OR "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  END
);
