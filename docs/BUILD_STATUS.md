# Build status

Updated December 17, 2026.

**Local landing and comparison polish** (`codex/landing-comparison-polish`). Refined landing typography, spacing and motion. All 23 current listings have distinct illustrative homes across results, profiles and comparison. Results update the selection in place, with a comparison shortcut and fourth-choice dialog. Full-page POST remains available without JavaScript. Comparison aligns facts by label.

Verified 63/63 via `node --test --test-concurrency=2 --test-skip-pattern="adding the additional listings to a hosted fictional baseline" test/seed-showcase.test.js test/comparison-routes.test.js test/design-tokens.test.js test/landing.test.js test/search-routes.test.js test/browser/comparison.test.js test/browser/landing.test.js`. Inspected Chrome at 1366 and 390 px using the extended fictional catalog. No hosted changes or live database tests. Future unassigned locations share fallback artwork. Next up is owner review before release.

## Current handoff

**December 16 · facility review coverage.** cfe313a verified on both services, smoke 12/12. Neon fictional migration 47 preflight and deploy passed. Replaced sample tasks on the scoped DOC queue with real counts. Question and application review ownership is revision-checked, with COIII takeover, supervisor reassignment, prior-owner notice while open, preserved deadlines, no silent reclaim after suspension, and no access by ownership. One-day reminders, two-day supervisor escalation and five-day intake receipt reminders appear in-app on page load. No email. Prisma validate and generate, focused node --test (9/9 including local rehearsal, staff, inquiry and application Chrome tests), and node scripts/workspace-preview.js --check all passed locally through placement with transportation pending. No full suite or multi-connection test.

**Next.** Owner completes private web administrator sign-in and authenticator setup. Follow /demo-presenter/workspaces to enroll fictional staff and providers, grant review and capability permissions, activate the participant, enable submission settings and publish the form. Test hosted roles independently. Still open are ongoing conversation threads and reconsideration, follow-up scheduling, assistance and attachments, facility transfers, catalog operations and reporting, retention, broader security and accessibility validation and real integration approvals. Earlier entries below are checkpoint history.

**December 16 · returned questions.** Both services live on 4d8f9c5, hosted checks 12/12. Migration 46 rolled back in preflight then applied on fictional Neon. Returned questions can start or resume a private linked correction. The original stays immutable. Normal permissions, new consent and DOC submission required. Withdrawn undelivered or formally closed questions no longer block another draft. Focused node --test inquiry-drafts + browser/inquiry-review-decisions 16/16 including fresh approval with no automatic submission. Inquiry decisions and initial browser test 14 pass, one PostgreSQL-only concurrent test skipped. No live credentials used. Next replace sample tasks and surface review deadlines.

**December 16 · submission settings.** Both services live on 090bfe6, 12/12 read-only checks. Migration 45 tested in rollback and applied to fictional Neon. Supervisor coverage and manager program overview now have Submission settings with independent switches, revision checks, a required reason and an assignment-linked change record. No existing settings were changed. Focused node --test selection covered settings, manager visibility, token checks, hosted presenter and two Chrome flows (six named cases passed, plus a file with no matching cases). No hosted sign-in test. Next connect returned questions to correction.

**December 16 · delivered withdrawal.** 6a14a29 was live on both entries with 12/12 smoke checks. Migration 44 validated in rollback and applied on fictional Neon. Participant request → channel-authorized COIII notice → intake acknowledgment → coordinated closure now covers applications and questions. The closed application stays immutable and leaves the active uniqueness rule. Confirmed placement remains separate. Added private presenter setup and walkthrough guides. Prisma validate and generate succeeded. Focused node --test provider-delivery withdrawal, program responses and exact-offer cases plus browser application/inquiry decisions and provider-workspaces 12/12. Hosted-mailbox presenter-key case 1/1. Local fictional data. No full suite or live account journey. Next address hosted facility and program settings, enrollment and form publication.

**December 16 · offers.** Provider release b83afa4 deployed to both services, 12/12 hosted checks passed. Applied migration 43 after rolled-back validation. Offers, extensions/revisions, withdrawals of offers, in-app 48/24 hour and overdue notices, Proceed/Decline/Question, DOC-reviewed notifications, placement evidence and transport history now connect. Phoenix time. The participant sees the plan without the internal authorization reference. Focused 9/9, final service rerun 6/6. Local Chrome workspace-preview --check passed including placement with pending transport. Hosted accounts still require administrator enrollment. No external approvals or messages. Review permission currently required for coordination. Reassignment escalation, delivery withdrawal and retention remain open.

**December 16 · hosted workspaces and replies.** Arizona release 48c4688 was live. Both web and SteadRoute-DOC reported SUCCESS on 360dac5. Private /demo-presenter/workspaces checked anonymously and signed in. 30/30 presenter and profile tests, 12/12 hosted smoke checks after separating Railway destination routing from forwarded headers. Fictional Neon had one professional credential, no participant credentials, application forms or review grants. Administrator-led enrollment is still needed. Migration 42 validated in a rollback then applied to steadroute_demo. Provider response, waitlist and application status messages require receipt and intake authority, logged channel-specific DOC review and approval before participant visibility. Focused provider-delivery, migration, hosted guards and three Chrome files passed 37/37 locally. No hosted authenticated role journey yet.

**Hosted web checkpoint (December 13).** `codex/railway-demo-release` is pushed at `d4c1677`. Amber reported the Railway web service Active and generated its HTTPS domain. Hosted browser behavior and the separate DOC service are still unverified. On Neon, the isolated provider draft start/save passed and preserved the published version. Amber's focused provider submission, independent publication and participant search check passed, and `steadroute_demo` was migrated, initialized and verified. The broader real PostgreSQL run had 340 passes and 120 failures; draft and publication HTTP errors, transaction timeouts, schema drift and the stale foundation fixture remain open. Hosted application review also needs the fictional application scenario enabled and rehearsed.

**Current checkpoint — December 15.** Amber reported Neon TEST 41/41 migrations and the Railway web release visible. The Arizona redesign is local, unstaged on codex/railway-demo-release. Shared layout, local artwork, landing, results, comparison, profiles, sign-in and workspaces updated. No schema or access changes. Next is owner review of the design before release.

**Design checks.** Final focused run with node --test --test-reporter=spec --test-concurrency=2 passed 193/193 across the design tokens, landing, hosted profile, participant access, public route and policy filter files and Chrome landing, comparison, profile and saved-programs files. Separate Chrome checks passed for participant access and activation, staff and provider workspaces, DOC workstation, application review, waits, family, employment and the local rehearsal during development. Inspected local web screenshots at 1440 and 390 px. The full suite, live deployment of this design, physical devices and screen readers were not tested.

**Provider delivery and the intake inbox — reviewed December 15.**
- Codex verified the identity, withdrawal and timing repairs. `node --test --test-concurrency=2 test/provider-delivery.test.js test/provider-delivery-migration.test.js test/browser/application-review-decisions.test.js test/browser/inquiry-review-decisions.test.js test/browser/provider-workspaces.test.js` passed 28/28 on PGlite and Chrome. Real PostgreSQL contention and hosted delivery remain unverified.
- Writer: Claude (Sonnet 5.5), branch `codex/provider-delivery-inbox`, from `29b5617`. Amber's unstaged design edits, `prisma/seed.js`, the design previews and `outputs/` were preserved. Nothing was staged, committed, deployed or sent; no hosted database and no external email were touched.
- **Delivery:** approving for delivery now creates one delivery in the same transaction; an attempt follows the commit and a database-backed sweep (60 s in the running server) retries what is due. Each attempt rechecks the program's listing, channel, participation, intake staff, the participant's account and permission, and the exact consented version, then copies the approved snapshot into the program's inbox with the actual delivery time. Outside conditions put it on **HOLD** (retried every 15 minutes, consent never ends); unexpected errors back off 1/5/15/60 minutes and become **FAILED** after five. A DOC reviewer with review authority can request another round. Duplicates are refused by the database. A participant can withdraw before delivery (an immutable record; the delivery is cancelled; DOC can no longer open or decide it); delivery and withdrawal lock the same rows, so one wins. Withdrawal after delivery is not built.
- **Inbox:** **Inbox** in the provider workspace, with Applications and Questions apart, counts and statuses. It needs a current verified `INTAKE_STAFF` assignment covering that program; manager or editor alone is refused, as are other programs' items. Opening an item rechecks authority after locking, logs the access (`PROVIDER_INBOX_ITEM`), and shows the participant-approved snapshot only (display name, information, answers or question), never the DOC number, drafts, live profile or DOC notes. The snapshot's digest is rechecked on every read. **Acknowledge receipt** needs the actor's own earlier logged opening, records the time, and is receipt only.
- **Participant and DOC:** statuses read Approved in DOC review · Not delivered / Held (with reason) / Delivered · Awaiting the program's acknowledgment / Delivered · Program acknowledged receipt / Needs attention / Withdrawn by you · Not delivered, each with its own time. The DOC queue shows the same and a retry control.
- **Data:** two additive migrations (`20261226120000`, `20261226120100`); 65 tables; existing approved items get one pending delivery. Decisions, assumptions and owner questions: [the decisions file](DECISIONS.md#provider-delivery-and-the-intake-inbox---december-14-2026). New: `src/delivery/`, `src/provider/inbox.js`, inbox and delivery views, two test files.
- **Preview:** a fifth resumable step enrolls a fictional Canyon Path intake account (`rehearsal.intake@fictional-demo.example`) through the ordinary invitation, reviewer and manager approvals and authenticator setup; the switcher gains **Intake**. Exact clicks (also on the preview overview): **Participant** → answer the required questions → **Save draft** → confirm **Your information** → **Review application** → tick the confirmation → **Approve this version**; **DOC workstation** → **Open application submission step** → **Submit for DOC review**; **DOC workstation** → **Open application review** → **Approve for delivery** with a reason → **Record review decision** (the notice says it was delivered); **Intake** → **Inbox** → **Open delivered application** → **Acknowledge receipt**; then **Participant** → **My workspace** and **DOC workstation** show the acknowledged delivery with both times.
- **Checks actually run (PGlite and Chrome only):** `node scripts/check-syntax.js` (266/266). `node --test test/provider-delivery.test.js test/provider-delivery-migration.test.js`: 19/19. A regression group (provider-workspaces, migration-constraints, application-drafts, inquiry-drafts, application-consent, inquiry-submissions, hosted-workstation, presenter-switcher, rehearsal, log-privacy, both application-review migration tests, plus the two review-decision suites): 789 of 791 on the first run; the two failures were a stale draft-reader list (fixed) and a Windows folder-lock timing flake in the rehearsal suite; both pass on rerun. `test/browser/preview-application.test.js`: passes after fixing a replayed authenticator code in the reviewer's second sign-in. `test/browser/application-review-decisions.test.js` and `test/browser/provider-workspaces.test.js`: pass. `node scripts/workspace-preview.js --check`: passes the whole journey (participant approval → COIII submission → DOC approval and delivery → intake open and acknowledge → participant and DOC see acknowledged).
- **Not run / limits:** the full suite; mutation runs; `test/db/migration-upgrade.test.js`; any real PostgreSQL or Neon (locks and races were exercised on PGlite, with labeled client wrappers for lock waits); real timers (the sweep was verified by calling it directly); no substantive-hold table exists, so only the listed outside conditions are checked; wireframe 09's COIII self-submission conflict is unchanged; Safari, tablet and screen reader unverified.
- **Next feature** — provider replies, admission decisions and housing offers (not started).

**Codex review fixes (December 14).** (1) *Identity:* delivery no longer reads the account's display name; the program sees only the preferred name the participant approved in the snapshot, else "Applicant (no name given)" or "Participant (no name given)" for a question, derived at read time from the digest-checked snapshot (so no column is trusted; consent records are unchanged). (2) *Withdrawal privacy:* DOC's queue and direct routes now block content for any withdrawn item (awaiting, or approved and held, failed or pending), with no link and nothing logged; the outcome, reviewer, reason and delivery state stay visible. (3) *Timing:* delivery now takes every lock it reads (including the review item, program location, capability and provider assignment rows) before reading the clock; withdrawal re-proves the session after its item and delivery locks. Regressions added in `test/provider-delivery.test.js`: approved name versus renamed account and changed profile; neutral references for applications and questions and an ignored stored name; held and failed then withdrawn (application and question); a listing going stale during a delivery lock wait; participant session expiry during a withdrawal lock wait (application and question). Run: `node --test` on the delivery, delivery-migration, both review-decision, both draft, provider-workspaces suites (99 tests; the one stale withdrawal-notice assertion was updated and passes), the three directly affected browser files (3/3), `node scripts/workspace-preview.js --check` (full journey passes) and `node scripts/check-syntax.js`. Not run: full suite, mutation runs, real PostgreSQL. Lock waits are simulated by a labeled client wrapper on PGlite.

**DOC application review and participant-visible outcomes (December 14) — reviewed.**
- Codex independently ran `node --test --test-concurrency=1 test/application-review-decisions.test.js test/application-review-decisions-migration.test.js test/browser/application-review-decisions.test.js` on PGlite and Chrome. All 24 passed, none skipped. Real PostgreSQL concurrency and hosted behavior remain unverified.
- Writer: Claude (Sonnet 5.5). Branch `codex/application-doc-review-decisions`, from `ef8c1db`. Amber's unstaged design edits, `prisma/seed.js`, the two design previews and `outputs/` were preserved. Nothing was staged, committed, provisioned, deployed or sent, and no hosted database was touched.
- **DOC:** a COIII with **application review authority** (a separate grant by a facility supervisor on the coverage page; not question authority, delegation, task ownership or a title) opens a submitted application from the facility queue. Opening logs a sensitive-access event before content is read. The page shows the exact recipient, form version, information and answers, with no way to edit them, and no private draft is ever readable. The reviewer records **Approve for delivery**, **Return for correction** or **Reject**, each with a reason and a confirmation. Facility independence is a separate setting (default: assisted review permitted, overlap recorded). When required, the submitter is barred and the item stays pending if no one else is eligible. Review entry stays inside the original 24-hour window, and the original deadlines, coverage and attribution are kept.
- **Participant:** the workspace, program page and review page show **Awaiting DOC review**, **Approved in DOC review · Not delivered**, **Returned for correction** or **Not approved in DOC review**, with the reviewer's reason. Approval for delivery says plainly that nothing was delivered. A returned application can be corrected: **Start a correction** makes a new draft with the earlier answers and information. It needs fresh information confirmation, a fresh approval and 24-hour window, a fresh COIII submission and a new review. The earlier version, consent, review item and decision are kept and listed under **Earlier versions**.
- **Data:** two additive migrations (`20261225120000`, `20261225120100`); 60 tables. Decisions and open owner questions: [the decisions file](DECISIONS.md#doc-review-decisions-on-participant-applications---december-14-2026). New or changed: `src/staff/application-reviews.js`, `src/staff/application-review-authority.js`, the store, drafts handler, routes, queue, coverage, review and workspace views, the preview preparation and check, and the new tests.
- **Commands actually run and results (PGlite and Chrome only; not a real PostgreSQL server or Neon):**
  - `npx prisma validate`: valid. `npx prisma generate`: run. `node scripts/check-syntax.js`: 260/260 files.
  - `node --test --test-concurrency=1 test/application-review-decisions.test.js test/application-review-decisions-migration.test.js test/browser/application-review-decisions.test.js`: 24 of 24 pass. They cover:
    - all three outcomes through the real routes (logged access before content, exact content, one decision row, no delivery, participant-visible outcome and reason, a second decision refused);
    - the correction loop (fresh confirmation, approval and submission, a new review clock, earlier version and decision kept);
    - authorization (no authority, question-review and delegation authority only, supervisors, other facility, forged tokens, unknown IDs, other records' IDs);
    - privacy (no draft or approved-but-unsubmitted application readable, no content in logs or queue);
    - independence (the default, a required independent reviewer, none eligible);
    - competing decisions; revocation and transfer; simulated lock waits for revocation, transfer, policy change, grant revocation and idle expiry; lock order, grant before session; overdue items;
    - a refused correction after a newer form version; database rules (one decision, immutability, returned-only corrections);
    - the upgrade of an existing submitted application; and a Chrome journey by keyboard (COIII) and tablet (participant) with no page errors, no horizontal overflow and screenshots under `test-results/browser`.
  - Existing suites touched by this change, run serially: application-drafts, application-consent, application-information, staff-workspaces, inquiry-review-decisions, migration-constraints, application-consent-migration, browser preview-application and browser application-submissions: 735 tests, 734 pass, 0 fail, 1 skipped (the PostgreSQL-only race). Stale assertions updated: the table count 58 to 60, and the draft-privacy source scan, which now names `src/staff/application-reviews.js` (it locks the draft and returns a version to the participant, and is checked not to read answer rows itself).
  - `node scripts/workspace-preview.js --check`: passes, through the return, the participant's correction and fresh approval, resubmission and approval for delivery.
  - **Not run:** the full suite, mutation runs, a real PostgreSQL server or Neon, any hosted or live database, a real tablet, Safari, Firefox or a screen reader. Simultaneous requests on PGlite are serialized by the engine, so locks and compare-and-set writes are verified, not multi-connection contention. Lock waits were simulated.
- **One-click preview, exact clicks (Open SteadRoute Preview.cmd; fictional Participant C, the Saguaro COIII and supervisor):**
  1. Choose **Participant**, then **Find housing**, enter **86442**, search, open **Canyon Path Residence**, choose **Start application**, then **Start application** again.
  2. Type a city and choose a move-in window, choose **Save draft**, choose **Review your information**, tick **I reviewed this information for this application**, choose **Save your information**. Choose **Review application**, tick the approval box, choose **Approve this version**.
  3. Choose **DOC workstation**. Under **Applications approved by participants**, choose **Open application submission step**, then **Submit for DOC review**. The COIII already holds application review authority (the Saguaro supervisor granted it during preparation).
  4. Under **Applications awaiting DOC review**, choose **Open application review**. Read the submitted version. Under **Outcome** choose **Return for correction**, write a reason, tick the confirmation, choose **Record review decision**. (The other outcomes work the same way.)
  5. Choose **Participant**, open **My workspace**: the application shows **Returned for correction** and the reason. Choose **Open application to correct it**, then **Start a correction**. Edit the answer, save, confirm **Your information** again, choose **Review application**, tick the box, choose **Approve this version**.
  6. Choose **DOC workstation**, submit the corrected version under **Applications approved by participants** (it appears as **Corrected version**), open it under **Applications awaiting DOC review**, choose **Approve for delivery** with a reason and record it.
  7. Choose **Participant**: the application shows **Approved in DOC review** and **It has not been delivered to the program yet**.
- **Limits:**
  - Provider delivery, notification, reconsideration, supervisor escalation, claiming, a holiday calendar and a screen to change the independence policy are not built.
  - A correction is refused if the form version was superseded (guided migration isn't built).
  - Rejected and approved applications still occupy the program's one application slot.
  - Participant self-submission (wireframe 09) is still an open conflict with PRD §12.
  - The migration upgrade test runs on PGlite only.
- **Next task:** provider delivery of an approved-for-delivery application (private, version-exact, access-checked, separate from approval), once Codex has reviewed this slice and Amber has approved a checkpoint.

**Participant application consent and COIII submission (December 14) — reviewed and ready to commit.**
- Codex verified the workstation grant and session lock order before the final authorization check. After repair, `node --test --test-concurrency=1 test/application-consent.test.js test/browser/application-submissions.test.js` passed 15/15 on PGlite and Chrome. Lock waits were simulated. Real PostgreSQL concurrency remains unverified.
- Writer: Claude (Sonnet 5.5). Branch `codex/application-consent-submission`, from `d60a2a0`. Amber's unstaged design edits, `prisma/seed.js`, the two design previews and `outputs/` were preserved.
- **Participant:** Review application now ends in an explicit approval of the exact recipient, form version, confirmed information and answers (documents: none). Approval locks the content and shows the original 24-hour deadline. **Make changes** withdraws an unused approval and restores editing. An expired approval is shown as expired and can be approved again. My workspace and the program page show the stage: Draft, Approved, Approval expired, Awaiting DOC review.
- **DOC:** the Saguaro queue lists approved applications (name, DOC number, times, no content). A COIII covering the participant's current facility opens a submission step and submits the unchanged application into DOC review inside the original window. Authority, sessions, workstation, facility, participant permission, program eligibility, the published form version, completeness and the exact digest are rechecked after every lock. Submission is atomic and single-use, and a timely entry survives review delays. Approval, Make changes and submission are recorded in the append-only `application_events`.
- **Codex review fix (December 14):** `submitApplication` now calls `lockSession(tx, token)` after its other locks and before the final `recheck()`, taking the workstation grant and then the session, as `src/staff/inquiry-reviews.js` does, so a sign-out, replacement or grant revocation waits for the transaction or is seen at the final reading. Two regression tests were added to `test/application-consent.test.js`: lock order (grant before session, after the capability lock, one of each; a local session locks only its own row), and refusal when the grant is revoked or the session repointed before the locks, when the idle limit passes while waiting at either lock, and when the approval window passes while waiting. Both fail with the call removed. `test/application-consent.test.js` (14 tests) and `test/browser/application-submissions.test.js` pass on PGlite and Chrome; no other suite was run for this fix.
- **Not built:** DOC review decisions, provider delivery, participant self-submission, documents and scanning, guided migration to a newer form version. Nothing is sent to a provider.
- **Data:** two additive migrations (`20261224120000`, `20261224120100`); 58 tables. Decisions and open owner questions are in [the decisions file](DECISIONS.md#participant-application-consent-and-coiii-submission-into-doc-review---december-14-2026).
- **Commands run and results (all on PGlite and Chrome; not a real PostgreSQL server or Neon):**
  - `node scripts/check-syntax.js`: 254/254 files. `npx prisma validate`: valid. `npx prisma generate`: run.
  - `node --test --test-concurrency=1 test/application-consent.test.js`: 12 tests, all pass (full journey, blocked approvals, Make changes, expiry boundary and re-approval, timely entry after the deadline, cross-facility denial and transfer, duplicate and simultaneous submission, Make changes against submission, lock-wait decisions, database rules, privacy).
  - `test/application-consent-migration.test.js`: 4 tests, all pass (an existing draft migrates unchanged).
  - `test/browser/application-submissions.test.js`: 1 test, passes (tablet participant journey and the Saguaro COIII by keyboard).
  - `node scripts/workspace-preview.js --check`: passes, including approval by Participant C and submission by the Saguaro COIII. It now starts from a fresh throwaway check folder each run.
  - Existing suites touched by this change, run serially and passing: application-drafts, application-information, staff-workspaces, inquiry-submissions, inquiry-drafts, inquiry-review-decisions, catalog-profile, hosted-profile, participant-capabilities, preview-application, migration-constraints, and the Chrome application and inquiry tests.
  - Stale assertions updated for the new behavior (review copy, the profile note, the table count 55 to 58, and the privacy source scan, which now names the two modules that touch draft tables).
  - **Not run:** the full suite, mutation runs, a real PostgreSQL server or Neon, and any hosted or live database. Simultaneous requests on PGlite are serialized by the engine, so locks and compare-and-set writes are verified, not multi-connection contention.
- **One-click preview walkthrough (fictional Participant C and the Saguaro COIII):**
  1. Open the preview. Choose **Participant**, then **Find housing**, enter **86442**, search, open **Canyon Path Residence** and choose **Start application**, then **Start application** again.
  2. Type a city, choose a move-in window, choose **Save draft**. Choose **Review your information**, tick **I reviewed this information for this application**, choose **Save your information**.
  3. Go back to the application and choose **Review application**. Tick the approval box and choose **Approve this version**. The page is locked with the 24-hour deadline. Optionally choose **Make changes**, then review and approve again.
  4. Choose **DOC workstation**. Under **Applications approved by participants**, choose **Open application submission step** and then **Submit for DOC review**. The COIII sees no answers.
  5. Choose **Participant**, open **My workspace**: the application shows **Awaiting DOC review**.
- **Limits and open owner decisions:** listed in the decisions file. The form-version rule and the wireframe 09 conflict need an owner decision. A real DOC deployment would need its own authorization.
- **Next task:** DOC review of the submitted application (read with logged access, the independence rules and decisions), then provider delivery, once Codex has reviewed this slice and Amber has approved a checkpoint.
- Nothing was provisioned, deployed, sent, staged or committed.

**Midnight Violet landing page and shared visual system (Claude, December 14): implemented, unstaged, awaiting Codex review.**
- Writer: Claude (Sonnet 5.5). Branch `codex/landing-and-public-ui`, from `d4c1677`. Amber's status edit above, the two untracked design-concept previews and `outputs/` were preserved.
- New landing page at `/` (search-first, **Find housing** primary), the selected Midnight Violet tokens and Geist type (self-hosted), and one restyle of every shared component, so search, results, program profile, comparison, sign-in and the participant, provider, DOC and reviewer workspaces all take the new look. "Development build", the planned-feature list and repeated demonstration paragraphs are removed; the hosted banner and the DOC entry's simulated-workstation notice are kept.
- Database schemas, authentication, deployment settings, routes' behavior and access rules were not touched. One route line passes the landing script to `/`.
- Details, exact review steps, checks and limits are in [the next section](#midnight-violet-landing-page-and-visual-system-december-14-ready-for-review). The decision record is in [the decisions file](DECISIONS.md#visual-system-midnight-violet---december-14-2026).
- Nothing was provisioned, deployed, sent, staged or committed.

**Final Codex review — application review ready to commit on `codex/participant-application-review`.** Independently verified that reopening keeps prior confirmation as status, changed values require a fresh check, stale submissions clear checks, and an unchanged save preserves confirmation. `node --test --test-concurrency=1 test/application-information.test.js test/browser/application-information.test.js`: 10 passed, zero failed or skipped (PGlite and Chrome). See [the repair](#confirmation-repair-claude-december-11-a-fresh-tick-for-changed-information).

**Initial Codex review (before the confirmation repair).** Ten focused application, browser and prior-revision upgrade checks passed on PGlite and Chrome. The one-click preview check passed. The prechecked confirmation issue identified in that review is addressed above.

**Your information and Review application (Claude, December 11): implemented, repaired and reviewed, still unstaged.**
- Writer: Claude (Opus 5.5). Branch `codex/participant-application-review`, from `68c0d7a`.
- **Private application drafts are committed as `68c0d7a`.** That supersedes the "ready to commit on `codex/participant-application-drafts`" wording below.
- Owner decision this slice: add the PRD section 11 planning fields and a participant planning page (see [the decisions file](DECISIONS.md#participant-planning-information-your-information-and-application-review---december-11-2026)).
- Details, the exact preview clicks, checks and limits are in [the next section](#your-information-and-review-application-december-11-ready-for-review).
- Nothing was provisioned, deployed, sent, staged or committed. `outputs/` and the two untracked design-concept previews were left alone. Amber's own `.rehearsal/workspace-preview` was not opened; it gets the new migration on its next launch.

**Final Codex review — private application drafts ready to commit on `codex/participant-application-drafts`.** The earlier-launcher upgrade recognizes completed setup from its records and preserves the two channel settings and Participant C's permission when they were turned off. Independently reran the four-launch restart regression (1/1) and `node scripts/workspace-preview.js --check` (passed, including save and resume). No full-suite rerun for this repair. An older setup interrupted before leaving any evidence can still rerun its channel setup once. See [upgrade details](#existing-folder-upgrade-repair-claude-december-11-adopt-the-earlier-launchers-setup).

**Initial Codex review (before preview repairs).** Independently reran the draft, Chrome, migration and upgrade tests: 684 passed, zero failed or skipped on PGlite and Chrome. The one-click preview check passed. The restart issue identified in that review is addressed above.

**Earlier-launcher folders (Claude, December 11): adopted without re-enabling anything, unstaged, awaiting Codex review.** See [the upgrade repair](#existing-folder-upgrade-repair-claude-december-11-adopt-the-earlier-launchers-setup). The extended restart regression and the one-click preview check passed.

**Preview setup repair (Claude, December 11): the application example is prepared once, unstaged, awaiting Codex review.** See [the repair](#preview-setup-repair-claude-december-11-prepare-once-resume-respect-later-changes) at the top of the application drafts section. The restart regression and the one-click preview check passed.

**Participant application drafts (Claude, December 11): implemented and unstaged, awaiting Codex review.**
- Writer: Claude (Opus 5.5). Branch `codex/participant-application-drafts`, from `5f920a9`.
- **Reviewed provider application forms are committed as `5f920a9`, and the one-click preview as `98f6dcd`.** That supersedes the "still unstaged" and "ready to commit on `codex/provider-application-forms`" wording below.
- Details, the exact preview clicks, checks and limits are in [the next section](#participant-application-drafts-december-11-ready-for-review). Decisions and assumptions are in [the decisions file](DECISIONS.md#participant-application-drafts---december-11-2026).
- Nothing was provisioned, deployed, sent, staged or committed. `outputs/` and the two untracked design-concept previews were left alone. Amber's own `.rehearsal/workspace-preview` was not opened.

**Local one-click workspace preview (Codex).** On Windows, double-click `Open SteadRoute Preview.cmd`. A dedicated Chrome preview adds Overview, Participant, Provider, DOC workstation and Reviewer buttons to each screen. The launcher owns a separate fictional rehearsal, uses ordinary account, authenticator and workstation flows, and keeps each workspace's page and session separate. Closing the Overview window stops that preview. No application-form files were edited.
- Ran `node scripts/workspace-preview.js --check`: all four sessions opened and switching away from Provider and back preserved the open listing page. Visually verified the live Chrome toolbar and left the provider's Listing responsibilities page open with the Application form link. No real account or hosted infrastructure was used.

**Codex re-review (December 11) — application forms ready to commit on `codex/provider-application-forms`.** A stale review now requires fresh checks, and same-submission validation keeps the reviewer's checked boxes. The provider overview accurately states who can draft and publish and that participants cannot apply yet. Independently ran `node --test --test-concurrency=1 test/application-forms.test.js test/browser/application-forms.test.js`: 15 passed, zero failed or skipped (PGlite and Chrome). See [the repair](#form-review-repair-claude-december-10-the-two-codex-findings).

**Provider application forms (Claude, December 10): implemented, repaired and reviewed, still unstaged.**
- Writer: Claude (Opus 5.5). Branch `codex/provider-application-forms`, from `f3d5a5b`.
- **The local presenter switcher is committed as `f3d5a5b`.** That supersedes the "ready to commit on `codex/provider-first-listing`" wording below.
- Details, checks and limits are in [the next section](#provider-application-forms-december-10-ready-for-review). Decisions and assumptions are in [the decisions file](DECISIONS.md#provider-application-forms-and-their-review---december-10-2026).
- Nothing was provisioned, deployed, sent, staged or committed. `outputs/` and the two untracked previews were left alone.

**First-time provider listings are committed as `9e17fc2` on `codex/provider-first-listing`.** See [verification](#codex-re-review-after-repairs).

**Local presenter workspace switcher — Codex re-review complete, ready to commit on `codex/provider-first-listing`.** Both fixes verified. Independently reran both switcher test files, 15/15 passed with zero skipped, plus syntax checks for the three switcher scripts. Chrome used isolated contexts and a substituted launcher. Amber's own Chrome profile handoff remains unverified. See [the repair](#switcher-repair-claude-december-10-the-two-codex-findings).

**First-time provider listing publication (Claude, December 10): implemented, repaired and reviewed, still unstaged.**
- Writer: Claude (Opus 5.5). Branch `codex/provider-first-listing`, from `2e048a7`.
- **DOC review decisions are committed as `2e048a7`.** That supersedes the "ready to commit on `codex/inquiry-doc-review-decisions`" wording below.
- Details, checks and the exact rehearsal steps are in [the next section](#first-time-provider-listing-publication-december-10-ready-for-review). Owner decisions and assumptions are in [the decisions file](DECISIONS.md#first-time-provider-listing-publication---december-10-2026).
- Nothing was provisioned, deployed, sent, staged or committed. `outputs/` and the two untracked landing previews were left alone.

**Final Codex review — ready to commit on `codex/inquiry-doc-review-decisions`.** Verified grant-before-session locking, the check that the locked session still names that grant, and the final authorization recheck. Independent PowerShell runs of DOC review decisions, staff workspaces, the DOC review browser walkthrough, and the hosted workstation browser test passed 27 with zero failures and one PostgreSQL-only case skipped. PGlite tested the lock sequence and simulated revocation. The two-connection PostgreSQL race remains unverified. Next feature: first-time provider listing publication.

**Workstation lock-order repair (Claude, December 10): repaired, unstaged, awaiting Codex re-review.** See [the repair](#workstation-lock-order-repair-claude-december-10) at the top of the DOC review section. Its real two-connection race case is written but did not run: no authorized PostgreSQL test database is configured here.

**Codex re-review — hold for workstation lock order.** Both timing repairs passed the focused checks: 24 passed, zero skipped across DOC review, staff workspaces and the Chrome walkthrough on PGlite. Code inspection found an inverted lock order in the new helper: it locks the session before its workstation grant, while revocation and replacement delete the grant before cascading to the session. PostgreSQL can deadlock and abort either transaction. Acquire the grant first and recheck the session under the ordered locks. Live PostgreSQL contention remains unverified.

**Timing repair (Claude, December 10): both Codex findings repaired, unstaged, awaiting Codex re-review.** See [the repair](#timing-repair-claude-december-10-the-two-codex-findings) at the top of the DOC review section.

**Codex review — hold the DOC review checkpoint.** Independently ran `node --test test/inquiry-review-decisions.test.js test/browser/inquiry-review-decisions.test.js test/staff-workspaces.test.js` in PowerShell. All 22 passed on PGlite and Chrome. Code inspection found two timing gaps. The review page checks participant scope and reviewer authority separately from the logged content read under Read Committed. A transfer or revocation can commit between those operations. Supervisor grant and revoke use the transaction-entry actor and timestamp through the write, including any wait for the target or authorization. Add interleaving coverage and current checks for both. Live PostgreSQL contention remains unverified.

**DOC review decisions (Claude, December 10): implemented, unstaged, awaiting Codex review.**
- Writer: Claude (Opus 5.5). Branch `codex/inquiry-doc-review-decisions`, from `42538ad`.
- **Participant consent and COIII submission into DOC review are committed as `42538ad`.** That supersedes the "ready to commit on `codex/inquiry-consent-review-queue`" and "unstaged" wording below.
- Details are in [the next section](#doc-review-decisions-on-participant-questions-december-10-ready-for-review). Owner decisions and assumptions are in [the decisions file](DECISIONS.md#doc-review-decisions-on-participant-questions---december-10-2026).
- Nothing was provisioned, deployed, sent, staged or committed. `outputs/` and the two untracked landing previews were left alone.

**Final Codex review — ready to commit on `codex/inquiry-consent-review-queue`.** Reviewed the text-free COIII submission page and the exact approved revision and digest checks at queue entry. Independently ran `node --test test/inquiry-submissions.test.js test/browser/inquiry-submissions.test.js` in PowerShell: 14 passed, zero skipped (PGlite and Chrome). The regression simulated a concurrent private edit between staff reads. Live PostgreSQL contention remains unverified.

**Draft-read boundary repair (Claude, December 10): repaired, unstaged, awaiting Codex re-review.** See [the repair](#draft-read-boundary-repair-claude-december-10) at the top of the consent section.

**Codex re-review — hold for one staff draft-read boundary.** Independently reran inquiry submissions, inquiry drafts, staff workspaces and the inquiry submissions browser test in PowerShell: 40 passed, zero skipped (PGlite and Chrome). The stale-tab and approval-timing repairs checked out. Closed staff pages hide later topics, but the open-approval page reads the draft by ID in a separate query. Under PostgreSQL's default Read Committed isolation, a concurrent revocation and edit can make that query fetch private text before the revision check. Require the exact approved revision in the query or omit text from the staff GET. This is a code-inspection finding. Real PostgreSQL contention remains unverified.

**Codex review — hold consent/queue checkpoint.** Independently ran the inquiry submissions, inquiry drafts, staff workspaces and browser inquiry submissions tests: 37/37 passed on PGlite and Chrome. Code inspection found three gaps: closed staff submission pages read the current private draft topic; Make changes can revoke a newer approval from an older tab; participant approval samples its decision time before the program and capability locks. Cover these cases before checkpoint. Real PostgreSQL contention remains unverified.

**Review repair (Claude, December 10): the three consent and queue findings are repaired, unstaged, awaiting Codex re-review.** See [the repair](#review-repair-claude-december-10-the-three-codex-findings) at the top of the consent section.

**Participant consent and COIII submission into DOC review (Claude, December 10): implemented, unstaged, awaiting Codex review.**
- Writer: Claude (Opus 5.5). Branch `codex/inquiry-consent-review-queue`, from `46650fc`.
- **Participant inquiry drafts are committed as `46650fc`.** That supersedes the "ready to commit" and "unstaged" wording below.
- Details are in [the next section](#participant-consent-and-coiii-submission-into-doc-review-december-10-ready-for-review).
- Nothing was provisioned, deployed, sent, staged or committed. `outputs/` and the two landing previews were left alone.

**Final Codex review — ready to commit on `codex/participant-inquiry-drafts`.** Verified the final session check for inquiry forms and the signed-out wording after completed writes. Independently ran `node --test test/inquiry-drafts.test.js test/catalog-profile.test.js test/program-routes.test.js test/browser/inquiry-drafts.test.js` in PowerShell: 52 passed, zero skipped (local PGlite and Chrome). Expiry used a controlled clock. Real PostgreSQL contention remains unverified.

**Codex re-review — hold for one shared-device privacy fix.** All three prior repairs checked; `node --test test/inquiry-drafts.test.js test/catalog-profile.test.js test/program-routes.test.js test/browser/inquiry-drafts.test.js` passed 51/51 on PGlite and Chrome. A separate controlled service check returned a live session on entry and null on the pre-render check: both opening and confirming discard still returned a 200 draft view with the earlier session timer. Treat that final expired session as signed out on every inquiry form render. Lock timing was simulated; real PostgreSQL was not exercised.

**Codex review — hold the inquiry-draft checkpoint.** Independently ran `node --test test/inquiry-drafts.test.js test/program-routes.test.js test/browser/inquiry-drafts.test.js` in PowerShell: 31 passed, zero skipped (PGlite and Chrome). Repair stale form revisions after validation errors, expiry decisions across database waits/retries, and program-profile question availability when the last representative loses authority. These findings are from code inspection. No real PostgreSQL run.

**Review repair (Claude, December 9): all three findings repaired, unstaged, awaiting Codex re-review.** See [the repair](#review-repair-claude-december-9-the-three-codex-findings) at the top of the inquiry-drafts section.

**Follow-up repair (Claude, December 9): final session check before rendering. Unstaged, awaiting Codex review.** See [the follow-up](#follow-up-repair-claude-december-9-final-session-check-before-rendering).

Active writer: Claude (Opus 5.5), participant inquiry drafts only, on branch `codex/participant-inquiry-drafts` from `f1c1f0b`. **H7 is committed as `f1c1f0b`** ("Add local three-workspace rehearsal and smoke checks"), which supersedes the H7 "ready for personal rehearsal" state and branch name below. **Participant inquiry drafts are implemented, unstaged and awaiting Codex review** ([next section](#participant-inquiry-drafts-december-9-ready-for-review)). Amber's personal rehearsal and real PostgreSQL verification are still pending, and H8 is not started. The earlier handoff text follows unchanged.

Active writer: Claude (Opus 5.5), H7 only (local three-workspace rehearsal). It stopped before H8 (provisioning and the hosted rehearsal). Reviewer: Codex. Amber runs Git. Branch `codex/local-three-workspace-rehearsal`, from `c266c3a`. **H7 and its review repair (overview consistency, physical destinations, lock) are reviewed and ready for personal rehearsal** (next section). It adds no real PostgreSQL evidence. Amber's personal rehearsal with [the presenter guide](LOCAL_REHEARSAL.md) is still pending. The H6 handoff that follows is kept as written; its branch was `codex/hosted-participant-activation`. H6 was active writer Claude (Opus 5.5), H6 only (hosted participant activation and reset console), which stopped before the smoke script and runbook (H7). **H5 is committed as `384388e`** ("Add hosted presenter mailbox for fictional enrollment and recovery"), which supersedes the H5 section's "ready for checkpoint" state and its branch name. **H6 and its issuance-timing repair are reviewed and ready for checkpoint.** They were then committed as `c266c3a` ("Add hosted participant activation and password reset console"). The committed copy of this file still had a placeholder in the repair's `npm run check` row (1421 pass, 2 skipped, 0 fail of 1423); this unstaged edit fills it. **H4 is committed as `abafb4b`** ("Add guarded initialization for the hosted fictional demo"), which supersedes the H4 section's "ready for checkpoint, still unstaged" state. **H3 is committed as `c0be1a3`**. `outputs/` is unrelated and untouched, and the owner's `.env` was not opened or changed. Real PostgreSQL verification of H0 through H6 is still pending. The H2 section's "ready for checkpoint" state is superseded by `a8eb016`, and the H1 section's by `b866261`. The waiting-period slice is committed as `4ea8d5c`; the "unstaged" and "awaiting review" wording in its section below is superseded. Earlier checkpoints are committed: reentry acceptance editing `e848619`, draft withdrawal and discard `23751dc`, publication review `abc148d`, provider listing drafts `7daced8`, provider workspaces and scoped colleague access `4b72233`, participant saved programs `a908c31`, participant inquiry and application permission management `1969dc4`, scoped staff workspaces `b0fa8fd`, professional enrollment and recovery `8c9d764`, and professional MFA with fictional DOC workstation sign-in merged in `c900664`. Amber selected Wayfinder and deferred styling.

Amber approved a password-only exception for fictional DOC staff at the simulated facility workstation. Real DOC access policy, managed devices and network controls require agency approval. See [the access decision](DECISIONS.md#doc-facing-capstone-access---december-4-2026).

Amber extended that exception to the one server-designated fictional administrator in the local enrollment demo, so invitations, approval and resets can be tested without an authenticator. See [the decision](DECISIONS.md#designated-demo-administrator-password-only-exception---december-4-2026).

## Midnight Violet landing page and visual system (December 14, ready for review)

Prompt: implement the owner's selected design (Midnight Violet) in the application, including a concise landing page whose primary action is **Find housing**, applied to search, results, program details, comparison, sign-in and the participant, provider, DOC and reviewer workspaces. Keep the accepted wireframes' information hierarchy, existing workflows and access rules. Remove "Development build", outdated feature lists and repeated demonstration wording; keep the hosted sample-data banner and the simulated-workstation notice at the DOC entry. Stop before committing, pushing or deploying.

### What it does

- **Landing page (`/`).** One headline, the existing search form with its fields and order unchanged (the PRD's search-first homepage), **Find housing** as its single primary button and **Browse all programs** beside it. Then a short account of why limited information before release makes it hard to plan for costs, work, transportation, recovery and family (five named areas), an example program profile with invented details whose six questions settle into one ruled card as the page scrolls, three short steps (Find, Compare, Plan with support) and a violet closing band whose **Find housing** returns to the search form. It claims nothing that is not built.
- **One visual system.** Tokens, Geist type, buttons, cards, pills, notices, forms and focus rings in `public/css/main.css`, used by every page through `views/partials/top.ejs` and `bottom.ejs`. The rules are in [the decisions file](DECISIONS.md#visual-system-midnight-violet---december-14-2026).
- **Copy removed.** The header "Development build" label and footer line, the home page's planned-feature list (which listed features that now exist), and the repeated demonstration paragraphs (the local demo catalog's notice is now one paragraph). **Kept:** the hosted "Fictional demonstration" banner exactly as before, the per-listing "Fictional demonstration" labels, the sign-in pages' "enter only demo account details" lines, and the DOC entry's simulated-workstation banner. The DOC entry also gains a notice block ("This is a simulation").
- **Fonts.** Geist and Geist Mono (SIL Open Font License) are served from `public/fonts` with their licenses. The security policy allows no outside fonts, and a visit is never reported to a font service. Four variable-weight files, 84 KB in all, were copied from the `@fontsource-variable` packages at version 5.3.1; nothing was added to `package.json`.
- **Motion.** CSS-only, off for people who ask for reduced motion. The one script, `public/js/landing.js`, only adds the profile's scroll settling and a pointer light on the map; the page is complete without it.
- **Button name.** The home form's submit is now **Find housing** (was **Search programs**); the results page's **Apply filters** is unchanged. README, the rehearsal guide and the preview launcher's instructions were updated, and the launcher's toolbar and Overview page now use the new palette (colors only).

### Review it locally

1. **The whole application (Windows):** double-click **Open SteadRoute Preview.cmd**. Overview, Participant, Provider, DOC workstation and Reviewer all use the new design. In Participant choose **Find housing**, enter `86442`, and choose **Find housing** again; open **Canyon Path Residence**; compare two programs.
2. **Landing, search, program details and comparison only:** run `npm run dev` and open `http://127.0.0.1:3000`. Scroll slowly to watch the example profile settle; move the mouse over the map; narrow the window to about 390 px to see the phone layout.
3. The landing page also opens at `http://127.0.0.1:3000/#find-housing` to land on the search card.

### Changed paths (all unstaged)

- Modified: `public/css/main.css`, `views/partials/top.ejs`, `views/partials/bottom.ejs`, `views/partials/demo-notice.ejs`, `views/home.ejs`, `views/hosted/doc-entry.ejs`, `src/routes/search.js` (passes `landing.js` to `/`), `scripts/lib/workspace-browser.js` (colors and one instruction), `README.md`, `docs/LOCAL_REHEARSAL.md`, `docs/DECISIONS.md`, this file.
- New: `views/partials/landing-art.ejs`, `public/js/landing.js`, `public/fonts/` (four fonts, two license files), `test/landing.test.js`, `test/design-tokens.test.js`, `test/browser/landing.test.js`.
- Tests updated for the new headline, the **Find housing** button, the script-free assertion (now: exactly one external deferred script, none inline), the disclosure keyboard check (now on the program profile's source-evidence disclosure, because the home page no longer has one) and the DOC entry notice: `test/app.test.js`, `test/search-routes.test.js`, `test/hosted-profile.test.js`, `test/browser/pages.test.js`, and ten browser files that tab to or click the home button.
- Untouched on purpose: `prisma/`, authentication, deployment settings, `docs/design-concepts/`, `outputs/`.

### Checks actually run (Git Bash on Windows; PGlite 0.4.3, Chrome through playwright-core)

| Check | Command or method | Result |
| --- | --- | --- |
| Syntax | `node scripts/check-syntax.js` | 244/244 files passed |
| Route tests touching the home page and layout | `node --test --test-concurrency=1 test/app.test.js test/search-routes.test.js test/hosted-profile.test.js test/landing.test.js test/design-tokens.test.js test/program-routes.test.js test/comparison-routes.test.js` | 87 passed, 0 failed |
| Full non-browser suite, default concurrency | `npm test` | 1,571 passed, 10 failed, 3 skipped. All ten were resource exhaustion on this 24-core machine ("Deriving bits failed", a WebAssembly out-of-memory abort, one timeout), in nine unrelated files |
| The nine files that failed, alone | `node --test --test-concurrency=1` on those files | 184 passed, 0 failed, 1 skipped (PostgreSQL-only) |
| Full browser suite (Chrome) | `node --test --test-concurrency=3 "test/browser/*.test.js"` | 157 passed, 0 failed, 0 skipped. Includes the landing-to-search journey, DOC workstation, hosted access and local rehearsal flows |
| Tests around the last two tweaks | landing, design tokens, participant access, professional auth, staff and provider workspaces, HTTP and browser | 86 passed, 0 failed |
| Contrast | `test/design-tokens.test.js`, from the stylesheet's own tokens | Every text pair at least 4.5:1, every outline and ring at least 3:1 (after lightening the control outline from `#5963a0` to `#6069ab`) |
| Representative screens | Throwaway Chrome script against the preview launcher's own fictional data, in a separate folder that was deleted afterwards. Participant (workspace, planning, application, Your information, review, program), provider (start, overview, listing), DOC (queue, participant access, entry, closed), reviewer (forms, listings), sign-in pages | All 17 screens returned the expected status. At 1440 and 390 px: no horizontal overflow, no console or script error. The first 3 to 12 keyboard stops on each showed a solid ring of at least 2 px |

New tests: `test/landing.test.js` (8: one headline, one primary button, field order, the form's real post to search, five planning areas, under 450 words, no unbuilt promise, no development label or repeated demo wording, one shared header and footer, no inline style or script, self-hosted fonts), `test/design-tokens.test.js` (5) and `test/browser/landing.test.js` (11: keyboard order and rings with and without JavaScript, the button on the first screen at 1440x900 and 1280x800, the closing link, the example profile's six questions never touching at six scroll points on desktop and phone, reduced motion, no JavaScript, and the shared look on four page types at two widths). One of them caught a real defect during the work: an up-and-down start pattern let two questions overlap mid-motion; the start positions now fan out evenly. A manual look at the first screen, the example profile at four scroll points, and the results, comparison and program pages was done from screenshots.

### Follow-up after Amber's review of the deployed landing page (December 14, unstaged)

- **Hero glow:** the destination glow was an orange gradient that read as a muddy brown patch on the navy ground. It is now a softer, wider glow that runs from warm peach through rose into the violet accent, at about half the strength (`views/partials/landing-art.ejs`).
- **Fictional-demonstration banner:** 12.5 px type, a tighter line height and less padding, so it takes about 46 px instead of about 65 px on a desktop. It still wraps to two lines at that width because the sentence is longer than the page column; the wording was not changed.
- **Example profile ("Where you live shapes what comes next"):** the scroll-driven "gather" built in this pass was removed the same day at Amber's request; see the next section for its replacement.
- **Tests:** the six-scroll-point gather checks went with the gather; the landing browser tests now cover the replacement (next section).
- **Not done, needs Amber's decision:** reaching the participant, provider, DOC and reviewer workspaces from the hosted landing page. The hosted app is two Railway services (the public web address and a separate DOC workstation address) with separate secrets, and the presenter console is documented as granting nothing beyond the mailbox. A switcher would be a new access path, so it was not built. The local `Open SteadRoute Preview.cmd` launcher already opens all four.

### Landing page matches the selected preview; fewer labels; more fictional programs (December 14, unstaged)

Amber's request: look like the preview she selected, drop the repeated "demonstration/fictional" wording (the banner already says it), replace the scroll gather with something with better flow, and add more fictional transitional and sober living housing with fewer unknowns.

- **Labels removed.** "Fictional demonstration" / "Demonstration example" were removed from result cards, program and comparison pages, participant draft pages, provider and staff pages, sign-in pages and the results heading; `views/partials/demo-notice.ejs` was deleted. The local demo catalog shows one slim banner line instead (`demoBannerText` in `src/app.js`, rendered by `views/partials/top.ejs`). Kept on purpose: the hosted banner, the simulated-DOC notice and banner, and operational instructions on the presenter, mailbox and enrollment pages.
- **Gather removed, replaced.** The pinned scroll animation, its CSS, script and tests are gone. In its place: a "See every option the same way" comparison (pick up to three of four example programs, an "Only differences" switch, Unknown tags, a "Lowest known" tag), sections that settle into place as they arrive, a "Honest about what is known" trio, and a light "who it is for" band with cards to search, participant sign-in and (only where the address mounts it) program sign-in. The comparison is plain markup that works without JavaScript (three programs shown, controls hidden); with "reduce motion" everything appears at once. Header is now sticky with a blurred ground and the hero search labels sit on one line.
- **More fictional programs.** `prisma/seed-data-showcase.js` adds 19 research listings (10 transitional, 9 sober living) in Bullhead City, Fort Mohave, Mohave Valley, Kingman, Lake Havasu City, Flagstaff, Prescott, Phoenix and Tucson. Every recurring cost is confirmed; only the upfront charge or intake status is unknown for two programs (about 1 percent of facts). The 4-program core seed is unchanged, so existing fixtures and the hosted baseline check are unaffected; `prisma/seed-data-extended.js` combines them for the local demo server, `npm run db:seed` and the preview launcher (`scripts/lib/rehearsal.js` calls `addDemoListings`).
- **Hosted database.** `npm run hosted-demo:add-listings -- --target <database name> [--check]` (`scripts/lib/hosted-listings.js`) adds the 19 listings to an already initialized hosted demo database, insert-only, in one transaction, dated like the baseline. It refuses an uninitialized, partial, expired or foreign database. **Not run against any hosted database** — Amber runs it herself after deploying. The listings expire at day 60 with the baseline.
- **Tests run (`--test-concurrency=1`).** New `test/seed-showcase.test.js` (12 tests, including the real database constraints on PGlite). Updated assertions for the removed labels in the app, search, program, staff, inquiry-draft and application-information tests and three browser files, and loosened the rehearsal shortlist checks so they stay true with the added listings. Landing browser tests replaced the gather checks with comparison, reveal, reduced-motion and no-JavaScript checks. Design-token test now covers the light band.
- **Full runs.** `node --test --test-concurrency=1 test/*.test.js`: 1611 tests, 1605 pass, 3 skipped (PostgreSQL-only), 3 failed on stale wording (hosted-profile "no banner" x2, hosted-workstation sign-in line); those were corrected and the files rerun green. `test/browser/*.test.js`: 157 tests, 5 failed on removed labels or the larger listing set; corrected and the affected files rerun green. The final landing, comparison, pages, hosted, app and saved-programs files were rerun together (110 of 110 pass) after the last CSS change.
- **Not verified:** a real tablet, Safari/Firefox, a screen reader, the hosted site (nothing deployed), the add-listings command on a real hosted database.


### Landing refinements — reviewed December 15

- Codex ran `node --test --test-concurrency=1 test/landing.test.js test/design-tokens.test.js test/hosted-profile.test.js test/search-routes.test.js test/browser/landing.test.js test/browser/pages.test.js`. All 74 passed. Inspected local Chrome desktop and phone screenshots. Hosted banner markup tested locally. No live Railway or Neon check.

- **Hosted banner** now reads "Fictional demonstration. Every program, person and account here is invented. Not connected to any corrections agency or housing provider, and nothing here is real." It measured one line (28.5 px) at 1440 and 1280 px wide; it still wraps on a phone. The DOC banner and the local-demo banner are unchanged. Tests that assert the exact hosted wording were updated.
- **Section layout:** the headings no longer all hang from the left edge. "Where you live" and the trust section center, "Find it. Compare it." sits at the right on wide screens, the rest stay left. The five planning areas are larger pills in a staggered wave. On narrow screens everything returns to one column.
- **Accent words:** key words in each heading use Geist Mono in a color of their own (peach, mint or violet, dark ink on the violet band, deeper violet on the light band). The only mono face available is the self-hosted Geist Mono; a serif or script would need a new self-hosted font file.
- **New mark and favicon:** an S drawn as one route line from a violet start dot to a peach destination ring, with the wordmark "Stead" in white and "Route" in mint. The favicon (public/images/favicon.svg) is the same mark on the dark tile; it was still the old blue square. Checked as an SVG at 16, 32 and 128 px in Chrome. No ICO or PNG fallbacks or touch icons exist yet, and a browser or phone may cache the old icon.
- **Tests:** landing, design-token, app, search-routes, hosted-profile, hosted-services and the landing, comparison, pages and presenter-mailbox browser files: 102 of 102 pass (`--test-concurrency=1`).

### Limits (actual)

- **Not seen on a real tablet or in Safari or Firefox.** Chrome only; desktop and phone widths were emulated. No screen reader was used. Keyboard order and visible focus were tested; the colors were checked by arithmetic (WCAG ratios), not by people.
- **The hero's route and glow are decorative.** They are hidden from assistive technology; the meaning is in the headline and text. The pointer light needs a mouse.
- **Example comparison content is invented.** The four programs in the landing comparison are examples, not listings; the page says so, and the banner covers the whole site.
- **Fictional labelling now lives in one place:** the top banner (hosted pages) or the same slim line with the fixed simulated date (local demo catalog). Per-program, per-page and sign-in repeats were removed on Amber's instruction. The DOC entry keeps its "This is a simulation" notice and the DOC banner, and presenter, mailbox and enrollment pages keep their operational instructions.
- **Wording left as it was on purpose:** the hosted banner text (tests assert it exactly), the simulated-DOC notice, fictional facility and organization names such as "Saguaro Demonstration Facility (fictional)", and "Filters for eligibility are planned for a later version" style notes where they say what is not built.
- **The full non-browser suite needs a lower concurrency on this 24-core machine.** At Node's default (23 files at once) ten tests in unrelated areas failed with "Deriving bits failed" and a WebAssembly out-of-memory abort; all nine files pass alone (`--test-concurrency=1`).
- **Not verified:** the hosted Railway deployment (nothing was deployed), PostgreSQL-only tests (3 skipped, as before), real DOC tablet access.

### Next

Codex review of this checkpoint, then Amber's visual decisions after opening the preview. After that, continue the application flow (exact-version consent through DOC review and provider delivery).

## Your information and Review application (December 11, ready for review)

Prompt: the participant's Your information and Review application steps on the existing private draft (PRD sections 7, 11 and 12; wireframes 06, 07 and 09). Stopped before consent, documents, submission and delivery. The existing form-version behavior is unchanged.

### Confirmation repair (Claude, December 11): a fresh tick for changed information

- **Finding (Codex).** Reopening confirmed Your information pre-ticked "I reviewed this information for this application". An edited field saved without touching the box was recorded as reviewed.
- **Repair.**
  - `views/participant/application-information.ejs`: the box is never pre-ticked. That covers reopening and every page shown again after a refused save (stale, invalid, unverified, profile changed). An earlier confirmation is shown only as status: "Reviewed: You confirmed the saved information…". The hint explains that an empty box keeps the confirmation only if nothing changes.
  - `src/participant/application-drafts.js`: the `confirmChecked` local is removed. A save that clears an earlier confirmation says so: "Because it changed, it needs your confirmation again…".
  - `src/participant/application-store.js` (`saveInformation`):
    - an unchanged save with the box empty keeps the earlier confirmation (it used to clear it);
    - a changed save without a fresh tick clears it;
    - a fresh tick on unchanged, unconfirmed information confirms it from the current revision only;
    - a save that copies a new value still never records the confirmation.

    The database trigger is unchanged: changed information can't keep an older confirmation.
- **Regression** (`test/application-information.test.js`, new case "never pre-ticks the confirmation…"). It confirms a draft, then reopens it:
  1. The box is empty, and the status says Reviewed.
  2. An unchanged save keeps the confirmation and writes nothing.
  3. **One field is edited and saved without ticking the box:** saved, not confirmed. The notice asks for confirmation again, and the review and workspace list it as needing review.
  4. A ticked stale page is refused, shown again with the box empty, and writes nothing. Replacing the saved values from it without a fresh tick leaves them unconfirmed.
  5. A ticked invalid save is shown with the box empty.
  6. A fresh tick confirms.

  The browser walkthrough also checks that the box is empty after confirming, with status Reviewed.

**Checks actually run** (Git Bash on Windows; PGlite 0.4.3, headless Chrome through playwright-core):

| Command | Result |
| --- | --- |
| `node --test --test-concurrency=1 test/application-information.test.js test/browser/application-information.test.js` | 10/10 passed, 0 skipped (9 HTTP and unit cases including the new regression, and the keyboard walkthrough) |
| The new regression with the pre-ticked box temporarily restored in the view (restored afterward) | Failed as expected: "the box is not pre-ticked" |

Not rerun for this repair: the full suite, the other browser files, the prior-revision upgrade test and the preview check. No migration, route or preview script changed.

### What it does

- **Planning page** (`/participant/planning`, linked from My workspace as **Update planning information**). The participant edits their own reusable fields:
  - preferred name and destination;
  - employment plan and transportation plan;
  - general ability to pay (a controlled choice);
  - language or contact needs.

  The release date is shown read only with its certainty, as recorded by facility staff. Official name and DOC number are named as staff-kept. Saving is a compare-and-set on the profile's planning revision, and it changes no draft.
- **Your information** (`/participant/applications/:id/information`, from the draft page's new Your information section).
  - The application's own values are in a form. Beside each one is the planning value, with **Use my planning information instead** when they differ.
  - The release date can be kept, copied with its certainty, or left out.
  - The participant confirms with **I reviewed this information for this application**.
  - Nothing is copied until the participant selects it. A save that copies a new value doesn't record the confirmation, so the participant confirms in a second save after seeing the copied values.
  - Edits here stay in the draft.
  - The same session, token, ownership and draft-revision checks apply as for answers. A copy also needs the profile still at the revision the page showed.
- **Review application** (`/participant/applications/:id/review`, from the draft page and Your information). It is read only and private, and it shows:
  - the program, organization, location and pinned form version (with a note when a newer version exists);
  - the saved information and the saved answers;
  - **What's still needed**: unconfirmed information and blank required questions, each linking to its field. **Edit your information** and **Edit answers** link back too.

  It has no form and writes nothing. It says documents and approval aren't available, so nothing can be sent.
- **Draft page and workspace.** The draft page adds the Your information section and **Review application**, and lists unconfirmed information under What's still needed. Each workspace entry shows "Your information: confirmed / needs your review".
- **Database** (migration `20261223120000_participant_planning_information`, additive; tables remain 55):
  - a trigger advances `planning_revision` on any change to the eight planning values;
  - a trigger refuses a draft release date or certainty that isn't the profile's at that moment;
  - any change to a draft's information clears the confirmation unless the same change confirms it;
  - a new draft's information starts empty;
  - CHECKs enforce plain one-line text, release date paired with certainty, and a confirmation no later than the current revision.

### Preview: exact clicks (Open SteadRoute Preview.cmd)

The Overview window now lists these steps under **Try Your information and the review**:

1. Choose **Participant** (fictional Participant C at Saguaro). In **My workspace**, under **Your planning information**, choose **Update planning information**. Fill in, for example, **Where you plan to live after release** and **Transportation plan**, then choose **Save planning information**. The page says it is saved, and that started applications keep their own information. **Recorded by facility staff** shows **Release date: Not yet known**.
2. Choose **Back to my workspace**, then **Continue application** (or start one first with the steps above it), then **Review your information**.
3. Tick **Use my planning information instead** beside the fields to copy. Under **Release date**, choose **Use my planning information: Not yet known** or **Leave it out of this application**. Choose **Save your information**: "Your information is saved in this application only…". Tick **I reviewed this information for this application** and save again: "…saved and confirmed for this application."
4. Choose **Review application**. Program and form shows Canyon Path Residence, Bullhead City, AZ and Application form version 1. Your information shows the saved values and the release date as **Not yet known**. What's still needed lists any blank required question, linked to it.
5. Change the planning information again and open **Review application**: the application still shows the values saved in it.

**Results, run headless on `.rehearsal/workspace-preview-check` (fictional, already recorded):**
- `node scripts/workspace-preview.js --check` applied the new migration to that existing preview, which already held a draft, and passed every check. That includes the new one: "the participant reaches Your information, the application review and the planning page".
- A temporary script (deleted afterward) then ran steps 1 to 5 as Participant C, with the same launcher and browser. Each step gave the results described above, including:
  - the release options "Use my planning information: Not yet known / Leave it out of this application";
  - the destination copied, then still shown on the review after the profile changed to another city.

### Changed paths (all unstaged)

- New:
  - `prisma/migrations/20261223120000_participant_planning_information/migration.sql`
  - `src/participant/planning-fields.js`
  - `views/participant/planning.ejs`, `views/participant/application-information.ejs`, `views/participant/application-review.ejs`
  - `test/application-information.test.js`, `test/browser/application-information.test.js`
- Changed:
  - `prisma/schema.prisma`
  - `src/participant/application-store.js`, `src/participant/application-drafts.js`, `src/routes/participant.js`
  - `views/participant/application.ejs`, `views/participant/workspace.ejs`, `public/css/main.css`
  - `scripts/workspace-preview.js` (check), `scripts/lib/workspace-browser.js` (Overview steps)
  - `test/prior-revision.js` (later-migration list)
  - `docs/DECISIONS.md`, this file
- Not touched: `outputs/` and the two untracked design-concept previews.

### Checks actually run (Git Bash on Windows; PGlite 0.4.3, Chrome through playwright-core)

| Command | Result |
| --- | --- |
| `npx prisma validate`, `npx prisma generate` | Valid; client generated |
| `npx prisma migrate diff --from-schema <schema at HEAD> --to-schema prisma/schema.prisma --script` | Its enum and column statements match the migration. CHECKs and triggers were added by hand |
| `node --test test/application-information.test.js` | 8/8 passed, 0 skipped. Covers: field rules and release wording (UTC calendar day); explicit copy of selected fields only; release certainty kept; copy-then-confirm; later profile and staff release changes leaving the draft row identical; application-only edits leaving the profile unchanged; stale information and planning pages; a copy from a page that showed an earlier profile; an answers page made stale by an information save; forged token and missing revision; other-participant 404s, signed-out and professional-cookie denial on all three pages; provider, reviewer and COIII pages; the source-boundary check; review rows equal the saved database values for both information and answers; missing items and their links; the review writes nothing and can't be posted to; session end; read-only past day 60; database guards |
| Two temporary mutations (restored afterward): no draft-revision check in the information save, and recording confirmation in the same save as a copy | Each failed its test as expected (`200 !== 409`; the copy notice was missing) |
| `node --test test/browser/application-information.test.js` | 1/1 passed: the keyboard-only walkthrough at 390px with JavaScript on (planning → start → copy with Space and the release radio with arrow keys → confirm → review → missing-question link → later profile change, review unchanged), plus a no-overflow check at 1280px. Screenshots: `test-results/browser/planning-saved-390.png`, `information-copied-390.png`, `application-review-390.png`, `application-review-1280.png`. Viewing them showed run-together copy labels; fixed by wrapping each label's text in one element, then rerun and passed |
| `node --test test/application-drafts.test.js` | 12/12 passed (before the view wording changes; the full suite below covers it after) |
| `npm run check` (syntax, `prisma validate`, all `test/*.test.js`) | Syntax 240/240. 1,583 tests: 1,580 passed, 0 failed, 3 skipped (the PostgreSQL-only cases). This includes the prior-revision upgrade rehearsal with the new migration |
| `node --test --test-concurrency=1` with the application drafts, application information, preview application, inquiry drafts and inquiry submissions browser files | 9/9 passed |
| `node --test --test-concurrency=1 test/browser/saved-programs.test.js test/browser/profile.test.js` | 20/20 passed |
| `node scripts/workspace-preview.js --check` | Passed every check (see Preview above) |

Not run: the remaining browser files (unchanged areas) and any PostgreSQL suite.

### Limits (actual)

- **PGlite only.** No real PostgreSQL or Neon run. Concurrent information and planning saves are serialized by the single connection, not raced. The new lock (the profile row before the session's share lock on it) is unexercised under real contention.
- **No staff screen sets a release date.** It comes from the seed or, in tests, a labeled direct write.
- Not built:
  - staff-proposed profile changes and the participant's confirmation of them (PRD section 7);
  - assistance;
  - documents;
  - approval and consent of an exact version;
  - submission and delivery;
  - guided migration to a newer form version (the owner decision on when a superseded version stops being accepted is still open).
- The review page is not wireframe 09's approval step: it has no approval control.
- Amber's own `.rehearsal/workspace-preview` was not opened. No hosted, Railway or real-provider checks. Amber's own browser and real tablet behavior are not verified.

### Next

Codex review of this slice. Then the owner decision on superseded form versions, and the next bounded step: final approval and consent of the exact version, or staff-supported documents.

## Participant application drafts (December 11, ready for review)

Prompt: the fictional participant's private application draft (PRD §§11–12, wireframes 04–07, the form-review and capability decisions). Stopped at save and resume. Common-profile reuse, assistance, documents, final review, consent, submission and delivery are not built.

### Existing-folder upgrade repair (Claude, December 11): adopt the earlier launcher's setup

- **Problem.** A preview prepared by the earlier launcher has no setup record. The previous repair ran every step once more on such a folder, which would turn back on a setting or Participant C's permission that had been turned off on purpose.
- **Repair** (`scripts/lib/preview-application.js`).
  - **Adoption.** When a folder has no record, `adoptEarlierSetup` first reads the database (read-only) for the earlier launcher's traces. These are:
    - C's application permission turned on with the preview's fictional reason;
    - a Canyon Path form version holding the example's first question;
    - a Saguaro COIII delegation with that reason.
  - **What is adopted.** The earlier launcher always ran the steps in order. So a permission or form trace adopts the settings and permission steps, and a delegation trace adopts the settings step. Adopted steps are recorded as done (`adopted` in the record) and never run, so nothing is turned back on.
  - **The form step is never adopted.** It only adds a form when none exists, and it already leaves an open form it didn't start alone.
  - **New folders** have no traces, so they adopt nothing and are set up automatically as before.
  - **The record is written before the first step runs**, even when nothing was adopted. An interrupted setup therefore always has a record and is resumed. It is never mistaken for an earlier launcher's folder.
  - **Limit.** If an earlier launcher had stopped after the settings step without leaving any trace, the folder can't be told apart from a new one. The settings step then runs once.
- **Regression** (`test/browser/preview-application.test.js`, extended).
  - The first launch on a new folder now also checks that nothing is adopted (`adopted: []`).
  - After the existing third launch, the Saguaro facility setting is also turned off directly. The setup record is then removed from the private state, leaving the earlier launcher's traces in the database.
  - A fourth launch adopts settings and permission. All three stay off, and no form, permission change or delegation is added. The message names all three, and the record is `{ done: [all three], adopted: ["channels", "permission"] }`.

**Checks actually run** (Git Bash on Windows; PGlite 0.4.3, headless Chrome through playwright-core):

| Command | Result |
| --- | --- |
| `node --test test/browser/preview-application.test.js` | 1/1 passed, 0 skipped (about 21 s; four launches) |
| The same test with adoption temporarily disabled (restored afterward) | Failed as expected: the earlier-launcher folder had all three turned back on (`[true, true, true]` instead of `[false, false, false]`) |
| `node scripts/workspace-preview.js --check` (`.rehearsal/workspace-preview-check`, already recorded) | Passed every check, including "the participant starts, saves and finds the fictional application draft" |

Nothing else was rerun. Amber's own `.rehearsal/workspace-preview` was not opened. On its next launch it is adopted from its traces (if the earlier launcher prepared it) or set up automatically.

### Preview setup repair (Claude, December 11): prepare once, resume, respect later changes

- **Problem.** The preview re-ran every preparation step at each launch. A setting or permission turned off afterward was turned back on at the next launch.
- **Repair** (`scripts/lib/preview-application.js`, `scripts/workspace-preview.js`, `scripts/lib/rehearsal.js`).
  - **Recording.** Each of the three steps (channel settings, Participant C's permission, Canyon Path's form) is recorded in the preview's private state as soon as it finishes (`applicationExample.done` in `private/secrets.json`). A recorded step never runs again.
  - **Resuming.** An unfinished step isn't recorded, so the next launch resumes it. Each step still adds only what is missing. The form step records the version it starts at once, so a draft or review it left unfinished is completed next time. An open form someone else started is still left alone.
  - **After setup.** Once every step is recorded, the launch writes nothing. If something the example needs is off, the terminal and Overview say so: "The application example was prepared earlier. Since then, … were turned off or changed. The preview leaves them as they are…". An interrupted setup says it will continue at the next launch.
  - `previewPreparation` is the one hook both the launcher and the regression use. `writeState` is now exported from the rehearsal module.
  - A preview prepared before this repair has no record. *Superseded by the existing-folder upgrade repair above:* its setup is now adopted from the earlier launcher's traces and nothing is turned back on.
- **New regression** (`test/browser/preview-application.test.js`): a new rehearsal folder in the system temporary directory, the real rehearsal and preview browser contexts in headless Chrome, and three launches:
  1. The editor's sign-in fails (labeled test substitute for that one helper). The settings and permission steps are recorded, the form step isn't, and no form exists.
  2. The form step resumes and publishes; all three steps are recorded with the form version. Then Canyon Path's application setting is turned off directly (no screen exists), and the Saguaro COIII turns Participant C's application permission off through the ordinary DOC capability page.
  3. Both stay off. No form, permission change or delegation is added beyond the COIII's own change. The message names both, and the record is unchanged.

**Checks actually run** (Git Bash on Windows; PGlite 0.4.3, headless Chrome through playwright-core):

| Command | Result |
| --- | --- |
| `node --test test/browser/preview-application.test.js` | First run: failed only because my count included the seed's existing permission change for Participant A. It now counts Participant C's only. Then 1/1 passed, 0 skipped (about 23 s) |
| The same test with the preparation temporarily made to ignore recorded progress (restored afterward) | Failed as expected: the third launch found Canyon Path's setting and C's permission back on (`[true, true, true]` instead of `[true, false, false]`) |
| `node scripts/workspace-preview.js --check`, twice, on the existing `.rehearsal/workspace-preview-check` (prepared before this repair) | Run 1 found every step done, recorded them, and passed every check. Run 2 skipped preparation and passed every check, including "the participant starts, saves and finds the fictional application draft" |
| `npm run check:syntax` | 237/237 files passed |

Not rerun for this repair: the participant application HTTP and browser tests (no application code changed), the full suite and `test/rehearsal.test.js` (the rehearsal module change is the `export` keyword only). Amber's own `.rehearsal/workspace-preview` was not opened. It gets the one-time record on its next launch.

### What it does

- **Program profile (wireframe 04).** Questions and applications now offers one of:
  - **Start application**, when the participant may start one;
  - **Continue your application**, with what is still needed, when a draft exists;
  - the reason a new one can't be started. Each reason is worded on its own: the participant's permission, the facility setting, the program's setting, no representative, no published form, or a research or paused listing.

  The profile note says a draft can be saved but sending isn't available.
- **Start page.** `/participant/applications/new/:programLocation` lists the published form's questions: required or optional, and what each answer looks like. Start application saves an empty private draft **pinned to exactly that form version**. If another version was published after the page opened, nothing starts and the page shows the current questions.
- **Draft page (wireframes 06–07).** `/participant/applications/:id` shows:
  - status Draft · Not sent, the form version and the last save;
  - "Only you can see this draft";
  - **What's still needed**, linking each blank required question to its field, with "N of M questions answered" (no percentage);
  - the four question types: text input, radio groups with a separate "Not answered yet" option, and a number input with its unit;
  - **Save draft**;
  - the later parts of an application, listed as not available yet.

  Validation errors keep every typed answer, focus an error summary whose links lead to each field, and save nothing.
- **My workspace (wireframe 05).** **My applications** comes before My questions, with the program, status, what is still needed, the form version, the last save and **Continue application**.
- **Server rules.**
  - **Starting.** One Serializable transaction re-reads everything at the action:
    - the session;
    - the program (shown, provider-managed, participating, its application setting, a representative);
    - the published form version;
    - the participant's effective application permission.
  - **Duplicate starts.** One active draft per participant and program-location, enforced by an advisory lock and a partial unique index.
  - **Saving.** Each save is a compare-and-set on the draft revision. An older page writes nothing, and shows the saved answers beside its typed ones. An identical save writes nothing. Editing an existing draft never needs the application permission, facility setting, program setting or a currently published form, only a shown listing.
  - **Database triggers:**
    - a draft starts on its location's published version;
    - the version and the participant never change;
    - each change advances the revision by one;
    - every answer belongs to a question of the draft's own version and fits it.
  - **Privacy.** Answers are only in POST bodies, never in URLs or logs. Another participant's draft is a 404. No staff, provider or reviewer page reads the draft tables.
- **A newer form publication** supersedes the draft's version without touching it. The draft keeps its questions and answers, still saves, and says a newer version exists. New drafts start on the newer version.
- Decisions and assumptions are in [DECISIONS.md](DECISIONS.md#participant-application-drafts---december-11-2026). One needs the owner: when a superseded version stops being accepted for existing drafts.

### Preview: exact clicks (Open SteadRoute Preview.cmd)

At launch, before the window opens, the terminal prints "Preparing the fictional application example…" and then "The fictional application example is ready." The Overview window repeats that line and these steps:

1. Choose **Participant** (fictional Participant C at Saguaro; signs in automatically).
2. Choose **Find housing**, then **Search**.
3. Open **Canyon Path Residence**. Under **Questions and applications**, choose **Start application**.
4. Read the four questions (version 1), then choose **Start application**.
5. Answer some questions. For example, choose **Not sure yet** for the move-in window and leave the required city blank. Then choose **Save draft**. "What's still needed" lists question 1.
6. Choose **Back to my workspace**. The draft is under **My applications**. Choose **Continue application** to resume it.

The preparation runs each step once and records it; later changes are kept (see the repair above). It keeps existing preview data and only adds what is missing:
- the two fictional application settings;
- through the ordinary DOC pages, the Saguaro supervisor's authorization of the COIII, then the COIII turning on C's application permission, each with a recorded fictional reason;
- through the ordinary editor and reviewer pages, Canyon Path's form.

An already published form is reused. An open unpublished one is left alone, and the Overview says how to finish it. Because the COIII can now manage permissions, **DOC workstation** opens the Saguaro queue directly instead of /professional.

### Changed paths (all unstaged)

- New:
  - `prisma/migrations/20261222120000_participant_application_drafts/migration.sql`
  - `src/participant/application-answers.js`, `src/participant/application-store.js`, `src/participant/application-drafts.js`
  - `views/participant/application-start.ejs`, `views/participant/application.ejs`
  - `scripts/lib/preview-application.js`
  - `test/application-drafts-fixture.js`, `test/application-drafts.test.js`, `test/browser/application-drafts.test.js`, `test/browser/preview-application.test.js`
- Changed:
  - `prisma/schema.prisma`
  - `src/services.js`, `src/app.js`, `src/routes/participant.js` (shared response handler for question and application pages), `src/routes/programs.js`, `src/catalog/profile.js`
  - `views/program.ejs`, `views/participant/workspace.ejs`, `public/css/main.css`
  - `scripts/workspace-preview.js`, `scripts/lib/workspace-browser.js`, `scripts/lib/rehearsal.js` (comment, exported `writeState`)
  - `test/helpers.js`
  - `test/migration-constraints.test.js` (tables 53 → 55)
  - `test/prior-revision.js` (later-migration list)
  - `docs/DECISIONS.md`, this file
- Not touched: `outputs/` and the two untracked design-concept previews.

### Checks actually run (Git Bash on Windows; PGlite 0.4.3, Chrome through playwright-core)

| Command | Result |
| --- | --- |
| `npx prisma validate`, `npx prisma generate` | Valid; client generated |
| `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script` | Its statements for the two new tables, indexes and foreign keys match the migration |
| `node --test test/application-drafts.test.js` | 12/12 passed, 0 skipped. Covers: answer rules; start, partial save and resume after sign-out; validation errors; stale saves; duplicate start; cross-account, signed-out, professional-cookie, provider, reviewer and staff denial; the source-boundary check; a newer publication leaving the draft intact; start rules versus editing; read-only after day 60; session end; database constraints |
| `node --test test/browser/application-drafts.test.js` | 3/3 passed: the keyboard-only walkthrough at 390px with JavaScript on and off, and at 1280px. Screenshots are in `test-results/browser/application-*.png` |
| `npm run check` (syntax, `prisma validate`, all `test/*.test.js`) | 1,575 tests: 1,572 passed, 0 failed, 3 skipped (the PostgreSQL-only cases) |
| Browser files for affected pages: application drafts, inquiry drafts, inquiry submissions, profile, saved programs | First run: 25/27. Two failures were mine: the workspace section reused the `questions` class that `test/browser/inquiry-submissions.test.js` selects, and my test waited on an Enter-key submit incorrectly. After the fixes, the application drafts, inquiry submissions and inquiry drafts files passed 7/7 |
| `node --test test/application-drafts.test.js test/inquiry-drafts.test.js test/saved-programs.test.js` after those fixes | 58/58 passed |
| `node scripts/workspace-preview.js --check` (headless Chrome, existing `.rehearsal/workspace-preview-check`) | Run 1 applied the new migration and did the full preparation; editor passed, then COIII failed because /professional had become a chooser (fixed). Runs 2–5: all workspace checks passed, plus "the participant starts, saves and finds the fictional application draft", on both the start and continue paths. A read-only database inspection after run 1 confirmed: one form, published with all three checks; both settings on; C's permission and the delegation, each with the fictional reason |

Not run: the remaining browser files (unchanged areas) and any PostgreSQL suite.

### Limits (actual)

- **PGlite only.** No real PostgreSQL or Neon run. The drift check and two-connection races were not run because no `TEST_DATABASE_URL` is configured. On PGlite, simultaneous starts and saves are serialized by the single connection, not raced.
- `prisma migrate diff --from-empty --to-schema` produced the tables, indexes and foreign keys. The migration's tables match that output. CHECKs and triggers were added by hand.
- Not built:
  - your-information (common profile) copy and review;
  - staff assistance and editing handoff;
  - documents;
  - final review and consent;
  - submission and delivery;
  - withdrawal or discarding a draft;
  - guided migration to a newer form version;
  - conditional, sensitive and other question types;
  - autosave;
  - the retention purge.
- The preview's channel settings are direct writes, because no management screen exists. Amber's own `.rehearsal/workspace-preview` was not opened. It receives the same additive preparation on its next launch. The full preparation ran on the existing `.rehearsal/workspace-preview-check` folder.
- No hosted, Railway or real-provider checks. Amber's own browser and real tablet behavior are not verified.

### Next

Codex review of this slice. Then the owner decision on superseded form versions, and the next bounded application step: your-information copy and review, or final review and consent.

## Provider application forms (December 10, ready for review)

Prompt: the first housing application slice with fictional records (PRD §11, AC12, wireframes 13 and 15). Stopped at reviewed form publication, before conditional or sensitive questions, participant drafts, documents, consent and delivery.

### Form review repair (Claude, December 10): the two Codex findings

1. **Publication checks are cleared when the submission has moved on.**
   - **Cause.** The provider `render` helper spreads its last argument over the loaded page data. So a refused decision's `typed` checks reached the page unchanged, even after the loader built a decision form for the newer submission.
   - **Repair** (`src/routes/provider-forms.js`). The review page now keeps what was typed out of that argument and decides it after loading. Checked boxes and a typed reason come back only when all of these are true:
     - the refusal was a validation error (400);
     - its submission ID, revision and digest equal the pending submission and the digest of the questions now shown.
   - Every other case shows empty checks: a stale or repeated decision (409), or a submission that changed before the page re-rendered. When earlier checks were cleared and the reviewer can still decide, the page explains why under **Confirm each check** (`#checks-cleared`, `views/provider/form-review.ejs`).
   - Nothing changed in the service: `publishForm` already required all three checks and the exact submission on every POST. The repair is to what the page shows.
2. **The provider overview is accurate** (`views/provider/overview.ejs`). It now says:
   - listing editors can draft and submit each location's application form;
   - a designated reviewer who didn't work on it can publish it;
   - participants can't fill out or send applications yet, and publishing a form doesn't turn applications on.

   Delivered inquiries, applications and offers are still listed as not built.

**New tests** (`test/application-forms.test.js`, two cases):
- **Returned, edited and resubmitted.** The reviewer's tab is loaded on the first submission. A second reviewer returns the form, and the editor rewrites question 1 and resubmits. Publishing from the old tab with all three boxes checked is refused with 409, and nothing is written. The page shows the rewritten question, the new submission ID and digest, no checked box, and the cleared-checks note.
- **Then fresh confirmation.** Publishing again with no boxes is refused with 400, naming each check, and nothing is written. A 400 for the same submission with one box missing keeps the other two checked, with no cleared note. Confirming all three publishes the resubmitted questions, with `reviewedDigest` equal to the new digest.
- **Overview wording.** The overview states what editors and reviewers can do and that participants can't apply. The old "Forms, … are not built yet" wording is gone.

**Checks actually run** (Git Bash on Windows; PGlite 0.4.3, and Chrome through playwright-core):

| Command | Result |
| --- | --- |
| `node --test test/application-forms.test.js` before the `render` fix | 13 passed, 1 failed. The new regression found all three boxes still checked after the stale publish, which reproduces the finding |
| `node --test test/application-forms.test.js` | 14/14 passed, 0 skipped |
| `node --test test/browser/application-forms.test.js` | 1/1 passed, 0 skipped (the keyboard walkthrough from draft to publication) |
| `node --check src/routes/provider-forms.js` | Passed |

Not rerun for this repair: the migration constraints, the upgrade rehearsal, the full suite and the other browser files. No schema or service file changed. A search found no other test that matches the replaced overview wording. Real PostgreSQL is still not exercised.

### Codex review

- Independently ran `node --test --test-concurrency=1 test/application-forms.test.js test/browser/application-forms.test.js test/migration-constraints.test.js test/prior-revision-upgrade.test.js`. 682 passed, zero failed or skipped. PGlite and Chrome only.
- On a stale publication POST, the route regenerates the decision form from the current submission but preserves the earlier confirmation flags. Reset them on a stale response and cover a returned, edited and resubmitted form. Preserve checked values only on validation errors for the same submission, revision and digest. Update the obsolete provider overview text in the same repair.
- Started an isolated fictional browser preview in `.rehearsal/application-forms-preview` at `http://127.0.0.1:3122` (web) and `http://127.0.0.1:3123` (DOC). Both health checks returned 200.

### What it does

- **Editor (wireframe 13).** Listing responsibilities now shows an "Application form" block for each location: the published version and question count, and whether a draft is open, in review or returned. It links to `/provider/programs/:program/forms/:location`.
- **Drafting the form.** A current listing editor for the program can:
  - start the location's first form, or a draft copied from the published version;
  - add, edit, move and remove questions of four types: short text, single choice, yes/no/unsure and number;
  - submit the exact version, with an attestation that the questions are accurate, needed and not sensitive.
  Every write is bound to the draft ID and revision. Submitting is also bound to the digest of the questions shown.
- **Reading versions.** Any version of the location can be read by ID at `.../versions/:id`. A reviewed research listing offers no form.
- **Reviewer (wireframe 15).** A designated reviewer finds forms waiting at `/provider/form-reviews`, linked from the professional workspace, the program chooser and publication review. The review page shows the exact submitted questions as an applicant would see them, with changes against the version they replace. The reviewer then either:
  - returns the form with a reason (the draft comes back at the next revision); or
  - publishes it after three checks: read exactly as shown, nothing sensitive, and needed for the housing decision.
  Publishing replaces the earlier version, which becomes SUPERSEDED and stays readable by ID.
- **Server rules.**
  - The editor scope and the reviewer's platform role are rechecked inside every Serializable transaction.
  - The submitter and every author of a version can't decide it. This is enforced in the service and by triggers.
  - Stale submissions, revisions and digests, and duplicate decisions, write nothing.
  - Published and superseded versions are immutable at the database.
  - No participation, inquiry or application setting is read for writing. Applications stay off.
- Decisions and assumptions are in [DECISIONS.md](DECISIONS.md#provider-application-forms-and-their-review---december-10-2026).

### Changed paths (all unstaged)

- New:
  - `prisma/migrations/20261221120000_application_forms/migration.sql`
  - `src/provider/application-forms.js`, `src/routes/provider-forms.js`
  - `views/provider/form.ejs`, `form-question.ejs`, `form-question-fields.ejs`, `form-questions.ejs`, `form-problem.ejs`, `form-version.ejs`, `form-reviews.ejs`, `form-review.ejs`
  - `test/application-forms.test.js`, `test/application-forms-fixture.js`, `test/browser/application-forms.test.js`
- Modified:
  - `prisma/schema.prisma` (four models, three enums, back-relations)
  - `src/provider/workspaces.js` (form methods and the listing summary), `src/routes/provider.js` (mounts the form routes)
  - `views/provider/listing.ejs`, `views/provider/reviews.ejs`, `views/provider/choose.ejs`, `views/professional/workspace.ejs` (links and summary), `views/provider/overview.ejs` (form wording, review repair), `public/css/main.css` (preview styles)
  - `test/migration-constraints.test.js` (tables 49 → 53, 14 form rule cases), `test/prior-revision.js` (the expected later-migration list now ends with this migration)
  - `docs/DECISIONS.md`, this file

### Checks actually run (Git Bash on Windows, PGlite 0.4.3 and Chrome through playwright-core)

| Command | Result |
| --- | --- |
| `npx prisma validate`, `npx prisma generate` | Valid; client generated |
| `node --test test/application-forms.test.js` | 12/12 passed, 0 skipped: units; build, edit, move and remove at the current revision; cross-program, cross-location, other-role and cross-token denial with nothing written; research listing refused; author-reviewer refused (service and direct database writes); submitter-only reviewer refused; stale, duplicate and unconfirmed decisions write nothing; v1 kept unchanged and readable by ID after v2 is published, with no channel change; stale submit digest and the in-review lock |
| `node --test test/migration-constraints.test.js` | 668/668 passed (includes the new form cases and 53 tables) |
| `node --test test/prior-revision-upgrade.test.js` | 1/1 passed on PGlite |
| `node --test test/browser/application-forms.test.js` | 1/1 passed: keyboard only. The editor at 1280 px starts the form, follows a validation error, adds a single-choice and a number question, moves one and submits. A different reviewer at 390 px is refused with no checks, then confirms and publishes. No overflow and no page errors. The editor then reads version 1 by ID. Screenshots are `test-results/browser/form-*.png` |
| `npm run check:syntax` | 227/227 files passed |
| `node --test --test-concurrency=6 "test/*.test.js"` (the full `npm test` set) | 1,561 tests: 1,558 passed, 0 failed, 3 skipped (the existing PostgreSQL-only race cases) |
| `node --test --test-concurrency=3` on `test/browser/provider-*`, `application-forms`, `professional-*`, `local-rehearsal` and `presenter-switcher` | 21/21 passed, 0 skipped |

Note: a first full run at the default concurrency (23 files at once on this 24-core, 16 GB machine) failed across unrelated files with memory exhaustion: PGlite `Aborted()`, `Array buffer allocation failed`, `VirtualAlloc failed`, and scrypt `Deriving bits failed`. Those were not assertion failures. The rerun above with six files at a time passed. `npm test` itself was not rerun at default concurrency.

### Limits (actual)

- **PGlite only.** No real PostgreSQL or Neon run. The `prisma migrate diff` drift check (`test/db`) and the two-connection races were not run because no `TEST_DATABASE_URL` is configured. PGlite has one connection, so simultaneous decisions are serialized, not raced.
- Sensitive content is excluded by attestation and reviewer check, plus `sensitive = false` in the database. Wording is not screened automatically.
- Not built:
  - withdrawing a form from review, or discarding a draft;
  - notifications;
  - conditional and sensitive questions, and the other PRD question types;
  - participant use of forms, drafts, documents, consent and delivery;
  - guided migration when a version is replaced.
- No hosted, Railway or real-provider checks. Amber's own browser and real tablet behavior are not verified.

### Next

Codex review of this slice. Then the owner decisions on withdrawal and discard for forms, and the next bounded application step: conditional questions, or the separately authorized sensitive-question review.

## Local presenter workspace switcher (December 10, ready for review)

Prompt: a local presenter workspace switcher for the rehearsal, following docs/LOCAL_REHEARSAL.md.

### Switcher repair (Claude, December 10): the two Codex findings

1. **The selected Chrome data folder is used everywhere.** One choice now decides where profiles are read and where every window opens. When `--chrome-data <folder>` is given:
   - the profile list is read from that folder;
   - the switcher window is opened with `--user-data-dir=<folder>` (`presenterWindowArgs`);
   - every workspace button is opened with the same flag (`launchArgs(folder, address, chromeData)`).

   A profile folder name such as "Profile 3" therefore always means the profile from that same list. Without the option, Chrome's standard folder is read and the flag is left out: that is where Chrome looks by default. The command's start-up moved to `scripts/lib/presenter-switcher-command.js` (`parseSwitcherArguments`, `startSwitcher`) so its window launch can be tested with a recorded launcher. `scripts/switcher.js` keeps only output, signals and `stop`. The command now prints which Chrome data folder it uses.
2. **Malformed requests are refused, and the switcher keeps running.**
   - **Request targets:** read without `new URL()`. Only an origin-form path (`/…`, printable ASCII, not `//…`) is accepted. Absolute, authority, asterisk and malformed targets get 400. A request Node can't parse at all gets a 400 from the server's `clientError` handler.
   - **Tokens:** compared as bytes, with the byte lengths checked first. A value with the same text length but different byte length (non-ASCII) is unequal instead of throwing. Broken percent escapes decode leniently and are refused (403).
   - **Bodies:** over 512 bytes get 413 without being read further. A body cut off mid-request ends only that connection.
   - **Everything else:** request and response errors, and any failure inside the handler, become a refusal for that request.
   - **Unchanged:** the Host, Origin, Sec-Fetch-Site and loopback checks, the four profiles, and the DOC entry's own workstation grant gate.

Changed paths (unstaged; none in the committed first-listing slice):
- `scripts/lib/presenter-switcher.js`;
- `scripts/lib/presenter-switcher-command.js` (new);
- `scripts/switcher.js`;
- `test/presenter-switcher.test.js`;
- `docs/LOCAL_REHEARSAL.md` (one sentence on `--chrome-data`);
- this file.

New regressions in `test/presenter-switcher.test.js`:
- **Selected folder:** for a selected folder, the switcher window and each of the four workspace launches name that folder and their own profile in it. The window uses its "SR Presenter" profile, or the folder's last-used profile when it has none. The DOC button still opens the DOC entry.
- **Malformed requests (in process):** every malformed request below gets its refusal (or a closed connection), nothing is launched, and the page and a real button still work afterwards.
  - **Targets:** absolute; broken absolute (`http://[/`); asterisk; double-slash; a control character; non-HTTP bytes.
  - **Tokens:** non-ASCII of the same length; broken escapes; a repeated token.
  - **Bodies:** an oversized body; a body cut off mid-request.
- **Malformed requests (the command):** the same requests sent to `scripts/switcher.js` running as a separate process. It stays running (an uncaught failure would end it), still serves the page, and stops cleanly on `stop`.

| Command | Result |
| --- | --- |
| `node --test --test-concurrency=1 test/presenter-switcher.test.js test/browser/presenter-switcher.test.js` | 15 passed (14 unit and command, 1 Chrome), 0 failed, 0 skipped |
| `node scripts/check-syntax.js` | 222/222 |
| Manual: installed Chrome, headless, `launchArgs("Profile 7", <address>, <temporary folder>)` | Exit 0. The address loaded, and Chrome created `Profile 7` inside the selected folder, so the flag names the folder Chrome uses |

Limits:
- The regressions don't fail-test the old code: it was replaced in place, and the old failure (an exception escaping the request handler) was established by reading the code, not reproduced here.
- Opening a window in an already running Chrome with a non-standard data folder wasn't exercised. Chrome treats each data folder as a separate browser, so such a folder opens its own Chrome window.
- Amber's own use with her profiles is still not performed.

### Initial Codex review of the presenter switcher (before repairs)

- `node --test --test-concurrency=1 test/presenter-switcher.test.js test/browser/presenter-switcher.test.js` passed 13/13 with zero skipped. The browser check uses separate contexts and a substituted launcher. Real Chrome profile handoff was not independently exercised.
- `--chrome-data` must use the same profile root for discovery and both launches, or be removed as a supported option. The current CLI test uses `--no-open` and does not cover the launch arguments for a custom root.
- Handle malformed request targets and tokens with a refusal that keeps the switcher running. Preserve the existing loopback and workstation boundaries.

### What it is

- **Command:** `npm run demo:switcher` (`scripts/switcher.js`, `scripts/lib/presenter-switcher.js`). It serves one page on 127.0.0.1:3109 and opens it as a small Chrome window, in the profile "SR Presenter" if it exists, otherwise Chrome's last-used profile.
- **Buttons:**

  | Button | Chrome profile | Opens |
  | --- | --- | --- |
  | Participant | SR Participant | `/participant` |
  | Provider | SR Canyon Path editor | `/provider` |
  | DOC workstation | SR DOC workstation | `/professional` on the DOC entry |
  | Publication reviewer | SR SteadRoute reviewer | `/provider/reviews` |
  | Participant sign-in (Saguaro), smaller | SR Participant | Saguaro's sign-in page |

  Each button runs `chrome --profile-directory=<that profile's folder> <address>`, so an active session in that profile is reused and an ended one gets the application's own sign-in.
- **Why the Participant button has a second action:** the hosted participant page tells a signed-out participant to use their facility's own link. Making it show the sign-in form would change the application, which the prompt ruled out.
- **What it reads:**
  - the running rehearsal's addresses from `runtime.json` (no secrets). It refuses anything but `http://127.0.0.1:<port>`, a stopped process, or a file left from an earlier run;
  - the names of Chrome's profiles from Chrome's `Local State` (read-only).

  It never reads the rehearsal's `private` folder, and it stores, prints and logs no credentials or cookies. It never creates or changes a Chrome profile; a missing or duplicated name is shown next to its button.
- **Protection:** the page listens on 127.0.0.1 only and sets no cookie. A button works only with that run's random page token, sent from the page's own address (Host, Origin and Sec-Fetch-Site are checked), so another site can't make it open windows.
- **Application:** unchanged. The DOC button opens the DOC entry like any other browser, so only the approved workstation grant opens it.

Changed paths (all unstaged):
- `scripts/switcher.js` (new) and `scripts/lib/presenter-switcher.js` (new);
- `test/presenter-switcher.test.js` (new) and `test/browser/presenter-switcher.test.js` (new);
- `package.json` (one script, `demo:switcher`);
- `docs/LOCAL_REHEARSAL.md` (new "Workspace switcher (optional)" section);
- this file.

### Checks actually run

| Command | Result |
| --- | --- |
| `node --test test/presenter-switcher.test.js` | 12 passed. Covers: the four destinations and exact Chrome arguments; profile-name and address checks; refusals for a wrong token, another origin, cross-site, an unknown action, another Host and a stopped rehearsal; a missing profile, missing Chrome and a failed Chrome start; no cookie; the command starting and stopping. |
| `node --test test/browser/presenter-switcher.test.js` | 1 passed (Chrome, hosted web and DOC entries in-process). Separate browser contexts stand in for the four profiles. Keyboard-pressed buttons show, in order: signed-out sign-ins, and DOC refused without a grant; sessions reused after sign-in; sessions kept separate, with only the DOC profile holding the grant; the normal sign-in again after the idle limits. |
| `node scripts/check-syntax.js` | 221/221 |
| Manual: installed Chrome, headless, a temporary empty user data folder, the switcher's own arguments (`--profile-directory=Profile 7 <address>`) | Chrome started (exit 0) and loaded the address |

A real-browser defect was found and fixed: `Referrer-Policy: no-referrer` made Chrome send `Origin: null` on the page's own buttons, which the origin check refused. It is now `same-origin`.

### Limits (actual)

- **Launcher substituted in the browser test:** contexts stood in for Chrome profiles. That Chrome opens the address in Amber's real, already-running profile window wasn't automated, because it would open windows in her own profiles.
- **Editor and reviewer sessions in the browser test** were placed as a labeled fixture cookie (their fixture-made authenticator sessions). The hosted test composition's random authenticator key can't verify fixture-made authenticators. The participant and the DOC COIII signed in through the normal pages, and signed-out and expired cases used the real sign-in pages.
- **Not performed:** Amber's own use of `npm run demo:switcher` with her four profiles, and any other OS or browser.
- **Manager profile:** the first-listing walkthrough's "SR Canyon Path manager" profile has no button (the prompt named four).

### Next

Review. Then Amber runs `npm run demo:rehearse`, waits for **Ready.**, and runs `npm run demo:switcher` in a second window.

## First-time provider listing publication (December 10, ready for review)

Prompt: first-time provider listing publication (PRD §§8–10, AC11, wireframe 15). It stops at first publication. Provider verification, applications, AI drafting and deployment are deferred.

The [review repairs](DECISIONS.md#first-time-listing-review-repairs---december-10-2026) add the `20261220120100_first_listing_review_repairs` migration. The repair requires an independent reviewer for ordinary listing fields as well as policy proposals. Current support for a proposal counts toward the contact-or-source requirement. The draft notices and the overview report the actual publication and channel states.

### Codex re-review after repairs

- A current public source supporting reentry acceptance can satisfy the contact-or-source check without another listing field. Stale support is refused. A reviewer who entered a submitted field is blocked from publishing or returning it, including for revisions. A separate reviewer can decide. The first-listing notices and each channel's displayed state were verified.
- Independent runs: syntax 221/221, valid Prisma schema, first-listing suite 14/14, eight targeted reruns for draft lifecycle, publication and reentry, six targeted workspace and waiting-policy cases, and 7/7 Chrome checks. The migration constraints and populated upgrade passed in the broader run. Broader parallel tests reported memory-allocation and cryptography failures, so the affected workflow checks were rerun serially. The full app suite and real PostgreSQL remain unverified in this review.

### Initial Codex review (before repairs)

- A saved positive reentry proposal with a current public source and all other fields unknown was refused at submission (409). PRD §8 allows a legitimate contact **or** source. Check the proposal's eligible source at submission and publication without requiring unrelated fields.
- A dual-role reviewer entered the first listing's public contact and rent, a separate editor proposed reentry acceptance and submitted, and the same reviewer successfully published (200). Apply the recorded independence rule to the exact submitted values, including ordinary listing fields, and verify that a separate reviewer can still decide.
- First-draft save, withdrawal and discard were reproduced with success messages referring to a published listing that does not exist. The return message has the same wording by inspection. The overview also says listings are unbuilt and labels interactions available when both channels are off. Make those states accurate without changing the channel settings.
- Independently passed: 221/221 syntax files, Prisma schema validation, 787 focused tests across first listing, provider drafts, publication, draft lifecycle, workspace scope, hosted mailbox, migrations and rehearsal, 22 enrollment/hosted-service/upgrade checks, and seven Chrome checks across first listing, publication review and draft lifecycle. Zero failed or skipped in those suites. Database-backed checks used local PGlite. No real PostgreSQL run.

### What changed

**Recording a program.**
- An **organization-wide** provider manager of an active, fictional organization records a program (name, category) and its Arizona location: city, AZ, optional Arizona ZIP code. Pages: **Add a program to …** on `/provider` and on the program overview, at `/provider/organizations/:id/programs/new`.
- No address or exact coordinates are collected. Public coordinates come from the stored demonstration reference point for the ZIP code or city (GENERALIZED); for an unlisted place they stay unknown.
- The new program-location is PARTICIPATING with inquiries and applications off, and has no listing version.
- Program-scoped managers, editors, reviewers, other organizations and the outside listener are refused (403). Duplicate names are refused, and simultaneous duplicates record one program.

**Organization-wide enrollment.** Enrollment now offers organization-wide manager, listing editor and intake roles per fictional organization (`organizationChoiceKey`), under the existing grant rules. This is in both the local demo and the hosted composition (`readEnrollmentChoices`).

**First listing.**
- A listing editor for the program starts the location's **first listing**: a provider-managed DRAFT with no base version, empty, with every unknown Not yet confirmed. It is allowed only while the location was never published.
- It uses the existing save, submit, withdraw, discard and review pages, with first-listing wording.
- Submission needs:
  - a supported accepts or accepts-with-conditions proposal;
  - a legitimate contact or current source, including qualifying support for a policy proposal;
  - evidence for each stated detail, other than policies with their own qualifying support;
  - the attestation;
  - the editor's whole-listing confirmation, which is required here.

**Review and publication.**
- The queue marks first listings, and the detail shows who recorded the program and location.
- A different designated reviewer publishes version 1 in one transaction: the six checks, the confirmed reentry value and its wording, reviewed evidence and the decision. Nothing is superseded.
- The clock starts at the submission, from the provider's confirmation. A confirmation older than 60 days blocks publication; the listing can only be returned.
- The program's or location's recorder can't decide it; neither can the submitter or a proposer.
- Participation, inquiries and applications are unchanged.

**Visibility and the revision path.** Before publication, the catalog, Arizona search, distance search, comparison and the direct profile (404) don't show the location. After publication they do. From then on, only the existing revision workflow applies.

**Rehearsal.** In new rehearsal folders, the Canyon Path manager and editor are organization-wide.

**Migration** `20261220120000_first_listing_publication` (additive; see the decisions file).

Changed paths (all unstaged):
- **Code:** `prisma/schema.prisma`, the new migration folder, `src/services.js`, `src/auth/professional-enrollment.js`, `src/hosted/services.js`, `src/provider/program-setup.js` (new), `listing-drafts.js`, `listing-submissions.js`, `listing-review.js`, `listing-snapshot.js`, `workspaces.js`, `src/routes/provider.js`, `scripts/lib/rehearsal-prepare.js`.
- **Views:** `views/provider/program-new.ejs` (new), `choose`, `overview`, `listing`, `draft`, `draft-lifecycle`, `review`, `reviews`.
- **Tests:** `test/provider-first-listing.test.js`, `test/provider-first-listing-fixture.js` and `test/browser/provider-first-listing.test.js` (new). Updated: `test/migration-constraints.test.js`, `test/provider-listing-drafts.test.js`, `test/rehearsal.test.js`, `test/hosted-mailbox.test.js`, `test/prior-revision.js`.
- **Docs:** `docs/DECISIONS.md`, this file.

Existing tests changed, and why:
- **Two draft-index cases** (`migration-constraints`, `provider-listing-drafts`) inserted a base-less second draft on a published location. The new guard now refuses that earlier, so they name the base to keep testing the one-open-draft index.
- **"A discarded version with no base version"** is now accepted, because a first draft has none. A case still refuses a discarded draft carrying publication data.
- **Fixed lists:** the mailbox test's allowed invitation scopes now include ORGANIZATION; the prior-revision upgrade's list of later migrations includes the new one.
- **Rehearsal roles:** they are now organization-wide.

### Checks actually run (PowerShell host, Git Bash, PGlite and Chrome)

| Command | Result |
| --- | --- |
| `node --test test/provider-first-listing.test.js` | 12 passed, 0 failed |
| `node --test test/browser/provider-first-listing.test.js` | 1 passed (keyboard: manager records the program → participant 5-mile search finds nothing, profile 404 → editor drafts, is refused without the whole-listing confirmation, submits → reviewer at 390 px is refused without checks, publishes → participant search finds it; profile shows unknowns and channels off; no page errors) |
| `node --test test/migration-constraints.test.js` | all passed (new "first-time provider listings" group: 21 cases) |
| `npm run check` | syntax 217/217; schema valid; 1,511 tests: 1,506 passed, 2 failed, 3 skipped (PostgreSQL-only races). Both failures were the fixed lists above. |
| `node --test test/hosted-mailbox.test.js test/prior-revision-upgrade.test.js` (after the list updates) | 13 passed, 0 failed |
| `node --test test/browser/provider-*.test.js test/browser/local-rehearsal.test.js` | 16 passed, 0 failed (existing revision, review, lifecycle, reentry and wait journeys, plus the rehearsal preparation with organization-wide people) |

The full `npm run check` was not repeated after the two list fixes; only those two files were rerun.

### Limits (actual, not assumed)

- **Engine:** PGlite only, with one connection. The "simultaneous" duplicate-program, double-start and two-reviewer cases show serialized outcomes, not real contention. No real PostgreSQL or Neon run.
- **Recording is fictional only.** Recording a program doesn't verify the organization. The provider is already verified (PRD §8 checks are deferred).
- **Enrollment choices load at startup.** A program recorded later gets no program-scoped enrollment choice until restart; organization-wide roles cover it at once.
- **Reference points:** coordinates use the hand-entered demonstration reference points. A city outside that list (for example Golden Valley) has unknown distance.
- **Provider channel settings** remain off for a newly recorded location. After the repair the overview shows both settings and marks interactions unavailable.
- **Earlier rehearsal folders** keep program-scoped people and can't record a program; use a new folder.
- **Not performed:** Amber's own rehearsal of these steps, real tablet or device review, and screen-reader review.

### Exact rehearsal steps (local, fictional; nothing leaves 127.0.0.1)

Use a **new** folder so the manager and editor are organization-wide. Use the [presenter guide](LOCAL_REHEARSAL.md) for profiles, sign-in and the authenticator.

1. **Start the rehearsal.** In PowerShell in the project folder, run `npm run demo:rehearse -- --data .rehearsal\first-listing` and wait for **Ready.**
   - Credentials are in `.rehearsal\first-listing\private\credentials.txt`; open it off the projector.
   - Authenticator codes: `npm run demo:rehearse -- --code manager --data .rehearsal\first-listing` (also `editor`, `reviewer`).
2. **Manager records the program** (new Chrome profile "SR Canyon Path manager"):
   1. Sign in at <http://127.0.0.1:3100/professional/sign-in> with the manager's email, password and code. **Choose a program** opens.
   2. Choose **Add a program to Canyon Path**, then **Add program** with nothing entered. The summary lists the name, type, city and confirmation; nothing is recorded.
   3. Enter **Program name** `Canyon Path North Residence (fictional)`, **Sober living**, **City or town** `Kingman`, **ZIP code** `86401`. Tick **I confirm this program is operated by Canyon Path Housing Collective (fictional) and is located in Arizona**, then **Add program**.
   4. The notice says it "is recorded for Canyon Path. It is not published", inquiries and applications are off, and distance uses ZIP 86401's reference point.
3. **Participant finds nothing yet** (SR Participant): **Find housing**, ZIP `86401`, **Within 5 miles**, **Search programs**. "No published programs match all of your criteria".
4. **Editor drafts and submits** (SR Canyon Path editor):
   1. Sign in. **Choose a program** lists both programs. Choose **Canyon Path North Residence (fictional)**, then **Listing responsibilities**, then **Start the first listing for Kingman, AZ**, then **Start the first listing**.
   2. Fill in **Program overview** `A shared sober-living residence in Kingman for people returning from incarceration (fictional).` and **Public phone number** `928-555-0142`.
   3. Recurring cost: **Confirmed**, `165`, **Per week**, **Per person**. Leave **Upfront costs** Not yet confirmed.
   4. Reentry: **Accepts people returning from incarceration**, **Provider confirmation**, `Letter from the program office about reentry acceptance (fictional)`, and today's date as YYYY-MM-DD.
   5. **Save draft**. "Draft saved".
   6. Under each **Support for:** group (Program overview, Public phone number, Mandatory recurring housing cost), choose **Provider confirmation**, describe it and enter today's date.
   7. Tick **I confirm these changes are accurate…** and choose **Submit for review**. It is refused: "A first listing needs it".
   8. Read the exact version shown, tick **I confirm the whole listing, exactly as shown above…** and **Submit for review**. "First listing (draft 1) submitted for review with your whole-listing confirmation".
5. **Reviewer publishes** (SR SteadRoute reviewer):
   1. Sign in, then **Publication review**. Under Waiting for review: **Canyon Path North Residence (fictional) · Kingman, AZ · draft 1**, marked "First listing · nothing published for this location yet".
   2. The page **Review a first listing** shows "Program recorded: By Fictional Canyon Path Manager", the empty starting point, and the clock basis "the provider's whole-listing confirmation when it was submitted".
   3. **Approve publication** with nothing ticked is refused.
   4. Tick all six checks and choose **Approve publication**. "Version 1 is published for Canyon Path North Residence (fictional), its first listing."
6. **Participant finds it** (SR Participant):
   1. Repeat the 5-mile search from `86401`. It appears.
   2. **View program**: reentry acceptance "Accepts people returning from incarceration", **$165 a week**, upfront and the other details "Not yet confirmed", and questions and applications "Not available".

After this, the editor's account covers two programs, so its sign-in opens **Choose a program**. The H7 walkthrough continues from there with **Canyon Path Residence**.

### Next task

Owner checkpoint, then personal rehearsal of the steps above. Real PostgreSQL verification remains pending across slices.

## DOC review decisions on participant questions (December 10, ready for review)

### Workstation lock-order repair (Claude, December 10)

**The finding.** `lockSession` (`src/staff/transaction.js`) locked the session row before its workstation grant. Grant revocation and replacement (`src/hosted/workstation.js`) take the grants table lock and delete the grant, and the cascade then deletes, and so locks, its sessions. That is grant first, session second, so the two orders could deadlock.

**Now**
- **Order.** `lockSession` reads, without a lock, which grant the session names. It share-locks that grant first, then the session row. This is the order revocation and replacement use.
- **Revocation won first.** If the grant is already gone, it stops there: the revocation committed before the locks, its sessions went with it, and the caller's `recheck()` refuses.
- **Still tied.** After locking the session, it checks that the session still names the grant it locked. Otherwise the session is treated as ended.
- **Local sessions.** A local session with no grant locks only its own row, as before.
- **Unchanged.** Callers (the logged read, decisions, supervisor grant and revoke) are unchanged and still call `recheck()` after all their locks.

**Commands actually run (December 10, repaired code, Git Bash)**

| Command | Engine | Result |
| --- | --- | --- |
| `npm run check:syntax` | — | 213/213 |
| `node --test test/inquiry-review-decisions.test.js test/staff-workspaces.test.js test/inquiry-submissions.test.js test/participant-capabilities.test.js` | PGlite | **52 pass, 1 skipped, 0 fail** of 53. The skip is the new PostgreSQL-only race below. |
| `node --test test/browser/inquiry-review-decisions.test.js test/browser/staff-workspaces.test.js test/browser/inquiry-submissions.test.js test/browser/hosted-doc-workstation.test.js` | PGlite, Chrome | **4 pass, 0 fail, 0 skipped** |
| PostgreSQL harness (`STEADROUTE_TEST_ENGINE=postgresql` with `TEST_DATABASE_URL`) | — | **Not run.** `TEST_DATABASE_URL` is not set in this environment or in `.env` (checked by name only; no value printed), so there is no authorized test database. |

**New tests** (`test/inquiry-review-decisions.test.js`)
- **Lock order** (labeled recording wrapper; runs on PGlite).
  - On the hosted DOC address, the logged read, a decision and a supervisor's grant each take the grant lock before the session lock, and exactly one session lock.
  - A local demo session with no grant takes no grant lock and one session lock, and still passes the final recheck and reads the text.
- **Revocation wins before the locks** (labeled stand-in: the grant is deleted inside the transaction just before the grant lock, as a revocation committed first would appear).
  - The read is refused as a session problem, with no text and no access event, and the session is ended.
  - A supervisor's revoke is refused the same way, and the review-authorization history is unchanged.
  - A session repointed to a different grant before the session lock is refused, with no event, and the session is ended.
- **Real second-connection race** (PostgreSQL only; skipped on PGlite). The presenter's revocation runs as `src/hosted/workstation.js` does it (table lock, then delete), held open on a second connection.
  - Revocation first: the read waits at the grant lock, then is refused with no event.
  - Read first: the read is paused between its grant and session locks. Revocation waits, the read finishes with one event, then revocation completes and removes the session. No deadlock.
  - **Written but not run here.**
- **Mutation checks (manual, each restored from a copy).**
  - Restoring the old session-then-grant order failed the lock-order test ("grant lock (6) before session lock (5)").
  - Removing the still-names-the-locked-grant check failed the repointed-session case: a session under another current grant would otherwise pass the recheck.

**Limits**
- **No real contention.** Real PostgreSQL lock ordering, waiting and deadlock behavior are unverified. PGlite has one connection, so the order is shown by the recorded lock sequence, and "revocation first" by an in-transaction stand-in.
- **Session lock side effect.** A sign-out or session replacement for the same session waits for the read or decision to finish, as before.
- **Not rerun:** the full `npm run check`, the other browser suites, Edge, Firefox, screen readers and Amber's walkthrough.

### Timing repair (Claude, December 10): the two Codex findings

**1. The logged read of the submitted text** (`src/staff/inquiry-reviews.js`, `src/staff/transaction.js`).
- **Before:** the review page checked participant scope and reviewer authority, then wrote the access event and read the text in separate statements of a Read Committed transaction. A transfer or revocation could commit in between.
- **Now:** the first checks only choose the path: the uniform denial, the barred page (no text, no event), or the locked read.
- **The locked read** takes, in the same order as a decision, share locks on:
  - the participant's account and profile;
  - the reviewer's COIII assignment here and its review authorization;
  - the facility and agency;
  - the reviewer's session and workstation grant (new `lockSession` in `src/staff/transaction.js`).

  Then `recheck()` reads the clock again and re-verifies the session and workstation. Current facility, authority and independence are judged again at that reading. Only then are the event written and the text read.
- **Result:** a change that committed before the locks were granted is seen by the recheck, and nothing is read or logged. A later change waits for the read to finish.
- Decisions now use the same `lockReviewScope` helper, which adds the session and grant locks to the locks a decision already took.

**2. Supervisor grant and revoke** (`src/staff/review-authority.js`).
- **Before:** they used the transaction-entry actor and timestamp all the way through the write.
- **Now:** a first look decides between the denial, field errors and the locked path. Then the call locks:
  - the supervisor's own SUPERVISOR assignment here;
  - the target assignment and its account;
  - the facility and agency;
  - the target's review authorizations (FOR UPDATE);
  - the session and workstation grant.

  Then `recheck()`, and the supervisor's authority, the target's eligibility and live state, and the open authorization are judged again at that reading. The write carries that actor and time.
- **Retries:** a retry after a serialization failure re-runs the whole call with a fresh session check and clock. The runner already did this, and a test now shows it.

**Commands actually run (December 10, repaired code, Git Bash)**

| Command | Engine | Result |
| --- | --- | --- |
| `npm run check:syntax` | — | 213/213 |
| `node --test test/inquiry-review-decisions.test.js test/staff-workspaces.test.js test/inquiry-submissions.test.js test/participant-capabilities.test.js` | PGlite | **50 pass, 0 fail, 0 skipped** (the review file now has 11 cases) |
| `node --test test/browser/inquiry-review-decisions.test.js test/browser/staff-workspaces.test.js test/browser/inquiry-submissions.test.js test/browser/hosted-doc-workstation.test.js` | PGlite, Chrome | **4 pass, 0 fail, 0 skipped** |

**New tests** (`test/inquiry-review-decisions.test.js`; labeled wrapper hooks run inside the transaction after the first checks and before the content read or write)
- **Read:**
  - Each of these, written in the gap, refuses with no question text and no access event: a transfer to Mesquite (denied), an authorization revocation (denied), the grant revocation that removes its sessions (session).
  - The facility newly requiring an independent reviewer gives the barred page, with no text and no event.
  - The idle limit passing during the lock wait refuses, ends that session, and logs nothing.
  - Control: a 5-minute wait reads the text and logs one event, stamped with the post-wait reading.
- **Grant and revoke:**
  - Each of these leaves `inquiry_review_authorizations` and `access_assignment_changes` byte-identical: the supervisor's idle limit passing during the wait (session ended); the supervisor's own assignment ending during the wait; the target assignment ending during the wait ("isn't active"); a simulated serialization failure retried after the idle limit passed.
  - Revoke: a concurrent revocation committed during the wait gives "doesn't currently have", and an idle expiry gives a session refusal; history unchanged in both.
  - Controls: grant and revoke each record the post-wait time and the rechecked supervisor.
- **Mutation checks (manual, each restored from a copy):**
  - Making the read reuse its first checks after the locks made the read test fail ("Missing expected rejection").
  - Making grant and revoke reuse the entry actor and clock made the grant test fail.

**Limits**
- **No real contention.** PGlite has one connection, so the gap is simulated by writing inside the same transaction before the first lock. The stand-in write is rolled back with each refusal. It committed in the barred-page case, which the test resets. Real PostgreSQL Read Committed interleaving and lock waits have not run.
- **Session lock side effect.** Opening a review now briefly blocks the same session's concurrent activity update until the read ends.
- **Not rerun:** the full `npm run check`, the other browser suites, Edge, Firefox, screen readers and Amber's walkthrough.
- **Same pattern elsewhere (pre-existing, not changed):** capability delegation and assignment suspend/restore (`src/staff/capabilities.js`, `src/staff/workspaces.js`) still judge with the transaction-entry actor and clock under Serializable isolation, without explicit locks or a recheck. They are outside this slice; they could get the same treatment in a later bounded repair.

**Outcome.** A facility supervisor can give specific COIIIs question review authority on the coverage page. A COIII who holds it, at the participant's current facility, opens the exact submitted question; each opening is logged without content. They record one decision with a reason: approve for delivery, return for correction, or reject. The participant sees the outcome and the reason in their workspace, on the question page and on the program profile. The submitted version, the consumed consent, the queue-entry time and the due time never change. Nothing is delivered and nothing becomes provider-visible. Choices and assumptions for owner review, including one flag for the correction slice, are in [the decisions file](DECISIONS.md#doc-review-decisions-on-participant-questions---december-10-2026).

**What was built**
- **Data.** Migrations `20261219120000_inquiry_review_outcomes` (three review statuses only, because PostgreSQL can't use a new enum value in the transaction that adds it) and `20261219120100_inquiry_review_decisions`.
  - New tables: `inquiry_review_authorizations`, `inquiry_review_decisions` and `sensitive_access_events`.
  - New facility setting `independent_inquiry_review`, default off.
  - The review-item guard is replaced so status can move once, to its recorded decision's outcome.
  - CHECKs and guard triggers back every rule below. Tables now 49.
  - Tables, indexes and foreign keys were generated with `prisma migrate diff` from the committed schema to the new one, then CHECKs and triggers were added by hand. The PostgreSQL-only drift test was not run.
- **Staff.**
  - `src/staff/review-authority.js`: review authority, granting and revocation, history, and the reviewer list.
  - `src/staff/inquiry-reviews.js`: the queue's review sections, the logged review page and the decision.
  - `src/staff/workspaces.js` composes both. The approved-question list stays in `src/staff/inquiry-submissions.js`.
  - Routes in `src/routes/staff.js`: `GET /staff/queue/:facility/reviews/:item` and `POST …/decide`, plus `POST /staff/coverage/:facility/assignments/:assignment/authorize-review` and `…/revoke-review`.
  - Views: new `views/staff/inquiry-review.ejs` (wireframe 12), `review-authority-rows.ejs` and `review-authority-changes.ejs`; `queue.ejs`, `coverage.ejs` and `problem.ejs` updated.
- **Participant.**
  - `src/participant/inquiry-store.js` reads the review status and the decision's outcome, reason and time (not the reviewer).
  - `src/participant/inquiry-drafts.js` adds the stages `review-approved`, `returned` and `rejected`, and `inReview`.
  - Views: `question.ejs`, `workspace.ejs` and `program.ejs`.
- **Tests and pins.**
  - New `test/inquiry-review-decisions.test.js` and `test/browser/inquiry-review-decisions.test.js`.
  - Pinned counts updated in `test/migration-constraints.test.js` (49 tables) and `test/prior-revision.js` (the two new migration names).
  - Three queue-text assertions in `test/inquiry-submissions.test.js` now allow the new policy line.

**Commands actually run (December 10, final code, Git Bash)**

| Command | Engine | Result |
| --- | --- | --- |
| `node --test test/inquiry-review-decisions.test.js` | PGlite | **9 pass, 0 fail** |
| `node --test test/browser/inquiry-review-decisions.test.js` | PGlite, Chrome | **1 pass, 0 fail**: supervisor and COIII at 1280 px, participant at 800 × 1280 tablet size; keyboard only after offscreen sign-in |
| `node --test test/inquiry-submissions.test.js` | PGlite | **13 pass, 0 fail** (after the three text assertions were loosened) |
| `node --test` on the browser files `inquiry-submissions`, `inquiry-drafts`, `staff-workspaces`, `participant-capabilities`, `hosted-doc-workstation` | PGlite, Chrome | **7 pass, 0 fail, 0 skipped** |
| `npm run check` | PGlite | syntax 213/213; schema valid; **1470 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1472 |

**What the tests cover** (`test/inquiry-review-decisions.test.js`; hosted web and DOC compositions on one fictional database, as `src/server.js` builds them)
- **Each outcome** (three cases):
  - The supervisor grants review authority on the coverage page.
  - Two days after the original consent deadline, the timely queued question is opened. The page shows the exact text, topic, recipient, policy and overlap.
  - One access-log row is written, with actor, COIII, assignment, facility, record, action and time, and no content.
  - The decision changes exactly one table count (`inquiry_review_decisions` +1). Nothing is delivered and no outbox or provider record is written.
  - The decision row holds the outcome, reason, reviewer, assignment, authorization, facility, policy, overlap and time.
  - The item, apart from its status, the participant's question row and the consumed consent are byte-identical before and after.
  - The queue moves the item to "Recently decided". The reopened page shows the record with no form and logs again.
  - A second decision is refused with "already decided", and nothing changes.
  - The participant sees the stage, the reason, the outcome wording and, for a return, the fresh-approval note. They don't see the reviewer's name, get no Make changes, and the final review page is closed.
- **Isolation.**
  - Refused, with nothing logged or changed: the submitter without review authority (even with a malformed form, which gets 403 rather than field errors); a COIII with only the capability delegation; an authorized Mesquite reviewer on both URLs; a supervisor.
  - Unknown, malformed, draft and consent IDs; the wrong facility in the URL; tokens for another item or action; a session without the workstation grant.
  - Field errors for an authorized reviewer (no outcome, blank or 1,001-character reason, unknown outcome, no confirmation) record nothing.
  - A private draft to another program (Desert enabled as a labeled fixture) never appears on the review page or queue.
  - Participant B gets 404, and review routes aren't served at the participant address.
- **Authority loss.**
  - Revocation on the coverage page refuses both the read and the open page's form. History keeps both rows.
  - Suspension ends the session; the authorization stays on record but unusable, and works again after restoration.
  - The assignment's end date passing refuses (labeled fixture).
  - A transfer (labeled fixture) ends Saguaro's access. Mesquite's COIII needs their own review authority, then decides with the original queue-entry and due times.
- **Lock waits** (labeled wrapper that writes inside the transaction, or moves the clock, just before a chosen lock). Each of these records nothing: revocation, transfer, the facility newly requiring an independent reviewer, and the idle limit passing (which also ends the session). Control: a 5-minute wait records, stamped with the post-wait time.
- **Independence.**
  - With the policy on, the submitter sees the queue note and the "no eligible reviewer" note. Their review page has no content and nothing is logged, and their decision is refused.
  - A colleague without authority is refused. Once authorized, they decide; the row records the policy and no overlap.
  - With the default policy, the submitter's decision records the overlap (in the outcome cases).
- **Competing decisions.** Two reviewers and a repeat click, at once: one 200 and two 409, with one decision and a matching item status.
- **Database rules.** Each of these is refused:
  - an undecided outcome or a padded reason;
  - a wrong overlap or policy record, or the policy CHECK;
  - a decision before queue entry, by a reviewer without open authority, or at a facility that isn't the participant's current one;
  - a status change without a decision, a second decision, decision update or delete;
  - an item status change after the decision, or edits or deletes of the item's text or due time;
  - an authorization granted or revoked by a non-supervisor, on a supervisor assignment, a second open one, or an edited or deleted one;
  - access-log update or delete.
- **Mutation check (manual, then restored from a copy).** Making the decision reuse the pre-lock authority check made the lock-wait test fail. The database trigger also refused the write independently.

**Short walkthrough for Amber** (local rehearsal; the automated journeys above cover the same steps with Participant A)
1. Follow steps 1–4 of [the consent walkthrough](#participant-consent-and-coiii-submission-into-doc-review-december-10-ready-for-review), so Participant C's question to Canyon Path Residence is **Awaiting DOC review**.
2. In the DOC window, sign out the COIII and sign in as the **Saguaro supervisor** (its credentials are in the private rehearsal file). Open **Facility coverage and authorizations**. Under **Question review authority**, open **Authorize question review** for the Saguaro COIII, enter a reason and confirm. Sign out.
3. Sign in as the Saguaro COIII. The queue says **You hold question review authority here** and shows **Open review** for Participant C. Open it: the exact question, consent and authority (including "That was you"), facility policy and review clock.
4. Choose **Return for correction**, leave the reason empty and choose **Record review decision**. The error summary lists the missing reason and confirmation. Enter a reason, tick the confirmation and record it. The queue confirms and lists C under **Recently decided questions**.
5. As Participant C, **My questions** shows **Returned for correction · Not sent** with the reviewer's reason. Opening the question shows that a corrected question needs fresh approval, and the submitted text unchanged.

**Limitations and not run**
- **Not built.** Correction resubmission. Reconsideration. Review reminders and supervisor escalation. Claiming and ownership. Delivery, provider receipt and replies. Withdrawal. Reading the access log (oversight permission). Changing the facility independence policy. Staff assistance on questions. The holiday calendar. The transfer workflow. Retention purge.
- **A decided question still blocks a new question to the same program** (flagged in the decisions file for the correction slice).
- **No real contention.** PGlite has one connection: concurrent requests are serialized, and lock waits are simulated. Real PostgreSQL or Neon, the PostgreSQL drift test, Edge, Firefox, screen readers and Amber's walkthrough were not run.
- **Stored text.** The question text is still held in two rows, the question row and the review item, as before. The decision row adds the reviewer's reason. The access log holds no content. Retention purge is not built.

**Next task.** Codex review. Then the owner decisions in the new entry (how review permission is granted, the independence scope, the reason being required for approval too, and the participant not seeing the reviewer's name). Then correction resubmission for returned questions with fresh consent, which resolves the one-question-per-program block.

## Participant consent and COIII submission into DOC review (December 10, ready for review)

### Draft-read boundary repair (Claude, December 10)

Unstaged, awaiting Codex re-review.

**Finding (confirmed by inspection).** The open-approval staff page read the question row by ID in a query separate from the approval read. Under PostgreSQL's default Read Committed isolation, a revocation and private edit committing between the two queries could hand the service the participant's private text before the revision check.

**Repair** (`src/staff/inquiry-submissions.js`)
- **The staff page reads no question topic or text.** It checks the version with a count of rows matching the approval's exact draft, revision, recipient and topic, still `APPROVED`. Whatever the row holds when that query runs, only a number comes back.
- **Submission fetches only the exact approved revision,** with the same filter, after the row is locked `FOR UPDATE`. Any other state of the row matches nothing, so the submission is refused. The digest of recipient, topic and text is still checked before anything is written.

**New test** (`test/inquiry-submissions.test.js`, now 13 cases). A labeled wrapper on the staff service's transaction records every result the service receives from the question table. Inside that same transaction, it writes what the participant's Make changes and private save would leave behind: approval revoked, draft returned, private topic and text saved. This stands in for a concurrent commit visible under Read Committed.
- **Between the page's reads** (right after the approval row is read):
  - no recorded result contains the private text or topic, and neither does the page data;
  - the page reports "The question changed after it was approved" with no submit;
  - the old approval's real submission then gets 409 "The participant chose Make changes…" with nothing private, and no review item exists.
- **Between submission's locks and its version fetch** (the approval left open, the worst case): the submission is refused as changed, no recorded result contains the private text, no review item exists, and the approval is not consumed.
- **Mutation checks (manual, then reverted byte for byte).** Each made this case fail:
  - restoring the by-ID draft read on the page;
  - fetching the row by ID alone at submission.

**Commands actually run (December 10, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/inquiry-submissions.test.js` | Git Bash | PGlite | **13 pass, 0 fail** |
| `node --test test/inquiry-submissions.test.js test/inquiry-drafts.test.js test/staff-workspaces.test.js test/hosted-participant-access.test.js test/migration-constraints.test.js` | Git Bash | PGlite | **673 pass, 0 fail, 0 skipped** |
| `node --test test/browser/inquiry-submissions.test.js test/browser/inquiry-drafts.test.js test/browser/staff-workspaces.test.js test/browser/hosted-participant-access.test.js` | Git Bash | PGlite, Chrome | **6 pass, 0 fail, 0 skipped** |

**Limits**
- **Simulated interleaving.** PGlite has one connection, so the concurrent commit is simulated inside the staff transaction. Real PostgreSQL Read Committed behavior was not run.
- **Not rerun.** The full `npm run check` and the other browser suites.

### Review repair (Claude, December 10): the three Codex findings

Unstaged, awaiting Codex re-review. Where this differs from the slice text below, this repair supersedes it.

1. **A closed staff page read the current private draft. Confirmed and repaired.** The submission page described every approval with the question row's *current* topic. After Make changes, that row is a private draft again, so a reopened staff page for a revoked approval showed the participant's later, unapproved topic.
   - **Repair** (`src/staff/inquiry-submissions.js`). The approval now stores its approved topic: a new `topic` column on `participant_inquiry_consents`, added to the uncommitted migration. The insert trigger requires it to equal the approved draft's topic, and the update guard keeps it fixed.
   - The staff service no longer selects the question row for display. The row is read only behind an *open* approval, which is locked as approved, to confirm the exact version and copy it at submission.
   - A revoked or replaced approval's page shows only its closed status, participant, recipient and times. It drops even the topic it once approved, because that authorization has ended. A consumed approval keeps its topic, which is part of the submitted item.
2. **Make changes was not bound to an approval. Confirmed and repaired.** A tab left open on approval A could revoke a newer approval B.
   - **Repair.** The Make changes form carries the approval ID it shows, and its token is bound to the question *and* that approval.
   - The store compares the ID with the open approval under the draft and approval locks. A mismatch returns 409 "This question was approved again on another page, so nothing was changed", with the current approval shown.
3. **Approval took its decision reading before two locks. Confirmed and repaired.** The program-location and capability share locks were taken inside the eligibility check, after the clock reading.
   - **Repair** (`src/participant/inquiry-store.js`). Approval now takes every lock first: session, account and profile, draft, open approval, program-location, then capability. Only then does it read both clocks and decide at that reading: session limits, listing freshness (day 60), provider representation and permission.
   - Each serialization retry starts over with new locks and readings.

**New tests** (`test/inquiry-submissions.test.js`, now 12 cases)
- **Private draft after revocation.**
  - Approve topic A and open the staff page, which shows "Employment rules". Then Make changes and save private topic B with new text.
  - Reopening the old page shows the closed status, participant and recipient, with no topic A, topic B or either text, and no submit form. The refused POST and the queue show none of them either.
  - Approval B, then its expiry and a fresh approval: the replaced approval's page is closed and also shows nothing private.
- **Stale tab.**
  - Tab 1 captures approval A's form. Tab 2 makes changes and approves again (B).
  - Tab 1's Make changes gets 409 with the explanation, and every question row is unchanged (B open, question locked).
  - A's token with B's ID, or no ID, gets 403.
  - The current tab reopens B (`REVOKED`, draft editable).
- **Approval decided after every lock** (store-level, labeled wrapper moves the fixture clock just before the capability lock, the last one). Each refusal leaves the draft, every approval row and the session's activity time unchanged:
  - the session's 5-minute idle limit passing gives "session ended";
  - the listing passing day 60 gives "unavailable";
  - the last Canyon representative's authority ending gives "program, no representative";
  - a simulated serialization failure after the decision, with the session expiring meanwhile, leads the retry to refuse, with the first attempt rolled back.
  - Control: a 2-minute wait approves, with `approved_at`, `expires_at` and session activity stamped at the post-wait reading.
- **Database.** An approval with a topic other than the draft's is refused, and an approval's topic never changes.
- **Mutation checks (manual, then reverted byte for byte).** Each of these made the matching new case fail:
  - showing the question row's current topic on the staff page;
  - removing the approval comparison in Make changes;
  - moving the clock reading back before the program and capability locks.
- **Callers updated.** Existing cases now post the Make changes form as the page shows it. The "submission first" case captures the form before submitting, and the simultaneous case captures it before the race.

**Commands actually run for this repair (December 10, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/inquiry-submissions.test.js` | Git Bash | PGlite | **12 pass, 0 fail** |
| `node --test test/inquiry-submissions.test.js test/inquiry-drafts.test.js test/program-routes.test.js test/catalog-profile.test.js test/staff-workspaces.test.js test/hosted-participant-access.test.js test/participant-capabilities.test.js test/migration-constraints.test.js` | Git Bash | PGlite | **720 pass, 0 fail, 0 skipped** |
| `node --test test/browser/inquiry-submissions.test.js test/browser/inquiry-drafts.test.js test/browser/profile.test.js test/browser/staff-workspaces.test.js test/browser/hosted-participant-access.test.js` | Git Bash | PGlite, Chrome | **22 pass, 0 fail, 0 skipped** |

**Limits of this repair**
- **No real contention.** PGlite serializes transactions, so the lock waits and the serialization failure are simulated by the labeled wrapper. Real PostgreSQL has not run these locks.
- **Not rerun.** The full `npm run check` was not rerun for this repair; the slice's earlier run (1457 pass, 2 skipped) predates it. The other browser suites (participant-access, hosted DOC workstation, local rehearsal) were not rerun either.
- **Not run.** Edge, Firefox, screen readers, Neon and Amber's walkthrough.

**Outcome.** A participant reviews and explicitly approves the exact saved question. Approval locks it and shows the original 24-hour deadline with "Approved — awaiting staff submission." An authorized COIII at the participant's current facility submits that unchanged version from the approved DOC workstation. The submission consumes the approval once, creates one review item and starts the review clock. The participant's workspace then shows "Awaiting DOC review". Nothing reaches a provider. Choices and assumptions for owner review are in [the decisions file](DECISIONS.md#participant-consent-and-coiii-submission-into-doc-review---december-10-2026), including one wireframe conflict about participant self-submission.

**What was built**
- **Data.** Migrations `20261218120000_inquiry_consent_statuses` (two draft statuses only) and `20261218120100_inquiry_consent_review_queue` add tables `participant_inquiry_consents` and `inquiry_review_items`, with CHECKs and guard triggers. Tables now 46.
- **Participant** (`src/participant/inquiry-store.js`, `src/participant/inquiry-drafts.js`, `src/routes/participant.js`).
  - New routes: `GET/POST /participant/questions/:id/review` (final review and approval) and `POST /participant/questions/:id/changes` (Make changes).
  - Approval re-reads, under locks and at a fresh clock reading: the live session, the exact revision, the program's eligibility and the participant's question permission. It then locks the draft and records the approval.
  - An approved draft can't be saved or discarded. An expired approval can be approved again (fresh consent) or changed.
  - Screens: `views/participant/question-review.ejs` (wireframe 09); approved, expired and submitted states in `question.ejs` (wireframe 10); stage badges on My workspace and the program profile.
- **Staff** (`src/staff/inquiry-submissions.js`, `src/staff/workspaces.js`, `src/routes/staff.js`, `src/staff/transaction.js`).
  - The facility queue lists "Questions approved by participants" and "Questions awaiting DOC review" for participants currently at that facility, with no question text.
  - Routes: `GET /staff/queue/:facility/questions/:consent` (the submission step: recipient, topic, approval time and deadline, no text) and `POST …/submit`.
  - Submission takes its locks, then rechecks the session, workstation grant, coverage, approval window, exact version and digest, permission and program eligibility at a fresh reading. It writes the consumption, the submitted status and one review item atomically.
- **Shared** (`src/inquiries/consent.js`): the 24-hour window, the content digest and the business-day review due time.

**Commands actually run (December 10, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/inquiry-submissions.test.js` | Git Bash | PGlite | **9 pass, 0 fail** |
| `node --test test/browser/inquiry-submissions.test.js` | Git Bash | PGlite, Chrome | **1 pass, 0 fail** (participant at 800 × 1280 tablet size and COIII at 1280 px, keyboard only) |
| `node --test test/inquiry-drafts.test.js test/program-routes.test.js test/catalog-profile.test.js` | Git Bash | PGlite | **49 pass, 0 fail** |
| `node --test test/staff-workspaces.test.js test/hosted-participant-access.test.js test/participant-capabilities.test.js` | Git Bash | PGlite | **35 pass, 0 fail** |
| `npm run check` | Git Bash | PGlite | syntax 209/209; schema valid; **1457 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1459 |
| `node --test` on the browser files `inquiry-submissions`, `inquiry-drafts`, `profile`, `staff-workspaces`, `hosted-participant-access`, `participant-access`, `hosted-doc-workstation`, `local-rehearsal` | Git Bash | PGlite, Chrome | **29 pass, 0 fail, 0 skipped** |

**What the tests cover** (`test/inquiry-submissions.test.js`; hosted web and DOC compositions on one fictional database, as `src/server.js` builds them)
- **Journey.**
  - Draft → final review: exact program, location, topic and full text; "Approval does not send".
  - The confirmation box is required.
  - Approval locks revision 2 with `expires_at` = approval + 24 hours. A stale edit form is refused.
  - Workspace and profile badges show the stage.
  - The queue lists the participant without text or recipient. The submission step shows recipient and topic without text.
  - Submit: the approval is consumed at the submission time. The review item carries the exact text, the submitting COIII, the facility, the queue-entry time and the computed due time. The draft becomes `SUBMITTED`.
  - The participant sees "Awaiting DOC review". Make changes is refused with an explanation, and asking the same program again opens the existing question.
- **Nothing reaches a provider.** Row counts of every table before and after submission differ only in `inquiry_review_items` (+1). The simulated outbox is unchanged. No provider-side module reads the new tables. The question text is in no log line or address.
- **Direct-request isolation.**
  - A Mesquite COIII is refused on both facilities' URLs, including correctly tokened POSTs.
  - A supervisor is refused.
  - A session cookie in a browser without the workstation grant gets no page.
  - Malformed and unknown IDs, a draft ID and a token for another approval are refused.
  - Participant routes are closed at the DOC address.
  - Participant B gets 404 on view, review, approve and Make changes; signed-out changes get 401.
  - State is unchanged after every refusal.
- **Exact 24-hour boundary.**
  - At `expires_at` the step shows the expiry with no button, the queue says "Approval expired", and the POST is refused with nothing changed.
  - The participant approves again: the old approval becomes `EXPIRED`, the text is kept, and the earlier approval stays refused.
  - At the new `expires_at − 1 ms` submission succeeds.
  - Three days later the item is still awaiting review with its original due time, and the participant still sees "Awaiting DOC review".
- **Permission loss and transfer** (labeled fixtures; transfer and settings management are not built).
  - Each of these blocks submission with its reason and changes nothing: facility setting off, program question setting off, participant permission off, account suspended.
  - **Transfer before submission:** Saguaro's access ends (403). Mesquite sees the approval with the same deadline but is blocked until re-enablement. Even then Saguaro is refused. Mesquite submits inside the original window, which was not restarted.
  - **Transfer after submission:** the item moves to the receiving queue with its original due time.
- **Duplicate submission.** Three simultaneous POSTs give one 200 and two 409 "already submitted … by Fictional Consent Officer", with one review item. A second Saguaro COIII (no reassignment) sees who submitted it and is refused.
- **Make changes racing submission.**
  - Make changes first: approval `REVOKED`; the COIII's earlier page is refused and explained.
  - Edited text needs fresh consent and is submitted with the new text.
  - Submission first: Make changes is refused and explained.
  - A simultaneous pair has exactly one winner, with the matching database state.
- **Decision after lock waits** (labeled wrapper moves the fixture clock at the submission's last lock).
  - The approval window passing during the wait refuses.
  - The staff idle limit passing refuses and ends the session.
  - The workstation grant ending refuses.
  - Control: a 5-minute wait submits, stamped with the post-wait time and due time.
- **Database rules.**
  - Approved text and topic can't change, and an approved question can't be discarded.
  - Only one approval can be open at a time, and its window is exactly 24 hours.
  - An approval must match the owner's approved revision. An ended one never reopens or is deleted.
  - Consumption must fall inside the window.
  - A review item needs a consumed approval, and it can't be changed, deleted or duplicated.
  - A submitted question never changes.
- **Mutation checks (manual, then reverted byte for byte).** Each of these made its new test fail:
  - using the pre-lock clock and session at submission;
  - letting an approval be used at exactly 24 hours;
  - dropping the current-facility recheck at submission. This one first survived, because the refusal page re-checks scope. I added a case where every other gate is open, and that case caught it.

**Short walkthrough for Amber** (local rehearsal; the automated journeys above cover the same steps with Participant A)
1. Start a new rehearsal folder: `npm run demo:rehearse -- --data .rehearsal/consent`. Then follow steps 2–4 of the [inquiry-drafts walkthrough](#participant-inquiry-drafts-december-9-ready-for-review): activate Participant C, authorize permission management, turn on New inquiries for C, and save a draft question to **Canyon Path Residence**. Keep the participant window (web entry) and the DOC window separate. The participant session ends after 5 minutes without activity, so sign in again if it does.
2. As Participant C, on the saved draft choose **Review and approve**. Check the program, location, topic and full question. Try **Approve this version** without the box: it says to check the box. Check it and approve. The page says **Approved — awaiting staff submission** and shows **Staff must submit it for DOC review by:** a time 24 hours later.
3. Optional: choose **Make changes**. The text is editable again and the approval is withdrawn. Edit it if you like, save, then **Review and approve** again.
4. In the DOC window, as the Saguaro COIII, open the facility queue. **Questions approved by participants** lists Participant C with **Submit by**, but no question text. Choose **Open submission step**. It names Canyon Path Residence and the topic, still without the text. Choose **Submit for DOC review**. The queue confirms the submission and moves C to **Questions awaiting DOC review**, with a due time two business days later at 5:00 PM.
5. As Participant C, open **Participant access**. **My questions** shows **Awaiting DOC review**. Opening it shows no Make changes.

**Limitations and not run**
- **Not built.** Reviewer claim, open, approve, return or reject. Delivery, provider receipt and replies. Withdrawal. The witnessed approval route. Participant self-submission (see the decisions file). Participant-approved staff assistance. Notifications and reminders. The holiday calendar. The facility transfer workflow. Retention purge.
- **No real contention.** PGlite has one connection: concurrent requests are serialized, and lock waits are simulated. Real PostgreSQL or Neon, Edge, Firefox, screen readers and Amber's walkthrough were not run.
- **Copies of the question text.** The submitted question row and its review item both hold the text until the retention purge exists.

**Next task.** Codex review. Then the owner decisions in the new decisions entry: participant self-submission, what the submitting COIII sees, discard while approved, and one active question per program. Then DOC review of submitted questions: claim, open with logging, approve, return or reject (BUILD_PLAN milestone 6).

## Participant inquiry drafts (December 9, ready for review)

### Follow-up repair (Claude, December 9): final session check before rendering

Unstaged, awaiting Codex review.

**Defect (confirmed).** Before rendering, the question service read the session again. If it had ended, the service fell back to the session from the start of the request. A session that ended between the request's start and its page still got the draft page. That page held the saved or entered question text and a live session timer.

**Repair**
- **One final check** (`view` in `src/participant/inquiry-drafts.js`). Every question page goes through it: opening a draft (editable or read-only), the new-question page, validation and verification errors, conflicts, unchanged saves, refused starts, the discard confirmation and its error pages.
  - It reads the session after any write. If the session has ended, it returns the signed-out response: the participant entry page, 401, with the session cookie cleared and no draft text, entered text or timer.
  - Each caller must name that response's wording. A page without one throws.
- **Accurate wording** for what already happened:
  - **Opening a page:** "Your session ended. Sign in again to continue."
  - **Nothing written** (errors, conflicts, refused starts): "Your session ended, so nothing was saved. Your last saved draft is kept…"
  - **Already saved** (no changes, or the same start sent again): "Your session ended. Your draft is saved, and only you can see it…"
  - **Save or start that succeeded:** "Your draft was saved, then your session ended. Only you can see it, and it has not been sent…"
  - **Discard refused:** "Your session ended, so the draft was not discarded…"
  - **Discard that succeeded:** "Your draft was discarded, then your session ended…"
  - **Unconfirmed failure:** "Your session ended, and we couldn't confirm your last change…"
- **Workspace pages.** Discard success, a save on a discarded draft and the failure page all go to the workspace. The workspace's own session check (`renderWorkspace` in `src/routes/participant.js`) now uses the wording the service passes as `endedMessage`.

**New test** (`test/inquiry-drafts.test.js`, now 15 cases): "checks the session again just before every question page…"
- **Setup.** A second instance wraps only the inquiry service's auth and store, using new `wrapAuth` and `wrapStore` options in `test/inquiry-fixture.js`. The wrapper moves the auth fixture clock past the two-hour limit at a chosen moment: right after the entry check found the session live, or right after a chosen store call returned.
- **20 cases, each with a new session.**
  - **Ended right after the entry check:** open draft, new-question page, start with an error, unverified start, save with an error, unverified save, save without a revision, discard confirmation, unconfirmed discard, and opening or saving a draft whose listing is hidden.
  - **Ended after the store answered:** older-page conflict, unchanged save, start when a different draft exists, the same start sent again, stale discard, and successful save, start and discard.
- **Each response** is 401 on the signed-out page with the expected wording. It contains neither the saved nor the submitted question text. It has no form, saved-draft block or session timer (`data-participant-session`, `data-expires-in`), and it clears the cookie.
- **Database after each case.** The draft is unchanged, except where the write succeeded; there the save, the new draft or the discard is kept.
- **Mutation check (manual, then reverted).** I restored the old fallback in `view`, and separately dropped `endedMessage` from the router. Each made this test fail ("open a draft" and "discard that succeeded"). Both files were restored and compared byte for byte.

**Commands actually run for this follow-up (December 9, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/inquiry-drafts.test.js test/program-routes.test.js test/catalog-profile.test.js` | Git Bash | PGlite | **49 pass, 0 fail, 0 skipped** |
| `node --test test/browser/inquiry-drafts.test.js test/browser/profile.test.js test/browser/participant-access.test.js` | Git Bash | PGlite, Chrome | **24 pass, 0 fail, 0 skipped** |
| `npm run check` | Git Bash | PGlite | syntax 205/205; schema valid; **1448 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1450 |

**Limits**
- **Small window remaining.** The session ending is driven by the fixture clock at fixed points. A session can still end in the gap between the final check and the response being sent; the page then shows a timer that the browser script expires.
- **Not run.** Real PostgreSQL, Edge, Firefox, screen readers, and Amber's walkthrough. The other browser suites were not rerun.

### Review repair (Claude, December 9): the three Codex findings

Unstaged, awaiting Codex re-review. The slice text after this repair is kept as first written; where it differs, this repair supersedes it.

1. **Stale-edit protection through validation errors. Confirmed and repaired.** When a save failed validation or form verification, the page was rebuilt from the *current* draft, so its hidden revision jumped to the newest one. An older page that hit an error and retried would then silently overwrite newer text saved from another page.
   - **Repair.** The re-shown form keeps the revision it was submitted with (`formRevision` in `src/participant/inquiry-drafts.js` and `views/participant/question.ejs`). The retry then reaches the existing conflict view ("This draft was changed on another page…", with the saved draft shown), and only Save draft from that view replaces the newer text.
   - **No usable revision.** A form that arrives with none is shown beside the saved draft, so its next save replaces only text the participant has seen.
2. **Expiry decided before lock waits. Confirmed and repaired.** The service read the clocks once, when the request arrived, and passed them into the store. A start, save or discard that waited for a lock, or retried after a serialization failure, still judged the session and the listing at that earlier time.
   - **Repair** (`src/participant/inquiry-store.js`). The store now receives the clocks themselves. On every attempt it first takes all its locks:
     - a transaction advisory lock for starts by one participant for one program;
     - the session row, `FOR NO KEY UPDATE`;
     - the account and facility share locks in `liveSession`;
     - the draft row `FOR UPDATE`;
     - the program and capability share locks.

     It then reads both clocks afresh and decides at that reading: the session's idle and absolute limits for all three actions, plus listing freshness (day 60) and provider representation for start, and freshness for save. The writes use that same reading.
   - **Writes cannot wait after the decision.** The session and draft rows are already locked for update, and simultaneous starts queue on the advisory lock instead of on the unique index. A retry starts over with new readings.
   - **An action that expires while waiting returns "session ended"** and leaves both the draft and the session's activity time unchanged.
3. **Profile question availability ignored representation. Confirmed and repaired.**
   - **The bug.** The profile's wording ("This program takes questions through SteadRoute.") and its signed-out **Sign in to ask a question** action read only the question setting. They kept offering questions after the last verified representative lost authority. Only the signed-in Ask a question action checked effective availability.
   - **Repair.** `forProfile` now returns the program's effective availability (the same `programProblem` the store enforces) for signed-out and signed-in visitors. `interactionAvailability(profile, { questionProblem })` words the Questions row from it: "Not available right now. No one at this program can receive questions through SteadRoute at the moment." Neither action is shown when it applies.
   - **Saved drafts stay reachable.** A participant's existing draft still shows **Continue your question draft**, opens, saves and says why it can't be sent. Restoring a representative reopens questions with no extra step.
   - **In-memory demo unchanged.** It has no representation data, so the channel setting alone still decides there.

**New tests** (`test/inquiry-drafts.test.js`, now 14 cases)
- **Two pages.** One page saves newer text. The older page submits a blank edit, then an over-long one, then an unverified form, and each error page keeps revision 1. It corrects the text and retries, gets the 409 conflict with the newer text shown and still stored, and replaces it only by saving from the conflict page. A form with no revision is shown beside the saved draft.
- **Expiry during a wait** (controlled fixture clocks; a labeled client wrapper moves the clock when a chosen lock query runs, standing in for a wait, because PGlite has one connection).
  - **Session expiry.** The session passes its idle limit while a save or discard waits on the draft lock, and while a start waits on its last (capability) lock. Each returns "session ended".
  - **Retries.** A simulated serialization failure after the decision, with the clock moved past expiry, makes the retry for both save and start refuse with a fresh reading. The first attempt's writes were rolled back.
  - **Listing and representation.** The listing passes day 60 during a save or start wait, and the last Desert Crossing representative's authority ends during a start wait. Each is refused.
  - **After every refusal** the draft (text, revision, time), the session's activity time and the draft count are unchanged.
  - **Control.** A wait that ends inside the limits saves, stamped with the post-wait reading.
- **Lost representation.** Every Canyon provider assignment ends while the question setting stays on.
  - Signed out, there is no "takes questions" wording and no sign-in action.
  - Signed in with a draft, the wording matches and **Continue your question draft** remains. The draft opens with the reason, saves and stays in the workspace.
  - Signed in without a draft, there is no Ask a question, and a direct request is refused with 403.
  - Restoring the assignments reopens questions.
- **Mutation check (manual, then reverted).** Undoing each fix separately (the form's kept revision, the session recheck after the save's locks, the availability passed to the profile wording) made the corresponding new test fail. The files were restored and compared byte for byte.

**Commands actually run for this repair (December 9, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/inquiry-drafts.test.js test/program-routes.test.js test/catalog-profile.test.js` | Git Bash | PGlite | **48 pass, 0 fail, 0 skipped** |
| `node --test test/browser/inquiry-drafts.test.js test/browser/profile.test.js` | Git Bash | PGlite, Chrome | **19 pass, 0 fail, 0 skipped** |
| `npm run check` | Git Bash | PGlite | syntax 205/205; schema valid; **1447 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1449 |

**Limits of this repair**
- **No real lock contention.** PGlite serializes transactions, so waits and serialization failures are simulated by the labeled wrapper. Real PostgreSQL has not run the advisory lock, the session `FOR NO KEY UPDATE` or the deadlock and retry behavior.
- **Assumption.** Taking the session row lock first means two simultaneous writes from one session queue behind each other rather than deadlocking. This has not been observed on a real server.
- **Not rerun.** The other browser suites from the first slice run (saved-programs, participant-access, comparison, pages, local-rehearsal, hosted-participant-access). The full `npm run check` above covers their non-browser counterparts.
- **Not run.** Edge, Firefox, screen readers, Neon, and Amber's walkthrough.

**Outcome.** From an eligible program profile, a signed-in participant chooses a topic, writes a question and saves it as a private draft. They reopen, edit or discard it from My workspace. Nothing is sent. The draft page and the workspace entry name the exact program and location and say "Only you can see this draft." The choices and assumptions awaiting owner review are recorded in [the decisions file](DECISIONS.md#participant-inquiry-drafts---december-9-2026). Writer: Claude (Opus 5.5). Branch `codex/participant-inquiry-drafts`, from `f1c1f0b`. All changes are unstaged. Nothing was provisioned, deployed, sent, contacted, staged or committed.

**What was built**
- **Data.** New table `participant_inquiry_drafts`, from additive migration `20261217120000_participant_inquiry_drafts`. Tables now 44.
  - CHECKs: the question is 1–1,000 characters, trimmed, with no control characters other than line feed and tab; revision ≥ 1; discard status and discard time are set together; times are ordered.
  - A partial unique index allows one open draft per participant and program.
  - Triggers: participant accounts only; the participant, program and creation time never change; every update advances the revision by exactly one; a discarded draft never changes again.
- **Store** (`src/participant/inquiry-store.js`). Start, save and discard each run in one Serializable transaction. It re-reads the live session (the shared `liveSession`, now exported), the draft by ID *and* session account, the program (published, current, provider-managed, participating, question setting on, active verified representative via `providerInteractions`) and the effective question permission (`loadSubmissionPermissions`), with share locks.
  - Saves and discards are compare-and-set on the revision.
  - An explicit save restarts the session's idle clock.
- **Service and routes** (`src/participant/inquiry-drafts.js`, `src/routes/participant.js`).
  - Pages: `GET/POST /participant/questions/new/:programLocationId`, `GET/POST /participant/questions/:draftId` and `GET/POST /participant/questions/:draftId/discard`.
  - Each form carries a token bound to the session, the action and the exact program or draft.
  - Another participant's draft, a discarded draft and an unknown ID are all the same 404.
  - Question text travels only in POST bodies.
  - Composed in `src/services.js`, so the standard database entry, the hosted fictional demo and the local rehearsal all have drafts. The in-memory demo has none.
- **Existing drafts after a change (PRD §12).** A permission change, a transfer, or the program pausing or closing questions stops *new* questions, at the action. The saved draft stays listed, opens, edits and discards, and its page says why it can't be sent. While its listing is not shown (unpublished or past day 60), the draft hides the program name and location and can be read and discarded only. It becomes editable again when the listing returns.
- **Screens.** Plain wording replaces the earlier jargon ("question channel"), the stale "Sign-in, questions and applications are not built yet" note and the "not built yet" reporting text.
  - **Program profile:** *Ask a question*, *Continue your question draft*, *Sign in to ask a question*, or the reason a new question can't start, which also says saved drafts stay in the workspace.
  - **Question page** (`views/participant/question.ejs`): topic, question with a privacy hint, error summary, saved-versus-entered conflict view, *Last saved* time (MST), session clock.
  - **Discard confirmation** (`views/participant/question-discard.ejs`).
  - **My workspace:** a new **My questions** section before Saved programs, each entry marked "Draft · Not sent".
  - **Demo copy merged.** The workspace's two demo sentences became one. Saving notes no longer repeat "does not contact the provider or start an inquiry or application". The footer drops its "fictional" sentence when the hosted fictional banner already says it. Fictional labels on programs and facilities are unchanged. So are the source, freshness and privacy disclosures. The landing page was not touched.
- **Seed.** Fictional Canyon Path's question setting is on. Applications stay off and Desert Crossing stays closed. Test expectations that read Canyon's setting were updated, as was the migration list in the prior-revision upgrade test.

**Commands actually run (December 9, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/inquiry-drafts.test.js` | Git Bash | PGlite | **11 pass, 0 fail** |
| `node --test test/browser/inquiry-drafts.test.js` | Git Bash | PGlite, Chrome | **3 pass, 0 fail** (390 px with JavaScript on and off, 1280 px; keyboard only) |
| `npm run check` | Git Bash | PGlite | syntax 205/205; schema valid; **1444 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1446 |
| `node --test test/rehearsal.test.js test/program-routes.test.js test/inquiry-drafts.test.js`, after two small edits made while the full check was running | Git Bash | PGlite | **40 pass, 0 fail** |
| `node --test` on the browser files `inquiry-drafts`, `profile`, `saved-programs`, `participant-access`, `comparison`, `pages`, `local-rehearsal`, `hosted-participant-access` | Git Bash | PGlite, Chrome | **43 pass, 0 fail** |

**What the tests cover** (`test/inquiry-drafts.test.js`, `test/browser/inquiry-drafts.test.js`, shared world in `test/inquiry-fixture.js`)
- **Journey.** Profile → new question → field errors (nothing saved) → save → workspace entry → reopen → edit → repeated save ("no changes") → older-page conflict (nothing written) → discard confirmation → stale and unconfirmed discards refused → discard → gone everywhere → a new draft starts empty.
- **Persistence.** Across sign-out and sign-in and a second application instance. Eight simultaneous starts create one draft.
- **Nothing else is written.** A save changes the row count of no table but drafts. The session's activity time equals the save time.
- **Isolation.** Another participant cannot list, open, save or discard a draft, even replaying the owner's form; nothing is shown and nothing changes. A token for another draft or action is refused. Store calls with a mismatched session or account write nothing. Malformed and unknown IDs are 404s. Signed out, nothing is shown and changes are 401s.
- **Ineligible programs.** Research listing, question setting off, paused, no active verified representative and past day 60, each on the profile, the page and a direct POST. The program closing between page and save is also covered.
- **Permission changes after saving.** COIII permission off, facility setting off, and a transfer (no permission yet at the new facility). New questions are refused, while the saved draft stays listed, editable and explained.
- **Session.** An expired session or suspended account at the save writes nothing, shows no success and doesn't echo the text.
- **Hidden listing.** A minimal workspace entry, a read-only page without program details, a refused save, then editable again.
- **Privacy.** No URL or log line contains question text.
- **Demo mode.** The in-memory demo shows no question controls.
- **Browser.** Keyboard only: Tab, arrow keys and Enter, with no horizontal overflow and no page errors. Focus lands on the error summary and its link leads to the field. Focus then lands on the saved and discarded notices, which are announced as status messages. Screenshots are in `test-results/browser/question-*.png`.

**Short walkthrough** (local rehearsal; not run by hand for this slice. The automated journeys above cover the same steps with Participant A.)
1. Start a new rehearsal folder so Canyon Path takes questions: `npm run demo:rehearse -- --data .rehearsal/questions`.
2. Activate **Participant C** as in [the presenter guide](LOCAL_REHEARSAL.md), then sign in. Open **Canyon Path Residence**, then **Questions and applications**. It says "Your COIII needs to turn on questions for you before you can start one." (The rehearsal grants no question permission.)
3. On the DOC entry, as the Saguaro supervisor, choose **Authorize permission management** for the Saguaro COIII. As the COIII, open **Participant permissions · Saguaro**, find Participant C and turn on **New inquiries**, with a reason.
4. As Participant C, reload Canyon Path and choose **Ask a question**. The page names "Canyon Path Residence" and "Canyon Path · Bullhead City, AZ" and says "Only you can see this draft." Choose **Employment rules**, write a question and choose **Save draft**: "Draft saved. Only you can see it. It has not been sent."
5. Open **Participant access**. **My questions** lists "Canyon Path Residence · Employment rules", marked **Draft · Not sent**. Open it, change the text and save.
6. Optional: as the COIII, turn New inquiries off. The draft stays editable and explains why it can't be sent, and Ask a question no longer appears on other programs.
7. Choose **Discard draft**, then confirm. The workspace says "Draft discarded. It is no longer in your workspace."

**Limitations and not run**
- **Not built.** Sending, conversations, consent, review, delivery, provider receipt and responses. Automatic background saving. Participant-approved staff assistance on drafts. The retention purge: discarded text and 90-day-old drafts are kept until it exists.
- **Not run.** Real PostgreSQL or Neon (PGlite serializes the concurrency cases). Edge and Firefox. Amber's personal rehearsal. Screen-reader testing.
- **Older rehearsal folders.** A folder created before this change keeps Canyon closed to questions; use a new folder.
- **Left alone.** `.env`, `outputs/` and the landing previews (`docs/design-concepts/first-week.html`, `landing-options.html`).

**Next task.** Codex review of the follow-up and re-review of the repair above. Then the owner decisions recorded in DECISIONS.md: the topic list, discard retention, and one open draft per program. Then the next inquiry step: participant consent and submission to facility review (BUILD_PLAN milestone 6).

## H7 Local three-workspace rehearsal (December 9, ready for personal rehearsal)

**Final Codex review.** Launcher and local Chrome walkthrough suites passed 13/13, zero skipped, on disposable PGlite data. Reviewed physical destination checks, exclusive folder locking and consistent visitor and outings wording through publication and repeat. Personal rehearsal and hosted verification remain pending.

**Codex review — hold checkpoint.** Independently reran the launcher and Chrome rehearsal suites: 9 passed, zero skipped (local PGlite). Repair the presenter guide and repeat walkthrough so published overview and visitor wait agree, verify physical rehearsal storage paths before writing credentials, and prevent competing launches from taking an uncertain or concurrently replaced database lock. Amber's personal rehearsal and hosted verification remain pending.

**Review repair (Claude, December 9): the three findings above. Unstaged, awaiting Codex re-review.** The H7 text below this repair is kept as first written; where it differs, this repair supersedes it (test counts, the lock description and the "Overview text" note).

1. **Overview and visitor wait agree.**
   - **One draft, two changes.** In the guide and the browser walkthrough, the editor changes **Program overview** and the visitor wait in the same draft. For 12 days the overview reads "…Personal outings begin after the first week, and family visits after 12 days." The 12-to-7 repeat restores the seed's original overview.
   - **Support.** The overview change gets its own dated provider-confirmation support under **Support for: Program overview**. The visitor wait keeps the support recorded with its proposal. Outings stay at 7 days.
   - **What the walkthrough asserts.**
     - The draft starts from the published overview.
     - The save and submit notices list both changes.
     - The reviewer sees the previous and proposed overview, and "Covers Program overview, Waiting period for visitors".
   - **Participant profile.** After the 12-day publication and again after the 7-day repeat, the profile shows:
     - the matching overview, with no wording from the other value;
     - Visits allowed after the matching number of days;
     - Personal outings "Off-site personal outings after 7 days", unchanged.

   No application code changed for this.
2. **Physical destinations are checked before anything is written** (`scripts/lib/rehearsal-paths.js`). This reuses `physicalPath` and `privateStorageProblem` from `src/config.js`. The latter now takes an optional label; its default messages are unchanged.
   - **The folder itself, typed and physical location (links and junctions followed).** It must not be the repository or one of its parents, and must be outside `public/` and `views/`. Inside the repository it must be under `.rehearsal/`, so credentials can never land in a tracked folder. A folder may be a link to an allowed place.
   - **Every managed entry of a reused folder.**
     - The entries: marker, runtime file, lock and takeover folders, `private/`, `secrets.json`, `credentials.txt`, `logs/`, the log file, `database/` and `private-storage/`.
     - Each must resolve to exactly its own place in the folder. Links and junctions are refused, and so are hard-linked files and entries of the wrong kind.
     - The managed folders, the database's included, are walked the same way.
   - **Order.** The checks run before the folder is created and again just after. Under the lock there is a full deep scan, again after the subfolders are created, and each file is checked just before it is written. Writes go to a new temporary file (`wx`) and a rename, so no write follows an existing entry.
   - **The `--code` helper** reads the private settings only through the same checks.
3. **The lock is safe for simultaneous launches and uncertain or stale locks** (`scripts/lib/rehearsal-lock.js`).
   - **Taking it.** The lock is the folder `rehearsal.lock`, created with `mkdir`, which only one caller can win. The owner record (`{ pid, token, startedAt }`) is published by renaming a complete file into place, then read back.
   - **Uncertain locks.** If the owner record cannot be read (missing, unreadable, malformed, or a file in the lock's place), the lock is never removed. The launcher refuses and says how to remove it by hand.
   - **Stale locks.** A lock whose owner process has exited is replaced only inside a second `mkdir`-exclusive step (`rehearsal.lock-takeover`), and only if it still holds the same token. A takeover folder that doesn't go away is also refused.
   - **Live owners.** A live owner (or a reused process ID) is refused, with manual-removal advice.
   - **Releasing.** A launcher removes the lock only while it still holds its own token.
   - **The folder is re-read under the lock.** Without this, a launcher that looked earlier could overwrite a rehearsal that a competitor created (and even stopped) in the meantime. Before the lock is held, a competitor's lock and half-created files make the folder "pending" (the lock decides). Under the caller's own lock, leftovers are refused.
   - **A defect found and fixed during the repair.** The new cross-process test caught the first version of the path check reporting a competitor's short-lived lock and takeover entries as "resolves to another location". It was a refusal with a wrong reason, not a second owner. Before the lock, the check now only requires lock entries not to be links and to be folders, walks managed folders only while no lock exists, and re-checks a transient problem up to five times. The full scan runs under the caller's own lock.
- **Tests** (`test/rehearsal.test.js`, now 12 cases).
  - **Folder rules.** Refused: `docs/` inside the repository. Allowed: `.rehearsal/` (classification writes nothing). The "pending" folder versus under-lock refusal.
  - **Links for the folder itself.** A junction into the repository's ignored `test-results/` is refused, and the launcher writes nothing behind it. A junction into `public/` is refused and `public/` is unchanged. A junction elsewhere is allowed.
  - **Seven reused-folder cases**, each refused by classification and by the launcher, with snapshots of the folder and the link target unchanged:
    - `private`, `logs` and `private-storage` junctions;
    - a junction inside `database/`;
    - hard-linked `secrets.json` and `credentials.txt`;
    - a file where the lock folder belongs.

    The `--code` helper refuses a reused folder with a junction.
  - **Lock, in one process.** A second owner is refused and the owner record is unchanged. Release leaves another token's lock. A stale lock is replaced, with no takeover left behind. An empty or unreadable owner record is refused and left exactly as it was. A stale lock beside an interrupted takeover is refused, both left. A live parent process ID is refused.
  - **Lock, across processes** (six launchers per round, released at the same instant): three free rounds and two stale rounds. Exactly one owner each time. Every loser names the owner's PID and has exited while the owner's record is still its own. The owner then releases. In an uncertain round, all six refuse and the lock stays empty.
  - **Three real launchers started together on a new folder.** One prepares and reaches Ready; two exit 1 naming the owner's PID. The owner's lock is intact after they exit. After the owner's clean stop, the lock is gone and the state was never overwritten.
- **Mutation checks** (temporary; each file restored and its SHA-256 compared; `test/rehearsal.test.js`)

| Mutation | Result |
| --- | --- |
| Lock folder created non-exclusively (recursive `mkdir`) | run hung until the 420 s timeout; the lock cases failed first |
| Uncertain lock removed as if stale | 2 of 12 failed |
| Release ignores the owner token | 1 failed |
| Stale lock removed without the exclusive takeover step | 2 failed |
| Owner record not confirmed after publishing | 5 failed |
| Managed entries never checked | 1 failed |
| Folder location checked by typed path only | 1 failed |
| Hard links allowed | 1 failed |

- **Commands actually run (December 9, final code).**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test --test-name-pattern="folder lock" test/rehearsal.test.js`, three times after the transient fix (twice in three runs it had failed before the fix) | Git Bash | PGlite | 3 pass each time |
| `node --test test/rehearsal.test.js` | Git Bash | PGlite (temporary folders) | **12 pass, 0 fail** |
| `node --test` on the browser files `local-rehearsal`, `hosted-doc-workstation`, `hosted-participant-access`, `hosted-presenter-mailbox` | Git Bash | PGlite, Chrome | **4 pass, 0 fail** (syntax 200/200 first) |
| `npm run check` | PowerShell | PGlite | syntax 200/200; schema valid; **1433 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1435 |
| The documented command on the default ports 3100 and 3101 with a scratch folder: first start and restart, each followed by `npm run demo:smoke`, `--code reviewer` and `stop` | Git Bash | PGlite | Ready in 7.0 s and 1.4 s. Health ok on both entries, smoke 12/12, the helper exited 0. Each `stop` exited 0 and left no runtime file or lock. |
| A scratch Chrome walk of the combined overview and visitor-wait draft, to capture labels | Git Bash | PGlite, Chrome | Manual exploration; the automated journey covers it |

- **Not run.** Real PostgreSQL. Amber's personal rehearsal. Ctrl+C in an interactive window. Edge and Firefox.
- **Not tested on their own.**
  - **The just-before-write file check (`assertOwnFile`).** It only guards against an entry changing between the folder check and the write. No test makes that race happen.
  - **File symbolic links.** Creating them on Windows needs extra privileges, so junctions and hard links stand in for them.
- **Left alone.** `.rehearsal/main`, `.env` and `outputs/`. No temporary folders, leftover processes or link targets remain.

**Outcome.** Plan §7 H7 and §8 checks 2, 4, 9, 10 and 12, run locally. Amber starts the rehearsal with `npm run demo:rehearse` and follows the one-page [presenter guide](LOCAL_REHEARSAL.md), which README links.
- **Entries.** The hosted web entry (`http://127.0.0.1:3100`) and DOC entry (`:3101`) are composed as `src/server.js` composes the hosted profile:
  - H1 configuration and startup guards;
  - H2 `createHostedServices`, including the H3 workstation grant, H5 presenter mailbox and H6 participant-access console;
  - `createApp`.
- **Database.** Both entries share one isolated, persistent fictional PGlite database in `.rehearsal/main` (untracked).
- **Why one process.** No real PostgreSQL server is available here. PGlite has a single connection and cannot be shared by two processes. Real PostgreSQL, two separate processes, Railway's proxy and HTTPS are therefore not exercised.
- Nothing was provisioned, deployed, sent, contacted, staged or committed. No owner decision was needed. One design choice is flagged for review below.

**What the command does**
- **First start.**
  - Applies the checked-in migrations and records Prisma's history (SHA-256 of each `migration.sql`; Prisma's own CLI cannot reach an in-process engine).
  - Runs the real H4 `initializeHostedDemo` with a generated administrator passphrase.
  - Prepares the walkthrough's people offscreen **through the ordinary hosted pages over HTTP**:
    1. The presenter opens the mailbox with the web key.
    2. The administrator completes real authenticator setup.
    3. The administrator invites the Saguaro supervisor; the supervisor redeems the simulated link and is approved.
    4. A DOC browser is authorized with the DOC secret. The supervisor invites and approves the Saguaro COIII there, and the grant is then revoked.
    5. The designated reviewer is invited and approved, and completes authenticator setup.
    6. The reviewer invites and approves the Canyon Path manager, who completes authenticator setup.
    7. The manager invites the listing editor. The reviewer verifies the editor and the manager grants the role. The editor completes authenticator setup.
    8. Every prepared session signs out.

    Approvals record the evidence "Fictional local rehearsal preparation (automated offscreen setup). No real identity, employment or authority verification was performed." Participant C stays pending.
  - Generated passphrases, the three random hosted secrets, authenticator setup keys and recovery codes are written **only** to `.rehearsal/main/private/` (`secrets.json`, plus a readable `credentials.txt` rewritten at each start). They are never printed or logged.
- **Later starts.** Nothing is reset and the preparation never repeats. Only newly checked-in migrations are applied, and H4 only verifies. The day-60 expiry date is printed, with a warning once listings have expired.
- **Stopping.** Ctrl+C (SIGINT), SIGTERM, SIGHUP, or typing `stop` and pressing Enter. The listeners close first, then the database and the log. The runtime file and lock are removed.
- **Refusals.** Each is made before changing data where possible:
  - a second process on the same folder (lock; a lock left by an exited process is replaced);
  - a folder that is not a rehearsal folder, inside `public/` or `views/`, or the repository or one of its parents;
  - a taken port (both ports are bound before anything is written, so the new folder stays empty);
  - a folder whose first-time preparation did not finish;
  - an empty database in a folder set up before;
  - a failed or unfinished migration;
  - H4 or startup-guard problems.

  The configuration is built only from the rehearsal's own values: `.env` and process-environment settings play no part.
- **Authenticator helper.** `npm run demo:rehearse -- --code editor|reviewer|administrator|manager` prints the current six-digit code from the private state, off the projector, never the setup key.
- **Smoke check.** `npm run demo:smoke [-- --data <folder> | --web <url> --doc <url>]` makes 12 read-only checks: GET requests, plus one search post that changes nothing. It covers:
  - health (database, schema, fictional data) on both entries;
  - banners, `noindex`, CSP, HSTS, frame, referrer and permissions headers;
  - `robots.txt`;
  - the shared catalog;
  - `__Host-` cookie flags;
  - closed areas on each entry;
  - the presenter mailbox without a session;
  - DOC refusal without a grant;
  - spoofed `Host`, `Forwarded` and `X-*` headers.

  It is reusable against the hosted addresses at H8.

**Changes**
- New: `scripts/rehearsal.js` (the command), `scripts/lib/rehearsal.js` (folder, lock, state, PGlite, migrations, H4, both entries, start and stop), `scripts/lib/rehearsal-prepare.js` (offscreen preparation), `scripts/lib/rehearsal-paths.js`, `scripts/lib/form-client.js`, `scripts/hosted-smoke.js`, `scripts/lib/hosted-smoke.js`, `docs/LOCAL_REHEARSAL.md`, `test/rehearsal.test.js` and `test/browser/local-rehearsal.test.js`.
- Changed: `package.json` (`demo:rehearse`, `demo:smoke`; no dependency change), `.gitignore` (`/.rehearsal/`), `README.md` (commands, the H7 subsection and the guide link, Files) and this file.
- No `src/`, view, schema, migration or dependency change.

**Tests**
- `test/rehearsal.test.js` (8 cases, about 10 s, part of `npm test`):
  - argument rules (an unknown argument is never echoed);
  - folder safety;
  - the lock, including stale-lock replacement;
  - configuration isolated from a labeled `DATABASE_URL`/`DEMO_*` environment;
  - migrations: order, checksums, upgrading an older rehearsal, refusing an unfinished one;
  - a taken port leaves the folder empty;
  - `npm run demo:rehearse -- --help` and an unknown argument through npm;
  - one full in-process run, which checks:
    - the private state, and no secret in the terminal lines or, after each clean stop, the flushed log;
    - each person's exact active roles, authenticators only for web roles, five DONE invitations carrying the labeled evidence;
    - C pending; no code, workstation grant, professional session or presenter session left behind;
    - the smoke check passing and writing nothing (11 table counts unchanged), and the entries swapped failing at least 8 checks;
    - a concurrent second launcher refused;
    - a clean stop and a restart with identical state and no second preparation;
    - an incomplete-preparation folder refused (labeled fixture);
    - the `--code` helper.
- `test/browser/local-rehearsal.test.js` (1 journey, Chrome, 46 to 67 s across runs). It spawns the documented command through npm and a shell, with a temporary folder and two free loopback ports. Separate contexts stand in for the profiles: DOC workstation, fresh browser, an 800 × 1280 touch participant, editor and reviewer.
  - **Scene 1.**
    - Unauthorized entry, then authorization (the stylesheet loads over loopback).
    - The COIII opens Saguaro's queue with its labeled example. A fresh browser gets "not authorized" and 403 on sign-in and the queue.
    - Activation code issued; C activates and signs in, and the workspace fits the tablet view.
  - **Scene 2.** 86442, 25 miles, 14 days: both programs. The comparison shows 7 and 14 days. Save Canyon Path. 7 days: Canyon Path only.
  - **Scene 3.** Editor sign-in with a computed authenticator code. Draft from version 2, visitors 12 with dated provider-confirmation support, saved, attested and submitted. C's 7-day search still shows Canyon Path.
  - **Scene 4.** A different designated reviewer ticks the six checks and approves version 3. At 7 days, "No published programs match"; at 12, Canyon Path returns. The saved profile shows "Visits are allowed after 12 days".
  - **Restart.** `stop` exits 0 and removes the runtime file and lock. The restart says "nothing is reset" with no setup. `npm run demo:smoke` reports 12/12.
  - **What survived.**
    - The DOC grant and the COIII session (within their limits).
    - C's password and the saved program.
  - **Repeat without a reset.** The editor proposes 7 days from version 3 and the reviewer approves version 4. C's 7-day search shows Canyon Path again.
  - **Leaks.** No secret (keys, passphrases, setup keys, recovery codes, activation code, C's password) in either run's output or the log. No requested URL contains a secret or C's DOC number.

**Mutation checks** (temporary; each file restored and its SHA-256 compared; `test/rehearsal.test.js`)

| Mutation | Result |
| --- | --- |
| Incomplete preparation re-run instead of refused | 1 of 8 failed |
| Preparation leaves its DOC grant | 1 failed |
| Entry configuration spreads `process.env` | 1 failed |
| Lock ignores a live holder | run hung until the 300 s timeout (failed) |
| A secret written to the log | **0 failed at first**: the log was read before its stream flushed. Fixed: the log is checked after each clean stop and must contain the final lines. Rerun: 1 failed |
| An existing folder treated as new | 1 failed |
| Clean stop keeps the runtime file | 1 failed |
| No lock taken at all | run hung until the 300 s timeout (failed) |

**Commands actually run (December 9, final code unless noted)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node scripts/check-syntax.js` | Git Bash | none | 199/199 |
| `node --test test/rehearsal.test.js` | Git Bash | PGlite (persistent, temporary folders) | **8 pass, 0 fail** (about 10 s) |
| `node --test` on the browser files `local-rehearsal`, `hosted-doc-workstation`, `hosted-participant-access`, `hosted-presenter-mailbox` | Git Bash | PGlite, Chrome | **4 pass, 0 fail** |
| `npm run check` | PowerShell | PGlite | syntax 199/199; schema valid; **1429 pass, 2 skipped (the two PostgreSQL-only H4 races), 0 fail** of 1431. It was also run once before the final two-line launcher edit, with the same result. |
| The documented command on the default ports 3100 and 3101 with a scratch folder (scratch script outside the repository). Each start was followed by `npm run demo:smoke`, `--code reviewer` and `stop`. Run before the final two-line edit to `scripts/rehearsal.js` (`terminal: false` and the helper's wording). | Git Bash | PGlite | First start: ready in 22.8 s while an `npm run check` ran in parallel. Restart: 4.2 s. Each time: health ok on both entries, smoke 12/12, the helper exited 0, and `stop` exited 0 and removed the runtime file and lock. |
| Forced stop (`taskkill /F`) of a scratch rehearsal after its walkthrough, then a restart | Git Bash | PGlite | The stale lock was replaced and health was ok. The published 12-day value was still there: the 7-day search found nothing and the 12-day search found Canyon Path. |
| Scratch Chrome scripts that walked each screen to capture its labels for the guide | Git Bash | PGlite, Chrome | Manual exploration. The automated journey above covers the same screens. |
| Mutation scripts (scratch, outside the repository) | Git Bash | PGlite | table above |
| `netsh interface ipv4 show excludedportrange protocol=tcp` | PowerShell | none | 3100 and 3101 are not reserved; nothing was left listening afterwards |

**Not run, unverified or pending**
- **Amber's personal rehearsal with the guide has not been performed.** Automated runs are not a substitute.
- Ctrl+C in an interactive PowerShell window was not exercised by automation; the tests stop the command with its `stop` input. Closing the window abruptly recovered once (scratch, forced kill), which is not a guarantee.
- Not exercised: real PostgreSQL or Neon, two separate processes, Railway's proxy and HTTPS, Edge and Firefox (only Chrome), a physical tablet, screen readers and volunteers. The full browser suite was not run, because no `src/` or view changed.
- `.rehearsal/main` was **not** created, so Amber's first start is a real first start. Every automated run used temporary or scratch folders.

**For Codex review**
- **Credentials file.** The automated offscreen preparation stores the fictional accounts' generated passphrases and authenticator setup keys in the untracked private file, and the `--code` helper computes codes from them, like a desktop authenticator (D2 (a)). This keeps MFA setup and the presenter mailbox off the projector, but anyone with access to the rehearsal folder can sign in as those fictional accounts. Local and fictional only; never for H8.
- **Overview text (resolved by the review repair above).** Originally, the overview paragraph of Canyon Path still said visits begin "after the first week" after 12 days is published (free text, separate from the reviewed waiting period). The guide says so; it is not changed here.

**Next.** Codex reviews H7. Amber rehearses with the guide on her own computer (the first `npm run demo:rehearse` creates `.rehearsal/main`) and records the outcome. Then H8: provisioning and the hosted rehearsal, which needs D5, D6 and D9 and Amber's explicit authorization at the time. Not authorized here: provisioning, deployment, external contact, real email, staging, committing, pushing or merging.

## H6 Hosted participant activation and reset console (December 9, ready for checkpoint)

**Final Codex review.** Confirmed that the issuance decision time follows both staff locks. Independently reran the hosted participant access, participant enrollment, hosted workstation and hosted participant access browser suites. All 30 passed, zero skipped, on local PGlite and Chrome. Wait timing was simulated. Live PostgreSQL contention remains unverified.

**Codex review — hold checkpoint.** Independently reran hosted-participant-access, participant-enrollment, hosted-workstation and the hosted participant-access browser walkthrough: 27 passed, zero skipped (local PGlite/Chrome). Code review found that issuance captures its decision time before waiting on professional-session and assignment locks. Revalidate time-limited authority after both locks, before replacing a code. Add an expiry-during-wait regression covering preservation of the previous code. Real PostgreSQL remains unverified.

**Review repair (Claude, December 9): issuance timing. Unstaged, awaiting Codex re-review.**
- **Finding confirmed.** Inside the issuing transaction, `issue` read `now` and only then called the store's `staffActor` and `enrollmentAssignment`. Each took its share lock (session row, then COIII rows) and judged authority at that earlier `now`. Suppose a lock waited while the assignment's effective end, the workstation grant's expiry or the session's idle or absolute limit passed. The stale instant still counted, the earlier code was replaced, and the new code's issued and expiry times came from before the wait.
- **Repair.**
  - `src/auth/database-store.js`: one new step, `lockStaff({ staffId | staffSession }, facilityId)`. It share-locks the session row (when a session is named) and the account's COIII rows at the facility (the account named, or the session's), and judges nothing. The transaction's `staffActor` and `enrollmentAssignment` now only read; they take no locks of their own.
  - `src/auth/participant-enrollment.js`: in the issuing transaction, `lockStaff` runs first. Only then is the decision time read. The session, its workstation grant (`verifiedActor`) and the facility COIII assignment are judged at that time before any code is replaced, and the code's `issued_at` and `expires_at` come from that same time.
  - A store without `lockStaff` (the local demo's in-memory store) still serves the local `staffId` path, and refuses a session.
  - The first check before the participant is locked is unchanged; it decides nothing on its own.
- **Regression** (`test/hosted-participant-access.test.js`, 3 new cases, one per kind of time-limited authority). A labeled interposer around the real DOC store moves the fixture clock forward the moment `lockStaff` returns. That stands in for time spent waiting for the locks. Each case arranges for one piece of authority to end exactly ten minutes after the start, with the rest still current then:
  - The Saguaro COIII assignment's effective end (a labeled change). A labeled Mesquite assignment keeps the session itself valid, so only the assignment check can refuse.
  - The workstation grant's two-hour end. The COIII signs in ten minutes before it.
  - The session's 15-minute idle limit. Five idle minutes have passed since sign-in.

  Each case runs the same steps:
  1. **Control:** with a one-minute wait, a code is issued. It is issued at start + 1 minute, the decision time read after the locks, and expires 24 hours after that.
  2. A replacement begins with every earlier check passing. Its locks are held only at the instant authority ends (a nine-minute wait). It is **refused**, no new code is stored, and the earlier code is not ended (`ended_at` and `end_reason` null, 0 attempts).
  3. C then activates on the web address with the **earlier code**: 200, C is active, and the code is `USED`.
- **Mutation checks** (temporary; each file restored and compared byte for byte):

| Mutation | Failed (of 9) |
| --- | --- |
| Decision time read before the staff locks (the reviewed order) | 3 (all three timing cases) |
| Code issued and expiring from the request's start time | 3 (each control's issued time) |
| Assignment judged at the request's start time, session at the decision time | 1 (assignment case) |
| Session and grant judged at the request's start time, assignment at the decision time | 2 (grant and idle cases) |
| `lockStaff` takes no locks | **0**: needs two concurrent connections, so not exercised on PGlite |

  The first and last rows were run again against the final test file, after the Mesquite assignment was added to the assignment case. The middle three first failed to apply, because the anchor line occurs in both `issue` and `redeem`. They ran after the anchor was corrected. Every file was restored each time.
- **Commands actually run (December 9, final code).**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node scripts/check-syntax.js` | Git Bash | none | 190/190 |
| `node --test test/hosted-participant-access.test.js` | Git Bash | PGlite | **9 pass, 0 fail** |
| `node --test` on `hosted-participant-access`, `participant-enrollment`, `participant-access`, `professional-enrollment`, `hosted-workstation`, `doc-workstation`, `hosted-init` (whose H4 case issues through the database store's `staffId` path, now through `lockStaff`), `hosted-services` | Git Bash | PGlite | **81 pass, 2 skipped, 0 fail** of 83. The skips are the two PostgreSQL-only H4 races |
| `node --test` on the browser files `hosted-participant-access`, `participant-enrollment` (the local `/demo-staff` console), `hosted-doc-workstation`, `participant-access` | Git Bash | PGlite, Chrome | **9 pass, 0 fail** |
| `npm run check` | PowerShell | PGlite | syntax 190/190; schema valid; **1421 pass, 2 skipped (the same two), 0 fail** of 1423 |
| Mutation scripts (scratch, outside the repository) | Git Bash | PGlite | table above |

- **Not run for this repair.** The full browser suite: the repair changes no view, and the four browser files above cover issuing and redemption. Also not run: real PostgreSQL, so the locks' ordering against a real concurrent suspension, revocation or sign-out remains unexercised, and hosted checks.

**Outcome.** Plan §5, §7 H6, §8 checks 2–4; PRD §4 and AC03.
- On the hosted DOC address, a COIII currently assigned to a facility opens **Participant account activation and password reset** from that facility's queue (`/staff/participant-access/<facility ID>`).
- After ticking the facility identity-verification confirmation, they issue a single-use activation code (24 hours) or reset code (15 minutes). The code is shown once, on that response only, for a staff-assisted handoff.
- The participant redeems it on the web address through the facility entry (`/participant/activate|reset/<facility ID>`) and chooses their own password. A reset ends every earlier participant session.
- The existing `participantEnrollment.issue` and `redeem` are reused, so the expiry, replacement, five-attempt, single-use and reset-session rules are unchanged.
- The local demo's `/demo-staff` console, its in-memory store and the participant routes are byte-for-byte unchanged.
- Nothing was provisioned, deployed, sent, contacted, staged or committed. No owner decision was needed.

**Changes**
- **`src/auth/participant-enrollment.js`.**
  - `issue` takes exactly one staff source: `staffId` (the local demo router, unchanged) or `staffSession` (hosted DOC). Both or neither is refused.
  - With `staffSession`, the issuing staff member is the session's account. The store verifies that account inside the transaction that writes the code, after a first check before the participant is locked. The current COIII assignment at the facility is re-checked in the same transaction and recorded on the code. Since the review repair, both are judged at a decision time read after the staff locks, and the code's times come from it.
  - The new `requireStaffSession` option (hosted DOC) refuses `staffId`, so a caller can never name the issuer.
  - A store without a session verifier refuses `staffSession`. `issuesFromSession` reports whether the store has a verifier.
- **`src/auth/database-store.js`.**
  - New optional `staffActor` verifier.
  - Inside the enrollment transaction (current code, after the review repair), `lockStaff` share-locks the professional session row (when a session is named) and the staff member's COIII rows at the facility. This also applies to the existing `staffId` path, in the database store only. `staffActor(token, now)` and `enrollmentAssignment` then only read.
  - The locks order a concurrent sign-out, revocation (which deletes the session with its grant) or suspension against the issue.
- **`src/services.js`.** Only when the workstation grant is required (the hosted DOC composition), the participant store gets `verifiedActor(…, demoDocAccount, { requireWorkstationGrant: true })` and the enrollment gets `requireStaffSession`. Every other composition is unchanged.
- **`src/staff/workspaces.js`.** New `participantAccess(token, facilityId)` read: the session is re-verified and must hold a COIII assignment at that facility. It returns the facility (with its agency) and the actor's name.
- **`src/routes/participant-access.js` (new).**
  - Routes: `GET /:facilityId` and `POST /:facilityId/codes`.
  - Check order: session cookie, then the form token (`staff-participant-access-<facility>`, derived from the session), then the page authority read, then the fields (DOC number, code type, identity confirmation), then `issue`.
  - Outcomes:
    - **200:** the code, the DOC number, the expiry time and the facility entry path.
    - **400:** a field problem, or "This code type isn't available for that participant at this facility". The typed DOC number and code type are kept; the confirmation never is.
    - **403:** not authorized, a bad form token, or a refusal at issuance after the page check.
    - **303 or 401:** the session ended.
  - It logs only `purpose`, on issue and on a refusal at issuance, and continues the staff session after a successful issue, as the local console does.
- **Views.** `views/staff/participant-access.ejs` (new) has an error summary with field links, `aria-invalid`, autofocus on the result or the error, and a notice not to ask for a tablet PIN or choose a password. `views/staff/queue.ejs` links the console when it is mounted. `public/css/main.css` adds `.issued-code` and `.notice:focus`.
- **`src/app.js`.** The DOC address mounts `/staff/participant-access` behind the workstation guard, only when `participantEnrollment.issuesFromSession`. The web address still returns 403 for every `/staff` and `/demo-staff` path.
- **README.** The DOC surface description and a new "Presenter walkthrough: participant activation and reset (H6)".
- **`test/hosted-init.test.js`.** A comment only.

**Tests**

`test/hosted-participant-access.test.js` (new, 9 cases: the 6 below and the 3 timing cases described in the review repair above). Each case uses one disposable fictional database. The Saguaro supervisor and COIII are enrolled through the local demo workflow, then the hosted DOC and web compositions serve on the same database after the real startup guard, on the fixture clock.

| Case | What it shows |
| --- | --- |
| Walkthrough | The queue links the console (no-store, facility and COIII named, no code). Activation for pending C (`A0007733`): the code is shown once and not on a re-read. Its row records C, Saguaro, the COIII's Saguaro assignment, 24 hours and only a digest. C activates at Saguaro's web entry with their own password, cannot reuse the code, and signs in. A reset code (15 minutes, same assignment) is redeemed in another browser. The prior session gives 401 "Your session ended", the old password fails, and only the new one works. A and B (account, profile, credential, sessions, codes) are unchanged. No code, DOC number, password or participant session value appears in any log line. The console's only log lines are `{level, message, purpose, time}` |
| Denials | Missing or "no" identity confirmation, missing or unknown code type, or an empty DOC number: 400, the field named, the DOC number kept and the confirmation not. Forged, empty or other-facility form tokens: 403. A (activation or reset), B (Mesquite), C (reset with no password) and an unknown number get one 400 answer. Mesquite's console, read or posted with a valid Mesquite token: 403. A malformed facility: 403. A supervisor without a COIII assignment at the authorized browser: queue, console and post all 403, though their coverage page works. Service level on the DOC composition: the supervisor's session, a caller-named COIII, a named COIII beside a session, the COIII's local session (not under a grant), an ended DOC session and a non-session are all refused. The web address returns 403 for `/staff/participant-access/…`, `/staff`, `/demo-staff` and their posts, with replayed DOC cookies, the presenter's cookie or nothing. The DOC address without this browser's grant returns 403 "DOC workstation required" for a fresh browser, the presenter's cookie and the bare session cookie. Participant pages, redemption included, return 403 at the DOC address. After sign-out, the page asks for sign-in and the old form gets 401. **No code row exists, and C, A and B are unchanged** |
| Stale form, suspension | With a labeled second (Mesquite) COIII assignment, the supervisor suspends the Saguaro assignment through the existing coverage service while both forms are open. The Saguaro post gives 403 with no code, Saguaro's console and queue give 403, and Mesquite's console still works. Called directly with the live session, `issue` refuses Saguaro. A labeled change ends the Mesquite assignment: the open Mesquite form gives 401, and the session row is deleted |
| Stale form, grant | The presenter revokes while the form is open: 403 "DOC workstation required", the session row is gone, and `issue` refuses it. After re-authorization the old cookie redirects to sign-in and the old form gets 401. A grant that expires while a form is open (sign-in 5 minutes before the two-hour end): 403, and `issue` refuses. No code |
| Recheck at issuance | A labeled interposer around the real DOC store applies a change after every earlier check and before the issuing transaction. A Saguaro suspension, with the session still valid through Mesquite, is refused by the assignment re-check. A revocation is refused by the session re-check. The control with no change issues one code recorded against the Saguaro assignment |
| Code rules | A replaced code fails, Mesquite's entry fails, and the code fails at 24 hours. Five wrong codes end the code (`ATTEMPTS`) without disabling the account, and a new code then activates. A reset code fails at 15 minutes, and the chosen password still works |

`test/browser/hosted-participant-access.test.js` (new, Chrome).
- The COIII is at desktop width in the authorized DOC browser. C is in a separate tablet-sized context (800 × 1280, touch) on the web address.
- The COIII tabs to the console link (focus outline shown) and fills the DOC number, the code type (type-ahead) and the confirmation by keyboard.
- Without the confirmation, focus moves to the error summary, the entries are kept, the checkbox is `aria-invalid` and nothing is issued.
- With it, focus moves to the issued code.
- C starts at the skip link, tabs to **Activate with a staff code**, activates by keyboard and signs in by keyboard.
- The console no longer shows the activation code. The COIII issues a reset by keyboard, and C resets by keyboard from the facility entry.
- The old session shows "Your session ended", the old password is refused and the new one signs in.
- Every page fits its width. Only C has a password, and both codes belong to C. No requested URL contains either code, the DOC number or either password.

**Mutation checks** (temporary; each file restored and compared byte for byte). Failures are in `test/hosted-participant-access.test.js`:

| Mutation | Failed (of 6) |
| --- | --- |
| DOC composition accepts a caller-named staff ID (no `requireStaffSession`) | 1 (denials) |
| Staff session verifier ignores the workstation grant | 1 (denials: the COIII's local session issued a code) |
| Inner session re-check skipped (the early answer reused) | 1 (recheck at issuance: revocation) |
| Inner assignment re-check skipped (the early answer reused) | 1 (recheck at issuance: suspension) |
| A named staff ID wins over a session | 1 (denials) |
| Route does not require the identity confirmation | 1 (denials) |
| Route does not check the form token | 1 (denials) |
| Console read does not require a COIII assignment | 2 (denials; stale form, suspension) |
| Route logs the DOC number | 1 (walkthrough) |
| Console mounted outside the workstation gate | 2 (denials; stale form, grant) |
| Share lock on the session row removed | **0**: needs two concurrent connections, so not exercised on PGlite |
| Share lock on the COIII rows removed | **0**: as above |

The first mutation script stopped at its fifth entry (a line-ending mismatch in the script, not in the code) before printing. Every file was restored and compared. The corrected script then ran all twelve, with the results above.

The table above was measured on the code Codex reviewed, before the timing repair. The two lock rows then sat in `staffActor` and `enrollmentAssignment`; they are now `lockStaff` (see the repair's own table).

**Commands actually run (December 9, before the review).**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test` on `participant-enrollment`, `participant-access`, `hosted-services`, `hosted-workstation`, `hosted-init`, `staff-workspaces`, `app` (after the service wiring, before the console tests existed) | Git Bash | PGlite | **83 pass, 2 skipped, 0 fail** of 85. The skips are the two PostgreSQL-only H4 races |
| `node --test test/hosted-participant-access.test.js test/browser/hosted-participant-access.test.js` (after the screenshot fixes) | Git Bash | PGlite, Chrome | **7 pass, 0 fail** (6 HTTP cases, 1 browser walkthrough) |
| `npm run check` (after the screenshot fixes) | PowerShell | PGlite | syntax 190/190; schema valid; **1418 pass, 2 skipped (the same two), 0 fail** of 1420 |
| `npm run test:browser` | PowerShell | PGlite, Chrome | **131 pass, 1 fail** of 132. The failure is `test/browser/participant-access.test.js` "announces the warning, resets idle time on Continue, and closes the page at expiration": it timed out waiting for the status element under the suite's parallel load. H6 changes none of its files (participant views, `participant-session.js`, the test). Rerun alone: **5 pass, 0 fail** |
| `node scripts/test-postgresql.js --list` with `TEST_DATABASE_URL` unset (`.env` not loaded) | Git Bash | none | 22 files, `test\hosted-participant-access.test.js` among them |
| Mutation scripts and screenshots (scratch, outside the repository) | Git Bash | PGlite, Chrome | the table above; the visual check below |
| `git diff --check`, and each new file against an empty file | Git Bash | n/a | clean (line-ending notices only) |

**Visual check.** Scratch screenshots, outside the repository, were looked at: the queue, the empty console, the error and the issued code at 1280, 390 and 320 px, and C's sign-in, activation and result pages at 800 px. Two problems were fixed after this check:
- At 390 px the reset code wrapped mid-code, so the code now stays on one line and scales down to fit.
- The longest code-type label was cut off, so the labels are now "Activate account" and "Reset password".

After the fixes there is no overflow, labels are visible and the focus outlines show.

**Implementation choices for review**
1. **Issuing from a session lives in the participant service.** The store resolves the issuing staff member inside the same transaction that writes the code, so the staff check and the code cannot come from different moments. The alternative, where the router verifies the session and then passes `staffId`, would have split them. The console also checks authority on page read, for the session-ended and denied answers and so the form reveals nothing to someone without access.
2. **Share locks** on the session row and the COIII rows in the issuing transaction, taken by `lockStaff` before the decision time is read (review repair). The locks themselves cannot be exercised on PGlite, and no PostgreSQL race test was added (see Not run). The timing cases show the decision time's place with a deterministic interposer instead.
3. **The result shows the DOC number,** and a 400 keeps the typed DOC number and code type. This is page content only (no-store, never a URL or log). The identity confirmation is never kept.
4. **The facility entry is shown as a path.** The DOC service does not know the web address's host, and no new configuration variable was added.
5. **No `required` attributes.** Server-side checks with an error summary handle missing fields the same way for every input method.
6. **A separate router and view.** The local `/demo-staff` console, its in-memory store and its tests are unchanged.
7. **Open question for review:** the hosted *web* composition's `participantEnrollment` still accepts `staffId`. No route reaches it. `test/hosted-init.test.js` uses it as a labeled stand-in for the console. Should web refuse it too, or build no issuing at all?

**Known limitations**
- Refreshing the issue result re-posts the form after the browser asks. The form token is still valid for the session, so a new code is issued and replaces the first. Nothing is shown twice, and the earlier code stops working.
- Staff identify the participant by DOC number only. There is no participant lookup in the console.
- The 60 redemption attempts per network address per 15 minutes is the existing limit. Behind Railway's proxy every visitor shares it (as for sign-in).
- An issued code is recorded only in its row (`issued_at`, `assignment_id`, `facility_id`, `purpose`) and one log line with the code type. There is no separate audit view.

**Not run.**
- `npm run test:postgresql`: no authorized PostgreSQL is available. The new file is in its selection (`--list`).
- A concurrent issue-versus-suspension or issue-versus-revocation race.
- A real hosted boot on HTTPS domains.
- A screen reader or physical tablet check.

**Next.** Codex re-review of the H6 timing repair, then Amber's Git checkpoint, then H7 (smoke script and runbook).

## H5 Hosted presenter mailbox (December 9, ready for checkpoint)

**Final Codex review.** Both listing and revoking an outgoing invitation check ownership and current authority for its role and scope on the active surface. Independently reran the hosted mailbox, hosted services, hosted workstation, professional enrollment and hosted mailbox browser suites. All 47 passed with zero skips on local PGlite and Chrome. Real PostgreSQL and hosted verification remain pending.

**Codex re-review — hold checkpoint.** Independently reran the hosted mailbox, hosted services, hosted workstation, professional enrollment and hosted mailbox browser suites on local PGlite/Chrome: 46 passed, zero skipped. Direct message reads purge expired codes. One facility-authority gap remains: the issued-invitation list and original-inviter revocation paths check account ownership without checking current authority for the invitation's role/scope on this surface. Cover an outstanding DOC-issued COIII invitation while its inviter also has a valid web role, and preserve authorized same-surface revocation.

**Codex review — hold checkpoint.** Independently reran the hosted-mailbox, hosted-services, hosted-workstation, professional-enrollment and hosted-presenter-mailbox browser suites: 44 passed, zero skipped, local PGlite/Chrome. Enforce surface-specific staff authority inside enrollment transactions: hosted web currently counts a mixed-role actor's facility supervisor assignment and can still count it after the web-eligible role ends. Preserve legitimate web administrator and provider/reviewer actions. Also purge expired outbox rows on direct message reads as documented. Real PostgreSQL and hosted checks remain pending.

**Review repairs (Claude, December 9): unstaged, awaiting Codex re-review.**

*1. Surface-specific enrollment authority.*
- **Finding confirmed.** The enrollment service re-verified the session (`verifiedActor`) but never applied the web address's DOC-only refusal, and it counted every current assignment. On web, a mixed-role account could therefore use its facility SUPERVISOR assignment to invite a COIII, decide a COIII's enrollment, or record a COIII's recovery. The management page's `auth.readSession` refuses a DOC-only account, but the posts go straight to the service. So once the last web-eligible role ended, an open form could still post those supervisor actions, or revoke the account's own invitation.
- **Repair.** `createProfessionalEnrollment` takes an `actorAuthority` rule, applied to the signed-in actor inside the transaction of every management read and mutation (`list`, `enrollment` when signed in, `review`, `recover`), after the session is re-verified.
  - On hosted web, `src/services.js` passes `webEnrollmentAuthority(refuseAccount)` (`src/auth/professional-enrollment.js`). An account the address refuses (every current assignment a facility COIII or supervisor role) cannot act at all. A mixed-role account acts only with its non-facility roles: administrator, reviewers and provider roles.
  - The default counts every assignment. That covers the local demo, and the DOC address, where only DOC-only accounts hold sessions. Both are unchanged.
  - The rule never narrows an inviter or recorded reviewer re-checked later (`principal`), so the web redemption of an invitation or recovery issued at the DOC address still works.
  - `facilityStaffAssignment` is now the shared predicate that `demoDocAccount` also uses, with the same behavior.
  - The hosted web workspace link to enrollment management now counts administrators, designated reviewers and provider managers only (`src/routes/professional.js`), not facility supervisors.
- **Test** (`test/hosted-mailbox.test.js`, new case, on the H4 baseline):
  1. The administrator enrolls a Saguaro supervisor on web. The supervisor enrolls a COIII at the DOC workstation and invites a second COIII, who redeems on web and waits for review.
  2. A labeled fixture adds a platform reviewer role to the supervisor's account, since enrollment grants roles only to new accounts. The DOC session ends, and DOC sign-in is refused (H3).
  3. On web the account sets up its authenticator. Management offers provider-manager choices but no facility role, and not the waiting COIII. The service's `list` agrees.
  4. With this browser's valid form tokens, inviting a COIII, approving or rejecting the waiting COIII, and recording the active COIII's email recovery each give 403. Cases, messages, grants and the COIII's account are unchanged.
  5. Inviting a provider manager works, with the account as inviter.
  6. A labeled change then ends the reviewer role (`effectiveUntil`) while the form is open. Every action from the open form gives 403, with nothing changed: a provider-manager invite, a COIII invite, approving the waiting COIII, revoking its own invitation, and an email recovery. The service's `list` throws `AccessProblem`, and the page gives 403.
  7. Back at the authorized DOC workstation, the account (DOC-only again) approves the waiting COIII. The grant records it as granter.
  - Web administrator enrollment of supervisors, provider and reviewer work, and DOC supervisor enrollment of COIIIs stay covered by the rehearsal and recovery cases and by `test/hosted-services.test.js`.

*2. Expired messages purged on direct reads.*
- **Repair.** `outbox.read` (the message page) now deletes every expired message before it looks up the requested one. The expiry filter stays.
- **Test** (new case):
  1. An invitation is stored. Twelve hours later, a second invitation is stored.
  2. At the first one's expiry instant, the presenter signs in again. That does not touch the outbox, and nothing has listed the mailbox or delivered a message since.
  3. The expired code is still stored. Opening the first message directly gives 404, does not show the code, and deletes it; no expired row remains.
  4. The unexpired message's row is unchanged, its page shows its code, and its link redeems.

*Mutation checks* (temporary; each file restored and compared byte for byte):

| Mutation | Failed tests |
| --- | --- |
| Web authority not wired (the reviewed H5 code) | 1 (mixed-role case) |
| Web authority keeps facility roles (refusal only) | 1 (mixed-role case) |
| Web authority filters roles but never refuses a DOC-only account | 1 (mixed-role case: the open form's own revocation, and `list`) |
| Authority applied to mutations but not to the management read | 1 (mixed-role case) |
| Direct message read does not purge | 1 (direct-read case) |

*Commands actually run (December 9, final code)*

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/hosted-mailbox.test.js` | Git Bash | PGlite | **11 pass, 0 fail** |
| `node --test` on `professional-enrollment`, `hosted-mailbox`, `hosted-services`, `hosted-workstation`, `hosted-init`, `provider-workspaces`, `staff-workspaces` | Git Bash | PGlite | **91 pass, 2 skipped, 0 fail** of 93. The skips are the two PostgreSQL-only H4 races |
| `node --test` on the browser files `professional-enrollment`, `hosted-doc-workstation`, `hosted-presenter-mailbox`, `provider-workspaces`, `staff-workspaces` | Git Bash | PGlite, Chrome | **5 pass, 0 fail** |
| `npm run check` | PowerShell | PGlite | syntax 187/187; schema valid; **1411 pass, 2 skipped (the same two), 0 fail** of 1413 |
| Mutation script (scratch, outside the repository) | Git Bash | PGlite | table above |
| `git diff --check`, and the new files against an empty file | Git Bash | n/a | clean |

*Not run.* The full browser suite, rerun only for the five files above. No view changed in these repairs, only the hosted web workspace link condition. Real PostgreSQL. Hosted checks.

*3. The original inviter's authority (Codex follow-up).*
- **Finding.** Two paths still relied on inviter ownership alone: listing the actor's own issued (`ISSUED`) invitations in `list`, and revoking an invitation in `review` (`decision: "revoke"`, for `ISSUED`, `REVIEW`, `VERIFIED` or `SECOND` cases). A supervisor whose account later gained a web reviewer role could therefore see, and revoke from web, a COIII invitation they had issued at the DOC workstation.
- **Repair.** Both paths now also require `grantsInvitation(actor, row)` (`src/auth/professional-enrollment.js`). That is the actor's current authority, with the assignments that count on this address (`actorAuthority`), to grant this invitation's role and scope (`canGrant`). Ownership alone is no longer enough. The local demo and the DOC address are unchanged for an inviter who still holds that authority.
- **Test** (`test/hosted-mailbox.test.js`, new case, on the H4 baseline):
  1. The supervisor issues a Saguaro COIII invitation at the DOC workstation. It stays outstanding and is listed there.
  2. The account gains a web reviewer role (the same labeled fixture, now a shared helper) and signs in on web with the authenticator.
  3. Web management omits the COIII invitation, on the page and in the service's `list`.
  4. A web revocation with a valid form token gives 403 "This action is unavailable." The case row is unchanged, `ISSUED` with its token hash, and the presenter's message still offers the working link.
  5. Eligible on web: the account invites a provider manager with its reviewer role, sees the invitation listed and revokes it on web (`REVOKED`, no token). The COIII invitation is still untouched.
  6. After the reviewer role ends (labeled change), the DOC-only account at the authorized DOC workstation sees the COIII invitation listed, but not the revoked one, and revokes it (`REVOKED`, no token). The old link is then refused.
- **Mutation checks** (temporary; the file restored and compared byte for byte). Each fails the new case (1 failed): listing by ownership only; revoking by ownership only; both, which is the code Codex reviewed.
- **Commands actually run (December 9, final code).**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node scripts/check-syntax.js` | Git Bash | none | 187/187 |
| `node --test test/hosted-mailbox.test.js` | Git Bash | PGlite | **12 pass, 0 fail** |
| `node --test` on `professional-enrollment` (the local demo's revoke cases included), `hosted-mailbox`, `hosted-services`, `hosted-workstation`, `hosted-init`, `provider-workspaces`, `staff-workspaces` | Git Bash | PGlite | **92 pass, 2 skipped, 0 fail** of 94. The skips are the two PostgreSQL-only H4 races |
| `node --test` on the browser files `professional-enrollment`, `hosted-presenter-mailbox`, `hosted-doc-workstation`, `provider-workspaces` | Git Bash | PGlite, Chrome | **4 pass, 0 fail** |
| Mutation script (scratch, outside the repository) | Git Bash | PGlite | as above |
| `git diff --check`, and the changed new files against an empty file | Git Bash | n/a | clean |

- **Not run for this repair.** `npm run check` (last run after repair 2: 1411 pass, 2 skipped, 0 fail), the full browser suite, real PostgreSQL and hosted checks.

**Outcome.** Plan §§4–5, §7 H5, §8 check 6; D4. Professional enrollment and recovery messages are stored in a simulated outbox in the shared database. They are read only through a key-protected presenter console on hosted web. The rehearsal now runs through ordinary screens:
1. The MFA-authenticated administrator invites a supervisor on web.
2. The presenter opens the message on web.
3. The supervisor redeems the link on web. The account stays pending.
4. The administrator approves on web.
5. The supervisor signs in at the authorized DOC browser and invites a COIII there.
6. The presenter opens that message on web, and the COIII redeems on web.
7. The supervisor approves on doc, and the COIII signs in on doc.

Redemption sets a passphrase and verifies the address only. It never signs anyone in, approves a role or authorizes a workstation. No email is sent. Nothing was provisioned, contacted, deployed, staged or committed. The existing professional enrollment, recovery and authorization services are reused.

**Changes**
- **Migration `20261216120000_hosted_presenter_mailbox`** (additive: two tables, now 43).
  - `demo_outbox_messages`: one row per issued case. The unique `access_case_id` is deleted with its case. Columns: recipient, purpose, link, manual code, created and expiry times. CHECKs: the `fictional-demo.example` recipient pattern, the five purposes, a 43-character code, `link = '/professional/access/redeem#' || manual_code`, and expiry after creation.
  - `demo_presenter_sessions`: token digest, created and expiry times. CHECKs on the 64-hex digest and the lifetime.
  - The DDL names were copied from `prisma migrate diff --from-empty`.
- **`src/hosted/outbox.js` (new).** `deliver` refuses a non-fictional, uppercase, subdomain or suffixed recipient, an unknown purpose, a malformed code, and a past or inverted expiry (`OutboxRefusal`). It stores the message, deleting expired messages in the same transaction, and logs only the purpose. `list` deletes expired messages and returns unexpired ones without codes. `read` also deletes expired messages (review repair 2), then returns the link and code only while the case is still `ISSUED`, unexpired and holds its token.
- **`src/hosted/presenter.js` (new).**
  - Key exchange: 10 attempts per network address per 15 minutes, counted before the comparison. The comparison is constant-time, over SHA-256 digests of equal length.
  - Session: 30 minutes, server-side. The cookie is `__Host-steadroute-presenter` (Secure, HttpOnly, SameSite=Strict, Path=/, no Domain). Only HMAC-SHA-256(key, value) is stored, so rotating the key ends every session. Sign-out deletes the row.
  - Router: `/demo-presenter`, with `/mailbox`, `/mailbox/:id`, `/session` and `/sign-out`, every response `no-store`.
  - Views: `views/hosted/presenter-sign-in.ejs`, `mailbox.ejs`, `mailbox-message.ejs`, each labeled "Simulated delivery. No email was sent."
- **`src/hosted/services.js`.** Both surfaces deliver to the outbox. Web builds the presenter mailbox and refuses to compose without its key. The refusing delivery stub (`HOSTED_DELIVERY_UNAVAILABLE`) is removed.
- **`src/app.js`.**
  - Web mounts `/professional/access` (all pages) only with the hosted web rules and the presenter mailbox, and mounts `/demo-presenter` only there.
  - Doc mounts management only (invite, review, recover; `publicForms: false`, no authenticator recovery), behind the workstation grant. Doc never mounts the console, even if one is supplied.
- **`src/routes/professional-enrollment.js`.** It uses the cookies of the sign-in it is built with (`professionalCookiesFor`; the local demo's names are unchanged). Form cookies are `__Host-steadroute-enrollment-form` on web and `__Host-steadroute-doc-enrollment-form` on doc, set only when a form page is opened. `publicForms` and `factorRecovery` are options.
- **`src/auth/professional-enrollment.js`.**
  - The delivered message now carries `createdAt` and `expiresAt`.
  - The delivery failure text is now "The fictional message could not be stored, so its link was cancelled. Request a new one."
  - A new `withoutAuthenticator` rule (default: the password-only rule) decides where authenticator recovery is refused. `src/services.js` passes the web address's DOC-only refusal, so on web the administrator cannot record authenticator recovery for a supervisor, who has none. The local demo is unchanged.
- **`src/routes/professional.js`.** The hosted web workspace links to enrollment management for administrators, designated reviewers and provider managers (facility supervisors removed by review repair 1).
- **Views.**
  - `access.ejs`: hosted wording.
  - `sign-in.ejs`: doc points to the web address for resets.
  - `access-result.ejs`: no link to pages doc does not serve.
  - `access-manage.ejs`: "Lost authenticator" hidden on doc.
- **Comments.** `src/config.js` and `src/server.js` comments updated. `test/helpers.js` passes `presenterMailbox` through.
- **README.** Surface descriptions, the outbox and presenter mailbox, and the offscreen presenter walkthrough (H5).

**Tests**

`test/hosted-mailbox.test.js` (new, 9 cases). Each case starts from the real H4 baseline on one disposable PGlite database. The administrator completes real TOTP setup on web, and the DOC browser is authorized with its own secret.

| Case | What it shows |
| --- | --- |
| Rehearsal | Enrollment management offers only the roles each actor may grant. The stored code's digest is the case's token hash, with a 24-hour expiry. After redemption the session count is unchanged, no session cookie is set, the account is pending and DOC sign-in is refused. A used message shows no link or code, and the service returns none. The grants record the right granter. The DOC address refuses `/professional/access/redeem` (GET and POST) and the case stays `ISSUED`. The COIII reaches Saguaro's queue and is refused Mesquite's. Neither new account can sign in on web |
| Recovery | A public reset on web gives the same answer for ineligible addresses and stores nothing for them. The supervisor's reset message lasts 15 minutes; redeeming it ends their DOC session, and only the new passphrase works. The supervisor's verified email change for the COIII goes to the replacement address and is redeemed on web; only the new address signs in. The administrator's authenticator recovery for the supervisor is refused, with no message and no credential change |
| Links | A replaced invitation's link is refused and marked so. A used link cannot be reused, and the credential is unchanged. A day-old invitation is listed 1 ms before expiry, refused at expiry, returns 404 and is deleted at the next read. A reset expires at 15 minutes, and its message is deleted by the next delivery without a read |
| Failed delivery and recipients | A labeled test trigger makes outbox inserts fail. The invitation page then reports the cancelled link, the case is `REVOKED` with no token, and nothing is stored; after the trigger is dropped, a new invitation works. A non-fictional address is refused before any case exists. Eleven direct `deliver` refusals store nothing. All six database CHECKs reject bad rows. A message is deleted with its case |
| Key required | No cookie, forged cookies and five wrong keys (near miss, DOC secret, MFA key, empty, overlong) each give 401, the key form, no recipient, no cookie and no session row. The accepted cookie's attributes are as specified, and the stored digest is neither the value nor its SHA-256. The presenter cookie opens no workspace, enrollment management or provider page on web, and nothing on doc (including as a workstation cookie). The presenter key does not authorize a DOC browser |
| Absent elsewhere | The console returns 404 on doc, on a doc app handed a presenter mailbox, and in the standard profile. The doc address refuses the public request, reset and redeem pages. With a valid form token, a DOC session is refused by web enrollment, and the administrator's web session is refused at doc and ended. Nothing is issued |
| Rate limit | Ten wrong keys, then the right key gives 429 with no cookie; the next window works |
| Session expiry | Valid 1 ms before 30 minutes and refused at 30 minutes. Expired rows are deleted at the next sign-in. Sign-out clears the cookie and deletes the row, so a copied cookie is refused. A rotated key (a second web service on the same database) refuses the old cookie and the old key |
| Log privacy | Across enrollment, reset and console use on both surfaces, no log line contains the presenter key, a wrong key, the DOC secret, the MFA key, either cookie value, any passphrase, any link code (also URL-encoded) or a recipient address. The expected log events are present, and the outbox's log line has only `level`, `message`, `purpose` and `time` |

`test/browser/hosted-presenter-mailbox.test.js` (new, Chrome).
- The supervisor (enrolled through the local demo workflow, as in H3) invites a COIII on the doc enrollment page.
- At 390 px, the presenter tabs from the skip link to the key field, which shows a focus outline, types the key and presses Enter.
- The presenter tabs to the message link (focus outline shown) and presses Enter.
- At 390 px, the COIII opens the copied link: the code is filled in and removed from the address bar. They tab through the form, type the passphrase twice and press Enter: "Email verified."
- The mailbox then shows the link as used. The presenter signs out by keyboard, and the mailbox refuses again (401).
- Every page fits 390 px. The presenter cookie is HttpOnly, Secure, Strict, Path=/ and host-only, and `document.cookie` cannot read it. No requested URL contains the key or the code.

**Existing tests changed** (each was a deliberate pre-H5 "closed until H5" assertion):
- `test/hosted-services.test.js`: the enrollment composition test now checks that delivery stores the case's own code in the outbox. The web closed-path list no longer includes enrollment.
- `test/hosted-workstation.test.js`: a COIII's doc enrollment management shows no invite or recovery form. The supervisor's doc workspace links to management, but not to the public enrollment page.
- `test/migration-constraints.test.js`: 41 → 43 tables.
- `test/prior-revision.js`: the new migration is added to the expected later migrations.
- `test/hosted-init.test.js`: a comment only.

**Mutation checks** (temporary; each file restored and compared byte for byte). Failures are in `test/hosted-mailbox.test.js`:

| Mutation | Failed |
| --- | --- |
| Outbox accepts any recipient | 1 |
| No expiry filter or delete on read | 1 |
| Message service returns the link and code after use | 1 (0 before the service-level assertion was added) |
| Delivery does not delete expired messages | 1 |
| Any key accepted | 4 |
| Session never expires | 1 |
| Sign-out keeps the session | 1 |
| Session stored as plain SHA-256 | 2 |
| Rate limit counted only after a wrong key | 1 |
| Cookie not Secure | 1 |
| Refused key logged | 1 (0 before the wrong key joined the forbidden list) |
| Console mounted on doc when supplied | 1 (0 before the injected-doc check was added) |
| Doc serves the public forms | 2 |
| Web authenticator recovery uses the password-only rule | 1 |
| Enrollment router keeps the local cookie name | 7 |
| Delivery failure swallowed | 1 |

**Commands actually run (December 9, final code)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `npx prisma validate`; `npx prisma generate`; `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script` (to copy Prisma's DDL names) | Git Bash | none | valid; generated |
| `node --test test/hosted-mailbox.test.js` | Git Bash | PGlite | **9 pass, 0 fail** |
| `node --test test/hosted-services.test.js test/hosted-workstation.test.js test/migration-constraints.test.js` | Git Bash | PGlite | **645 pass, 0 fail** |
| `node --test` on `prior-revision-upgrade`, `professional-enrollment`, `hosted-init`, `hosted-profile`, `hosted-checks`, `config`, `app`, `log-privacy` | Git Bash | PGlite | **110 pass, 2 skipped, 0 fail** of 112. The skips are the two PostgreSQL-only H4 races |
| `npm run check` | PowerShell | PGlite | syntax 187/187; schema valid; **1409 pass, 2 skipped (the same two), 0 fail** of 1411 |
| `npm run test:browser` | PowerShell | PGlite, Chrome | **131 pass, 0 fail** |
| `node scripts/test-postgresql.js --list` with `TEST_DATABASE_URL` unset; `node --test test/postgresql-runner.test.js` | Git Bash | none | 21 files, `test\hosted-mailbox.test.js` among them; 3/3 |
| Mutation script and 390 px screenshots (scratch scripts outside the repository) | Git Bash | PGlite, Chrome | table above. The screenshots (mailbox, message, redeem, doc enrollment management) were looked at: no overflow, labels visible |
| `git diff --check`, and each new file against an empty file | Git Bash | n/a | clean |

**Not run.** `npm run test:postgresql`: no authorized PostgreSQL. A real hosted boot on HTTPS domains. Railway's proxy and rate-limit behavior.

**Implementation choices for review**
1. **Presenter sessions are server-side.** A separate table with an HMAC digest, so sign-out really ends a session and rotating the key ends all of them. 30 minutes, with no renewal.
2. **The outbox stores the plaintext code.** The presenter must read it. The list never shows codes, and the service stops returning a code once the link is used, replaced or expired. Expired rows are deleted at delivery and at each read, with no background job; reads also filter by expiry.
3. **Links are relative paths on the web address.** Doc serves management only. The doc sign-in page sends forgotten-passphrase resets to the web address.
4. **The `withoutAuthenticator` rule (hosted web).** Authenticator recovery for a DOC-only account would only have worked as a disguised password reset, so it is refused, matching the local demo.
5. **Hosted web workspace link.** It now offers enrollment management to provider managers too, as the local demo does. A provider manager with one program therefore sees the workspace page instead of being redirected to the program.
6. **Changed failure text.** The delivery failure message changed for the local demo too; no test referenced the old text.

**Known limitations and observations** (none changed here)
- A failed delivery of a public password reset shows the failure message. That differs from the generic answer, so an address's eligibility shows only when storage fails. This was already true in the local demo.
- Anyone can submit the public provider request and reset forms on web. They fill the outbox only within the existing limits (48 requests per network address and 8 per address per 15 minutes). Behind Railway's proxy, the network allowance is shared by every visitor.
- The request log records each path relative to its router's mount point (for example `/redeem` and `/mailbox/<id>`). Paths only, never a query string or fragment. Existing logger behavior.
- A used or replaced link is refused as "This action is unavailable."; an expired one as "This link is unavailable or expired." Existing service behavior.
- Neither the key form nor sign-out carries a CSRF token. The key form needs the key, and sign-out relies on the SameSite=Strict cookie (a cross-site request cannot carry it).

**Next.** Codex re-review of the three H5 review repairs, then Amber's Git checkpoint. Then H6, the database-backed participant activation console on doc.

## H4 Hosted fictional-demo initialization (December 9, committed as `abafb4b`)

**Final Codex review.** Confirmed the race waits for the specific initializer connection to be blocked by the specific writer. Independently reran the hosted-init and postgresql-runner suites: 22 passed, zero failed, two PostgreSQL-only races skipped on PGlite. Runner discovery includes H4. Live concurrency verification remains pending on disposable PostgreSQL.

**Codex re-review, December 9 — one test repair before checkpoint.** Confirmed shared TLS validation, insert-only baseline writes and H4 selection in the PostgreSQL runner (20 files listed). Independently reran the nine focused suites listed below: 132 passed, zero failed, two PostgreSQL-only races skipped. The new fixture-ID race releases its writer on any ungranted lock in the PostgreSQL cluster; an unrelated parallel test can wake it before initialization reaches the insert. Scope the wait to the initializer blocked by this writer. Real PostgreSQL remains unverified.

**Codex review, December 9 — hold checkpoint (repairs below).** Independently ran `node --test test/hosted-init.test.js test/hosted-workstation.test.js test/hosted-services.test.js`: 37 passed, zero failed, one PostgreSQL-only concurrency case skipped on PGlite. Repair the CLI's remote TLS validation (host overrides and duplicate SSL modes), use insert-only writes for fresh initialization so a concurrently created fixture ID cannot be overwritten by an upsert, and include the H4 suite in the default PostgreSQL test runner. No hosted database was used.

**Review repairs (Claude, December 9): unstaged, awaiting Codex re-review.**

*1. Database TLS rule.*
- **Finding.** The command trusted the URL's loopback host. The installed driver (`pg-connection-string` 2.14.1) instead connects to a `host` query value when one is given, so `127.0.0.1/…?host=<remote>` skipped TLS. The command also read only the first `sslmode`, while the driver uses the last.
- **Repair.** The hosted profile's rule is now one exported function, `hostedDatabaseTlsAccepted` (`src/config.js`). Both the configuration check (its behavior and messages unchanged) and the command (`scripts/lib/hosted-init-command.js`) call it. A loopback host counts only with no `host` or `hostaddr` override. Any other target needs exactly one `sslmode`, spelled `verify-full`. With that mode the driver verifies the certificate and host name whatever `ssl` value is set.
- **Test.** One in-process test drives the command with a `connect` that records calls. Twelve refused URLs: no or weaker modes; `VERIFY-FULL`; three repeated-mode orderings; `host`, `hostaddr` and socket-path overrides. Each exits 2 with **no connection attempted**. Five accepted URLs reach the connection step. For all 17, `loadConfig` in the hosted profile gives the same verdict. A child-process case also refuses the loopback-plus-`host` URL without repeating its secret.

*2. Insert-only fresh writes.*
- **Finding.** Fresh initialization wrote with upserts. Another writer's row with a fixture ID, committed while initialization ran, would have been overwritten. The table lock covers `access_assignments` only.
- **Repair.** `applyFixtures(tx, data, { insertOnly })` (`prisma/seed-apply.js`) inserts with `create` when asked. The default stays upsert, so the development seed, the local demos and the tests behave as before. Initialization passes `insertOnly: true` inside its transaction. A unique conflict (`P2002`) rolls back the whole transaction and is reported as "Another writer created a record with one of the baseline's IDs … nothing was written and that record was left as it is."
- **Tests.**
  - *Unit (PGlite).* With another writer's committed agency row holding the fixture ID, insert-only fails with `P2002` and every row of every table is unchanged. The default mode still upserts and can run twice.
  - *Initialization (PGlite).* A labeled fixture makes the conflicting row appear inside the transaction, after the fresh check and just before the baseline's first agency insert. PGlite has one connection, so no second writer can run alongside. The run is refused with the conflict message and leaves the database byte-for-byte as before. Under the old upsert code it would have initialized.
  - *Race (PostgreSQL only; skipped here).* A second connection holds an uncommitted agency row with the fixture ID. Initialization finds the database fresh and waits on that ID at its first insert. The writer commits only after PostgreSQL reports that this initializer's process is blocked by this writer's process (see the race-wait repair below). Initialization is then refused, and the writer's row is the only row left.

*3. PostgreSQL runner selection.*
- **Finding.** `npm run test:postgresql` selected only files that import the enrollment fixture, so `test/hosted-init.test.js` (which calls `fixtureDatabase()`) never ran on PostgreSQL.
- **Repair.** The selection moved to `scripts/lib/postgresql-suites.js`. It now takes files that import the enrollment fixture or call `fixtureDatabase()` with no arguments, plus `test/db`. The harness's own unit tests pass an explicit environment and stay out. Explicit file paths still replace the default. `--list` prints the selection and exits before reading `TEST_DATABASE_URL`.
- **Test.** `test/postgresql-runner.test.js` (new) checks the default includes `test/hosted-init.test.js`, an enrollment-fixture suite and `test/db/races.test.js`. It also checks that the harness, configuration and runner tests are excluded, that an explicit list is kept exactly, that `--list` works in a child process without a test database (default and explicit), and that a run without `TEST_DATABASE_URL` is still refused. The local `--list` output has 20 files: 13 environment-engine suites, `test/hosted-init.test.js` among them, and the 7 `test/db` files. Before the repair it had 19, the same minus `hosted-init`.

*Mutation checks* (temporary; each restored and checked with `diff`):

| Mutation | Failed tests |
| --- | --- |
| Command reverts to its own rule, ignoring host overrides | 2 |
| Initialization upserts again | 1 |
| `insertOnly` ignored in `seed-apply.js` | 2 |
| Runner selects enrollment-fixture files only | 2 |

*Commands actually run (December 9, final code)*

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test` on `hosted-init`, `postgresql-runner`, `hosted-workstation`, `hosted-services`, `hosted-profile`, `hosted-checks`, `config`, `seed-data`, `seed-report` | Git Bash | PGlite | **132 pass, 2 skipped, 0 fail** of 134. The skips are the two PostgreSQL-only races: concurrent runs, and another writer's concurrent fixture-ID row |
| `npm run check` | PowerShell | PGlite | syntax 183/183; schema valid; **1400 pass, 2 skipped (the same two), 0 fail** of 1402 |
| `node scripts/test-postgresql.js --list` with `TEST_DATABASE_URL` unset | PowerShell | none | 20 files, including `test\hosted-init.test.js`; nothing connected |
| `git diff --check` and the new files against an empty file | Git Bash | n/a | clean |

*Not run.* `npm run test:postgresql` and both races on real PostgreSQL. No PostgreSQL is available locally, and Neon was not used. No browser suite was rerun; no route or view changed.

**Race-wait repair (Claude, December 9): unstaged, awaiting Codex re-review.** Only the fixture-ID concurrency test in `test/hosted-init.test.js` changed; no application code changed.
- **Finding.** The competing writer committed as soon as `pg_locks` showed any ungranted lock on the server. A lock from another session, test or schema could release it before this initializer was waiting on it, so the test could pass without exercising the conflict.
- **Repair.**
  - The writer reads its own backend process ID (`pg_backend_pid()`) inside its transaction before inserting.
  - A labeled, read-only observer wraps the initializer's one `$transaction`. It records that connection's backend process ID before the initializer's work runs in it, and writes nothing and changes no statement.
  - The writer commits only after `SELECT <writer pid> = ANY(pg_blocking_pids(<initializer pid>))` is true, polled from a third connection. Locks held or awaited by any other session cannot satisfy it.
  - **Unchanged:** the wait limit (200 polls 50 ms apart), the writer's 30-second transaction timeout, and the assertions. Those check that initialization is refused with the conflict message, that the writer's row is the only agency row, and that no account, assignment or credential was written.
  - **Added:** both outcomes are collected with `Promise.allSettled`, so a failure on one side never leaves the other unobserved. The writer must succeed, and the initializer's process ID must have been recorded.
- **Checks actually run (December 9).**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/hosted-init.test.js test/postgresql-runner.test.js` | PowerShell | PGlite | **22 pass, 2 skipped, 0 fail** of 24. The skips are both PostgreSQL-only races, the revised test among them, so **the revised wait has not executed** |
| `node scripts/check-syntax.js` | PowerShell | none | 183/183 |
| Scratch script outside the repository: the two new queries on a PGlite database | Git Bash | PGlite | `pg_backend_pid()` through Prisma returns an integer number. The blocking query parses and returns `false` for an unblocked session. This checks syntax and types only, not blocking between two processes |

The runner selection test (in the run above) still confirms that the default `npm run test:postgresql` list includes `test/hosted-init.test.js`. Running the race needs an authorized disposable PostgreSQL database.

**Outcome.** A manual, guarded command prepares a dedicated, already-migrated hosted fictional demonstration database (plan §5 and §7 H4; D2, D7):

```
npm run hosted-demo:init -- --target <database name> [--check]
```

It is documented in the README under **Hosted demo initialization**. Startup, deployment and the pre-deploy step never run it. It never deletes, resets or rewrites data. `prisma/seed.js` is unchanged and still refuses `NODE_ENV=production`; a test now covers that refusal. Nothing was provisioned, contacted, deployed, staged or committed. There is no schema change: the existing unique index already allows only one setup-command grant.

**Inputs**
- `DATABASE_URL`, read from the process environment only. The command never reads `.env`. It must pass the hosted profile's own TLS rule (`hostedDatabaseTlsAccepted`; see the review repairs above).
- `DEPLOYMENT_PROFILE=hosted-fictional-demo`.
- `--target`, which must repeat the database name in `DATABASE_URL`.
- The administrator passphrase. It is read only when a fresh baseline will be created: typed twice at a hidden prompt, or the first line of piped input. It is never an argument or environment variable, and never printed. Any unknown argument is refused without repeating its text.

**Behavior** (`scripts/lib/hosted-init.js`)
- **Guards, before any write.** Every checked-in migration must be finished (the hosted startup guard's own `migrationStatus`), and every agency, facility, account, organization and location must be fictional (`nonFictionalCounts`). The database is then classified:
  - *fresh*: no rows in any application table;
  - *initialized*: exactly one setup-command grant, held by the fixture administrator, with the hosted reference text;
  - *anything else*: refused. That includes the development seed (its setup-command grant has another reference) and stray rows.
- **Fresh database.** One transaction. It first takes `LOCK TABLE access_assignments IN SHARE ROW EXCLUSIVE MODE`, so a concurrent run waits and then finds a database that is no longer fresh, and it classifies the database again under that lock. Then:
  - creates the seed fixtures, insert-only, with every Date field moved by `floor((run − 2026-11-21T16:00Z) / 1 day)` days;
  - sets Saguaro to inquiries on and applications off, and Mesquite to both on;
  - attributes the administrator's setup-command grant to this command;
  - stores the administrator's scrypt password credential, with no authenticator;
  - verifies the result. Checks: exact row counts; no simulated date after the run; each version reviewed before it was published and before its confirmation; evidence and reentry support dated no later than the review; every published listing before day 60; each grantor holding a grant before the grant they made; the facility settings; Participant C pending with no password or code; the administrator's as the only professional credential, with no authenticator, recovery codes, challenges, sessions, workstation grants or enrollment cases. Any failed check rolls everything back.
- **Initialized database.** Writes nothing and never asks for the passphrase. It recovers the original offset from the setup-command grant's date and checks:
  - every baseline row is still present;
  - the original review, publication, evidence, grant and reentry-support dates are unchanged;
  - there is exactly one administrator grant and one credential.

  It then reports the listings, the earliest expiry, the facility settings, Participant C's status and whether the administrator's authenticator is confirmed.
- **Expiry.** Normal day-60 expiry applies on the real clock. At initialization, the baseline's listings were confirmed 1 day 23 hours to 2 days 23 hours earlier, so they leave search 57 to 58 days after the run. The report prints the instant. A later presentation needs a separately authorized reset (D7), which this command never performs.
- **Administrator MFA (D2).** The administrator completes real authenticator setup at the first hosted web sign-in. Staff enrollment and approval stay the ordinary workflows. Hosted delivery of invitations needs H5.

**Changes**
- `scripts/hosted-demo-init.js` (new): the entry point.
- `scripts/lib/hosted-init-command.js` (new): arguments, environment, passphrase input and exit codes. A test can drive it with its own client and input stream.
- `scripts/lib/hosted-init.js` (new): the guards, baseline, verification and report.
- `package.json`: the `hosted-demo:init` script.
- `README.md`: the command, inputs, behavior and the future H8 inputs; the H3 walkthrough note; the seed paragraph; the layout.
- `test/hosted-init.test.js` (new).

**Validation** (`test/hosted-init.test.js`; one disposable fictional PGlite database per case, with Prisma's migration history recorded as a labeled fixture). The fixture clock is set to 2027-03-10 15:30 UTC, after the seed's own listings would have expired (2027-01-18), so a baseline with unmoved dates cannot pass. The hosted `web` and `doc` compositions are built after the real startup guard, as `src/server.js` builds them.

| Check | Result |
| --- | --- |
| Fresh baseline | The offset is 108 days. Canyon Path is reviewed and confirmed 2027-03-07 17:00Z. Desert Crossing is reviewed 2027-02-21 and confirmed 2027-03-07 (still 14 days apart). Canyon v1 is superseded and dated 2027-01-17. Riverbend's rates evidence was retrieved the day before its review. The administrator grant is dated 2026-08-17, the Saguaro COIII grant 2027-02-19, and A's release 2027-07-01 (future). The earliest expiry is 2027-05-06 17:00Z. Exact counts, all fictional, one setup-command grant, one administrator credential with no authenticator, no codes or sessions. Facility settings correct; C pending. The report holds no passphrase or hash. The hosted startup guard passes, and web `/search` lists all four programs |
| Day-60 expiry | At 2027-05-06 16:59:59.999Z all four are listed and Canyon's profile is 200. At 17:00:00.000Z none is listed, the profile is 404, and `listPublished` is empty. A repeat run then leaves every row byte-for-byte the same and refreshes nothing |
| Administrator MFA and repeat after rehearsal | The administrator signs in on web with the passphrase, gets a setup key, confirms a real TOTP code, receives recovery codes and a session. The DOC address refuses the administrator. Rehearsal changes: (1) the administrator invites and approves a Saguaro supervisor through the ordinary enrollment service with the hosted web rules (only the delivery function is a labeled test lane standing in for H5); the supervisor then signs in phone-free at the hosted DOC address, opens Saguaro coverage and is refused Mesquite's; (2) Participant C is activated through `participantEnrollment.issue` and `redeem`, issued by the seeded COIII (the console is H6); (3) a labeled direct change turns Mesquite applications off. Twenty days later, a repeat run and a `--check` run never ask for the passphrase and leave every row of every table identical: credentials, recovery codes, sessions, enrollment, activation and dates. The report shows the original 108-day offset, a confirmed authenticator, C active and Mesquite's changed setting. There is one setup-command grant, one administrator assignment and one credential. The old passphrase plus the existing authenticator signs in again with no new setup key; another passphrase is refused |
| Unsafe targets | Each refused with every row of every table unchanged and, for the database cases, without asking for the passphrase. Cases: no migration history; a failed migration; a non-fictional agency (labeled direct row); the development seed; one unrelated fictional row; a short passphrase; a common passphrase; no passphrase source |
| Command line (child process, scrubbed environment, empty temporary directory) | Exit 2 before connecting, with "Nothing was written" and the secret never repeated, for: a passphrase-like option; a positional value; no target; no hosted profile; a mismatched target; a remote URL without `verify-full`; the `.env.example` placeholder; no `DATABASE_URL` when run from the project root, which shows `.env` is not read. A closed loopback port gives exit 1 with the error name and code only, and no connection detail or passphrase |
| Command in process (PGlite client passed in) | `--check` on a fresh database writes nothing. A fresh run takes the passphrase from piped input (CRLF stripped, second line ignored) and the administrator signs in with it. A repeat run never reads input and writes nothing |
| Seed refusal | `node prisma/seed.js` with `NODE_ENV=production` still exits 1 with "Seed refused: NODE_ENV is production" |
| Concurrent runs | **Skipped on PGlite** (single connection). With `STEADROUTE_TEST_ENGINE=postgresql`, two runs on separate connections must produce exactly one baseline. Not run |

**Mutation checks** (temporary; each file restored and checked with `diff`). Each failed at least one test:

| Mutation | Failed tests (suites included) |
| --- | --- |
| Dates not moved | 3 |
| Repeat run re-applies the fixtures | 2 |
| Non-fictional guard removed | 2 |
| Development seed's setup grant accepted as a hosted baseline | 2 |
| Facility settings not applied | 3 |
| Repeat run rewrites the administrator credential | 2 |
| Unrecognized argument echoed | 1 |
| Line ending kept on the piped passphrase | 1 |

**Commands actually run (December 9, final code unless noted)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/hosted-init.test.js` | Git Bash | PGlite | **16 pass, 1 skipped** (the PostgreSQL-only race), 0 fail |
| `npm run check` (final code) | PowerShell | PGlite | syntax 181/181; schema valid; **1394 pass, 1 skipped** (the PostgreSQL-only race), 0 fail of 1395 |
| `npm run check` (earlier runs) | Git Bash | PGlite | Before the command-module refactor: 1393 pass, 1 skipped. After it: 2 failures in `test/config.test.js` from a drive-letter case mismatch (`C:\` vs `c:\`), because that shell's working directory had been reset to a lowercase `c:`. `test/config.test.js` passed 30/30 from a correctly cased folder, and the final run above passed |
| `git diff --check`, plus each new file checked against an empty file | Git Bash | n/a | clean |
| `node scripts/hosted-demo-init.js --target steadroute_demo` against a closed loopback port | Git Bash | none | exit 1, "could not complete (PrismaClientKnownRequestError, P2010)" |

**Not performed / still unverified**
- **Real PostgreSQL or Neon:** the initialization, its table lock, the concurrent-run test and `prisma migrate deploy` before it. PGlite only.
- **The hidden terminal prompt.** Raw-mode input was not exercised in a real terminal (tests use piped input). Run `--check` and one fresh initialization interactively at H8.
- **A real hosted boot and MFA on HTTPS domains.** The administrator's MFA ran in-process on http://127.0.0.1.
- **The browser suites** were not rerun. No route, view or schema changed.

**Implementation choices for review**
1. **No marker table.** The single setup-command grant, with a fixed reference text, marks a hosted baseline, and its date gives the original offset. A database with any other setup-command grant is refused.
2. **Whole-day offset from a fixed "as of" instant.** Times of day and spacing are kept, and the latest simulated event is at least a day old. `created_at` and `updated_at` record the real write time.
3. **A repeat run never writes**, not even to restore facility settings a rehearsal changed. Missing baseline rows are reported, not recreated.
4. **The passphrase comes from a hidden prompt or piped input only.** It is never an environment variable, because hosting variables persist.
5. **The `--target` repeat** guards against a mistyped or inherited `DATABASE_URL`, alongside the emptiness, fictional-data and migration guards.

**Next.** Codex review of H4, then Amber's Git checkpoint. H5 (presenter console and outbox) needs D4, which is approved.

## H3 Hosted DOC workstation grant (December 9, committed as `c0be1a3`)

**Initial Codex review (resolved below).** Independently reran the hosted workstation, hosted services, hosted profile, local DOC workstation, professional auth and hosted DOC browser test files together: 50 passed, zero skipped. `git diff --check` passed. Code review found that a pending web MFA challenge still allows inspection and completion if its account becomes DOC-only after the password step. Recheck web eligibility at both steps and cover the role change before checkpointing. Database evidence remains local to PGlite.

**Final Codex review (December 9).** Ready for checkpoint. Independently reran the hosted workstation, hosted services, hosted profile, local DOC workstation, professional auth and hosted DOC browser tests. All 51 passed, zero skipped, including the role-change regression. Database checks used PGlite. Next milestone is H4 hosted initialization.

*Finding.* The hosted web rule refused DOC-only accounts only when the challenge was created. A challenge started while an account was still mixed-role could still be displayed, which revealed its setup key, and completed after the account became DOC-only. Completing it could confirm an authenticator, use a recovery code or create a session.

*Repair* (`src/auth/professional-auth.js`, `src/auth/professional-database.js`). The web account rule (`refuseAccount`, the DOC predicate) is now judged again on the account's current assignments:
- **When a challenge is displayed** (`inspectChallenge`): a refused account's challenge is deleted and returns nothing, so no setup key is shown. The page says "This sign-in attempt ended", the same as an expired challenge.
- **Inside the transaction that would complete it** (`verifyFactor`, under the existing challenge and credential row locks, on the account and assignments read in that transaction): a refused account's challenge is deleted (new `records.discard`) before any code is checked. No credential, recovery code or session is written.

Only the hosted web composition sets `refuseAccount`. Standard production, the local demonstrations and the hosted DOC address are unchanged.

*Regression* (`test/hosted-workstation.test.js`, "pending web authenticator challenge"; one PGlite database):
- **Accounts.** Two fictional mixed-role accounts (a Saguaro COIII who also holds a Canyon Path listing editor role), enrolled through the existing workflow. A has no authenticator yet; B sets one up on the web address and receives recovery codes.
- **Pending challenges,** all started while each account is still mixed-role: A1 is never displayed, A2 is displayed once (its setup key is legitimately shown then), and B1 and B2 each wait for a code.
- **Role change.** The Canyon Path manager suspends both editor roles through the existing colleague workflow (local approved workstation, same database), so both accounts become DOC-only. The fixture clock then moves to a fresh authenticator step.
- **Results.**
  - A1, displayed: 401 with no setup key.
  - A2, given a correct code for the key it showed earlier: 401.
  - B1, given one of B's real recovery codes: 401.
  - B2, given a correct authenticator code: 401.
  - No session cookie in any of the four browsers.
  - Credentials, recovery codes and sessions of both accounts are byte-for-byte identical to before. A's authenticator is not confirmed, B still has 8 unused codes, and all four challenges were discarded.
- **Afterwards.** A new web sign-in is refused before any challenge. A then signs in phone-free in the authorized DOC browser and opens Saguaro's queue.
- **Sensitivity** (temporary mutations, file restored and verified with `diff`):
  - without the display recheck, A1 shows the setup page (200; line 536);
  - without the transaction recheck, A2 completes setup (200 recovery-codes page; line 542);
  - with neither recheck (the code before this repair), the test fails.
- Ordinary provider MFA (a newly enrolled listing editor completes setup and reaches their program) and phone-free DOC sign-in are covered by the existing tests in the same file, which pass.

| Repair command (December 8) | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test --test-name-pattern="pending web" test/hosted-workstation.test.js` | Git Bash | PGlite | 1/1 (3 mutation runs failed as expected) |
| `node scripts/check-syntax.js` | PowerShell | none | 177/177 |
| `node --test test/hosted-workstation.test.js test/hosted-services.test.js test/hosted-profile.test.js test/professional-auth.test.js test/doc-workstation.test.js test/professional-enrollment.test.js test/participant-access.test.js` | PowerShell | PGlite / none | **72/72**, 0 skipped (`hosted-workstation` now has 13 tests) |
| `node --test --test-concurrency=1` on browser `hosted-doc-workstation`, `professional-auth`, `professional-enrollment`, `provider-workspaces` | PowerShell | PGlite, Chrome | **5/5** |
| `git diff --check` | Git Bash | n/a | clean |

*Not rerun for the repair:* the full `npm run check` (1376/1376 below predates it) and the other browser files. *Limitation:* an assignment change committed concurrently, after the completing transaction has read the assignments, is not blocked; that transaction locks the challenge and credential, not the assignments. The resulting session is still refused and ended on its first read, because `readSession` applies the same rule. PGlite only; no real PostgreSQL concurrency.

**Outcome.** The hosted fictional demonstration now applies its own sign-in rules on each surface (PRD §5 hosted amendment and AC09; [plan §4](RAILWAY_DEMO_PLAN.md#4-phone-free-hosted-doc-access), [§7 H3](RAILWAY_DEMO_PLAN.md#7-bounded-implementation-steps)):
- **DOC address.** The presenter authorizes one browser with the DOC setup secret. Eligible fictional COIIIs and supervisors then sign in there with their own passwords and no phone, and reach their facility's workspaces.
- **Web address.** DOC-only accounts are refused before any authenticator challenge. Providers, reviewers and administrators keep MFA.

Standard production and the local demonstrations behave as before. Nothing was provisioned, contacted, deployed, staged or committed.

**Hosted routes after H3**

| Surface | Serves | Still closed, and why |
| --- | --- | --- |
| `doc` | `/health`, `/assets`, `/robots.txt`, the entry page (shows whether this browser is authorized), `/workstation` (presenter authorize and revoke), and, **only with this browser's current grant**, `/professional` (DOC staff sign-in) and `/staff` (queue, coverage, delegation, participant permissions) | Public research is 404. `/participant`, `/provider`, `/demo-staff` (activation: H6) and `/professional/access` (enrollment: H5) are 403 |
| `web` | Everything H2 served, plus `/professional` (authenticator sign-in; DOC-only accounts refused) and `/provider` (provider and reviewer workspaces, authenticator sessions only) | `/staff` and `/demo-staff` (DOC routes) are 403. `/professional/access` (enrollment) needs the H5 mailbox. A hosted administrator can sign in but has no hosted workspace yet: supervisor access lives under `/staff`, and invitations need H5 |

**The workstation grant** (`src/hosted/workstation.js`)
- **Authorizing.** The presenter POSTs `HOSTED_DEMO_WORKSTATION_SECRET` to `/workstation/authorize`. The secret is accepted only in the form body and compared in constant time. The server stores the SHA-256 digest of a new random 32-byte value in `hosted_workstation_grants`. The browser gets the value in `__Host-steadroute-doc-workstation` (Secure, HttpOnly, SameSite=Strict, Path=/, no Domain, Max-Age 7200).
- **Lifetime: two hours** (`WORKSTATION_GRANT_MS`), which is enough to authorize offscreen, rehearse and present. A DOC staff session ends with its grant, before its own 15-minute idle or 8-hour absolute limit would. Authorizing again issues a fresh two-hour grant.
- **One browser at a time.** Each authorization deletes every earlier grant, under a table lock, and so ends their staff sessions.
- **Revoking.** `/workstation/revoke` takes the same secret, deletes every grant, and ends every staff session started under one. A database cascade does this in the same statement.
- **Rate limit.** Authorization and revocation share 10 attempts per network address per 15-minute window. Attempts are counted before the secret is compared, using the existing database attempt limiter. Behind a hosting proxy every visitor shares one address (G7).
- **Logs.** Only "grant issued" (with its expiry time), "revoked" (with a count), "secret refused" and "limit reached". No secret or grant value appears in a URL, log line or page, which the tests check.

**Enforcement**
- **Route level.** `requireWorkstation` guards every `/professional` and `/staff` request on `doc`, sign-in included. It refuses a browser without a current grant (403 "DOC workstation required"). A staff session presented with a grant it was not started under, or one from the main site or the local demo, is ended.
- **Sign-in.** Hosted DOC sign-in starts nothing without a grant token. The account must match the existing DOC predicate: fictional, with every current assignment a facility COIII or supervisor role. Anyone else gets the generic refusal and no challenge. The session records its grant, and the store re-checks the grant under a row lock as it inserts the session.
- **Every service transaction.** On the DOC composition, the only sessions that count are password-only sessions started under a current grant. Account status, current assignments, facility and agency status, credential revision, and the 15-minute idle and 8-hour absolute limits are re-read as before (`verifiedActor`). The 8-hour limit cannot be reached under a two-hour grant.
- **Web address.** `refuseAccount` (the DOC predicate) refuses a DOC-only account after the password check and before any challenge or session, and again on every session read. A DOC session replayed to the main site is refused and ended.

**Changes**
- `prisma/schema.prisma` and the additive migration `20261215120000_hosted_workstation_grants`:
  - the `hosted_workstation_grants` table, with CHECKs on a 64-hex digest and a positive lifetime;
  - a nullable `professional_sessions.workstation_grant_hash` with an index, an `ON DELETE CASCADE` foreign key, and a CHECK that only a password-only session may name a grant.
  - Existing rows are unchanged and nothing is backfilled. **This is a shared-schema change.**
- `src/auth/professional-auth.js`:
  - an explicit exception scope (`local-demo` or `hosted-doc`) replaces the boolean (plan §4.3 item 5);
  - `hosted-doc` has no authenticator path, and combinations it does not allow throw;
  - `refuseAccount` serves the web address;
  - adds `workstationGrantCurrent`, and the `hostedDoc` and `refusesAccounts` flags.
- `src/auth/professional-database.js`: grant-checked session start and grant data on session reads.
- `src/auth/professional-actor.js`: the grant rule, plus `requireWorkstationGrant`.
- `src/staff/transaction.js`, `src/staff/workspaces.js`, `src/provider/workspaces.js`, `src/auth/professional-enrollment.js`: the silent default to the local DOC exception is removed (plan §4.3 item 7). Each now requires an explicit rule and passes `requireWorkstationGrant`.
- `src/services.js`: `exception`, `refuseAccount` and `config`. `hosted-doc` is refused unless the config is the hosted DOC surface.
- `src/hosted/services.js`: per-surface rules and the DOC grant service. It fails closed if the rules do not match the configured surface.
- `src/hosted/workstation.js` (new): the grant service, the presenter routes, the entry status and `requireWorkstation`.
- `src/app.js`: the hosted `doc` and `web` branches. Routes open only with the hosted composition's flags, so services passed in without them stay unmounted.
- `src/routes/professional.js`, `staff.js`, `provider.js`: cookie names follow the sign-in mode (`professionalCookiesFor`; the DOC address uses `__Host-steadroute-doc-professional`), DOC sign-in passes the grant, and the web workspace page lists provider destinations.
- Views:
  - `views/hosted/workstation.ejs` (new);
  - `views/hosted/doc-entry.ejs` (status);
  - `views/errors/doc-workstation.ejs` (hosted wording);
  - `views/professional/sign-in.ejs` (DOC and web notes).
- `src/server.js` and `src/config.js`: comments only.
- README: the hosted profile notes and a short presenter walkthrough.
- Tests:
  - `test/hosted-workstation.test.js` (new, 12 tests; 13 with the web-challenge repair);
  - `test/browser/hosted-doc-workstation.test.js` (new);
  - `test/hosted-fixture.js` (new; the shared hosted helper and a cookie-keeping test browser);
  - `test/hosted-services.test.js`: the H2 entrance test now expects H3's rules;
  - `test/helpers.js`: passes the grants through;
  - `test/migration-constraints.test.js`: 41 tables;
  - `test/prior-revision.js`: the new migration is listed as later than the pinned revision.

**Validation.** Each case uses one disposable fictional PGlite database. Fictional staff are enrolled through the existing local demo workflows, using the same shared builder and database. The hosted `doc` and `web` compositions are built exactly as `src/server.js` builds them, after the real startup guard, and served in-process on 127.0.0.1 on the demo's explicit fixture clock.

| Check (`test/hosted-workstation.test.js` unless noted) | Kind | Result |
| --- | --- | --- |
| Presenter authorization | HTTP and database | Refused (401, no cookie, no grant): a wrong, empty or missing secret, the secret in a query string, or a GET. The correct secret sets the cookie with the attributes above, and only the digest is stored. A second browser's authorization replaces the first, which is then refused. No secret or grant value appears in pages or the captured logs, and the request log has paths only |
| Normal journey | HTTP and database | Authorize, then the Saguaro COIII signs in with no challenge. The session is bound to the grant. `/professional` leads to Saguaro's queue, which does not show Mesquite. Sign out removes the session, and the queue then needs a new sign-in |
| Fresh browser, replay without the grant, another facility, web address | HTTP and database | A fresh browser gets 403 on sign-in and staff pages, with no cookie. A valid session cookie alone, or with an invented grant, gets 403, and session and challenge counts are unchanged. In the authorized browser, Mesquite's queue and Saguaro coverage give 403, and enrollment, activation, provider, participant and search stay closed. On web, the COIII's and the supervisor's correct passwords are refused (401), with no challenge or session. DOC staff routes on web give 403. A DOC session replayed to web is ended |
| Idle limit | HTTP | 200 at 15 minutes minus 1 ms, then the session ends at 15 minutes while the grant is still current |
| Live session ends: grant expiry, revocation, suspension | HTTP, service and database | Kept active with Continue session every 10 minutes: 200 at 119 minutes, 403 at 120. The staff service refuses and ends the session on its own, and an expired grant cannot start a new session. A wrong revocation secret changes nothing. The correct one deletes the grant and the bound session at once, after which the station is refused. When the supervisor suspends the COIII's assignment through the existing workflow, the COIII's next request ends their session, and they cannot sign in again |
| Protected write | HTTP and database | The supervisor suspends and restores the COIII in the authorized browser. The same restore, with a valid session and a correct form token but no grant, is refused (403) and changes nothing, including the change history. After revocation, the suspend is refused and the service refuses the ended session |
| Rate limit | HTTP | 10 wrong attempts across authorize and revoke, then 429 even with the correct secret, and no grant. The next window allows the presenter. The log notes the limit without the secret |
| Non-DOC accounts and MFA | HTTP, service and database | In the authorized DOC browser, a reviewer, a provider manager, a listing editor, the administrator and a mixed-role COIII (who also holds listing editor) each get the generic refusal, with no challenge or session. On web, each is sent to the authenticator step. A newly enrolled listing editor completes authenticator setup on web, gets recovery codes and reaches their program. That session replayed into the DOC browser is ended. A second authenticator session presented straight to the DOC staff service is refused |
| Foreign grant | HTTP and service | A session started under another grant (a labeled direct-row fixture) is ended when presented with this browser's grant; the browser's own session is untouched. Hosted DOC sign-in without a grant token returns "workstation" before any attempt is counted |
| Storage | Database | The migration's CHECKs refuse a non-digest hash, a zero lifetime and a grant on a non-password-only session. Deleting a grant removes its session |
| Composition rules | Unit | The rules refuse an unknown scope, `hosted-doc` without a rule or combined with the local modes or a refusal, a refusal combined with an exception, `hosted-doc` outside the hosted DOC config, a short secret, a grant longer than two hours, and workspaces or enrollment without an explicit password-only rule |
| Browser (`test/browser/hosted-doc-workstation.test.js`, Chrome) | Real browser | The station starts unauthorized and the presenter authorizes it through the page. Chrome stores the grant cookie as HttpOnly, Secure, SameSite=Strict, host-only. At 390 px, the COIII signs in with no authenticator wording and reaches Saguaro's queue; the page has no horizontal overflow, the skip link is the first tab stop, and the banner stays visible. Mesquite is refused. A fresh browser gets 403 "DOC workstation required" on sign-in and the queue. Sign out works. After the presenter revokes from another browser, reloading the station gives "DOC workstation required". No requested URL contains the secret or the grant value |

**Mutation checks** (temporary, each file restored and verified with `diff`; `test/hosted-workstation.test.js`, before the idle test was added, so 11 tests):

| Mutation | Failed |
| --- | --- |
| No route-level grant check | 8 of 11 |
| Grant expiry ignored in session checks | 1 |
| Web does not refuse DOC-only accounts | 1 |
| No ending of foreign sessions | 1 |
| No grant check when a session starts | 1 |
| Authenticator sessions count in the DOC staff services | 1 |
| DOC address lets non-DOC accounts through to a challenge | 1 |
| Authorizing keeps earlier grants | 2 |

**Commands actually run (December 8, final code unless noted)**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `npx prisma validate`, `npx prisma generate` | Git Bash | none | valid; client generated (ignored `src/generated/`) |
| `node --test test/hosted-workstation.test.js` | Git Bash | PGlite | **12/12** |
| `node --test test/hosted-services.test.js` | Git Bash | PGlite | 8/8 |
| `node --test test/migration-constraints.test.js test/prior-revision-upgrade.test.js` | Git Bash | PGlite | 625/625 |
| `node --test test/browser/hosted-doc-workstation.test.js` | PowerShell | PGlite, Chrome | **1/1** |
| `npm run check` | PowerShell | PGlite | syntax 177/177; schema valid; **1376/1376 pass**, 0 fail/skip (before the idle test was added) |
| `node --test --test-concurrency=1 "test/browser/*.test.js"` | PowerShell | PGlite, Chrome | **130/130 (129 existing, including the suites that spawn the real `scripts/professional-demo.js`, plus the new hosted DOC test)** |
| `git diff --check` | Git Bash | n/a | clean (tracked files, and each new file against an empty file) |

The first `npm run check` on this work failed 2 of 1375: the table count (40 to 41) and the upgrade rehearsal's list of later migrations, both updated for the new migration.

**What can be shown locally now.** Only through the automated tests above, including the real-browser test. No local runner serves the hosted profile, because the profile needs a PostgreSQL URL and the hosted entry never loads PGlite. A local hosted-profile instance with both addresses is H7, and fictional hosted staff and an administrator are H4. The local professional demo (`npm run demo:professionals`) is unchanged.

**Not performed / still unverified**
- **Real PostgreSQL** (D9): `STEADROUTE_TEST_ENGINE=postgresql` and `npm run test:db` were not run. The grant lock, the `FOR SHARE` check at session start and the cascade have been exercised on PGlite only, which has a single connection, so concurrent authorization and revocation races were not run.
- **A real hosted boot** with `src/server.js` in the hosted profile, against a database.
- **Railway, Neon, TLS, the proxy and real `__Host-` behavior on HTTPS domains.** The cookie checks ran on http://127.0.0.1, where Chrome accepts Secure cookies.
- **Authenticator setup completed end to end on web** for a listing editor only. Reviewer, manager and administrator were checked as far as the authenticator challenge.
- **No real device or network check.** The grant is a bearer value in an HttpOnly cookie: it demonstrates a presenter-authorized browser, not device identity. Copying that browser's cookie store would carry it until it expires or is revoked.

**Implementation choices for review**
1. **Database-backed grant.** A shared-schema migration, rather than memory, so revocation survives multiple instances and ends sessions atomically. A service restart keeps the grant.
2. **One browser at a time; revoke all.** Authorizing replaces any earlier grant, and revocation removes every grant. There is no per-browser list or label.
3. **Two-hour lifetime**, fixed in code and not configurable. Rotating `HOSTED_DEMO_WORKSTATION_SECRET` does not revoke an issued grant; use **Revoke every authorization**.
4. **Sessions bound to their grant.** A staff session counts only with the grant it started under. A mismatched or main-site session presented on `doc`, or a DOC session replayed to `web`, is ended rather than ignored, which fails closed.
5. **No CSRF token on the presenter forms.** Both require the secret in the body, cookies are SameSite=Strict and the CSP has `form-action 'self'`. A cross-site post could still spend rate-limit attempts.
6. **The web workspace page** lists provider and reviewer destinations only. The hosted administrator sees "no workspace in this build yet" until H4 and H5 decide what the hosted administrator does.
7. **Cookie names.** The DOC staff session uses `__Host-steadroute-doc-professional`, so the two addresses never share a cookie name, even on one host during local checks.

**Next.** Codex review of H3, then Amber's Git checkpoint. H4 (initialization) needs D2 and D7.

## H2 Hosted composition root (December 8, reviewed, ready for checkpoint)

**Final Codex review.** The rendered enrollment form distinguishes identically named agencies and facilities by agency code. Submitting the second option records its exact facility ID, and the first facility's supervisor cannot invite or approve staff there. Independently reran 51 focused hosted services, routes, enrollment and staff tests and three local browser tests. All 54 passed with zero skips. Hosted professional routes remain closed as planned. Real PostgreSQL and hosted startup remain unverified.

**Codex facility-choice re-review.** The ID-based selection and cross-agency authorization checks passed. One visible-label repair remains before the checkpoint. Agency codes are unique, but agency names may repeat. Two agencies with identical names, different codes, and identically named and coded facilities produced two supervisor option keys and just one distinct visible label in an offline check. Include the unique agency code in the label and cover that case. Independently reran 52 hosted wiring, routing, enrollment, staff and upgrade tests plus three local browser tests. All 55 passed with zero skips. No hosted connection or deployment.

**Initial Codex review (resolved below).** Independently reran 35 focused hosted wiring, route, startup and local enrollment browser tests. All passed with zero skips. A separate offline check found that two facilities in different agencies can share a code and both generate the same enrollment choice key. Selecting the second resolves to the first facility. Use an unambiguous facility identity for hosted enrollment choices and cover same-code facilities in two agencies before committing. The hosted enrollment routes remain closed. No deployment or real PostgreSQL run.

**Facility-choice repair (Claude, December 8): unstaged, awaiting Codex review.**

*Finding.* Enrollment choice keys were `ROLE-<facility code>`, but facility codes are unique only within an agency (`@@unique([agencyId, code])`). Hosted choices come from the database, so two agencies with the same code produced duplicate keys. `enrollment()` takes the first key match, so it would record the wrong facility, and the second facility could not be chosen.

*Repair.*
- **Keys:** `src/services.js` keys every role-and-facility choice by the facility's ID (`facilityChoiceKey(role, facilityId)` gives `ROLE-<uuid>`), matching the program choices. A key names one scope. Access cases store the role and scope ID, never the key, so no stored data changes.
- **Labels (follow-up):** each facility label names its facility code, its agency's display name and its agency's unique code, for example "SUPERVISOR · Saguaro Demonstration Facility (fictional) (facility code SAGUARO; Demonstration Corrections Agency (fictional), agency code DEMO-AGENCY)". Agency codes are unique (`Agency.code @unique`) and facility codes are unique within an agency, so no two facilities share a label. That holds even with identical facility names and codes in agencies with identical display names.
- **Refusals:** `enrollmentChoices` refuses repeated keys, and a facility whose agency name or code is not supplied.
- `readEnrollmentChoices` reads the fictional agencies' IDs, names and codes, and includes only facilities whose agency is also fictional.
- Authorization is unchanged. `canGrant`, `allowed` and `choose` already compared facility IDs.
- **Local demo:** it passes the fixture agencies, and its workflow is unchanged: same roles, scopes, order and authorization. Only the option values (now facility IDs) and the label wording changed.
- **Tests:** `test/enrollment-fixture.js` gains `facilityKey(role, "saguaro" | "mesquite")`. The code-based key literals in 9 test files now use it, or `facilityChoiceKey` with the seeded IDs in the three browser tests, which avoid importing the PGlite fixture. `test/prior-revision.js` keeps its earlier-revision copy with code keys, because it drives that revision's own services; only its comment changed.
- Hosted enrollment routes stay closed. The H2 entrance test now also checks `/professional/access`.

*Regression (`test/hosted-services.test.js`, one PGlite database, after the label follow-up).*
- **Setup:** a second fictional agency has the seeded agency's **identical display name** and a distinct code (`SECOND-DEMO-AGENCY` versus `DEMO-AGENCY`). Its facility has the seeded Saguaro facility's **identical name and code**.
- **Choices (service):** the database choices hold two SUPERVISOR and two COIII entries for that name and code. Keys are distinct and ID-based, and labels are distinct, though both name the same agency display name.
- **Service:** the enrollment service is built by the shared builder from those choices, with the local workstation exception, as in the local demo.
- **Visible options (HTTP):** the administrator's invitation form on the local approved workstation, served by that service, is parsed as a browser reads it. Exactly two SUPERVISOR options read "Saguaro Demonstration Facility (fictional) (facility code SAGUARO; …". The one ending "agency code DEMO-AGENCY)" has the value for the seeded facility's ID, and the one ending "agency code SECOND-DEMO-AGENCY)" has the value for the second facility's ID.
- **Selecting (HTTP):** submitting the second option through the real invitation form records `scopeId` = the second facility's ID on the case. Approval creates a SUPERVISOR assignment with that exact `facilityId`.
- **First facility's supervisor:**
  - Enrolled through the local demo's own flow, their form shows a single option, the Saguaro COIII labeled with agency code DEMO-AGENCY.
  - A forged form value for the second facility is refused over HTTP, as is the same value sent straight to the service, and no case is created. Their own facility's option works.
  - They cannot approve the second facility's redeemed COIII; the case is unchanged and no assignment is created. The second facility's supervisor approves it, with that facility's ID.
- **Unit check:** the label ends with the agency code. A repeated key, a missing agency and an agency without a code are refused.
- **Mutation checks** (each file restored and verified by `diff`):
  - Code-based keys, with the uniqueness check disabled, failed 3 of 8 tests in the file.
  - Removing the agency code from the label failed 2 of 8, including this regression.

| Repair command (December 8) | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/hosted-services.test.js` | Git Bash | PGlite | **8/8** |
| `node scripts/check-syntax.js` | PowerShell | none | 173/173 |
| `node --test test/hosted-services.test.js test/hosted-profile.test.js test/server-entry.test.js test/professional-enrollment.test.js test/staff-workspaces.test.js test/participant-capabilities.test.js test/provider-workspaces.test.js test/prior-revision-upgrade.test.js` | PowerShell | PGlite / none | **91/91** |
| `node --test --test-concurrency=1` on the browser `professional-enrollment`, `staff-workspaces`, `participant-capabilities` and `provider-workspaces` tests (each spawns the real `scripts/professional-demo.js`) | PowerShell | PGlite | **4/4** |
| `npm run check` | PowerShell | PGlite | syntax 173/173; schema valid; **1365/1365 pass**, 0 fail/skip |
| *Label follow-up:* `node --test test/hosted-services.test.js` | Git Bash | PGlite | **8/8** |
| *Label follow-up:* `node scripts/check-syntax.js`, then `node --test test/hosted-services.test.js test/hosted-profile.test.js test/professional-enrollment.test.js test/staff-workspaces.test.js test/participant-capabilities.test.js test/provider-workspaces.test.js` | PowerShell | PGlite / none | 173/173; **80/80** |
| *Label follow-up:* `node --test --test-concurrency=1` on the browser `professional-enrollment`, `staff-workspaces`, `participant-capabilities` and `provider-workspaces` tests (real `scripts/professional-demo.js`) | PowerShell | PGlite | **4/4** |
| *Label follow-up:* `npm run check` | PowerShell | PGlite | syntax 173/173; schema valid; **1365/1365 pass**, 0 fail/skip (includes `test/server-entry.test.js` and `test/prior-revision-upgrade.test.js`) |
| `git diff --check` | Git Bash | n/a | clean |

Not rerun for the repair: the other 19 browser files, whose pages and choices are untouched. Real PostgreSQL is still pending (D9).

**Outcome.** One shared builder now composes every database-backed service from a single Prisma client, for the hosted entry and the local professional demo ([plan §7 H2](RAILWAY_DEMO_PLAN.md#7-bounded-implementation-steps)). The hosted profile builds the full set on both surfaces, but **no hosted route opened**: what each surface serves is unchanged from H1. Standard and local-demo behavior is unchanged. Nothing was provisioned, contacted, deployed, staged or committed.

**Hosted routes that can actually open after H2**

| Surface | Serves | Still closed (403 unless noted), and why |
| --- | --- | --- |
| `web` | `/health`, `/assets`, `/robots.txt`, public search, program profiles and comparison (database catalog), `/participant` sign-in and saved programs (standard production rules) | `/professional`: refusing DOC-only accounts before any authenticator challenge is H3. `/staff`, `/demo-staff`: DOC actions are H3. `/provider` (provider and reviewer workspaces): needs that sign-in. `/professional/access` (enrollment, recovery): needs that sign-in and the H5 mailbox |
| `doc` | `/health`, `/assets`, `/robots.txt`, the labeled entry page | Everything else. Public research is 404. DOC sign-in, staff workspaces and activation wait for the workstation grant (H3) and the console (H6) |

No hosted participant can sign in in practice yet: activation codes are issued only on the local workstation until H6, and no hosted administrator exists until H4.

**Changes.**
- `src/services.js` (new): `createDatabaseServices` builds the catalog, participant store, auth, enrollment and saved programs, professional sign-in, professional enrollment and the staff and provider/reviewer workspaces from one client. It mounts nothing. Rules:
  - The workspaces default to the local DOC exception when no predicate is passed, so the builder always passes one explicitly. Outside the local demo that predicate is `NO_PASSWORD_ONLY`.
  - Only a caller that passes `passwordOnlyAccount` (the local demo) gets the exception. It requires the sign-in key.
  - Enrollment requires a resolved client, the key, a real delivery function and scope choices.
  - `enrollmentChoices` moved here unchanged from the demo's former `grants()`.
- `src/hosted/services.js` (new): `createHostedServices` refuses outside the hosted profile and without a resolved client.
  - It reads enrollment choices from the database's fictional facilities and programs, not the fixture file.
  - Its delivery function refuses (`HOSTED_DELIVERY_UNAVAILABLE`), so an issued invitation or reset is revoked, never shown as sent.
  - It throws if the result ever carries the local exception (`isDemo`, `workstationOnly` or `mixedWorkstation`).
  - It takes an optional clock; `src/server.js` passes none, so the services use the real clock.
- `src/server.js`:
  - **Demo catalog:** the branch is unchanged, including the legacy workstation listener.
  - **Hosted:** after the H1 guards, it calls `createHostedServices`, imported dynamically. A composition failure exits 1 and logs the error name and code only.
  - **Standard:** it uses the builder without workspaces or enrollment, which is what it built before.
  - `src/app.js` is unchanged, so it still decides what is mounted.
- `scripts/lib/professional-demo.js`: `createEnrollmentDemo` builds each service set (including the second, independent connection) through `createDatabaseServices`, with the same key, exception, operator, delivery and clock. It now also returns the builder's catalog and participant services, which `scripts/professional-demo.js` does not mount (participants still cannot sign in beside the professional demo). PGlite, fixtures, the seed and the local mail directory stay in `scripts/`.
- `test/hosted-services.test.js` (new, 6 tests). README: hosted composition notes and layout.

**Validation.** All on one disposable PGlite database per case. The local demo built by the shared builder enrolls fictional people through the existing workflows. Then `createHostedServices` composes the hosted set on the **same client**, with the real `hostedStartupProblems` guard passing first. The `_prisma_migrations` history is a labeled test fixture, since the local demo applies migrations itself.

| Check | Kind | Result |
| --- | --- | --- |
| Policy proposal privacy | HTTP (local routes, hosted `web` app) and service (hosted reviewer workspace and catalog) | A reviewer holding an editor role proposes a reentry acceptance with conditions and support, then submits it. Hosted `web` `/programs`, `/search` and `/compare`, and the hosted catalog service, show neither the conditions nor the support. Through the hosted reviewer workspace (MFA sessions), the proposer's publish is refused ("another designated reviewer must decide"), and a listing editor's is refused as not a reviewer. A second reviewer publishes. Participant pages on hosted `web` then show "…depending on these conditions: …". The support title stays private, and the local demo's catalog reads the same row |
| Facility scope, existing workflow | HTTP (local approved workstation) and service | The administrator invites a Saguaro supervisor, who invites a Saguaro COIII. The COIII gets the Saguaro queue (200, no Mesquite), Mesquite is 403, and `destinations` lists Saguaro only |
| Hosted DOC and web entrances | HTTP (hosted apps in-process) and database | The COIII's valid session, under both cookie names, gets 403 with no `Set-Cookie` on both surfaces for `/staff`, the queue, coverage, `/professional`, sign-in, `/professional/access/manage`, `/demo-staff` and `/provider`. A POST of the COIII's correct password also gets 403, and the challenge and session counts are unchanged. The DOC entry page is 200 and labeled. Presented directly to the hosted staff service, the COIII's workstation session is refused and deleted (fails closed) |
| Enrollment composition | Service and database | Database choices equal the fixture choices. A public provider request through hosted enrollment is revoked with no token hash when delivery refuses. The designated local administrator's password-only session authorizes nothing, and no case is created. The hosted sign-in flags are all false |
| Composition rules and imports | Unit and source scan | Non-hosted config and a missing client are refused. The standard set has no workspaces or enrollment, and the exception needs a key. A transitive import scan from `src/hosted/services.js` and `checks.js` finds only `src/` modules, with no PGlite, `pg`, seed, demo store, demo catalog or demo-staff module. `src/server.js` statically imports none of them |
| Mutation checks (temporary, reverted, verified by `diff`) | Test sensitivity | Passing the DOC exception into the hosted composition, with the guard disabled, failed 3 of 6. Letting hosted `web` mount `/professional` failed the entrance test |

**Commands actually run (December 8).**

| Command | Shell | Engine | Result |
| --- | --- | --- | --- |
| `node --test test/hosted-services.test.js` | Git Bash | PGlite | **6/6** |
| `node --test test/server-entry.test.js test/hosted-profile.test.js test/staff-workspaces.test.js test/professional-enrollment.test.js` | Git Bash | PGlite / none | 53/53 |
| `npm run check` | PowerShell | PGlite | syntax 173/173; schema valid; **1363/1363 pass**, 0 fail/skip |
| `npm run check` | Git Bash | PGlite | 1361/1363. The 2 failures are `test/config.test.js` path cases, where the expected path differs only in drive-letter case (`C:` vs `c:`) because of how Git Bash reports the working directory. `src/config.js` is unchanged, and the same tests pass from PowerShell |
| `node --test --test-concurrency=1 "test/browser/*.test.js"` | PowerShell | PGlite | **129/129**. Includes the suites that spawn the real `scripts/professional-demo.js`, now built through the shared builder |
| `git diff --check` | Git Bash | n/a | clean |

**Not performed.**
- Real PostgreSQL: no authorized database is available (D9). `STEADROUTE_TEST_ENGINE=postgresql` and `npm run test:db` were not run.
- A real hosted boot: `src/server.js` was not started in the hosted profile against a database, because the profile needs a PostgreSQL URL and no reachable one exists. The hosted composition is exercised in-process with the same arguments the entry passes. Startup refusal on an unreachable database is still covered by `test/server-entry.test.js`.
- No Railway, Neon or network check.

**Implementation choices for review.**
1. **Built but unmounted.** Hosted builds the professional, enrollment, staff and provider services on both surfaces but mounts none of them, so H3 only needs to mount. The H1 tests already show that supplied services stay unmounted; the new entrance test shows it with the real composed set.
2. **Service-level DOC-only gap.** The hosted sign-in service itself would give a DOC-only account an authenticator challenge. Only the closed `/professional` route prevents that today. H3 must add the refusal before reopening the route (plan §4.2 item 1).
3. **Defaults kept.** The workspace and enrollment defaults to `demoDocAccount` are not removed (plan §4.3 item 7, H3 paths). The builder passes the predicate explicitly instead.
4. **Choices read once.** Hosted enrollment choices are read at startup, so a facility or program added later appears after a restart.
5. **Revoked request.** A hosted public provider request creates, then revokes, an access case, because delivery refuses after issue. This is the existing enrollment failure path.

**Next.** Codex review of H2, then Amber's Git checkpoint. H3 needs the revised D3/D8 approval before it starts.

## H1 Hosted baseline (December 8, reviewed, ready for checkpoint)

**Final Codex review.** All three repair findings below are resolved. Independently reran 122 focused tests across configuration, startup, health, both hosted entries, rate limits, Prisma configuration, the PostgreSQL target guard and existing sign-in and activation flows. All passed with zero skips. Real PostgreSQL, successful hosted startup and Railway proxy behavior still await rehearsal. Amber runs the Git checkpoint.

**Initial Codex review (resolved below).** Independently reran 95 baseline/configuration/entry tests and 24 participant and professional access regressions locally. All 119 passed with zero skips. Three hosted boundaries need repair: require the separate surface-specific secrets from plan §§4–6 at configuration time, keep DOC-only staff out of the web professional MFA flow, and default network rate limits to the socket until the proxy supplying the client address can be trusted. Existing tests accept the current behavior in those cases. Real PostgreSQL, Railway edge behavior and a successful hosted boot remain unverified.

**Repair status (Claude, December 8): all three findings repaired, unstaged, awaiting Codex re-review.** Real PostgreSQL, the Railway edge and a successful hosted boot remain unverified. No hosted connection, provisioning or deployment happened. `.env` and `outputs/` were not touched.
1. **Surface secrets.** `src/config.js` now requires `HOSTED_DEMO_PRESENTER_KEY` on `web` and `HOSTED_DEMO_WORKSTATION_SECRET` on `doc`.
   - Each service refuses the other surface's variable, even empty, so a service holds only its own secret. Both are refused outside the hosted profile.
   - Rules: 32–512 visible ASCII characters with no spaces, at least 12 different characters, and different from `PROFESSIONAL_MFA_KEY` and `DATABASE_URL`.
   - Messages name the variable and rule, never the value. The validated secret is stored non-enumerable (`config.surfaceSecret`) for H3/H5 and never serialized.
   - Placeholders are in `.env.example` and the README table.
2. **No hosted professional MFA flow.** In the hosted profile, `src/app.js` does not mount `/professional`, and `src/server.js` does not build the professional sign-in service. Every `/professional` path on `web` is closed by the existing closed-areas router (403), before any sign-in, challenge or session function runs, and sets no cookie. Standard production and the local demonstrations still mount it, under the same conditions as before.
3. **Socket address only.** `src/client-ip.js` returns the socket address in every profile. `X-Real-IP`, `X-Forwarded-For` and `Forwarded` are never read, `trust proxy` stays off, and config no longer has a forwarding-header setting. Behind a hosting proxy every visitor shares one network allowance. That is the accepted cost until a trusted ingress is established and verified (README).

| Repair check (PowerShell, December 8) | Engine | Result |
| --- | --- | --- |
| `node --test test/config.test.js` | none | 30/30. New: each surface's secret missing or empty; the other surface's secret refused; short, over-long, spaced, tab, non-ASCII, repetitive and MFA-key-reuse values refused without printing them; secrets refused without the profile; the secret is not serialized |
| `node --test test/client-ip.test.js` | none (in-memory stores) | 4/4. Socket address for every header claim; a source scan also forbids reading `x-real-ip` and `headers.forwarded`; on hosted and standard apps, 60 sign-in attempts with a changing `X-Real-IP`, `X-Forwarded-For` or no header exhaust one allowance. The 61st through 65th attempts (new `X-Real-IP`, new `X-Forwarded-For`, `Forwarded`, none, and a repeated header) all get 429 |
| `node --test test/hosted-profile.test.js` | none | 18/18. New: on hosted `web`, GET and POST `/professional`, `/professional/sign-in` (with the DOC-only COIII's correct password), `/sign-in/factor` and `/sign-in/setup` all return 403 with no `Set-Cookie`, and a call recorder on the professional auth service and its store records **zero** calls. A standard-production control shows professional sign-in still served, and that the same recorder captures `auth.start` and store calls on a real attempt |
| `node --test test/server-entry.test.js` | none | 10/10. New: through the real entry, each surface without its own secret, or holding the other's, exits 1 at configuration, before any database guard, without printing the value |
| `npm run check` | PGlite | syntax 170/170; schema valid; **1357/1357 pass**, 0 fail/skip |
| `git diff --check` | n/a | clean |

Not rerun for the repair: the browser suite (its standard pages are unchanged by these three edits) and the scratch banner check.

**Outcome.** One image can now start as either hosted entry of the fictional demonstration ([plan §§2, 6–8](RAILWAY_DEMO_PLAN.md#7-bounded-implementation-steps)). Each entry has a validated profile and its own secret, plus startup guards, labeling and safe health detail. Standard and local-demo behavior is unchanged. The hosted `web` entry keeps participant sign-in under standard production rules and closes professional sign-in. Every workspace that H2/H3 will authorize stays closed. Nothing was provisioned, contacted, deployed, staged or committed.

**Changes.**
- `src/config.js`:
  - `DEPLOYMENT_PROFILE` is `standard` (the default) or `hosted-fictional-demo`.
  - The hosted profile requires `NODE_ENV=production` (so `__Host-` Secure cookies, HSTS and the existing production refusals stay on), `DATABASE_URL`, the database catalog, `PROFESSIONAL_MFA_KEY` and `HOSTED_DEMO_SURFACE` (`web` or `doc`).
  - It refuses every `DEMO_*` variable by name, even an empty one. It requires `sslmode=verify-full`; only a loopback database with no `host` or `hostaddr` override may omit it.
  - `HOSTED_DEMO_SURFACE` without the hosted profile is refused, so a misconfigured service cannot run the standard site at the DOC address.
  - Error messages name variables, never values.
- `src/hosted/checks.js` holds the database guards, reporting statuses and counts only:
  - **Migrations current:** every checked-in migration finished and not rolled back, and no failed or running one. Newer applied migrations are allowed, so an application rollback can start (plan §9).
  - **Fictional data:** no agency, facility, account, organization or location unmarked. This is the seed's rule; `prisma/seed.js` is unchanged.
- `src/server.js`: in the hosted profile, startup runs both guards before listening and exits 1 on any problem, including a database it cannot reach. It passes the same checks to `/health`.
- `src/routes/health.js`: in the hosted profile, adds `schema` and `fictionalData`. It returns 200 only when database, schema and fictional data all pass. If the database is unavailable, the hosted checks are skipped with a fixed reason. The standard response is unchanged.
- `src/app.js`:
  - **Surface selection:** the surface comes only from configuration. A hosted app refuses to build without its health checks.
  - **`doc`:** serves only `/health`, `/assets`, `/robots.txt` and a labeled entry page (`views/hosted/doc-entry.ejs`). Public research returns 404. Participant, professional and every workspace route return 403 even when services are supplied.
  - **`web`:** serves public research and participant routes. Professional sign-in and the enrollment, facility and provider workspaces stay closed (repair 2).
  - **Indexing:** both surfaces send `X-Robots-Tag: noindex` on every response and serve a disallow-all `/robots.txt`.
- `views/partials/top.ejs`, `public/css/main.css`: a fictional-demonstration banner on every hosted page, error pages included, with the plan's DOC wording on `doc`. The "Find housing" link is hidden on `doc`.
- `src/client-ip.js`: one helper now supplies the address for all network rate limits (participant sign-in and code redemption, professional sign-in, enrollment). It replaces `req.ip` in three routers. It returns the socket address, which is what `req.ip` returned, since `trust proxy` was never set. No forwarding header is read in any profile (repair 3).
- `prisma.config.js`: Prisma commands use `MIGRATION_DATABASE_URL` when it is set in the process environment; the application never reads it. It is refused in `.env`, so the documented local command `DATABASE_URL=<test url> npx prisma migrate deploy` cannot be redirected by a value in that file.
- `test/postgresql-harness.js` also refuses a `TEST_DATABASE_URL` that resolves to the `MIGRATION_DATABASE_URL` database.
- Dependency: `prisma` 7.10.1 moved from `devDependencies` to `dependencies` (approved D10).
  - The lockfile change is only that move: 131 entries lose `devOptional`, with no version, integrity or entry-count change (228 before and after), done with `npm install --package-lock-only --offline`.
  - `npm ls prisma --omit=dev` shows `prisma@7.10.1` in the production tree.
  - Trade-off: the production install now includes the Prisma CLI's own dependencies.
- Docs: `.env.example` uses `verify-full` examples and has a separate, commented hosted-only section. The README gains a "Hosted fictional demonstration profile" section, plus updated health, commands, layout and dependency entries.

**Implementation choices for review.**
1. Enforcing `sslmode=verify-full` in the hosted profile (plan §6) goes beyond "examples". The loopback exception is for the H7 local rehearsal.
2. Refusing `MIGRATION_DATABASE_URL` in `.env` protects local commands.
3. Startup fails closed on an unreachable database and relies on the host's restart policy. There is no retry loop.
4. *Superseded by repair 1:* the presenter key and workstation secret are now required and validated, though their features (H5, H3) are not built yet.
5. Migration checksums are not compared.
6. *Superseded by repair 2:* hosted `web` no longer offers professional sign-in. H2/H3 must reopen it with role-aware access, refusing DOC-only accounts before any MFA challenge (plan §4.2 item 1).
7. *Repair 3:* the shared network allowance behind the proxy means one heavy client can delay others' sign-ins during the demonstration. Per-account limits are unaffected.

**Commands actually run for the original H1 (PowerShell, December 8; superseded where the repair table above differs).**

| Command | Engine | Result |
| --- | --- | --- |
| `node --test test/config.test.js` | none | 27/27 (10 new hosted cases) |
| `node --test test/client-ip.test.js` | none (in-memory stores) | 7/7: header table, a source scan for `req.ip`/`trust proxy`/`X-Forwarded-For`, and real 60-per-15-minute participant sign-in limits on hosted and standard apps |
| `node --test test/hosted-profile.test.js` | none | 16/16: both surfaces, the closed matrix with services supplied, spoofed `Host`/`X-Forwarded-*`/surface and role headers and cookies, banner, robots, noindex, cookie flags, health, standard profile unchanged |
| `node --test test/hosted-checks.test.js` | PGlite | 7/7: migration history (missing, failed, rolled back, newer), seed passes, unmarked rows refused with counts only, timeouts, no secrets logged |
| `node --test test/server-entry.test.js` | none | 9/9: hosted refusals through the real entry; on both surfaces an unreachable `.invalid` database stops startup without listening or printing the URL |
| `node --test test/prisma-config.test.js test/postgresql-harness.test.js` | none | 13/13: CLI in the production tree; Prisma URL precedence; `.env` refusal; migration-database refusal in the harness |
| `npm run check` | PGlite | syntax 170/170; schema valid; **1354/1354 pass**, 0 fail/skip |
| `npm run test:browser` (default parallel run) | PGlite | 124/129. 5 failed: four local demo servers didn't report startup within 20 s, and one timing-based session-expiry case. All 5 passed when rerun alone or in sequence |
| `node --test --test-concurrency=1 "test/browser/*.test.js"` | PGlite | **129/129** |
| `npm ls prisma --omit=dev`; `git diff --check` | n/a | `prisma@7.10.1` present; clean |

**Manual check (scratch script outside the repository, Chrome).** Hosted `web` and `doc` pages at 320, 390 and 1280 px: no horizontal overflow, the banner is first on every page, and the first Tab reaches the skip link. Banner text is #1d2329 on #fff4d6.

**Not verified (unchanged from H0 or new).**
- **Railway's edge:** whether it sets or replaces `X-Real-IP`, and how often the shared network allowance is reached in practice. No forwarding header is trusted until this is verified and separately decided.
- **No successful hosted boot has run:** the guards' passing path ran only in-process on PGlite. The real entry was exercised only for its refusals, because no database was available.
- **Not yet checked:** Railpack's install with `prisma` in `dependencies`; the pre-deploy step with `MIGRATION_DATABASE_URL` against Neon; Neon cold-start time against the 10 s startup and 3 s health timeouts.
- **Still pending:** every real PostgreSQL check from H0.

**Next.** Codex re-review of the three H1 repairs, then Amber's Git checkpoint. H2 (hosted composition root) has not been started.

## H0 PostgreSQL test harness (December 8, reviewed, committed as `768672e`)

**Final Codex review.** Both repair findings are resolved. Independently ran the target-guard and pinned-revision upgrade tests alongside the three PostgreSQL-only race and upgrade files with the test URL unset. Ten passed (nine offline guard cases and one PGlite workflow upgrade), zero failed, and twenty PostgreSQL cases explicitly skipped. The real-server rehearsal remains pending. Amber runs the Git checkpoint.

**Initial Codex review (resolved below).** The test-target guard compares raw URL paths. With two fictional URLs, pg resolved the same database name while the guard accepted them as different. Also add the plan §8 item 8 rehearsal that starts with records created through the previous application's workflows. Keep the staged SQL cases for historical backfills. Independently ran the harness, staff, provider, race and upgrade test files with the test URL unset and the fixture engine set to PGlite. Result: 32 passed, 19 PostgreSQL cases skipped, zero failures. Separately applied both SQL fixture stages and all migrations on PGlite. Real PostgreSQL remains unverified. No hosted account was accessed.

**Repair status (Claude, December 8): both findings repaired, unstaged, awaiting Codex re-review.** Real PostgreSQL is still unrun.
1. **Target guard.** `test/postgresql-harness.js` now resolves both URLs with the installed driver's own `pg/lib/connection-parameters` (pg 8.23.1 / pg-connection-string 2.14.1). That covers percent-decoding, the `host`, `port` and `user` query overrides, this process's `PG*` variables, and the defaults (localhost, 5432, the user's name as the database). It then compares server, port and exact database name. Every spelling of this computer (localhost, 127.x, `::1`, `0.0.0.0`, a Unix socket) counts as one server; DNS aliases are not resolved. The test target is refused before any connection, both when `TEST_DATABASE_URL` is read and again inside `createPostgresqlDatabase` for direct callers. Errors never contain credentials, hosts or database names. The scheme check no longer uses the WHATWG `URL` parser, which rejects forms pg accepts (an empty host). Offline regressions in `test/postgresql-harness.test.js` (now 9 cases, all hosts in `.invalid`): encoded names (`stead%72oute`, fully encoded, `%20`), exact-case names, host and port overrides in both directions, `PG*` fallbacks, the database defaulting to the user, loopback spellings, an unreadable `DATABASE_URL`, and a direct factory call refused before connecting.
2. **Item 8 from a prior revision's workflows.** `test/prior-revision.js` writes pinned commit `abc148d4d26b8e419f910f342789b06d5599429f` ("Add reviewed publication of provider listing changes") to a new temporary directory. It uses read-only `git ls-tree` and `git cat-file --batch`, links this repository's `node_modules` (same dependency versions), and runs that revision's own `prisma generate` into the checkout (`CHECKPOINT_DISABLE=1`, no database URL). Cleanup unlinks the link before removing the directory; the run left no checkout behind and `node_modules` intact. The earlier revision's migrations, seed, services, routes, MFA and test helpers then create fictional records:
   - eight fictional professionals enrolled (two designated reviewers, a provider manager, two listing editors, intake staff, a supervisor and an officer), the provider and reviewer accounts with MFA;
   - a supervisor delegation and a capability change;
   - a Canyon Path change published through review;
   - a second change returned and resubmitted, left `PENDING`.

   The rehearsal asserts that the earlier migration files are byte-identical (line endings aside) to the start of today's list. It applies the four later migrations, then requires every earlier row's earlier column values to be unchanged and every constraint validated. The current services then reopen the same records:
   - the editor, reviewer and officer sign in again with their earlier passwords and authenticator secrets;
   - the earlier pending submission is withdrawn through the current lifecycle workflow;
   - the current review page shows the earlier reviewer's reason;
   - the draft is edited, submitted and published through current review, and the current database catalog serves the new amount;
   - the officer's earlier delegation authorizes a capability change at the earlier record's next revision, with a stale revision refused.

   Assertions prove which revision ran each step: the pinned helpers have no `withdraw`, the pinned client has no lifecycle model, and the snapshot holds the workflow rows. The wiring that hands each revision's services a database client is supplied by the rehearsal; it is unchanged between `abc148d` and HEAD. Entry points: `test/prior-revision-upgrade.test.js` (PGlite, part of `npm test`) and `test/db/prior-revision-upgrade.test.js` (disposable PostgreSQL; explicit skip without a target). A clone without the pinned commit, or without Git, reports an explicit skip. The staged-SQL historical backfill cases in `test/db/migration-upgrade.test.js` are retained unchanged.

| Repair check (PowerShell, December 8) | Engine | Result |
| --- | --- | --- |
| `node --test test/postgresql-harness.test.js` | none (offline) | 9/9 |
| `node --test test/prior-revision-upgrade.test.js` | PGlite | 1/1 (about 8 s alone); no checkout left in the temporary directory |
| `npm run check` | PGlite | 164/164 syntax; schema valid; **1306/1306 pass**, 0 fail/skip |
| `node --test test/browser/professional-enrollment.test.js` | PGlite | 1/1 |
| `npm run test:db` with the placeholder `.env` | none | 80 tests, **80 skipped** (placeholder reason), 0 fail; no pg SSL warning |
| `node --test test/db/prior-revision-upgrade.test.js` with no `TEST_DATABASE_URL` | none | 1 skipped ("not set") |
| `npm run test:postgresql` | none | refuses, exit 1 |
| `git diff --check` | n/a | clean |

**Still unrun on real PostgreSQL:** the prior-revision rehearsal (`test/db/prior-revision-upgrade.test.js`), the 10 race cases, the 9 staged-SQL upgrade cases (including the Prisma drift check), the 10 fixture suites under `STEADROUTE_TEST_ENGINE=postgresql` and the 4 older `test/db` files. The rerun command below now includes the prior-revision rehearsal.

**Outcome.** The enrollment, staff and provider fixtures can now run on a disposable real PostgreSQL database; PGlite stays the default. The independent-connection race checks and the populated upgrade rehearsal from [plan §8](RAILWAY_DEMO_PLAN.md#8-acceptance-checks) items 7 and 8 are written. **None of the PostgreSQL checks has run:** no authorized, disposable PostgreSQL database exists on this computer (the `.env` test URL is still the `.env.example` placeholder, and the local PostgreSQL 18.6 install is incomplete, G15). No service was provisioned, no hosted database contacted, nothing deployed, staged or committed.

**Changes.**
- `scripts/lib/professional-demo.js`: `createEnrollmentDemo` takes an injected `database` factory (default `createPgliteDatabase`, the old behavior). All services in one demo share one MFA key, recovery operator and rule set. `connect()` builds the same services on a second, independent Prisma client. Its optional `wrap` hook lets a test time that client's transactions without changing any service. `scripts/lib/migrations.js` applies the checked-in migration files in order; the demo, the harness and the rehearsal use the same files.
- `test/postgresql-harness.js`: reads only `TEST_DATABASE_URL`. It treats the `.env.example` placeholder as absent and **refuses a target that names the `DATABASE_URL` database; it never falls back to it**. Each factory call creates a uniquely named `steadroute_test_*` schema, sets `search_path` on every pooled connection (pg-pool's awaited `onConnect`), passes the schema to `@prisma/adapter-pg`, and drops only that schema on close. Each Prisma client has its own pool. `STEADROUTE_TEST_ENGINE=postgresql` switches the shared fixture; choosing PostgreSQL without a usable test database is an error, not a silent PGlite run.
- `test/enrollment-fixture.js`: `setup(t, { database })` and `web(t, { database, independent })`. `w.independent` exposes a second approved-workstation listener and second service set (`auth`, `access`, `staff`, `provider`, `db`) on the independent connection, accepted by every existing helper that takes `w`.
- `test/db/races.test.js` (10 cases, item 7): three draft saves at one revision; withdrawal against publication; two reviewers publishing; publication against a change request; single-use enrollment redemption; TOTP step reuse and recovery-code reuse; `consumeAttempt` at its limit (12 calls over two pools, limit 8); capability changes from same, stale and missing-record revisions. Each case checks the one winner, the preserved records and that the loser wrote nothing. **Serializable exhaustion** (enrollment approval and staff capability change): each attempt takes its snapshot, then a conflicting write commits over the other connection. Every attempt meets a real 40001 (Prisma `P2034`). The test asserts exactly three attempts, the documented "The request changed. Check its current status." message, no partial write, and success once nothing interferes.
- `test/db/migration-upgrade.test.js` with `test/db/upgrade-fixtures.js` (9 cases, item 8): migrations are applied in stages with fictional rows inserted at the schema of each stage. Before `20261206120000`: capability history with 3, 2 (same-time tie), 1 and 0 changes, assignment change history and seeded wait periods. Before `20261212120000`: a returned and resubmitted draft with a whole-listing digest, review checks and a reentry fact. The rehearsal then checks the backfill numbering and before-values; that every earlier column value is unchanged; that every constraint is validated; that the catalog shape (columns, constraints, indexes, triggers, functions, enums) equals a schema built from empty; and `prisma migrate diff --exit-code --from-config-datasource --to-schema prisma/schema.prisma` through a temporary config whose URL comes from a child-only variable, with `DATABASE_URL` removed. It also exercises the current staff service at backfilled revision 3 (with a stale revision refused), the withdrawal of a pre-upgrade pending submission under the new guard, and the seed fixtures plus `buildSeedReport` over the upgraded data (rehearsal rows only as counts, never displayed). A separate case shows that a no-op history row makes `20261206120000` fail as a whole, leaving no partial column. **Assumption:** the staged rows are SQL for each stage's schema, not data produced by the older commits' application code.
- `test/postgresql-harness.test.js` (5 cases, PGlite suite): target and engine rules, with no connection made.
- Existing `test/db` files use the shared target check, so the placeholder now skips with a reason; their own logic is unchanged. `scripts/test-postgresql.js` / `npm run test:postgresql` runs every fixture-based suite with the PostgreSQL engine plus `test/db`, and refuses without a test database.
- Dependency: `pg` 8.23.1 declared exactly in `devDependencies` (one line in `package.json` and one in `package-lock.json`). It is the driver the approved `@prisma/adapter-pg` already installed; the harness needs it directly for multi-statement migration scripts, `CREATE`/`DROP SCHEMA` and its pools. Nothing new was downloaded.
- README commands and the `.env.example` comment describe the disposable schemas and the refusal.

**Commands actually run (PowerShell, December 8).**

| Command | Engine | Result |
| --- | --- | --- |
| `npm run check` (syntax, `prisma validate`, `npm test`) | PGlite | 159/159 files; schema valid; **1301/1301 pass**, 0 fail/skip (previous 1296 plus the 5 harness cases) |
| `node --test test/browser/professional-enrollment.test.js` (launches `demo:professionals`) | PGlite | 1/1 |
| `npm run test:db` with the placeholder `.env` | none | 79 tests, **79 skipped** with "TEST_DATABASE_URL is still the .env.example placeholder", 0 fail |
| `node --test test/db/races.test.js test/db/migration-upgrade.test.js` with no `TEST_DATABASE_URL` | none | every case skipped with "TEST_DATABASE_URL is not set" |
| `STEADROUTE_TEST_ENGINE=postgresql node --test test/staff-workspaces.test.js` with no test database | none | fails with "needs a disposable test database" (intended: no silent fallback) |
| `npm run test:postgresql` | none | refuses, exit 1 |
| `git diff --check` | n/a | clean |

**Scratch plumbing checks, outside the repository (not PostgreSQL evidence).** The harness was run against a `pglite-socket` 0.1.3 stand-in (PGlite multiplexed over one session). The stand-in ignores the startup `options` parameter, which is why `search_path` is set per connection. With that setting: one schema with 40 tables, a demo onboarding flow, a second client reading the same rows, and the schema dropped on close. The staged fixture SQL on in-process PGlite gave the expected backfill numbering (including the tie), a valid pre-upgrade withdrawal, and an atomic failure for the no-op row. Races, Serializable behavior and pooling cannot be tested on the stand-in.

**Not verified (outstanding).** Every real-PostgreSQL result: the 10 race cases, the 9 upgrade cases (including the Prisma drift check, the first ever against a real database), the 10 fixture-based suites under `STEADROUTE_TEST_ENGINE=postgresql`, and the 4 older `test/db` files. Also unverified: Neon (pooled or direct), and per-case migration time and Prisma's default 5-second interactive-transaction timeout under real contention. The race cases assert invariants that hold whichever request wins; they cannot prove that a given run interleaved.

**Rerun once an authorized, disposable PostgreSQL test database exists** (put the URL in the untracked `.env` as `TEST_DATABASE_URL`, never `DATABASE_URL`'s database):
1. Only for the four older `test/db` files, migrate that database's `public` schema: `$env:DATABASE_URL = '<test url>'; npx prisma migrate deploy; Remove-Item Env:DATABASE_URL` (PowerShell).
2. `npm run test:postgresql` (all H0 PostgreSQL checks), or `npm run test:postgresql -- test/db/races.test.js test/db/migration-upgrade.test.js test/db/prior-revision-upgrade.test.js` for items 7 and 8 only.
3. Leftover schemas from an interrupted run are named `steadroute_test_*` and can be dropped in that test database only.

**Next.** Codex re-review of the two H0 repairs; Amber's Git checkpoint; then run the rerun command when a test database is authorized. H1 (hosted baseline) has not been started.

## Railway fictional demo preparation (planning, December 8)

**Demo walkthrough recheck.** Six focused local tests passed for staff-assisted access, facility queue scope and outside denial, private saved programs, and reviewed publication reaching search, profiles and comparison. The database-backed publication case used PGlite. The plan now uses pending Saguaro Participant C for activation, the actual facility sign-in link, and Canyon Path's visitor-wait change from 7 to 12 days. It also calls for denying DOC-only sign-in on the main site before MFA setup. Rehearsal of both hosted entries against the same real database is still outstanding.

**Codex document review December 8: use the revised recommendations at the top of RAILWAY_DEMO_PLAN.md before owner approval.** Confirmed the runtime-wiring gap by reading the entry point and route gates. Recommended making the presenter-controlled DOC workstation grant mandatory: a second public domain alone cannot restrict workstation access. Proposed keeping hosted administrator MFA (desktop codes permitted), the protected simulated mailbox, and using controlled fictional fixture resets rather than advancing live confirmation dates. Corrected the plan's expiry error: all four published fixtures expire January 18, 2027 at 17:00 UTC; Desert Crossing's older review date does not drive freshness. Infrastructure spending/provisioning and actual deployment stay separately authorized; D10 is routine engineering, and the added mandatory Opus-review gate was removed. Independently verified current primary Railway/Neon docs and `git diff --check`; Claude's reported preflight tests were not rerun. No app code changed, nothing staged, `outputs/` untouched. These are recommendations, not recorded owner approvals.

**Current decision.** Amber approved the corrected [deployment plan](RAILWAY_DEMO_PLAN.md). The next task is H0, the PostgreSQL test harness. Provisioning, spending and deployment remain on hold.

**Findings that change the work (evidence in the plan §3):**
- There is **no runtime serving all three workspaces on a real database.** `src/server.js` never wires enrollment, staff or provider services; they exist only in the local `npm run demo:professionals` (PGlite, loopback), which has no participant sign-in. In production, participant accounts cannot be activated (the staff console is tied to the in-memory demo store) and no credential can be created for any seeded account.
- **Recommended design:** two services from one image (`web` public surface; `doc` simulated approved-workstation surface chosen by server configuration), one fictional Neon database (`golden` and `live` branches), a `hosted-fictional-demo` profile with a fictional-only startup guard, a database outbox with a presenter console, labeled fictional banner, and a controlled initialization command. Provider, reviewer and administrator keep MFA; DOC staff sign in by individual password on `doc` only. The exact changes to the local-only exceptions are listed (plan §4.3) and **not made**.
- Other gaps: no `trust proxy`/client-IP handling (rate limits would share the edge IP; Railway documents `X-Real-IP`, not `X-Forwarded-For`); all four published database fixtures reach day 60 on Jan 18, 2027 at 17:00 UTC; `.env.example`'s `sslmode=require` triggers a driver security warning; `prisma` is a devDependency used by `postinstall` and pre-deploy; Railway's Config as Code is deprecated (files unread after 2027-01-01).

**Checks run this task (new; PowerShell/Git Bash):** `check:syntax` 154/154; `prisma validate` valid (Prisma 7.10.1 loads `prisma.config.js`); `node --test` on `config`, `server-entry`, `app`, `doc-workstation` and `private-storage-path` 48/48, 0 failed or skipped; a clean-environment **production boot smoke** (`/health` 503 with an unreachable database, HSTS and CSP on every response, every closed area 403); a `loadConfig` production matrix (defaults `0.0.0.0`/database; refuses missing `DATABASE_URL`, the demo catalog and every `DEMO_*` variable); driver SSL-mode parsing; source scans for pooler-sensitive SQL (none) and proxy/host assumptions; a static scan of the 23 migrations (one populated-data backfill, `20261206120000`). **Previously reported, not rerun:** `npm run check` 1296/1296 and the 717/717 and 20/20 Codex runs. The plan's §11 lists all of it.

**Not verified:** every real-PostgreSQL check. The local `.env` holds only the `.env.example` placeholder database URLs, and the local PostgreSQL 18.6 install is incomplete (`postgres.bki` missing), so no database was available. Unrun: migrations from empty or populated on real PostgreSQL/Neon, seed, `test:db`, two-connection races, Serializable retries, pooled-connection behavior, Railpack install/prune behavior, Railway client-IP headers, Neon cold-start timing, the full browser suite. Documentation facts about Railway, Neon and Prisma came from research subagents summarizing the official pages and should be confirmed at deployment.

**Next.** After Amber approves the design, start with H0 (real-PostgreSQL test harness) and H1 (hosted baseline) as bounded tasks. Any use of a hosted database, provisioning, spending, or rollout requires separate authorization.

## Provider waiting-period proposals

**Codex review December 8: ready for Amber's fictional-demo checkpoint; no blocking findings.** Independently passed waiting-proposals, database-catalog, migration-constraints, catalog-waits and wait-filter-routes tests together (717/717); publication-review, waiting-proposals and wait-filters browser files sequentially (20/20); syntax 154/154, Prisma validation and `git diff --check`. Zero failed or skipped. Verified proposal/reviewer boundaries, all wait states and integer limits, preserved non-timing notes, evidence retirement/rollback, snapshots and database-backed search/profile/comparison changes only at publication. Core wait/submission/draft/router hashes stayed unchanged during review. No implementation files edited; nothing staged; unrelated `outputs/` untouched. Real PostgreSQL contention, populated-database upgrade and the full browser suite remain unverified.

**Railway preparation requested December 8.** First hosted target: Amber selected the all-workspace fictional demo (see [the plan](RAILWAY_DEMO_PLAN.md)). Existing `npm start` has production host/PORT handling and `/health`, but staff/provider/enrollment services are wired only into the local fictional demo and blocked in production; do not expose that entry point or weaken its workstation boundary to host it. Next bounded deployment-preparation work should verify migrations/upgrades and concurrency on authorized real PostgreSQL (Neon is the approved hosted direction), define hosted-demo authentication/data initialization if needed, and test build/start, HTTPS/cookies, health and migration configuration. Railway's Express guide and pre-deploy documentation were checked; migrations can run before rollout, in a separate container without mounted volumes. No service, database, account, deployment, charge, secret change or external message was created. Complete capstone scope remains unchanged.

Implemented on `codex/provider-waiting-policy` (base `e848619`, reviewed reentry acceptance editing, committed), **unstaged, awaiting Codex review**; the only other untracked path is `outputs/`, unrelated and untouched. Choices and assumptions for owner review: [DECISIONS.md](DECISIONS.md#provider-waiting-period-proposals---december-14-2026). Runs only in the fictional enrollment demo (`npm run demo:professionals`), behind the existing approved-workstation gate. Dates: this file's updates use the real session date; the migration and the decision entry carry the December 14 ordering label that follows the reentry slice.

- **What works.** A currently authorized listing editor for the program and location can **propose** each of four waiting periods (work start, personal outings, visitors, phone use) inside the existing draft: a confirmed number of days (0 to 2,147,483,647; 0 is an immediate start only), depends on conditions, a waiting period with no set end (both need a one-line note of up to 300 characters), Not yet confirmed (stores nothing else; never zero), or keep the last confirmed value. A stated value needs attributable support under the existing evidence rules, judged again at submission and at publication. Nothing is read from wording.
- **Proposed versus confirmed.** New append-only `listing_wait_proposals` (one current row per draft and activity) has no reviewer columns, so saving assigns no reviewer and changes nothing published. The confirmed value stays in `listing_wait_periods`, which now also records the confirming reviewer, the decision time and the support (empty for seeded values). Publication writes it from the proposal in the same transaction, and the submission guard refuses PUBLISHED unless the row equals the proposal, support included, with the deciding reviewer and time. The proposer cannot decide the submission.
- **Wording, non-timing restrictions and evidence.** The reviewed public timing statement (`listing_facts` EMPLOYMENT, PERSONAL_OUTINGS, VISITORS, PHONE_USE) is rewritten from fixed wording only when the meaning (state, days or note) changes. A confirmed value's note (for example overnight-shift approval) is carried into the form and kept after the new timing; clearing it is allowed and both pages say what that removes. Copied source evidence for a superseded meaning is withdrawn from the new version only (service, same transaction), and a proposal's private support never becomes public.
- **Exact version and lifecycle.** The proposals are in the revision compare-and-set, the changed-fields list (`waitWorkStart`, `waitPersonalOutings`, `waitVisitors`, `waitPhoneUse`), stale-form protection and the snapshot digest (value, note, support, proposer). Replacing or clearing a proposal, withdrawal from review, a returned submission and a discard keep it as history; a new draft never copies it. Drafting and submission never change participants' search, profile, comparison, freshness or participation.
- **Reentry restrictions unchanged.** `evaluateMinimums`, `proposalBlock` and the guard's reentry rule were not edited. A wait change still cannot publish while reentry acceptance is unknown, missing or negative.
- **Migration** `20261214120000_listing_wait_proposals` (additive, PGlite only): reviewer and support columns with CHECKs, the proposals table with its CHECKs, one current proposal per activity, a guard trigger, `changed_fields` allowing the four wait groups, and the fifth replacement of `listing_submissions_guard`. Tables now 40.

**Verification (PowerShell, actually run).** `npm.cmd run check`: syntax 154/154, Prisma schema valid, `npm test` (the `test/*.test.js` files, which do not include `test/browser`) 1296/1296 with 0 failed, cancelled or skipped, about 284 s. Run singly: `test/provider-wait-proposals.test.js` 52/52 (rerun after the last test edit, about 227 s); `test/provider-wait-catalog.test.js` 5/5, against the database-backed public catalog (publication changes search matching, profile statements and comparison; drafting and submission do not; 9, 10 and 11 days at a 10-day maximum; 0 and 2,147,483,647 days; unconfirmed waits included only on request and never as zero); `test/migration-constraints.test.js` 624/624 (40 tables, 129 CHECK constraints). Browser files run singly with `node --test`: `provider-wait-proposals` 3/3 (desktop editor with a 390 px reviewer, 390 px editor, JavaScript off), and for regressions from the added support groups `provider-reentry-proposals` 3/3, `provider-listing-drafts` 1/1, `provider-publication-review` 3/3, `provider-draft-lifecycle` 3/3, `provider-workspaces` 1/1 and `wait-filters` 14/14. The other `test/browser` files were not run for this slice and **`npm run test:browser` was not run as a whole**. `npm.cmd run check:syntax` 154/154 and `git diff --check` clean after the final edit (only line-ending notices, from the repository's autocrlf setting).

**Limitations and PGlite limits.** The engine is PostgreSQL 17.5 compiled to WebAssembly in one process with **one connection**. So: simultaneous saves, decisions and publications are serialized, not contended, and the revision compare-and-set, the partial unique index and the guard triggers were never raced between real sessions; Serializable retries, row locks and lock timeouts are unexercised; a second query inside an interactive Prisma transaction waits on the first (one test hit the 5 s transaction timeout until its reads moved outside), so tests cannot model two overlapping transactions; the migration runs only from an empty database, with no upgrade of a populated one; no real PostgreSQL or Neon behavior, hosting, email, scanning or scheduled job is involved. Not built: other policy groups, intake editing, holds and reinstatement, form authoring, AI drafting and notifications; a published value that later loses eligibility still has no route. Not run: a screen reader, a tablet or a real device.

**Changed paths.** New: `prisma/migrations/20261214120000_listing_wait_proposals/`, `src/provider/listing-waits.js`, `views/provider/wait-fields.ejs`, `views/provider/wait-change.ejs`, `test/provider-wait-proposals.test.js`, `test/provider-wait-catalog.test.js`, `test/browser/provider-wait-proposals.test.js`. Modified: `prisma/schema.prisma`, `src/provider/listing-draft.js`, `listing-drafts.js`, `listing-lifecycle.js`, `listing-snapshot.js`, `listing-submissions.js`, `src/routes/provider.js`, `views/provider/draft.ejs`, `review.ejs`, `listing.ejs`, `test/migration-constraints.test.js` (new cases; table count 39 to 40), `README.md`, `docs/DECISIONS.md`, `docs/BUILD_STATUS.md`. No dependency, secret or `.env` change.

**Try it.** See [the waiting-period walkthrough](../README.md#try-waiting-period-proposals).

## Provider reentry acceptance proposals

Committed as `e848619` on `codex/provider-reentry-policy`, after Codex accepted the repair on December 8 (below). The "unstaged", "hold" and "awaiting Codex re-review" wording in this section describes the state at each review and is superseded; its verification and limitation notes remain accurate for that slice.

**Codex repair review December 8: ready for Amber's fictional-demo checkpoint; the earlier hold below is resolved.** Independently passed reentry-proposals, publication-review and listing-drafts tests (107/107), both affected browser files (6/6), syntax checks (150/150), Prisma validation and `git diff --check`; zero failed or skipped tests. Verified obsolete reentry sources disappear from the new public profile and later drafts, the superseded version and unrelated sources are preserved, support-only changes retain applicable evidence, private proposal support stays private, and failed publication rolls back evidence retirement. Service/submission/test hashes stayed unchanged during review. No implementation files edited, nothing staged, unrelated `outputs/` untouched. The earlier broader test results remain recorded below; migrations, real PostgreSQL contention and the full browser suite were not rerun for this focused repair.

**Codex review: hold the checkpoint for one evidence-integration repair.** Independently ran reentry-proposals, listing-drafts, publication-review, draft-lifecycle and migration-constraints tests together (622/622), plus the four affected provider browser files (10/10); zero failed or skipped. Syntax 150/150, Prisma schema valid, `git diff --check` clean. A disposable-database probe added public `source_evidence` for the base version's `REENTRY_ACCEPTANCE` (“accepts without a referral”), then proposed, submitted and published ACCEPTS_WITH_CONDITIONS (“Referral required”). All three requests returned 200, but the copied obsolete source remained unwithdrawn on the new published version. `publish` withdraws copied evidence only for the five original column groups, excluding reentry. Retire evidence for the superseded reentry meaning in the new version, preserve the base version/history and unrelated sources, and prevent later drafts/public profiles from carrying that obsolete support forward. Add a public-catalog regression and a rollback check; do not expose private proposal support. No implementation files edited, nothing staged, unrelated `outputs/` untouched. Real PostgreSQL contention and the full browser suite remain unverified this round.

**Repair status (Claude, December 13): the evidence-integration finding is repaired; Codex accepted the repair (see the December 8 review above).** `confirmProposal` now calls the new `retireSupersededEvidence` (`listing-reentry.js`) inside the publishing transaction, only when the proposal changes the meaning (acceptance or conditions), the same condition that rewrites the public wording. It withdraws the new version's copied source evidence (no value digest) whose field is `REENTRY_ACCEPTANCE` (the profile's topic key) or `reentryAcceptance` (the editable group's key). Rows are kept with `withdrawn_at` set to the decision time. The superseded version's own rows, unrelated sources and evidence for a change of support alone are untouched. A proposal's support stays private in its own table and is never a source record. A later draft copies only non-withdrawn evidence, so the obsolete source does not carry forward, and the public catalog and profile read only non-withdrawn rows. The reviewer's "withdrawn from the published version" note on a copied reentry source now follows the same condition (it had matched the changed-fields list). New `describe("source evidence for a superseded reentry meaning")` in `test/provider-reentry-proposals.test.js` (4 regressions): (1) public `REENTRY_ACCEPTANCE` evidence "no referral needed" on the base, then an ACCEPTS_WITH_CONDITIONS proposal requiring a referral is published: nothing is retired while drafting, proposing or submitting; after publication the new version's copies (under both field keys) are withdrawn at the decision time and kept, the base version's evidence is identical row for row, the database catalog's profile and the profile page exclude the source and keep an unrelated one and the new wording, the proposal's private support is neither on the page nor a source row, and a later draft does not copy it; (2) a change of support alone keeps the evidence, the reviewer is not told it will be withdrawn, and a later draft copies it; (3) a base with no confirmed value retires its evidence when a supported value is published; (4) a deliberately failing last write (the submission's PUBLISHED update) leaves every evidence row, version, fact, the pending submission, the public state and the public profile exactly as before, then the same action succeeds and retires the source. Cases 1, 3 and 4 failed on the code before the repair (case 2 passed both ways). One mutation (retire even when only the support changes) was caught by case 2; the file was restored. Runs after the repair (PowerShell, files singly): `test/provider-reentry-proposals.test.js` **40/40**, `test/provider-publication-review.test.js` 36/36, `test/provider-listing-drafts.test.js` 31/31, `test/provider-draft-lifecycle.test.js` 23/23, `test/provider-workspaces.test.js` 15/15, `test/migration-constraints.test.js` 496/496; browser (Chrome, one file at a time) `provider-reentry-proposals` 3/3, `provider-publication-review` 3/3, `provider-draft-lifecycle` 3/3, `provider-listing-drafts` 1/1, `provider-workspaces` 1/1; `npm.cmd run check:syntax` 150/150, `npm.cmd run prisma:validate` valid, `git diff --check` clean (line-ending warnings only); no invisible characters in the touched files. **Not rerun after the repair:** the full `npm test` (the 1107/1107 figure below predates it), the combined browser suite, and the other browser files. No schema or migration changed. Limitations specific to the repair: the retirement is made by the service inside the publication transaction and is not enforced by a database trigger, so a path that skips the service could publish without it; only copied evidence under the two field keys above is retired (evidence keyed any other way for this value would not be); the exact-version snapshot still lists the copied source as carried over until publication (its digest is unchanged); PGlite only, so the rollback case shows no real contention.

Implemented on `codex/provider-reentry-policy` (base `23751dc`) and **committed as `e848619`** after the repair above. Choices and assumptions for owner review: [DECISIONS.md](DECISIONS.md#provider-reentry-acceptance-proposals---december-13-2026). Runs only in the fictional enrollment demo (`npm run demo:professionals`), behind the existing approved-workstation gate.

- **What works.** A currently authorized listing editor for the program and location can **propose** the typed reentry acceptance value inside the existing draft: Not yet confirmed (UNKNOWN), accepts, accepts depending on conditions or does not accept, or keep the last confirmed value. A stated value needs attributable support under the existing evidence rules; accepts-with-conditions also needs the conditions (one line, 400 characters). Nothing is inferred from the overview or any wording. The draft shows the last confirmed value and who confirmed it, the proposed value and who proposed it and when, no reviewer, and what participants read now and if confirmed and published. Negative, unknown and lapsed-support proposals are saved with a **Publication is blocked for this proposal** explanation and cannot be submitted (the editor can keep the confirmed value and submit the rest). Only a supported positive value can satisfy the publication minimum.
- **Proposed versus confirmed.** New append-only `listing_reentry_proposals` has no reviewer columns, so saving assigns no reviewer and changes nothing published. The confirmed fact stays in `listing_reentry_facts`; publication writes it from the proposal with the deciding reviewer and decision time in the same transaction, and the submission guard refuses PUBLISHED unless the fact equals the proposal with that reviewer and time. The proposer cannot decide the submission (reentry value only). The reviewer sees the proposed value, conditions, support and the previous confirmed value (who, when, support), then returns the draft with a reason or publishes it after the six checks; the actual actor and time are recorded at each stage.
- **Wording and history.** The reviewed public wording (`listing_facts` `REENTRY_ACCEPTANCE`) is rewritten at publication only when the meaning (acceptance or conditions) changes, so typed value and public text agree; earlier wording, facts, evidence and decisions stay in the superseded version. When the meaning changes, the new version's copied source evidence for the previous reentry value is withdrawn (kept, not deleted), so it neither appears publicly nor carries into later drafts; a change of support alone withdraws nothing. A replaced, cleared or discarded draft's proposal is withdrawn (kept in history, never copied into a new draft). Proposal support is non-public, judged again at submission and at publication (60 days).
- **Exact version and races.** The proposal is in the revision compare-and-set, the changed-fields list (`reentryAcceptance`), the evidence checks and the snapshot digest. A stale form, a competing save, a withdrawal, a discard or a changed proposal stops with no write; a changed proposal invalidates an earlier whole-listing confirmation. Authority is re-read in the transaction (a manager or intake role alone, a suspended assignment and spoofed fields are refused). Drafting and submission never refresh the confirmation or change participation, and the public catalog reads only the published version.
- **Migration** `20261213120000_listing_reentry_proposals` (additive, PGlite only): the table with CHECKs (conditions, revision, source, support, unknown, url, withdrawn), one current proposal per draft, a guard trigger, `changed_fields` allowing `reentryAcceptance`, and the fourth replacement of `listing_submissions_guard`. Tables now 39.

**Verification (PowerShell), first pass, before the evidence repair (its later runs are in the repair paragraph above).** `npm.cmd run check`, run after the last source change of that pass: syntax **150/150**, `prisma validate` valid, **1107/1107** tests, zero failed, cancelled or skipped (1000 before this slice). Test files run singly: `test/provider-reentry-proposals.test.js` **36/36** (new: rule units; role and scope denial, combined roles, lost authority and spoofed fields; all four states; missing conditions and support; saving and clearing; proposed-versus-reviewed attribution; independent review; stale pages and competing actions; snapshot digest invalidation; locking, withdrawal, discard and new drafts; wording consistency, history and public isolation; aging support; a failing last write rolling back; simultaneous decisions), `test/migration-constraints.test.js` **496/496** (new proposal CHECKs, guard and whitespace cases), `test/provider-draft-lifecycle.test.js` 23/23, `test/provider-listing-drafts.test.js` 31/31, `test/provider-publication-review.test.js` 36/36, `test/provider-workspaces.test.js` 15/15. Browser files run singly (Chrome, keyboard only): new `test/browser/provider-reentry-proposals.test.js` **3/3** (validation, save, submit, and confirmation by a reviewer at 390 px while the editor is at 1280 px; the blocked negative proposal at 390 px, set aside by keyboard; propose, submit and confirm with JavaScript off), `provider-draft-lifecycle` 3/3, `provider-listing-drafts` 1/1, `provider-publication-review` 3/3, `provider-workspaces` 1/1, `professional-auth` 2/2. `git diff --check` clean (line-ending warnings only). I looked at `provider-reentry-form-390.png`, `provider-reentry-change-390.png` and `provider-reentry-review-item-390.png` in `test-results/browser/` (untracked); the other screenshots were not inspected. No mutation experiments were run. The combined `npm run test:browser`, a screen reader, a physical tablet and a volunteer test were not run.

**An existing test was changed.** The draft page now holds a second support group (the reentry proposal's) with the same field labels as a changed field's evidence group, so `test/browser/provider-publication-review.test.js` failed 3/3 on its unscoped `getByLabel("What supports it")` lookups. Its lookups are now scoped to the "Support for: Mandatory…" group and an unused helper was removed; no assertion was weakened. Both groups are named fieldsets, as multiple changed-field groups already were.

**Limitations.** PGlite only (one connection): Serializable retries, lock behavior, the unique-index and trigger races and the revision compare-and-set on real PostgreSQL or Neon are unverified, and the race tests show serialized outcomes, not contention. **Reviewer-confirmed loss of eligibility is not handled:** a published listing whose reentry acceptance later becomes negative or unknown has no route. It needs an unpublish or hold flow with the substantive-hold rules, a way for a reviewer to record the negative value, participant notices for saved programs and in-progress inquiries, and notifications; until then a negative proposal is only a saved, non-publishable proposal. Other policy groups (waiting, household, work, support, transportation, accessibility, financial assistance), reinstatement, form authoring, AI drafting and notifications remain deferred. Support addresses are format-checked, never fetched. The 400-character conditions limit, the proposer-independence rule, non-public support and the withdrawal handling are assumptions for the owner to confirm. `src/provider/listing-draft.js` and `src/provider/listing-review.js` contain literal bidirectional-control characters in one line each, unchanged from HEAD (the new code in `listing-reentry.js` builds its character ranges numerically); they were left alone and could be replaced with escapes in a later cleanup. AGENTS.md's "Current state" paragraph still describes milestone 1 as awaiting a checkpoint; it was not edited.

**Changed paths.** New: `prisma/migrations/20261213120000_listing_reentry_proposals/`, `src/provider/listing-reentry.js`, `views/provider/reentry-change.ejs`, `test/provider-reentry-proposals.test.js`, `test/browser/provider-reentry-proposals.test.js`. Modified: `prisma/schema.prisma`, `src/provider/listing-draft.js`, `listing-drafts.js`, `listing-lifecycle.js`, `listing-review.js`, `listing-snapshot.js`, `listing-submissions.js`, `workspaces.js`, `src/routes/provider.js`, `views/provider/draft.ejs`, `review.ejs`, `test/migration-constraints.test.js`, `test/browser/provider-publication-review.test.js`, `README.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the reentry acceptance walkthrough](../README.md#try-reentry-acceptance-proposals).

## Provider listing draft lifecycle

Committed as `23751dc`. **Codex final review: ready for Amber's fictional-demo checkpoint; no blocking findings.** Independently ran `node --test --test-reporter=spec test/provider-draft-lifecycle.test.js test/provider-listing-drafts.test.js test/provider-publication-review.test.js test/provider-workspaces.test.js test/migration-constraints.test.js` (530/530), the four provider browser files (8/8), `npm.cmd run check:syntax` (147/147), `npm.cmd run prisma:validate` (valid) and `git diff --check` (clean). Zero failed or skipped tests. Verified current scoped editor authority, exact IDs/revisions, withdrawal invalidating stale forms, discard releasing the open slot, history preservation, competing-action rollback and public isolation. Inspected the 390 px discard-validation screenshot. Core lifecycle/submission/workspace/router hashes stayed unchanged during review. PGlite only: real PostgreSQL contention, the full browser suite and target-device/screen-reader testing remain unverified. No implementation files edited, nothing staged, unrelated `outputs/` untouched. Earlier awaiting-review wording below describes Claude's handoff before the commit.

Implemented on `codex/provider-draft-lifecycle` (base `abc148d`) and since committed as `23751dc`. Choices and assumptions for owner review: [DECISIONS.md](DECISIONS.md#provider-listing-draft-lifecycle---december-12-2026). Runs only in the fictional enrollment demo (`npm run demo:professionals`), behind the existing approved-workstation gate.

- **What works.** A currently authorized listing editor for the program can **withdraw** the submission in review (the draft becomes editable again at revision N+1, still the one open draft) or **discard** a draft (closed for good, the open-draft slot released), each from a confirmation page that needs a reason (1–500 characters) and an explicit tick, with a cancel link. The actor, permission group, time, revision, reason and outcome are recorded in the new append-only `listing_lifecycle_events`; the submission's outcome becomes WITHDRAWN and a discarded draft's status DISCARDED, so earlier submissions, checks, decisions and evidence stay in the record. Starting again copies the *currently published* version and carries nothing from the discarded draft (its own evidence is marked withdrawn). The draft page shows the withdrawal banner, the earlier submissions and the discarded drafts (metadata only); the listing page says when a draft was withdrawn.
- **Authority, exact version, races.** Forms bind the exact draft ID, submission ID and revision; session, role, scope and state are re-read inside one Serializable transaction; a manager or intake role alone is refused, spoofed role, actor and program fields are ignored, and a suspended account or inactive organization is refused. Withdrawal makes the old save, submit and reviewer decision forms stop (409, nothing written) and resubmission needs a fresh attestation, evidence check and whole-listing confirmation (the snapshot digest no longer matches). The competing pairs tested (withdraw with publish, withdraw with return for changes, two withdrawals, discard with save, discard with submit, two discards, discard with withdraw) each give one outcome with no partial write, and a deliberately failing last write rolls the whole action back; stale pages get a message naming what happened. Both actions are allowed when the base version moved or lapsed, and never publish, reinstate, refresh the confirmation or change participation or the public listing.
- **Reviewer side.** A withdrawn submission leaves the waiting queue, is listed under "Withdrawn by editors" (not as a decision) and its page shows who, when and why with no proposed content and no decision controls; a reviewer's old form is refused with an explanation. A discarded draft's page shows no content.
- **Migrations** (additive, PGlite only; split in two because a new enum value cannot be used in the transaction that adds it): `20261212120000_listing_lifecycle_statuses` (`ListingStatus.DISCARDED`, `ListingSubmissionOutcome.WITHDRAWN`) and `20261212120100_listing_draft_lifecycle` (the event table with CHECKs and unique indexes for one discard per draft and one withdrawal per submission, guard triggers that refuse a WITHDRAWN or DISCARDED outcome without its matching event, a CHECK that a discarded draft carries no publication, review or confirmation data, and replacement submission-guard and decision CHECKs). Tables now 38. `test/provider-listing-drafts.test.js`'s per-version-table list now excludes the event table (it belongs to its own draft and is never copied); no other existing test was changed except the table count.

**Verification (PowerShell).** `npm.cmd run check` (PowerShell, run after the last code change; only documentation was edited afterwards): syntax **147/147**, `prisma validate` valid, **1000/1000** tests, zero failed, cancelled or skipped (935 before this slice). Focused runs on the final code: `test/provider-draft-lifecycle.test.js` **23/23** (new: withdraw and discard each with exact-version, authorization (manager, intake, designated reviewer and administrator refused; no session, forged, borrowed and wrong-action or wrong-location tokens, another program's location, the outside listener; an assignment suspended, expired, unverified or revoked, a suspended account and an inactive organization after the page was opened), validation, cancel, preserved history and stale-state cases; invalidation of the old save, submit and decision forms and fresh whole-listing confirmation; obsolete and expired base recovery through withdraw, discard, start again and publish; a longer history; seven competing-action races and a rollback case; public isolation through every step on the database catalog), `test/migration-constraints.test.js` (about 42 new lifecycle cases), and with them `test/provider-listing-drafts.test.js`, `test/provider-publication-review.test.js` and `test/provider-workspaces.test.js`: **530/530**, zero skipped. `npm.cmd run check:syntax` **147/147**, `npm.cmd run prisma:validate` valid, `git diff --check` clean (line-ending warnings only). Browser files run singly: new `test/browser/provider-draft-lifecycle.test.js` **3/3** (keyboard only: withdraw at 1280 px with a reviewer at 390 px holding an old decision form, including validation, focus moving from the error links, a reason kept when the tick is missing, cancel, confirm, the refused old decision and the queue and closed pages; discard at 390 px with validation, cancel, confirm and start again, with no overflow and touch targets of at least 44 px; and withdraw, discard and start again with JavaScript off), `test/browser/provider-listing-drafts.test.js` **1/1**, `test/browser/provider-publication-review.test.js` **3/3**, `test/browser/provider-workspaces.test.js` **1/1**. I looked at `provider-discard-validation-390.png`, `provider-review-after-withdrawal-390.png` and (downscaled, so only its structure) `provider-withdrawn-1280.png` in `test-results/browser/` (untracked). No mutation experiments were run for this slice. The combined `npm run test:browser` was not run, and no screen reader, physical tablet or volunteer test was run.

**Limitations.** PGlite only (one connection): Serializable retries, lock behavior and the revision compare-and-set on real PostgreSQL or Neon are unverified, and the race tests show serialized outcomes, not contention. Discarding is final and nothing is rebased (an owner decision to confirm); any current editor of the program may withdraw or discard, not only the submitter (assumption to confirm). A withdrawal reason is visible to designated reviewers. No notification tells reviewers about a withdrawal or editors about a discard, and there is no email. Reinstatement of an overdue listing, policy editors (so nothing edits the typed reentry value), form authoring and optional AI drafting remain deferred. The two weaknesses recorded under Provider publication review limitations (the draft browser test's in-memory public page and the `selected` field name) still stand in those older tests.

**Changed paths.** New: `prisma/migrations/20261212120000_listing_lifecycle_statuses/`, `prisma/migrations/20261212120100_listing_draft_lifecycle/`, `src/provider/listing-lifecycle.js`, `views/provider/draft-lifecycle.ejs`, `test/provider-draft-lifecycle.test.js`, `test/browser/provider-draft-lifecycle.test.js`. Modified: `prisma/schema.prisma`, `src/provider/listing-drafts.js`, `src/provider/listing-submissions.js`, `src/provider/workspaces.js`, `src/routes/provider.js`, `views/provider/draft.ejs`, `listing.ejs`, `review.ejs`, `reviews.ejs`, `test/provider-review-fixture.js`, `test/migration-constraints.test.js`, `README.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the withdrawal and discard walkthrough](../README.md#try-draft-withdrawal-and-discard).

## Publication review - Codex repair review December 7

**Codex: all three findings resolved; ready for Amber's fictional-demo checkpoint.** Independently ran the publication-review, listing-drafts, provider-workspaces, migration-constraints, seed-data, seed-report and catalog-profile test files together (516/516, zero failed or skipped); the three provider browser files (5/5, zero failed or skipped); `npm.cmd run check:syntax` (144/144), `npm.cmd run prisma:validate` (valid) and `git diff --check` (clean). Verified typed positive reentry acceptance with support, evidence eligibility at resubmission/publication including exact expiry boundaries, and full read-only snapshots with version/revision-bound confirmations. Inspected `provider-whole-snapshot-390.png`; the long snapshot includes a skip-to-confirmation link. Core service/rules/snapshot/router hashes stayed unchanged during review. Full-suite and mutation results below remain Claude's reported evidence. Real PostgreSQL contention, the full browser suite, physical devices and screen readers were not verified this round. No implementation files edited, nothing staged, unrelated `outputs/` untouched. The earlier hold below is historical and superseded by this repair review.

**Repair status (Claude, December 11): all three findings are repaired, unstaged and awaiting Codex re-review.** Details and results are in [Provider publication review](#provider-publication-review). The review below is kept as written.

Hold the checkpoint for focused repairs. Independently passed `node --test --test-reporter=spec test/provider-publication-review.test.js test/provider-listing-drafts.test.js test/provider-workspaces.test.js test/migration-constraints.test.js` (407/407, zero skipped), the three provider browser files (4/4, zero skipped), `npm.cmd run check:syntax` (143/143), Prisma validation and `git diff --check`. Service/rules/router hashes stayed unchanged during review. Database evidence is PGlite only; real PostgreSQL contention remains unverified.

Findings: (1) `evaluateMinimums` treats any nonblank CONFIRMED/CONDITIONAL reentry statement as positive acceptance; an explicitly negative statement passes. Add an explicit typed acceptance value with attributable supporting review; confirmed negative/unknown must block publication, without interpreting text. (2) `supports` checks only the value digest, so existing evidence bypasses the date checks on reuse and publication. A disposable-database HTTP probe submitted 50-day-old evidence, advanced 15 days with the base still fresh, signed the reviewer back in and published successfully with 65-day-old evidence. Revalidate the evidence rules at resubmission and publication and allow attributable replacement evidence. (3) Whole-listing confirmation/review is offered while the editor/reviewer screens omit the actual unchanged policy/filter facts (and the reviewer sees source titles without copied source URLs). Expose a read-only exact-version snapshot with the relevant facts, unknowns and source details before offering whole-listing renewal; retain scope and privacy boundaries. Update the handoff with the implementation's actual checks and limitations. No implementation files edited, nothing staged, unrelated `outputs/` untouched.

## Provider publication review

Committed as `abc148d`. The "unstaged" and "awaiting Codex re-review" wording in this section describes the state at review time.

Implemented on `codex/provider-publication-review` (base `7daced8`), unstaged, **repaired for the three Codex findings and awaiting Codex re-review**. Decisions and assumptions for owner review: [DECISIONS.md](DECISIONS.md#provider-publication-review---december-10-2026) and [the repairs](DECISIONS.md#provider-publication-review-repairs---december-11-2026). Runs only in the fictional enrollment demo (`npm run demo:professionals`), behind the existing approved-workstation gate.

- **What works.** A listing editor submits the saved draft for review from the draft page: the form carries the exact draft ID and revision, and for every changed field group the editor records what supports the new value (provider confirmation, public web page or public document, a description, a public address where required, and a date within 60 days), plus an accuracy attestation and an optional whole-listing confirmation. The draft becomes IN_REVIEW and read-only. A designated reviewer opens **Publication review**: a queue, then a detail page with the submitter, base version beside each proposed value, the evidence for each proposed value, copied evidence, the recorded reentry acceptance, the exact version as a read-only snapshot, what stays "Not yet confirmed", participation settings, the freshness plan and the review history. The reviewer **returns the draft with a reason** (it becomes editable at revision N+1; the editor sees the reason and resubmits) or **approves publication** after confirming six required checks. Submissions, checks, decisions and evidence history are kept.
- **Authority and races.** Editor authority and reviewer authority are re-read inside each Serializable transaction. Submit, return and publish bind to the exact draft or submission ID, revision and base publication; stale, replaced, decided, moved-base and competing actions are refused with no partial write (tests for each, including simultaneous submits and simultaneous publishes with one winner). A reviewer cannot decide a submission they made (assumption, DECISIONS.md).
- **Minimums, evidence, freshness.** The six checks (identity, Arizona location, category, reentry acceptance, legitimate contact or source, changed information with evidence) each need the typed value to support them plus the reviewer's explicit confirmation; wording and an existing PUBLISHED status never stand in. Evidence is bound to the exact proposed value by digest, so copied evidence never certifies a proposal; evidence that no longer applies is withdrawn (kept, never shown or counted). Publication carries the base version's last valid confirmation forward unchanged unless a provider-managed listing's editor confirmed the whole listing at submission, or a reviewer completes the optional whole-listing review of a research listing; submission and review time never refresh it. A base version past day 60 cannot have changes submitted or published (reinstatement is not built); a reviewer may still return it.
- **Publication** supersedes the old version, publishes exactly the reviewed content, withdraws superseded evidence and records the checks in one transaction. The research or provider-managed type, participation, and inquiry and application settings are unchanged. Search, profile and comparison read only the approved version (tested on the database catalog).
- **Migrations** (both additive, PGlite only). `20261210120000_listing_publication_review`: `listing_submissions` and `listing_review_checks` (append-only, trigger-guarded; a PUBLISHED submission requires all six required checks; a decider cannot be the submitter), `source_evidence.value_digest` and `withdrawn_at`; the new database rule tests found two real gaps (a NULL `confirmation_basis` and a NULL `changed_fields` passed their CHECKs), both fixed. `20261211120000_listing_publication_review_repairs`: the typed reentry table, the snapshot digest column and a replacement submission guard (below). Tables now 37.

**Codex review repairs (December 11).**

1. **Reentry acceptance is an explicit typed value.** New `listing_reentry_facts` (one row per listing version): UNKNOWN, ACCEPTS, ACCEPTS_WITH_CONDITIONS or DOES_NOT_ACCEPT, with the reviewer, time, support type, description, optional public address and support date behind a stated value. Only ACCEPTS and ACCEPTS_WITH_CONDITIONS (with conditions) pass the check; a recorded refusal, UNKNOWN and a missing row block publication, and no statement wording is read, so a CONFIRMED profile statement never becomes "yes" (and a CONFIRMED statement does not rescue a refusal). The reviewer's page shows the value, its conditions, who recorded it and what supports it. CHECKs keep the row consistent (UNKNOWN stores nothing else; a stated value needs reviewer, time, support and a visible description; conditions exist exactly for ACCEPTS_WITH_CONDITIONS; only public sources have an address), and the submission guard trigger refuses PUBLISHED without a positive row, so a path that skips the service still cannot publish. A new draft copies the row with the rest of the version (`COPIED_VERSION_TABLES`). Nothing is backfilled or inferred; the four fictional seeded published versions carry an explicit ACCEPTS row with fictional support.
2. **Evidence eligibility is re-checked at resubmission and at publication.** `evidenceEligibility(row, now)` applies the entry rules again (editor-given source type, a recorder, a description, a public address where required, a date that is not in the future and is after now minus 60 days, the same window the form uses). A matching digest alone no longer counts. Publication refuses with no write and names the lapsed field ("Request changes so the editor can record replacement evidence"); the reviewer's and the editor's pages say why a record lapsed; resubmission needs fresh evidence and the date rules apply to it. Earlier records are kept unchanged and the newest eligible record for the exact value is the one that counts. The base listing's own freshness is unaffected.
3. **Whole-listing confirmation and review are made against a read-only exact-version snapshot.** New `listing-snapshot.js` and `views/provider/snapshot.ejs`: the editor (provider-managed) and the reviewer (research) see the version and revision, the editable and unchanged details, every typed waiting, household, work, support, transportation, accessibility and financial-assistance value (stated or "Not yet confirmed"), the reviewed statements, the recorded reentry value and support, provenance and the sources (public source addresses and displayable excerpts), with the unknowns listed once and marked on each row, and a keyboard link past it. A SHA-256 digest of that content, version and revision is sent with the form and recomputed in the decision's transaction; a missing or different digest is refused with no write and the box unticked. The editor's digest is stored on the submission (`confirmed_snapshot_digest`, immutable, with a CHECK); the reviewer's is stored in the check's observed value with the revision. Boundaries: only city and state are read (never a street address, postal code or coordinates, and the confidential details are never selected); an excerpt is read only when marked displayable; a non-public source's address and any other excerpt never appear.

**Verification (PowerShell).** `npm run check` (PowerShell): syntax **144/144**, `prisma validate` valid, **935/935** tests, zero skipped (873 before the repairs). Focused runs: `test/provider-publication-review.test.js` **36/36**, `test/migration-constraints.test.js` **383/383**, `test/provider-listing-drafts.test.js` **31/31**, `test/provider-workspaces.test.js` **15/15**, `test/seed-data.test.js` **29/29**, `test/seed-report.test.js` **5/5**, `test/catalog-profile.test.js` **17/17**. New regressions: typed reentry acceptance (a confirmed negative blocks while the wording stays CONFIRMED, unknown and missing block, conditional acceptance shows its conditions, recorder and support to the reviewer and publishes, and the database refuses to publish a non-positive record); evidence aging (submit with 50-day-old evidence, advance to the boundary with the base still fresh, the reviewer's page and the decision refuse with `state` unchanged and no check, supersession or clock change, return, resubmission refused without fresh evidence or with expired or future evidence, then replacement evidence publishes with the old record and the earlier decision kept; a second case publishes one millisecond before the boundary; a third rechecks future date, expired date and source type at publication and that the newest eligible record counts); and the snapshot (completeness of every typed topic, section, unknown and source; the confidential address, coordinates, postal code, a non-displayable excerpt and a non-public source address absent for editor and reviewer; omitted, malformed, superseded-revision and silently-changed-value digests refused with the box unticked and no write; the stored digest, revision and basis; no digest stored without a whole-listing confirmation). Seed consistency tests cover the four reentry rows, and 46 new database rule cases cover the typed table, the digest CHECK and immutability, and publishing with each reentry state. Browser files run singly, keyboard: `test/browser/provider-publication-review.test.js` **3/3** (the earlier two journeys, now with the reviewer reading the exact version and using the skip link, plus a new phone-width journey where the editor reads the read-only snapshot, the listing changes under them, the submit is refused with the confirmation unticked and focus moving to it from the error link, and they confirm again and submit), `test/browser/provider-listing-drafts.test.js` **1/1**, `test/browser/provider-workspaces.test.js` **1/1**, `test/browser/professional-auth.test.js` **2/2**. The new screenshot `provider-whole-snapshot-390.png` was written to `test-results/browser/` (untracked) and was not inspected. `git diff --check` is clean. No screen reader, physical tablet or volunteer test was run. The combined `npm run test:browser` was not run.

**Mutation experiments for the repairs.** Six single-defect runs of the new tests, made by temporarily editing the working-tree source and restoring it in a `finally` block (the full check above ran afterwards, on the restored files). **Caught (6):** expired evidence still counting at publication (2 failing tests); a confirmed negative acceptance counted as accepted (1); the editor's snapshot digest unchecked (1); the reviewer's snapshot digest unchecked (1); the postal code added to the snapshot (1); the financial-assistance section dropped from the snapshot (1). **Survived:** none. Other defects (for example a source address from a non-public source) were not mutated.

**Limitations.** PGlite only (one connection): Serializable retries, lock behavior and the race guards on real PostgreSQL or Neon are unverified; the race tests show serialized outcomes, not contention. **Nothing in the application edits the typed reentry value** (policy editors are deferred): only a seed or a direct database change records or changes it, so a real listing needs one recorded before its changes can publish, and who may record it, with what support, is an owner decision. The snapshot digest binds what was shown; it is not a signature and a person can still tick the box without reading. When this slice was written there was no discard, withdraw or rebase, so a draft whose base version moved could only be returned and then sat open (withdraw and discard are now built, see [Provider listing draft lifecycle](#provider-listing-draft-lifecycle); rebasing is deliberately not). An overdue listing's changes are refused because reinstatement is not built. No notifications to reviewers or editors, and no live email. Evidence addresses are format-checked, never fetched. Policy editors, form authoring, optional AI drafting and scheduled reminders are deferred. Provider verification, real reviewer authorization and a screen reader are untested; no physical tablet or volunteer test was run. Two earlier test checks are weaker than they look and were not changed: `test/browser/provider-listing-drafts.test.js` fetches the public page from a server that serves the in-memory demo catalog rather than the database, so its "draft not public" assertion checks nothing, and the draft isolation test's compare request uses the field name `selected` where the route reads `comparison`. This slice's tests read the database catalog and use `comparison`.

**Changed paths.** New: `prisma/migrations/20261210120000_listing_publication_review/`, `prisma/migrations/20261211120000_listing_publication_review_repairs/`, `src/provider/listing-review.js`, `src/provider/listing-snapshot.js`, `src/provider/listing-submissions.js`, `views/provider/review.ejs`, `views/provider/reviews.ejs`, `views/provider/snapshot.ejs`, `test/provider-publication-review.test.js`, `test/provider-review-fixture.js`, `test/browser/provider-publication-review.test.js`. Modified: `prisma/schema.prisma`, `prisma/seed-apply.js`, `prisma/seed-data.js`, `scripts/lib/seed-report.js`, `src/catalog/database-catalog.js`, `src/provider/listing-draft.js`, `src/provider/listing-drafts.js`, `src/provider/workspaces.js`, `src/routes/provider.js`, `views/provider/choose.ejs`, `draft.ejs`, `listing.ejs`, `restorations.ejs`, `views/professional/workspace.ejs`, `test/migration-constraints.test.js`, `test/provider-listing-drafts.test.js`, `test/catalog-profile.test.js`, `test/seed-data.test.js`, `test/seed-report.test.js`, `README.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the publication review walkthrough](../README.md#try-publication-review).

## Provider listing drafts

Committed as `7daced8`. The "unstaged" and "awaiting Codex re-review" wording in this section describes the state at review time.

Codex repair review December 7: **both findings resolved; ready for Amber's fictional-demo checkpoint**. Saves now check the exact draft ID and revision inside the authorized transaction; missing, malformed, other-location and replaced IDs write nothing. The comparison identifies the base version and explicitly distinguishes a newer publication. Independently ran `node --test --test-reporter=spec test/provider-listing-drafts.test.js test/provider-workspaces.test.js test/migration-constraints.test.js` (346/346), both provider browser files (2/2), `npm.cmd run check:syntax` (138/138), `npm.cmd run prisma:validate` (valid) and `git diff --check` (clean). Zero failed or skipped tests. The new replacement-draft and base-label regressions passed. Hashes of the draft service, router, view and service test stayed unchanged during review. Full-suite and mutation results below remain Claude's reported evidence. No implementation files edited; nothing staged; unrelated `outputs/` untouched. Real PostgreSQL contention and the full browser suite remain unverified this round.

**Repair of both Codex findings (Claude, awaiting Codex re-review).** (1) **Saves are bound to the exact draft.** The form carries a hidden `draftId` with the revision. Inside the Serializable save transaction, `saveDraft` loads the authorized location's current DRAFT and rejects a missing, empty, malformed, array, other-location, published-version, random or replaced ID with a 409 and no write, before the revision comparison. The conflict page then shows the open draft's ID, the saved values beside the editor's kept entries, and the existing overwrite confirmation (which cannot carry an old draft's form into the new draft; tested). Same-draft stale-save comparison and explicit overwrite are unchanged. (2) **The comparison is labeled as the draft's base version.** Values read "Base version N (published when this draft started)", or "Base version N (not the current published version)" once another version is published; unchanged fields read "Unchanged from base version N"; the moved-publication notice says the comparison is against base version N, not the current version; "Published now" and "Unchanged from the published version" no longer appear.

**Repair verification (PowerShell).** Syntax **138/138**; `prisma validate` valid. `node --test` on `test/provider-listing-drafts.test.js`, `test/provider-workspaces.test.js` and `test/migration-constraints.test.js` together: **346/346**, zero skipped (three new draft tests; 31 in that file). New regressions: close draft A at revision 1, start draft B at revision 1, submit A's old form (409; B's row and attribution compared before and after, A not written, a repeat submission also refused); the same at revision 2 after B has its own attribution by another editor, including with the overwrite confirmation; and a missing, empty, malformed, array, another location's real draft ID (with a matching revision), the published version's ID and a random UUID (none writes; the other location's draft is compared before and after), plus the other location's URL refused and a normal save with the right ID (upper case accepted as the same ID). The labeling assertions check the base labels and the absence of the old wording when a newer version is published. Browser files run singly: `test/browser/provider-listing-drafts.test.js` **1/1** and `test/browser/provider-workspaces.test.js` **1/1**, zero skipped (the draft journey now asserts the base label). Mutation check in the scratch copy only: replacing the draft-ID comparison with `false` failed exactly the three new ID tests (28 of 31 pass). The full `npm run check` suite and the combined browser suite were **not** rerun for this repair. The close/replace lifecycle still has no UI; the tests close a draft by changing its status in the database.

Committed as `7daced8` on `codex/provider-listing-drafts` (base `4b72233`) after Codex review. Decisions and assumptions for owner review: [DECISIONS.md](DECISIONS.md#provider-listing-drafts---december-7-2026). Runs only in the fictional enrollment demo (`npm run demo:professionals`), behind the existing approved-workstation gate.

- **What works.** A listing editor for the program opens **Listing responsibilities**, starts the single draft for a location from its published version, edits the **overview, public phone, public website, mandatory recurring cost and upfront costs**, saves, and reopens it across requests and sessions. A draft is a `ListingVersion` in DRAFT status copied from the published version, including every per-version fact table and source evidence (a test compares the copied list with the database's `listing_version_id` columns). Each changed field is shown as **Proposed change, not published**, with the published and proposed values side by side, who proposed it and when; changing it back removes the proposal. Everything else on the listing is carried over untouched.
- **Authority.** Only a currently verified listing editor for that program; a manager or intake role needs an explicitly combined editor assignment. The program, location, session, role, account and organization are re-read in the transaction of every read, start and save, and the URL and form fields name only candidates (location must belong to the program; spoofed fields ignored). Form tokens are bound to session, action and location.
- **Competing editors.** Saves are Serializable and compare the draft's `revision`: a stale save (or a malformed revision) writes nothing, shows who saved last and the saved values beside the editor's kept entries, and may replace the newer draft only after an explicit confirmation. Simultaneous starts create one draft (unique open-draft index; the other gets a conflict); simultaneous saves from one revision have one winner.
- **Costs.** Catalog semantics: unknown stores no amount, period or basis; a blank amount is never zero (zero must be typed); amounts stay in the original billing period; a range keeps both bounds (budgets use the higher); upfront charges are separate and never added to the weekly amount. The page previews the weekly equivalent the catalog would derive. A conditional cost requires an explanation (stricter than the catalog's CHECK).
- **Public isolation.** The public catalog reads only PUBLISHED versions. A draft never carries publication, review or confirmation dates (database CHECKs) and the drafting code never touches the program-location, participation settings or the published version.
- **Migration** `20261209120000_provider_listing_drafts` (additive): `listing_versions.base_version_id/revision/last_edited_by_id/last_edited_at`, a partial unique index (one DRAFT or IN_REVIEW per program-location), CHECKs, table `listing_draft_edits` (one row per changed field group with its latest editor) with a DRAFT-only trigger. Tables now 34.
- **Changed existing test.** `test/provider-workspaces.test.js` line 97 asserted the old "Not built yet" notice on the listing page; it now asserts the new notice.

**Verification (PowerShell).** `npx prisma validate` and `npx prisma generate`; focused runs while building. `npm run check`: syntax **138/138**, schema valid, **809/809** tests, zero skipped (763 before). Browser files run singly: `test/browser/provider-listing-drafts.test.js` **1/1** and `test/browser/provider-workspaces.test.js` **1/1** (its listing-page assertion on the old "Not built yet" notice was updated to the new notice, at line 188). The other browser files and the combined `npm run test:browser` were not run. New: `test/provider-listing-drafts.test.js` (28 tests: validation units; authorization for editor, manager, intake, combined roles, other program/location, forged and cross-bound tokens, no session, outside listener, suspended/expired/unverified/revoked mid-session, suspended account, inactive organization, spoofed fields; start copying facts and provenance with the published version unchanged; duplicate, in-review and nothing-published starts; simultaneous starts; save/reopen/attribution/revert; validation redisplay; output escaping; stale, confirmed-overwrite, simultaneous and vanished-draft saves; moved published version; cost semantics; public isolation across the catalog, profile and results pages, comparison and participation; day-60 visibility unaffected; per-version-table copy completeness; database refusal of a dated draft or a second open draft) and 18 new rule cases in `test/migration-constraints.test.js`. Browser: `test/browser/provider-listing-drafts.test.js` **1/1**, keyboard only (Tab, Enter, Space, arrow keys): start from the listing page, validation with the error link moving focus to the field and typed values kept, save and reopen, a second editor at 390 px seeing the proposal, a stale save with the comparison and the unconfirmed-then-confirmed overwrite, touch targets of at least 44 px and no horizontal overflow at 390 px, and a JavaScript-off editor completing validation and a save. It uses the real app and provider service on PGlite with each person's session set as a cookie (authenticator enrollment is covered by other browser files, not repeated here). Screenshots `provider-draft-saved-1280.png`, `provider-draft-validation-1280.png`, `provider-draft-390.png` and `provider-draft-conflict-390.png` in `test-results/browser/` (untracked) were inspected for the saved 1280 px page and the 390 px conflict page. No screen reader, physical tablet or volunteer test was run.

**Mutation experiments** (scratch copy in the session scratchpad, never the working tree): seventeen single-defect runs of `test/provider-listing-drafts.test.js`. **Caught (14):** revision comparison removed (4 failing result lines); editor role dropped from save, start and read (2, 2, 3); location not matched to its program (2); children not copied (2); draft copying the confirmation date (30); blank amount read as zero (23); unknown cost keeping a stray amount (4); range order unchecked (2); attribution kept after a revert (2); attribution never updated to the later editor (2); overwrite confirmation skipped (2); form token unchecked (2); no-change save writing anyway (2). **Survived (1):** removing `revision` from the `updateMany` condition. It is defense in depth behind the in-transaction revision comparison under Serializable; only two real connections could exercise it, which PGlite cannot. **Not run (1):** the website-scheme mutation (its pattern did not match, and the later URL protocol check probably makes it equivalent). Two runs (draft copying the confirmation date, blank amount as zero) first ended in a 400-second timeout under load and were rerun alone with a 60-second per-test limit; both then failed on real assertions.

**Limitations.** PGlite only (one connection): Serializable retries, lock behavior and the revision race on real PostgreSQL or Neon are unverified; the race tests show serialized outcomes, not contention. No discard or withdraw action at that checkpoint (built since: [Provider listing draft lifecycle](#provider-listing-draft-lifecycle)). When this slice was written, nothing sent a draft for review; submission and review are now built (next section), and draft evidence is recorded at submission. Phone and website checks are format-only; no URL is fetched. A draft of a reviewed research listing keeps the research type (decision recorded for owner review). The summary field and attribution lists are unpaginated demo scale. The combined `npm run test:browser` was not run.

**Changed paths.** New: `prisma/migrations/20261209120000_provider_listing_drafts/`, `src/provider/listing-draft.js`, `src/provider/listing-drafts.js`, `views/provider/draft.ejs`, `test/provider-listing-drafts.test.js`, `test/provider-draft-fixture.js`, `test/browser/provider-listing-drafts.test.js`. Modified: `prisma/schema.prisma`, `src/provider/workspaces.js`, `src/routes/provider.js`, `views/provider/listing.ejs`, `public/css/main.css`, `test/migration-constraints.test.js`, `test/provider-workspaces.test.js`, `test/browser/provider-workspaces.test.js`, `README.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the draft walkthrough](../README.md#try-provider-listing-drafts).

## Provider workspaces and colleague access

Committed as `4b72233` after the Codex review below. The "unstaged" and "awaiting review" wording in this section describes the state at review time.

Stable final handoff verified by Codex December 7 after Claude confirmed all mutation runs had stopped: provider service/HTTP tests passed 15/15 and the provider Chrome journey passed 1/1, zero skipped. Compared hashes of 213 source, test, script, migration, view and asset files before and after the service run; none changed. Confirmed the restored organization-status check, exact role enforcement and all-role verified representation. Earlier independent staff/provider/migration run passed 309/309. No blocking finding for this fictional-demo checkpoint. Full-suite 763/763 remains Claude’s reported result. Changes remain unstaged.

Final Codex review December 7: both findings are resolved, with no blocking finding for the fictional-demo checkpoint. Independently reran provider-workspace, staff-workspace and migration tests (309/309), plus the provider Chrome journey (1/1); all passed, zero skipped. Verified exact per-program roles, explicitly combined roles and representation across verified provider roles. Updated stale review wording and removed the unfinished mutation placeholder. Real PostgreSQL contention, live email and real provider authorization remain unverified. Changes are unstaged for Amber’s checkpoint.

Earlier Codex review found missing required-role enforcement and an unsupported manager-only representation restriction. Both are repaired in the current files: required roles are checked per program and representatives include active verified managers, editors and intake staff, counted once per account. Each role retains its separate permissions.

Codex reproduced the role failure with `node --test --test-reporter=spec test/provider-workspaces.test.js test/staff-workspaces.test.js` (four provider tests failed, all twelve staff tests passed) and `node --test --test-reporter=spec test/browser/provider-workspaces.test.js` (0/1 passed, direct role-boundary assertion failed).

**Why the earlier passing results did not match the reviewed tree.** The earlier results (762/762 and the browser pass) were true when run. Afterwards a scratch mutation script run by the implementation writer rewrote `src/provider/workspaces.js` and `representation.js` in place, one deliberate defect at a time. One of its defects removes exactly the role check Codex found missing, and that run was still going while Codex reviewed, so the reviewed tree most likely held that injected defect (this cannot be proved afterwards). When the run was stopped, `representation.js` still carried its organization-status defect, which the first test run of this repair exposed and which is restored. `context` enforces the role again, with no other intended change. The script is scratch, outside the repository, and must not run against a tree under review.

Implemented on `codex/provider-workspaces` (base `a908c31`) and committed as `4b72233` after Codex review. Decisions: [DECISIONS.md](DECISIONS.md#provider-workspaces-and-colleague-access---december-7-2026). Everything runs in the fictional enrollment demo only (`npm run demo:professionals`), behind the existing approved-workstation gate; production and database mode never mount it.

- **What works.** Approved fictional providers reach `/provider`, which offers only programs where they hold a current verified provider assignment (one program goes straight to it; the professional home also lists them). Per program: an overview (participation and provider-interaction availability) plus **Listing responsibilities** (editors), **Intake responsibilities** (intake staff) and **Colleague access** (managers). A role opens only its own page: a manager alone opens neither listing nor intake, an editor opens no intake or colleague page, and intake staff open no listing or colleague page; each denial is one uniform "This workspace isn't available". Listing and intake pages are honest read-only states (published version and freshness dates for editors; an empty intake state with interaction availability), not editors or applicant views. No applicant, draft, message or attachment content is read anywhere in provider code.
- **Colleague management.** Managers invite scoped colleagues through the **existing** enrollment page (only that program's editor and intake roles are offered; reviewer verification and the manager's explicit grant are unchanged). A manager suspends a colleague within their own scope immediately, with a reason; the target's next request for that role is refused and their session ends when it was their only role. Only a designated reviewer restores, on a new **Restore provider access** page (reason and explicit authority confirmation), which also lists programs with no active verified representative and recent provider history. Nobody changes their own assignment; a program manager cannot act on an organization-wide assignment; a manager of another program or organization is refused by URL or form; each form carries the latest recorded change as a version, so stale or concurrent changes lose cleanly; unrelated assignments are untouched; every suspension and restoration is recorded with actor role, reason, confirmation and time.
- **Shared eligibility check** (`src/provider/representation.js`): `currentProviderAssignment`, `programRepresentatives`, `providerInteractions`. A provider assignment counts only when active, effective, granted through verification with an attributable grant and reference, held by an active verified account, and scoped to an active organization; representatives are qualifying accounts in any provider role, counted once per account. Losing the last representative makes provider interactions "Not available" at once (derived at the action, not stored) and restoring one reopens them; research listings, search visibility, freshness dates, participation settings and substantive holds are unchanged (compared before and after, and the database-backed profile fetched). **Nothing consumes `providerInteractions` for a real inquiry, application or offer yet because those workflows do not exist.**
- **Migration** `20261208120000_provider_assignment_authority` (additive, no table change): the history actor-role check also allows PROVIDER_MANAGER and DESIGNATED_REVIEWER, and a trigger refuses a provider assignment change that is not "manager suspends, designated reviewer restores", provider authority on facility staff, and any change by the assignment's own holder. Existing facility rules and tests are unchanged.
- **Refactor.** The staff services' transaction runner is now `src/staff/transaction.js`, shared with the provider service; `stateOf` moved to `src/staff/common.js`; `views/staff/assignment-rows.ejs` gained optional scope label, note and version fields (used by provider pages; facility pages unchanged).

**Verification (PowerShell).** `npx prisma generate`; `npm run check`: syntax **133/133**, schema valid, **763/763** tests, zero skipped (rerun after the repair) (736 before: 15 provider service/HTTP tests in `test/provider-workspaces.test.js` and 12 new constraint cases in `test/migration-constraints.test.js`). After the repair, `node --test` on `test/provider-workspaces.test.js`, `test/staff-workspaces.test.js` and `test/migration-constraints.test.js` together: **309/309**, zero skipped; `test/browser/provider-workspaces.test.js`: **1/1**. The new HTTP and service tests run on PGlite through Prisma and the real migrations and the real enrollment flow: roles, multiple assignments (organization-scoped and program-scoped managers, suspended, expired and inactive-organization cases), direct cross-program and cross-organization URLs and posts, spoofed and oversized forms, editor versus intake boundaries per program including explicitly combined roles, active-session suspension with a second assignment preserved, reviewer-only restoration (manager, administrator, supervisor, suspended person and self refused; stale version; account, organization and expired-grant refusals), no invitation or public registration restoring access, the unfinished invitation of a suspended manager, representation by any provider role (a suspended last manager does not pause interactions while a verified editor or intake representative remains; either remaining role alone suffices; one editor failing a requirement does not count; interactions pause only when the final qualifying representative loses access, across seven loss routes applied to every role) plus participation settings, research visibility unchanged, form tokens, expiry, closed in production and database modes, duplicate, mutual-suspension and double-restore races, and no applicant content. Browser: `test/browser/provider-workspaces.test.js` **1/1** through `scripts/professional-demo.js` with six separate browser profiles (the designated administrator, a reviewer, a manager, an editor at 390 px, intake staff, and a JavaScript-off manager), real authenticator codes and recovery codes, real mail-preview links, keyboard-only suspension and restoration with validation, the denied, session-ended and expired states, and 390 px overflow checks. Existing journeys that share the changed code ran **one file per Node invocation**, all passing: `staff-workspaces` 1/1, `professional-enrollment` 1/1, `participant-capabilities` 1/1, `professional-auth` 2/2, `participant-enrollment` 2/2, `participant-access` 5/5, `saved-programs` 4/4. **The other 10 browser files and the combined `npm run test:browser` were not run** in this session. Screenshots of colleague access (1280 px), the editor's listing page (390 px) and restoration (390 px) in `test-results/browser/` (untracked) were inspected. No screen reader, physical tablet or volunteer test was run.

**Mutation check (scratchpad, not committed).** The earlier fifteen-defect run is not relied on: it was interrupted, and with CRLF line endings in `workspaces.js` several of its multi-line patterns could not match. After the repair a narrower run injected four defects one at a time, and the provider tests caught each: the role check removed from `context` (5 failing result lines), representatives limited to managers again (3), organization status ignored (3) and the verification reference ignored (3). Both files were byte-identical (hash compared) afterwards. This says nothing about the other former mutations.

**Limitations.** Database behavior is PGlite only (one connection): the Serializable retry path, lock behavior and the mutual-suspension race on a real PostgreSQL or Neon server are unverified, and the race tests show serialized outcomes, not contention. The seeded fictional providers (managers, editors and intake staff) count as representatives (they cannot sign in), so the pause state is reachable in the interface only through controlled fixture changes, which the tests use. No notification, held-transaction handling, reviewer alert or reminder exists for a paused program. The restoration list and colleague list are unpaginated (demo scale). Managers can suspend other managers in scope (recorded for owner review). Real email, independent verification of real organizations and real provider participation are untested and unauthorized.

**Changed paths.** New: `prisma/migrations/20261208120000_provider_assignment_authority/`, `src/provider/representation.js`, `src/provider/workspaces.js`, `src/routes/provider.js`, `src/staff/transaction.js`, `views/provider/` (choose, overview, listing, intake, colleagues, restorations, nav, interactions), `test/provider-workspaces.test.js`, `test/browser/provider-workspaces.test.js`. Modified: `prisma/schema.prisma` (comments only), `src/app.js`, `src/routes/professional.js`, `src/staff/common.js`, `src/staff/workspaces.js`, `views/professional/workspace.ejs`, `views/staff/assignment-rows.ejs`, `public/css/main.css`, `scripts/professional-demo.js`, `scripts/lib/professional-demo.js`, `test/helpers.js`, `test/enrollment-fixture.js`, `test/migration-constraints.test.js`, `README.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the provider walkthrough](../README.md#try-provider-workspaces-and-colleague-access).

## Participant saved programs

Committed as `a908c31`; the "unstaged" and "awaiting re-review" wording below describes review-time state.

Codex re-review December 7: the original idle-expiry and suspension reproductions now return 401 with zero saved rows. Independently ran the focused saved-program, database-store, participant access/enrollment, server-entry and migration tests (329/329), and saved-program plus participant-access Chrome tests (9/9), zero skipped. Reviewed the new store eligibility checks and transaction locks. No blocking finding for the fictional-demo checkpoint; real PostgreSQL contention and lock-wait expiry remain unverified as documented below. Full-suite totals below are Claude’s reported checks. Changes remain unstaged.

Codex review December 7: hold checkpoint for one authorization timing fix. Independent reproductions advanced the clock past idle expiry, or suspended the account, during the awaited catalog profile lookup; both saves returned 200 and created a saved entry although the session then failed eligibility, because the store guards checked session-row existence only. **Repaired (below), awaiting Codex re-review.** Codex's reproduction (`.tmp/review-saved-expiry.mjs`, ignored) now returns 401, zero saved and an invalid session for both the idle and suspension cases.

**Authorization timing repair.** The store, not the service, now decides eligibility, atomically with the write, for both save and removal:
- `src/participant/saved-programs.js` still authenticates first (token and early errors), but the first check is advisory. It passes the store `now` (the auth clock, `auth.now()`, read after the awaited catalog lookup) as both the time eligibility is judged and the saved time.
- **Demo store** (`liveSession`): synchronous, so nothing can interleave; applies the same `sessionLimit` (idle five minutes, absolute two hours, exclusive at the boundary) and `eligible` (ACTIVE participant account, activated, ACTIVE facility and agency, issuing agency and current facility match) that sign-in and every session read use. Both are now exported from `participant-auth.js`, so there is one rule.
- **Database store** (`liveSession`, inside the same transaction as the write): share-locks the account and profile rows first (the order enrollment and reset use), then one query that joins the session, account, profile, facility and agency, requires the same conditions in SQL (idle and absolute time against `now`, status, category, activation, facility and agency status, agency and current-facility match) and share-locks the session, facility and agency rows. The locks last to the end of the transaction, so a suspension, closure, transfer, agency or facility status change, sign-out, expiry cleanup or password reset waits for the change or is ordered before it; under READ COMMITTED a blocked update is re-evaluated against the committed row. A second pre-await check was not relied on. Repeat-safety is unchanged (unique pair with conflict-ignoring insert, repeat removal reports "absent"), and a refused change reports the existing "Your session ended" message and writes nothing.
- Residual: the time used for expiry is read from the application clock just before the transaction begins, not from the database clock, and a transaction that waits on a lock is judged at that earlier reading. Everything else (account, facility, agency, profile, session rows) is read under lock at the write.

**Verification of the repair (PowerShell).** `npm run check`: 127/127 syntax checks, valid schema, **736/736** tests, zero skipped (19 new). New regressions: in `test/saved-programs.test.js`, 16 HTTP cases (8 changes by 2 operations) that alter eligibility after the first authentication check but during the catalog lookup: idle expiry, absolute expiry, account suspension, account closed, move to another facility, facility made inactive, agency made inactive and the session ending as sign-out or reset would end it. Each save and each removal returns 401 with the alert "Your session ended. Sign in again to save programs.", no success, "saved" or "removed" text, no Remove control, and the saved rows exactly as before (none for a save; the one existing row kept for a removal). Plus a demo-store unit test (exact idle and absolute boundaries, suspended, closed, not activated, transferred, inactive facility and agency, each restored). In `test/saved-programs-database.test.js`, a store test and an HTTP test on PGlite through Prisma and the real migrations: suspended and closed account, transfer to the other facility, inactive facility and agency, the exact idle and absolute boundaries, and the same six lookup-time scenarios over HTTP for save and removal, ending with a normal save once eligibility is intact. Focused runs: `saved-programs`, `saved-programs-database`, `participant-access`, `participant-enrollment`, `server-entry` and `migration-constraints` together **329/329**; `test/browser/saved-programs.test.js` **4/4**; `test/browser/participant-access.test.js` **5/5** (the repair touches participant authentication only by adding exports and `auth.now()`). The full combined browser suite was not rerun: nothing in the repair affects the other browser journeys. Mutation check (scratchpad, not committed): removing the demo store's expiry and eligibility check failed 15 of the new cases (the 16th, session ended, correctly still passed on the old guard), and removing the eligibility and time conditions from the database query failed all three database tests.

**PGlite concurrency, stated accurately.** PGlite is one in-process connection, so statements and transactions are serialized. The lookup-time cases above prove the check is judged at the write (a change between the first check and the write is seen), and the SQL shows the locks and conditions, but they **do not demonstrate lock contention or blocking between two connections**, deadlock ordering between this transaction and enrollment's, or READ COMMITTED re-evaluation of a row another transaction is updating. The share locks parse and run on PGlite, which does not prove their blocking behavior. Verifying simultaneous suspension, transfer, reset or sign-out against a save needs a real PostgreSQL or Neon test database with two connections, not yet available.

Implemented on `codex/participant-saved-programs` (branch point `1969dc4`) and committed as `a908c31` after Codex's re-review. Decisions: [DECISIONS.md](DECISIONS.md#participant-saved-programs---december-7-2026).

- **What works.** A signed-in participant can **Save** and **Remove from saved** on a results card and on a program profile, and reopen the shortlist from **My workspace** (also from a **Saved programs N** link in the header). The shortlist lists saved programs newest first with reopen and **Remove**, and has an honest empty state with a link to **Find housing**. Signed-out visitors can still browse and compare; each result offers **Sign in to save** and says filters are not kept during sign-in.
- **Data.** Additive migration `20261207120000_participant_saved_programs`, table `participant_saved_programs` (participant account ID, program-location ID, saved time; unique pair; foreign keys; trigger accepting only participant accounts). Nothing else is stored: no criteria, household, employment, accessibility or other preference. Saving grants no inquiry, application or consent.
- **Integration.** Reuses the participant session, catalog visibility (`findVisibleProfile`/`isSearchable`) and the POST-body search-return handling. Save/Remove post the applied search, sort and comparison in the body; results and profile come back with the same filters, sort, comparison and `from=compare` state, and no criteria in any URL or log. The participant session cookie path is now `/` (was `/participant` outside production) and is shared through `src/auth/participant-cookies.js`; sign-in and sign-out also clear an older `/participant` copy. Works through `npm run dev` (in-memory demo store) and database mode (Prisma store).
- **Demo persistence.** The fictional demo shortlist is in memory and **resets when the server restarts** (stated in README and on the workspace page). Database mode persists across sign-out/in and app instances.
- **Authorization.** Every read and change re-reads the participant session with the full eligibility check; every change also needs a form token bound to the session, action and program, and the store repeats the session, expiry and account, facility and agency eligibility check atomically with the write (see the authorization timing repair above). The participant always comes from the session. Staff, professional, provider and spoofed-header requests, other participants' tokens, forged or non-visible program IDs and missing, expired or signed-out sessions fail and change nothing.
- **Confirmation honesty.** Repeated or simultaneous saves create one row; removal is repeat-safe; a stale page gets "already saved" or "already removed". The page shows the state read back from the store; a failed write returns 503 with an error and no success text, logged by error name and code only.
- **Unavailable listings.** The reference is preserved. When a listing is unpublished, expired or removed, the workspace shows only "Saved program no longer available", the saved date and Remove: no name, city, organization, summary, source, confidential location or profile link. It reopens as a normal entry when the listing is current again. A listing that is not visible now cannot be saved.
- **Accessibility.** Plain form posts, so JavaScript on or off behaves the same. After Save or Remove, focus stays on that control (browser fragment focus; no script involved) and the control is described by the outcome message; the workspace removal focuses its status message. Buttons carry the program name. Keyboard, 390 px and 1280 px journeys are automated; screenshots in `test-results/browser/` (untracked) were inspected for the 390 px results page and the 1280 px workspace. No screen reader was run.

**Verification (PowerShell), before the timing repair.** `npx prisma generate`; `npm run check`: **127/127** syntax checks, valid schema, **717/717** tests, zero skipped (18 new: 14 HTTP/unit in `test/saved-programs.test.js`, 4 database-store/HTTP in `test/saved-programs-database.test.js` on PGlite through Prisma and the real migrations). Existing tests were adjusted for the new cookie path and a second `Set-Cookie` that clears the old path (`test/participant-access.test.js`, `participant-enrollment.test.js`, `server-entry.test.js`), for the table count 32 to 33 (`migration-constraints.test.js`) and so the capability backfill test applies migrations only up to its own (`capability-migration.test.js`). Mutation check (scratchpad, not committed): seven deliberate defects (no form-token check, no visibility check on save, no session guard in the demo store, no session guard in the database store, duplicate-skip removed, success text on a failed write, a listing identifier in the unavailable entry) each failed at least one test; two survived on the first pass (demo-store session guard, unavailable-entry heading) and tests were added that catch them.

**Browser.** New `test/browser/saved-programs.test.js` (4 tests: keyboard journeys at 390 px with JavaScript on, 390 px with it off and 1280 px; and sign-out/in persistence with a second participant). **The combined `npm run test:browser` was not clean:** one run of the whole suite gave 112 pass, 3 fail (115 tests); the three failures were the existing `npm run demo:professionals` journeys (`participant-capabilities`, `professional-enrollment`, `staff-workspaces`) timing out at the "local enrollment workstation started" assertion after about 36 s when run alongside the other files. This is a different failure from the earlier no-JavaScript focus flakiness, was not diagnosed and was not rerun as a whole. **Run one file at a time (17 separate Node invocations, in sequence), all passed: 115/115, zero skipped**, including the three that failed in the combined run and the new file (4/4).

**Limitations.** Database behavior was verified on PGlite only (one connection), so simultaneous saves on real PostgreSQL or Neon, the row-lock behavior and the foreign-key race path are unverified there; simultaneous saves are tested at the HTTP level and by the unique pair. The demo shortlist is lost at restart. Signing in does not return to a search (criteria are never put in a URL), so a signed-out visitor re-enters filters after signing in. Unsaved filter edits are discarded on Save, as with Compare. There is no cap on saved programs beyond the visible catalog size, and no ordering control. Not built: saved searches, profile editing and pending changes, inquiries and applications, transfers, task processing and visual-system expansion. Cross-agency isolation is tested through two demo participants with different agencies (demo store) and two seeded participants in one agency (database); the agency match is the existing session eligibility rule, unchanged.

**Changed paths.** New: `prisma/migrations/20261207120000_participant_saved_programs/`, `src/auth/participant-cookies.js`, `src/participant/saved-programs.js`, `views/partials/saved-control.ejs`, `test/saved-programs.test.js`, `test/saved-programs-database.test.js`, `test/saved-fixture.js`, `test/browser/saved-programs.test.js`. Modified: `prisma/schema.prisma`, `src/app.js`, `src/server.js`, `src/auth/demo-store.js`, `src/auth/database-store.js`, `src/routes/search.js`, `programs.js`, `compare.js`, `participant.js`, `views/results.ejs`, `program.ejs`, `partials/result-card.ejs`, `partials/top.ejs`, `participant/workspace.ejs`, `public/css/main.css`, `test/helpers.js`, the four existing tests above, `README.md`, `docs/DECISIONS.md` and this file.

**Try it.** See [the saved programs walkthrough](../README.md#try-saved-programs).

## Participant inquiry and application permission management

Committed as `1969dc4`. Codex review December 7: no blocking finding for the fictional-demo checkpoint. Independently reran `npm run check` in PowerShell (121 syntax checks, valid schema, 699/699 tests). Ran all 16 browser test files in separate Node invocations, one after another: 111/111 passed, zero skipped. This verifies the files individually and does not establish that the combined browser command is stable. Inspected the generated 390 px participant-permission screenshot. Only this status update and trailing whitespace cleanup were added during review; the implementation was then committed as `1969dc4`.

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
- **All milestone 2 filter groups are built.** Comparison and participant saved programs have since been built. Eligibility filters are still planned for later.
- **Carried forward:** scopes and documentation are shown, not evaluated; accessibility is not a conformance claim; routes are never evaluated and transport charges are displayed, not compared; exceptions in employment and family notes are displayed, not evaluated; combined-household facts must be entered explicitly; a program covering only part of a child age band is only ever unconfirmed.
- **No SQL push-down.** Filters run in the application after the publication query.
- **A very long filter panel.** All five sections are collapsible, but the panel is long on narrow screens; provisional styling that the later visual selection should address.
- **Workflows not built:** questions, applications, saved searches, reporting.
- **POST trade-offs.** Results and profiles opened from results cannot be bookmarked, and reloading asks to resend the form.
- **Seeded fixtures expire in a database** on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI).
- **Browser coverage** is desktop Chrome emulation only.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Codex reviews the waiting-period proposals slice and Amber checkpoints `codex/provider-waiting-policy` if it is accepted. Then Amber supplies the bounded prompt for the next slice. Re-run `npm run test:browser` on a quiet machine: the combined run still fails intermittently (earlier focus checks; an earlier session, three demo-process journeys timing out at startup) and was not run for this slice.
2. Candidate next slices, one at a time: handling for a reviewer-confirmed loss of eligibility (a published listing whose reentry acceptance becomes negative or unknown; see the last paragraph of the reentry section), the remaining policy groups (household, work-entry shifts, support, transportation, accessibility, financial assistance), reinstatement of an expired listing (needs the substantive-hold and confirmation checks), reviewer and editor notifications, then form authoring and optional AI drafting, saved searches or profile viewing and proposed changes (milestone 3), participant transfers (must reset the destination record and re-enable; keep one pending request and the receiving supervisor's limited view), task claiming and handoff, or facility-wide settings management with history.
3. Verify the migrations and database-backed flows on an authorized PostgreSQL test database when available.

Not authorized without Amber's explicit instruction: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
