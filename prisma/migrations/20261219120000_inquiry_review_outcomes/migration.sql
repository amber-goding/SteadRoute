-- DOC review decisions for participant questions already in the facility queue (PRD sections 6, 12 and 13), step 1
-- of 2: the three decided review statuses only. PostgreSQL cannot use a newly added enum value in the transaction that
-- adds it, so the tables and triggers that refer to these values are in the next migration
-- (20261219120100_inquiry_review_decisions). Additive: no existing row changes meaning.
--
-- InquiryReviewStatus.APPROVED_FOR_DELIVERY: a reviewer approved the fixed submitted version for delivery. Delivery
--   itself is a separate later step; nothing is delivered or made provider-visible by this status.
-- InquiryReviewStatus.RETURNED_FOR_CORRECTION: returned with a reason; the submitted version is kept unchanged, and a
--   corrected question needs the participant's fresh approval.
-- InquiryReviewStatus.REJECTED: not approved, with a reason.

ALTER TYPE "InquiryReviewStatus" ADD VALUE 'APPROVED_FOR_DELIVERY';
ALTER TYPE "InquiryReviewStatus" ADD VALUE 'RETURNED_FOR_CORRECTION';
ALTER TYPE "InquiryReviewStatus" ADD VALUE 'REJECTED';
