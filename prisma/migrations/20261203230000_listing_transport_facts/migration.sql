-- Typed transportation facts for the transportation filters (milestone 2,
-- transportation filters): one row per listing version and topic. Generated
-- with `prisma migrate diff` from the previous schema, plus the hand-written
-- rules below. Additive: no existing table changes.

-- CreateEnum
CREATE TYPE "TransportTopic" AS ENUM ('WORK_RIDES', 'APPOINTMENT_RIDES', 'TRANSIT_PASS', 'NEARBY_TRANSIT');

-- CreateEnum
CREATE TYPE "TransportFactState" AS ENUM ('UNKNOWN', 'AVAILABLE', 'NOT_AVAILABLE', 'CONDITIONAL');

-- CreateEnum
CREATE TYPE "TransportChargeState" AS ENUM ('UNKNOWN', 'NONE', 'CHARGED');

-- CreateEnum
CREATE TYPE "TransportChargeBasis" AS ENUM ('PER_RIDE', 'PER_WEEK', 'PER_MONTH');

-- CreateTable
CREATE TABLE "listing_transport_facts" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "topic" "TransportTopic" NOT NULL,
    "state" "TransportFactState" NOT NULL DEFAULT 'UNKNOWN',
    "charge_state" "TransportChargeState" NOT NULL DEFAULT 'UNKNOWN',
    "charge_cents" INTEGER,
    "charge_basis" "TransportChargeBasis",
    "destinations" VARCHAR(300),
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_transport_facts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_transport_facts_listing_version_id_topic_key" ON "listing_transport_facts"("listing_version_id", "topic");

-- AddForeignKey
ALTER TABLE "listing_transport_facts" ADD CONSTRAINT "listing_transport_facts_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules that schema.prisma cannot express. Prisma
-- ignores CHECK constraints when diffing. No expression can be NULL.
--
-- Charge: an optional charge for a ride or pass, separate from the weekly
-- housing cost. It is stored only for an AVAILABLE or CONDITIONAL ride or
-- pass (not nearby transit). CHARGED may leave the amount unknown (amount and
-- basis both NULL) but never half-known; a confirmed amount is 1 cent or more
-- and 'no extra charge' is NONE, never zero. Every other row has an UNKNOWN
-- charge, so a missing price is never read as free.
--
-- Destinations: public or generalized text for an AVAILABLE or CONDITIONAL
-- fact only, with a visible character. Never a confidential address.
--
-- Note: an unknown fact has none. A conditional fact must explain the
-- condition. Any note needs a visible character, using the same pattern as
-- listing_facts_statement_check (anything outside the whitespace that
-- JavaScript's trim() removes).
-- ---------------------------------------------------------------------------
ALTER TABLE "listing_transport_facts" ADD CONSTRAINT "listing_transport_facts_charge_check" CHECK (
  CASE
    WHEN "state" IN ('AVAILABLE', 'CONDITIONAL') AND "topic" <> 'NEARBY_TRANSIT' THEN
      CASE "charge_state"
        WHEN 'CHARGED' THEN
          ("charge_cents" IS NULL AND "charge_basis" IS NULL)
          OR ("charge_cents" IS NOT NULL AND "charge_cents" >= 1 AND "charge_basis" IS NOT NULL)
        ELSE "charge_cents" IS NULL AND "charge_basis" IS NULL
      END
    ELSE "charge_state" = 'UNKNOWN' AND "charge_cents" IS NULL AND "charge_basis" IS NULL
  END
);
ALTER TABLE "listing_transport_facts" ADD CONSTRAINT "listing_transport_facts_destinations_check" CHECK (
  "destinations" IS NULL
  OR ("state" IN ('AVAILABLE', 'CONDITIONAL') AND "destinations" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]')
);
ALTER TABLE "listing_transport_facts" ADD CONSTRAINT "listing_transport_facts_note_check" CHECK (
  CASE "state"
    WHEN 'UNKNOWN' THEN "note" IS NULL
    WHEN 'CONDITIONAL' THEN "note" IS NOT NULL AND "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
    ELSE "note" IS NULL OR "note" ~ '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  END
);
