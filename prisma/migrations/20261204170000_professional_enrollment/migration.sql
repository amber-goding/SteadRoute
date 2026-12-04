-- AlterTable
ALTER TABLE "professional_sessions" ADD COLUMN     "workstation_only" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "professional_access_cases" (
    "id" UUID NOT NULL,
    "purpose" VARCHAR(24) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "recipient" VARCHAR(254) NOT NULL,
    "display_name" VARCHAR(200) NOT NULL,
    "permission_group" "PermissionGroup",
    "scope_id" UUID,
    "subject_id" UUID,
    "inviter_id" UUID,
    "reviewer_id" UUID,
    "second_reviewer_id" UUID,
    "evidence" VARCHAR(500),
    "authority_contact" VARCHAR(254),
    "exception_reason" VARCHAR(500),
    "token_hash" CHAR(64),
    "revision" INTEGER,
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMPTZ(3),
    "reviewed_at" TIMESTAMPTZ(3),
    "second_reviewed_at" TIMESTAMPTZ(3),

    CONSTRAINT "professional_access_cases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "professional_access_cases_token_hash_key" ON "professional_access_cases"("token_hash");

-- CreateIndex
CREATE INDEX "professional_access_cases_recipient_purpose_idx" ON "professional_access_cases"("recipient", "purpose");

-- CreateIndex
CREATE INDEX "professional_access_cases_subject_id_purpose_idx" ON "professional_access_cases"("subject_id", "purpose");

-- AddForeignKey
ALTER TABLE "professional_access_cases" ADD CONSTRAINT "professional_access_cases_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_access_cases" ADD CONSTRAINT "professional_access_cases_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_access_cases" ADD CONSTRAINT "professional_access_cases_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_access_cases" ADD CONSTRAINT "professional_access_cases_second_reviewer_id_fkey" FOREIGN KEY ("second_reviewer_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE professional_access_cases
  ADD CONSTRAINT professional_access_case_state CHECK (
    status IN ('ISSUED','REVIEW','SECOND','VERIFIED','DONE','DECLINED','REVOKED')
    AND ((status = 'ISSUED') = (token_hash IS NOT NULL))
    AND (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$')
    AND expires_at IS NOT NULL AND expires_at > created_at
  ),
  ADD CONSTRAINT professional_access_case_subject CHECK (
    (purpose IN ('REGISTER','INVITE') AND permission_group IS NOT NULL AND revision IS NULL
      AND ((purpose = 'INVITE') = (inviter_id IS NOT NULL)))
    OR (purpose IN ('EMAIL','FACTOR','RESET') AND subject_id IS NOT NULL AND permission_group IS NULL
      AND scope_id IS NULL AND revision IS NOT NULL AND revision > 0
      AND (purpose = 'RESET' OR reviewer_id IS NOT NULL))
  ),
  ADD CONSTRAINT professional_access_case_independence CHECK (
    reviewer_id IS DISTINCT FROM subject_id OR reviewer_id IS NULL
  ),
  ADD CONSTRAINT professional_access_case_second_review CHECK (
    second_reviewer_id IS NULL OR (reviewer_id IS NOT NULL AND second_reviewer_id <> reviewer_id
      AND second_reviewer_id IS DISTINCT FROM subject_id AND second_reviewed_at IS NOT NULL)
  );
