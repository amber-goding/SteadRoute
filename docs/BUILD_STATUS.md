# Build status

Updated December 3, 2026.

## Current handoff

Milestone 2, slice 3 (waiting-period and intake filters) is ready for the owner to commit on `codex/policy-filters-waits-intake`, based on `644c1af`. The unrelated `outputs/` folder is outside the checkpoint.

**Independent review after repairs, December 3.** Codex reran `npm run check` (50 files, valid schema, 304/304 tests), `npm run test:browser` (55/55), and the affected Prisma tests on fresh PGlite (13/13). Confirmed the inclusive 10-day boundary, the keyboard journey through errors, Apply, Cancel and profile return, 366-day storage and matching, and the indefinite label with its note. All three migrations applied, two seed runs and verification succeeded, and 14 HTTP cases gave the expected results on both catalog sources. Real PostgreSQL remains unverified.

**Repairs to the "Before checkpoint" findings (December 3):**

1. **The person's own maximum.** Each of the four waits is now a text field (`inputmode="numeric"`) that accepts any whole number of days from 0 up to PostgreSQL's integer limit, 2,147,483,647, as an inclusive maximum.
   - Blank still means Any wait (shown as the placeholder), and 0 still means immediately ("Visitors: immediately" in the summary).
   - Leading zeros and surrounding spaces are accepted ("007" applies as 7).
   - Negative, fractional, malformed (words, signs, exponents, separators, inner spaces) and oversized entries are refused with a field error. The field retains the entry after trimming surrounding whitespace, and the last applied results stay.
   - A text field is used rather than `type="number"` because Chrome blanks malformed number input before submitting, which would silently turn "ten" into Any wait instead of an error.
2. **No one-year cap.** The days rule is now `days >= 0` for confirmed waits; the INTEGER column's own limit is the only upper bound, and normalization uses the same bound. This was edited in the still-uncommitted migration rather than added as a fix-up migration, since only disposable stand-ins ever applied it; recreate any database that did. The version-scoped table, the state and note constraints, the explicit inclusion checkbox and strict intake matching are unchanged.
3. **Indefinite wording.** An indefinite wait now reads "Waiting period has no set end", with its note beneath it.

Existing milestone 0 previews are preserved for the later visual selection. Open [the local review page](design-concepts/index.html).

## A walkthrough to try

Run `npm run dev` and open `http://127.0.0.1:3000`. If a dev server is already running there, restart it; the code changed.

1. Enter **86442**, choose **Within 25 miles** and select **Search programs**. Four fictional programs appear. Each card shows **Work**: Canyon Path "May begin immediately", Riverbend "May begin after 14 days", Desert Crossing "May begin immediately" with "Overnight shifts require staff approval.", and Mesa Grove "Not yet confirmed".
2. Under **Longest wait you would accept after arrival**, type **10.5** in **Visitors, in days** and select **Apply filters**. The error summary asks for a whole number. The field still shows 10.5, and the same four programs stay.
3. Change it to **10** and apply. Only Canyon Path (7 days) remains; Riverbend (14 days) does not fit. The summary includes "Visitors: within 10 days", and the address bar shows only `/search`.
4. Type **20**, then select **Cancel changes**. The field returns to 10 and the result is unchanged.
5. Select **View program** on Canyon Path, then **Back to results**. The field still says 10.
6. Change it to **14** and apply: Canyon Path and Riverbend. Tick **Also show programs whose waiting periods are not confirmed** and apply again: Desert Crossing ("Depends on conditions") and Mesa Grove ("Not yet confirmed") join, each marked.
7. Clear **Visitors**, untick the box, type **0** in **Work, in days**, tick **Accepting applications only** and apply. Only Canyon Path remains; Desert Crossing matches immediate work, but its intake is waitlist only.

## Slice 3 outcome

- **Typed, version-scoped waiting periods** (PRD sections 10 and 16). The additive migration `20261203120000_listing_wait_periods` holds one row per listing version and activity: work start, personal outings, visitors or phone use. Each row has its own state:
  - `CONFIRMED`, with 0 or more days (0 means confirmed immediate access) up to the integer limit;
  - `CONDITIONAL`, with an explanatory note;
  - `INDEFINITE`, with an explanatory note;
  - `UNKNOWN`, with no days and no note.

  A missing row is unknown. A note on a confirmed wait records a limitation that does not delay the start; Desert Crossing's overnight-shift approval is the example. Notes are shown, never matched. The committed migrations and the reviewed profile wording are unchanged.
- **Matching uses typed values only.**
  - Each wait is the person's own inclusive maximum in whole days; blank applies no restriction.
  - Only a confirmed number of days satisfies a limit. Unknown, conditional and indefinite waits never do, even at the largest limit.
  - The profile's display statements are never read: removing Canyon Path's typed visitor wait makes it unknown, even though its profile still says "Visits allowed after 7 days" (tested).
  - A superseded version's waits never apply.
  - Work-start timing is separate from shift approval, so Desert Crossing matches immediate work while still showing its overnight restriction.
- **Explicit, labeled inclusion.** **Also show programs whose waiting periods are not confirmed** applies only alongside a wait limit. It brings in unknown, conditional and indefinite waits, never a confirmed wait over the limit. Each included program carries a flag naming the activities, the results show a count, and the summary reads "Unconfirmed waiting periods included".
- **Accepting applications only** reuses the existing intake status. It matches `ACCEPTING_APPLICATIONS` alone, leaving out waitlist only, not accepting and unknown, and no inclusion choice relaxes it. The panel hint and results note say acceptance does not mean a bed is available.
- **Combined with search and sort.** The new filters work alongside the destination, radius, budget and every sort order. Apply, Cancel changes, validation (which keeps the entered value and the last applied results) and the profile round trip all carry them in the POST body.
- **Counted broadening.** When nothing matches, the choices add: include unconfirmed waits, remove each applied wait limit, and include programs with any intake status. Each shows a count of published programs and is a POST form.
- **Cards.** Every card shows the typed work start, as in wireframe 02, plus each activity with an applied limit. Wording is built from the typed fact and its note: "Allowed after 366 days", "Depends on conditions" or "Waiting period has no set end", each with its note. Large numbers use thousands separators.
- **Privacy.** Criteria stay in POST bodies. A test checks that request logs hold only the method and path: no field names or values.

## Implementation choices in this slice (for review)

1. **A separate `listing_wait_periods` table rather than columns on `listing_facts`** (kept by Codex's December 3 decision). A wait's state can differ from its display statement's state.
   - The CHECK constraints: days only for CONFIRMED, 0 or more; no note for UNKNOWN; a required note for CONDITIONAL and INDEFINITE; and any note must contain a visible character, using the pattern copied byte for byte from the `listing_facts` migration.
2. **An open whole-day field for each activity** (repair 1), with the same validation in the form, in the hidden applied field and in the profile round trip, so a tampered applied value counts as no previous search. The bound is `MAX_WAIT_DAYS` = 2,147,483,647, the PostgreSQL integer limit; there is no shorter policy cap anywhere.
3. **One inclusion checkbox for unknown, conditional and indefinite waits** (kept by Codex's decision), mirroring the budget's inclusion of unknown and conditional costs.
4. **Accepting applications is never widened by inclusion choices**, because PRD section 10 says that filter excludes the other three statuses.
5. **Cards and profiles.** Cards always show the work start and only the other waits a person limited. Profiles are unchanged and still show the reviewed statements. A seed test keeps the fixture waits and statements consistent.
6. **Fixtures.** Ten wait rows follow the existing statements:
   - Canyon Path: work 0, outings 7 and visitors 7 days.
   - Riverbend: 14 days each for work, outings and visitors.
   - Desert Crossing: work 0 with the overnight note; outings and visitors conditional.
   - Mesa Grove: one explicit UNKNOWN work row.

   There is no indefinite or longer-than-a-year fixture, because no reviewed statement supports one; synthetic test data covers both.
7. **Matching happens in the shared search service**, after each catalog source's publication, Arizona and freshness query, the same way as the budget. Filters are not pushed into SQL.
8. **The Prisma helper `expectRejectedFresh`** gives each expected constraint error its own client, so both constraint tests run on the local stand-in.
9. **The homepage is unchanged.** The new filters live in the results panel.

## Changed paths since `644c1af`

- **New:**
  - `prisma/migrations/20261203120000_listing_wait_periods/migration.sql`
  - `src/catalog/waits.js`
  - `views/partials/policy-filters.ejs`
  - `test/catalog-waits.test.js`, `test/wait-filter-routes.test.js` and `test/browser/wait-filters.test.js`
- **Modified:**
  - `prisma/schema.prisma`, `prisma/seed-data.js` and `prisma/seed-apply.js`
  - `scripts/lib/seed-report.js`
  - `src/catalog/search.js`, `format.js`, `listing-record.js`, `profile.js`, `demo-catalog.js` and `database-catalog.js`
  - `src/routes/search.js`
  - `views/results.ejs` and `views/partials/result-card.ejs`
  - `public/css/main.css`
  - `README.md` and this file
  - tests: `catalog-profile`, `migration-constraints`, `seed-data`, `seed-report` and `db/foundation`
- **Touched by the December 3 repairs:**
  - `src/catalog/waits.js` (`parseWaitDays`, the integer bound), `search.js` and `format.js` (indefinite label, `dayCount`)
  - `src/routes/search.js` and `views/partials/policy-filters.ejs` (text fields)
  - the migration and the schema comment (days `>= 0`)
  - `README.md`, this file, and the tests listed below

## Verification of the December 3 repairs (commands actually run on the final code)

All test runs used PowerShell from `C:\Users\amber\Desktop\Projects\SteadRoute`; see the first known gap.

Automated:
- **`npm run check`:** 50/50 files pass syntax checking, the schema is valid, and `npm test` passes **304/304** (0 failed, 0 skipped, 0 cancelled), up from 292. What changed:
  - **Migration rules:** 366 days moved from rejected to accepted, the integer limit (2,147,483,647) is accepted, and one day more is refused by the column type ("integer out of range").
  - **Unit tests:**
    - any whole number accepted for all four activities, with blank as any wait, 0 as immediately, and leading zeros and spaces allowed;
    - negative, fractional, malformed and oversized input refused with the typed values kept;
    - a 10-day visitor maximum includes waits of 9 and 10 days and excludes 11;
    - a 366-day confirmed wait is normalized, excluded at 365, and included at 366 and at the integer limit;
    - tampered applied values (-5, 10.5, 2147483648) are ignored, while a custom 10 survives the applied field;
    - the indefinite label is "Waiting period has no set end", with its note.
  - **HTTP tests:**
    - the panel now has four open whole-day fields and no selects;
    - six invalid entries (`-1`, `10.5`, `ten days`, `1e3`, `2147483648`, and a 20-digit number) each keep the typed value, the error link and `aria-invalid`, and the last applied 10-day results;
    - a custom 10-day limit survives Apply, Cancel and the profile round trip;
    - for both the demo and the database catalog source: the 9, 10 and 11-day case, a 366-day wait (excluded at 365, included at 366, with "Within 2,147,483,647 days" in the summary at the limit), and an indefinite phone wait showing "Waiting period has no set end" with its note, flagged when included and never matched strictly.
- **`npm run test:browser`:** **55/55** in headless Chrome 157.0.8103.79, 0 skipped, up from 51.
  - The existing wait journeys now type their limits (7, 14, 0) instead of using arrow keys in a select.
  - Four new keyboard-only journeys at 1280 and 390 px, with JavaScript on and off, each:
    - types 10.5 and applies, then checks the error title, the kept value, focus on the error summary and the four unchanged results;
    - corrects it to 10 and applies, leaving only Canyon Path with "Visitors: within 10 days";
    - types 20 and selects Cancel changes, which restores 10;
    - opens the profile and returns, still at 10, with the next Tab reaching the card's button.
  - The pending-status check confirms scripts were off where intended. The navigation audit and the no-external-request and no-console-error checks still pass.
- **Database tests without a database:** `node --test "test/db/*.test.js"` reports all **36** as skipped (one new).
- **Mutation check** (scratchpad script): 9 of 9 reintroduced faults caught, with every file restored byte for byte and `git status` and `git diff` unchanged. The faults:
  - the fixed list restored (9 failing tests);
  - a one-year cap restored in normalization (3);
  - a one-year cap restored in the database (2);
  - negative numbers accepted (3);
  - fractions truncated instead of refused (3);
  - oversized values clamped instead of refused (3);
  - the typed value dropped on error (2);
  - the old indefinite label (3);
  - the indefinite note hidden (3).

Database checks on the stand-in: PGlite 0.4.3 over `pglite-socket` 0.1.3, with Prisma 7.10.1 and `@prisma/adapter-pg`. The scratchpad harness used fresh databases on localhost ports 55432 and 55433, with a preload limiting pg pools to one connection, and was stopped afterwards.
- `prisma migrate deploy` applied all three migrations, including the repaired days rule, to both fresh databases.
- **The 13 affected Prisma tests, selected by name, pass 13/13:** the 3 search catalog tests, the 6 profile tests, and 4 wait tests. The wait tests cover:
  - demo and database parity for six filter cases;
  - a new storage test that writes 366-day and 2,147,483,647-day confirmed waits through Prisma, reads them back unchanged, excludes the 366-day wait at 365 and includes it at 366, and excludes the integer-limit wait at one day less;
  - only the displayed version's waits applying;
  - seven invalid writes each failing the named constraint, with -1 days replacing the old 366-day case.
- `prisma db seed` twice, then `node scripts/verify-seed.js`: idempotent (10/10 waits, 29/29 facts), and verification passed.
- **Demo and database parity over HTTP**, with the app running with `CATALOG_SOURCE=database` on port 3126 beside the in-memory demo app: 14 of 14 filtered searches were identical card by card, comparing cards, wait facts, flags, applied summaries and broadening counts. The 14 were the earlier 8 plus 10 days, 13 days with work within 1 day, 366 days with inclusion, the integer limit, and two invalid entries (10.5 and 2147483648) that each kept the last 10-day results.

Manual: inspected `wait-filters-narrow.png`, which shows the four "…, in days" fields with the "Any wait" placeholder, Visitors at 14, and the panel stacked above the results.

Before these repairs: 292/292 tests, 51/51 browser checks, 12/12 targeted Prisma tests and 11/11 mutation faults caught, as Codex reviewed on December 3. That round's detailed record is in the previous version of this file.

## Known gaps and limitations

- **Pre-existing test sensitivity.** Two `test/config.test.js` cases fail when Node starts with a lowercase drive letter in the working directory (`c:\…`, as the Bash tool does). They pass from PowerShell (`C:\…`). This is unrelated and was not changed.
- **No real PostgreSQL run.** Nothing has run against real PostgreSQL or Neon. The other constraint tests in `npm run test:db` still share one client and have not been run on the stand-in.
- **Only two policy groups exist.** Family, employment details (job required before entry, shift types, assistance), transportation, accessibility and financial assistance are later slices. Comparison and saves follow.
- **Typed waits and reviewed statements are entered separately.** The seed test keeps the fixtures aligned, but provider and reviewer editing (milestone 4) must keep them consistent. Profiles do not show typed waits.
- **No indefinite or longer-than-a-year example in the demo**, because no reviewed statement supports one; synthetic test data covers both.
- **Very large limits are accepted as typed.** A maximum such as 2,147,483,647 days is valid and simply matches every confirmed wait; no friendlier ceiling was added, per the repair instruction.
- **The wait fields have no inline unit.** The label says "in days" and the placeholder says "Any wait"; provisional styling.
- **No SQL push-down.** Filters run in the application after the publication query; a large catalog may need it later.
- **A long filter panel on narrow screens.** This is provisional styling, pending the owner's visual selection.
- **Workflows not built:** questions, applications, saves, reporting and sign-in.
- **No street address on profiles.** Profiles show the city only.
- **POST trade-offs.** Results and profiles opened from results cannot be bookmarked, and reloading asks to resend the form.
- **Seeded fixtures expire in a database.** They leave search and profiles on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI), and npm withheld the Prisma install scripts.
- **Browser coverage** is desktop Chrome emulation only: no assistive technology, Safari or Firefox, physical tablets or proxy users.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Owner checkpoints the reviewed slice on `codex/policy-filters-waits-intake`. Suggested commit message: `Add waiting-period and intake filters`.
2. Next milestone 2 slices: the remaining policy groups (family, employment details, transportation, accessibility, financial assistance) with typed facts, then comparison of up to three programs. Saves depend on sign-in (milestone 3).
3. Real database evidence: configure an authorized development database and a disposable test database, then run `db:migrate`, `db:seed` twice, `db:verify`, `npm run test:db` (36 tests) and the app with `CATALOG_SOURCE=database`.

Not authorized by this slice: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
