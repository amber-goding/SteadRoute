-- Participant application consent and COIII submission into DOC review (PRD sections 6, 11, 12, 13 and 23), step 1 of
-- 2: the two new draft statuses only. PostgreSQL cannot use a newly added enum value in the transaction that adds it,
-- so the index, tables and triggers that refer to these values are in the next migration
-- (20261224120100_application_consent_review_queue). Additive: no existing row changes meaning.
--
-- ApplicationDraftStatus.APPROVED: the participant approved this exact version; it is locked until Make changes or
-- queue entry.
-- ApplicationDraftStatus.SUBMITTED: an authorized COIII entered the approved version into facility review; it never
-- changes.

ALTER TYPE "ApplicationDraftStatus" ADD VALUE 'APPROVED';
ALTER TYPE "ApplicationDraftStatus" ADD VALUE 'SUBMITTED';
