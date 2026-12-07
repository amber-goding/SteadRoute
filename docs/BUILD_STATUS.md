# Build status

Updated December 7, 2026.

## Current handoff

Participant inquiry and application permission management is implemented on `codex/participant-capabilities`, unstaged, awaiting Codex review. Earlier checkpoints are committed: scoped staff workspaces as `b0fa8fd` (corrected from "unstaged"), professional enrollment and recovery as `8c9d764`, and professional MFA with fictional DOC workstation sign-in merged in `c900664`. Amber selected Wayfinder and deferred styling. Codex implements and Amber runs Git checkpoints.

Amber approved a password-only exception for fictional DOC staff at the simulated facility workstation. Real DOC access policy, managed devices and network controls require agency approval. See [the access decision](DECISIONS.md#doc-facing-capstone-access---december-4-2026).

Amber extended that exception to the one server-designated fictional administrator in the local enrollment demo, so invitations, approval and resets can be tested without an authenticator. See [the decision](DECISIONS.md#designated-demo-administrator-password-only-exception---december-4-2026).

## Participant inquiry and application permission management

Codex review December 7: no blocking finding for the fictional-demo checkpoint. Independently reran `npm run check` in PowerShell (121 syntax checks, valid schema, 699/699 tests). Ran all 16 browser test files in separate Node invocations, one after another: 111/111 passed, zero skipped. This verifies the files individually and does not establish that the combined browser command is stable. Inspected the generated 390 px participant-permission screenshot. Only this status update and trailing whitespace cleanup were added during review; implementation remains unstaged.

- **Delegation.** On the supervisor coverage page, a new **Participant permission management** section lets a facility supervisor authorize or revoke one COIII assignment, each with a required reason. The record (`capability_delegations`) names the assignment, supervisor, time and reasons and is kept after revocation. A COIII assignment alone, a supervisor or an administrator never carries the authority; nobody delegates to themselves, another facility's supervisor cannot act, and only a COIII facility assignment can be delegated (database trigger and composite key). It is unusable while that assignment is suspended, expired or revoked, and returns after an explicit restoration unless revoked (decision recorded for owner review).
- **Management.** `/staff/capabilities/:facilityId` (reached from the workspace list or queue only when delegated): a POST-body lookup of the facility's own participants by name or exact DOC number (name, DOC number, primary COIII and account status only, at most 20), and a participant page showing inquiries and applications separately, each with the participant's permission, the facility setting and whether a new one could be started. Each permission has its own form with a required reason and a hidden revision. Enabling needs an active participant account; disabling never does.
- **Effective ability** (`src/capabilities/effective.js`, reusable): facility setting AND the participant's permission at the CURRENT facility, plus active facility, agency and account. Individual enablement saves but never overrides a disabled facility setting. A missing current-facility record is disabled, and a record at an earlier facility is never read. It covers two submission gates only; consent, drafts, review, provider participation and delivery remain separate.
- **Authorization and concurrency.** Every read and change re-reads the session, account, COIII assignment, delegation and the participant's current facility in the transaction; the URL and form fields name only candidates. Changes are Serializable and compare a per-record revision, so a stale form or concurrent edit loses cleanly (a change to either permission invalidates older forms for both), a no-op change is refused, and one transaction rolls back a failed write. Disabling touches only its own flag and record. Capability changes erase nothing and no draft or existing response exists yet to preserve.
- **Migration** `20261206120000_capability_delegations` (additive): `participant_capabilities.revision`; `participant_capability_changes` gains before-values and a unique per-record revision, a changed-value check and an append-only trigger (existing rows backfilled and tested on populated data); the new delegation table with checks, partial unique index, composite key and triggers. The seed's one capability and change gained the new values. The demo script sets fictional facility settings (Saguaro inquiries on, applications off; Mesquite both on) because facility settings management is not built.

**Verification (PowerShell).** `npm run prisma:generate`; `npm run check`: 121/121 syntax checks, valid schema, **699/699** tests, zero skipped. New: 14 service and HTTP tests in `test/participant-capabilities.test.js` (delegate then independent changes; refusal of undelegated COIIIs, supervisors, administrator, operator, provider and reviewer credentials, other facilities by either URL, participants, forged and absent credentials and outside connections including form posts; per-action, per-participant, per-session form tokens and extra fields; live revocation and suspension; delegation scope and self-delegation; concurrent and stale edits; rollback after a failed write; facility change; effective ability matrix; reasons, attribution and unrelated records; routine identity fields only; expired sessions; closed in production and database modes), 3 backfill tests on populated history (`test/capability-migration.test.js`) and 28 constraint cases in `test/migration-constraints.test.js`. Mutation check (scratchpad, not committed): 13 deliberate defects (COIII alone, revoked or missing delegation, ignored revision, participant's facility unchecked, self or non-supervisor delegation, lost before-values, inactive-account enablement, other permission overwritten, an old facility's record authorizing, facility setting ignored) were each caught; five initially reported as hung under load and each then failed on a real assertion when rerun alone.

**Browser.** New journey `test/browser/participant-capabilities.test.js` through `npm run demo:professionals` (keyboard-only delegation with validation, the COIII's workspace list, search validation and results with no criteria in the address, independent changes, a stale form from a second window, JavaScript off, expired session, revocation and the denied page, a 390 px window with overflow checks). Rendered screenshots of the supervisor page at 1280 px and the participant page at 390 px were inspected (`test-results/browser/`, untracked). One existing locator in `test/browser/staff-workspaces.test.js` now says `.first()` because the seeded COIII's name appears in both coverage sections. **`npm run test:browser` was not clean in this session.** Five consecutive runs of the whole suite (one at concurrency 1, one at 2) each failed 1 to 5 tests, a different set each time, almost all the existing no-JavaScript "focus starts on the error summary" checks in housing search, profile and filter journeys that this slice does not touch; a run without the new file still failed 2. Run one file at a time, all 111 passed (111/111, zero skipped), including both staff journeys and the new one. Likely cause is window focus under load on this machine; it is not diagnosed.

**Limitations.** PGlite only (Serializable behavior on real PostgreSQL or Neon unverified). A participant who leaves a facility and later returns would find that facility's earlier record again, because records are unique per participant and facility; the transfer slice must disable or reset the destination record on arrival (not built here). Lookup is capped at 20 and unpaginated, and sessions end only on the facility pages and `/professional`. No screen reader, physical tablet or volunteer test was run. Not built: actual inquiries, applications, assistance, transfers, task claiming and handoff, facility-wide settings management, identity corrections, account-level suspension and oversight-log access.

**Changed paths.** New: `prisma/migrations/20261206120000_capability_delegations/`, `src/capabilities/effective.js`, `src/staff/capabilities.js`, `src/staff/common.js`, `views/staff/capabilities.ejs`, `capability-participant.ejs`, `delegation-rows.ejs`, `delegation-changes.ejs`, `test/participant-capabilities.test.js`, `test/capability-migration.test.js`, `test/browser/participant-capabilities.test.js`. Modified: `prisma/schema.prisma`, `prisma/seed-data.js`, `scripts/lib/professional-demo.js`, `src/staff/workspaces.js`, `src/routes/staff.js`, `src/routes/professional.js`, `views/staff/coverage.ejs`, `queue.ejs`, `problem.ejs`, `views/professional/workspace.ejs`, `public/css/main.css`, `test/enrollment-fixture.js`, `test/migration-constraints.test.js`, `test/browser/staff-workspaces.test.js`, `README.md`, `docs/PRD.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the permission walkthrough](../README.md#try-participant-inquiry-and-application-permissions).

## Scoped staff workspaces

Committed as `b0fa8fd`. Codex independently reviewed the scoped reads, mutations, workstation gate and assignment history. Reran `npm run check` in PowerShell (115 syntax checks, valid schema, 655/655 tests) and `npm run test:browser` (110/110), all passing with zero skipped. No blocking finding for this fictional workspace checkpoint.

- **Routing.** `/professional` lists only the workspaces the current assignments authorize. A COIII with exactly one facility and nothing else goes straight to that facility's queue. Multiple facilities show a list of authorized facilities only.
- **COIII queue** (`/staff/queue/:facilityId`). The existing read-only fictional examples, labeled as demonstration, with an honest empty state (Mesquite has no example). No claiming or record opening.
- **Supervisor coverage** (`/staff/coverage/:facilityId`). Minimum staff identity and assignment status, suspend and restore COIII assignments, a link into the existing invitation workflow, and recent changes. **Administrator** (`/staff/supervisors`) does the same for supervisors. Both work in the fictional enrollment demo only, behind the approved-workstation gate and the same session.
- **Authorization.** `src/staff/workspaces.js` re-reads the session account in a transaction (`src/auth/professional-actor.js`, shared with enrollment) on every read and change: current assignments and effective dates, account, facility and agency status, credential revision, session limits and password-only eligibility. Scope comes only from the signed-in account's assignments; the URL names a candidate that is re-checked and form fields never name scope. Wrong-facility, wrong-role and self changes return one uniform denial. Changes serialize and compare status, so duplicates and races have one winner. A session that fails verification is ended.
- **History.** Additive migration `20261205120000_assignment_change_history` adds the append-only `access_assignment_changes` table (reason and restoration-confirmation CHECKs, update/delete trigger). Restoration needs a reason and an explicit authority confirmation and never reclaims handed-off work (no tasks exist yet).
- **Not changed.** Supervisor and administrator rank open no applicant, draft, message, attachment or access-log content; a test requests such paths and inspects the pages. The fictional DOC and designated-administrator password exceptions are unchanged, other professionals keep MFA, and the participant activation/reset console still passes its tests.

**Verification (PowerShell).** `npm run prisma:generate`; `npm run check`: 115/115 syntax checks, valid schema, 655/655 tests, zero skipped. `npm run test:browser`: the first full run passed 109/110, with a 5-second navigation timeout in the existing program-comparison journey (not touched here); the full rerun passed 110/110, zero skipped. New automated coverage: 12 tests in `test/staff-workspaces.test.js` (invite → approve → queue routing, authorized-facility lists, cross-facility URLs and changes, spoofed scope and fields, provider/forged/outside credentials, suspension during a live session with unrelated assignments preserved, restoration confirmation, self and cross-role changes, effective dates and account/facility/agency status, expired sessions, form tokens, concurrent changes, applicant-content paths, production/database mode), nine constraint cases for the new table in `test/migration-constraints.test.js`, and one Chrome journey (`test/browser/staff-workspaces.test.js`) through `scripts/professional-demo.js`: keyboard-only suspension with validation, restoration, the denied, ended and expired states, a 390 px window, and JavaScript off. Removing the self-change check and the facility-page match each failed a test. I inspected screenshots of the queue, coverage and validation states at 1280 and 390 px.

**Limitations.** Database behavior and concurrency were checked on in-process PGlite only; Serializable behavior on a real PostgreSQL server or Neon is unverified. The Chrome journey does not assert focus on the error summary, and no screen reader, physical tablet or volunteer test was run. Staff lists assume the fictional demo scale and are not paginated. Sessions are ended by the facility pages and `/professional`; other future pages must reuse `verifiedActor`. Real email, DOC workstation infrastructure and real organizations remain untested. Not built (next candidates): task claiming and handoff, transfers, capability management, identity corrections, account-level suspension and oversight-log access.

**Changed paths.** New: `prisma/migrations/20261205120000_assignment_change_history/`, `src/auth/professional-actor.js`, `src/staff/workspaces.js`, `src/staff/queue-examples.js`, `src/routes/staff.js`, `views/staff/`, `test/staff-workspaces.test.js`, `test/enrollment-fixture.js`, `test/browser/staff-workspaces.test.js`. Modified: `prisma/schema.prisma`, `src/app.js`, `src/routes/professional.js`, `src/routes/demo-staff.js`, `src/auth/professional-enrollment.js`, `scripts/lib/professional-demo.js`, `scripts/professional-demo.js`, `views/professional/workspace.ejs`, `public/css/main.css`, `test/helpers.js`, `test/professional-enrollment.test.js`, `test/migration-constraints.test.js`, `README.md`, `docs/PRD.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the staff workspace walkthrough](../README.md#try-facility-staff-workspaces).

## Professional enrollment and recovery

Codex independently reviewed the administrator exception and reran `npm run check` in PowerShell (108 syntax checks, valid schema, 634/634 tests) and `npm run test:browser` (109/109). Both passed with zero skipped. The designated account, workstation boundary, other-account MFA and reset protections passed. No blocking finding for this fictional-demo checkpoint. Committed as `8c9d764`.

- `npm run demo:professionals` opens the [fictional enrollment walkthrough](../README.md#try-professional-enrollment-and-recovery). It uses the same Express app, Prisma models and migrations with a disposable PGlite database. The separate local entry keeps the existing COIII demo intact. Controlled messages are written to a private per-run mailbox folder.
- Invitation or provider registration → email proof → pending review → explicit scoped grant. Provider authority and legitimacy checks apply to both routes. Exceptions require two different reviewers. Verified intake staff and editors still require the scoped manager’s grant.
- **Designated demo administrator.** The demo script designates the seeded fictional administrator ID. That account signs in with email and password only at the approved local demo workstation. The server requires the exact ID, a fictional account and platform-administrator-only current assignments, at sign-in, on each session read and on each enrollment action. Role alone, a second administrator, the independent operator, providers, reviewers, browser-supplied roles, fields or headers never qualify. `createProfessionalAuth` refuses the exception outside the demo, and normal database mode and production never wire it. Because it has no authenticator, factor recovery is refused for that account. Email recovery by the operator still works.
- Password resets are rate-limited, replace prior links, expire at 15 minutes and revoke sessions while preserving MFA for accounts that have it. Lost authenticator and lost email require independent scoped re-verification. Administrator recovery requires the separately configured operator. Invitation lifetime is a 24-hour demo default.
- Ran `npm run check` (PowerShell) after the administrator change: 108/108 syntax checks, valid schema, 634/634 tests, zero skipped. The same command under Git Bash fails two path-case assertions (`C:` versus `c:`) unrelated to this work. New cases cover the designated administrator: password-only sign-in and enrollment management, MFA retained for a second administrator, the operator, a reviewer and a provider manager, rejection of a forged password-only session row, exception loss when another role is added, supervisor and administrator resets (old sessions, old password and reused link rejected), form fields and headers that do not qualify an account, outside-listener denial with a valid administrator session, and absence in production, database mode, database-mode authentication and the production script start. A mutation that matched any administrator failed two of them. Earlier cases exercised matching authority at issue and redemption, cross-facility denial, simultaneous redemption, suspension, single-use proofs, conditional role grants, no public staff registration, and sensitive changes across active sessions.
- Live email, a real PostgreSQL server, independent verification of real organizations and DOC workstation infrastructure remain untested. The pinned development adapter is `pglite-prisma-adapter@0.7.2`. Registry audit reported three high advisories and one critical advisory in the existing Prisma CLI dependency tree, including `cross-spawn@7.0.6`.
- `npm run test:browser` passed 109/109, zero skipped. Chrome launched `scripts/professional-demo.js`, signed in the designated administrator by password with no authenticator step, invited and approved a fictional supervisor through the private mail preview (pending access blocked first), redeemed a reset with JavaScript off, confirmed the old password and a reused link failed, and confirmed the operator was still sent to authenticator setup. One preceding full run hit an intermittent error-summary focus assertion in housing search; it passed on the full rerun.

## Fictional DOC workstation

- With a local demo staff passphrase configured, the workstation listener (default port 3001) accepts the individual fictional Saguaro COIII password. The ordinary listener (default port 3000) refuses DOC sign-in, queue, console and session requests, including with the same valid session. Both listeners share the in-memory account and sessions. This models the agency access signal on one computer.
- The read-only queue displays only the assigned facility’s example work. Activation/reset remains available in the authorized console. Other professional accounts and database-backed sign-in retain MFA. See [the browser walkthrough](../README.md#try-fictional-doc-workstation-sign-in).
- `npm run check` passed 101 syntax checks, Prisma validation and 621/621 tests. The normal-startup test signed in on one listener and replayed that session on the outside listener. Tests covered direct cross-facility requests, assignment changes, protected actions, session expiry and provider MFA. No real DOC integration or database change in this slice.
- `npm run test:browser` passed 108/108 on the full rerun. The workstation journey included same-browser outside denial at 320 px without JavaScript and 1280 px with JavaScript. The first run passed 107/108 with a timeout in the participant inactivity-message check.

## Professional sign-in and MFA

- A verified professional with an active assignment enters the organizational email and password. Confirming the manually entered authenticator setup key opens the workspace and shows eight single-use recovery codes once. Later sign-ins require the password plus an authenticator or unused recovery code. Challenges expire after five minutes or five failures. A successful authenticator step is accepted once per account.
- Sessions expire after 15 idle minutes or eight elapsed hours, with a one-minute warning in browsers with JavaScript. The server rechecks current assignments, account status and credential revision. The fictional enrollment console uses the workstation session described above.
- The additive migration stores encrypted authenticator secrets and digests for challenges, sessions and recovery codes. OTPAuth 9.6.0 is pinned. The local demo uses an in-memory credential and key. Database mode uses a separate stable encryption key. The seed still grants no professional sign-in credentials.

**Verification.** Ran `npm run prisma:generate`, `npm run check` (100 syntax checks, valid schema, 616/616 tests) and `npm run test:browser` (108/108). Chrome exercised keyboard setup and sign-in, sign-out and back navigation at 320 and 1280 px, and the warning and expiry with JavaScript. The normal development entry point passed the fictional sign-in and gated console smoke check. All three targeted Prisma authentication tests passed after applying all eleven migrations to fresh disposable PGlite. Real PostgreSQL, physical authenticator-app testing, professional invitations, email resets, independently verified recovery and configurable timeouts remain pending.

**Try DOC sign-in.** See [the fictional workstation walkthrough](../README.md#try-fictional-doc-workstation-sign-in).

## Staff-assisted participant activation and reset

- The local fictional Saguaro COIII console requires its own passphrase. The issuer checks the staffer's active facility assignment and recorded identity confirmation before issuing a code for a participant at that facility. `0010B` starts pending in the demo and chooses a password through the participant form.
- Activation expires at 24 hours and reset at 15 minutes. Replacement cancels the previous code. Five wrong attempts close the code and preserve account access. Successful redemption consumes the code. Reset changes the password and ends existing sessions atomically. An in-progress sign-in with a retired password hash cannot create a new session.
- The additive migration stores code digests, expiry, attempts, outcome and staff assignment attribution. Codes and passwords stay out of URLs and logs. The local blocklist covers a pinned snapshot of 9,916 public common and breached entries. No network lookup runs during password selection.

**Verification.** Ran `npm run prisma:generate`, `npm run check` (92 syntax checks, valid Prisma schema, 604/604 tests), and `npm run test:browser` (106/106). Chrome covered activation and reset at 320 px with JavaScript off and 1280 px with JavaScript on. A separate smoke check started the normal development entry point and authenticated the fictional staff console. Both targeted Prisma authentication suites passed on fresh disposable PGlite after applying all ten migrations. Real PostgreSQL and Neon verification remain pending.

**Try it.** Follow [the fictional activation and reset walkthrough](../README.md#try-fictional-staff-assisted-activation-and-reset). The staff console requires a signed-in fictional COIII at the approved demo workstation. Demo state resets when the server restarts.

## Participant sign-in and sessions

- Facility links set the issuing agency. The server checks the current facility, participant account activation and status on sign-in, and checks current eligibility on workspace requests. The two fictional agencies share DOC number `0007A` and have different, optional local passphrases.
- Participant sessions expire after 5 idle minutes or 2 elapsed hours. Chrome shows the one-minute warning with JavaScript. The Continue action renews only idle time. Sign-out revokes the server session, and replaying its cookie fails. The participant pages are uncached and sign-in and session actions carry form-specific request tokens.
- Database mode stores password hashes, session digests and attempt counters using the additive participant-access migration. Demo mode keeps that state in memory and loses sessions on restart. The standard seed still grants no sign-in access. Guessing is limited per agency and DOC number and per network address in 15-minute windows. Revisit the network limit with trusted proxy settings before hosting.

**Verification.** Ran `npm run prisma:generate`, checked the migration against Prisma's generated SQL, and ran `npm run check` (84 syntax checks, valid schema, 591/591 tests). Ran `npm run test:browser` (104/104), including keyboard sign-in and sign-out at 320 and 1280 px with JavaScript on and off, back navigation after sign-out, and the warning and timeout at 390 px with JavaScript. The targeted Prisma test passed on fresh disposable PGlite after applying all nine migrations. It verified agency and facility scope, stored session digests, attempt limits, idle and absolute deadlines, suspension, facility changes and sign-out. Its fixture transaction rolled back. No real PostgreSQL or Neon run.

**Try it.** See [the fictional access walkthrough](../README.md#try-fictional-participant-access). Keep demo passphrases in local `.env`. Without JavaScript the server still enforces expiry and accepts form actions, while the timed on-page warning needs JavaScript.

## Program comparison

- Results cards toggle comparison selections. Selecting a fourth opens a form with three explicit replacement choices and a cancel action. Selections keep their order, survive filter changes and remain removable when outside current filters.
- The comparison shows costs, eligibility, rules, services, accessibility, financial assistance, intake and review provenance. It uses side-by-side columns on wide screens and stacks by topic on narrow screens. Program profiles are available from the comparison and return to it.
- The server validates the current visibility of each listing, including the day-60 cutoff. An unavailable selection is dropped with a notice. Search criteria and selected IDs travel in form bodies. Navigation uses the applied search and selections remain temporary.

**Verification.** `npm run check` passed 574/574 (75 syntax checks and a valid Prisma schema). `npm run test:browser` passed 99/99, including four comparison journeys at 320, 390 and 1280 px with JavaScript on and off. Checked keyboard focus on the replacement prompt and return to results, two and three columns, phone stacking, cancel and replace, and the profile round trip. Inspected the rendered desktop and phone comparison and the replacement prompt. A disposable database smoke test applied all eight migrations and seeded PGlite, matched comparison output to the demo, restored the selected programs and sort after replacement, and hid expired listings on day 60. Real PostgreSQL remains unverified.

**Try it.** Run `npm run dev` and search **86442** within **25 miles**. Choose **Compare** on Canyon Path, Riverbend and Desert Crossing, then on Mesa Grove. Choose **Keep current selections** or replace one program. Select **Compare selected**, then **Back to results** to see the same filters, sort and selections.

## Financial assistance checkpoint

Committed as `b007b85`. Codex independently verified `npm run check` (571/571), `npm run test:browser` (95/95), and 35/35 targeted Prisma tests on fresh PGlite, with two seed runs and verification.

The three existing concepts remain available on [the local review page](design-concepts/index.html). The Wayfinder decision is recorded in `docs/DECISIONS.md`.

## A walkthrough to try (one browser walkthrough)

Run `npm run dev` and open `http://127.0.0.1:3000`. If a dev server is already running there, restart it; the code changed. The same journey is automated in `test/browser/aid-filters.test.js` (keyboard only, desktop and 390 px, JavaScript on and off).

1. Enter **86442**, choose **Within 25 miles** and select **Search programs**. Four fictional programs appear.
2. Open **Financial assistance** (Tab to its summary, press Enter), tick **Insurance for counseling** and apply. Nothing matches: no reviewed listing confirms counseling coverage. The counted choices include "Also show programs whose financial assistance details are not confirmed (4 published programs)".
3. Tick **Also show programs whose financial assistance details are not confirmed** and apply. All four appear, each flagged "Financial assistance details not confirmed for insurance for counseling." Canyon Path's and Desert Crossing's rows read "Insurance for counseling: Not yet confirmed", matching their reviewed wording.
4. Untick counseling, tick **Housing-cost grant or assistance** and apply. Every card is flagged for housing-cost assistance, and each weekly cost is as listed (Desert Crossing still $210 a week).
5. Select **View program** on Desert Crossing. Under **Costs**, "Financial assistance in the reviewed listing" lists the five options in two groups, all not yet confirmed, beside the reviewed Insurance and Housing-cost assistance rows, with a note that a documented option does not guarantee funding or coverage. The page never shows your choices. Select **Back to results**: the same four programs, the grant choice, the inclusion box and the open disclosure return, and focus lands on Desert Crossing's card.

Positive cases (a documented grant, a payment plan, insurance for named services, and a documented grant that still cannot rescue an over-budget program) need facts the demo lacks. The tests show them on clearly fictional records.

Manual: I inspected the rendered desktop results page and the 320 px panel (`test-results/browser/`, untracked): the panel, flags, card rows and applied summary read correctly and nothing overflows. No screen reader, physical tablet or volunteer test was run.

## Slice 8 outcome

- **Typed, version-scoped financial assistance facts** (PRD sections 8, 10 and 16). The additive migration `20261204030000_listing_aid_facts` holds one row per listing version and option, each AVAILABLE, NOT_AVAILABLE, CONDITIONAL (with a note) or UNKNOWN (a missing row is unknown). The five options are independently selectable:
  - **Help with housing costs:** Housing-cost grant or assistance; Payment arrangement.
  - **Insurance for named services:** Insurance for counseling; Insurance for substance use treatment; Insurance for medical care.

  **Every AVAILABLE or CONDITIONAL fact must state what the reviewed listing documents** (the grant or arrangement, or what the insurance may cover), by a CHECK constraint, so an option is never shown without its documentation. A conditional fact also needs its condition. Committed migrations, reviewed statements and fictional labels are unchanged.
- **The request.** Five checkboxes in a collapsible **Financial assistance** section, plus **Also show programs whose financial assistance details are not confirmed**. Nothing is typed: no income, plan or insurer is collected.
- **Matching uses typed values only.** Every selected option needs a confirmed AVAILABLE fact. A confirmed NOT_AVAILABLE always excludes, even with unconfirmed details included. Unknown or conditional facts need the inclusion box, and each included card is flagged naming the options that remain unconfirmed. The documentation and note are shown, never matched.
- **The options are independent**, each tested:
  - a payment plan never satisfies a grant requirement;
  - insurance for counseling never satisfies a housing-cost assistance requirement, a payment arrangement, or insurance for another service.
- **Aid never touches cost or budget.** The weekly cost, the budget match and the cost sort ignore assistance. A program over budget stays out of strict results however much aid is documented, with or without the inclusion box (tested: a $210 Desert Crossing with a documented grant fails a $209.99 budget and matches $210 on housing cost alone).
- **One attribution everywhere.** Results, profiles, the filter panel and the README all say the same thing: an option documented in the reviewed listing does not guarantee that a person would receive funding or coverage, and does not change the listed housing cost or the budget match. Cards say "Documented in the reviewed listing", never "covered" or "approved" (a test rejects those words, and a mutation that changed the wording was caught).
- **Integration.** Apply, Cancel, validation (typed choices and last results kept beside another field's error), counted broadening (include unconfirmed details, and remove each option separately), sorting and the profile round trip carry the choices. Cards show a row per selected option; profiles gain "Financial assistance in the reviewed listing" in the Costs section, in two groups, beside the preserved reviewed wording.
- **Temporary.** Choices live only in the POST body and the hidden applied field. They are not in URLs or logs (tested), searching only reads (tested with a read-only stand-in), and profiles render program facts only.

## Implementation choices in this slice (for review)

1. **The topic family is called "aid"** (`AidTopic`, `listing_aid_facts`), so it never collides with the existing employment assistance topic.
2. **Insurance is one option per named service**, three of them (counseling, substance use treatment, medical care), because the PRD asks for insurance for specific services. The set is bounded and easy to extend with a migration.
3. **Documentation is mandatory on a documented or conditional option.** The prompt asks that the specific services insurance may cover be shown, so the database refuses a documented option without a statement of what the reviewed listing documents.
4. **No aid is stated in the seed.** The reviewed wording confirms none: Canyon Path's insurance statement says coverage for services is not confirmed and its housing-cost assistance is unknown, and Desert Crossing's says counseling coverage is not confirmed. The seed holds three explicit UNKNOWN rows for exactly those gaps, and the seed test fails if any seeded fact states an option.
5. **Request limits re-measured, unchanged.** The largest valid form is 53 fields (54 with an invalid Just me, limit 64); the worst-case saved search is **1,337 characters** (limit 1,800, 463 spare); the body is 1,977 bytes, or **3,221 worst case**, against the unchanged 4 KB limit (875 spare). Nothing was raised, and the unit test still requires headroom. This is the last filter group, so later work should not need more.
6. **The stale results hint now reads "Filters for eligibility are planned for a later version."** Two earlier route tests asserted the old sentence and were updated.
7. **Existing tests changed only where they hard-coded old shapes or wording:** the profile row shape, the form values, the table count (21), the stale hint, and the family browser test's disclosure locator (now excludes the financial assistance disclosure too).

## Changed paths since `6b7f386`

- **New:** `prisma/migrations/20261204030000_listing_aid_facts/migration.sql`, `src/catalog/aid.js`, `test/catalog-aid.test.js`, `test/aid-filter-routes.test.js`, `test/browser/aid-filters.test.js`.
- **Modified:** `prisma/schema.prisma`, `prisma/seed-data.js`, `prisma/seed-apply.js`, `scripts/lib/seed-report.js`; `src/catalog/search.js`, `format.js`, `listing-record.js`, `profile.js`, `demo-catalog.js`, `database-catalog.js`; `src/routes/search.js` and `programs.js`; `views/partials/policy-filters.ejs`, `result-card.ejs`, `views/results.ejs`, `views/program.ejs`; `README.md` and this file; tests `catalog-profile`, `catalog-waits`, `accessibility-filter-routes`, `transport-filter-routes`, `migration-constraints`, `seed-data`, `seed-report`, `db/foundation` and `browser/family-filters`.

## Verification (commands actually run on the final code)

All runs used PowerShell from `C:\Users\amber\Desktop\Projects\SteadRoute`, after `npx prisma generate`.

- **`npm run check`:** 70/70 files pass syntax checking, the schema is valid, and `npm test` passes **571/571** (0 failed, 0 skipped), up from 519 at the accessibility checkpoint:
  - 16 unit tests (`catalog-aid`): five options in two groups worded as documentation; unknown handling; documentation and condition kept and dropped correctly; **Canyon Path's and Desert Crossing's service coverage staying unknown**; **a payment plan never satisfying a grant requirement**; **insurance for counseling never satisfying housing-cost assistance**; **documented aid never bringing an over-budget program into strict results or changing a cost**; documented options from fictional records; every combined option and independence; typed facts only; parsing; the applied round trip; the largest combined form with headroom; broadening; wording;
  - 11 HTTP tests (`aid-filter-routes`) on the demo and on fictional test records, including the three negative cases and the budget, the largest form through a profile and back, and no choices in logs;
  - 22 migration rules for the documentation, note and duplicate rules;
  - 3 seed consistency tests; the older tests listed above were adjusted.
- **Mutation check (scratchpad, not committed):** 22 deliberate defects (a conditional or unknown option counted as confirmed, a refusal not excluding, an undocumented option trusted, a payment plan or counseling insurance satisfying a grant, counseling insurance satisfying treatment insurance, a documented grant or the inclusion box letting an over-budget program through, documentation dropped, an option worded as "Covered", flag names dropped, the inclusion box or an option not carried, superseded rows used, and either request limit reverted) were each caught by the tests; none survived.
- **`npm run test:browser`:** **95/95** in headless Chrome, up from 87. Four keyboard-only journeys (1280 and 390 px, JavaScript on and off) follow the walkthrough, including opening the disclosure with Enter, the pending-change status only with JavaScript, the profile not echoing the choices, and Back to results restoring them with focus on the card. Layout checks of the open section at 320 and 1280 px (no overflow, targets at least 44 px, six checkboxes and nothing typed), a navigation audit with no choices in any URL, and no external requests or console errors.
- **Database tests without a database:** `node --test "test/db/*.test.js"` (no `.env`) skipped all **57** (4 new). `npm run test:db` still cancels because the local `.env` holds a placeholder `TEST_DATABASE_URL` (see Known gaps).

Database checks on a freshly started stand-in, stopped afterwards (PGlite 0.4.3 over `pglite-socket`, Prisma 7.10.1, two new in-memory databases on localhost ports 55432 and 55433, one pg connection per pool):
- `prisma migrate deploy` applied all eight migrations to both.
- **35/35 affected Prisma tests pass** (search catalog, profiles, waits, family, employment, transportation, accessibility, financial assistance and seed report), including 4 new: database and demo give identical financial assistance facts and results for four requests, with every seeded option unknown; fictional rows written through Prisma prove documented, conditional and refused options, the plan-versus-grant and counseling-versus-housing separations, and the budget; only the displayed version's facts apply; eight invalid rows and a duplicate option each fail the named constraint.
- `prisma db seed` twice, then `scripts/verify-seed.js` (with the one-connection preload): idempotent (3/3 financial assistance rows, 3 in the table; the other fact counts unchanged) and verification passed.
- **Demo and database parity over HTTP:** with `CATALOG_SOURCE=database` on port 3126, **66 of 66** searches were identical card by card to the in-memory demo (the earlier 57 plus 9 financial assistance cases, including a strict budget with a grant requirement and the largest combined form).

## Known gaps and limitations

- **Pre-existing test sensitivity.** Two `test/config.test.js` cases fail when Node starts with a lowercase drive letter in the working directory (`c:\…`, as the Bash tool does). They pass from PowerShell (`C:\…`). Unrelated and unchanged.
- **No real PostgreSQL run.** Nothing has run against real PostgreSQL or Neon. The older constraint tests in `npm run test:db` still share one client and have not run on the stand-in.
- **`npm run test:db` and the local `.env`.** The untracked `.env` holds a placeholder `TEST_DATABASE_URL`, so `npm run test:db` cancels rather than skips. Remove that line or point it at a disposable database. The untracked file was not edited.
- **No aid or coverage is confirmed in the demo.** The seed states only what its reviewed wording supports, which is none; fictional test records cover every positive and refused case.
- **Documentation is text.** What a listing documents is shown and never evaluated. The filters do not test eligibility, funding amounts, waitlists, income limits, or which insurers or plans are accepted, and they never estimate an out-of-pocket cost.
- **Three named services only.** Insurance is limited to counseling, substance use treatment and medical care; adding a service needs a migration.
- **Typed facts and reviewed statements are entered separately.** The seed test keeps fixtures aligned; milestone 4 editing must keep them consistent, and must keep documentation to what the source supports.
- **All milestone 2 filter groups are built.** Remaining milestone 2 work: comparison of up to three programs, and saves (which depend on sign-in in milestone 3). Eligibility filters are still planned for later.
- **Carried forward:** scopes and documentation are shown, not evaluated; accessibility is not a conformance claim; routes are never evaluated and transport charges are displayed, not compared; exceptions in employment and family notes are displayed, not evaluated; combined-household facts must be entered explicitly; a program covering only part of a child age band is only ever unconfirmed.
- **No SQL push-down.** Filters run in the application after the publication query.
- **A very long filter panel.** All five sections are collapsible, but the panel is long on narrow screens; provisional styling that the later visual selection should address.
- **Workflows not built:** questions, applications, saves, reporting and sign-in.
- **POST trade-offs.** Results and profiles opened from results cannot be bookmarked, and reloading asks to resend the form.
- **Seeded fixtures expire in a database** on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI).
- **Browser coverage** is desktop Chrome emulation only.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Codex reviews the participant permission slice and Amber checkpoints the branch. Re-run `npm run test:browser` on a quiet machine to confirm the unrelated focus flakiness.
2. Candidate next slices, one at a time: participant transfers (must reset the destination record and re-enable; keep one pending request and the receiving supervisor's limited view), task claiming and handoff, or facility-wide settings management with history.
3. Verify the migrations and database-backed flows on an authorized PostgreSQL test database when available.

Not authorized by this slice: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

## Milestone 2, slice 7 (committed as `6b7f386`)

Accessibility filters: typed, version-scoped accessibility facts (`listing_accessibility_facts`) for step-free entry, ground-floor access, elevator access, four bathroom features and four communication accommodations, each an independent yes/no choice about a feature that must match a confirmed fact; every confirmed feature states its scope, attributed to the reviewed listing on results, profiles and in the README; a ground-floor room never implies a step-free route or an elevator, and step-free entry never implies a bathroom feature; no diagnoses or condition questions. Verified before the checkpoint: 519/519 tests, 87/87 browser checks, 31/31 Prisma tests on fresh PGlite, 57 parity searches, and the wording fixes. The full record is in this file as committed in `6b7f386`.

## Milestone 2, slice 6 (committed as `72b8be4`)

Transportation filters: typed, version-scoped transportation facts (`listing_transport_facts`) for work rides, appointment rides, a transit pass and nearby public transit, each an independent yes/no choice that must match a confirmed fact; reviewed optional charges, destinations and restrictions shown beside the fact and kept out of the weekly cost, with an unknown price never shown as free; Desert Crossing's paid work rides matching with an unknown amount, Canyon Path's rides by arrangement needing explicit inclusion, and Riverbend's nearby transit leaving a pass unconfirmed. Verified before the checkpoint: 469/469 tests, 79/79 browser checks, 27/27 Prisma tests on fresh PGlite, 47 parity searches. The full record is in this file as committed in `72b8be4`.

## Milestone 2, slice 5 (committed as `34f73e1`)

Employment filters: typed, version-scoped employment facts (`listing_employment_facts`) for entry without a job, evening, overnight, weekend and variable shifts, employment assistance and job training, each a yes/no choice that must match a confirmed fact; a confirmed "no" always excludes; unknown or conditional facts only by explicit, marked inclusion; entry and shifts independent of the Work waiting period; Desert Crossing's immediate work matching while its approval-only overnight shifts stay unconfirmed. The results-page wording was corrected to "confirmed information in the reviewed listing" after review. Verified before the checkpoint: 408/408 tests, 71/71 browser checks, 23/23 Prisma tests on fresh PGlite, 36 parity searches. The full record is in this file as committed in `34f73e1`.

## Milestone 2, slice 4 (committed as `d4f527f`)

Household and family support filters: typed, version-scoped family facts (`listing_family_facts`) for who may live with a resident overnight (alone, children by confirmed number and age range, a partner, other members, and a confirmed combined-household fact with a shared limit) and for childcare, parenting and reunification support. Counts use the database integer range; a child age band fully inside the range is confirmed, partly inside is unconfirmed and outside is excluded; separate permissions never confirm living together; a confirmed "no" always excludes. Codex's review findings were repaired and independently verified before the checkpoint (365/365 tests, 63/63 browser checks, 19/19 Prisma tests on fresh PGlite, 24 parity searches). The full record is in this file as committed in `d4f527f`.

## Milestone 2, slice 3 (committed as `e01cfcc`)

Waiting-period and intake filters: typed, version-scoped waits (`listing_wait_periods`) for work start, personal outings, visitors and phone use, each the person's own inclusive maximum in whole days (0 = immediately, blank = any wait, up to the PostgreSQL integer limit), matched only against confirmed days; unknown, conditional and indefinite waits only by explicit, marked inclusion; Desert Crossing's immediate work kept separate from its overnight-shift note; **Accepting applications only** matching that status alone. Codex independently verified the repaired state on December 3: 304/304 tests, 55/55 browser checks and 13/13 affected Prisma tests on fresh PGlite, with seed runs, verification and 14 HTTP cases on both catalog sources. The full record is in this file as committed in `e01cfcc`.

## Milestone 2, slice 2 (committed as `644c1af`)

Program profiles and sort choices (wireframes 02 and 04):
- **Profiles.** One profile per program-location at `/programs/<program-location ID>`, with seven sections and section links, built from reviewed fictional facts (`listing_facts`) with explicit unknowns.
  - Costs, the listing type, intake status, the recorded review date and the last confirmation are shown separately.
  - Evidence is limited to the displayed version, with internal excerpts and confidential locations never loaded.
  - External references appear as plain text.
  - The questions, applications and reporting wording keeps the channel settings, intake and permissions independent.
- **Visibility.** Direct requests use exactly the search visibility rule (published, Arizona, exact day 60), and everything else gets the same 404.
- **Sort choices.** An automatic order (nearest first with a destination, otherwise program name), labeled as automatic. Explicit choices are program name, weekly cost (the budget's weekly amount, unknown last) and most recently reviewed (`reviewedAt`, unknown last). Ties break by name, then ID.
- **Navigation.** View program and Back to results are POST forms that restore filters and sort without criteria in URLs.

Codex independently verified the repaired state on December 3: 246/246 tests, 41/41 browser checks, and on a fresh PGlite database both migrations, eight targeted Prisma tests, two seed runs, seed verification and database/demo HTTP parity. The full slice record and repairs are in this file as committed in `644c1af`.

## Milestone 2, slice 1 (committed as `d6282ca`)

Public housing search and results (wireframes 01 and 02):
- A search-first homepage and a results page, with city/ZIP reference points and a 5, 10, 25 or 50 mile radius (approximate straight-line distance).
- A strict weekly budget using the PRD conversions; unknown and conditional costs are included only on request and are marked.
- Explicit Apply and Cancel, preserved criteria on errors, and user-chosen broadening with counts.
- Exact day-60 freshness at the search action for both listing types.
- Criteria only in POST bodies, and demo and database catalog sources with the same public listing shape.

Codex independently verified the repaired state: 192/192 tests, 25/25 browser checks, and 3/3 Prisma search tests on PGlite. The full slice record, review repairs and verification are in this file as committed in `d6282ca`.

## Milestone 1 (committed as `0055b12`)

Foundation:
- Express 5.3/EJS 7 application with validated configuration, a truthful health check, and safe 404/403/500 pages.
- Workspaces closed to every request.
- Security headers, log privacy (no error messages or query strings), and private storage validated by its physical location.
- Prisma 7.10.1 schema and migration for the people, scoped-access and catalog tables, with 35 CHECK constraints and partial unique indexes. These enforce DOC identity, role and scope validity, grant attribution with a single bootstrap grant, unknown values never becoming zero, research listings staying closed, and one published version per program-location.
- A repeatable, fictional-only seed with a fixture-scoped verification report.

Codex independently verified the final state: 130/130 tests, 9/9 browser checks, and Prisma migration plus seed repeatability on PGlite. The full review and repair record is in this file as committed in `0055b12`.

## Verification recorded by the preview milestone

- Ran `Get-Location`, `git status --short --branch`, `rg --files`, `node --check docs/design-concepts/catalog.js`, `node --check docs/design-concepts/preview.js` and `git diff --cached --name-only`. Both preview scripts passed syntax checking.
- Ran temporary browser checks with `node $taskFile`, using installed Chrome and bundled Playwright to open the local HTML files directly. All three directions passed layout and interaction checks at 1440×900, 768×1024, 390×844 and 320×740. The inspected search, results, comparison, detail, saved, empty and replacement states had no horizontal overflow. No external resource requests or page errors were observed in the tested flows.
- Exercised pending/apply/cancel, invalid destinations, strict budgets, explicit inclusion of unknowns, two- and three-program comparisons, fourth-choice cancellation/replacement, cost sorting, return navigation, temporary saves, source expansion and closed inquiry/application controls. Checked Tab, Enter, Space and Escape, skip navigation, visible focus and focus after closing a dialog. Sampled search text/background pairs met 4.5:1 and measured search/navigation controls were at least 44 CSS pixels high on desktop and phone.
- Visually inspected rendered desktop and phone captures of search, results, comparison and detail for all three directions. At phone widths the extra filter panel collapses and comparisons stack by topic. These are browser-emulation and design checks. Volunteer usability, assistive-technology testing, physical tablets, server permissions and integrations remain unverified.
