-- CreateTable
CREATE TABLE "professional_credentials" (
    "account_id" UUID NOT NULL,
    "account_category" "AccountCategory" NOT NULL DEFAULT 'PROFESSIONAL',
    "password_hash" VARCHAR(107) NOT NULL,
    "authenticator_ciphertext" CHAR(64),
    "confirmed_at" TIMESTAMPTZ(3),
    "last_totp_step" INTEGER,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "professional_credentials_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "professional_challenges" (
    "token_hash" CHAR(64) NOT NULL,
    "account_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "setup_ciphertext" CHAR(64),

    CONSTRAINT "professional_challenges_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "professional_sessions" (
    "token_hash" CHAR(64) NOT NULL,
    "account_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "professional_sessions_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "professional_recovery_codes" (
    "account_id" UUID NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "professional_recovery_codes_pkey" PRIMARY KEY ("account_id","digest")
);

-- CreateIndex
CREATE UNIQUE INDEX "professional_credentials_account_id_account_category_key" ON "professional_credentials"("account_id", "account_category");

-- CreateIndex
CREATE INDEX "professional_challenges_account_id_idx" ON "professional_challenges"("account_id");

-- CreateIndex
CREATE INDEX "professional_challenges_expires_at_idx" ON "professional_challenges"("expires_at");

-- CreateIndex
CREATE INDEX "professional_sessions_account_id_idx" ON "professional_sessions"("account_id");

-- CreateIndex
CREATE INDEX "professional_sessions_created_at_idx" ON "professional_sessions"("created_at");

-- CreateIndex
CREATE INDEX "professional_sessions_last_activity_at_idx" ON "professional_sessions"("last_activity_at");

-- AddForeignKey
ALTER TABLE "professional_credentials" ADD CONSTRAINT "professional_credentials_account_id_account_category_fkey" FOREIGN KEY ("account_id", "account_category") REFERENCES "accounts"("id", "category") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "professional_challenges" ADD CONSTRAINT "professional_challenges_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "professional_credentials"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_sessions" ADD CONSTRAINT "professional_sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "professional_credentials"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_recovery_codes" ADD CONSTRAINT "professional_recovery_codes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "professional_credentials"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "professional_credentials"
  ADD CONSTRAINT "professional_credentials_category_check" CHECK ("account_category" = 'PROFESSIONAL'),
  ADD CONSTRAINT "professional_credentials_password_hash_check" CHECK ("password_hash" ~ '^scrypt-v1[$][0-9a-f]{32}[$][0-9a-f]{64}$'),
  ADD CONSTRAINT "professional_credentials_authenticator_check" CHECK (
    ("authenticator_ciphertext" IS NULL AND "confirmed_at" IS NULL AND "last_totp_step" IS NULL)
    OR ("authenticator_ciphertext" IS NOT NULL AND "authenticator_ciphertext" ~ '^[A-Za-z0-9_-]{64}$'
        AND "confirmed_at" IS NOT NULL AND "last_totp_step" IS NOT NULL AND "last_totp_step" >= 0)
  ),
  ADD CONSTRAINT "professional_credentials_revision_check" CHECK ("revision" > 0);

ALTER TABLE "professional_challenges"
  ADD CONSTRAINT "professional_challenges_token_hash_check" CHECK ("token_hash" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "professional_challenges_lifetime_check" CHECK ("expires_at" - "created_at" = INTERVAL '5 minutes'),
  ADD CONSTRAINT "professional_challenges_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5),
  ADD CONSTRAINT "professional_challenges_setup_check" CHECK ("setup_ciphertext" ~ '^[A-Za-z0-9_-]{64}$'),
  ADD CONSTRAINT "professional_challenges_revision_check" CHECK ("revision" > 0);

ALTER TABLE "professional_sessions"
  ADD CONSTRAINT "professional_sessions_token_hash_check" CHECK ("token_hash" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "professional_sessions_activity_check" CHECK ("last_activity_at" >= "created_at"),
  ADD CONSTRAINT "professional_sessions_revision_check" CHECK ("revision" > 0);

ALTER TABLE "professional_recovery_codes"
  ADD CONSTRAINT "professional_recovery_codes_digest_check" CHECK ("digest" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "professional_recovery_codes_used_check" CHECK ("used_at" >= "created_at");
