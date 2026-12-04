-- CreateTable
CREATE TABLE "participant_credentials" (
    "account_id" UUID NOT NULL,
    "account_category" "AccountCategory" NOT NULL DEFAULT 'PARTICIPANT',
    "password_hash" VARCHAR(107) NOT NULL,

    CONSTRAINT "participant_credentials_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "participant_sessions" (
    "token_hash" CHAR(64) NOT NULL,
    "account_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "participant_sessions_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "participant_sign_in_attempts" (
    "key" CHAR(64) NOT NULL,
    "window_start" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL,

    CONSTRAINT "participant_sign_in_attempts_pkey" PRIMARY KEY ("key","window_start")
);

-- CreateIndex
CREATE UNIQUE INDEX "participant_credentials_account_id_account_category_key" ON "participant_credentials"("account_id", "account_category");

-- CreateIndex
CREATE INDEX "participant_sessions_account_id_idx" ON "participant_sessions"("account_id");

-- CreateIndex
CREATE INDEX "participant_sessions_created_at_idx" ON "participant_sessions"("created_at");

-- CreateIndex
CREATE INDEX "participant_sessions_last_activity_at_idx" ON "participant_sessions"("last_activity_at");

-- CreateIndex
CREATE INDEX "participant_sign_in_attempts_window_start_idx" ON "participant_sign_in_attempts"("window_start");

-- AddForeignKey
ALTER TABLE "participant_credentials" ADD CONSTRAINT "participant_credentials_account_id_account_category_fkey" FOREIGN KEY ("account_id", "account_category") REFERENCES "accounts"("id", "category") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "participant_credentials"("account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_sessions_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "participant_credentials"
  ADD CONSTRAINT "participant_credentials_category_check" CHECK ("account_category" = 'PARTICIPANT'),
  ADD CONSTRAINT "participant_credentials_hash_check" CHECK ("password_hash" ~ '^scrypt-v1[$][0-9a-f]{32}[$][0-9a-f]{64}$');

ALTER TABLE "participant_sessions"
  ADD CONSTRAINT "participant_sessions_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "participant_sessions_activity_check" CHECK ("last_activity_at" >= "created_at");

ALTER TABLE "participant_sign_in_attempts"
  ADD CONSTRAINT "participant_sign_in_attempts_hash_check" CHECK ("key" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "participant_sign_in_attempts_count_check" CHECK ("attempts" > 0);
