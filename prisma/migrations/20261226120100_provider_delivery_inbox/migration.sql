-- Provider delivery and the provider intake inbox (PRD sections 9, 12, 13, 15 and 23), step 2 of 2. Additive: five tables
-- with their CHECKs, indexes, foreign keys and guard triggers, a backfill that gives every application and question
-- already approved for delivery its one pending delivery, and two triggers that stop a DOC decision on a withdrawn item.
-- No existing row changes, nothing is delivered by this migration, and nothing is sent to anyone: a pending delivery is
-- carried out later by the delivery step, which rechecks everything at that moment.
--
-- Lifecycle of provider_deliveries:
--   PENDING -> DELIVERED (the exact consented version is copied into provider_inbox_items, once)
--   PENDING -> HELD (a condition blocks delivery now; retried on a schedule)     HELD -> PENDING / DELIVERED / CANCELLED
--   PENDING / HELD -> FAILED (errors used up the round)     FAILED -> PENDING (a DOC reviewer asked for another round)
--   PENDING / HELD / FAILED -> CANCELLED (the participant withdrew before delivery; participant_withdrawals names it)
--   DELIVERED and CANCELLED are final. Delivery is separate from DOC approval, from the program's acknowledgment
--   (provider_receipt_acknowledgments) and from any response, none of which this migration builds beyond receipt.

-- CreateTable
CREATE TABLE "provider_deliveries" (
    "id" UUID NOT NULL,
    "kind" "DeliveryKind" NOT NULL,
    "application_review_item_id" UUID,
    "inquiry_review_item_id" UUID,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "content_digest" CHAR(64) NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "last_attempt_at" TIMESTAMPTZ(3),
    "hold_reason" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "delivered_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),

    CONSTRAINT "provider_deliveries_pkey" PRIMARY KEY ("id"),
    -- Exactly one item, and it matches the kind.
    CONSTRAINT "provider_deliveries_item_check" CHECK (("kind" = 'APPLICATION' AND "application_review_item_id" IS NOT NULL AND "inquiry_review_item_id" IS NULL) OR ("kind" = 'INQUIRY' AND "inquiry_review_item_id" IS NOT NULL AND "application_review_item_id" IS NULL)),
    CONSTRAINT "provider_deliveries_digest_check" CHECK ("content_digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "provider_deliveries_counts_check" CHECK ("attempts" >= 0 AND "failures" >= 0 AND "failures" <= "attempts"),
    -- The time of delivery and of cancellation exist exactly when the status says so.
    CONSTRAINT "provider_deliveries_delivered_check" CHECK (("status" = 'DELIVERED') = ("delivered_at" IS NOT NULL)),
    CONSTRAINT "provider_deliveries_cancelled_check" CHECK (("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)),
    -- A waiting delivery has its next attempt time; a hold or failure reason exists exactly for HELD and FAILED.
    CONSTRAINT "provider_deliveries_next_check" CHECK ("status" NOT IN ('PENDING', 'HELD') OR "next_attempt_at" IS NOT NULL),
    CONSTRAINT "provider_deliveries_reason_check" CHECK (("status" IN ('HELD', 'FAILED')) = ("hold_reason" IS NOT NULL)),
    CONSTRAINT "provider_deliveries_times_check" CHECK (("delivered_at" IS NULL OR "delivered_at" >= "created_at") AND ("cancelled_at" IS NULL OR "cancelled_at" >= "created_at"))
);

-- CreateTable
CREATE TABLE "provider_delivery_attempts" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "trigger" "DeliveryTrigger" NOT NULL,
    "actor_id" UUID,
    "outcome" "DeliveryAttemptOutcome" NOT NULL,
    "reason" VARCHAR(40),
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "provider_delivery_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "provider_delivery_attempts_number_check" CHECK ("attempt_number" >= 1),
    -- A DOC reviewer's retry names them; an automatic run names nobody.
    CONSTRAINT "provider_delivery_attempts_actor_check" CHECK (("trigger" = 'RETRY_REQUESTED') = ("actor_id" IS NOT NULL)),
    -- A held or failed attempt says why; a delivered one does not.
    CONSTRAINT "provider_delivery_attempts_reason_check" CHECK (("outcome" = 'DELIVERED') = ("reason" IS NULL))
);

-- CreateTable
CREATE TABLE "provider_inbox_items" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "kind" "DeliveryKind" NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "form_version_id" UUID,
    "applicant_name" VARCHAR(200) NOT NULL,
    "content_digest" CHAR(64) NOT NULL,
    "content" JSONB NOT NULL,
    "delivered_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "provider_inbox_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "provider_inbox_items_digest_check" CHECK ("content_digest" ~ '^[0-9a-f]{64}$'),
    -- An application names its exact form version; a question has none.
    CONSTRAINT "provider_inbox_items_form_check" CHECK (("kind" = 'APPLICATION') = ("form_version_id" IS NOT NULL)),
    CONSTRAINT "provider_inbox_items_name_check" CHECK (length(btrim("applicant_name")) >= 1)
);

-- CreateTable
CREATE TABLE "provider_receipt_acknowledgments" (
    "id" UUID NOT NULL,
    "inbox_item_id" UUID NOT NULL,
    "acknowledged_by_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "provider_receipt_acknowledgments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_withdrawals" (
    "id" UUID NOT NULL,
    "kind" "DeliveryKind" NOT NULL,
    "application_review_item_id" UUID,
    "inquiry_review_item_id" UUID,
    "account_id" UUID NOT NULL,
    "stage" "WithdrawalStage" NOT NULL,
    "withdrawn_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "participant_withdrawals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "participant_withdrawals_item_check" CHECK (("kind" = 'APPLICATION' AND "application_review_item_id" IS NOT NULL AND "inquiry_review_item_id" IS NULL) OR ("kind" = 'INQUIRY' AND "inquiry_review_item_id" IS NOT NULL AND "application_review_item_id" IS NULL))
);

-- CreateIndex
CREATE UNIQUE INDEX "provider_deliveries_application_review_item_id_key" ON "provider_deliveries"("application_review_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "provider_deliveries_inquiry_review_item_id_key" ON "provider_deliveries"("inquiry_review_item_id");

-- CreateIndex
CREATE INDEX "provider_deliveries_status_next_attempt_at_idx" ON "provider_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "provider_deliveries_account_id_idx" ON "provider_deliveries"("account_id");

-- CreateIndex
CREATE INDEX "provider_deliveries_program_location_id_status_idx" ON "provider_deliveries"("program_location_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "provider_delivery_attempts_delivery_id_attempt_number_key" ON "provider_delivery_attempts"("delivery_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "provider_inbox_items_delivery_id_key" ON "provider_inbox_items"("delivery_id");

-- CreateIndex
CREATE INDEX "provider_inbox_items_program_location_id_delivered_at_idx" ON "provider_inbox_items"("program_location_id", "delivered_at");

-- CreateIndex
CREATE UNIQUE INDEX "provider_receipt_acknowledgments_inbox_item_id_key" ON "provider_receipt_acknowledgments"("inbox_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "participant_withdrawals_application_review_item_id_key" ON "participant_withdrawals"("application_review_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "participant_withdrawals_inquiry_review_item_id_key" ON "participant_withdrawals"("inquiry_review_item_id");

-- CreateIndex
CREATE INDEX "participant_withdrawals_account_id_idx" ON "participant_withdrawals"("account_id");

-- AddForeignKey
ALTER TABLE "provider_deliveries" ADD CONSTRAINT "provider_deliveries_application_review_item_id_fkey" FOREIGN KEY ("application_review_item_id") REFERENCES "application_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_deliveries" ADD CONSTRAINT "provider_deliveries_inquiry_review_item_id_fkey" FOREIGN KEY ("inquiry_review_item_id") REFERENCES "inquiry_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_deliveries" ADD CONSTRAINT "provider_deliveries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_deliveries" ADD CONSTRAINT "provider_deliveries_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_delivery_attempts" ADD CONSTRAINT "provider_delivery_attempts_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "provider_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_delivery_attempts" ADD CONSTRAINT "provider_delivery_attempts_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_inbox_items" ADD CONSTRAINT "provider_inbox_items_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "provider_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_inbox_items" ADD CONSTRAINT "provider_inbox_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_inbox_items" ADD CONSTRAINT "provider_inbox_items_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_inbox_items" ADD CONSTRAINT "provider_inbox_items_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "application_form_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_receipt_acknowledgments" ADD CONSTRAINT "provider_receipt_acknowledgments_inbox_item_id_fkey" FOREIGN KEY ("inbox_item_id") REFERENCES "provider_inbox_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_receipt_acknowledgments" ADD CONSTRAINT "provider_receipt_acknowledgments_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_receipt_acknowledgments" ADD CONSTRAINT "provider_receipt_acknowledgments_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_withdrawals" ADD CONSTRAINT "participant_withdrawals_application_review_item_id_fkey" FOREIGN KEY ("application_review_item_id") REFERENCES "application_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_withdrawals" ADD CONSTRAINT "participant_withdrawals_inquiry_review_item_id_fkey" FOREIGN KEY ("inquiry_review_item_id") REFERENCES "inquiry_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_withdrawals" ADD CONSTRAINT "participant_withdrawals_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------------------------------
-- A delivery is created PENDING, only for an item DOC review approved for delivery (whose consent was consumed), for that
-- item's participant and program-location and the exact digest the participant consented to, and never for an item the
-- participant withdrew.
CREATE FUNCTION "provider_deliveries_check_insert"() RETURNS trigger AS $$
DECLARE
  item_account uuid;
  item_location uuid;
  item_digest text;
BEGIN
  IF NEW."status" <> 'PENDING' OR NEW."attempts" <> 0 OR NEW."failures" <> 0 THEN
    RAISE EXCEPTION 'provider_deliveries: a delivery starts pending with no attempts';
  END IF;
  IF NEW."kind" = 'APPLICATION' THEN
    SELECT item."account_id", item."program_location_id", consent."content_digest" INTO item_account, item_location, item_digest
    FROM "application_review_items" AS item JOIN "participant_application_consents" AS consent ON consent."id" = item."consent_id"
    WHERE item."id" = NEW."application_review_item_id" AND item."status" = 'APPROVED_FOR_DELIVERY' AND consent."status" = 'CONSUMED';
  ELSE
    SELECT item."account_id", item."program_location_id", consent."content_digest" INTO item_account, item_location, item_digest
    FROM "inquiry_review_items" AS item JOIN "participant_inquiry_consents" AS consent ON consent."id" = item."consent_id"
    WHERE item."id" = NEW."inquiry_review_item_id" AND item."status" = 'APPROVED_FOR_DELIVERY' AND consent."status" = 'CONSUMED';
  END IF;
  IF NOT FOUND OR item_account <> NEW."account_id" OR item_location <> NEW."program_location_id" OR item_digest <> NEW."content_digest" THEN
    RAISE EXCEPTION 'provider_deliveries: a delivery needs an item approved for delivery, for its participant, program-location and consented digest';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "participant_withdrawals" AS withdrawal
    WHERE withdrawal."application_review_item_id" = NEW."application_review_item_id" OR withdrawal."inquiry_review_item_id" = NEW."inquiry_review_item_id"
  ) THEN
    RAISE EXCEPTION 'provider_deliveries: a withdrawn item is never delivered';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_deliveries_check_insert"
  BEFORE INSERT ON "provider_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "provider_deliveries_check_insert"();

-- Never deleted. Who and what a delivery is for never changes. DELIVERED and CANCELLED are final, attempts never go down,
-- and only the transitions in the header are allowed. DELIVERED needs the inbox item written for this delivery at the
-- same time and no withdrawal; CANCELLED needs the participant's recorded withdrawal and never follows delivery.
CREATE FUNCTION "provider_deliveries_guard_update"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'provider_deliveries: a delivery is never deleted';
  END IF;
  IF (NEW."id", NEW."kind", NEW."application_review_item_id", NEW."inquiry_review_item_id", NEW."account_id", NEW."program_location_id", NEW."content_digest", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."kind", OLD."application_review_item_id", OLD."inquiry_review_item_id", OLD."account_id", OLD."program_location_id", OLD."content_digest", OLD."created_at") THEN
    RAISE EXCEPTION 'provider_deliveries: a delivery keeps its item, participant, program-location, digest and creation time';
  END IF;
  IF OLD."status" IN ('DELIVERED', 'CANCELLED') THEN
    RAISE EXCEPTION 'provider_deliveries: a delivered or cancelled delivery never changes';
  END IF;
  IF NEW."attempts" < OLD."attempts" THEN
    RAISE EXCEPTION 'provider_deliveries: attempts never go down';
  END IF;
  IF OLD."status" = 'FAILED' AND NEW."status" NOT IN ('FAILED', 'PENDING', 'CANCELLED') THEN
    RAISE EXCEPTION 'provider_deliveries: a failed delivery is only retried or cancelled';
  END IF;
  IF NEW."status" = 'DELIVERED' THEN
    IF NOT EXISTS (SELECT 1 FROM "provider_inbox_items" AS inbox WHERE inbox."delivery_id" = NEW."id" AND inbox."delivered_at" = NEW."delivered_at") THEN
      RAISE EXCEPTION 'provider_deliveries: a delivery is delivered with its inbox item, at the same time';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "participant_withdrawals" AS withdrawal
      WHERE withdrawal."application_review_item_id" = NEW."application_review_item_id" OR withdrawal."inquiry_review_item_id" = NEW."inquiry_review_item_id"
    ) THEN
      RAISE EXCEPTION 'provider_deliveries: a withdrawn item is never delivered';
    END IF;
  END IF;
  IF NEW."status" = 'CANCELLED' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "participant_withdrawals" AS withdrawal
      WHERE withdrawal."application_review_item_id" = NEW."application_review_item_id" OR withdrawal."inquiry_review_item_id" = NEW."inquiry_review_item_id"
    ) OR EXISTS (SELECT 1 FROM "provider_inbox_items" AS inbox WHERE inbox."delivery_id" = NEW."id") THEN
      RAISE EXCEPTION 'provider_deliveries: only the participant''s withdrawal before delivery cancels a delivery';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_deliveries_guard_update"
  BEFORE UPDATE OR DELETE ON "provider_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "provider_deliveries_guard_update"();

-- ---------------------------------------------------------------------------------------------------------------------
-- Attempts are history: append-only, never any content.
CREATE FUNCTION "provider_delivery_attempts_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'provider_delivery_attempts: delivery attempts are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_delivery_attempts_append_only"
  BEFORE UPDATE OR DELETE ON "provider_delivery_attempts"
  FOR EACH ROW EXECUTE FUNCTION "provider_delivery_attempts_append_only"();

-- A DOC reviewer who asks for a retry is a professional account.
CREATE FUNCTION "provider_delivery_attempts_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NEW."actor_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."actor_id" AND "category" = 'PROFESSIONAL') THEN
    RAISE EXCEPTION 'provider_delivery_attempts: only facility staff ask for a retry';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_delivery_attempts_check_insert"
  BEFORE INSERT ON "provider_delivery_attempts"
  FOR EACH ROW EXECUTE FUNCTION "provider_delivery_attempts_check_insert"();

-- ---------------------------------------------------------------------------------------------------------------------
-- An inbox item is written only by a delivery that is still undelivered and not withdrawn, for that delivery's
-- participant, program-location, kind and consented digest. It never changes afterwards.
CREATE FUNCTION "provider_inbox_items_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "provider_deliveries" AS delivery
    WHERE delivery."id" = NEW."delivery_id" AND delivery."status" IN ('PENDING', 'HELD') AND delivery."kind" = NEW."kind"
      AND delivery."account_id" = NEW."account_id" AND delivery."program_location_id" = NEW."program_location_id"
      AND delivery."content_digest" = NEW."content_digest"
      AND NOT EXISTS (
        SELECT 1 FROM "participant_withdrawals" AS withdrawal
        WHERE withdrawal."application_review_item_id" = delivery."application_review_item_id" OR withdrawal."inquiry_review_item_id" = delivery."inquiry_review_item_id"
      )
  ) THEN
    RAISE EXCEPTION 'provider_inbox_items: an inbox item needs its own undelivered, unwithdrawn delivery with the consented digest';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_inbox_items_check_insert"
  BEFORE INSERT ON "provider_inbox_items"
  FOR EACH ROW EXECUTE FUNCTION "provider_inbox_items_check_insert"();

CREATE FUNCTION "provider_inbox_items_never_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'provider_inbox_items: what the program received never changes';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_inbox_items_never_change"
  BEFORE UPDATE OR DELETE ON "provider_inbox_items"
  FOR EACH ROW EXECUTE FUNCTION "provider_inbox_items_never_change"();

-- ---------------------------------------------------------------------------------------------------------------------
-- An acknowledgment is made by a professional on their own ACTIVE INTAKE_STAFF assignment that covers the item's program
-- (that program, or its whole organization), at or after delivery. Manager and listing editor assignments never qualify.
CREATE FUNCTION "provider_receipt_acknowledgments_check_insert"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "provider_inbox_items" AS inbox
    JOIN "program_locations" AS place ON place."id" = inbox."program_location_id"
    JOIN "programs" AS program ON program."id" = place."program_id"
    JOIN "access_assignments" AS assignment ON assignment."id" = NEW."assignment_id"
    JOIN "accounts" AS person ON person."id" = assignment."account_id"
    WHERE inbox."id" = NEW."inbox_item_id" AND NEW."acknowledged_at" >= inbox."delivered_at"
      AND assignment."account_id" = NEW."acknowledged_by_id" AND person."category" = 'PROFESSIONAL'
      AND assignment."permission_group" = 'INTAKE_STAFF' AND assignment."status" = 'ACTIVE'
      AND ((assignment."scope_type" = 'PROGRAM' AND assignment."program_id" = program."id")
        OR (assignment."scope_type" = 'ORGANIZATION' AND assignment."organization_id" = program."organization_id"))
  ) THEN
    RAISE EXCEPTION 'provider_receipt_acknowledgments: only intake staff with a current intake assignment for the program acknowledge a delivered item';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_receipt_acknowledgments_check_insert"
  BEFORE INSERT ON "provider_receipt_acknowledgments"
  FOR EACH ROW EXECUTE FUNCTION "provider_receipt_acknowledgments_check_insert"();

CREATE FUNCTION "provider_receipt_acknowledgments_never_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'provider_receipt_acknowledgments: an acknowledgment is never changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "provider_receipt_acknowledgments_never_change"
  BEFORE UPDATE OR DELETE ON "provider_receipt_acknowledgments"
  FOR EACH ROW EXECUTE FUNCTION "provider_receipt_acknowledgments_never_change"();

-- ---------------------------------------------------------------------------------------------------------------------
-- A withdrawal is the item's own participant's act, on an item still awaiting review or approved for delivery, and never
-- on one already delivered. Its stage says which. After it, DOC review can no longer decide the item and its delivery
-- (if any) can only be cancelled.
CREATE FUNCTION "participant_withdrawals_check_insert"() RETURNS trigger AS $$
DECLARE
  item_account uuid;
  item_status text;
  delivered boolean;
  item_found boolean;
BEGIN
  IF NEW."kind" = 'APPLICATION' THEN
    SELECT item."account_id", item."status"::text INTO item_account, item_status FROM "application_review_items" AS item WHERE item."id" = NEW."application_review_item_id";
    item_found := FOUND;
    delivered := EXISTS (SELECT 1 FROM "provider_deliveries" AS delivery WHERE delivery."application_review_item_id" = NEW."application_review_item_id" AND delivery."status" = 'DELIVERED');
  ELSE
    SELECT item."account_id", item."status"::text INTO item_account, item_status FROM "inquiry_review_items" AS item WHERE item."id" = NEW."inquiry_review_item_id";
    item_found := FOUND;
    delivered := EXISTS (SELECT 1 FROM "provider_deliveries" AS delivery WHERE delivery."inquiry_review_item_id" = NEW."inquiry_review_item_id" AND delivery."status" = 'DELIVERED');
  END IF;
  IF NOT item_found OR item_account <> NEW."account_id" THEN
    RAISE EXCEPTION 'participant_withdrawals: only the participant withdraws their own item';
  END IF;
  IF delivered OR item_status NOT IN ('AWAITING_REVIEW', 'APPROVED_FOR_DELIVERY') THEN
    RAISE EXCEPTION 'participant_withdrawals: only an item awaiting review or approved and not yet delivered can be withdrawn';
  END IF;
  IF (NEW."stage" = 'BEFORE_REVIEW_DECISION') <> (item_status = 'AWAITING_REVIEW') THEN
    RAISE EXCEPTION 'participant_withdrawals: the stage must match the item''s review status';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_withdrawals_check_insert"
  BEFORE INSERT ON "participant_withdrawals"
  FOR EACH ROW EXECUTE FUNCTION "participant_withdrawals_check_insert"();

CREATE FUNCTION "participant_withdrawals_never_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'participant_withdrawals: a withdrawal is never changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_withdrawals_never_change"
  BEFORE UPDATE OR DELETE ON "participant_withdrawals"
  FOR EACH ROW EXECUTE FUNCTION "participant_withdrawals_never_change"();

-- A review decision is never recorded on an item the participant withdrew.
CREATE FUNCTION "application_review_decisions_not_withdrawn"() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "participant_withdrawals" WHERE "application_review_item_id" = NEW."review_item_id") THEN
    RAISE EXCEPTION 'application_review_decisions: the participant withdrew this application, so it can no longer be decided';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "application_review_decisions_not_withdrawn"
  BEFORE INSERT ON "application_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "application_review_decisions_not_withdrawn"();

CREATE FUNCTION "inquiry_review_decisions_not_withdrawn"() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "participant_withdrawals" WHERE "inquiry_review_item_id" = NEW."review_item_id") THEN
    RAISE EXCEPTION 'inquiry_review_decisions: the participant withdrew this question, so it can no longer be decided';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inquiry_review_decisions_not_withdrawn"
  BEFORE INSERT ON "inquiry_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "inquiry_review_decisions_not_withdrawn"();

-- ---------------------------------------------------------------------------------------------------------------------
-- Backfill: every application and question already approved for delivery gets its one pending delivery, due at once, with
-- the digest its participant consented to. Nothing is delivered here. Each is carried out by the delivery step, which
-- rechecks the program, permissions and the exact version at that moment.
INSERT INTO "provider_deliveries" ("id", "kind", "application_review_item_id", "account_id", "program_location_id", "content_digest", "status", "attempts", "failures", "next_attempt_at", "created_at")
SELECT gen_random_uuid(), 'APPLICATION', item."id", item."account_id", item."program_location_id", consent."content_digest", 'PENDING', 0, 0, decision."decided_at", decision."decided_at"
FROM "application_review_items" AS item
JOIN "participant_application_consents" AS consent ON consent."id" = item."consent_id"
JOIN "application_review_decisions" AS decision ON decision."review_item_id" = item."id"
WHERE item."status" = 'APPROVED_FOR_DELIVERY';

INSERT INTO "provider_deliveries" ("id", "kind", "inquiry_review_item_id", "account_id", "program_location_id", "content_digest", "status", "attempts", "failures", "next_attempt_at", "created_at")
SELECT gen_random_uuid(), 'INQUIRY', item."id", item."account_id", item."program_location_id", consent."content_digest", 'PENDING', 0, 0, decision."decided_at", decision."decided_at"
FROM "inquiry_review_items" AS item
JOIN "participant_inquiry_consents" AS consent ON consent."id" = item."consent_id"
JOIN "inquiry_review_decisions" AS decision ON decision."review_item_id" = item."id"
WHERE item."status" = 'APPROVED_FOR_DELIVERY';
