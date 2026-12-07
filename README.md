# SteadRoute

Owner: Amber Goding. Planning baseline prepared November 24, 2026.

SteadRoute helps people preparing for release compare Arizona reentry transitional housing and sober living programs. This repository holds the approved PRD, wireframes, build sequence, and application. Public search includes policy filters, sorting, program profiles, and comparison for two or three programs. See `docs/BUILD_STATUS.md` for verification and remaining work.

To try comparison, search **86442** within **25 miles**. Select **Compare** on two or three result cards, then select **Compare selected**. Choosing a fourth opens a replacement prompt. **Back to results** restores your applied filters, sort, and selected programs.

## Application

One Node.js/Express application with EJS pages, plain CSS, a little progressive-enhancement JavaScript, and Prisma/PostgreSQL. What works today:

- **Housing search** (`/`) and **results** (`/search`): city or ZIP within 5, 10, 25 or 50 miles and a maximum weekly cost, applied only when submitted. Only published Arizona listings appear, and only before day 60 after their last valid confirmation (PRD section 9), checked at each search for provider and research listings alike. Distance is approximate straight-line distance from a city or ZIP reference point (never device location). The budget compares the mandatory recurring cost converted to a weekly amount (daily × 7, every two weeks ÷ 2, every four weeks ÷ 4, calendar month × 12 ÷ 52); upfront charges are shown separately. Budgets accept forms like `200`, `175.50` or `$1,200.50` and reject malformed ones such as `20,00`. Unknown costs or locations never satisfy a filter; unconfirmed costs can be included on purpose and are marked. Criteria stay applied on errors and when nothing matches, with explicit choices to broaden.
- **Sort choices**: an automatic order, labeled "(automatic)", that is nearest first with a city or ZIP (the only way nearest first is offered) and program name A to Z without one; or an explicit choice of program name A to Z, weekly cost low to high (the same weekly amount the budget compares; unknown costs last) or most recently reviewed (the version's recorded review date; unknown dates last). Explicit choices stay when a destination is added or removed. Ties break by program name, then program-location ID. The sort is part of the applied search, so Apply, Cancel, validation and broadening keep it.
- **Program profiles** (`/programs/<program-location ID>`): one page per program-location with overview, eligibility, costs, daily rules, services and accessibility, questions and applications, and sources and reporting, plus section links. Reviewed fictional facts belong to the displayed listing version; unknown facts say "Not yet confirmed". Costs show the weekly amount, original billing and upfront charges; sources show listing type, the recorded review date, the last valid confirmation (which keeps a listing published for 60 days), this version's evidence and external references as plain text. Questions and applications state each SteadRoute channel setting, the reported intake status and each participant permission separately. Profiles follow exactly the search visibility rule (published, Arizona, before day 60); anything else gets the same 404 page. Internal source excerpts and confidential locations are never loaded. **View program** and **Back to results** are POST forms that carry the applied search, so returning restores filters and sort without criteria in any URL.
- **Waiting-period and intake filters**: the longest wait after arrival a person would accept for work, personal outings, visitors and phone use (any whole number of days from 0, meaning immediately, up to the PostgreSQL integer limit, as an inclusive maximum; blank means any wait; negative, fractional, malformed or oversized entries are refused and kept as typed), and **Accepting applications only**. They match typed, version-scoped waits (`listing_wait_periods`), never profile wording. Only a confirmed number of days satisfies a limit; unknown, conditional or open-ended waits appear only if the person ticks **Also show programs whose waiting periods are not confirmed**, and are then marked. Accepting applications leaves out waitlist only, not accepting and unknown intake, and makes no vacancy claim. Cards show the typed work start (with notes such as an overnight-shift limit) and any filtered wait.
- **Household and family support filters**: Just me, or children counted by age band (under 5, 5 to 12, 13 to 17), a partner and other household members (counts only, never names or birth dates), plus childcare, parenting support and family reunification support, each selectable on its own. They match typed, version-scoped facts (`listing_family_facts`): the whole household needs confirmed support within the program's stated number and age limits, and a household mixing children, a partner or other members also needs confirmation that they can live together within any shared limit. A child age band only partly inside the stated range is unconfirmed; a confirmed "no", mutually exclusive arrangements or a band outside the range always excludes; unknown or conditional facts appear only if the person ticks **Also show programs whose family details are not confirmed**, and are marked. Overnight accommodation is separate from visits. Household details stay in the POST body for one search and are never stored, logged or sent to a program.
- **Employment filters**: enter without a job, evening, overnight, weekend and variable shifts, employment assistance and job training, each a yes/no choice that must match a confirmed typed fact (`listing_employment_facts`). When work may begin is the separate Work waiting period. A confirmed "no" always excludes; unknown or conditional facts appear only if the person ticks **Also show programs whose employment details are not confirmed**, and are marked with what is unconfirmed. Conditions and exceptions show beside the fact. Choices stay in the POST body for one search and are never stored, logged or sent to a program.
- **Transportation filters**: rides to work, rides to appointments, a transit pass and public transit nearby, each a yes/no choice that must match a confirmed typed fact (`listing_transport_facts`). The four are independent: nearby transit is neither a pass nor a route to any destination. Reviewed optional charges, destinations served and restrictions show beside the fact; a charge is never part of the weekly cost, and an unknown price is never shown as free. A confirmed "no" always excludes; unknown or conditional facts (such as rides by arrangement) appear only if the person ticks **Also show programs whose transportation details are not confirmed**, and are marked. Choices stay in the POST body for one search and are never stored, logged or sent to a program.
- **Accessibility filters**: step-free entry, ground-floor access, elevator access, individual bathroom features (roll-in shower, shower seat, grab bars, wide bathroom doorway) and specific communication accommodations (written instructions, large-print materials, a sign language interpreter, text-based contact), each a yes/no choice about a feature that must match a confirmed typed fact (`listing_accessibility_facts`). Features are independent: a ground-floor room is not a step-free route or an elevator. Every confirmed feature shows the scope documented in the reviewed listing, and conditions beside it; a feature is never a claim that the whole program is accessible. SteadRoute asks about features only, never disabilities, health or diagnoses. A confirmed "no" always excludes; unknown or conditional facts appear only if the person ticks **Also show programs whose accessibility details are not confirmed**, and are marked with the features that are unconfirmed. Choices stay in the POST body for one search and are never stored, logged or sent to a program.
- **Financial assistance filters**: a housing-cost grant or assistance, a payment arrangement, and insurance for named services (counseling, substance use treatment, medical care), each a yes/no choice that must match a confirmed typed fact (`listing_aid_facts`). The options are independent: a payment arrangement is not a grant, and insurance for counseling is not help with housing costs. Each confirmed option shows what the reviewed listing documents, and its conditions, beside it; an option documented in the reviewed listing never guarantees that a person would receive funding or coverage, and it never changes the listed housing cost or whether a weekly budget matches (a program over budget stays out of strict results however much aid is documented). A confirmed "no" always excludes; unknown or conditional facts appear only if the person ticks **Also show programs whose financial assistance details are not confirmed**, and are marked with the options that are unconfirmed. Choices stay in the POST body for one search and are never stored, logged or sent to a program.
- **No criteria in URLs.** Search, Apply filters, Cancel changes, the broadening choices, View program and Back to results all submit POST forms, so a destination, budget or sort never appears in the address bar or browser history. Everything works with the keyboard and without JavaScript. `GET /search` browses all of Arizona and ignores query parameters. The trade-off: results and profiles opened from results cannot be bookmarked, and reloading them asks to resend the form.
- **Participant access** (`/participant`): facility-specific links determine the issuing agency. Sign-in uses the DOC number and password. Sessions end after 5 minutes of inactivity or 2 hours total. The workspace warns one minute before expiry with JavaScript enabled. **Continue session** extends idle time within the two-hour limit. **Sign out** ends the session on the server.
- **Professional access** (`/professional/sign-in`): uses a verified organizational email, password, and an authenticator code or an unused recovery code. Sessions end after 15 minutes of inactivity or 8 hours total. Current role assignments are checked on each protected request.
- The fictional DOC workstation has a read-only facility queue and participant activation/reset console. The fictional enrollment demo adds facility-scoped COIII queues and supervisor coverage (see **Try facility staff workspaces**). Task processing, provider, reviewer and the remaining administrator workspaces remain closed. Supervisors can authorize a COIII to manage participant inquiry and application permissions (see **Try participant inquiry and application permissions**).
- `/health`, deliberate 404/403/500 pages, validated configuration, Prisma migrations and a repeatable fictional seed.

Search reads from a catalog source chosen by `CATALOG_SOURCE`: `demo` (the fictional seed fixtures served from memory, so `npm run dev` works without a database; the default outside production and refused in production) or `database` (published listings through Prisma; required in production). The demo source checks freshness as of a fixed, labeled simulated date (Nov 24, 2026), so the fictional demonstration shows the same results whenever it runs; the database source uses the real clock. City and ZIP locations come from a small, labeled set of approximate **demonstration** reference points (`src/catalog/reference-points.js`), not an official dataset.

### Try it

Run `npm run dev`, open `http://127.0.0.1:3000`, enter `86442`, keep **Within 10 miles**, enter `200` as the maximum weekly cost and select **Search programs**. Two fictional programs appear: Canyon Path Residence (about 2 miles, $175 a week) and Riverbend Transition House (about 4 miles, $150 a week). Clear the budget and apply again to see Desert Crossing Living at $210 a week, converted from $910 per calendar month. Choose **Weekly cost (low to high)** under **Sort results by** and apply, select **View program** on Desert Crossing Living, then **Back to results** to return to the same sorted list. Try `Phoenix` for a search with no matches.

### Try fictional participant access

1. In your local `.env`, set `DEMO_SAGUARO_PASSWORD` and `DEMO_JUNIPER_PASSWORD` to two different demo-only passphrases of 8 to 64 characters. Quote values containing spaces. A demo account stays locked if its password is unset. The passwords belong only in your untracked `.env`.
2. Restart `npm run dev` and open **Participant access** at `http://127.0.0.1:3000/participant`. Choose **Saguaro Demo Facility sign-in**. Enter DOC number **0007A** and your Saguaro passphrase.
3. Select **Sign out**, then try that same DOC number and Saguaro passphrase through **Juniper Demo Facility sign-in**. It should fail. The DOC number is the same in both agencies and each accepts only its own demo passphrase.

The demo store keeps its password hashes and sessions in memory. In database mode, credentials and sessions use the participant access migrations. The normal database seed does not grant sign-in access.

### Try saved programs

Run `npm run dev` with `DEMO_SAGUARO_PASSWORD` and `DEMO_JUNIPER_PASSWORD` set as described in **Try fictional participant access**. Everything here is fictional. The demo shortlist is kept **in memory, so it resets when the server restarts** (a database-backed shortlist persists in the `participant_saved_programs` table).

1. Open `http://127.0.0.1:3000/search` while signed out. Each result offers **Sign in to save** and a note that filters are not kept during sign-in. Browsing and comparing work without signing in.
2. Sign in at **Participant access** (Saguaro, DOC number **0007A**), then open **Find housing**. Enter a maximum weekly cost of `400`, choose **Program name (A to Z)**, select **Apply filters**, and use **Compare** on Riverbend Transition House.
3. Select **Save** on Canyon Path Residence. The page returns with the same filters, sort and comparison, a **Saved** badge, the message “Saved Canyon Path Residence. It is in your saved programs.” beside the control, which now reads **Remove from saved**, and **Saved programs 1** in the header. Select **Remove from saved** to see the removal message, then save it again. Selecting Save a second time from an older page reports that it was already saved instead of claiming a new save.
4. Select **View program**, then **Save** or **Remove from saved** on the profile page. **Back to results** (or **Back to comparison** when opened from a comparison) keeps the search and comparison.
5. Choose **Saved programs** in the header (or open **My workspace**). The shortlist lists each saved program, newest first, with **Remove**. Select the program name to reopen it. With nothing saved the page says so and links to **Find housing**.
6. Select **Sign out**, sign in again, and the shortlist is still there. Sign in through **Juniper Demo Facility** (a different account) and its shortlist is empty.
7. Keyboard: after Save or Remove, focus stays on that control, and the outcome is read with it. The same works at a 390 px window and with JavaScript off, because every action is an ordinary form post.

A listing that is later unpublished or reaches day 60 without confirmation stays in the shortlist as **Saved program no longer available**, which shows only when it was saved and a **Remove** button, nothing from the listing, its confidential location or its sources. If the listing becomes current again it reopens normally. A listing that is not visible cannot be saved.

Saving stores only the participant, the program-location and the time. Search criteria, household, employment, accessibility and other preferences stay temporary and never reach the shortlist, a URL or a log. Saving grants no inquiry or application permission and contacts no provider. Every save and removal checks the participant session, requires a form token for that exact action and program, and is refused for a missing, expired or signed-out session and for staff, provider or other participants' credentials. The participant session cookie now has path `/` (it was `/participant` outside production) so search and program pages can see it; it stays HttpOnly and SameSite=Strict, and a sign-in or sign-out clears any older `/participant` copy.

### Try fictional DOC workstation sign-in

1. Use the local demo catalog. Set `DEMO_ENROLLMENT_STAFF_PASSWORD` in your untracked `.env` to a separate demo passphrase of 12 to 64 characters, or reuse your existing local staff passphrase. Restart `npm run dev`.
2. Open [the fictional DOC workstation](http://127.0.0.1:3001/professional/sign-in). Enter **coiii@saguaro.example** and your local staff passphrase. The **COIII queue** shows the Saguaro facility and one labeled read-only example.
3. While still signed in, open [the outside connection](http://127.0.0.1:3000/staff/queue) in the **same browser**, keeping the host exactly `127.0.0.1`. Expect **DOC workstation required**. Both ports receive the same session cookie. Only the workstation connection can open the queue.
4. Return to [the workstation queue](http://127.0.0.1:3001/staff/queue) and select **Sign out**. Reopening the workstation queue now requires sign-in.

These two local listeners simulate the approved workstation and an outside connection on one computer. The server selects the context independently of browser input. Any local user of the presentation computer can reach the simulated workstation entry. Real device and onsite-network verification require agency-controlled infrastructure and DOC approval. The workstation URL is printed at startup. `DEMO_WORKSTATION_PORT` defaults to 3001 and can be set to a different available port. The regular app uses `PORT`, normally 3000.

Demo professional credentials and sessions live in memory. Restarting clears the sessions. All database-backed professional accounts require MFA.

Database mode uses a stable `PROFESSIONAL_MFA_KEY` kept outside the database and source control. The standard seed grants no professional sign-in credentials. Configurable professional timeouts remain later work.

### Try professional enrollment and recovery

1. In your untracked `.env`, set `DEMO_PROFESSIONAL_ADMIN_PASSWORD` to a fresh fictional passphrase of 12 to 64 characters. To test administrator recovery, also set a different `DEMO_RECOVERY_OPERATOR_PASSWORD`.
2. Run `npm run demo:professionals`. This opens a separate local instance of the SteadRoute app with disposable fictional accounts. The terminal prints the workstation URL (normally `http://127.0.0.1:3002/professional/sign-in`) and the private folder for this run’s fictional mail. The regular housing app and existing Saguaro console can run alongside it.
3. Sign in as **administrator@fictional-demo.example** with the email and `DEMO_PROFESSIONAL_ADMIN_PASSWORD` only. No authenticator is requested for this one designated demo account. Choose **Manage enrollment and recovery** on the workspace page.
4. Invite **new.supervisor@fictional-demo.example** as **SUPERVISOR · Saguaro**. Open the recipient’s text file in the mailbox folder. In a separate browser profile or private window, open the link and choose a password. With JavaScript off, use the manual code in the file. Sign-in is blocked while the account is pending.
5. In the administrator’s window, reopen enrollment management. Record the fictional facility verification evidence and independent contact, then approve. The supervisor can now sign in at this simulated workstation with their own password and invite COIIIs at Saguaro. To try the provider route, invite a **Platform reviewer** first. Verified reviewers check the program and the representative. A manager grants verified intake or editor access within their program.
6. Choose **Enrollment and account recovery → Request password reset** for the supervisor, or for the administrator. Use the latest local link within 15 minutes. Completing it ends previous sessions, the old password stops working and the link cannot be used again. A supervisor or the administrator then signs in with the new password. For a provider or reviewer, the next sign-in still needs MFA.
7. To try a lost email or authenticator, sign in as the appropriate independent verifier, open enrollment management, record the evidence and independent contact, and select **Authorize recovery**. A replacement address takes effect when its recipient uses the link. Lost-factor authorization immediately ends old sessions and retires the authenticator and recovery codes. The recipient uses the link, chooses a password and pairs a new authenticator on sign-in. To recover the administrator’s email, use the separately configured **operator@fictional-demo.example** account, which keeps MFA. The designated administrator has no authenticator to recover.

The password-only exception belongs to the server-designated administrator account and fictional facility staff at this local demo workstation. It does not apply to any other administrator, the operator, providers, reviewers, production, or database mode, and nothing sent by the browser can enable it. Only addresses at `fictional-demo.example` are accepted. The person running the presentation controls the local mailbox files and switches browser profiles to play different recipients. Invitation links last 24 hours. Reset and assisted recovery links last 15 minutes. Accounts, proofs and sessions reset when the process exits. The private text files are local previews and old links cannot be used in a new run. No external mail is sent. `pglite-prisma-adapter@0.7.2` is pinned for development so the demo exercises the Prisma models and migrations against the existing in-process PGlite engine. Real email delivery and independent verification of real professionals require separate integrations and authorization.

### Try facility staff workspaces

These workspaces run inside the same fictional enrollment demo (`npm run demo:professionals`). Use separate browser profiles or private windows for each person. All names, facilities and queue items are fictional.

1. Follow steps 1 to 5 of **Try professional enrollment and recovery**: sign in as the administrator with email and password, invite **new.supervisor@fictional-demo.example** as **SUPERVISOR · Saguaro**, and approve after the recipient sets a password.
2. Sign in as the supervisor. The workspace lists only what the current assignments allow: **Facility coverage and authorizations · Saguaro** and enrollment management. Open the coverage page. It shows the minimum staff identity and assignment status for the Saguaro facility. The seeded fictional staff cannot sign in.
3. Choose **Invite a COIII and review enrollment** and invite **new.officer@fictional-demo.example** as **COIII · Saguaro**. In a third profile, open the recipient’s mail file and set a password. Sign-in is refused while access is pending. As the supervisor, approve the verification.
4. Sign in as the COIII. The workspace opens straight to the **Saguaro** work queue because that is the only authorized facility. The queue shows one read-only fictional example, labeled as a demonstration. A facility without an example shows an empty queue. With the COIII session, edit the address to open **/staff/coverage/** plus the same facility ID: the response is “This workspace isn’t available”. Another facility’s ID or a supervisor-only page is refused the same way.
5. As the supervisor, open **Suspend access** for the COIII. Submit with the reason blank to see the validation message, then enter a reason and submit. The COIII’s next click or reload shows “Your session ended”, and signing in again is refused. Their other assignments, if any, stay active.
6. Open **Restore access**. Restoration needs a reason and the explicit authority confirmation checkbox. Submit without the checkbox to see the message, then confirm. The page lists who suspended and restored, when and why. The COIII can sign in again. Restoring never reclaims work handed off during the suspension.
7. In the administrator’s profile, choose **Facility supervisor access** to suspend and restore a supervisor the same way. Supervisors cannot change other supervisors or themselves, and no one can change their own assignment.

These pages show no applications, drafts, messages, attachments or participant identities, and supervisor or administrator status grants none. Transfers, task claiming and handoff, identity corrections and account-level suspension are not built. The additional `access_assignment_changes` history table is append-only (checked on the in-process PGlite engine only). Participant permission management is described next.

### Try participant inquiry and application permissions

This also runs inside `npm run demo:professionals`, with separate browser profiles for each person. Participants and facilities are fictional. In this demo only, the script sets the fictional **Saguaro** facility setting to inquiries on and applications **off**, and Mesquite to both on, because facility-wide settings management is not built. Fictional **Participant A** starts at Saguaro with inquiries on and applications off, and **Participant C** has a pending account.

1. Follow **Try facility staff workspaces** steps 1 to 4 so a Saguaro supervisor and an approved Saguaro COIII exist. Sign in as the COIII. They go straight to the queue and have no link to participant permissions. Editing the address to **/staff/capabilities/** plus the Saguaro facility ID returns “This workspace isn’t available”: a COIII assignment alone does not carry this authority, and neither does a supervisor or administrator role.
2. As the supervisor, open the Saguaro coverage page. Under **Participant permission management**, open **Authorize permission management** for the COIII. Submit with the reason blank to see the validation message, then enter a reason and submit. The page records who authorized, when and why.
3. Sign in as the COIII again. The workspace list now includes **Participant permissions · Saguaro**. Search **Participant A** (or DOC number **000417A**; a DOC number must match exactly). Results show name, DOC number, primary COIII and account status only, for participants currently at this facility. Nothing is typed into the address bar.
4. Open **Manage permissions**. New inquiries and new applications appear separately, each with the participant’s own permission, the facility setting and whether a new one could be started now. Applications read **Not available**: the facility setting is off.
5. Turn **new applications** on with a reason. The change saves, but the page says new applications are still not available, because an individual permission cannot override a disabled facility setting. Inquiries are unchanged. Then turn **new inquiries** off. Applications stay on. The history lists each change with who, when, the before and after values and the reason.
6. Open the same participant in two COIII windows. Change inquiries in one, then submit the older window. It is refused with “This change was not made” and the current values, and nothing is overwritten.
7. Search **Participant C**, which has a pending account. Turning a permission on is refused because the account is not active. A participant with no record at the facility reads **Off · nothing set at this facility yet**.
8. As the supervisor, **Revoke permission management** with a reason. The COIII’s next request to the participant page is refused and their queue still works. Suspending the COIII’s assignment also blocks the next action. The authorization is recorded on the assignment, so a restored assignment can use it again unless the supervisor revoked it.

Enabling a permission is not consent. It grants no access to drafts or applications, no review authority, no provider participation and no permission to deliver anything, and turning one off never deletes drafts or removes permitted existing responses or withdrawal. Inquiries, applications, drafts, assistance, transfers and facility-wide settings management are not built, so no actual inquiry or application exists yet. `src/capabilities/effective.js` is the reusable check that later work must combine with the consent, review, provider and form gates. The history, delegation and revision rules are in `prisma/migrations/20261206120000_capability_delegations` and are checked on the in-process PGlite engine only.

### Try provider workspaces and colleague access

This also runs inside `npm run demo:professionals`, with a separate browser profile for each person. Provider accounts keep MFA, so you need an authenticator app (or any time-based code tool) for the reviewer, manager, editor and intake accounts. Keep each person's eight recovery codes: a code replaces the authenticator code for one later sign-in. All names and programs are fictional.

1. Sign in as **administrator@fictional-demo.example** (password only), open **Manage enrollment and recovery** and invite **new.reviewer@fictional-demo.example** as **Platform reviewer**. Open the mail file for the recipient, set a password in a second profile, then approve the verification as the administrator.
2. Sign in as the reviewer. Pair the authenticator with the setup key shown and save the recovery codes. The workspace lists enrollment management and **Restore provider access**.
3. As the reviewer, invite **new.manager@fictional-demo.example** as **provider manager · Canyon Path Residence**. In a third profile set a password (sign-in is refused while access is pending), then, as the reviewer, record the evidence and approve. The manager signs in and pairs an authenticator. Their workspace lists **Program workspace · Canyon Path Residence** and nothing else.
4. Open the program. The overview shows whether provider interactions are available and links only to **Colleague access**. Editing the address to **/provider/programs/** plus the program ID followed by **/intake** or **/listing** returns “This workspace isn’t available”: a manager role alone grants no intake or listing access. Another program's ID is refused the same way.
5. Open **Colleague access**. It lists everyone with a provider role for this program, including the seeded fictional Canyon Path staff, who cannot sign in. Choose **Invite a colleague and approve their role**: only this program's listing editor and intake staff roles are offered. Invite **new.editor@fictional-demo.example** as the editor and **new.intake@fictional-demo.example** as intake staff. Each recipient sets a password from the mail file, and sign-in is still refused. The reviewer then verifies each person (**Approve verification**), and sign-in is still refused until the manager chooses **Grant verified role**.
6. Sign in as the editor. They go straight to the program and see only **Listing responsibilities**: the published listing and its freshness dates, with its freshness dates and a link to draft changes (see the draft walkthrough below). Opening the intake or colleague URL is refused. The intake staff account sees only **Intake responsibilities**, an honest empty state, and no listing page.
7. As the manager, open **Suspend access** for the editor. Submit with the reason blank to see the validation message, then give a reason. The editor's next click shows “Your session ended” and signing in is refused. The row shows who suspended, when and why, and offers no restore control. Invite the editor's address again: no new mail file appears, because an invitation cannot restore suspended access.
8. As the reviewer, choose **Restore provider access**. The suspension is listed with its reason. Submit without the confirmation to see the message, then confirm the authority check. The editor can sign in again and has only the listing role. The page keeps the history of who suspended and restored, and why. Only a designated reviewer can restore: the manager, the administrator and the suspended person cannot, and nobody can restore their own access.
9. The colleague list also shows a seeded organization-wide fictional manager. A manager whose assignment is for one program cannot suspend it, because that is wider than their own scope. Nobody can suspend their own access.

**What “active verified representation” means here.** A program's representatives are accounts holding a current provider assignment (manager, listing editor or intake staff) that was granted through verification (an attributable grant with its verification reference) for that program or its organization, with an active, email-verified account and an active organization. Each role keeps its own separate permissions; representation grants none. `src/provider/representation.js` is the one reusable check. When none remain, provider interactions (inquiries, applications, offers) read **Not available**, and the reviewer page lists the program. The program stays searchable, its listing and freshness dates are unchanged, and no hold is placed. The seeded fictional managers count as representatives, so this demo cannot reach that state through the interface; the automated tests cover it with controlled fixture changes.

Not built yet: policy and form editing, inquiries, applications, offers and communications, so no provider can see or act on applicant content, and the notifications that should tell reviewers about a paused program. The additional history rules (a manager suspends, a designated reviewer restores, nobody changes their own assignment) are in `prisma/migrations/20261208120000_provider_assignment_authority` and are checked on the in-process PGlite engine only.

### Try provider listing drafts

Run inside `npm run demo:professionals` after the provider walkthrough above, signed in as the listing editor (a manager alone, or intake staff, is refused). All records are fictional.

1. Open **Listing responsibilities** and choose **Start a draft for Bullhead City**, then **Start a draft from version 2**. The page says **Pending changes. Not published.** Participants, search and comparison still show version 2; starting a draft changes nothing public.
2. Change the overview, the phone number or the website. Choose **Confirmed** for the recurring cost and leave the amount blank: the error says a blank amount is not zero, the error link moves focus to the field, and your other entries are kept. Enter **180**, billed **Per week**, charged **Per person**, and **Save draft**. The change list shows the published and proposed values side by side, **Proposed change, not published**, who proposed it and when.
3. Leave and reopen the draft (or sign in as a second editor): the saved values and attributions are there. Change a field back to its published value and its proposal disappears.
4. With two browser windows on the same draft, save in one, then save in the other: the second is refused with **Nothing was saved**, shows the saved values beside yours, keeps your entries, and saves over the newer draft only after you tick the confirmation.

Drafts copy the published listing's facts and sources and edit only the overview, public phone and website, the mandatory recurring cost and upfront costs. They never publish, never renew the last confirmation, never change program participation, and the public catalog reads only published versions. A draft is sent for review as described in the next walkthrough. Not built: discarding or withdrawing a draft, policy editors, form authoring and optional AI drafting. The draft rules are in `prisma/migrations/20261209120000_provider_listing_drafts` and are checked on the in-process PGlite engine only.

### Try publication review

Run inside `npm run demo:professionals`, with a separate browser profile for the editor and for a **designated reviewer** (a different person: nobody decides their own submission). All records are fictional.

1. As the editor, start a draft, change the recurring cost (for example **180**, **Per week**, **Per person**) and **Save draft**. Under **Submit for review**, choose **Submit for review** with nothing entered: each missing entry is named and the error links move focus to the field. For every changed field the editor says what supports the new value (provider confirmation, public web page or public document), describes the source, adds a public web address for a public source, and dates it (YYYY-MM-DD, within 60 days, not in the future). Tick the accuracy attestation and submit. The draft reads **In review. Locked against editing.** and the save form is gone; participants, search and comparison still show the published version.
2. As the reviewer, open **Publication review** (from the workspace or the listing pages). The queue lists the submission. Open it: it shows who submitted what and when, the base version beside the proposed values, the evidence recorded for each proposed value, what is still **Not yet confirmed**, the **recorded reentry acceptance** with its conditions, who recorded it and what supports it, and what publication would do to the listing's freshness date. Under **Exact version being reviewed** it also shows, read-only, every fact of that version: editable and unchanged details, the typed policy and filter values, unknowns, provenance and the sources. Evidence copied from the base version never counts as support for a changed value, and evidence only counts while it is still current: if it ages past 60 days while a submission waits, publication is refused and the reviewer returns it so the editor can record replacement evidence (the earlier record is kept).
3. Choose **Approve publication** without ticking the checks: nothing is published and each missing check is named. Choose **Return for changes** with the reason blank: it is refused. Give a reason and return it. The editor's draft page shows the reason, the draft is editable again, and the review history keeps the submission and the decision.
4. As the editor, change the amount, save, and submit again: the earlier evidence was for the old value, so new evidence is required, and the reviewer sees the earlier record only as history.
5. As the reviewer, confirm each required check (identity, Arizona location, category, reentry acceptance, legitimate contact or source, and the changed information with its evidence) and **Approve publication**. Each check can be confirmed only when the listing's structured data supports it; the wording of a listing never stands in for it. In particular, reentry acceptance must be recorded as accepted (or accepted with conditions) with a reviewer and support; a recorded refusal, an unknown or no record blocks publication, and a reviewed statement that reads like acceptance is not a substitute. The new version replaces the old one in one step. Search, the profile and comparison now show it and nothing else.

Publishing never renews the listing's confirmation by itself: the date carries forward from the base version, unless a provider-managed listing's editor also confirmed the whole listing when submitting, or a reviewer completes the optional whole-listing review of a research listing. Either whole-listing step is made against the read-only exact version shown just above it: the form carries a digest of that version and revision, and if anything shown changed since the page was read, it is refused and must be confirmed again. A listing already past its 60-day date cannot have changes published, because reinstatement checks are not built. Submitting and reviewing never change participation, inquiry or application settings and never turn a research listing into a participating provider. Not built: discarding or rebasing a draft whose base version moved, reinstating an expired listing, notifications to reviewers or editors, policy editors (so nothing in the application yet edits the typed reentry acceptance value), form authoring, AI drafting and scheduled reminders. The rules are in `prisma/migrations/20261210120000_listing_publication_review` and `prisma/migrations/20261211120000_listing_publication_review_repairs` and are checked on the in-process PGlite engine only.

### Try fictional staff-assisted activation and reset

1. Sign in at the fictional DOC workstation as described above.
2. From the COIII queue, choose **Open fictional participant access console**. Enter Saguaro participant DOC number **0010B**, choose **Activate account**, confirm fictional identity verification, and select **Issue code**.
3. Open [Participant access](http://127.0.0.1:3000/participant) in a separate browser window, choose **Saguaro Demo Facility sign-in**, then **Activate with a staff code**. Enter **0010B**, the code, and a passphrase of your own choosing. Sign in with it.
4. In the staff console, issue a **Reset password** code for **0010B** after confirming identity again. In the participant window use **Reset with a staff code** and choose a new password. The previous session and password stop working. Sign in with the new password.

Activation codes last 24 hours and reset codes last 15 minutes. A replacement cancels the previous code, and five incorrect attempts close that code. The fictional staff console requires the signed-in COIII’s current facility assignment and the approved demo workstation connection. Restarting the demo resets the fictional account and code state.

Password selection uses an offline list of common and breached passwords. The bundled file stores sorted 16-byte SHA-256 prefixes of 9,916 unique entries from [SecLists at `081acf4`](https://github.com/danielmiessler/SecLists/blob/081acf4308a0822a92d90fbb044f8393985f00ee/Passwords/Common-Credentials/xato-net-10-million-passwords-10000.txt), normalized with NFKC, trimming and lowercasing. The scope is this snapshot, with no lookup against an external service. The license is in `src/auth/common-passwords.LICENSE.txt`.

### Requirements

- Node.js 24.11 or later on the 24.x line (Maintenance LTS until April 30, 2028) or 26.x (Active LTS). Tested on 24.18.0. The generated Prisma client is TypeScript that Node loads through built-in type stripping, so older Node versions will not work.
- npm 11. `.npmrc` enforces exact version pins and the Node engine range.
- An authorized PostgreSQL development database for database commands (Neon is the approved hosting direction). The web app starts without one.
- Google Chrome for `npm run test:browser`, or set `CHROME_PATH` to another Chromium-based browser.

### Setup

```sh
npm install            # also runs `prisma generate` (output: src/generated/, untracked)
cp .env.example .env   # optional for the web app; required for database commands
```

Put real values only in the untracked `.env` file or the host's environment variables. Configuration errors stop startup with a message that names each variable but never prints its value.

### Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start with automatic restart on file changes (`node --watch`). Uses the fictional demo catalog unless `CATALOG_SOURCE=database`. |
| `npm start` | Start the server (documented entry point: `src/server.js`). Default `http://127.0.0.1:3000`. |
| `npm run check` | Syntax-check project files, validate the Prisma schema and run `npm test`. |
| `npm test` | Unit, HTTP, search, log-privacy, seed and migration-rule tests. The migration rules run on the in-process PGlite engine (PostgreSQL compiled to WebAssembly); no database service or browser is needed. |
| `npm run test:browser` | Keyboard, search-journey and responsive-layout checks in Chrome at 320, 390, 768 and 1280 px. Screenshots go to `test-results/browser/` (untracked). |
| `npm run test:db` | Prisma-level database tests against a real PostgreSQL database. Runs only when `TEST_DATABASE_URL` points to a disposable, already-migrated database; otherwise every test is reported as skipped. |
| `npm run prisma:validate` / `npm run prisma:generate` | Validate the schema / regenerate the client. |
| `npm run db:migrate` | Apply committed migrations (`prisma migrate deploy`). |
| `npm run db:migrate:status` | Show migration status. |
| `npm run db:seed` | Upsert the fictional development records (safe to run repeatedly). |
| `npm run db:verify` | Read-only check of the seeded records and key invariants. Prints names, DOC numbers and roles only for the seed's own fictional records; anything else appears only as a count and fails verification. |

Database workflow against an authorized development database: `npm run db:migrate`, `npm run db:seed` (twice is fine), then `npm run db:verify`. The seed refuses to run when `NODE_ENV=production` or when the database already holds records not marked fictional, and it never deletes data. Every seeded grant is attributed: a fictional administrator (no credentials; stands in for the controlled setup command, which is not built yet) grants supervisors and the reviewer, who grant the rest. For `npm run test:db`, first migrate the disposable test database (`DATABASE_URL=<test url> npx prisma migrate deploy`), then set `TEST_DATABASE_URL`.

Search criteria travel only in POST bodies, which are never logged; server logs record request paths without query strings, and search result pages are sent with `Cache-Control: no-store`. Error logs keep the error name, code, call-site frames and a reference shown on the error page, never the error message.

### Health response

`GET /health` reports only checks the process performs. Today that is the database: `skipped` when `DATABASE_URL` is unset, `pass` after a `SELECT 1` succeeds, or `fail` with HTTP 503. Storage, email, scanning and scheduled jobs do not exist yet and are not listed.

### Layout

- `src/` server code: `server.js` (entry), `app.js` (Express app factory), `config.js`, `db.js`, `log-safety.js`, `routes/` (search, program profiles, health, closed areas, staff and provider workspaces), `participant/` (saved programs), `provider/` (provider workspaces and the shared representation check), `staff/` (facility workspaces and the shared transaction runner), `middleware/`, and `catalog/` (search and sort rules in `search.js`, program profiles in `profile.js`, the day-60 freshness rule in `freshness.js`, cost conversion in `costs.js`, distance in `geo.js`, demo reference points, the shared listing shape, the demo and database catalog sources, and display text in `format.js`).
- `views/` EJS pages and partials. `public/` static assets served at `/assets` (CSS, icon and `js/search-form.js`).
- `prisma/` schema, migrations, fictional seed (`seed-data.js`, `seed-apply.js`, `seed.js`). `scripts/` syntax check and seed verification (`scripts/lib/seed-report.js`). `test/` automated tests.
- `private-storage/` (untracked) is the default private file directory. Configuration rejects any location physically inside `public/` or `views/`, following symbolic links and Windows junctions, and checks again after creating the directory.

### Dependencies

| Package | Version | Why |
| --- | --- | --- |
| express | 5.3.0 | Approved web framework; current 5.x release with October 2026 security fixes. |
| ejs | 7.0.2 | Approved templating; same long-time maintainer; includes the v6 prototype-pollution mitigation. |
| helmet | 8.3.0 | Maintained security headers. The Content Security Policy is configured explicitly rather than relying on defaults. |
| otpauth | 9.6.0 | Generates and verifies standard time-based authenticator codes. The lockfile pins its only dependency, `@noble/hashes` 2.4.0. [OTPAuth documentation](https://hectorm.github.io/otpauth/classes/TOTP.html) |
| @prisma/client, @prisma/adapter-pg | 7.10.1 | Approved ORM. Prisma 7 requires a driver adapter; `adapter-pg` uses `pg`. |
| prisma (dev) | 7.10.1 | Schema, migrations, client generation. The CLI's `latest` npm tag points to an 8.0 release candidate; the stable 7.x release is pinned deliberately. |
| playwright-core (dev) | 1.64.1 | Drives the installed Chrome for keyboard/layout checks without downloading browsers. |
| @electric-sql/pglite (dev) | 0.4.3 | Runs the migration's integrity rules in `npm test` without a database service. Same version Prisma already installs, so only one copy exists. Not a substitute for real PostgreSQL. |

No `dotenv` (Node's `--env-file-if-exists` and `process.loadEnvFile` are stable in Node 24), no test framework (built-in `node:test`) and no nodemon (`node --watch`).

## Project chats and coordination

The repository lives at `C:\Users\amber\Desktop\Projects\SteadRoute`, kept separate from the professional portfolio. The old `SteadRoute_Coding_Starter.zip` transport copy is ignored by Git; do not extract it over the current files. Two focused chats work on the project:

- **SteadRoute Build and Prompts:** concise task prompts, code, tests, reviews and milestone status.
- **SteadRoute Stakeholder Outreach:** email drafts, interview preparation and feedback notes.

Use `docs/BUILD_STATUS.md` to continue development and `docs/STAKEHOLDER_FEEDBACK.md` to hand feedback to the Build chat. Treat this as a coordination process, not an automatic synchronization guarantee.

## Files

- `AGENTS.md`: durable coding instructions and product boundaries.
- `CLAUDE.md`: imports the shared instructions for Claude; explicitly omits prompt-history maintenance.
- `docs/WORKFLOW.md`: prompt format, model/effort recommendations, testing, Git checkpoints and cross-tool handoffs.
- `docs/PRD.md`: searchable export of the full approved PRD v0.6, preserving section order and tables.
- `docs/reference/SteadRoute_PRD_v0_6.docx`: unchanged approved local reference.
- `docs/wireframes/`: fifteen accepted screen figures.
- `docs/DECISIONS.md`: clarifications after v0.6 and unresolved external validation.
- `docs/BUILD_PLAN.md`: full-scope implementation milestones and evidence gates.
- `docs/BUILD_STATUS.md`: current state and next task.
- `docs/STAKEHOLDER_OUTREACH.md`: consolidated contacts, personalized/general email drafts, shareable overview and provider/DOC questions.
- `docs/outreach/SteadRoute_Stakeholder_Overview.pdf`: the prepared one-page email attachment.
- `docs/STAKEHOLDER_FEEDBACK.md`: outreach attempts, interview findings and change-review template.
- `docs/BUILD_HANDOFF.md`: continuing Build & Prompts workflow, default tool roles and handoff contract.
- `docs/design-concepts/`: three interactive visual concept previews for the later owner selection.
- `prompts/01-foundation.md`: the milestone 1 implementation prompt.
- `prompts/00-visual-concepts.md`: retained concept-creation reference; the existing previews will be reviewed after the working core journey.
- `prompts/02-stakeholder-outreach.md`: initialize the separate outreach chat.

Stakeholder nonresponse is not a development dependency. Continue the approved build with documented assumptions, meaningful tests and fictional demonstration records; real deployment and claimed validation retain their actual evidence/authorization requirements.

## Build sequence

See `docs/BUILD_PLAN.md` for the full sequence. Amber chose Wayfinder and deferred restyling while feature work continues. Personal saves depend on participant sign-in. The active implementation writer and verified results are in `docs/BUILD_STATUS.md`.
