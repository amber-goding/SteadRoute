# Decisions and later clarifications

## Approved baseline

The full PRD v0.6 and three consolidated review batches are the approved planning baseline. The Google Doc was read on November 24, 2026 and its revision matched the revision imported from the local v0.6 reference:

https://docs.google.com/document/d/12dikmdb5g99__EFmuIsZhWrXC5kCUqMnTXtHHDltuWg/edit

All previously agreed features remain in capstone scope. The owner's instructor approved the build with a stakeholder-outreach contingency. The owner explicitly clarified on November 24, 2026 that development must continue even if stakeholders never respond. Track attempts and findings separately; do not require replies for design, implementation, testing or a fictional capstone demonstration. This does not establish an instructor waiver, external approval, adoption or deployment readiness.

## Conversation clarifications after v0.6

- The participant's intended device experience is a dedicated approved app entry, not finding a public website through Google. The chosen architecture remains a web application demonstrated on a computer. A native package, restricted web view or vendor integration is a future delivery selection requiring validation, not an implemented capability.
- The participant never receives an AI interface. Optional listing extraction assists verified providers and designated reviewers only, with human publication review. Easier onboarding, better maintenance and adoption are hypotheses requiring evidence.
- COIII placement confirmation records coordination and required external approvals; it cannot grant external placement/release authority. The institution's applicable approval route must be validated, not inferred from software roles.
- The core value proof is searching reviewed housing, comparing meaningful cost/policy trade-offs and communicating an informed preference. Demonstrating this journey does not reduce the approved full scope.
- Amber has firsthand experience of restricted research applications and observed housing-information gaps during seven years at Perryville. She did not personally use transitional housing on release. This is a problem-discovery basis, not a completed usability study or evidence that every proposed workflow is permitted.
- At the last explicit outreach-status confirmation, no discussions or partnerships with DOC, providers or tablet vendors had been established. Email drafts, a one-page overview and interview questions were prepared. No sent messages, responses or meetings are documented in this package. Ask for updates or record evidence; do not infer that outreach has happened.

## Technical selections still to make during implementation

Compatible package versions; exact private-storage/scanning/email providers; environment setup; permitted city/ZIP dataset; detailed Prisma types/indexes/migrations and secondary screen layouts. Make routine choices within the approved architecture, document the reason, and surface material cost or behavior changes. Backend adapters do not establish production compatibility.

## External validation still needed

Participant influence and exact placement authority for the intended release pathways; appropriate facility sponsors; provider admission and listing-maintenance burden; DOC and vendor device/network/authentication requirements; privacy/retention obligations and production agreements. Do not represent these as approved or solved by code.

## Owner workflow decisions November 24 2026

- Omit prompt history. Do not create a transcript-style replacement or invoke a prompt-history skill for SteadRoute.
- Earlier order, now superseded by the later November 24 sequence decision below: review three distinct visual concepts before application implementation.
- Amber clarified that tool, model and effort belong above the copyable prompt. For now Amber selects the model and effort and runs Git herself. Provide exact feature-branch and checkpoint commands outside the implementation prompt. Amber returns Claude’s report here for review against shared changes and focused verification before a checkpoint.
- Codex and Claude use the same AGENTS.md and project status/decision records. CLAUDE.md imports the shared instructions. The owner can handle stakeholder outreach in parallel with the single active coding lane.
- Extraction and shared instruction setup are authorized. Application implementation, package installation, cloud provisioning, commits, pushes and deployment are not authorized by this setup task.

## Owner clarification on stakeholder nonresponse November 24 2026

- Stakeholder replies, interviews, partnerships and validation are not development dependencies. Keep the complete approved scope moving from the PRD and owner decisions, using explicit assumptions and fictional demonstration records.
- Nonresponse is not approval. Do not fabricate research evidence or imply that instructor, provider or DOC requirements have been waived. Real deployment and actual participation retain their separate authorization requirements.
- The owner created the local project "SteadRoute - Capstone Build" at the correct SteadRoute folder; this was verified through the project list. The Build and Outreach chats had not yet been created according to the owner.
- All previously prepared contacts, inquiry emails, overview and interview questions are consolidated in `STAKEHOLDER_OUTREACH.md`; outreach status and findings stay in `STAKEHOLDER_FEEDBACK.md`.

## Change entry format

Date; source; fact or recommendation; evidence; affected PRD sections; proposed change; owner decision; implementation/test impact. Stakeholder feedback remains a finding until accepted as a product change by the owner.

## Approved revised sequence and tool roles - November 24, 2026

- Source: Amber explicitly accepted the recommended order and requested shared instruction updates and a complete Build & Prompts handoff.
- Supersedes the earlier visual-first gate: foundation first, tested core research journey with provisional accessible UI second, owner review/selection of the existing three concepts third, then expansion across remaining workspaces. Preserve completed previews and their recorded verification. Full approved capstone scope remains unchanged.
- Both project chats are now set up according to Amber. Build & Prompts continues the build journey without requiring a return to setup. BUILD_HANDOFF.md carries the workflow and context.
- Default roles: Codex generates prompts and reviews progress; Amber runs implementation prompts in Claude Code. Either tool may take over either role by explicit handoff for preference or token availability. One active implementation writer, shared AGENTS.md authority and compact status/decision evidence; no prompt history.
- This task authorizes shared documentation/prompt updates only. No application code, staging, commit, push, service provisioning or deployment is authorized by the handoff itself. Inspect actual Git state rather than assuming Amber has committed.

## Wayfinder selection and feature-first sequencing - December 3, 2026

- Amber selected Wayfinder as the visual direction and wants to retain the desktop navigation rail, compact result cards, and easy-to-scan costs.
- Amber deferred visual implementation and detailed design decisions. Continue functional milestones with accessible provisional styling. Resume design work when Amber requests it.

## DOC-facing capstone access - December 4, 2026

- Amber ruled out personal-phone authenticator setup for the DOC-facing workflow and capstone demonstration. Model the fictional COIII working at a facility workstation. Treat home access to inmate records and ADCRR systems as unverified and outside the demonstration.
- ADCRR restricts personal phones at security posts and workstations. Its telecommuting policy requires approved duties and a Remote Work Agreement, with prior supervisor authorization for restricted materials. Its IT policy requires role-based, least-privilege access to corrections systems. The public orders do not establish home access to ACIS for institutional COIIIs. [DO 513 §1.7.7](https://corrections.az.gov/sites/default/files/documents/policies/500/DO%20513%20-%20Eff.%209-1-25.pdf#page=4) · [DO 520 §§3.2–3.5](https://corrections.az.gov/sites/default/files/documents/policies/500/0520-alignment_08-23-23.pdf#page=5) · [DO 102 §6](https://corrections.az.gov/sites/default/files/documents/policies/100/0102.pdf#page=12)
- Amber approved individual password sign-in for fictional DOC staff at the simulated approved workstation. PRD §5 and AC09 record this local-only exception. All other professional accounts and every database-backed account retain MFA. DOC must approve the actual workstation, network and authentication method before deployment.

### Access design review for the capstone

- The approved PRD separates workspace access by identity, role, record, and applicable facility or program. The participant approves an exact submission version for a named recipient. Authorized DOC staff act within the current facility and review workflow. Authorized provider intake staff receive the delivered version for their assigned program. Direct URLs and files require the same authorization as normal navigation.
- Proposed DOC deployment boundary for review: make protected DOC routes available through an agency-controlled entry that verifies a managed workstation and a connection allowed for onsite use. Require an individual staff sign-in and an active, applicable assignment at the application. Apply the environment and record checks to every protected operation, including existing sessions. The agency must establish how its gateway distinguishes onsite access from remote routes, and approve the authentication method. [ADCRR DO 102 §6](https://corrections.az.gov/sites/default/files/documents/policies/100/0102.pdf#page=12) · [Arizona Access Control Standard §6.3](https://azdohs.gov/sites/default/files/s8320-access-control-standard_0.pdf#page=4)
- Capstone evidence to build: an authorized fictional COIII opens their facility queue from a labeled demo workstation context. Valid staff credentials from the outside demo context, a direct request for another facility's record, and participant or provider credentials at the DOC entry are denied. After approved delivery, only the intended provider can open the fixed submission in the demo. A local authorized-context test can prove SteadRoute's response to that context. Real workstation enforcement and tablet/vendor access require separate validation.

## Designated demo administrator password-only exception - December 4, 2026

- Amber approved extending the temporary password-only exception to the designated fictional administrator in the local enrollment demo (`npm run demo:professionals`) so she can test invitations, approval and password resets without an authenticator. PRD §5 and AC09 record it.
- The server designates one seeded account ID at demo startup. The exception requires that exact ID, a fictional account, every current assignment being platform administrator, and the approved local demo workstation, and is checked at sign-in, on each session read and on each enrollment action. An administrator role alone, a browser-supplied role, field or header never qualifies.
- The independent recovery operator, any other administrator, providers, reviewers and every production or database-backed account keep MFA. The fictional DOC exception is unchanged. Real DOC or SteadRoute administrator access still needs real authorization and an approved authentication method.

## Scoped staff workspaces - December 4, 2026

- Source: Amber's bounded prompt for the first facility-scoped COIII and supervisor workspace slice. These implementation choices follow PRD §§3, 5 and 6 and are recorded for owner review.
- A supervisor suspends and restores COIII assignments at their own facility. A designated administrator suspends and restores supervisor assignments. Nobody changes their own assignment, and a change applies only through the facility page that owns the assignment. Account-level suspension, transfers, handoff, capability management and identity corrections are not built.
- Restoration requires a recorded reason and an explicit authority confirmation. Both actions go to a new append-only `access_assignment_changes` table (additive migration `20261205120000_assignment_change_history`) because the assignment row keeps only the current suspension and a restoration clears it. History holds the assignment, acting account, the role used, reason, confirmation and time, with no applicant content.
- A professional session that fails verification (expired, no active assignment, account or facility status, or a sign-in method the account no longer qualifies for) is ended and needs a fresh sign-in, so it cannot silently resume when authority returns.
- A COIII whose only workspace is one facility queue goes straight to it. Everyone else sees a list of the workspaces their current assignments authorize. Staff lists show display name, role, status, effective dates and suspension actor and reason, with no email address or applicant data.
- Queue examples remain read-only and fictional. Saguaro keeps its example; a facility without one shows an honest empty queue.

## Participant inquiry and application permission management - December 5, 2026

- Source: Amber's bounded prompt for supervisor delegation and COIII participant-capability management. These implementation choices follow PRD §§3, 6, 12 and 17 and are recorded for owner review.
- **Delegation is a recorded authorization on the exact COIII facility assignment**, not a new permission group (additive migration `20261206120000_capability_delegations`, table `capability_delegations`). Why: it keeps the role/scope rules unchanged and means a COIII assignment alone, a supervisor or an administrator never carries it. A database trigger accepts only a COIII facility assignment, a composite key keeps its account and facility equal to the assignment's, and nobody delegates to themselves. A supervisor of that facility authorizes and revokes, each with a required reason; a revoked row is kept and a later delegation is a new row. A new assignment (for example after reassignment) needs a new delegation.
- **Suspension and restoration.** The delegation stays on record while its assignment is suspended but cannot be used, and a supervisor can still revoke it. After an explicit restoration it is usable again unless revoked. This follows "assignment suspension preserves unrelated roles". If the owner prefers delegation to end on suspension, restoration would need a fresh delegation.
- **Effective ability is the AND of the facility setting and the participant's own permission at the participant's current facility**, plus an active facility, agency and participant account (`src/capabilities/effective.js`). Individual enablement can be saved while the facility setting is off, with the page saying it is not available; it never overrides the setting. A missing record at the current facility is disabled; a record at an earlier facility is never read. This covers two submission gates only, never consent, drafts, review, provider participation or delivery.
- **Optimistic concurrency.** `participant_capabilities.revision` and one `participant_capability_changes` row per revision (unique) let a stale form or concurrent edit lose cleanly. Any change bumps the one record revision, so an older form for the other permission is also rejected. A change that sets the value it already has is refused rather than recorded. History now stores before and after values and is append-only (backfilled for existing rows). Failed writes roll back as one transaction.
- **Enabling needs an active participant account; disabling never does.** Lookup shows name, DOC number, primary COIII and account status only, by name or DOC number (at least two characters, the search sent in the request body, at most 20 results).
- **Demo only.** Facility-wide settings management is not built, so `npm run demo:professionals` sets fictional Saguaro to inquiries on and applications off, and Mesquite to both on. The standard seed is unchanged except for the new revision and before-value columns on its one existing capability and change.
- **Carried to later work.** The transfer slice must disable or reset an existing capability record for the destination facility on arrival, because records are unique per participant and facility and this slice relies only on the current-facility lookup. Inquiries, applications, drafts, assistance, review, facility-wide settings, task handling and the remaining supervisor workflows are not built.

## Participant saved programs - December 7, 2026

- Source: Amber's bounded prompt for participant saved programs (PRD §§3-5, 10, 23; BUILD_PLAN milestone 3). These implementation choices are recorded for owner review.
- **A saved program is a reference only**: participant account ID, program-location ID and saved time, with a unique pair (additive migration `20261207120000_participant_saved_programs`, table `participant_saved_programs`, and a trigger accepting only participant accounts). Search criteria, household, employment, accessibility and other preferences are never stored. Saving grants no inquiry, application or consent and contacts no provider. The participant is the stable account ID, so the shortlist follows a facility transfer.
- **The participant session cookie path is now `/` in every environment** (it was `/participant` outside production) so search and program pages can see the session. It stays HttpOnly and SameSite=Strict, with the `__Host-` prefix in production, and every read and change still re-runs the full session eligibility check. Sign-in and sign-out clear an older `/participant` copy so two cookies of one name are never sent. This is shared in `src/auth/participant-cookies.js`.
- **Saving is a POST form action** carrying the applied search, sort and comparison in the body (never a URL), a form token bound to the session, action and program, and the program ID. The participant always comes from the session. The store repeats the session check (idle and absolute expiry) and the account, facility and agency eligibility check inside the same transaction as the write, under share locks in the database, so a suspension, transfer, sign-out, expiry cleanup or password reset cannot interleave and a check that went stale during the awaited catalog lookup writes nothing (judged at the application clock reading taken just before the write). Repeated and simultaneous saves create one row and removal is repeat-safe; a stale page gets an honest "already saved" or "already removed" message. What a page shows afterward is read back from the store, and a failed write shows an error and no success.
- **Only a currently visible listing can be saved** (the search visibility rule at the action). A saved listing that later becomes unavailable keeps its reference and shows as a minimal "Saved program no longer available" entry with the saved date and a Remove button: no name, location, organization, summary or source, and no profile link. It reopens normally if the listing becomes current again. The program-name wording is deliberately withheld because an unpublished listing may be unpublished for a reason not visible to the participant.
- **Signed-out visitors** can browse and compare; saving offers a sign-in link and says filters are not kept during sign-in (criteria cannot be placed in a URL to resume later). Unsaved filter edits are discarded on Save the same way Compare discards them.
- **The demo shortlist is in memory and resets at server restart**; database mode persists. Database behavior is verified on PGlite only, which has one connection, so multi-connection races on real PostgreSQL or Neon remain unverified.
