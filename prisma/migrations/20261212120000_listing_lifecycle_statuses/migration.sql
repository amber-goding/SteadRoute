-- Provider listing draft lifecycle (PRD sections 8, 9 and 23), step 1 of 2: the two new enum values only.
-- PostgreSQL cannot use a newly added enum value in the transaction that adds it, so the CHECKs, triggers and table
-- that refer to these values are in the next migration (20261212120100_listing_draft_lifecycle). Additive: no
-- existing row changes meaning.
--
-- ListingStatus.DISCARDED: a draft its editors closed without submitting it. It is not DRAFT or IN_REVIEW, so it
-- releases the one-open-draft slot, and it is never published.
-- ListingSubmissionOutcome.WITHDRAWN: a submission its editors took back from review before any decision.

ALTER TYPE "ListingStatus" ADD VALUE 'DISCARDED';
ALTER TYPE "ListingSubmissionOutcome" ADD VALUE 'WITHDRAWN';
