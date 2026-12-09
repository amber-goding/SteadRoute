-- Hosted fictional demonstration presenter mailbox (deployment plan H5; D4). Additive: two new tables with their
-- indexes, CHECKs and one foreign key. No existing row, column or constraint changes, and nothing is backfilled.
--
-- demo_outbox_messages: simulated delivery of professional enrollment and recovery messages. No email is sent. One row
-- per issued access case, for a recipient at the reserved fictional-demo.example domain only. The row holds the
-- redemption link and its manual code: the same single-use value whose SHA-256 digest is on the case, because the
-- presenter must read it. It is read only through the presenter console on the hosted web address. Expired rows are
-- deleted at the next delivery or mailbox read, and every row is deleted with its access case.
--
-- demo_presenter_sessions: a presenter console session on the hosted web address. Only a keyed digest (HMAC-SHA-256
-- under the presenter key) of the browser's opaque cookie value is stored, never the value or the key, so a rotated key
-- ends every session. Signing out deletes the row; expired rows are deleted at the next sign-in. A session grants no
-- application role and no DOC workstation access.

-- CreateTable
CREATE TABLE "demo_outbox_messages" (
    "id" UUID NOT NULL,
    "access_case_id" UUID NOT NULL,
    "recipient" VARCHAR(254) NOT NULL,
    "purpose" VARCHAR(24) NOT NULL,
    "link" VARCHAR(80) NOT NULL,
    "manual_code" CHAR(43) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "demo_outbox_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "demo_outbox_messages_recipient_check" CHECK ("recipient" ~ '^[a-z0-9]+([._-][a-z0-9]+)*@fictional-demo[.]example$'),
    CONSTRAINT "demo_outbox_messages_purpose_check" CHECK ("purpose" IN ('INVITE', 'REGISTER', 'RESET', 'EMAIL', 'FACTOR')),
    CONSTRAINT "demo_outbox_messages_manual_code_check" CHECK ("manual_code" ~ '^[A-Za-z0-9_-]{43}$'),
    CONSTRAINT "demo_outbox_messages_link_check" CHECK ("link" = '/professional/access/redeem#' || "manual_code"),
    CONSTRAINT "demo_outbox_messages_lifetime_check" CHECK ("expires_at" > "created_at")
);

-- CreateTable
CREATE TABLE "demo_presenter_sessions" (
    "token_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "demo_presenter_sessions_pkey" PRIMARY KEY ("token_hash"),
    CONSTRAINT "demo_presenter_sessions_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "demo_presenter_sessions_lifetime_check" CHECK ("expires_at" > "created_at")
);

-- CreateIndex
CREATE UNIQUE INDEX "demo_outbox_messages_access_case_id_key" ON "demo_outbox_messages"("access_case_id");

-- CreateIndex
CREATE INDEX "demo_outbox_messages_expires_at_idx" ON "demo_outbox_messages"("expires_at");

-- CreateIndex
CREATE INDEX "demo_presenter_sessions_expires_at_idx" ON "demo_presenter_sessions"("expires_at");

-- AddForeignKey
ALTER TABLE "demo_outbox_messages" ADD CONSTRAINT "demo_outbox_messages_access_case_id_fkey" FOREIGN KEY ("access_case_id") REFERENCES "professional_access_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
