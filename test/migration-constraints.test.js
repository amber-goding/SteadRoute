// Database rule regression on the PGlite engine (PostgreSQL compiled to
// WebAssembly, in-process). Applies the committed migration SQL to a fresh
// in-memory database and checks that each integrity rule accepts or rejects
// as designed. This is not a substitute for a real PostgreSQL server or
// Neon; `npm run test:db` covers Prisma against a real database.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PROJECT_ROOT } from "../src/config.js";

const id = (suffix) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const A1 = id("a1"), A2 = id("a2"), F1 = id("f1"), S1 = id("51"), S2 = id("52"), P1 = id("91"), O1 = id("01"), G1 = id("61"), L1 = id("11"), Q1 = id("c1");

const BASE = `
INSERT INTO agencies (id, code, name, is_fictional, updated_at) VALUES ('${A1}','T1','Test agency',true,now()), ('${A2}','T2','Other agency',true,now());
INSERT INTO facilities (id, agency_id, code, name, city, state, is_fictional, updated_at) VALUES ('${F1}','${A1}','F1','Test facility','Flagstaff','AZ',true,now());
INSERT INTO accounts (id, display_name, category, organizational_email, is_fictional, updated_at) VALUES
  ('${S1}','Staff one','PROFESSIONAL','staff1@fictional-demo.example',true,now()),
  ('${S2}','Staff two','PROFESSIONAL','staff2@fictional-demo.example',true,now());
INSERT INTO accounts (id, display_name, category, issuing_agency_id, doc_number, is_fictional, updated_at) VALUES ('${P1}','Participant','PARTICIPANT','${A1}','00123',true,now());
INSERT INTO organizations (id, legal_name, is_fictional, updated_at) VALUES ('${O1}','Org',true,now());
INSERT INTO programs (id, organization_id, name, category, updated_at) VALUES ('${G1}','${O1}','Program','TRANSITIONAL_HOUSING',now());
INSERT INTO locations (id, city, state, is_fictional, updated_at) VALUES ('${L1}','Bullhead City','AZ',true,now());
INSERT INTO program_locations (id, program_id, location_id, updated_at) VALUES ('${Q1}','${G1}','${L1}',now());
`;

// A recorded participant capability change on the capability row from capability().
const CAP_COLS = "inquiries_enabled, applications_enabled, previous_inquiries_enabled, previous_applications_enabled, revision";
const capChange = (cols, vals) =>
  `INSERT INTO participant_capability_changes (id, capability_id, changed_by_id, changed_at, reason, ${cols}) VALUES (gen_random_uuid(), '${id("d2")}', '${S2}', now(), 'Fictional: change', ${vals})`;
// A capability-management delegation on a COIII (or other) assignment, and a second facility for mismatches.
const delegatable = (group = "COIII", scope = "FACILITY", facility = F1) =>
  `INSERT INTO access_assignments (id, updated_at, account_id, permission_group, scope_type, facility_id, status, granted_at, grant_source, granted_by_id) VALUES ('${id("c9")}', now(), '${S1}', '${group}', '${scope}', ${facility ? `'${facility}'` : "NULL"}, 'ACTIVE', now(), 'ACCOUNT', '${S2}')`;
const delegation = ({ cols = "", vals = "", assignment = delegatable(), facility = F1, delegate = S1, by = S2, reason = "Fictional: delegated" } = {}) =>
  `${assignment}; INSERT INTO capability_delegations (id, assignment_id, facility_id, account_id, delegated_by_id, delegated_at, delegation_reason${cols}) VALUES (gen_random_uuid(), '${id("c9")}', '${facility}', '${delegate}', '${by}', now(), '${reason}'${vals})`;
const otherFacility = `INSERT INTO facilities (id, agency_id, code, name, city, state, is_fictional, updated_at) VALUES ('${id("f2")}','${A1}','F2','Other facility','Prescott','AZ',true,now())`;
const revoke = (set) => `UPDATE capability_delegations SET ${set}`;
const acct = (cols, vals) => `INSERT INTO accounts (id, display_name, is_fictional, updated_at, ${cols}) VALUES (gen_random_uuid(), 'X', true, now(), ${vals})`;
const assign = (cols, vals) => `INSERT INTO access_assignments (id, updated_at, ${cols}) VALUES (gen_random_uuid(), now(), ${vals})`;
const granted = (extraCols = "", extraVals = "") =>
  assign(`account_id, permission_group, scope_type, facility_id, granted_at, grant_source, granted_by_id${extraCols}`, `'${S1}','COIII','FACILITY','${F1}', now(), 'ACCOUNT', '${S2}'${extraVals}`);
const setupAdmin = (account, extraCols = "", extraVals = "") =>
  assign(`account_id, permission_group, scope_type, status, granted_at, grant_source${extraCols}`, `'${account}','ADMINISTRATOR','PLATFORM','ACTIVE', now(), 'SETUP_COMMAND'${extraVals}`);
const listing = (cols, vals) => `INSERT INTO listing_versions (id, program_location_id, listing_type, updated_at, ${cols}) VALUES (gen_random_uuid(), '${Q1}', 'RESEARCH', now(), ${vals})`;
const published = (n, status) => listing("version_number, status, reviewed_by_id, reviewed_at, published_by_id, published_at, last_valid_confirmation_at", `${n}, '${status}', '${S1}', now(), '${S1}', now(), now()`);
// A listing draft: a DRAFT version started from a published base (version 1), and an edit record on it.
const draftBase = `${published(1, "PUBLISHED").replace("gen_random_uuid()", `'${id("b0")}'`)}`;
const draft = (cols = "", vals = "", n = 2) => `${draftBase}; ${listing(`version_number, status, base_version_id${cols}`, `${n}, 'DRAFT', '${id("b0")}'${vals}`)}`;
const draftEdit = (fieldKey = "summary", extra = "") =>
  `${draft().replace("gen_random_uuid()", `'${id("d0")}'`)}; INSERT INTO listing_draft_edits (id, listing_version_id, field_key, editor_id, edited_at, revision, updated_at) VALUES (gen_random_uuid(), '${id("d0")}', '${fieldKey}', '${S1}', now(), 1, now())${extra}`;
// Publication review: a version IN_REVIEW (id d1, revision 1, based on the published version b0), a submission (id 5b)
// for it, and review checks and decisions on that submission.
const reviewing = id("d1"), submissionId = id("5b");
const inReview = `${draftBase}; ${listing("version_number, status, base_version_id, revision", `2, 'IN_REVIEW', '${id("b0")}', 1`).replace("gen_random_uuid()", `'${reviewing}'`)}`;
// whole: SQL for the confirms_whole_listing and confirmed_snapshot_digest values, e.g. "true, '<64 hex>'".
const submissionRow = ({ base = id("b0"), revision = 1, fields = "ARRAY['summary']", attest = "true", by = S1, sid = submissionId, whole = "false, NULL" } = {}) =>
  `INSERT INTO listing_submissions (id, listing_version_id, base_version_id, submitted_revision, submitted_by_id, submitted_at, attestation_confirmed, changed_fields, confirms_whole_listing, confirmed_snapshot_digest, updated_at) VALUES ('${sid}', '${reviewing}', '${base}', ${revision}, '${by}', now(), ${attest}, ${fields}, ${whole}, now())`;
const submission = (options) => `${inReview}; ${submissionRow(options)}`;
const decide = (set) => `UPDATE listing_submissions SET ${set} WHERE id = '${submissionId}'`;
const returned = `outcome = 'CHANGES_REQUESTED', decided_by_id = '${S2}', decided_at = now(), decision_reason = 'Fictional: please confirm the amount'`;
const publishing = (basis = "CARRIED_FORWARD", by = S2) => `outcome = 'PUBLISHED', decided_by_id = '${by}', decided_at = now(), applied_confirmation_at = now(), confirmation_basis = '${basis}'`;
const reviewCheck = (key, who = S2) => `INSERT INTO listing_review_checks (id, submission_id, check_key, reviewer_id, checked_at, observed) VALUES (gen_random_uuid(), '${submissionId}', '${key}', '${who}', now(), '{}')`;
// The typed reentry acceptance of the version in review (id d1): by default accepted, with an attributable support.
const reentryRow = ({ acceptance = "ACCEPTS", conditions = "NULL", by = `'${S2}'`, at = "now()", type = "'PROVIDER_CONFIRMATION'", title = "'Fictional confirmation letter'", url = "NULL", dated = "now()", version = reviewing } = {}) =>
  `INSERT INTO listing_reentry_facts (id, listing_version_id, acceptance, conditions, reviewed_by_id, reviewed_at, support_source_type, support_title, support_url, support_dated_at, updated_at) VALUES (gen_random_uuid(), '${version}', '${acceptance}', ${conditions}, ${by}, ${at}, ${type}, ${title}, ${url}, ${dated}, now())`;
const noReentry = { by: "NULL", at: "NULL", type: "NULL", title: "NULL", dated: "NULL" };
const reentering = (options) => `${inReview}; ${reentryRow(options)}`;
// A reentry acceptance proposal on the draft d1 (an editor's proposed value, with no reviewer columns), and what a
// submission of it needs: the draft d1 first as a DRAFT, then in review with a submission that names the proposal.
const proposalId = id("ba1");
const proposalRow = ({ version = reviewing, acceptance = "ACCEPTS", conditions = "NULL", type = "'PROVIDER_CONFIRMATION'", title = "'Fictional confirmation letter'", url = "NULL", dated = "now()", by = S1, withdrawn = "NULL", revision = 1, pid = proposalId } = {}) =>
  `INSERT INTO listing_reentry_proposals (id, listing_version_id, acceptance, conditions, support_source_type, support_title, support_url, support_dated_at, proposed_by_id, proposed_at, revision, withdrawn_at, updated_at) VALUES ('${pid}', '${version}', '${acceptance}', ${conditions}, ${type}, ${title}, ${url}, ${dated}, '${by}', now(), ${revision}, ${withdrawn}, now())`;
const noProposalSupport = { type: "NULL", title: "NULL", dated: "NULL" };
const proposing = (options) => `${draft().replace("gen_random_uuid()", `'${reviewing}'`)}; ${proposalRow(options)}`;
const withdrawProposal = `UPDATE listing_reentry_proposals SET withdrawn_at = now() WHERE id = '${proposalId}'`;
const toReview = `UPDATE listing_versions SET status = 'IN_REVIEW' WHERE id = '${reviewing}'`;
const PROPOSED = "ARRAY['reentryAcceptance']";
const proposed = (options, fields = PROPOSED) => `${proposing(options)}; ${toReview}; ${submissionRow({ fields })}`;
// A waiting-period proposal (one activity of the draft d1: an editor's proposed value, with no reviewer columns), and the
// confirmed listing_wait_periods row a publication of it writes on that version.
const waitProposalId = id("bb1");
const waitProposalRow = ({ version = reviewing, activity = "VISITORS", state = "CONFIRMED", days = "3", note = "NULL", type = "'PROVIDER_CONFIRMATION'", title = "'Fictional office letter'", url = "NULL", dated = "now()", by = S1, withdrawn = "NULL", revision = 1, pid = waitProposalId } = {}) =>
  `INSERT INTO listing_wait_proposals (id, listing_version_id, activity, state, days, note, support_source_type, support_title, support_url, support_dated_at, proposed_by_id, proposed_at, revision, withdrawn_at, updated_at) VALUES ('${pid}', '${version}', '${activity}', '${state}', ${days}, ${note}, ${type}, ${title}, ${url}, ${dated}, '${by}', now(), ${revision}, ${withdrawn}, now())`;
const noWaitSupport = { type: "NULL", title: "NULL", dated: "NULL" };
const waiting = (options) => `${draft().replace("gen_random_uuid()", `'${reviewing}'`)}; ${waitProposalRow(options)}`;
const withdrawWait = `UPDATE listing_wait_proposals SET withdrawn_at = now() WHERE id = '${waitProposalId}'`;
const WAIT_PROPOSED = "ARRAY['waitVisitors']";
const proposedWait = (options, fields = WAIT_PROPOSED) => `${waiting(options)}; ${toReview}; ${submissionRow({ fields })}`;
// The confirmed row of a version, as a publication writes it: the deciding reviewer, the decision time and the support.
const confirmedRow = ({ version = reviewing, activity = "VISITORS", state = "CONFIRMED", days = "3", note = "NULL", by = `'${S2}'`, at = "now()", type = "'PROVIDER_CONFIRMATION'", title = "'Fictional office letter'", url = "NULL", dated = "now()", wid = id("da9") } = {}) =>
  `INSERT INTO listing_wait_periods (id, listing_version_id, activity, state, days, note, reviewed_by_id, reviewed_at, support_source_type, support_title, support_url, support_dated_at, updated_at) VALUES ('${wid}', '${version}', '${activity}', '${state}', ${days}, ${note}, ${by}, ${at}, ${type}, ${title}, ${url}, ${dated}, now())`;
const noConfirmedSupport = { type: "NULL", title: "NULL", dated: "NULL" };
// A confirmed wait that a reviewer confirmed, on its own listing version (like wait()).
const confirming = (options) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; ${confirmedRow({ version: factVersion, ...options })}`;
const GUARD_NAMES = "error without constraint: a listing submission names a waiting-period proposal exactly when its draft has one for that activity";
const GUARD_OWN = "error without constraint: nobody decides a listing submission containing a waiting-period value they proposed";
const GUARD_EXACT = "error without constraint: a waiting-period proposal is published only when the deciding reviewer has confirmed that exact value";
const GUARD_REENTRY = "error without constraint: a listing submission is published only when reentry acceptance is recorded as accepted";
const WHOLE = `true, '${"a".repeat(64)}'`;
// Draft lifecycle: a lifecycle event for the version d1 (a discard of a DRAFT, or a withdrawal of the pending submission
// 5b), and the state changes each one permits. The event is always written BEFORE the state it records changes.
const lifecycleEvent = ({ version = reviewing, submission = "NULL", action = "DISCARDED", actor = S1, group = "LISTING_EDITOR", revision = 1, reason = "'Fictional: not needed'", confirmed = "true" } = {}) =>
  `INSERT INTO listing_lifecycle_events (id, listing_version_id, submission_id, action, actor_id, actor_permission_group, occurred_at, revision, reason, confirmed) VALUES (gen_random_uuid(), '${version}', ${submission}, '${action}', '${actor}', '${group}', now(), ${revision}, ${reason}, ${confirmed})`;
const withdrawalEvent = (options) => lifecycleEvent({ action: "WITHDRAWN", submission: `'${submissionId}'`, ...options });
const draftD1 = draft().replace("gen_random_uuid()", `'${reviewing}'`);
const returnToDraft = `UPDATE listing_versions SET status = 'DRAFT', revision = 2 WHERE id = '${reviewing}'`;
const markWithdrawn = `UPDATE listing_submissions SET outcome = 'WITHDRAWN' WHERE id = '${submissionId}'`;
const withdrawn = `${withdrawalEvent()}; ${returnToDraft}; ${markWithdrawn}`;
const discard = `UPDATE listing_versions SET status = 'DISCARDED' WHERE id = '${reviewing}'`;
// A first listing in review (id d1, no base version, revision 1), its submission (no base, with the whole-listing
// confirmation by default) and its decisions. A first listing's clock starts at its submission, from the provider's
// confirmation.
const FIRST_EVER = "error without constraint: a first-listing draft is allowed only for a program-location that has never been published";
const FIRST_RECORDER = "error without constraint: nobody decides a first listing for a program or location they recorded";
const firstInReview = listing("version_number, status, revision", "1, 'IN_REVIEW', 1").replace("gen_random_uuid()", `'${reviewing}'`);
const firstSubmissionRow = ({ whole = WHOLE, by = S1 } = {}) =>
  `INSERT INTO listing_submissions (id, listing_version_id, base_version_id, submitted_revision, submitted_by_id, submitted_at, attestation_confirmed, changed_fields, confirms_whole_listing, confirmed_snapshot_digest, updated_at) VALUES ('${submissionId}', '${reviewing}', NULL, 1, '${by}', now(), true, ARRAY['summary'], ${whole}, now())`;
const firstSubmission = (options) => `${firstInReview}; ${firstSubmissionRow(options)}`;
const decideFirst = (set) => `UPDATE listing_submissions SET ${set} WHERE id = '${submissionId}'`;
const firstPublishing = ({ basis = "PROVIDER_ATTESTATION", at = "submitted_at", by = S2 } = {}) =>
  `outcome = 'PUBLISHED', decided_by_id = '${by}', decided_at = now(), applied_confirmation_at = ${at}, confirmation_basis = '${basis}'`;
const firstReturned = `outcome = 'CHANGES_REQUESTED', decided_by_id = '${S2}', decided_at = now(), decision_reason = 'Fictional: please add a source'`;
// A draft d1 with an edit record for one field group by `who`, as the draft service writes it while the draft is editable.
const editRow = (who, fieldKey) => `INSERT INTO listing_draft_edits (id, listing_version_id, field_key, editor_id, edited_at, revision, updated_at) VALUES (gen_random_uuid(), '${reviewing}', '${fieldKey}', '${who}', now(), 1, now())`;
const editedBy = (who, fieldKey = "summary") => `${draft().replace("gen_random_uuid()", `'${reviewing}'`)}; ${editRow(who, fieldKey)}`;
const firstDraftEditedBy = (who) => `${listing("version_number, status", "1, 'DRAFT'").replace("gen_random_uuid()", `'${reviewing}'`)}; ${editRow(who, "summary")}`;
const ENTERED = "error without constraint: nobody decides a listing submission containing a value they entered";
const LOCKED_EDITS = "error without constraint: listing_draft_edits change only while their listing version is a DRAFT";
const REQUIRED =["IDENTITY", "ARIZONA_LOCATION", "CATEGORY", "REENTRY_ACCEPTANCE", "CONTACT_OR_SOURCE", "CHANGES_AND_EVIDENCE"];
const allChecks = (keys = REQUIRED) => keys.map((key) => reviewCheck(key)).join("; ");
const evidence = (cols, vals) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${id("e0")}', '${Q1}', 'RESEARCH', 1, now()); INSERT INTO source_evidence (id, listing_version_id, field_key, updated_at, ${cols}) VALUES (gen_random_uuid(), '${id("e0")}', 'summary', now(), ${vals})`;
// A fact row (fact_key, state, statement) on its own draft listing version.
const factVersion = id("e1");
const fact = (vals, factId = id("fa1")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_facts (id, listing_version_id, fact_key, state, statement, updated_at) VALUES ('${factId}', '${factVersion}', ${vals}, now())`;
// A typed wait row (activity, state, days, note) on its own draft listing version.
// A typed family fact row on its own draft listing version.
const family = (vals, factId = id("ca1")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_family_facts (id, listing_version_id, topic, state, max_count, min_age_years, max_age_years, note, updated_at) VALUES ('${factId}', '${factVersion}', ${vals}, now())`;
// A typed employment fact row (topic, state, note) on its own draft listing version.
const employment = (vals, factId = id("cb1")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_employment_facts (id, listing_version_id, topic, state, note, updated_at) VALUES ('${factId}', '${factVersion}', ${vals}, now())`;
// A typed transportation fact row (topic, state, charge_state, charge_cents, charge_basis, destinations, note) on its own draft listing version.
const transport = (vals, factId = id("cd1")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_transport_facts (id, listing_version_id, topic, state, charge_state, charge_cents, charge_basis, destinations, note, updated_at) VALUES ('${factId}', '${factVersion}', ${vals}, now())`;
// A typed accessibility fact row (topic, state, scope, note) on its own draft listing version.
const access = (vals, factId = id("cf1")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_accessibility_facts (id, listing_version_id, topic, state, scope, note, updated_at) VALUES ('${factId}', '${factVersion}', ${vals}, now())`;
// A typed financial assistance fact row (topic, state, documentation, note) on its own draft listing version.
const aid = (vals, factId = id("d11")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_aid_facts (id, listing_version_id, topic, state, documentation, note, updated_at) VALUES ('${factId}', '${factVersion}', ${vals}, now())`;
const wait = (vals, waitId = id("da1")) =>
  `INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now()) ON CONFLICT DO NOTHING; INSERT INTO listing_wait_periods (id, listing_version_id, activity, state, days, note, updated_at) VALUES ('${waitId}', '${factVersion}', ${vals}, now())`;
const profile = `INSERT INTO participant_profiles (id, account_id, current_facility_id, updated_at) VALUES ('${id("d1")}', '${P1}', '${F1}', now())`;
const capability = (cols, vals) => `${profile}; INSERT INTO participant_capabilities (id, participant_profile_id, facility_id, updated_at, ${cols}) VALUES ('${id("d2")}', '${id("d1")}', '${F1}', now(), ${vals})`;
const attributed = capability("inquiries_enabled, last_changed_by_id, last_changed_at", `true, '${S2}', now()`);
// A recorded suspension or restoration of the issuer's facility COIII assignment.
const change = (action, actorGroup, reason, confirmed) =>
  `${createIssuer}; INSERT INTO access_assignment_changes (id, assignment_id, action, actor_id, actor_permission_group, reason, authority_confirmed, occurred_at)
    VALUES ('${id("ac1")}','${issuer}','${action}','${S2}','${actorGroup}','${reason}',${confirmed},now())`;
// A recorded change to a provider assignment (a listing editor at the program) or to the facility COIII
// assignment, with a chosen actor account and role.
const providerAssignment = (group = "LISTING_EDITOR") => `INSERT INTO access_assignments (id, account_id, permission_group, scope_type, program_id, status, granted_at, grant_source, granted_by_id, updated_at)
  VALUES ('${issuer}','${S1}','${group}','PROGRAM','${G1}','ACTIVE',now(),'ACCOUNT','${S2}',now())`;
const providerChange = (action, actorGroup, { actor = S2, group = "LISTING_EDITOR", facility = false } = {}) =>
  `${facility ? createIssuer : providerAssignment(group)}; INSERT INTO access_assignment_changes (id, assignment_id, action, actor_id, actor_permission_group, reason, authority_confirmed, occurred_at)
    VALUES ('${id("ac2")}','${issuer}','${action}','${actor}','${actorGroup}','Fictional: provider change',${action === "RESTORED"},now())`;
const validPasswordHash = `scrypt-v1$${"a".repeat(32)}$${"b".repeat(64)}`;
const credential = (account = P1, category = "PARTICIPANT", hash = validPasswordHash) =>
  `INSERT INTO participant_credentials (account_id, account_category, password_hash) VALUES ('${account}','${category}','${hash}')`;
const professionalCredential = (account = S1, category = "PROFESSIONAL") =>
  `INSERT INTO professional_credentials (account_id, account_category, password_hash) VALUES ('${account}','${category}','${validPasswordHash}')`;
const professionalChallenge = (attempts, duration = "5 minutes") =>
  `INSERT INTO professional_challenges (token_hash, account_id, revision, created_at, expires_at, attempts)
    VALUES ('${"f".repeat(64)}','${S1}',1,now(),now() + interval '${duration}',${attempts})`;
const storedSession = (hash = "c".repeat(64), lastActivity = "now()") =>
  `INSERT INTO participant_sessions (token_hash, account_id, facility_id, created_at, last_activity_at) VALUES ('${hash}','${P1}','${F1}',now(),${lastActivity})`;
const issuer = id("a51");
const createIssuer = `INSERT INTO access_assignments (id, account_id, permission_group, scope_type, facility_id, status, granted_at, grant_source, granted_by_id, updated_at)
  VALUES ('${issuer}','${S1}','COIII','FACILITY','${F1}','ACTIVE',now(),'ACCOUNT','${S2}',now())`;
const accessCode = (purpose, lifetime, digest = "d".repeat(64), attempts = 0) =>
  `INSERT INTO participant_access_codes (id, account_id, facility_id, assignment_id, purpose, digest, issued_at, expires_at, attempts)
    VALUES (gen_random_uuid(),'${P1}','${F1}','${issuer}','${purpose}','${digest}',now(),now() + interval '${lifetime}',${attempts})`;

// PostgreSQL evaluates CHECK constraints in alphabetical order by name, so
// each rejected case breaks exactly one rule.
// Application forms: a DRAFT form version (f01) for the base program-location, and one question on it.
const FV = id("f01");
const formDraft = (cols = "", vals = "", fid = FV) => `INSERT INTO application_form_versions (id, program_location_id, version_number, started_by_id, started_at, updated_at${cols}) VALUES ('${fid}', '${Q1}', ${fid === FV ? 1 : 2}, '${S1}', now(), now()${vals})`;
const formQuestion = (type, choices, { cols = "", vals = "", prompt = "'Fictional question?'" } = {}) =>
  `${formDraft()}; INSERT INTO application_form_questions (id, form_version_id, question_key, position, question_type, prompt, required, choices, updated_at${cols}) VALUES (gen_random_uuid(), '${FV}', gen_random_uuid(), 1, '${type}', ${prompt}, false, ${choices}, now()${vals})`;
const NO_CHOICES = "ARRAY[]::text[]";

const GROUPS = {
  "participant identity": [
    ["participant without DOC identity", acct("category", "'PARTICIPANT'"), "accounts_identity_by_category_check"],
    ["duplicate agency + DOC number", acct("category, issuing_agency_id, doc_number", `'PARTICIPANT','${A1}','00123'`), "accounts_issuing_agency_id_doc_number_key"],
    ["same DOC number at another agency", acct("category, issuing_agency_id, doc_number", `'PARTICIPANT','${A2}','00123'`), null],
    ["professional with DOC identity", acct("category, issuing_agency_id, doc_number", `'PROFESSIONAL','${A1}','777'`), "accounts_identity_by_category_check"],
    ["participant with organizational email", acct("category, issuing_agency_id, doc_number, organizational_email", `'PARTICIPANT','${A1}','888','p@fictional-demo.example'`), "accounts_identity_by_category_check"],
    ["uppercase organizational email", acct("category, organizational_email", `'PROFESSIONAL','Mixed@Fictional-Demo.example'`), "accounts_email_lowercase_check"],
    ["DOC number containing whitespace", acct("category, issuing_agency_id, doc_number", `'PARTICIPANT','${A1}','12 34'`), "accounts_doc_number_text_check"],
    ["closed account without closed_at", acct("category, status, organizational_email", `'PROFESSIONAL','CLOSED','closed@fictional-demo.example'`), "accounts_closed_at_check"],
    ["profile for a professional account", `INSERT INTO participant_profiles (id, account_id, current_facility_id, updated_at) VALUES (gen_random_uuid(), '${S1}', '${F1}', now())`, "participant_profiles_account_id_account_category_fkey"],
    ["second profile for one participant", `${profile}; INSERT INTO participant_profiles (id, account_id, current_facility_id, updated_at) VALUES (gen_random_uuid(), '${P1}', '${F1}', now())`, "participant_profiles_account_id_key"],
    ["unknown release certainty with a date", `INSERT INTO participant_profiles (id, account_id, current_facility_id, release_date, updated_at) VALUES (gen_random_uuid(), '${P1}', '${F1}', '2027-01-01', now())`, "participant_profiles_release_date_check"],
  ],
  "participant access storage": [
    ["credential and token digest for a participant", `${credential()}; ${storedSession()}`, null],
    ["a credential claiming professional category", credential(S1, "PROFESSIONAL"), "participant_credentials_category_check"],
    ["a credential claiming a staff account is a participant", credential(S1), "participant_credentials_account_id_account_category_fkey"],
    ["a plaintext password", credential(P1, "PARTICIPANT", "fake plaintext password"), "participant_credentials_hash_check"],
    ["a session without a credential", storedSession(), "participant_sessions_account_id_fkey"],
    ["a session bearer token instead of its digest", `${credential()}; ${storedSession("c".repeat(43))}`, "participant_sessions_token_hash_check"],
    ["a session whose activity precedes creation", `${credential()}; ${storedSession(undefined, "now() - interval '1 millisecond'")}`, "participant_sessions_activity_check"],
  ],
  "staff-issued codes": [
    ["a fresh activation code for 24 elapsed hours", `${createIssuer}; ${accessCode("ACTIVATION", "24 hours")}`, null],
    ["a reset code for more than 15 minutes", `${createIssuer}; ${accessCode("RESET", "16 minutes")}`, "participant_access_codes_lifetime_check"],
    ["a readable code stored instead of its digest", `${createIssuer}; ${accessCode("RESET", "15 minutes", "ABCD-EFGH-JKLM-NPQR-STUV")}`, "participant_access_codes_digest_check"],
    ["a fifth failed attempt leaving the code usable", `${createIssuer}; ${accessCode("RESET", "15 minutes", undefined, 5)}`, "participant_access_codes_attempts_check"],
    ["two open codes for one account", `${createIssuer}; ${accessCode("ACTIVATION", "24 hours")}; ${accessCode("ACTIVATION", "24 hours", "e".repeat(64))}`, "participant_access_codes_one_open"],
    ["replacing a closed code", `${createIssuer}; ${accessCode("ACTIVATION", "24 hours")}; UPDATE participant_access_codes
      SET ended_at = now(), end_reason = 'REPLACED'; ${accessCode("ACTIVATION", "24 hours", "e".repeat(64))}`, null],
  ],
  "professional MFA storage": [
    ["a professional password before authenticator confirmation", professionalCredential(), null],
    ["a professional credential for a participant account", professionalCredential(P1), "professional_credentials_account_id_account_category_fkey"],
    ["confirmation time without an encrypted key and accepted step", `${professionalCredential()}; UPDATE professional_credentials SET confirmed_at = now()`, "professional_credentials_authenticator_check"],
    ["a professional login challenge with more than five attempts", `${professionalCredential()}; ${professionalChallenge(6)}`, "professional_challenges_attempts_check"],
    ["a professional login challenge lasting longer than five minutes", `${professionalCredential()}; ${professionalChallenge(0, "6 minutes")}`, "professional_challenges_lifetime_check"],
  ],
  "role and scope": [
    ["role for a participant account", assign("account_id, permission_group, scope_type, facility_id", `'${P1}','COIII','FACILITY','${F1}'`), "access_assignments_account_id_account_category_fkey"],
    ["role row claiming participant category", assign("account_id, account_category, permission_group, scope_type, facility_id", `'${P1}','PARTICIPANT','COIII','FACILITY','${F1}'`), "access_assignments_professional_account_check"],
    ["COIII with platform scope", assign("account_id, permission_group, scope_type", `'${S1}','COIII','PLATFORM'`), "access_assignments_group_scope_check"],
    ["provider manager with facility scope", assign("account_id, permission_group, scope_type, facility_id", `'${S1}','PROVIDER_MANAGER','FACILITY','${F1}'`), "access_assignments_group_scope_check"],
    ["administrator with organization scope", assign("account_id, permission_group, scope_type, organization_id", `'${S1}','ADMINISTRATOR','ORGANIZATION','${O1}'`), "access_assignments_group_scope_check"],
    ["facility scope without facility", assign("account_id, permission_group, scope_type", `'${S1}','COIII','FACILITY'`), "access_assignments_scope_reference_check"],
    ["facility scope with an extra organization", assign("account_id, permission_group, scope_type, facility_id, organization_id", `'${S1}','COIII','FACILITY','${F1}','${O1}'`), "access_assignments_scope_reference_check"],
    ["platform scope with a facility", assign("account_id, permission_group, scope_type, facility_id", `'${S1}','DESIGNATED_REVIEWER','PLATFORM','${F1}'`), "access_assignments_scope_reference_check"],
    ["valid pending role/scope combinations", [
      assign("account_id, permission_group, scope_type, facility_id", `'${S1}','COIII','FACILITY','${F1}'`),
      assign("account_id, permission_group, scope_type, program_id", `'${S1}','INTAKE_STAFF','PROGRAM','${G1}'`),
      assign("account_id, permission_group, scope_type, organization_id", `'${S1}','PROVIDER_MANAGER','ORGANIZATION','${O1}'`),
      assign("account_id, permission_group, scope_type", `'${S1}','DESIGNATED_REVIEWER','PLATFORM'`),
    ].join("; "), null],
  ],
  "access-change attribution": [
    ["active assignment without granted_at", assign("account_id, permission_group, scope_type, facility_id, status", `'${S1}','COIII','FACILITY','${F1}','ACTIVE'`), "access_assignments_status_dates_check"],
    ["grant with no granting account", assign("account_id, permission_group, scope_type, facility_id, status, granted_at, grant_source", `'${S1}','COIII','FACILITY','${F1}','ACTIVE', now(), 'ACCOUNT'`), "access_assignments_grant_attribution_check"],
    ["grant time without a grant source", assign("account_id, permission_group, scope_type, facility_id, status, granted_at, granted_by_id", `'${S1}','COIII','FACILITY','${F1}','ACTIVE', now(), '${S2}'`), "access_assignments_grant_attribution_check"],
    ["grantor recorded without a grant time", assign("account_id, permission_group, scope_type, facility_id, grant_source, granted_by_id", `'${S1}','COIII','FACILITY','${F1}','ACCOUNT','${S2}'`), "access_assignments_grant_attribution_check"],
    ["setup command granting a non-administrator", assign("account_id, permission_group, scope_type, facility_id, status, granted_at, grant_source", `'${S1}','COIII','FACILITY','${F1}','ACTIVE', now(), 'SETUP_COMMAND'`), "access_assignments_grant_attribution_check"],
    ["setup command naming an account", assign("account_id, permission_group, scope_type, status, granted_at, grant_source, granted_by_id", `'${S1}','ADMINISTRATOR','PLATFORM','ACTIVE', now(), 'SETUP_COMMAND', '${S2}'`), "access_assignments_grant_attribution_check"],
    ["setup command creating the first administrator", setupAdmin(S1), null],
    ["second setup-command administrator grant", `${setupAdmin(S1)}; ${setupAdmin(S2)}`, "access_assignments_one_setup_command_grant"],
    ["new setup-command grant after the first was revoked", `${setupAdmin(S1, ", revoked_at, revoked_by_id, revocation_reason", `, now(), '${S2}', 'Fictional revocation'`).replace("'ACTIVE'", "'REVOKED'")}; ${setupAdmin(S2)}`, "access_assignments_one_setup_command_grant"],
    ["later administrator granted by the first administrator's account", `${setupAdmin(S1)}; ${assign("account_id, permission_group, scope_type, status, granted_at, grant_source, granted_by_id", `'${S2}','ADMINISTRATOR','PLATFORM','ACTIVE', now(), 'ACCOUNT', '${S1}'`)}`, null],
    ["account granting itself", assign("account_id, permission_group, scope_type, facility_id, status, granted_at, grant_source, granted_by_id", `'${S1}','COIII','FACILITY','${F1}','ACTIVE', now(), 'ACCOUNT', '${S1}'`), "access_assignments_no_self_grant_check"],
    ["active grant attributed to another account", granted(", status", ", 'ACTIVE'"), null],
    ["suspension without actor or reason", granted(", status, suspended_at", ", 'SUSPENDED', now()"), "access_assignments_suspension_record_check"],
    ["suspension with a blank reason", granted(", status, suspended_at, suspended_by_id, suspension_reason", `, 'SUSPENDED', now(), '${S2}', '   '`), "access_assignments_suspension_record_check"],
    ["suspension reason without actor", granted(", status, suspended_at, suspension_reason", ", 'SUSPENDED', now(), 'Fictional reason'"), "access_assignments_suspension_record_check"],
    ["attributed suspension", granted(", status, suspended_at, suspended_by_id, suspension_reason", `, 'SUSPENDED', now(), '${S2}', 'Fictional reason'`), null],
    ["revocation without a reason", granted(", status, revoked_at, revoked_by_id", `, 'REVOKED', now(), '${S2}'`), "access_assignments_revocation_record_check"],
    ["revoked status with no revocation record", granted(", status", ", 'REVOKED'"), "access_assignments_status_dates_check"],
    ["attributed revocation", granted(", status, revoked_at, revoked_by_id, revocation_reason", `, 'REVOKED', now(), '${S2}', 'Fictional reason'`), null],
    ["enabled capability without actor", capability("inquiries_enabled", "true"), "participant_capabilities_attribution_check"],
    ["capability change time without actor", capability("last_changed_at", "now()"), "participant_capabilities_attribution_check"],
    ["attributed capability change", capability("inquiries_enabled, last_changed_by_id, last_changed_at", `true, '${S2}', now()`), null],
    ["blank capability change reason", `${capability("inquiries_enabled, last_changed_by_id, last_changed_at", `true, '${S2}', now()`)}; INSERT INTO participant_capability_changes (id, capability_id, inquiries_enabled, applications_enabled, previous_inquiries_enabled, previous_applications_enabled, revision, changed_by_id, changed_at, reason) VALUES (gen_random_uuid(), '${id("d2")}', true, false, false, false, 1, '${S2}', now(), '  ')`, "participant_capability_changes_reason_check"],
    ["a recorded capability change", `${attributed}; ${capChange(CAP_COLS, "true, false, false, false, 1")}`, null],
    ["a change that changes no value", `${attributed}; ${capChange(CAP_COLS, "true, false, true, false, 1")}`, "participant_capability_changes_changed_check"],
    ["a change with revision zero", `${attributed}; ${capChange(CAP_COLS, "true, false, false, false, 0")}`, "participant_capability_changes_revision_check"],
    ["two changes with the same revision", `${attributed}; ${capChange(CAP_COLS, "true, false, false, false, 1")}; ${capChange(CAP_COLS, "false, false, true, false, 1")}`, "participant_capability_changes_capability_id_revision_key"],
    ["a change without before values", `${attributed}; ${capChange("inquiries_enabled, applications_enabled, revision", "true, false, 1")}`, "error without constraint: null value in column \"previous_inquiries_enabled\" of relation \"participant_capability_changes\" violates not-null constraint"],
    ["editing a recorded capability change", `${attributed}; ${capChange(CAP_COLS, "true, false, false, false, 1")}; UPDATE participant_capability_changes SET reason = 'edited'`, "error without constraint: participant_capability_changes is append-only"],
    ["deleting a recorded capability change", `${attributed}; ${capChange(CAP_COLS, "true, false, false, false, 1")}; DELETE FROM participant_capability_changes`, "error without constraint: participant_capability_changes is append-only"],
    ["a negative capability revision", capability("revision", "-1"), "participant_capabilities_revision_check"],
  ],
  "catalog facts and publication": [
    ["unknown recurring cost stored as zero (period and basis present)", listing("version_number, recurring_cost_state, recurring_cost_min_cents, recurring_cost_max_cents, recurring_billing_period, recurring_cost_basis", "1,'UNKNOWN',0,0,'WEEKLY','PER_PERSON'"), "listing_versions_recurring_cost_state_check"],
    ["unknown recurring cost stored as zero (no period)", listing("version_number, recurring_cost_state, recurring_cost_min_cents, recurring_cost_max_cents", "1,'UNKNOWN',0,0"), "listing_versions_recurring_cost_amounts_check"],
    ["confirmed recurring cost without basis", listing("version_number, recurring_cost_state, recurring_cost_min_cents, recurring_cost_max_cents, recurring_billing_period", "1,'CONFIRMED',15000,15000,'WEEKLY'"), "listing_versions_recurring_cost_state_check"],
    ["conditional amount without billing period", listing("version_number, recurring_cost_state, recurring_cost_max_cents", "1,'CONDITIONAL',15000"), "listing_versions_recurring_cost_amounts_check"],
    ["recurring minimum above maximum", listing("version_number, recurring_cost_state, recurring_cost_min_cents, recurring_cost_max_cents, recurring_billing_period, recurring_cost_basis", "1,'CONFIRMED',20000,15000,'WEEKLY','PER_PERSON'"), "listing_versions_recurring_cost_amounts_check"],
    ["negative recurring cost", listing("version_number, recurring_cost_state, recurring_cost_min_cents, recurring_cost_max_cents, recurring_billing_period, recurring_cost_basis", "1,'CONFIRMED',-1,100,'WEEKLY','PER_PERSON'"), "listing_versions_recurring_cost_amounts_check"],
    ["unknown upfront cost stored as zero", listing("version_number, upfront_cost_state, upfront_cost_cents", "1,'UNKNOWN',0"), "listing_versions_upfront_cost_check"],
    ["confirmed zero upfront cost", listing("version_number, upfront_cost_state, upfront_cost_cents", "1,'CONFIRMED',0"), null],
    ["version number zero", listing("version_number", "0"), "listing_versions_version_number_check"],
    ["two published versions for one program-location", `${published(1, "PUBLISHED")}; ${published(2, "PUBLISHED")}`, "listing_versions_one_published_per_program_location"],
    ["superseded plus published", `${published(1, "SUPERSEDED")}; ${published(2, "PUBLISHED")}`, null],
    ["published without reviewer", listing("version_number, status, reviewed_at, published_by_id, published_at, last_valid_confirmation_at", `1,'PUBLISHED',now(),'${S1}',now(),now()`), "listing_versions_published_review_check"],
    ["published without confirmation date", listing("version_number, status, reviewed_by_id, reviewed_at, published_by_id, published_at", `1,'PUBLISHED','${S1}',now(),'${S1}',now()`), "listing_versions_published_review_check"],
    ["unpublished without unpublished_at", listing("version_number, status", "1,'UNPUBLISHED'"), "listing_versions_unpublished_at_check"],
    ["a draft started from the published version", draft(), null],
    ["a second draft for one program-location", `${draft()}; ${listing("version_number, status, base_version_id", `3,'DRAFT','${id("b0")}'`)}`, "listing_versions_one_open_draft_per_program_location"],
    ["a draft beside a version in review", `${draft()}; ${listing("version_number, status, base_version_id", `3,'IN_REVIEW','${id("b0")}'`)}`, "listing_versions_one_open_draft_per_program_location"],
    ["a new draft after the first left the open states", `${draft().replace("'DRAFT'", "'REJECTED'")}; ${listing("version_number, status, base_version_id", `3,'DRAFT','${id("b0")}'`)}`, null],
    ["a draft with a publication date", draft(", published_at, published_by_id", `, now(), '${S1}'`), "listing_versions_open_version_check"],
    ["a draft with a confirmation date", draft(", last_valid_confirmation_at", ", now()"), "listing_versions_open_version_check"],
    ["a draft with a review", draft(", reviewed_at, reviewed_by_id", `, now(), '${S1}'`), "listing_versions_draft_unreviewed_check"],
    ["a version in review with a confirmation date", listing("version_number, status, last_valid_confirmation_at", "2,'IN_REVIEW',now()"), "listing_versions_open_version_check"],
    ["a version in review that kept its reviewer's decision fields", listing("version_number, status, reviewed_by_id, reviewed_at", `2,'IN_REVIEW','${S1}',now()`), null],
    ["a draft that is its own base", `${draftBase}; UPDATE listing_versions SET base_version_id = id WHERE id = '${id("b0")}'`, "listing_versions_base_version_check"],
    ["a draft with a missing base", listing("version_number, status, base_version_id", `2,'DRAFT','${id("ffff")}'`), "listing_versions_base_version_id_fkey"],
    ["a draft with revision zero", draft(", revision", ", 0"), "listing_versions_revision_check"],
    ["an edit record on a draft", draftEdit(), null],
    ["an edit record for an unknown field", draftEdit("intakeStatus"), "listing_draft_edits_field_key_check"],
    ["two edit records for one field", `${draftEdit()}; INSERT INTO listing_draft_edits (id, listing_version_id, field_key, editor_id, edited_at, revision, updated_at) VALUES (gen_random_uuid(), '${id("d0")}', 'summary', '${S1}', now(), 2, now())`, "listing_draft_edits_listing_version_id_field_key_key"],
    ["an edit record with revision zero", draftEdit("summary", "").replace("now(), 1, now())", "now(), 0, now())"), "listing_draft_edits_revision_check"],
    ["an edit record on a published version", `${draftBase}; INSERT INTO listing_draft_edits (id, listing_version_id, field_key, editor_id, edited_at, revision, updated_at) VALUES (gen_random_uuid(), '${id("b0")}', 'summary', '${S1}', now(), 1, now())`, "error without constraint: listing_draft_edits requires a DRAFT listing version"],
    ["an edit record by a missing editor", draftEdit().replace(`'${S1}', now(), 1`, `'${id("ffff")}', now(), 1`), "listing_draft_edits_editor_id_fkey"],
    ["research-only listing with applications enabled", `UPDATE program_locations SET applications_enabled = true WHERE id = '${Q1}'`, "program_locations_research_only_closed_check"],
    ["participating listing with applications enabled", `UPDATE program_locations SET participation_status = 'PARTICIPATING', applications_enabled = true WHERE id = '${Q1}'`, null],
    ["latitude without longitude", `INSERT INTO locations (id, city, state, public_latitude, coordinate_precision, is_fictional, updated_at) VALUES (gen_random_uuid(),'Kingman','AZ',35.18,'GENERALIZED',true,now())`, "locations_public_coordinates_check"],
    ["coordinates without precision", `INSERT INTO locations (id, city, state, public_latitude, public_longitude, is_fictional, updated_at) VALUES (gen_random_uuid(),'Kingman','AZ',35.18,-114.05,true,now())`, "locations_public_coordinates_check"],
    ["latitude out of range", `INSERT INTO locations (id, city, state, public_latitude, public_longitude, coordinate_precision, is_fictional, updated_at) VALUES (gen_random_uuid(),'Kingman','AZ',95,-114.05,'GENERALIZED',true,now())`, "locations_public_coordinates_check"],
    ["lowercase state code", `INSERT INTO locations (id, city, state, is_fictional, updated_at) VALUES (gen_random_uuid(),'Kingman','az',true,now())`, "locations_state_check"],
    ["undated evidence", evidence("source_type", "'PROVIDER_CONFIRMATION'"), "source_evidence_dated_check"],
    ["webpage evidence without URL", evidence("source_type, retrieved_at", "'PUBLIC_WEBPAGE', now()"), "source_evidence_webpage_url_check"],
    ["evidence with a javascript: URL", evidence("source_type, retrieved_at, source_url", "'PUBLIC_DOCUMENT', now(), 'javascript:alert(1)'"), "source_evidence_url_check"],
    ["malformed EIN", `INSERT INTO organizations (id, legal_name, ein, is_fictional, updated_at) VALUES (gen_random_uuid(),'Org2','123456789',true,now())`, "organizations_ein_format_check"],
  ],
  "publication review records": [
    ["a submission for a version in review", submission(), null],
    ["a submission for a draft that is not in review", `${draft().replace("gen_random_uuid()", `'${reviewing}'`)}; ${submissionRow()}`, "error without constraint: listing_submissions requires an IN_REVIEW listing version"],
    ["a submission naming another base version", submission({ base: id("d1") }), "error without constraint: listing_submissions must name the draft's base version and revision"],
    ["a submission naming another revision", submission({ revision: 2 }), "error without constraint: listing_submissions must name the draft's base version and revision"],
    ["a submission with no changed field", submission({ fields: "ARRAY[]::text[]" }), "listing_submissions_changed_fields_check"],
    ["a submission with an unrecorded list of changed fields", submission({ fields: "NULL" }), "listing_submissions_changed_fields_check"],
    ["a submission for a field a draft cannot change", submission({ fields: "ARRAY['intakeStatus']" }), "listing_submissions_changed_fields_check"],
    ["a submission without the editor's attestation", submission({ attest: "false" }), "listing_submissions_attestation_check"],
    ["a second undecided submission for one version", `${submission()}; UPDATE listing_versions SET revision = 2 WHERE id = '${reviewing}'; ${submissionRow({ revision: 2, sid: id("5c") })}`, "listing_submissions_one_pending_per_version"],
    ["two submissions for one revision", `${submission()}; ${decide(returned)}; ${submissionRow({ sid: id("5c") })}`, "listing_submissions_listing_version_id_submitted_revision_key"],
    ["a submission after an earlier one was returned", `${submission()}; ${decide(returned)}; UPDATE listing_versions SET revision = 2 WHERE id = '${reviewing}'; ${submissionRow({ revision: 2, sid: id("5c") })}`, null],
    ["returning changes with a reason", `${submission()}; ${decide(returned)}`, null],
    ["returning changes without a reason", `${submission()}; ${decide(`outcome = 'CHANGES_REQUESTED', decided_by_id = '${S2}', decided_at = now()`)}`, "listing_submissions_decision_check"],
    ["returning changes with a blank reason", `${submission()}; ${decide(returned.replace("Fictional: please confirm the amount", "  "))}`, "listing_submissions_decision_check"],
    ["a decision with no decider", `${submission()}; ${decide("decided_at = now(), decision_reason = 'Fictional'")}`, "listing_submissions_decision_check"],
    ["deciding one's own submission", `${submission()}; ${decide(returned.replace(S2, S1))}`, "listing_submissions_independent_review_check"],
    ["publishing with every required check recorded", `${submission()}; ${reentryRow()}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing with no check recorded", `${submission()}; ${decide(publishing())}`, "error without constraint: a listing submission is published only after every required review check is recorded"],
    ["publishing with five of six required checks", `${submission()}; ${allChecks(REQUIRED.slice(0, 5))}; ${decide(publishing())}`, "error without constraint: a listing submission is published only after every required review check is recorded"],
    ["publishing with the optional whole-listing check but not a required one", `${submission()}; ${allChecks([...REQUIRED.slice(0, 5), "WHOLE_LISTING_REVIEW"])}; ${decide(publishing())}`, "error without constraint: a listing submission is published only after every required review check is recorded"],
    ["publishing without a confirmation basis", `${submission()}; ${reentryRow()}; ${allChecks()}; ${decide("outcome = 'PUBLISHED', decided_by_id = '" + S2 + "', decided_at = now(), applied_confirmation_at = now()")}`, "listing_submissions_decision_check"],
    ["publishing with an invented confirmation basis", `${submission()}; ${reentryRow()}; ${allChecks()}; ${decide(publishing("PUBLISH_CLICK"))}`, "listing_submissions_decision_check"],
    ["publishing one's own submission", `${submission()}; ${reentryRow()}; ${allChecks()}; ${decide(publishing("CARRIED_FORWARD", S1))}`, "listing_submissions_independent_review_check"],
    ["publishing with accepted-with-conditions reentry", `${submission()}; ${reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing with reentry acceptance recorded as not accepted", `${submission()}; ${reentryRow({ acceptance: "DOES_NOT_ACCEPT" })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a listing submission is published only when reentry acceptance is recorded as accepted"],
    ["publishing with reentry acceptance unknown", `${submission()}; ${reentryRow({ acceptance: "UNKNOWN", ...noReentry })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a listing submission is published only when reentry acceptance is recorded as accepted"],
    ["publishing with no reentry acceptance recorded", `${submission()}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a listing submission is published only when reentry acceptance is recorded as accepted"],
    ["publishing with positive reentry recorded for another version only", `${submission()}; ${reentryRow({ version: id("b0") })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a listing submission is published only when reentry acceptance is recorded as accepted"],
    ["returning changes while reentry acceptance is unknown", `${submission()}; ${decide(returned)}`, null],
    ["a whole-listing confirmation with its snapshot digest", submission({ whole: WHOLE }), null],
    ["a whole-listing confirmation without a snapshot digest", submission({ whole: "true, NULL" }), "listing_submissions_whole_snapshot_check"],
    ["a whole-listing confirmation with a digest that is not a digest", submission({ whole: "true, 'not-a-digest'" }), "listing_submissions_whole_snapshot_check"],
    ["a whole-listing confirmation with a digest in capitals", submission({ whole: `true, '${"A".repeat(64)}'` }), "listing_submissions_whole_snapshot_check"],
    ["a snapshot digest without a whole-listing confirmation", submission({ whole: `false, '${"a".repeat(64)}'` }), "listing_submissions_whole_snapshot_check"],
    ["changing the snapshot digest of a submitted confirmation", `${submission({ whole: WHOLE })}; ${decide(`confirmed_snapshot_digest = '${"b".repeat(64)}'`)}`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["removing the snapshot digest of a submitted confirmation", `${submission({ whole: WHOLE })}; ${decide("confirmed_snapshot_digest = NULL")}`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["changing a decided submission", `${submission()}; ${decide(returned)}; ${decide("decision_reason = 'Fictional: rewritten'")}`, "error without constraint: a decided listing submission is final"],
    ["changing what was submitted", `${submission()}; ${decide("submitted_revision = 2")}`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["changing the editor's confirmation of the whole listing", `${submission()}; ${decide("confirms_whole_listing = true")}`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["deleting a submission", `${submission()}; DELETE FROM listing_submissions`, "error without constraint: listing_submissions is append-only"],
    ["a review check on an undecided submission", `${submission()}; ${reviewCheck("IDENTITY")}`, null],
    ["a review check with an unknown key", `${submission()}; ${reviewCheck("LOOKS_GOOD")}`, "listing_review_checks_key_check"],
    ["the same review check twice", `${submission()}; ${reviewCheck("IDENTITY")}; ${reviewCheck("IDENTITY")}`, "listing_review_checks_submission_id_check_key_key"],
    ["a review check on a decided submission", `${submission()}; ${decide(returned)}; ${reviewCheck("IDENTITY")}`, "error without constraint: listing_review_checks requires an undecided listing submission"],
    ["editing a review check", `${submission()}; ${reviewCheck("IDENTITY")}; UPDATE listing_review_checks SET check_key = 'CATEGORY'`, "error without constraint: listing_review_checks is append-only"],
    ["deleting a review check", `${submission()}; ${reviewCheck("IDENTITY")}; DELETE FROM listing_review_checks`, "error without constraint: listing_review_checks is append-only"],
    ["evidence recorded for a proposed value", evidence("source_type, retrieved_at, value_digest, recorded_by_id", `'PUBLIC_DOCUMENT', now(), '${"a".repeat(64)}', '${S1}'`), null],
    ["a value digest that is not a digest", evidence("source_type, retrieved_at, value_digest, recorded_by_id", `'PUBLIC_DOCUMENT', now(), 'not-a-digest', '${S1}'`), "source_evidence_value_digest_check"],
    ["a value digest in capitals", evidence("source_type, retrieved_at, value_digest, recorded_by_id", `'PUBLIC_DOCUMENT', now(), '${"A".repeat(64)}', '${S1}'`), "source_evidence_value_digest_check"],
    ["a value digest with nobody recording the evidence", evidence("source_type, retrieved_at, value_digest", `'PUBLIC_DOCUMENT', now(), '${"a".repeat(64)}'`), "source_evidence_value_digest_check"],
  ],
  // BEFORE-row triggers run before CHECKs and unique indexes, so a case that breaks a state rule reports the trigger's message.
  "draft lifecycle records": [
    ["withdrawing a submission: the event, the draft back to editing at the next revision, the submission withdrawn", `${submission()}; ${withdrawn}`, null],
    ["a submission after a withdrawal, at the next revision", `${submission()}; ${withdrawn}; UPDATE listing_versions SET status = 'IN_REVIEW' WHERE id = '${reviewing}'; ${submissionRow({ revision: 2, sid: id("5c") })}`, null],
    ["a withdrawal event naming no submission", `${submission()}; ${withdrawalEvent({ submission: "NULL" })}`, "error without constraint: a listing submission is withdrawn only while it is pending, in review, at the recorded revision"],
    ["a discard event naming a submission", `${draftD1}; ${lifecycleEvent({ submission: `'${submissionId}'` })}`, "listing_lifecycle_events_shape_check"],
    ["a withdrawal with a blank reason", `${submission()}; ${withdrawalEvent({ reason: "'   '" })}`, "listing_lifecycle_events_reason_check"],
    ["a discard with a blank reason", `${draftD1}; ${lifecycleEvent({ reason: "'  '" })}`, "listing_lifecycle_events_reason_check"],
    ["a withdrawal that was not confirmed", `${submission()}; ${withdrawalEvent({ confirmed: "false" })}`, "listing_lifecycle_events_confirmed_check"],
    ["a discard that was not confirmed", `${draftD1}; ${lifecycleEvent({ confirmed: "false" })}`, "listing_lifecycle_events_confirmed_check"],
    ["a withdrawal made as a provider manager", `${submission()}; ${withdrawalEvent({ group: "PROVIDER_MANAGER" })}`, "listing_lifecycle_events_actor_role_check"],
    ["a discard made as intake staff", `${draftD1}; ${lifecycleEvent({ group: "INTAKE_STAFF" })}`, "listing_lifecycle_events_actor_role_check"],
    ["a discard made as a designated reviewer", `${draftD1}; ${lifecycleEvent({ group: "DESIGNATED_REVIEWER" })}`, "listing_lifecycle_events_actor_role_check"],
    ["an event by a missing account", `${draftD1}; ${lifecycleEvent({ actor: id("ffff") })}`, "listing_lifecycle_events_actor_id_fkey"],
    ["a withdrawal of a submission that was already decided", `${submission()}; ${decide(returned)}; ${withdrawalEvent()}`, "error without constraint: a listing submission is withdrawn only while it is pending, in review, at the recorded revision"],
    ["a withdrawal at another revision than the submission's", `${submission()}; ${withdrawalEvent({ revision: 2 })}`, "error without constraint: a listing submission is withdrawn only while it is pending, in review, at the recorded revision"],
    ["a withdrawal of a draft that is no longer in review", `${submission()}; ${returnToDraft}; ${withdrawalEvent()}`, "error without constraint: a listing submission is withdrawn only while it is pending, in review, at the recorded revision"],
    ["a withdrawal naming another version than its submission's", `${submission()}; ${withdrawalEvent({ version: id("b0") })}`, "error without constraint: a listing submission is withdrawn only while it is pending, in review, at the recorded revision"],
    ["two withdrawal events for one submission", `${submission()}; ${withdrawalEvent()}; ${withdrawalEvent()}`, "listing_lifecycle_events_one_withdrawal_per_submission"],
    ["marking a submission withdrawn without recording the withdrawal", `${submission()}; ${markWithdrawn}`, "error without constraint: a listing submission is withdrawn only after the withdrawal is recorded"],
    ["a withdrawn submission carrying a reviewer's decision", `${submission()}; ${withdrawalEvent()}; UPDATE listing_submissions SET outcome = 'WITHDRAWN', decided_by_id = '${S2}', decided_at = now(), decision_reason = 'Fictional' WHERE id = '${submissionId}'`, "listing_submissions_decision_check"],
    ["publishing a withdrawn submission", `${submission()}; ${reentryRow()}; ${allChecks()}; ${withdrawalEvent()}; ${returnToDraft}; ${markWithdrawn}; ${decide(publishing())}`, "error without constraint: a decided listing submission is final"],
    ["returning a withdrawn submission", `${submission()}; ${withdrawn}; ${decide(returned)}`, "error without constraint: a decided listing submission is final"],
    ["a review check on a withdrawn submission", `${submission()}; ${withdrawn}; ${reviewCheck("IDENTITY")}`, "error without constraint: listing_review_checks requires an undecided listing submission"],
    ["deleting a withdrawn submission", `${submission()}; ${withdrawn}; DELETE FROM listing_submissions`, "error without constraint: listing_submissions is append-only"],
    ["discarding a draft: the event, then the status", `${draftD1}; ${lifecycleEvent()}; ${discard}`, null],
    ["a new draft after a discard releases the open-draft slot", `${draftD1}; ${lifecycleEvent()}; ${discard}; ${listing("version_number, status, base_version_id", `3, 'DRAFT', '${id("b0")}'`)}`, null],
    ["a second open draft while a draft is not discarded", `${draftD1}; ${lifecycleEvent()}; ${listing("version_number, status, base_version_id", `3, 'DRAFT', '${id("b0")}'`)}`, "listing_versions_one_open_draft_per_program_location"],
    ["discarding a draft without recording the discard", `${draftD1}; ${discard}`, "error without constraint: a listing draft is discarded only after the discard is recorded"],
    ["discarding at another revision than the one recorded", `${draftD1}; ${lifecycleEvent()}; UPDATE listing_versions SET revision = 2 WHERE id = '${reviewing}'; ${discard}`, "error without constraint: a listing draft is discarded only after the discard is recorded"],
    ["discarding a version that is in review", `${inReview}; ${discard}`, "error without constraint: only a listing draft can be discarded"],
    ["discarding a published version", `${draftBase}; UPDATE listing_versions SET status = 'DISCARDED' WHERE id = '${id("b0")}'`, "error without constraint: only a listing draft can be discarded"],
    ["recording a discard of a version in review", `${submission()}; ${lifecycleEvent()}`, "error without constraint: a listing draft is discarded only while it is a DRAFT at the recorded revision"],
    ["recording a discard of a published version", `${draftBase}; ${lifecycleEvent({ version: id("b0") })}`, "error without constraint: a listing draft is discarded only while it is a DRAFT at the recorded revision"],
    ["recording a discard at another revision", `${draftD1}; ${lifecycleEvent({ revision: 2 })}`, "error without constraint: a listing draft is discarded only while it is a DRAFT at the recorded revision"],
    ["two discard events for one draft", `${draftD1}; ${lifecycleEvent()}; ${lifecycleEvent()}`, "listing_lifecycle_events_one_discard_per_version"],
    ["reopening a discarded draft", `${draftD1}; ${lifecycleEvent()}; ${discard}; UPDATE listing_versions SET status = 'DRAFT' WHERE id = '${reviewing}'`, "error without constraint: a discarded listing draft is final"],
    ["publishing a discarded draft", `${draftD1}; ${lifecycleEvent()}; ${discard}; UPDATE listing_versions SET status = 'PUBLISHED' WHERE id = '${reviewing}'`, "error without constraint: a discarded listing draft is final"],
    ["a discarded version carrying a publication date", `${draftD1}; ${lifecycleEvent()}; UPDATE listing_versions SET status = 'DISCARDED', published_at = now(), published_by_id = '${S1}' WHERE id = '${reviewing}'`, "listing_versions_discarded_check"],
    ["a discarded version carrying a confirmation date", `${draftD1}; ${lifecycleEvent()}; UPDATE listing_versions SET status = 'DISCARDED', last_valid_confirmation_at = now() WHERE id = '${reviewing}'`, "listing_versions_discarded_check"],
    ["a discarded version carrying a review", `${draftD1}; ${lifecycleEvent()}; UPDATE listing_versions SET status = 'DISCARDED', reviewed_at = now(), reviewed_by_id = '${S1}' WHERE id = '${reviewing}'`, "listing_versions_discarded_check"],
    // A discarded first-listing draft has no base version (migration 20261220120000); it still carries no publication data.
    ["a discarded first-listing draft with no base version", listing("version_number, status", "2, 'DISCARDED'"), null],
    ["a discarded first-listing draft carrying a publication date", listing("version_number, status, published_at, published_by_id", `2, 'DISCARDED', now(), '${S1}'`), "listing_versions_discarded_check"],
    ["editing a lifecycle event", `${draftD1}; ${lifecycleEvent()}; UPDATE listing_lifecycle_events SET reason = 'Fictional: rewritten'`, "error without constraint: listing_lifecycle_events is append-only"],
    ["deleting a lifecycle event", `${draftD1}; ${lifecycleEvent()}; DELETE FROM listing_lifecycle_events`, "error without constraint: listing_lifecycle_events is append-only"],
  ],
  // CHECK constraints run alphabetically: conditions, support, unknown, url. Each rejected case breaks one rule.
  // First-time provider listings (migration 20261220120000): a DRAFT or IN_REVIEW version with no base version is a first
  // listing, allowed only while the program-location was never published. Its submission has no base, needs the provider's
  // whole-listing confirmation, starts the clock at the submission, and is decided by nobody who recorded the program or
  // the location. Q1 has no published version in BASE.
  "first-time provider listings": [
    ["a first-listing draft on a location never published", listing("version_number, status", "1, 'DRAFT'"), null],
    ["a first-listing draft after only a discarded draft", `${listing("version_number, status", "1, 'DISCARDED'")}; ${listing("version_number, status", "2, 'DRAFT'")}`, null],
    ["a draft with no base version on a published location", `${draftBase}; ${listing("version_number, status", "2, 'DRAFT'")}`, FIRST_EVER],
    ["a version in review with no base version on a published location", `${draftBase}; ${listing("version_number, status", "2, 'IN_REVIEW'")}`, FIRST_EVER],
    ["a draft with no base version after a superseded version", `${published(1, "SUPERSEDED")}; ${listing("version_number, status", "2, 'DRAFT'")}`, FIRST_EVER],
    ["a draft with no base version after an unpublished version", `${listing("version_number, status, reviewed_by_id, reviewed_at, published_by_id, published_at, last_valid_confirmation_at, unpublished_at", `1, 'UNPUBLISHED', '${S1}', now(), '${S1}', now(), now(), now()`)}; ${listing("version_number, status", "2, 'DRAFT'")}`, FIRST_EVER],
    ["returning a first listing from review to a draft", `${firstSubmission()}; ${decideFirst(firstReturned)}; UPDATE listing_versions SET status = 'DRAFT', revision = 2 WHERE id = '${reviewing}'`, null],
    ["a first-listing submission with the whole-listing confirmation", firstSubmission(), null],
    ["a first-listing submission without the whole-listing confirmation", firstSubmission({ whole: "false, NULL" }), "listing_submissions_first_listing_whole_check"],
    ["a submission naming a base version for a first-listing draft", `${firstInReview}; ${submissionRow({ whole: WHOLE })}`, "error without constraint: listing_submissions must name the draft's base version and revision"],
    ["publishing a first listing from the provider's whole-listing confirmation at submission", `${firstSubmission()}; ${reentryRow()}; ${allChecks()}; ${decideFirst(firstPublishing())}`, null],
    ["publishing a first listing with a carried-forward date", `${firstSubmission()}; ${reentryRow()}; ${allChecks()}; ${decideFirst(firstPublishing({ basis: "CARRIED_FORWARD" }))}`, "listing_submissions_first_listing_clock_check"],
    ["publishing a first listing with a clock started after the submission", `${firstSubmission()}; ${reentryRow()}; ${allChecks()}; ${decideFirst(firstPublishing({ at: "submitted_at + interval '1 day'" }))}`, "listing_submissions_first_listing_clock_check"],
    ["publishing a first listing after another version was published for the location", `${firstSubmission()}; ${published(7, "PUBLISHED")}; ${reentryRow()}; ${allChecks()}; ${decideFirst(firstPublishing())}`, "error without constraint: a first listing is published only while its program-location has never been published"],
    ["publishing a first listing with reentry acceptance unrecorded", `${firstSubmission()}; ${allChecks()}; ${decideFirst(firstPublishing())}`, GUARD_REENTRY],
    ["publishing a first listing with five of six checks", `${firstSubmission()}; ${reentryRow()}; ${allChecks(REQUIRED.slice(1))}; ${decideFirst(firstPublishing())}`, "error without constraint: a listing submission is published only after every required review check is recorded"],
    ["publishing a first listing by the reviewer who recorded the program", `UPDATE programs SET created_by_id = '${S2}'; ${firstSubmission()}; ${reentryRow()}; ${allChecks()}; ${decideFirst(firstPublishing())}`, FIRST_RECORDER],
    ["returning a first listing by the reviewer who recorded the location", `UPDATE program_locations SET created_by_id = '${S2}'; ${firstSubmission()}; ${decideFirst(firstReturned)}`, FIRST_RECORDER],
    ["deciding a first listing recorded by someone else", `UPDATE programs SET created_by_id = '${S1}'; UPDATE program_locations SET created_by_id = '${S1}'; ${firstSubmission()}; ${decideFirst(firstReturned)}`, null],
    ["giving a first listing's submission a base version afterwards", `${firstSubmission()}; ${listing("version_number, status", "9, 'REJECTED'").replace("gen_random_uuid()", `'${id("c7")}'`)}; UPDATE listing_submissions SET base_version_id = '${id("c7")}' WHERE id = '${submissionId}'`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["recording a revision submission without a base version", `${inReview}; ${firstSubmissionRow()}`, "error without constraint: listing_submissions must name the draft's base version and revision"],
  ],
  // Independent review of the exact submitted values (migration 20261220120100): nobody decides a submission naming a
  // field group whose recorded editor they are, and the edit records are fixed once their draft leaves editing.
  "review of entered values": [
    ["returning a submission whose submitted value the reviewer entered", `${editedBy(S2)}; ${toReview}; ${submissionRow()}; ${decide(returned)}`, ENTERED],
    ["publishing a submission whose submitted value the reviewer entered", `${editedBy(S2)}; ${toReview}; ${submissionRow()}; ${reentryRow()}; ${allChecks()}; ${decide(publishing())}`, ENTERED],
    ["returning a first listing whose submitted value the reviewer entered", `${firstDraftEditedBy(S2)}; ${toReview}; ${firstSubmissionRow()}; ${decideFirst(firstReturned)}`, ENTERED],
    ["deciding a submission whose values someone else entered", `${editedBy(S1)}; ${toReview}; ${submissionRow()}; ${decide(returned)}`, null],
    ["deciding when the reviewer's edit is for a field that was not submitted", `${editedBy(S2, "publicPhone")}; ${toReview}; ${submissionRow()}; ${decide(returned)}`, null],
    ["changing who entered a value while it is in review", `${editedBy(S1)}; ${toReview}; ${submissionRow()}; UPDATE listing_draft_edits SET editor_id = '${S2}'`, LOCKED_EDITS],
    ["removing an edit record while it is in review", `${editedBy(S2)}; ${toReview}; ${submissionRow()}; DELETE FROM listing_draft_edits`, LOCKED_EDITS],
    ["changing an edit record while the draft is editable", `${editedBy(S1)}; UPDATE listing_draft_edits SET editor_id = '${S2}'`, null],
  ],
  "typed reentry acceptance": [
    ["accepted, with reviewer and support", reentering(), null],
    ["accepted with a public webpage as support", reentering({ type: "'PUBLIC_WEBPAGE'", url: "'https://example.org/fictional-program'" }), null],
    ["accepted with a public document as support", reentering({ type: "'PUBLIC_DOCUMENT'", url: "'http://example.org/fictional.pdf'" }), null],
    ["accepted with conditions, naming them", reentering({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" }), null],
    ["confirmed as not accepted, with reviewer and support", reentering({ acceptance: "DOES_NOT_ACCEPT" }), null],
    ["unknown, storing nothing else", reentering({ acceptance: "UNKNOWN", ...noReentry }), null],
    ["unknown with a reviewer", reentering({ acceptance: "UNKNOWN", ...noReentry, by: `'${S2}'` }), "listing_reentry_facts_unknown_check"],
    ["unknown with a review date", reentering({ acceptance: "UNKNOWN", ...noReentry, at: "now()" }), "listing_reentry_facts_unknown_check"],
    ["unknown with a support title", reentering({ acceptance: "UNKNOWN", ...noReentry, title: "'Fictional letter'" }), "listing_reentry_facts_unknown_check"],
    ["unknown with a support source type", reentering({ acceptance: "UNKNOWN", ...noReentry, type: "'PROVIDER_CONFIRMATION'" }), "listing_reentry_facts_unknown_check"],
    ["unknown with a support date", reentering({ acceptance: "UNKNOWN", ...noReentry, dated: "now()" }), "listing_reentry_facts_unknown_check"],
    ["unknown with conditions", reentering({ acceptance: "UNKNOWN", ...noReentry, conditions: "'Fictional condition'" }), "listing_reentry_facts_conditions_check"],
    ["accepted without a reviewer", reentering({ by: "NULL" }), "listing_reentry_facts_support_check"],
    ["accepted without a review date", reentering({ at: "NULL" }), "listing_reentry_facts_support_check"],
    ["accepted without a support source type", reentering({ type: "NULL" }), "listing_reentry_facts_support_check"],
    ["accepted without a support date", reentering({ dated: "NULL" }), "listing_reentry_facts_support_check"],
    ["accepted without a support title", reentering({ title: "NULL" }), "listing_reentry_facts_support_check"],
    ["accepted with a blank support title", reentering({ title: "'   '" }), "listing_reentry_facts_support_check"],
    ["accepted with a tab-and-newline support title", reentering({ title: String.raw`E'\t\n'` }), "listing_reentry_facts_support_check"],
    ["accepted with a no-break, em and ideographic space support title", reentering({ title: String.raw`E'\u00a0\u2003\u3000'` }), "listing_reentry_facts_support_check"],
    ["not accepted without support", reentering({ acceptance: "DOES_NOT_ACCEPT", title: "NULL", type: "NULL", dated: "NULL" }), "listing_reentry_facts_support_check"],
    ["conditional acceptance without conditions", reentering({ acceptance: "ACCEPTS_WITH_CONDITIONS" }), "listing_reentry_facts_conditions_check"],
    ["conditional acceptance with blank conditions", reentering({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'   '" }), "listing_reentry_facts_conditions_check"],
    ["conditional acceptance with tab-and-newline conditions", reentering({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: String.raw`E'\t\n'` }), "listing_reentry_facts_conditions_check"],
    ["plain acceptance with conditions", reentering({ conditions: "'Fictional condition'" }), "listing_reentry_facts_conditions_check"],
    ["not accepted with conditions", reentering({ acceptance: "DOES_NOT_ACCEPT", conditions: "'Fictional condition'" }), "listing_reentry_facts_conditions_check"],
    ["an address on a provider confirmation", reentering({ url: "'https://example.org/private'" }), "listing_reentry_facts_url_check"],
    ["a public webpage without an address", reentering({ type: "'PUBLIC_WEBPAGE'" }), "listing_reentry_facts_url_check"],
    ["a javascript: address", reentering({ type: "'PUBLIC_WEBPAGE'", url: "'javascript:alert(1)'" }), "listing_reentry_facts_url_check"],
    ["an address with a space", reentering({ type: "'PUBLIC_DOCUMENT'", url: "'https://example.org/a b'" }), "listing_reentry_facts_url_check"],
    ["two reentry records for one version", `${reentering()}; ${reentryRow()}`, "listing_reentry_facts_listing_version_id_key"],
    ["a reentry record for a missing version", reentering({ version: id("ffff") }), "listing_reentry_facts_listing_version_id_fkey"],
    ["a reentry record reviewed by a missing account", reentering({ by: `'${id("ffff")}'` }), "listing_reentry_facts_reviewed_by_id_fkey"],
  ],
  // A proposal is an editor's value: it names who proposed it and when and has no reviewer columns. BEFORE-row triggers run
  // before CHECKs; CHECKs run alphabetically: conditions, revision, source, support, unknown, url, withdrawn.
  "reentry acceptance proposals": [
    ["an accepted proposal with a provider confirmation as support", proposing(), null],
    ["an accepted proposal with a public webpage as support", proposing({ type: "'PUBLIC_WEBPAGE'", url: "'https://example.org/fictional-program'" }), null],
    ["an accepted proposal with a public document as support", proposing({ type: "'PUBLIC_DOCUMENT'", url: "'http://example.org/fictional.pdf'" }), null],
    ["a conditional proposal naming its conditions", proposing({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" }), null],
    ["conditions of exactly 400 characters", proposing({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: `'${"x".repeat(400)}'` }), null],
    ["a proposal that the program does not accept, with support", proposing({ acceptance: "DOES_NOT_ACCEPT" }), null],
    ["an unknown proposal storing nothing else", proposing({ acceptance: "UNKNOWN", ...noProposalSupport }), null],
    ["an unknown proposal with conditions", proposing({ acceptance: "UNKNOWN", ...noProposalSupport, conditions: "'Fictional condition'" }), "listing_reentry_proposals_conditions_check"],
    ["an unknown proposal with a support title", proposing({ acceptance: "UNKNOWN", ...noProposalSupport, title: "'Fictional letter'" }), "listing_reentry_proposals_unknown_check"],
    ["an unknown proposal with a support source type", proposing({ acceptance: "UNKNOWN", ...noProposalSupport, type: "'PROVIDER_CONFIRMATION'" }), "listing_reentry_proposals_unknown_check"],
    ["an unknown proposal with a support date", proposing({ acceptance: "UNKNOWN", ...noProposalSupport, dated: "now()" }), "listing_reentry_proposals_unknown_check"],
    ["an accepted proposal without a support source type", proposing({ type: "NULL" }), "listing_reentry_proposals_support_check"],
    ["an accepted proposal without a support date", proposing({ dated: "NULL" }), "listing_reentry_proposals_support_check"],
    ["an accepted proposal without a support title", proposing({ title: "NULL" }), "listing_reentry_proposals_support_check"],
    ["an accepted proposal with a blank support title", proposing({ title: "'   '" }), "listing_reentry_proposals_support_check"],
    ["an accepted proposal with a tab-and-newline support title", proposing({ title: String.raw`E'\t\n'` }), "listing_reentry_proposals_support_check"],
    ["an accepted proposal with a no-break, em and ideographic space support title", proposing({ title: String.raw`E'\u00a0\u2003\u3000'` }), "listing_reentry_proposals_support_check"],
    ["a proposal that the program does not accept, without support", proposing({ acceptance: "DOES_NOT_ACCEPT", ...noProposalSupport }), "listing_reentry_proposals_support_check"],
    ["support recorded as a reviewer's own contact", proposing({ type: "'REVIEWER_CONTACT'" }), "listing_reentry_proposals_source_check"],
    ["a conditional proposal without conditions", proposing({ acceptance: "ACCEPTS_WITH_CONDITIONS" }), "listing_reentry_proposals_conditions_check"],
    ["a conditional proposal with blank conditions", proposing({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'   '" }), "listing_reentry_proposals_conditions_check"],
    ["a conditional proposal with tab-and-newline conditions", proposing({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: String.raw`E'\t\n'` }), "listing_reentry_proposals_conditions_check"],
    ["conditions of 401 characters", proposing({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: `'${"x".repeat(401)}'` }), "listing_reentry_proposals_conditions_check"],
    ["a plain accepted proposal with conditions", proposing({ conditions: "'Fictional condition'" }), "listing_reentry_proposals_conditions_check"],
    ["a proposal that the program does not accept, with conditions", proposing({ acceptance: "DOES_NOT_ACCEPT", conditions: "'Fictional condition'" }), "listing_reentry_proposals_conditions_check"],
    ["an address on a provider confirmation", proposing({ url: "'https://example.org/private'" }), "listing_reentry_proposals_url_check"],
    ["a public webpage without an address", proposing({ type: "'PUBLIC_WEBPAGE'" }), "listing_reentry_proposals_url_check"],
    ["a javascript: address", proposing({ type: "'PUBLIC_WEBPAGE'", url: "'javascript:alert(1)'" }), "listing_reentry_proposals_url_check"],
    ["an address with a space", proposing({ type: "'PUBLIC_DOCUMENT'", url: "'https://example.org/a b'" }), "listing_reentry_proposals_url_check"],
    ["a proposal at revision zero", proposing({ revision: 0 }), "listing_reentry_proposals_revision_check"],
    ["two current proposals for one draft", `${proposing()}; ${proposalRow({ pid: id("ba2") })}`, "listing_reentry_proposals_one_current_per_version"],
    ["a new proposal after the earlier one was withdrawn", `${proposing()}; ${withdrawProposal}; ${proposalRow({ pid: id("ba2"), revision: 2 })}`, null],
    ["a proposal by a missing account", proposing({ by: id("ffff") }), "listing_reentry_proposals_proposed_by_id_fkey"],
    ["a proposal for a missing version", proposing({ version: id("ffff") }), "error without constraint: listing_reentry_proposals requires a DRAFT listing version"],
    ["a proposal for a published version", `${draftBase}; ${proposalRow({ version: id("b0") })}`, "error without constraint: listing_reentry_proposals requires a DRAFT listing version"],
    ["a proposal for a version already in review", `${inReview}; ${proposalRow()}`, "error without constraint: listing_reentry_proposals requires a DRAFT listing version"],
    ["a proposal that is already withdrawn when written", proposing({ withdrawn: "now()" }), "error without constraint: a new reentry acceptance proposal is current, not withdrawn"],
    ["withdrawing a proposal while its draft is editable", `${proposing()}; ${withdrawProposal}`, null],
    ["withdrawing a proposal after its draft was discarded", `${proposing()}; ${lifecycleEvent()}; ${discard}; ${withdrawProposal}`, null],
    ["withdrawing a proposal whose draft is in review", `${proposing()}; ${toReview}; ${withdrawProposal}`, "error without constraint: a reentry acceptance proposal is withdrawn only while its listing version is a DRAFT or discarded"],
    ["withdrawing a proposal twice", `${proposing()}; ${withdrawProposal}; UPDATE listing_reentry_proposals SET withdrawn_at = now() + interval '1 second' WHERE id = '${proposalId}'`, "error without constraint: a reentry acceptance proposal is kept as written and can only be withdrawn"],
    ["reinstating a withdrawn proposal", `${proposing()}; ${withdrawProposal}; UPDATE listing_reentry_proposals SET withdrawn_at = NULL WHERE id = '${proposalId}'`, "error without constraint: a reentry acceptance proposal is kept as written and can only be withdrawn"],
    ["a withdrawal dated before the proposal", `${proposing()}; UPDATE listing_reentry_proposals SET withdrawn_at = proposed_at - interval '1 day' WHERE id = '${proposalId}'`, "listing_reentry_proposals_withdrawn_check"],
    ["changing the value of a proposal", `${proposing()}; UPDATE listing_reentry_proposals SET acceptance = 'DOES_NOT_ACCEPT' WHERE id = '${proposalId}'`, "error without constraint: a reentry acceptance proposal is kept as written and can only be withdrawn"],
    ["changing a proposal's support while withdrawing it", `${proposing()}; UPDATE listing_reentry_proposals SET withdrawn_at = now(), support_title = 'Fictional: rewritten' WHERE id = '${proposalId}'`, "error without constraint: a reentry acceptance proposal is kept as written and can only be withdrawn"],
    ["changing who proposed", `${proposing()}; UPDATE listing_reentry_proposals SET proposed_by_id = '${S2}' WHERE id = '${proposalId}'`, "error without constraint: a reentry acceptance proposal is kept as written and can only be withdrawn"],
    ["deleting a proposal", `${proposing()}; DELETE FROM listing_reentry_proposals`, "error without constraint: listing_reentry_proposals is append-only"],
    ["deleting a withdrawn proposal", `${proposing()}; ${withdrawProposal}; DELETE FROM listing_reentry_proposals`, "error without constraint: listing_reentry_proposals is append-only"],
  ],
  // The submission guard and the proposal: a submission names the proposal exactly when its draft has a current one, nobody
  // decides a value they proposed, and a proposal is published only as the deciding reviewer's own confirmed fact.
  "reentry acceptance proposals in publication review": [
    ["a submission naming the draft's current proposal", proposed(), null],
    ["a submission naming the proposal alongside other changes", proposed({}, "ARRAY['summary','reentryAcceptance']"), null],
    ["a submission that leaves out the draft's current proposal", `${proposing()}; ${toReview}; ${submissionRow()}`, "error without constraint: a listing submission names the reentry acceptance proposal exactly when its draft has one"],
    ["a submission naming a proposal the draft does not have", submission({ fields: "ARRAY['summary','reentryAcceptance']" }), "error without constraint: a listing submission names the reentry acceptance proposal exactly when its draft has one"],
    ["a submission naming a proposal that was withdrawn", `${proposing()}; ${withdrawProposal}; ${toReview}; ${submissionRow({ fields: PROPOSED })}`, "error without constraint: a listing submission names the reentry acceptance proposal exactly when its draft has one"],
    ["a submission that does not name a proposal that was withdrawn", `${proposing()}; ${withdrawProposal}; ${toReview}; ${submissionRow()}`, null],
    ["removing the proposal from a submitted list of changes", `${proposed({}, "ARRAY['summary','reentryAcceptance']")}; ${decide("changed_fields = ARRAY['summary']")}`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["returning changes on a proposal that someone else proposed", `${proposed()}; ${decide(returned)}`, null],
    ["returning changes on a proposal that the returning reviewer proposed", `${proposed({ by: S2 })}; ${decide(returned)}`, "error without constraint: nobody decides a listing submission containing a reentry acceptance value they proposed"],
    ["publishing a proposal that the publishing reviewer proposed", `${proposed({ by: S2 })}; ${reentryRow()}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: nobody decides a listing submission containing a reentry acceptance value they proposed"],
    ["publishing a proposal as the reviewer's own confirmed fact", `${proposed()}; ${reentryRow()}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing a conditional proposal as the confirmed fact with its conditions", `${proposed({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" })}; ${reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing a proposal whose confirmed fact was never recorded", `${proposed()}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["publishing a proposal whose confirmed fact has another value", `${proposed()}; ${reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["publishing a proposal whose confirmed fact has other conditions", `${proposed({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: referral from a case manager'" })}; ${reentryRow({ acceptance: "ACCEPTS_WITH_CONDITIONS", conditions: "'Fictional: a deposit'" })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["publishing a proposal whose confirmed fact has other support", `${proposed()}; ${reentryRow({ title: "'Fictional: another letter'" })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["publishing a proposal whose confirmed fact names another reviewer", `${proposed()}; ${reentryRow({ by: `'${S1}'` })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["publishing a proposal whose confirmed fact was reviewed at another time", `${proposed()}; ${reentryRow({ at: "now() - interval '1 hour'" })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["publishing a proposal that the program does not accept", `${proposed({ acceptance: "DOES_NOT_ACCEPT" })}; ${reentryRow({ acceptance: "DOES_NOT_ACCEPT" })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a listing submission is published only when reentry acceptance is recorded as accepted"],
    // An unknown fact carries no reviewer, so it can never equal a proposal the deciding reviewer confirmed: refused at the first rule.
    ["publishing an unknown proposal", `${proposed({ acceptance: "UNKNOWN", ...noProposalSupport })}; ${reentryRow({ acceptance: "UNKNOWN", ...noReentry })}; ${allChecks()}; ${decide(publishing())}`, "error without constraint: a reentry acceptance proposal is published only when the deciding reviewer has confirmed that exact value"],
    ["returning changes on a proposal that the program does not accept", `${proposed({ acceptance: "DOES_NOT_ACCEPT" })}; ${decide(returned)}`, null],
    ["returning changes on an unknown proposal", `${proposed({ acceptance: "UNKNOWN", ...noProposalSupport })}; ${decide(returned)}`, null],
  ],
  // The confirmed value's new columns: who confirmed it, when, and what supported it. CHECKs run alphabetically: days, note,
  // review, support, support_source, support_url.
  "typed waiting periods: reviewer and support": [
    ["a confirmed wait with its reviewer, time and support", confirming(), null],
    ["a confirmed wait of 0 days with its reviewer and support", confirming({ days: "0" }), null],
    ["a confirmed wait of 2147483647 days with its reviewer and support", confirming({ days: "2147483647" }), null],
    ["a conditional wait with its note, reviewer and support", confirming({ state: "CONDITIONAL", days: "NULL", note: "'Fictional: by arrangement with staff'" }), null],
    ["an indefinite wait with its note, reviewer and support", confirming({ state: "INDEFINITE", days: "NULL", note: "'Fictional: held until staff approval'" }), null],
    ["a confirmed wait with a public webpage as support", confirming({ type: "'PUBLIC_WEBPAGE'", url: "'https://example.org/fictional-program'" }), null],
    ["a confirmed wait with a public document as support", confirming({ type: "'PUBLIC_DOCUMENT'", url: "'http://example.org/fictional.pdf'" }), null],
    ["an unknown wait that a reviewer reset, with no support", confirming({ state: "UNKNOWN", days: "NULL", ...noConfirmedSupport }), null],
    ["a seeded wait that no individual reviewer confirmed", confirming({ by: "NULL", at: "NULL", ...noConfirmedSupport }), null],
    ["a reviewer without a review time", confirming({ at: "NULL" }), "listing_wait_periods_review_check"],
    ["a review time without a reviewer", confirming({ by: "NULL" }), "listing_wait_periods_review_check"],
    ["a reviewed stated wait without a support source type", confirming({ type: "NULL" }), "listing_wait_periods_support_check"],
    ["a reviewed stated wait without a support date", confirming({ dated: "NULL" }), "listing_wait_periods_support_check"],
    ["a reviewed stated wait without a support title", confirming({ title: "NULL" }), "listing_wait_periods_support_check"],
    ["a reviewed stated wait with a blank support title", confirming({ title: "'   '" }), "listing_wait_periods_support_check"],
    ["a reviewed stated wait with a tab-and-newline support title", confirming({ title: String.raw`E'\t\n'` }), "listing_wait_periods_support_check"],
    ["a reviewed stated wait with a no-break, em and ideographic space support title", confirming({ title: String.raw`E'  　'` }), "listing_wait_periods_support_check"],
    ["support recorded for a wait nobody individually confirmed", confirming({ by: "NULL", at: "NULL" }), "listing_wait_periods_support_check"],
    ["support recorded for a wait a reviewer reset to unknown", confirming({ state: "UNKNOWN", days: "NULL" }), "listing_wait_periods_support_check"],
    ["support recorded as a reviewer's own contact", confirming({ type: "'REVIEWER_CONTACT'" }), "listing_wait_periods_support_source_check"],
    ["an address on a provider confirmation", confirming({ url: "'https://example.org/private'" }), "listing_wait_periods_support_url_check"],
    ["a public webpage without an address", confirming({ type: "'PUBLIC_WEBPAGE'" }), "listing_wait_periods_support_url_check"],
    ["a javascript: address", confirming({ type: "'PUBLIC_WEBPAGE'", url: "'javascript:alert(1)'" }), "listing_wait_periods_support_url_check"],
    ["an address with a space", confirming({ type: "'PUBLIC_DOCUMENT'", url: "'https://example.org/a b'" }), "listing_wait_periods_support_url_check"],
    ["a wait confirmed by a missing account", confirming({ by: `'${id("ffff")}'` }), "listing_wait_periods_reviewed_by_id_fkey"],
    ["a reviewed confirmed wait of -1 days still breaks the days rule", confirming({ days: "-1" }), "listing_wait_periods_days_check"],
    ["a reviewed conditional wait without its note still breaks the note rule", confirming({ state: "CONDITIONAL", days: "NULL" }), "listing_wait_periods_note_check"],
  ],
  // A proposal is an editor's value: it names who proposed it and when and has no reviewer columns. BEFORE-row triggers run
  // before CHECKs; CHECKs run alphabetically: days, note, revision, source, support, unknown, url, withdrawn.
  "waiting-period proposals": [
    ["a confirmed proposal with a provider confirmation as support", waiting(), null],
    ["a confirmed proposal of 0 days (an immediate start)", waiting({ days: "0" }), null],
    ["a confirmed proposal of 2147483647 days", waiting({ days: "2147483647" }), null],
    ["a confirmed proposal with a limitation note", waiting({ activity: "WORK_START", days: "0", note: "'Fictional: overnight shifts require staff approval'" }), null],
    ["a confirmed proposal with a note of exactly 300 characters", waiting({ note: `'${"x".repeat(300)}'` }), null],
    ["a conditional proposal naming its conditions", waiting({ activity: "PERSONAL_OUTINGS", state: "CONDITIONAL", days: "NULL", note: "'Fictional: by arrangement with staff'" }), null],
    ["an indefinite proposal explaining itself", waiting({ activity: "PHONE_USE", state: "INDEFINITE", days: "NULL", note: "'Fictional: held until staff approval'" }), null],
    ["a proposal with a public webpage as support", waiting({ type: "'PUBLIC_WEBPAGE'", url: "'https://example.org/fictional-program'" }), null],
    ["a proposal with a public document as support", waiting({ type: "'PUBLIC_DOCUMENT'", url: "'http://example.org/fictional.pdf'" }), null],
    ["an unknown proposal storing nothing else", waiting({ state: "UNKNOWN", days: "NULL", ...noWaitSupport }), null],
    ["proposals for all four activities of one draft", `${waiting()}; ${waitProposalRow({ pid: id("bb2"), activity: "WORK_START" })}; ${waitProposalRow({ pid: id("bb3"), activity: "PERSONAL_OUTINGS" })}; ${waitProposalRow({ pid: id("bb4"), activity: "PHONE_USE" })}`, null],
    ["a new proposal after the earlier one was withdrawn", `${waiting()}; ${withdrawWait}; ${waitProposalRow({ pid: id("bb2"), revision: 2 })}`, null],
    ["a confirmed proposal without days", waiting({ days: "NULL" }), "listing_wait_proposals_days_check"],
    ["a confirmed proposal of -1 days", waiting({ days: "-1" }), "listing_wait_proposals_days_check"],
    ["an unknown proposal with days", waiting({ state: "UNKNOWN", ...noWaitSupport }), "listing_wait_proposals_days_check"],
    ["a conditional proposal with days", waiting({ state: "CONDITIONAL", note: "'Fictional: by arrangement'" }), "listing_wait_proposals_days_check"],
    ["an indefinite proposal with days", waiting({ state: "INDEFINITE", note: "'Fictional: held until staff approval'" }), "listing_wait_proposals_days_check"],
    ["an unknown proposal with a note", waiting({ state: "UNKNOWN", days: "NULL", note: "'Fictional note'", ...noWaitSupport }), "listing_wait_proposals_note_check"],
    ["a conditional proposal without a note", waiting({ state: "CONDITIONAL", days: "NULL" }), "listing_wait_proposals_note_check"],
    ["an indefinite proposal without a note", waiting({ state: "INDEFINITE", days: "NULL" }), "listing_wait_proposals_note_check"],
    ["a conditional proposal with a blank note", waiting({ state: "CONDITIONAL", days: "NULL", note: "'   '" }), "listing_wait_proposals_note_check"],
    ["a conditional proposal with a tab-and-newline note", waiting({ state: "CONDITIONAL", days: "NULL", note: String.raw`E'\t\n'` }), "listing_wait_proposals_note_check"],
    ["a confirmed proposal with only spaces as its note", waiting({ note: "'   '" }), "listing_wait_proposals_note_check"],
    ["a confirmed proposal with a no-break, em and ideographic space note", waiting({ note: String.raw`E'  　'` }), "listing_wait_proposals_note_check"],
    ["a proposal at revision zero", waiting({ revision: 0 }), "listing_wait_proposals_revision_check"],
    ["support recorded as a reviewer's own contact", waiting({ type: "'REVIEWER_CONTACT'" }), "listing_wait_proposals_source_check"],
    ["a confirmed proposal without a support source type", waiting({ type: "NULL" }), "listing_wait_proposals_support_check"],
    ["a confirmed proposal without a support date", waiting({ dated: "NULL" }), "listing_wait_proposals_support_check"],
    ["a confirmed proposal without a support title", waiting({ title: "NULL" }), "listing_wait_proposals_support_check"],
    ["a confirmed proposal with a blank support title", waiting({ title: "'   '" }), "listing_wait_proposals_support_check"],
    ["a confirmed proposal with a tab-and-newline support title", waiting({ title: String.raw`E'\t\n'` }), "listing_wait_proposals_support_check"],
    ["a confirmed proposal with a no-break, em and ideographic space support title", waiting({ title: String.raw`E'  　'` }), "listing_wait_proposals_support_check"],
    ["a conditional proposal without support", waiting({ state: "CONDITIONAL", days: "NULL", note: "'Fictional: by arrangement'", ...noWaitSupport }), "listing_wait_proposals_support_check"],
    ["an indefinite proposal without support", waiting({ state: "INDEFINITE", days: "NULL", note: "'Fictional: held until staff approval'", ...noWaitSupport }), "listing_wait_proposals_support_check"],
    ["an unknown proposal with a support title", waiting({ state: "UNKNOWN", days: "NULL", ...noWaitSupport, title: "'Fictional letter'" }), "listing_wait_proposals_unknown_check"],
    ["an unknown proposal with a support source type", waiting({ state: "UNKNOWN", days: "NULL", ...noWaitSupport, type: "'PROVIDER_CONFIRMATION'" }), "listing_wait_proposals_unknown_check"],
    ["an unknown proposal with a support date", waiting({ state: "UNKNOWN", days: "NULL", ...noWaitSupport, dated: "now()" }), "listing_wait_proposals_unknown_check"],
    ["an address on a provider confirmation", waiting({ url: "'https://example.org/private'" }), "listing_wait_proposals_url_check"],
    ["a public webpage without an address", waiting({ type: "'PUBLIC_WEBPAGE'" }), "listing_wait_proposals_url_check"],
    ["a javascript: address", waiting({ type: "'PUBLIC_WEBPAGE'", url: "'javascript:alert(1)'" }), "listing_wait_proposals_url_check"],
    ["an address with a space", waiting({ type: "'PUBLIC_DOCUMENT'", url: "'https://example.org/a b'" }), "listing_wait_proposals_url_check"],
    ["a withdrawal dated before the proposal", `${waiting()}; UPDATE listing_wait_proposals SET withdrawn_at = proposed_at - interval '1 day' WHERE id = '${waitProposalId}'`, "listing_wait_proposals_withdrawn_check"],
    ["two current proposals for one draft and activity", `${waiting()}; ${waitProposalRow({ pid: id("bb2") })}`, "listing_wait_proposals_one_current_per_activity"],
    ["a proposal by a missing account", waiting({ by: id("ffff") }), "listing_wait_proposals_proposed_by_id_fkey"],
    ["a proposal for a missing version", waiting({ version: id("ffff") }), "error without constraint: listing_wait_proposals requires a DRAFT listing version"],
    ["a proposal for a published version", `${draftBase}; ${waitProposalRow({ version: id("b0") })}`, "error without constraint: listing_wait_proposals requires a DRAFT listing version"],
    ["a proposal for a version already in review", `${inReview}; ${waitProposalRow()}`, "error without constraint: listing_wait_proposals requires a DRAFT listing version"],
    ["a proposal that is already withdrawn when written", waiting({ withdrawn: "now()" }), "error without constraint: a new waiting-period proposal is current, not withdrawn"],
    ["a confirmed proposal one day past the integer limit", waiting({ days: "2147483648" }), "error without constraint: integer out of range"],
    ["a note of 301 characters", waiting({ note: `'${"x".repeat(301)}'` }), "error without constraint: value too long for type character varying(300)"],
    ["withdrawing a proposal while its draft is editable", `${waiting()}; ${withdrawWait}`, null],
    ["withdrawing a proposal after its draft was discarded", `${waiting()}; ${lifecycleEvent()}; ${discard}; ${withdrawWait}`, null],
    ["withdrawing a proposal whose draft is in review", `${waiting()}; ${toReview}; ${withdrawWait}`, "error without constraint: a waiting-period proposal is withdrawn only while its listing version is a DRAFT or discarded"],
    ["withdrawing a proposal twice", `${waiting()}; ${withdrawWait}; UPDATE listing_wait_proposals SET withdrawn_at = now() + interval '1 second' WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["reinstating a withdrawn proposal", `${waiting()}; ${withdrawWait}; UPDATE listing_wait_proposals SET withdrawn_at = NULL WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["changing the days of a proposal", `${waiting()}; UPDATE listing_wait_proposals SET days = 4 WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["changing the state of a proposal", `${waiting()}; UPDATE listing_wait_proposals SET state = 'UNKNOWN', days = NULL WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["changing the activity of a proposal", `${waiting()}; UPDATE listing_wait_proposals SET activity = 'PHONE_USE' WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["changing a proposal's support while withdrawing it", `${waiting()}; UPDATE listing_wait_proposals SET withdrawn_at = now(), support_title = 'Fictional: rewritten' WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["changing who proposed", `${waiting()}; UPDATE listing_wait_proposals SET proposed_by_id = '${S2}' WHERE id = '${waitProposalId}'`, "error without constraint: a waiting-period proposal is kept as written and can only be withdrawn"],
    ["deleting a proposal", `${waiting()}; DELETE FROM listing_wait_proposals`, "error without constraint: listing_wait_proposals is append-only"],
    ["deleting a withdrawn proposal", `${waiting()}; ${withdrawWait}; DELETE FROM listing_wait_proposals`, "error without constraint: listing_wait_proposals is append-only"],
  ],
  // The submission guard and the proposal: a submission names each waiting-period group exactly when its draft has a current
  // proposal for that activity, nobody decides a value they proposed, and a proposal is published only as the deciding
  // reviewer's own confirmed value with the proposal's support. Reentry restrictions are unchanged.
  "waiting-period proposals in publication review": [
    ["a submission naming the draft's current proposal", proposedWait(), null],
    ["a submission naming the proposal alongside other changes", proposedWait({}, "ARRAY['summary','waitVisitors']"), null],
    ["a submission naming proposals for two activities", `${waiting()}; ${waitProposalRow({ pid: id("bb2"), activity: "PHONE_USE" })}; ${toReview}; ${submissionRow({ fields: "ARRAY['waitVisitors','waitPhoneUse']" })}`, null],
    ["a submission that leaves out the draft's current proposal", `${waiting()}; ${toReview}; ${submissionRow()}`, GUARD_NAMES],
    ["a submission that leaves out one of two proposals", `${waiting()}; ${waitProposalRow({ pid: id("bb2"), activity: "PHONE_USE" })}; ${toReview}; ${submissionRow({ fields: WAIT_PROPOSED })}`, GUARD_NAMES],
    ["a submission naming a waiting period the draft has no proposal for", submission({ fields: "ARRAY['summary','waitVisitors']" }), GUARD_NAMES],
    ["a submission naming another activity than the one proposed", proposedWait({}, "ARRAY['waitVisitors','waitPhoneUse']"), GUARD_NAMES],
    ["a submission naming a proposal that was withdrawn", `${waiting()}; ${withdrawWait}; ${toReview}; ${submissionRow({ fields: WAIT_PROPOSED })}`, GUARD_NAMES],
    ["a submission that does not name a proposal that was withdrawn", `${waiting()}; ${withdrawWait}; ${toReview}; ${submissionRow()}`, null],
    ["a submission naming a group that is not a field group", submission({ fields: "ARRAY['summary','waitBogus']" }), "listing_submissions_changed_fields_check"],
    ["removing the proposal from a submitted list of changes", `${proposedWait({}, "ARRAY['summary','waitVisitors']")}; ${decide("changed_fields = ARRAY['summary']")}`, "error without constraint: a listing submission's content cannot change after it is submitted"],
    ["returning changes on a proposal that someone else proposed", `${proposedWait()}; ${decide(returned)}`, null],
    ["returning changes on a proposal that the returning reviewer proposed", `${proposedWait({ by: S2 })}; ${decide(returned)}`, GUARD_OWN],
    ["publishing a proposal that the publishing reviewer proposed", `${proposedWait({ by: S2 })}; ${reentryRow()}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_OWN],
    ["publishing a proposal as the reviewer's own confirmed value", `${proposedWait()}; ${reentryRow()}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing a proposal of 0 days as the confirmed value", `${proposedWait({ days: "0" })}; ${reentryRow()}; ${confirmedRow({ days: "0" })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing a proposal of 2147483647 days as the confirmed value", `${proposedWait({ days: "2147483647" })}; ${reentryRow()}; ${confirmedRow({ days: "2147483647" })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing a conditional proposal as the confirmed value with its note", `${proposedWait({ state: "CONDITIONAL", days: "NULL", note: "'Fictional: by arrangement'" })}; ${reentryRow()}; ${confirmedRow({ state: "CONDITIONAL", days: "NULL", note: "'Fictional: by arrangement'" })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing an unknown proposal as a reviewer's reset to not yet confirmed", `${proposedWait({ state: "UNKNOWN", days: "NULL", ...noWaitSupport })}; ${reentryRow()}; ${confirmedRow({ state: "UNKNOWN", days: "NULL", ...noConfirmedSupport })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing proposals for two activities", `${waiting()}; ${waitProposalRow({ pid: id("bb2"), activity: "PHONE_USE", days: "0" })}; ${toReview}; ${submissionRow({ fields: "ARRAY['waitVisitors','waitPhoneUse']" })}; ${reentryRow()}; ${confirmedRow()}; ${confirmedRow({ activity: "PHONE_USE", days: "0", wid: id("da8") })}; ${allChecks()}; ${decide(publishing())}`, null],
    ["publishing two proposals with only one confirmed", `${waiting()}; ${waitProposalRow({ pid: id("bb2"), activity: "PHONE_USE", days: "0" })}; ${toReview}; ${submissionRow({ fields: "ARRAY['waitVisitors','waitPhoneUse']" })}; ${reentryRow()}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value was never recorded", `${proposedWait()}; ${reentryRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value has other days", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ days: "4" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a confirmed proposal as an unknown value", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ state: "UNKNOWN", days: "NULL", ...noConfirmedSupport })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing an unknown proposal as a confirmed zero", `${proposedWait({ state: "UNKNOWN", days: "NULL", ...noWaitSupport })}; ${reentryRow()}; ${confirmedRow({ days: "0" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value has another note", `${proposedWait({ note: "'Fictional: limited to family'" })}; ${reentryRow()}; ${confirmedRow({ note: "'Fictional: limited to friends'" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value drops the note", `${proposedWait({ note: "'Fictional: limited to family'" })}; ${reentryRow()}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value has another state", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ state: "CONDITIONAL", days: "NULL", note: "'Fictional: by arrangement'" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value has other support", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ title: "'Fictional: another letter'" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value has another support type", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ type: "'PUBLIC_WEBPAGE'", url: "'https://example.org/fictional'" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value names another reviewer", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ by: `'${S1}'` })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value was reviewed at another time", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ at: "now() - interval '1 hour'" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    ["publishing a proposal whose confirmed value is for another activity", `${proposedWait()}; ${reentryRow()}; ${confirmedRow({ activity: "PHONE_USE" })}; ${allChecks()}; ${decide(publishing())}`, GUARD_EXACT],
    // The reentry publication minimum is unchanged: a waiting-period change publishes only for a listing that accepts.
    ["publishing a waiting-period change while reentry acceptance was never recorded", `${proposedWait()}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_REENTRY],
    ["publishing a waiting-period change while reentry acceptance is unknown", `${proposedWait()}; ${reentryRow({ acceptance: "UNKNOWN", ...noReentry })}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_REENTRY],
    ["publishing a waiting-period change while reentry acceptance is recorded as not accepted", `${proposedWait()}; ${reentryRow({ acceptance: "DOES_NOT_ACCEPT" })}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, GUARD_REENTRY],
    ["a reentry proposal and a waiting-period proposal published together", `${waiting()}; ${proposalRow({ pid: id("ba1") })}; ${toReview}; ${submissionRow({ fields: "ARRAY['reentryAcceptance','waitVisitors']" })}; ${reentryRow()}; ${confirmedRow()}; ${allChecks()}; ${decide(publishing())}`, null],
    ["a submission naming a reentry proposal but not the waiting-period proposal", `${waiting()}; ${proposalRow({ pid: id("ba1") })}; ${toReview}; ${submissionRow({ fields: PROPOSED })}`, GUARD_NAMES],
    ["returning changes on a waiting-period proposal while reentry acceptance is unknown", `${proposedWait()}; ${decide(returned)}`, null],
  ],
  "program-profile facts": [
    ["unknown fact with a statement", fact("'EMPLOYMENT','UNKNOWN','Work may begin immediately'"), "listing_facts_statement_check"],
    ["confirmed fact without a statement", fact("'EMPLOYMENT','CONFIRMED',NULL"), "listing_facts_statement_check"],
    ["conditional fact with a blank statement", fact("'VISITORS','CONDITIONAL','   '"), "listing_facts_statement_check"],
    ["confirmed fact of only a tab and a newline", fact(String.raw`'EMPLOYMENT','CONFIRMED',E'\t\n'`), "listing_facts_statement_check"],
    ["conditional fact of only line breaks, a carriage return and tabs", fact(String.raw`'VISITORS','CONDITIONAL',E'\n\r\n\t \t\n'`), "listing_facts_statement_check"],
    ["confirmed fact of only no-break, ideographic and byte-order-mark spaces", fact(String.raw`'SERVICES','CONFIRMED',E'\u00a0\u3000\ufeff\u2028'`), "listing_facts_statement_check"],
    ["confirmed fact with visible text between tabs and newlines", fact(String.raw`'EMPLOYMENT','CONFIRMED',E'\t\nWork may begin immediately\n'`), null],
    ["unknown fact with an empty statement", fact("'PHONE_USE','UNKNOWN',''"), "listing_facts_statement_check"],
    ["unknown fact with a tab-only statement", fact(String.raw`'PHONE_USE','UNKNOWN',E'\t'`), "listing_facts_statement_check"],
    ["unknown fact without a statement", fact("'PHONE_USE','UNKNOWN',NULL"), null],
    ["confirmed and conditional facts with statements", `${fact("'EMPLOYMENT','CONFIRMED','Work may begin immediately'")}; ${fact("'VISITORS','CONDITIONAL','Visits by arrangement'", id("fa2"))}`, null],
    ["the same topic twice for one version", `${fact("'EMPLOYMENT','CONFIRMED','Work may begin immediately'")}; ${fact("'EMPLOYMENT','UNKNOWN',NULL", id("fa2"))}`, "listing_facts_listing_version_id_fact_key_key"],
    ["a fact for a missing listing version", `INSERT INTO listing_facts (id, listing_version_id, fact_key, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'SERVICES', 'UNKNOWN', now())`, "listing_facts_listing_version_id_fkey"],
  ],
  // CHECK constraints run alphabetically (days before note), so each
  // rejected case breaks exactly one rule.
  "typed waiting periods": [
    ["confirmed wait without days", wait("'VISITORS','CONFIRMED',NULL,NULL"), "listing_wait_periods_days_check"],
    ["confirmed wait of -1 days", wait("'VISITORS','CONFIRMED',-1,NULL"), "listing_wait_periods_days_check"],
    ["confirmed wait of 0 days (immediate access)", wait("'WORK_START','CONFIRMED',0,NULL"), null],
    ["confirmed wait of 365 days", wait("'PHONE_USE','CONFIRMED',365,NULL"), null],
    ["confirmed wait of 366 days (no one-year cap)", wait("'VISITORS','CONFIRMED',366,NULL"), null],
    ["confirmed wait of 2147483647 days (the integer limit)", wait("'PHONE_USE','CONFIRMED',2147483647,NULL"), null],
    ["unknown wait with days", wait("'VISITORS','UNKNOWN',7,NULL"), "listing_wait_periods_days_check"],
    ["conditional wait with days", wait("'VISITORS','CONDITIONAL',7,'By arrangement'"), "listing_wait_periods_days_check"],
    ["indefinite wait with days", wait("'PHONE_USE','INDEFINITE',30,'Until staff approval'"), "listing_wait_periods_days_check"],
    ["unknown wait with a note", wait("'VISITORS','UNKNOWN',NULL,'Source is silent'"), "listing_wait_periods_note_check"],
    ["conditional wait without a note", wait("'VISITORS','CONDITIONAL',NULL,NULL"), "listing_wait_periods_note_check"],
    ["indefinite wait with only a tab and a newline as its note", wait(String.raw`'PHONE_USE','INDEFINITE',NULL,E'\t\n'`), "listing_wait_periods_note_check"],
    ["confirmed wait with only spaces as its note", wait("'WORK_START','CONFIRMED',0,'   '"), "listing_wait_periods_note_check"],
    ["confirmed wait with a limitation note", wait("'WORK_START','CONFIRMED',0,'Overnight shifts require staff approval.'"), null],
    ["conditional and indefinite waits with notes", `${wait("'VISITORS','CONDITIONAL',NULL,'By arrangement with staff.'")}; ${wait("'PHONE_USE','INDEFINITE',NULL,'Phones are held until staff approval; no set time.'", id("da2"))}`, null],
    ["unknown wait without days or note", wait("'PERSONAL_OUTINGS','UNKNOWN',NULL,NULL"), null],
    ["the same activity twice for one version", `${wait("'VISITORS','CONFIRMED',7,NULL")}; ${wait("'VISITORS','CONFIRMED',14,NULL", id("da2"))}`, "listing_wait_periods_listing_version_id_activity_key"],
    ["a wait for a missing listing version", `INSERT INTO listing_wait_periods (id, listing_version_id, activity, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'VISITORS', 'UNKNOWN', now())`, "listing_wait_periods_listing_version_id_fkey"],
  ],
  // Columns: topic, state, max_count, min_age_years, max_age_years, note.
  // CHECK constraints run alphabetically (limits before note).
  "typed family facts": [
    ["children accepted without a maximum number", family("'CHILDREN','AVAILABLE',NULL,0,12,NULL"), "listing_family_facts_limits_check"],
    ["children accepted with a maximum of 0", family("'CHILDREN','AVAILABLE',0,0,12,NULL"), "listing_family_facts_limits_check"],
    ["children accepted without an age range", family("'CHILDREN','AVAILABLE',3,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["children accepted from age -1", family("'CHILDREN','AVAILABLE',3,-1,12,NULL"), "listing_family_facts_limits_check"],
    ["children accepted up to age 18", family("'CHILDREN','AVAILABLE',3,0,18,NULL"), "listing_family_facts_limits_check"],
    ["children accepted with the youngest age above the oldest", family("'CHILDREN','AVAILABLE',3,12,5,NULL"), "listing_family_facts_limits_check"],
    ["children accepted, up to 3 aged 0 to 12", family("'CHILDREN','AVAILABLE',3,0,12,NULL"), null],
    ["children accepted, 1 aged exactly 17", family("'CHILDREN','AVAILABLE',1,17,17,NULL"), null],
    ["other members accepted without a maximum number", family("'OTHER_MEMBERS','AVAILABLE',NULL,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["other members accepted with an age range", family("'OTHER_MEMBERS','AVAILABLE',2,18,99,NULL"), "listing_family_facts_limits_check"],
    ["other members accepted, up to 2", family("'OTHER_MEMBERS','AVAILABLE',2,NULL,NULL,NULL"), null],
    ["one combined household without a shared maximum", family("'COMBINED_HOUSEHOLD','AVAILABLE',NULL,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["one combined household with a shared maximum of 1", family("'COMBINED_HOUSEHOLD','AVAILABLE',1,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["one combined household with an age range", family("'COMBINED_HOUSEHOLD','AVAILABLE',4,0,17,NULL"), "listing_family_facts_limits_check"],
    ["one combined household, up to 2 people in total", family("'COMBINED_HOUSEHOLD','AVAILABLE',2,NULL,NULL,NULL"), null],
    ["mutually exclusive arrangements with a shared maximum", family("'COMBINED_HOUSEHOLD','NOT_AVAILABLE',4,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["mutually exclusive arrangements", family("'COMBINED_HOUSEHOLD','NOT_AVAILABLE',NULL,NULL,NULL,'One kind of household member at a time.'"), null],
    ["the largest database count as a maximum", family("'OTHER_MEMBERS','AVAILABLE',2147483647,NULL,NULL,NULL"), null],
    ["children not accepted but with a maximum number", family("'CHILDREN','NOT_AVAILABLE',3,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["conditional children with an age range", family("'CHILDREN','CONDITIONAL',NULL,0,12,'With approval'"), "listing_family_facts_limits_check"],
    ["a partner accepted with a maximum number", family("'PARTNER','AVAILABLE',1,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["childcare available with a maximum number", family("'CHILDCARE','AVAILABLE',5,NULL,NULL,NULL"), "listing_family_facts_limits_check"],
    ["conditional childcare without a note", family("'CHILDCARE','CONDITIONAL',NULL,NULL,NULL,NULL"), "listing_family_facts_note_check"],
    ["conditional partner with only a tab and a newline as its note", family(String.raw`'PARTNER','CONDITIONAL',NULL,NULL,NULL,E'\t\n'`), "listing_family_facts_note_check"],
    ["unknown children with a note", family("'CHILDREN','UNKNOWN',NULL,NULL,NULL,'Source is silent'"), "listing_family_facts_note_check"],
    ["not accepted with a note, and support available", `${family("'PARTNER','NOT_AVAILABLE',NULL,NULL,NULL,'Single residents only.'")}; ${family("'REUNIFICATION_SUPPORT','AVAILABLE',NULL,NULL,NULL,NULL", id("ca2"))}`, null],
    ["conditional parenting support with a note", family("'PARENTING_SUPPORT','CONDITIONAL',NULL,NULL,NULL,'Weekly group by referral.'"), null],
    ["the same topic twice for one version", `${family("'CHILDREN','NOT_AVAILABLE',NULL,NULL,NULL,NULL")}; ${family("'CHILDREN','UNKNOWN',NULL,NULL,NULL,NULL", id("ca2"))}`, "listing_family_facts_listing_version_id_topic_key"],
    ["a family fact for a missing listing version", `INSERT INTO listing_family_facts (id, listing_version_id, topic, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'CHILDCARE', 'UNKNOWN', now())`, "listing_family_facts_listing_version_id_fkey"],
  ],
  "typed employment facts": [
    ["conditional overnight shifts without a note", employment("'SHIFT_OVERNIGHT','CONDITIONAL',NULL"), "listing_employment_facts_note_check"],
    ["conditional shifts with only a tab and a newline as the note", employment(String.raw`'SHIFT_EVENING','CONDITIONAL',E'\t\n'`), "listing_employment_facts_note_check"],
    ["conditional shifts with only a no-break, em and ideographic space as the note", employment(String.raw`'SHIFT_WEEKEND','CONDITIONAL',E'\u00a0\u2003\u3000'`), "listing_employment_facts_note_check"],
    ["unknown entry rule with a note", employment("'ENTRY_WITHOUT_JOB','UNKNOWN','Source is silent'"), "listing_employment_facts_note_check"],
    ["available assistance with an empty note", employment("'EMPLOYMENT_ASSISTANCE','AVAILABLE',''"), "listing_employment_facts_note_check"],
    ["not available training with a blank note", employment("'JOB_TRAINING','NOT_AVAILABLE','   '"), "listing_employment_facts_note_check"],
    ["conditional overnight shifts with a condition", employment("'SHIFT_OVERNIGHT','CONDITIONAL','Overnight shifts require staff approval.'"), null],
    ["available weekend shifts with an exception, and no job required, without notes", `${employment("'SHIFT_WEEKEND','AVAILABLE','Weekend shifts end by 10 p.m.'")}; ${employment("'ENTRY_WITHOUT_JOB','AVAILABLE',NULL", id("cb2"))}`, null],
    ["a job required before entry, and unknown variable shifts", `${employment("'ENTRY_WITHOUT_JOB','NOT_AVAILABLE','A job offer is needed first.'")}; ${employment("'SHIFT_VARIABLE','UNKNOWN',NULL", id("cb2"))}`, null],
    ["every topic once for one version", ["ENTRY_WITHOUT_JOB", "SHIFT_EVENING", "SHIFT_OVERNIGHT", "SHIFT_WEEKEND", "SHIFT_VARIABLE", "EMPLOYMENT_ASSISTANCE", "JOB_TRAINING"].map((topic, i) => employment(`'${topic}','AVAILABLE',NULL`, id(`cc${i}`))).join("; "), null],
    ["the same topic twice for one version", `${employment("'JOB_TRAINING','NOT_AVAILABLE',NULL")}; ${employment("'JOB_TRAINING','UNKNOWN',NULL", id("cb2"))}`, "listing_employment_facts_listing_version_id_topic_key"],
    ["an employment fact for a missing listing version", `INSERT INTO listing_employment_facts (id, listing_version_id, topic, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'JOB_TRAINING', 'UNKNOWN', now())`, "listing_employment_facts_listing_version_id_fkey"],
  ],
  "typed transportation facts": [
    ["a charged ride with an amount but no basis", transport("'WORK_RIDES','AVAILABLE','CHARGED',500,NULL,NULL,NULL"), "listing_transport_facts_charge_check"],
    ["a charged ride with a basis but no amount", transport("'WORK_RIDES','AVAILABLE','CHARGED',NULL,'PER_RIDE',NULL,NULL"), "listing_transport_facts_charge_check"],
    ["a charged ride of zero cents", transport("'WORK_RIDES','AVAILABLE','CHARGED',0,'PER_RIDE',NULL,NULL"), "listing_transport_facts_charge_check"],
    ["a charged ride of a negative amount", transport("'WORK_RIDES','AVAILABLE','CHARGED',-5,'PER_RIDE',NULL,NULL"), "listing_transport_facts_charge_check"],
    ["no extra charge with an amount", transport("'TRANSIT_PASS','AVAILABLE','NONE',500,'PER_RIDE',NULL,NULL"), "listing_transport_facts_charge_check"],
    ["an unknown charge with an amount", transport("'TRANSIT_PASS','AVAILABLE','UNKNOWN',500,'PER_RIDE',NULL,NULL"), "listing_transport_facts_charge_check"],
    ["a charge on nearby transit", transport("'NEARBY_TRANSIT','AVAILABLE','CHARGED',NULL,NULL,NULL,NULL"), "listing_transport_facts_charge_check"],
    ["no extra charge on nearby transit", transport("'NEARBY_TRANSIT','AVAILABLE','NONE',NULL,NULL,NULL,NULL"), "listing_transport_facts_charge_check"],
    ["a charge on a refused ride", transport("'WORK_RIDES','NOT_AVAILABLE','CHARGED',NULL,NULL,NULL,NULL"), "listing_transport_facts_charge_check"],
    ["a charge on an unknown pass", transport("'TRANSIT_PASS','UNKNOWN','NONE',NULL,NULL,NULL,NULL"), "listing_transport_facts_charge_check"],
    ["destinations on a refused ride", transport("'WORK_RIDES','NOT_AVAILABLE','UNKNOWN',NULL,NULL,'Anywhere',NULL"), "listing_transport_facts_destinations_check"],
    ["destinations on an unknown pass", transport("'TRANSIT_PASS','UNKNOWN','UNKNOWN',NULL,NULL,'Anywhere',NULL"), "listing_transport_facts_destinations_check"],
    ["blank destinations on an available ride", transport("'WORK_RIDES','AVAILABLE','UNKNOWN',NULL,NULL,'   ',NULL"), "listing_transport_facts_destinations_check"],
    ["tab and newline destinations on an available ride", transport(String.raw`'WORK_RIDES','AVAILABLE','UNKNOWN',NULL,NULL,E'\t\n',NULL`), "listing_transport_facts_destinations_check"],
    ["a conditional ride without a note", transport("'APPOINTMENT_RIDES','CONDITIONAL','UNKNOWN',NULL,NULL,NULL,NULL"), "listing_transport_facts_note_check"],
    ["a conditional ride with a blank note", transport("'APPOINTMENT_RIDES','CONDITIONAL','UNKNOWN',NULL,NULL,NULL,'   '"), "listing_transport_facts_note_check"],
    ["an unknown pass with a note", transport("'TRANSIT_PASS','UNKNOWN','UNKNOWN',NULL,NULL,NULL,'Source is silent'"), "listing_transport_facts_note_check"],
    ["an available ride with an empty note", transport("'WORK_RIDES','AVAILABLE','UNKNOWN',NULL,NULL,NULL,''"), "listing_transport_facts_note_check"],
    ["a paid ride whose amount is not confirmed", transport("'WORK_RIDES','AVAILABLE','CHARGED',NULL,NULL,NULL,NULL"), null],
    ["a $5 ride and a $25 monthly pass", `${transport("'WORK_RIDES','AVAILABLE','CHARGED',500,'PER_RIDE','Work sites within 10 miles',NULL")}; ${transport("'TRANSIT_PASS','AVAILABLE','CHARGED',2500,'PER_MONTH',NULL,'Pass issued after 30 days.'", id("cd2"))}`, null],
    ["a free pass and a weekly charge", `${transport("'TRANSIT_PASS','AVAILABLE','NONE',NULL,NULL,NULL,NULL")}; ${transport("'APPOINTMENT_RIDES','AVAILABLE','CHARGED',1250,'PER_WEEK','Medical offices',NULL", id("cd2"))}`, null],
    ["appointment rides by arrangement, charge unknown", transport("'APPOINTMENT_RIDES','CONDITIONAL','UNKNOWN',NULL,NULL,NULL,'Rides to appointments by arrangement with staff.'"), null],
    ["a conditional charged ride with its condition", transport("'WORK_RIDES','CONDITIONAL','CHARGED',NULL,NULL,'Work sites','By arrangement with staff.'"), null],
    ["nearby transit with a note", transport("'NEARBY_TRANSIT','AVAILABLE','UNKNOWN',NULL,NULL,'Bus stops on the main road','Routes were not checked.'"), null],
    ["a refused ride with a note and no charge", transport("'WORK_RIDES','NOT_AVAILABLE','UNKNOWN',NULL,NULL,NULL,'Residents use the bus.'"), null],
    ["the largest database amount", transport("'WORK_RIDES','AVAILABLE','CHARGED',2147483647,'PER_RIDE',NULL,NULL"), null],
    ["every topic once for one version", ["WORK_RIDES", "APPOINTMENT_RIDES", "TRANSIT_PASS", "NEARBY_TRANSIT"].map((topic, i) => transport(`'${topic}','AVAILABLE','UNKNOWN',NULL,NULL,NULL,NULL`, id(`ce${i}`))).join("; "), null],
    ["the same topic twice for one version", `${transport("'TRANSIT_PASS','NOT_AVAILABLE','UNKNOWN',NULL,NULL,NULL,NULL")}; ${transport("'TRANSIT_PASS','UNKNOWN','UNKNOWN',NULL,NULL,NULL,NULL", id("cd2"))}`, "listing_transport_facts_listing_version_id_topic_key"],
    ["a transportation fact for a missing listing version", `INSERT INTO listing_transport_facts (id, listing_version_id, topic, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'TRANSIT_PASS', 'UNKNOWN', now())`, "listing_transport_facts_listing_version_id_fkey"],
  ],
  "typed accessibility facts": [
    ["an available feature without a scope", access("'ROLL_IN_SHOWER','AVAILABLE',NULL,NULL"), "listing_accessibility_facts_scope_check"],
    ["an available feature with a blank scope", access("'GRAB_BARS','AVAILABLE','   ',NULL"), "listing_accessibility_facts_scope_check"],
    ["an available feature with an empty scope", access("'GRAB_BARS','AVAILABLE','',NULL"), "listing_accessibility_facts_scope_check"],
    ["an available feature with a tab and newline scope", access(String.raw`'SHOWER_SEAT','AVAILABLE',E'\t\n',NULL`), "listing_accessibility_facts_scope_check"],
    ["an available feature with a no-break, em and ideographic space scope", access(String.raw`'SHOWER_SEAT','AVAILABLE',E'\u00a0\u2003\u3000',NULL`), "listing_accessibility_facts_scope_check"],
    ["a conditional feature without a scope", access("'SIGN_LANGUAGE_INTERPRETER','CONDITIONAL',NULL,'Needs three days notice.'"), "listing_accessibility_facts_scope_check"],
    ["a refused feature with a scope", access("'ELEVATOR_ACCESS','NOT_AVAILABLE','Whole building',NULL"), "listing_accessibility_facts_scope_check"],
    ["an unknown feature with a scope", access("'STEP_FREE_ENTRY','UNKNOWN','Entry',NULL"), "listing_accessibility_facts_scope_check"],
    ["a conditional feature without a note", access("'SIGN_LANGUAGE_INTERPRETER','CONDITIONAL','Intake appointments',NULL"), "listing_accessibility_facts_note_check"],
    ["a conditional feature with a blank note", access("'SIGN_LANGUAGE_INTERPRETER','CONDITIONAL','Intake appointments','   '"), "listing_accessibility_facts_note_check"],
    ["an unknown feature with a note", access("'WIDE_BATHROOM_DOORWAY','UNKNOWN',NULL,'Source is silent'"), "listing_accessibility_facts_note_check"],
    ["an available feature with an empty note", access("'GRAB_BARS','AVAILABLE','Resident bathrooms',''"), "listing_accessibility_facts_note_check"],
    ["a refused feature with a blank note", access("'ELEVATOR_ACCESS','NOT_AVAILABLE',NULL,'   '"), "listing_accessibility_facts_note_check"],
    ["an available feature with its scope", access("'GROUND_FLOOR_ACCESS','AVAILABLE','A ground-floor room',NULL"), null],
    ["an available feature with its scope and an exception", access("'GRAB_BARS','AVAILABLE','Resident bathrooms','Not in the shared bathroom.'"), null],
    ["a conditional feature with scope and condition", access("'SIGN_LANGUAGE_INTERPRETER','CONDITIONAL','Intake appointments','Needs three days notice.'"), null],
    ["a refused feature with a reason", access("'ELEVATOR_ACCESS','NOT_AVAILABLE',NULL,'Single-story building.'"), null],
    ["an unknown feature stated explicitly", access("'ROLL_IN_SHOWER','UNKNOWN',NULL,NULL"), null],
    ["every feature once for one version", ["STEP_FREE_ENTRY", "GROUND_FLOOR_ACCESS", "ELEVATOR_ACCESS", "ROLL_IN_SHOWER", "SHOWER_SEAT", "GRAB_BARS", "WIDE_BATHROOM_DOORWAY", "WRITTEN_INSTRUCTIONS", "LARGE_PRINT_MATERIALS", "SIGN_LANGUAGE_INTERPRETER", "TEXT_BASED_CONTACT"].map((topic, i) => access(`'${topic}','AVAILABLE','Throughout the program',NULL`, id(`cf${(i + 16).toString(16)}`))).join("; "), null],
    ["the same feature twice for one version", `${access("'GRAB_BARS','NOT_AVAILABLE',NULL,NULL")}; ${access("'GRAB_BARS','UNKNOWN',NULL,NULL", id("cf2"))}`, "listing_accessibility_facts_listing_version_id_topic_key"],
    ["an accessibility fact for a missing listing version", `INSERT INTO listing_accessibility_facts (id, listing_version_id, topic, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'GRAB_BARS', 'UNKNOWN', now())`, "listing_accessibility_facts_listing_version_id_fkey"],
  ],
  "typed financial assistance facts": [
    ["a documented grant without documentation", aid("'HOUSING_COST_GRANT','AVAILABLE',NULL,NULL"), "listing_aid_facts_documentation_check"],
    ["a documented grant with blank documentation", aid("'HOUSING_COST_GRANT','AVAILABLE','   ',NULL"), "listing_aid_facts_documentation_check"],
    ["a documented grant with empty documentation", aid("'HOUSING_COST_GRANT','AVAILABLE','',NULL"), "listing_aid_facts_documentation_check"],
    ["a documented plan with tab and newline documentation", aid(String.raw`'PAYMENT_ARRANGEMENT','AVAILABLE',E'\t\n',NULL`), "listing_aid_facts_documentation_check"],
    ["a documented plan with no-break, em and ideographic space documentation", aid(String.raw`'PAYMENT_ARRANGEMENT','AVAILABLE',E'\u00a0\u2003\u3000',NULL`), "listing_aid_facts_documentation_check"],
    ["a conditional plan without documentation", aid("'PAYMENT_ARRANGEMENT','CONDITIONAL',NULL,'Agreed with staff at intake.'"), "listing_aid_facts_documentation_check"],
    ["a refused grant with documentation", aid("'HOUSING_COST_GRANT','NOT_AVAILABLE','A county fund',NULL"), "listing_aid_facts_documentation_check"],
    ["an unknown counseling coverage with documentation", aid("'INSURANCE_COUNSELING','UNKNOWN','Counseling visits',NULL"), "listing_aid_facts_documentation_check"],
    ["a conditional plan without a note", aid("'PAYMENT_ARRANGEMENT','CONDITIONAL','A weekly payment plan',NULL"), "listing_aid_facts_note_check"],
    ["a conditional plan with a blank note", aid("'PAYMENT_ARRANGEMENT','CONDITIONAL','A weekly payment plan','   '"), "listing_aid_facts_note_check"],
    ["an unknown option with a note", aid("'INSURANCE_MEDICAL_CARE','UNKNOWN',NULL,'Source is silent'"), "listing_aid_facts_note_check"],
    ["a documented option with an empty note", aid("'INSURANCE_COUNSELING','AVAILABLE','Counseling visits',''"), "listing_aid_facts_note_check"],
    ["a refused option with a blank note", aid("'HOUSING_COST_GRANT','NOT_AVAILABLE',NULL,'   '"), "listing_aid_facts_note_check"],
    ["a documented grant", aid("'HOUSING_COST_GRANT','AVAILABLE','A county rent assistance fund',NULL"), null],
    ["a documented grant with a condition", aid("'HOUSING_COST_GRANT','AVAILABLE','A county rent assistance fund','Applications close in spring.'"), null],
    ["a conditional plan with documentation and condition", aid("'PAYMENT_ARRANGEMENT','CONDITIONAL','A weekly payment plan','Agreed with staff at intake.'"), null],
    ["insurance for named services", `${aid("'INSURANCE_COUNSELING','AVAILABLE','A fictional state plan may cover counseling visits',NULL")}; ${aid("'INSURANCE_MEDICAL_CARE','AVAILABLE','A fictional state plan may cover clinic visits','Coverage depends on the plan.'", id("d12"))}`, null],
    ["a refused grant with a reason", aid("'HOUSING_COST_GRANT','NOT_AVAILABLE',NULL,'No assistance fund.'"), null],
    ["an unknown option stated explicitly", aid("'INSURANCE_COUNSELING','UNKNOWN',NULL,NULL"), null],
    ["every option once for one version", ["HOUSING_COST_GRANT", "PAYMENT_ARRANGEMENT", "INSURANCE_COUNSELING", "INSURANCE_SUBSTANCE_USE_TREATMENT", "INSURANCE_MEDICAL_CARE"].map((topic, i) => aid(`'${topic}','AVAILABLE','Documented in the reviewed listing',NULL`, id(`d2${i}`))).join("; "), null],
    ["the same option twice for one version", `${aid("'PAYMENT_ARRANGEMENT','NOT_AVAILABLE',NULL,NULL")}; ${aid("'PAYMENT_ARRANGEMENT','UNKNOWN',NULL,NULL", id("d12"))}`, "listing_aid_facts_listing_version_id_topic_key"],
    ["a financial assistance fact for a missing listing version", `INSERT INTO listing_aid_facts (id, listing_version_id, topic, state, updated_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'HOUSING_COST_GRANT', 'UNKNOWN', now())`, "listing_aid_facts_listing_version_id_fkey"],
  ],
  "application forms": [
    ["a short-text question", formQuestion("SHORT_TEXT", NO_CHOICES), null],
    ["a single choice with two choices", formQuestion("SINGLE_CHOICE", "ARRAY['Yes, soon','Later']"), null],
    ["a number with bounds and a unit", formQuestion("NUMBER", NO_CHOICES, { cols: ", number_min, number_max, number_unit", vals: ", 1, 52, 'weeks'" }), null],
    ["a short-text question with choices", formQuestion("SHORT_TEXT", "ARRAY['A','B']"), "application_form_questions_type_check"],
    ["a single choice with one choice", formQuestion("SINGLE_CHOICE", "ARRAY['Only']"), "application_form_questions_type_check"],
    ["a question with no choices array", formQuestion("YES_NO_UNSURE", "NULL"), "application_form_questions_type_check"],
    ["a number whose smallest value exceeds its largest", formQuestion("NUMBER", NO_CHOICES, { cols: ", number_min, number_max", vals: ", 10, 2" }), "application_form_questions_type_check"],
    ["number bounds on a yes/no question", formQuestion("YES_NO_UNSURE", NO_CHOICES, { cols: ", number_max", vals: ", 5" }), "application_form_questions_type_check"],
    ["a blank prompt", formQuestion("SHORT_TEXT", NO_CHOICES, { prompt: "'   '" }), "application_form_questions_text_check"],
    ["a prompt with a line break", formQuestion("SHORT_TEXT", NO_CHOICES, { prompt: String.raw`E'Two
lines'` }), "application_form_questions_text_check"],
    ["a sensitive question", formQuestion("SHORT_TEXT", NO_CHOICES, { cols: ", sensitive", vals: ", true" }), "application_form_questions_sensitive_check"],
    ["a draft with a publisher", formDraft(", published_by_id, published_at", `, '${S2}', now()`), "application_form_versions_publication_check"],
    ["a second open version for one program-location", `${formDraft()}; ${formDraft("", "", id("f02"))}`, "application_form_versions_one_open_per_program_location"],
    ["a submission for a draft that is not in review", `${formQuestion("SHORT_TEXT", NO_CHOICES)}; INSERT INTO application_form_submissions (id, form_version_id, submitted_revision, submitted_by_id, submitted_at, content_digest, attestation_confirmed, updated_at) VALUES (gen_random_uuid(), '${FV}', 1, '${S1}', now(), '${"a".repeat(64)}', true, now())`, "error without constraint: an application form submission needs its version in review at the submitted revision"],
  ],
  access_assignment_changes: [
    ["a recorded suspension", change("SUSPENDED", "SUPERVISOR", "Fictional: leave pending review.", false), null],
    ["a restoration that records the authority confirmation", change("RESTORED", "SUPERVISOR", "Fictional: authority checked.", true), null],
    ["an administrator change", change("SUSPENDED", "ADMINISTRATOR", "Fictional: supervisor on leave.", false), null],
    ["a blank reason", change("SUSPENDED", "SUPERVISOR", "   ", false), "access_assignment_changes_reason_check"],
    ["a restoration without the authority confirmation", change("RESTORED", "SUPERVISOR", "Fictional: authority checked.", false), "access_assignment_changes_restore_confirmation_check"],
    ["an actor role that cannot change assignments", change("SUSPENDED", "COIII", "Fictional: not allowed.", false), "access_assignment_changes_actor_role_check"],
    ["editing a recorded change", `${change("SUSPENDED", "SUPERVISOR", "Fictional: leave pending review.", false)}; UPDATE access_assignment_changes SET reason = 'edited'`, "error without constraint: access_assignment_changes is append-only"],
    ["deleting a recorded change", `${change("SUSPENDED", "SUPERVISOR", "Fictional: leave pending review.", false)}; DELETE FROM access_assignment_changes`, "error without constraint: access_assignment_changes is append-only"],
    ["a manager's suspension of a listing editor", providerChange("SUSPENDED", "PROVIDER_MANAGER"), null],
    ["a manager's suspension of intake staff", providerChange("SUSPENDED", "PROVIDER_MANAGER", { group: "INTAKE_STAFF" }), null],
    ["a manager's suspension of another provider manager", providerChange("SUSPENDED", "PROVIDER_MANAGER", { group: "PROVIDER_MANAGER" }), null],
    ["a designated reviewer's restoration of provider access", providerChange("RESTORED", "DESIGNATED_REVIEWER"), null],
    ["a manager's restoration of provider access", providerChange("RESTORED", "PROVIDER_MANAGER"), "error without constraint: access_assignment_changes: provider access is suspended by a provider manager and restored by a designated reviewer"],
    ["a designated reviewer's suspension of provider access", providerChange("SUSPENDED", "DESIGNATED_REVIEWER"), "error without constraint: access_assignment_changes: provider access is suspended by a provider manager and restored by a designated reviewer"],
    ["a supervisor's suspension of provider access", providerChange("SUSPENDED", "SUPERVISOR"), "error without constraint: access_assignment_changes: provider access is suspended by a provider manager and restored by a designated reviewer"],
    ["an administrator's restoration of provider access", providerChange("RESTORED", "ADMINISTRATOR"), "error without constraint: access_assignment_changes: provider access is suspended by a provider manager and restored by a designated reviewer"],
    ["a manager's change to a facility COIII assignment", providerChange("SUSPENDED", "PROVIDER_MANAGER", { facility: true }), "error without constraint: access_assignment_changes: provider authority does not change this assignment"],
    ["a designated reviewer's change to a facility COIII assignment", providerChange("RESTORED", "DESIGNATED_REVIEWER", { facility: true }), "error without constraint: access_assignment_changes: provider authority does not change this assignment"],
    ["a change recorded by the assignment's own holder", providerChange("SUSPENDED", "PROVIDER_MANAGER", { actor: S1 }), "error without constraint: access_assignment_changes: nobody changes their own assignment"],
    ["a facility change recorded by the assignment's own holder", providerChange("SUSPENDED", "SUPERVISOR", { actor: S1, facility: true }), "error without constraint: access_assignment_changes: nobody changes their own assignment"],
    ["a change for a missing assignment", `INSERT INTO access_assignment_changes (id, assignment_id, action, actor_id, actor_permission_group, reason, occurred_at) VALUES (gen_random_uuid(), '${id("ffff")}', 'SUSPENDED', '${S2}', 'SUPERVISOR', 'Fictional.', now())`, "access_assignment_changes_assignment_id_fkey"],
  ],
  capability_delegations: [
    ["a delegation to a COIII facility assignment", delegation(), null],
    ["a delegation with a blank reason", delegation({ reason: "   " }), "capability_delegations_reason_check"],
    ["a delegation to oneself", delegation({ by: S1 }), "capability_delegations_not_self_check"],
    ["a delegation on a supervisor assignment", delegation({ assignment: delegatable("SUPERVISOR") }), "error without constraint: capability_delegations require a COIII facility assignment"],
    ["a delegation on a platform administrator assignment", delegation({ assignment: delegatable("ADMINISTRATOR", "PLATFORM", null) }), "error without constraint: capability_delegations require a COIII facility assignment"],
    ["a delegation for another facility than its assignment", delegation({ assignment: `${otherFacility}; ${delegatable()}`, facility: id("f2") }), "capability_delegations_assignment_id_facility_id_account_i_fkey"],
    ["a delegation for another account than its assignment", delegation({ delegate: S2, by: S1 }), "capability_delegations_assignment_id_facility_id_account_i_fkey"],
    ["a delegation for a missing assignment", `INSERT INTO capability_delegations (id, assignment_id, facility_id, account_id, delegated_by_id, delegated_at, delegation_reason) VALUES (gen_random_uuid(), '${id("ffff")}', '${F1}', '${S1}', '${S2}', now(), 'Fictional.')`, "error without constraint: capability_delegations require a COIII facility assignment"],
    ["two open delegations for one assignment", `${delegation()}; INSERT INTO capability_delegations (id, assignment_id, facility_id, account_id, delegated_by_id, delegated_at, delegation_reason) VALUES (gen_random_uuid(), '${id("c9")}', '${F1}', '${S1}', '${S2}', now(), 'Fictional: again')`, "capability_delegations_one_open"],
    ["a new delegation after a revocation", `${delegation()}; ${revoke(`revoked_by_id = '${S2}', revoked_at = now(), revocation_reason = 'Fictional: revoked'`)}; INSERT INTO capability_delegations (id, assignment_id, facility_id, account_id, delegated_by_id, delegated_at, delegation_reason) VALUES (gen_random_uuid(), '${id("c9")}', '${F1}', '${S1}', '${S2}', now(), 'Fictional: again')`, null],
    ["a revocation with its actor, time and reason", `${delegation()}; ${revoke(`revoked_by_id = '${S2}', revoked_at = now(), revocation_reason = 'Fictional: revoked'`)}`, null],
    ["a revocation without a reason", `${delegation()}; ${revoke(`revoked_by_id = '${S2}', revoked_at = now()`)}`, "capability_delegations_revocation_record_check"],
    ["a revocation with a blank reason", `${delegation()}; ${revoke(`revoked_by_id = '${S2}', revoked_at = now(), revocation_reason = '  '`)}`, "capability_delegations_revocation_record_check"],
    ["a revocation reason without an actor", `${delegation()}; ${revoke("revoked_at = now(), revocation_reason = 'Fictional: revoked'")}`, "capability_delegations_revocation_record_check"],
    ["a revocation before the delegation", `${delegation()}; ${revoke(`revoked_by_id = '${S2}', revoked_at = now() - interval '1 day', revocation_reason = 'Fictional: revoked'`)}`, "capability_delegations_revocation_record_check"],
    ["revoking twice", `${delegation()}; ${revoke(`revoked_by_id = '${S2}', revoked_at = now(), revocation_reason = 'Fictional: revoked'`)}; ${revoke("revocation_reason = 'edited'")}`, "error without constraint: capability_delegations is append-only"],
    ["editing the reason of a delegation", `${delegation()}; ${revoke("delegation_reason = 'edited'")}`, "error without constraint: capability_delegations is append-only"],
    ["changing who delegated", `${delegation()}; ${revoke(`delegated_by_id = '${S1}'`)}`, "error without constraint: capability_delegations is append-only"],
    ["deleting a delegation", `${delegation()}; DELETE FROM capability_delegations`, "error without constraint: capability_delegations is append-only"],
  ],
};

describe("migration rules on PGlite (in-process PostgreSQL engine)", () => {
  let db;

  before(async () => {
    db = await PGlite.create();
    const migrationsDir = path.join(PROJECT_ROOT, "prisma", "migrations");
    for (const name of readdirSync(migrationsDir).filter((n) => /^\d{14}_/.test(n)).sort()) {
      await db.exec(readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8"));
    }
  });

  after(async () => {
    await db?.close();
  });

  async function outcome(sql) {
    await db.exec("BEGIN");
    try {
      await db.exec(BASE);
      await db.exec(sql);
      return null;
    } catch (error) {
      return error.constraint ?? `error without constraint: ${error.message}`;
    } finally {
      await db.exec("ROLLBACK");
    }
  }

  it("applies the migrations", async (t) => {
    const version = (await db.query("select version() as v")).rows[0].v.split(" on ")[0];
    const tables = (await db.query("select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")).rows[0].n;
    const checks = (await db.query("select count(*)::int as n from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace")).rows[0].n;
    t.diagnostic(`engine: PGlite 0.4.3 (${version}, WebAssembly, in-process); ${tables} tables; ${checks} CHECK constraints`);
    assert.equal(tables, 58);
    assert.ok(checks >= 30);
  });

  it("stores DOC numbers as text with leading zeros", async () => {
    await db.exec("BEGIN");
    try {
      await db.exec(BASE);
      assert.equal((await db.query(`select doc_number from accounts where id = '${P1}'`)).rows[0].doc_number, "00123");
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  for (const [group, cases] of Object.entries(GROUPS)) {
    describe(group, () => {
      for (const [description, sql, expected] of cases) {
        it(`${description}: ${expected ? `rejected by ${expected}` : "accepted"}`, async () => {
          assert.equal(await outcome(sql), expected);
        });
      }
    });
  }

  // The profile treats a statement as missing when JavaScript's trim() leaves
  // nothing (src/catalog/profile.js). The database must refuse exactly those
  // statements for stated facts, so a stored fact can never display as blank.
  const trimmed = ["\t", "\n", "\v", "\f", "\r", " ", "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"];
  const kept = ["\u200b", "\u0085", "x", "."];

  it("refuses a stated fact made only of whitespace that the profile's trim() removes, and accepts other characters", async () => {
    for (const ch of [...trimmed, ...kept]) {
      const statement = `${ch}${ch}`;
      const blankToProfile = statement.trim() === "";
      await db.exec("BEGIN");
      let constraint = null;
      try {
        await db.exec(BASE);
        await db.exec(`INSERT INTO listing_versions (id, program_location_id, listing_type, version_number, updated_at) VALUES ('${factVersion}', '${Q1}', 'RESEARCH', 1, now())`);
        await db.query(`INSERT INTO listing_facts (id, listing_version_id, fact_key, state, statement, updated_at) VALUES ($1, $2, 'SERVICES', 'CONFIRMED', $3, now())`, [id("fa1"), factVersion, statement]);
      } catch (error) {
        constraint = error.constraint ?? error.message;
      } finally {
        await db.exec("ROLLBACK");
      }
      const label = `U+${ch.codePointAt(0).toString(16).padStart(4, "0")}`;
      assert.equal(constraint, blankToProfile ? "listing_facts_statement_check" : null, `${label}: the database and the profile agree`);
    }
  });

  // The proposal table's rules are written with \u escapes rather than literal characters. They must still refuse exactly
  // what JavaScript's trim() leaves blank, for the support description and for the conditions of a conditional proposal.
  it("refuses a proposal's support title and conditions made only of whitespace that trim() removes, and accepts other characters", async () => {
    for (const ch of [...trimmed, ...kept]) {
      const text = `${ch}${ch}`;
      const blankToProfile = text.trim() === "";
      const label = `U+${ch.codePointAt(0).toString(16).padStart(4, "0")}`;
      for (const [field, acceptance, expected] of [["support title", "ACCEPTS", "listing_reentry_proposals_support_check"], ["conditions", "ACCEPTS_WITH_CONDITIONS", "listing_reentry_proposals_conditions_check"]]) {
        await db.exec("BEGIN");
        let constraint = null;
        try {
          await db.exec(BASE);
          await db.exec(`${draft().replace("gen_random_uuid()", `'${reviewing}'`)}`);
          const title = field === "support title" ? text : "Fictional confirmation letter";
          const conditions = field === "conditions" ? text : null;
          await db.query(
            `INSERT INTO listing_reentry_proposals (id, listing_version_id, acceptance, conditions, support_source_type, support_title, support_dated_at, proposed_by_id, proposed_at, revision, updated_at)
             VALUES ($1, $2, $3, $4, 'PROVIDER_CONFIRMATION', $5, now(), $6, now(), 1, now())`,
            [proposalId, reviewing, acceptance, conditions, title, S1],
          );
        } catch (error) {
          constraint = error.constraint ?? error.message;
        } finally {
          await db.exec("ROLLBACK");
        }
        assert.equal(constraint, blankToProfile ? expected : null, `${label} as ${field}: the database and the profile agree`);
      }
    }
  });

  it("refuses a confirmed wait one day past the integer column's limit", async () => {
    const result = await outcome(wait("'PHONE_USE','CONFIRMED',2147483648,NULL"));
    assert.equal(result, "error without constraint: integer out of range");
  });

  it("leaves no rows behind", async () => {
    assert.equal((await db.query("select count(*)::int as n from accounts")).rows[0].n, 0);
  });
});
