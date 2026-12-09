-- Hosted fictional demonstration DOC workstation grants (deployment plan H3; PRD section 5 hosted amendment, AC09).
-- Additive: one table and one nullable column with its index and foreign key. No existing row changes meaning, and
-- nothing is backfilled: every existing session keeps workstation_grant_hash NULL.
--
-- hosted_workstation_grants: a presenter-authorized browser on the DOC address. Only the SHA-256 digest of the
-- browser's opaque cookie value is stored, never the value or the presenter's setup secret. Revoking deletes the row.
--
-- professional_sessions.workstation_grant_hash: the grant a hosted DOC password-only session was started under.
-- ON DELETE CASCADE ends those sessions in the same statement that revokes the grant. Only a password-only
-- (workstation_only) session may name a grant.

-- CreateTable
CREATE TABLE "hosted_workstation_grants" (
    "token_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hosted_workstation_grants_pkey" PRIMARY KEY ("token_hash"),
    CONSTRAINT "hosted_workstation_grants_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "hosted_workstation_grants_lifetime_check" CHECK ("expires_at" > "created_at")
);

-- CreateIndex
CREATE INDEX "hosted_workstation_grants_expires_at_idx" ON "hosted_workstation_grants"("expires_at");

-- AlterTable
ALTER TABLE "professional_sessions" ADD COLUMN "workstation_grant_hash" CHAR(64);
ALTER TABLE "professional_sessions" ADD CONSTRAINT "professional_sessions_workstation_grant_check"
    CHECK ("workstation_grant_hash" IS NULL OR "workstation_only");

-- CreateIndex
CREATE INDEX "professional_sessions_workstation_grant_hash_idx" ON "professional_sessions"("workstation_grant_hash");

-- AddForeignKey
ALTER TABLE "professional_sessions" ADD CONSTRAINT "professional_sessions_workstation_grant_hash_fkey" FOREIGN KEY ("workstation_grant_hash") REFERENCES "hosted_workstation_grants"("token_hash") ON DELETE CASCADE ON UPDATE CASCADE;
