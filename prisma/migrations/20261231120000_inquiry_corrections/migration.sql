BEGIN;
-- DropIndex
DROP INDEX "participant_inquiry_drafts_one_open";

-- AlterTable
ALTER TABLE "participant_inquiry_drafts" ADD COLUMN     "corrects_id" UUID;

-- CreateIndex
CREATE INDEX "participant_inquiry_drafts_corrects_id_idx" ON "participant_inquiry_drafts"("corrects_id");

-- CreateIndex
CREATE UNIQUE INDEX "participant_inquiry_drafts_one_open" ON "participant_inquiry_drafts"("account_id", "program_location_id") WHERE (status IN ('DRAFT', 'APPROVED'));

-- AddForeignKey
ALTER TABLE "participant_inquiry_drafts" ADD CONSTRAINT "participant_inquiry_drafts_corrects_id_fkey" FOREIGN KEY ("corrects_id") REFERENCES "participant_inquiry_drafts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION inquiry_successor_check() RETURNS trigger AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.corrects_id IS DISTINCT FROM OLD.corrects_id THEN
      RAISE EXCEPTION 'question correction link cannot change';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.corrects_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM inquiry_review_items i
    WHERE i.draft_id=NEW.corrects_id AND i.account_id=NEW.account_id AND i.program_location_id=NEW.program_location_id
      AND i.status='RETURNED_FOR_CORRECTION'
      AND NOT EXISTS (SELECT 1 FROM participant_inquiry_drafts c WHERE c.corrects_id=i.draft_id AND c.status <> 'DISCARDED')
  ) THEN RAISE EXCEPTION 'correction requires a returned question for the same person and recipient'; END IF;
  IF EXISTS (
    SELECT 1 FROM participant_inquiry_drafts d
    LEFT JOIN inquiry_review_items i ON i.draft_id=d.id
    LEFT JOIN participant_withdrawals w ON w.inquiry_review_item_id=i.id
    LEFT JOIN provider_deliveries v ON v.inquiry_review_item_id=i.id
    LEFT JOIN provider_inbox_items p ON p.delivery_id=v.id
    LEFT JOIN delivery_withdrawals dw ON dw.inbox_item_id=p.id
    WHERE d.account_id=NEW.account_id AND d.program_location_id=NEW.program_location_id AND d.status='SUBMITTED'
      AND i.status IS DISTINCT FROM 'RETURNED_FOR_CORRECTION' AND w.inquiry_review_item_id IS NULL AND dw.closed_at IS NULL
  ) THEN RAISE EXCEPTION 'a submitted question is still open for this program'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER inquiry_successor_guard BEFORE INSERT OR UPDATE ON participant_inquiry_drafts
  FOR EACH ROW EXECUTE FUNCTION inquiry_successor_check();
COMMIT;
