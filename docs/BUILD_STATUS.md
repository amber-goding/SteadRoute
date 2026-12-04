# Build status

Updated December 3, 2026.

## Current handoff

Milestone 2, slice 5 (employment filters) is ready for the owner checkpoint on `codex/policy-filters-employment`, based on `d4f527f`. The unrelated `outputs/` folder is outside the checkpoint.

**Independent verification after the wording fix.** Codex checked the filter hint and results note against the reviewed research listings. All 28 focused employment unit and HTTP tests and 8 focused browser tests passed. The broader suite and local database results below predate the wording fix.

**Independent Codex review.** `npm run check` passed 408/408 (58 syntax checks and valid schema). `npm run test:browser` passed 71/71. On disposable PGlite all five migrations applied, 23/23 targeted Prisma tests passed, and two seed runs passed verification. Eight additional HTTP searches agreed across the demo and migrated database. Real PostgreSQL remains unverified.

**Results-page wording repaired (December 3).** The note and the panel hint no longer say a choice is “confirmed by the program”, which a reviewed research listing does not imply (PRD section 8). The results note now reads “An employment match needs confirmed information in the reviewed listing for every choice you made.” and the panel hint “A program matches only when its reviewed listing has confirmed information for every choice.” Checked by filtering for Employment assistance on the demo catalog: Riverbend Transition House and Mesa Grove House both appear, both marked “Reviewed research listing”, each showing “Available Employment referrals.”, and the page contains no “confirmed by the program”. `node --test test/employment-filter-routes.test.js` (PowerShell): 12/12 pass, with the new assertions. The full suite, browser tests and stand-in checks were not rerun after this wording change; the earlier results above predate it. Changes are unstaged.

Existing milestone 0 previews are preserved for the later visual selection. Open [the local review page](design-concepts/index.html).

## A walkthrough to try (one browser walkthrough)

Run `npm run dev` and open `http://127.0.0.1:3000`. If a dev server is already running there, restart it; the code changed. The same journey is automated in `test/browser/employment-filters.test.js` (keyboard only, desktop and 390 px, JavaScript on and off).

1. Enter **86442**, choose **Within 25 miles** and select **Search programs**. Four fictional programs appear.
2. Type **0** in **Work, in days** and select **Apply filters**. Canyon Path and Desert Crossing remain: work may begin immediately at both. Desert Crossing's card shows "May begin immediately" with "Overnight shifts require staff approval." beside it, and no flag.
3. Open **Employment** (Tab to its summary, press Enter), tick **Overnight shifts** and apply. Nothing matches, because no program has confirmed overnight shifts. The counted choices include "Also show programs whose employment details are not confirmed (2 published programs)".
4. Tick **Also show programs whose employment details are not confirmed** and apply. Canyon Path and Desert Crossing appear, each flagged "Employment details not confirmed for overnight shifts." Desert Crossing's "Overnight shifts" row reads "Depends on conditions" with its approval note; its work start is confirmed and unflagged.
5. Select **View program** on Desert Crossing. Under **Daily rules**, "Entry and work shifts" lists the job-required rule, evening, overnight, weekend and variable shifts; **Services and accessibility** lists "Employment support". The page never shows your choices. Select **Back to results**: the same two programs, the work wait, the shift choice, the inclusion box and the open disclosure return, and focus lands on Desert Crossing's card.
6. Optional: clear **Work, in days** and untick **Overnight shifts**. Tick **Employment assistance** and apply. Mesa Grove and Riverbend match because their reviewed listings show employment referrals. For the job-training check, clear employment assistance, tick **Job training** and apply. No programs match.

Manual: I inspected the rendered desktop results page and the 320 px panel screenshots (`test-results/browser/`, untracked): the panel, hints, flags, card rows and applied summary read correctly and nothing overflows. No screen reader, physical tablet or volunteer test was run.

## Slice 5 outcome

- **Typed, version-scoped employment facts** (PRD sections 10 and 16). The additive migration `20261203210000_listing_employment_facts` holds one row per listing version and topic, each AVAILABLE, NOT_AVAILABLE, CONDITIONAL (with a note) or UNKNOWN (a missing row is unknown):
  - entry: `ENTRY_WITHOUT_JOB` (AVAILABLE: a job is not required before entry; NOT_AVAILABLE: a job is required);
  - shifts: evening, overnight, weekend and variable;
  - services: employment assistance and job training.

  When work may begin is **not** a new topic: the existing Work waiting period keeps that rule and its filter. The only constraint is the note rule (unknown rows have none, conditional rows need a visible one). Committed migrations, reviewed statements and fictional labels are unchanged.
- **The request.** Eight checkboxes in a collapsible **Employment** section: enter without a job; evening, overnight, weekend and variable shifts; employment assistance; job training; and **Also show programs whose employment details are not confirmed**. Nothing is typed, so there is nothing to mistype.
- **Matching uses typed values only.** Every selected choice needs a confirmed AVAILABLE fact. A confirmed NOT_AVAILABLE always excludes, even with unconfirmed details included. Unknown or conditional facts need the inclusion box, and each included card is flagged naming only what remains unconfirmed ("overnight shifts"). Notes (conditions, exceptions) are shown beside the fact and never matched. Entry, shifts and the Work wait are independent; assistance and training are independent.
- **Integration.** Apply, Cancel, validation (typed choices and last results kept beside any other field's error), counted broadening (include unconfirmed details, and remove each requirement separately), sorting and the profile round trip carry the choices. Cards show a row for each selected topic; profiles gain "Entry and work shifts" (Daily rules) and "Employment support" (Services) beside the preserved reviewed wording. The applied summary reads "Employment: entry without a job", "Shifts needed: …", "Employment support: …".
- **Temporary.** Choices live only in the POST body and the hidden applied field. They are not in URLs or logs (tested), searching only reads (tested with a read-only stand-in), and profiles render program facts only. No saved profile, application or provider message exists to receive them.

## Implementation choices in this slice (for review)

1. **Entry is stored as what the program accepts** (`ENTRY_WITHOUT_JOB`), so every topic reads the same way (AVAILABLE meets a need, NOT_AVAILABLE confirms it cannot). The card and profile label it "Job required before entry": "Not required: you can enter without a job" or "Required before entry".
2. **No numeric limits**, so the table needs no limits CHECK. Exceptions live in notes, which are displayed but never matched. An AVAILABLE fact with an exception note therefore matches; the exception is visible on the card.
3. **Seed rows only where a reviewed statement supports them** (four rows): Desert Crossing's overnight shifts are CONDITIONAL ("Overnight shifts require staff approval."); Riverbend's and Mesa Grove's "Employment referrals" are stated as EMPLOYMENT_ASSISTANCE. Treating referrals as assistance is a judgment for review. Referrals are not training, so no listing states training (Mesa Grove has one explicit UNKNOWN row). The seed test ties each stated row to the same version's reviewed wording.
4. **Request limits re-measured, unchanged.** The largest valid form is 30 fields (31 with an invalid Just me; limit 32); the saved search is 512 characters, or 976 in the worst case of an 80-character two-byte place (limit 1,000); the body is 1,163 bytes, or 2,407 worst case (limit 4 KB). It fits, but the margins are thin: the next filter group will need the limits raised deliberately.
5. **The employment section is a native disclosure**, closed until used and opened when it holds a choice, like the household section.
6. **Existing tests changed only where they hard-coded the old shapes:** the profile row shape, the form values, the table count (18), and the family browser test's disclosure locator (now excludes the employment disclosure).

## Changed paths since `d4f527f`

- **New:** `prisma/migrations/20261203210000_listing_employment_facts/migration.sql`, `src/catalog/employment.js`, `test/catalog-employment.test.js`, `test/employment-filter-routes.test.js`, `test/browser/employment-filters.test.js`.
- **Modified:** `prisma/schema.prisma`, `prisma/seed-data.js`, `prisma/seed-apply.js`, `scripts/lib/seed-report.js`; `src/catalog/search.js`, `format.js`, `listing-record.js`, `profile.js`, `demo-catalog.js`, `database-catalog.js`; `src/routes/search.js` and `programs.js`; `views/partials/policy-filters.ejs`, `result-card.ejs`, `views/results.ejs`, `views/program.ejs`; `README.md` and this file; tests `catalog-profile`, `catalog-waits`, `migration-constraints`, `seed-data`, `seed-report`, `db/foundation` and `browser/family-filters`.

## Verification (commands actually run on the final code)

All runs used PowerShell from `C:\Users\amber\Desktop\Projects\SteadRoute`, after `npx prisma generate` (the generated client was stale until then, and every Prisma test failed against it).

- **`npm run check`:** 58/58 files pass syntax checking, the schema is valid, and `npm test` passes **408/408** (0 failed, 0 skipped), up from 365:
  - 16 unit tests (`catalog-employment`): normalization and unknown handling; conditions kept beside facts; every choice needed; inclusion and flags naming only the unconfirmed part; **Desert Crossing's immediate work with approval-only overnight shifts unconfirmed**; entry independent of work start; several required shifts; assistance versus training; typed facts only; parsing; the applied round trip; the largest combined form; broadening; wording;
  - 12 HTTP tests (`employment-filter-routes`) on the demo and on fictional test records, including the largest form through a profile and back, and no choices in logs;
  - 11 migration rules for the note rule, duplicates and missing versions;
  - 3 seed consistency tests; the older tests above were adjusted.
- **Mutation check (scratchpad, not committed):** 15 deliberate defects (conditional or unknown counted as a match, a refusal not excluding, the inclusion box ignored or not carried, entry tied to the Work wait, assistance satisfied by training, flags without names, notes dropped, superseded rows used and others) were each caught by the new tests; none survived.
- **`npm run test:browser`:** **71/71** in headless Chrome, up from 63. Four keyboard-only journeys (1280 and 390 px, JavaScript on and off) follow the walkthrough, including opening the disclosure with Enter, the pending-change status only with JavaScript, the profile not echoing the choices, and Back to results restoring them with focus on the card. Layout checks of the open section at 320 and 1280 px (no overflow, targets at least 44 px), a navigation audit with no choices in any URL, and no external requests or console errors.
- **Database tests without a database:** `node --test "test/db/*.test.js"` skipped **45** (4 new). `npm run test:db` still cancels because the local `.env` holds a placeholder `TEST_DATABASE_URL` (see Known gaps).

Database checks on a freshly started stand-in, stopped afterwards (PGlite 0.4.3 over `pglite-socket`, Prisma 7.10.1, two new in-memory databases on localhost ports 55432 and 55433, one pg connection per pool):
- `prisma migrate deploy` applied all five migrations to both.
- **23/23 affected Prisma tests pass** (search catalog, profiles, waits, family, employment and seed report), including 4 new: database and demo give identical employment facts and results for five requests; fictional rows written through Prisma prove entry independent of start timing, several shifts, assistance versus training and refusals that exclude even with unconfirmed included; only the displayed version's facts apply; five invalid notes and a duplicate topic each fail the named constraint.
- `prisma db seed` twice, then `scripts/verify-seed.js` (with the one-connection preload): idempotent (4/4 employment rows, 4 in the table; 8 family facts and 10 waits unchanged) and verification passed.
- **Demo and database parity over HTTP:** with `CATALOG_SOURCE=database` on port 3126, **36 of 36** searches were identical card by card to the in-memory demo (the earlier 24 plus 12 employment cases, including the largest combined form).

## Known gaps and limitations

- **Pre-existing test sensitivity.** Two `test/config.test.js` cases fail when Node starts with a lowercase drive letter in the working directory (`c:\…`, as the Bash tool does). They pass from PowerShell (`C:\…`). Unrelated and unchanged.
- **No real PostgreSQL run.** Nothing has run against real PostgreSQL or Neon. The older constraint tests in `npm run test:db` still share one client and have not run on the stand-in.
- **`npm run test:db` and the local `.env`.** The untracked `.env` holds a placeholder `TEST_DATABASE_URL`, so `npm run test:db` cancels rather than skips. Remove that line or point it at a disposable database. The untracked file was not edited.
- **Thin request-limit margins.** 976 of 1,000 saved-search characters and 31 of 32 fields in the worst case; the next filter group must raise the limits, and the tests that use 1,100 characters and 40 fields as "oversized" examples with them.
- **No positive entry, evening, weekend, variable or training match in the demo.** The seed states only what its reviewed wording supports; fictional test records cover the rest.
- **Exceptions are notes.** A confirmed fact with an exception note matches; the exception is shown but not evaluated. Provider and reviewer editing (milestone 4) must decide when an exception should be CONDITIONAL instead.
- **Typed facts and reviewed statements are entered separately.** The seed test keeps fixtures aligned; milestone 4 editing must keep them consistent.
- **Remaining policy groups:** transportation, accessibility and financial assistance; then comparison and saves.
- **Family limits carried forward:** combined-household facts must be entered explicitly, and a program covering only part of a child age band is only ever unconfirmed.
- **No SQL push-down.** Filters run in the application after the publication query.
- **A long filter panel.** Both sections are collapsible, but the panel is still long on narrow screens; provisional styling.
- **Workflows not built:** questions, applications, saves, reporting and sign-in.
- **POST trade-offs.** Results and profiles opened from results cannot be bookmarked, and reloading asks to resend the form.
- **Seeded fixtures expire in a database** on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI).
- **Browser coverage** is desktop Chrome emulation only.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Owner checkpoints the reviewed changes on `codex/policy-filters-employment`. Suggested commit message: `Add employment filters`.
2. Next milestone 2 slices: transportation, accessibility and financial assistance (raise the request limits deliberately), then comparison of up to three programs. Saves depend on sign-in (milestone 3).
3. Real database evidence: configure an authorized development database and a disposable test database, then run `db:migrate`, `db:seed` twice, `db:verify`, `npm run test:db` (45 tests) and the app with `CATALOG_SOURCE=database`.

Not authorized by this slice: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
