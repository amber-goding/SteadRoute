-- CreateTable
CREATE TABLE "provider_replies" (
    "id" UUID NOT NULL,
    "inbox_item_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "category" VARCHAR(24) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "sender_assignment_id" UUID NOT NULL,
    "queued_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "outcome" VARCHAR(16),
    "reason" VARCHAR(500),
    "reviewer_assignment_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),

    CONSTRAINT "provider_replies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_reply_opens" (
    "id" UUID NOT NULL,
    "reply_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "provider_reply_opens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "provider_replies_outcome_due_at_idx" ON "provider_replies"("outcome", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "provider_replies_inbox_item_id_sequence_key" ON "provider_replies"("inbox_item_id", "sequence");

-- CreateIndex
CREATE INDEX "provider_reply_opens_reply_id_assignment_id_idx" ON "provider_reply_opens"("reply_id", "assignment_id");

-- AddForeignKey
ALTER TABLE "provider_replies" ADD CONSTRAINT "provider_replies_inbox_item_id_fkey" FOREIGN KEY ("inbox_item_id") REFERENCES "provider_inbox_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_replies" ADD CONSTRAINT "provider_replies_sender_assignment_id_fkey" FOREIGN KEY ("sender_assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_replies" ADD CONSTRAINT "provider_replies_reviewer_assignment_id_fkey" FOREIGN KEY ("reviewer_assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_reply_opens" ADD CONSTRAINT "provider_reply_opens_reply_id_fkey" FOREIGN KEY ("reply_id") REFERENCES "provider_replies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_reply_opens" ADD CONSTRAINT "provider_reply_opens_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each revision has one independent review clock and can be decided only once.
ALTER TABLE provider_replies ADD CONSTRAINT reply_valid CHECK (
  sequence > 0 AND due_at > queued_at AND body ~ '[^[:space:]]'
  AND category IN ('Reply','Information requested','Under consideration','Waitlisted','Declined')
  AND ((outcome IS NULL AND reason IS NULL AND reviewer_assignment_id IS NULL AND decided_at IS NULL AND delivered_at IS NULL)
    OR (outcome IS NOT NULL AND outcome IN ('Approved','Returned','Rejected')
      AND reviewer_assignment_id IS NOT NULL AND reason IS NOT NULL AND reason ~ '[^[:space:]]'
      AND decided_at IS NOT NULL AND decided_at >= queued_at
      AND CASE WHEN outcome = 'Approved' THEN delivered_at IS NOT NULL AND delivered_at >= decided_at ELSE delivered_at IS NULL END))
);

CREATE FUNCTION check_provider_reply() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM provider_inbox_items i JOIN provider_receipt_acknowledgments a ON a.inbox_item_id=i.id
      JOIN access_assignments g ON g.id=NEW.sender_assignment_id
      WHERE i.id=NEW.inbox_item_id AND a.acknowledged_at <= NEW.queued_at AND g.permission_group='INTAKE_STAFF'
        AND (i.kind='APPLICATION' OR NEW.category='Reply')
    ) THEN RAISE EXCEPTION 'Reply requires acknowledged intake item'; END IF;
  ELSIF OLD.outcome IS NOT NULL OR NEW.outcome IS NULL OR
    ROW(OLD.id,OLD.inbox_item_id,OLD.sequence,OLD.body,OLD.category,OLD.sender_assignment_id,OLD.queued_at,OLD.due_at)
    IS DISTINCT FROM ROW(NEW.id,NEW.inbox_item_id,NEW.sequence,NEW.body,NEW.category,NEW.sender_assignment_id,NEW.queued_at,NEW.due_at)
    OR NOT EXISTS (SELECT 1 FROM provider_reply_opens WHERE reply_id=OLD.id AND assignment_id=NEW.reviewer_assignment_id AND opened_at<=NEW.decided_at)
    THEN RAISE EXCEPTION 'Reply needs a single reviewed decision on unchanged content';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER provider_reply_guard BEFORE INSERT OR UPDATE ON provider_replies
FOR EACH ROW EXECUTE FUNCTION check_provider_reply();
