// Staged, fictional fixture rows for the populated-database upgrade rehearsal (test/db/migration-upgrade.test.js).
// Each stage is SQL written for the schema as it stood just before the named migration, not for the current schema.
// Every value is fictional. Not a test file: the test:db glob runs only *.test.js.
export const BACKFILL = "20261206120000_capability_delegations";
export const LIFECYCLE = "20261212120000_listing_lifecycle_statuses";

// Fixed fictional IDs (never the seed's 5eed… IDs).
export const id = (n) => `00000a00-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
export const I = {
  agency: id(1), north: id(2), south: id(3),
  admin: id(10), supervisor: id(11), coiii: id(12), editor: id(13), reviewer: id(14),
  p1: id(20), p2: id(21), p3: id(22), p4: id(23),
  pr1: id(30), pr2: id(31), pr3: id(32), pr4: id(33),
  aSupervisor: id(40), aCoiii: id(41), change1: id(42), change2: id(43),
  cap1: id(50), cap2: id(51), cap3: id(52), cap4: id(53),
  e11: id(60), e12: id(61), e13: id(62), e21: id(63), e22: id(64), e31: id(65),
  org: id(70), program: id(71), location: id(72), pl: id(73), v1: id(74), w1: id(75), w2: id(76), w3: id(77),
  reentry: id(80), v2: id(81), edit: id(82), s1: id(83), s2: id(84), check1: id(85), check2: id(86),
};
export const COIII_EMAIL = "coiii.h0@fictional-demo.example";
export const SNAPSHOT_DIGEST = "a".repeat(64);

export const STAGE_ONE = `
  INSERT INTO agencies (id, code, name, is_fictional, updated_at) VALUES ('${I.agency}', 'H0-AGENCY', 'Fictional H0 rehearsal agency', true, now());
  INSERT INTO facilities (id, agency_id, code, name, city, state, is_fictional, updated_at) VALUES
    ('${I.north}', '${I.agency}', 'H0-NORTH', 'Fictional H0 North Unit', 'Flagstaff', 'AZ', true, now()),
    ('${I.south}', '${I.agency}', 'H0-SOUTH', 'Fictional H0 South Unit', 'Tucson', 'AZ', true, now());
  INSERT INTO accounts (id, display_name, category, status, organizational_email, email_verified_at, activated_at, is_fictional, updated_at) VALUES
    ('${I.admin}', 'Fictional H0 Administrator', 'PROFESSIONAL', 'ACTIVE', 'admin.h0@fictional-demo.example', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', true, now()),
    ('${I.supervisor}', 'Fictional H0 Supervisor', 'PROFESSIONAL', 'ACTIVE', 'supervisor.h0@fictional-demo.example', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', true, now()),
    ('${I.coiii}', 'Fictional H0 Officer', 'PROFESSIONAL', 'ACTIVE', '${COIII_EMAIL}', '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z', true, now()),
    ('${I.editor}', 'Fictional H0 Editor', 'PROFESSIONAL', 'ACTIVE', 'editor.h0@fictional-demo.example', '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z', true, now()),
    ('${I.reviewer}', 'Fictional H0 Reviewer', 'PROFESSIONAL', 'ACTIVE', 'reviewer.h0@fictional-demo.example', '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z', true, now());
  INSERT INTO accounts (id, display_name, category, issuing_agency_id, doc_number, is_fictional, updated_at) VALUES
    ('${I.p1}', 'Fictional H0 Participant One', 'PARTICIPANT', '${I.agency}', 'H00001', true, now()),
    ('${I.p2}', 'Fictional H0 Participant Two', 'PARTICIPANT', '${I.agency}', 'H00002', true, now()),
    ('${I.p3}', 'Fictional H0 Participant Three', 'PARTICIPANT', '${I.agency}', 'H00003', true, now()),
    ('${I.p4}', 'Fictional H0 Participant Four', 'PARTICIPANT', '${I.agency}', 'H00004', true, now());
  INSERT INTO participant_profiles (id, account_id, current_facility_id, updated_at) VALUES
    ('${I.pr1}', '${I.p1}', '${I.north}', now()), ('${I.pr2}', '${I.p2}', '${I.north}', now()),
    ('${I.pr3}', '${I.p3}', '${I.south}', now()), ('${I.pr4}', '${I.p4}', '${I.south}', now());
  INSERT INTO access_assignments (id, account_id, permission_group, scope_type, facility_id, status, granted_by_id, granted_at, grant_source, updated_at) VALUES
    ('${I.aSupervisor}', '${I.supervisor}', 'SUPERVISOR', 'FACILITY', '${I.north}', 'ACTIVE', '${I.admin}', '2026-11-01T00:00:00Z', 'ACCOUNT', now()),
    ('${I.aCoiii}', '${I.coiii}', 'COIII', 'FACILITY', '${I.north}', 'ACTIVE', '${I.supervisor}', '2026-11-02T00:00:00Z', 'ACCOUNT', now());
  INSERT INTO access_assignment_changes (id, assignment_id, action, actor_id, actor_permission_group, reason, authority_confirmed, occurred_at) VALUES
    ('${I.change1}', '${I.aCoiii}', 'SUSPENDED', '${I.supervisor}', 'SUPERVISOR', 'Fictional: pending a training check', false, '2026-11-10T16:00:00Z'),
    ('${I.change2}', '${I.aCoiii}', 'RESTORED', '${I.supervisor}', 'SUPERVISOR', 'Fictional: training confirmed', true, '2026-11-11T16:00:00Z');
  INSERT INTO participant_capabilities (id, participant_profile_id, facility_id, inquiries_enabled, applications_enabled, last_changed_by_id, last_changed_at, updated_at) VALUES
    ('${I.cap1}', '${I.pr1}', '${I.north}', false, true, '${I.coiii}', '2026-11-20T16:03:00Z', now()),
    ('${I.cap2}', '${I.pr2}', '${I.north}', true, true, '${I.coiii}', '2026-11-21T09:00:00Z', now()),
    ('${I.cap3}', '${I.pr3}', '${I.south}', true, false, '${I.supervisor}', '2026-11-22T10:00:00Z', now()),
    ('${I.cap4}', '${I.pr4}', '${I.south}', false, false, NULL, NULL, now());
  -- Inserted out of time order on purpose; cap2's two changes share a time and are ordered by id.
  INSERT INTO participant_capability_changes (id, capability_id, inquiries_enabled, applications_enabled, changed_by_id, changed_at, reason) VALUES
    ('${I.e13}', '${I.cap1}', false, true, '${I.coiii}', '2026-11-20T16:03:00Z', 'Fictional: change three'),
    ('${I.e11}', '${I.cap1}', true, false, '${I.coiii}', '2026-11-20T16:01:00Z', 'Fictional: change one'),
    ('${I.e12}', '${I.cap1}', true, true, '${I.coiii}', '2026-11-20T16:02:00Z', 'Fictional: change two'),
    ('${I.e22}', '${I.cap2}', true, true, '${I.coiii}', '2026-11-21T09:00:00Z', 'Fictional: same-time change, later id'),
    ('${I.e21}', '${I.cap2}', false, true, '${I.coiii}', '2026-11-21T09:00:00Z', 'Fictional: same-time change, earlier id'),
    ('${I.e31}', '${I.cap3}', true, false, '${I.supervisor}', '2026-11-22T10:00:00Z', 'Fictional: only change');
  INSERT INTO organizations (id, legal_name, public_name, is_fictional, updated_at) VALUES ('${I.org}', 'Fictional H0 Housing LLC', 'Fictional H0 House', true, now());
  INSERT INTO programs (id, organization_id, name, category, updated_at) VALUES ('${I.program}', '${I.org}', 'Fictional H0 House', 'TRANSITIONAL_HOUSING', now());
  INSERT INTO locations (id, city, state, postal_code, is_fictional, updated_at) VALUES ('${I.location}', 'Kingman', 'AZ', '86401', true, now());
  INSERT INTO program_locations (id, program_id, location_id, updated_at) VALUES ('${I.pl}', '${I.program}', '${I.location}', now());
  INSERT INTO listing_versions (id, program_location_id, version_number, listing_type, status, summary, reviewed_by_id, reviewed_at, published_by_id, published_at, last_valid_confirmation_at, updated_at)
    VALUES ('${I.v1}', '${I.pl}', 1, 'RESEARCH', 'PUBLISHED', 'Fictional rehearsal listing.', '${I.reviewer}', '2026-11-19T17:00:00Z', '${I.reviewer}', '2026-11-19T17:00:00Z', '2026-11-19T17:00:00Z', now());
  INSERT INTO listing_wait_periods (id, listing_version_id, activity, state, days, note, updated_at) VALUES
    ('${I.w1}', '${I.v1}', 'VISITORS', 'CONFIRMED', 7, NULL, now()),
    ('${I.w2}', '${I.v1}', 'PHONE_USE', 'CONDITIONAL', NULL, 'Fictional: after orientation', now()),
    ('${I.w3}', '${I.v1}', 'WORK_START', 'UNKNOWN', NULL, NULL, now());
`;

export const STAGE_TWO = `
  INSERT INTO listing_reentry_facts (id, listing_version_id, acceptance, reviewed_by_id, reviewed_at, support_source_type, support_title, support_dated_at, updated_at)
    VALUES ('${I.reentry}', '${I.v1}', 'ACCEPTS', '${I.reviewer}', '2026-11-19T17:00:00Z', 'PROVIDER_CONFIRMATION', 'Fictional office confirmation', '2026-11-19T17:00:00Z', now());
  INSERT INTO listing_versions (id, program_location_id, version_number, listing_type, status, summary, base_version_id, revision, last_edited_by_id, last_edited_at, updated_at)
    VALUES ('${I.v2}', '${I.pl}', 2, 'RESEARCH', 'DRAFT', 'Fictional rehearsal listing, edited.', '${I.v1}', 1, '${I.editor}', '2026-11-25T16:00:00Z', now());
  INSERT INTO listing_draft_edits (id, listing_version_id, field_key, editor_id, edited_at, revision, updated_at)
    VALUES ('${I.edit}', '${I.v2}', 'summary', '${I.editor}', '2026-11-25T16:00:00Z', 1, now());
  UPDATE listing_versions SET status = 'IN_REVIEW' WHERE id = '${I.v2}';
  INSERT INTO listing_submissions (id, listing_version_id, base_version_id, submitted_revision, submitted_by_id, submitted_at, attestation_confirmed, changed_fields, updated_at)
    VALUES ('${I.s1}', '${I.v2}', '${I.v1}', 1, '${I.editor}', '2026-11-25T17:00:00Z', true, ARRAY['summary'], now());
  UPDATE listing_submissions SET outcome = 'CHANGES_REQUESTED', decided_by_id = '${I.reviewer}', decided_at = '2026-11-26T17:00:00Z',
    decision_reason = 'Fictional: confirm the wording with the office' WHERE id = '${I.s1}';
  UPDATE listing_versions SET status = 'DRAFT', revision = 2, last_edited_at = '2026-11-27T16:00:00Z' WHERE id = '${I.v2}';
  UPDATE listing_versions SET status = 'IN_REVIEW' WHERE id = '${I.v2}';
  INSERT INTO listing_submissions (id, listing_version_id, base_version_id, submitted_revision, submitted_by_id, submitted_at, attestation_confirmed,
      confirms_whole_listing, confirmed_snapshot_digest, changed_fields, updated_at)
    VALUES ('${I.s2}', '${I.v2}', '${I.v1}', 2, '${I.editor}', '2026-11-27T17:00:00Z', true, true, '${SNAPSHOT_DIGEST}', ARRAY['summary', 'recurringCost'], now());
  INSERT INTO listing_review_checks (id, submission_id, check_key, reviewer_id, checked_at, observed) VALUES
    ('${I.check1}', '${I.s2}', 'IDENTITY', '${I.reviewer}', '2026-11-28T17:00:00Z', '{"fictional": true}'),
    ('${I.check2}', '${I.s2}', 'CATEGORY', '${I.reviewer}', '2026-11-28T17:00:00Z', '{"fictional": true}');
`;
export const STAGE_ONE_TABLES = ["agencies", "facilities", "accounts", "participant_profiles", "access_assignments", "access_assignment_changes",
  "participant_capabilities", "participant_capability_changes", "organizations", "programs", "locations", "program_locations", "listing_versions", "listing_wait_periods"];
export const STAGE_TWO_TABLES = ["listing_reentry_facts", "listing_versions", "listing_draft_edits", "listing_submissions", "listing_review_checks"];
