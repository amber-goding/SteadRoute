-- CreateEnum
CREATE TYPE "ParticipantCodePurpose" AS ENUM ('ACTIVATION', 'RESET');

-- CreateEnum
CREATE TYPE "ParticipantCodeEnd" AS ENUM ('USED', 'REPLACED', 'ATTEMPTS');

-- CreateTable
CREATE TABLE "participant_access_codes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "purpose" "ParticipantCodePurpose" NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "ended_at" TIMESTAMPTZ(3),
    "end_reason" "ParticipantCodeEnd",

    CONSTRAINT "participant_access_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "participant_access_codes_digest_key" ON "participant_access_codes"("digest");

-- CreateIndex
CREATE INDEX "participant_access_codes_account_id_issued_at_idx" ON "participant_access_codes"("account_id", "issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "participant_access_codes_one_open" ON "participant_access_codes"("account_id") WHERE (ended_at IS NULL);

-- AddForeignKey
ALTER TABLE "participant_access_codes" ADD CONSTRAINT "participant_access_codes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_access_codes" ADD CONSTRAINT "participant_access_codes_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_access_codes" ADD CONSTRAINT "participant_access_codes_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "participant_access_codes"
  ADD CONSTRAINT "participant_access_codes_digest_check" CHECK ("digest" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "participant_access_codes_lifetime_check" CHECK (
    "expires_at" - "issued_at" = CASE "purpose"
      WHEN 'ACTIVATION' THEN INTERVAL '24 hours'
      WHEN 'RESET' THEN INTERVAL '15 minutes'
    END
  ),
  ADD CONSTRAINT "participant_access_codes_end_check" CHECK (
    ("ended_at" IS NULL) = ("end_reason" IS NULL)
    AND ("ended_at" IS NULL OR "ended_at" >= "issued_at")
    AND ("end_reason" IS DISTINCT FROM 'USED' OR "ended_at" < "expires_at")
  ),
  ADD CONSTRAINT "participant_access_codes_attempts_check" CHECK (
    "attempts" BETWEEN 0 AND 5
    AND ("attempts" = 5) = ("end_reason" IS NOT DISTINCT FROM 'ATTEMPTS')
  );
