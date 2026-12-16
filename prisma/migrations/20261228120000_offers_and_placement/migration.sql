-- AlterTable
ALTER TABLE "provider_replies" ADD COLUMN     "arrival" VARCHAR(500),
ADD COLUMN     "conditions" VARCHAR(500),
ADD COLUMN     "deadline" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "offer_responses" (
    "id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "question" VARCHAR(1000),
    "responded_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "reviewer_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "outcome" VARCHAR(16),
    "reason" VARCHAR(500),
    "delivered_at" TIMESTAMPTZ(3),

    CONSTRAINT "offer_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_response_opens" (
    "id" UUID NOT NULL,
    "response_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "offer_response_opens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "placement_events" (
    "id" UUID NOT NULL,
    "response_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,
    "authorization" VARCHAR(500) NOT NULL,
    "transport" VARCHAR(16) NOT NULL,
    "arrangements" VARCHAR(500) NOT NULL,
    "cost" VARCHAR(120) NOT NULL,
    "arrival" VARCHAR(300) NOT NULL,
    "revision" INTEGER NOT NULL,

    CONSTRAINT "placement_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offer_responses_offer_id_responded_at_idx" ON "offer_responses"("offer_id", "responded_at");

-- CreateIndex
CREATE INDEX "offer_responses_outcome_due_at_idx" ON "offer_responses"("outcome", "due_at");

-- CreateIndex
CREATE INDEX "offer_response_opens_response_id_assignment_id_idx" ON "offer_response_opens"("response_id", "assignment_id");

-- CreateIndex
CREATE UNIQUE INDEX "placement_events_response_id_revision_key" ON "placement_events"("response_id", "revision");

-- AddForeignKey
ALTER TABLE "offer_responses" ADD CONSTRAINT "offer_responses_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "provider_replies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_responses" ADD CONSTRAINT "offer_responses_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_response_opens" ADD CONSTRAINT "offer_response_opens_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "offer_responses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_response_opens" ADD CONSTRAINT "offer_response_opens_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "placement_events" ADD CONSTRAINT "placement_events_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "offer_responses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "placement_events" ADD CONSTRAINT "placement_events_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE provider_replies DROP CONSTRAINT reply_valid;
ALTER TABLE provider_replies ADD CONSTRAINT reply_valid CHECK (
  sequence > 0 AND due_at > queued_at AND body ~ '[^[:space:]]'
  AND category IN ('Reply','Information requested','Under consideration','Waitlisted','Declined','Offer','Offer withdrawn')
  AND ((outcome IS NULL AND reason IS NULL AND reviewer_assignment_id IS NULL AND decided_at IS NULL AND delivered_at IS NULL)
    OR (outcome IS NOT NULL AND outcome IN ('Approved','Returned','Rejected')
      AND reviewer_assignment_id IS NOT NULL AND reason IS NOT NULL AND reason ~ '[^[:space:]]'
      AND decided_at IS NOT NULL AND decided_at >= queued_at
      AND CASE WHEN outcome = 'Approved' THEN delivered_at IS NOT NULL AND delivered_at >= decided_at ELSE delivered_at IS NULL END))
);


ALTER TABLE provider_replies ADD CONSTRAINT offer_details CHECK (
  CASE WHEN category = 'Offer' THEN conditions IS NOT NULL AND conditions ~ '[^[:space:]]'
    AND arrival IS NOT NULL AND arrival ~ '[^[:space:]]' AND (deadline IS NULL OR deadline > queued_at)
  ELSE conditions IS NULL AND arrival IS NULL AND deadline IS NULL END);
CREATE FUNCTION fixed_offer_fields() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(OLD.conditions, OLD.arrival, OLD.deadline) IS DISTINCT FROM ROW(NEW.conditions, NEW.arrival, NEW.deadline)
 THEN RAISE EXCEPTION 'Offer terms require a new version'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixed_offer BEFORE UPDATE ON provider_replies FOR EACH ROW EXECUTE FUNCTION fixed_offer_fields();

ALTER TABLE offer_responses ADD CONSTRAINT offer_response_fields CHECK (
  kind IN ('Proceed','Decline','Question') AND due_at > responded_at
  AND CASE WHEN kind='Question' THEN question IS NOT NULL AND question ~ '[^[:space:]]' ELSE question IS NULL END
  AND CASE WHEN outcome IS NULL THEN reviewer_id IS NULL AND reason IS NULL AND decided_at IS NULL AND delivered_at IS NULL
    ELSE outcome IN ('Approved','Rejected','Returned') AND reviewer_id IS NOT NULL AND reason IS NOT NULL
      AND reason ~ '[^[:space:]]' AND decided_at IS NOT NULL AND decided_at>=responded_at
      AND CASE WHEN outcome='Approved' THEN delivered_at IS NOT NULL AND delivered_at>=decided_at ELSE delivered_at IS NULL END END);
CREATE FUNCTION guard_offer_response() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.outcome IS NOT NULL OR NOT EXISTS (SELECT 1 FROM provider_replies
     WHERE id=NEW.offer_id AND category='Offer' AND delivered_at<=NEW.responded_at
       AND (NEW.kind<>'Proceed' OR deadline IS NULL OR deadline>NEW.responded_at))
   THEN RAISE EXCEPTION 'A delivered offer is required'; END IF;
 ELSIF OLD.outcome IS NOT NULL OR NEW.outcome IS NULL OR
    ROW(OLD.id,OLD.offer_id,OLD.kind,OLD.question,OLD.responded_at,OLD.due_at) IS DISTINCT FROM
    ROW(NEW.id,NEW.offer_id,NEW.kind,NEW.question,NEW.responded_at,NEW.due_at)
    OR NOT EXISTS (SELECT 1 FROM offer_response_opens WHERE response_id=OLD.id AND assignment_id=NEW.reviewer_id AND opened_at<=NEW.decided_at)
 THEN RAISE EXCEPTION 'A fixed response needs one recorded review'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixed_response BEFORE INSERT OR UPDATE ON offer_responses FOR EACH ROW EXECUTE FUNCTION guard_offer_response();
ALTER TABLE placement_events ADD CONSTRAINT placement_fields CHECK (revision>0 AND transport IN ('Pending','Arranged','Completed')
  AND "authorization" ~ '[^[:space:]]' AND arrangements ~ '[^[:space:]]' AND cost ~ '[^[:space:]]' AND arrival ~ '[^[:space:]]');
CREATE FUNCTION guard_placement_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' OR NOT EXISTS (SELECT 1 FROM offer_responses
   WHERE id=NEW.response_id AND kind='Proceed' AND outcome='Approved' AND delivered_at<=NEW.recorded_at)
 THEN RAISE EXCEPTION 'Placement requires delivered Proceed and a new event'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER placement_append BEFORE INSERT OR UPDATE ON placement_events FOR EACH ROW EXECUTE FUNCTION guard_placement_event();
-- CreateTable
CREATE TABLE "offer_reminders" (
    "offer_id" UUID NOT NULL,
    "hours" INTEGER NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "posted_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "offer_reminders_pkey" PRIMARY KEY ("offer_id","hours")
);

-- AddForeignKey
ALTER TABLE "offer_reminders" ADD CONSTRAINT "offer_reminders_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "provider_replies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE offer_reminders ADD CONSTRAINT reminder_window CHECK (hours IN (0,24,48) AND posted_at>=due_at);
