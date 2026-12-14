-- DOC review decisions on participant applications already in the facility queue (PRD sections 3, 6, 11, 12 and 13), step
-- 1 of 2: the new enum values only. PostgreSQL cannot use a newly added enum value in the transaction that adds it, so
-- the tables, column and triggers that refer to these values are in the next migration
-- (20261225120100_application_review_decisions). Additive: no existing row changes meaning.
--
-- ApplicationDraftStatus.RETURNED: a DOC reviewer returned the submitted version for correction. The returned row, its
--   consent, its review item and its decision are kept exactly as they were; the participant corrects a NEW draft row.
-- ApplicationReviewStatus.APPROVED_FOR_DELIVERY: a reviewer approved the fixed submitted version for delivery. Delivery
--   itself is a separate later step; nothing is delivered or made provider-visible by this status.
-- ApplicationReviewStatus.RETURNED_FOR_CORRECTION: returned with a reason; the submitted version is kept unchanged, and a
--   corrected application needs the participant's fresh approval.
-- ApplicationReviewStatus.REJECTED: not approved, with a reason.
-- SensitiveRecordType.APPLICATION_REVIEW_ITEM: the sensitive-access log also records a reviewer opening an application.

ALTER TYPE "ApplicationDraftStatus" ADD VALUE 'RETURNED';
ALTER TYPE "ApplicationReviewStatus" ADD VALUE 'APPROVED_FOR_DELIVERY';
ALTER TYPE "ApplicationReviewStatus" ADD VALUE 'RETURNED_FOR_CORRECTION';
ALTER TYPE "ApplicationReviewStatus" ADD VALUE 'REJECTED';
ALTER TYPE "SensitiveRecordType" ADD VALUE 'APPLICATION_REVIEW_ITEM';
