-- Participant consent and COIII submission of a question into DOC review (PRD sections 6, 12, 13 and 23), step 1 of 2:
-- the two new draft statuses only. PostgreSQL cannot use a newly added enum value in the transaction that adds it, so
-- the index, tables and triggers that refer to these values are in the next migration
-- (20261218120100_inquiry_consent_review_queue). Additive: no existing row changes meaning.
--
-- InquiryDraftStatus.APPROVED: the participant approved this exact text; it is locked until Make changes or queue entry.
-- InquiryDraftStatus.SUBMITTED: an authorized COIII entered the approved text into facility review; it never changes.

ALTER TYPE "InquiryDraftStatus" ADD VALUE 'APPROVED';
ALTER TYPE "InquiryDraftStatus" ADD VALUE 'SUBMITTED';
