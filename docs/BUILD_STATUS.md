# Build status

Updated December 3, 2026.

## Current handoff

Milestone 2, slice 7 (accessibility filters) is ready for the owner checkpoint on `codex/policy-filters-accessibility`, based on `72b8be4`. The unrelated `outputs/` folder is outside the checkpoint.

**Independent verification after the wording fixes.** Codex checked the results, program profile, and README attribution to the reviewed listing. All 26 focused accessibility unit and route tests and 8 focused browser tests passed, including the Riverbend research result and profile. The full application, full browser, and local database checks below predate the wording fixes.

**Independent Codex verification.** `npm run check` passed 519/519 (66 syntax checks and valid schema), and `npm run test:browser` passed 87/87. On fresh PGlite, all seven migrations applied, 31/31 targeted Prisma tests passed, and verification passed after two seed runs. Real PostgreSQL remains unverified.

**Accessibility results-note wording repaired (December 3).** The results note now reads “An accessibility match needs confirmed information in the reviewed listing for every feature you chose, within the scope documented in the reviewed listing.”, replacing “with the scope the program stated”, which a reviewed research listing does not support (PRD section 8). The route test asserts the new sentence and that the old phrase is absent. It also covers the fictional Riverbend roll-in shower and grab bars search: Riverbend’s card is labeled “Reviewed research listing”, shows “Available Scope: One accessible room. Reserve at intake.”, and the page carries the new note and neither the old phrase nor “confirmed by the program”. `node --test test/accessibility-filter-routes.test.js` (PowerShell): 10/10 pass. With the old wording temporarily restored, 2 of those tests failed, then the fix was restored and all 10 passed again. The full suite, browser tests and stand-in checks were not rerun after this wording change; the results below predate it. Changes are unstaged.

**Profile and README scope wording repaired (December 3).** The profile’s accessibility note ([program.ejs](../views/program.ejs)) now reads “These are individual features, each with the scope documented in the reviewed listing.” and the README’s accessibility paragraph says every confirmed feature “shows the scope documented in the reviewed listing”, replacing “the scope the program stated” in both. A new route assertion covers the fictional Riverbend research profile: the Listing type row reads “Reviewed research listing”, the profile carries the new sentence, and neither the old phrase nor “confirmed by the program” appears. `node --test test/accessibility-filter-routes.test.js` (PowerShell): 10/10 pass. With the old profile wording temporarily restored, the assertion failed; the fix was restored and all 10 passed again. `grep` finds no remaining “scope the program stated” in `views/` or `README.md`. The full suite, browser tests and stand-in checks were not rerun after these wording changes; the results below predate them. Changes are unstaged.

Existing milestone 0 previews are preserved for the later visual selection. Open [the local review page](design-concepts/index.html).

## A walkthrough to try (one browser walkthrough)

Run `npm run dev` and open `http://127.0.0.1:3000`. If a dev server is already running there, restart it; the code changed. The same journey is automated in `test/browser/accessibility-filters.test.js` (keyboard only, desktop and 390 px, JavaScript on and off).

1. Enter **86442**, choose **Within 25 miles** and select **Search programs**. Four fictional programs appear.
2. Open **Accessibility features** (Tab to its summary, press Enter), tick **Step-free entry** and apply. Only Canyon Path remains. Its card reads "Step-free entry: Available. Scope: Entry (extent not specified in the reviewed listing)."
3. Tick **Roll-in shower** as well and apply. Nothing matches: Canyon Path's bathroom features are not confirmed. The counted choices include "Also show programs whose accessibility details are not confirmed (4 published programs)".
4. Tick **Also show programs whose accessibility details are not confirmed** and apply. All four appear. Canyon Path's flag names only "a roll-in shower", because its step-free entry is confirmed.
5. Untick step-free entry and roll-in shower, tick **Ground-floor access** and **Elevator access**, and apply. Desert Crossing's card shows "Ground-floor access: Available. Scope: A ground-floor room." and its flag names only "elevator access". Desert Crossing's step-free route is unknown too, as a ground-floor room does not establish it.
6. Select **View program** on Desert Crossing. Under **Services and accessibility**, "Individual accessibility features" lists the 11 features in three groups, with scopes, and the page never shows your choices. Select **Back to results**: the same four programs, the two features, the inclusion box and the open disclosure return, and focus lands on Desert Crossing's card.

Manual: I inspected the rendered desktop results page and the 320 px panel (`test-results/browser/`, untracked): the panel, flags, card rows and applied summary read correctly and nothing overflows. No screen reader, physical tablet or volunteer test was run, and none of this is a conformance claim.

## Slice 7 outcome

- **Typed, version-scoped accessibility facts** (PRD sections 10 and 16). The additive migration `20261204010000_listing_accessibility_facts` holds one row per listing version and feature, each AVAILABLE, NOT_AVAILABLE, CONDITIONAL (with a note) or UNKNOWN (a missing row is unknown). The 11 features carry specific labels:
  - **Entry and movement:** Step-free entry; Ground-floor access; Elevator access.
  - **Bathroom features:** Roll-in shower; Shower seat; Grab bars; Wide bathroom doorway.
  - **Communication:** Written instructions available; Large-print materials available; Sign language interpreter available; Text-based contact available.

  **Every AVAILABLE or CONDITIONAL fact must state its scope** (where it applies, or that the extent is not specified), by a CHECK constraint, so a feature is always shown with its scope and never as a broad claim. A conditional fact also needs its condition. Committed migrations, reviewed statements and fictional labels are unchanged.
- **The request.** Eleven checkboxes in a collapsible **Accessibility features** section, in the same three groups, plus **Also show programs whose accessibility details are not confirmed**. Nothing is typed. The section says SteadRoute does not ask about disabilities or health, and no field names a person, condition or diagnosis.
- **Matching uses typed values only.** Every selected feature needs a confirmed AVAILABLE fact. A confirmed NOT_AVAILABLE always excludes, even with unconfirmed details included. Unknown or conditional facts need the inclusion box, and each included card is flagged naming the features that remain unconfirmed. The scope and note are shown, never matched. **The features are independent:** a ground-floor room is not a step-free route or an elevator, and step-free entry says nothing about the bathroom (both tested).
- **Integration.** Apply, Cancel, validation (typed choices and last results kept beside another field's error), counted broadening (include unconfirmed details, and remove each feature separately), sorting and the profile round trip carry the choices. Cards show a row per selected feature; profiles gain "Individual accessibility features" in three groups beside the preserved reviewed wording, with a note that a feature is not a statement that the whole program is accessible.
- **Temporary.** Choices live only in the POST body and the hidden applied field. They are not in URLs or logs (tested), searching only reads (tested with a read-only stand-in), and profiles render program facts only.

## Implementation choices in this slice (for review)

1. **Scope is mandatory on a confirmed or conditional feature.** The prompt asks that each fact's scope be shown, so the database refuses a confirmed feature without one. The seed's reviewed wording does not say how far Canyon Path's step-free entry extends, so its scope reads "Entry (extent not specified in the reviewed listing)", which states the gap rather than inventing an extent.
2. **Scope and notes are shown, not matched.** A feature confirmed for "one accessible room" matches a request for that feature, with the scope beside it. There is no structured "whole building" test, and none is claimed.
3. **Seed rows only where a reviewed statement supports them** (three rows): Canyon Path's step-free entry (plus one explicit UNKNOWN roll-in shower row) and Desert Crossing's ground-floor room. Riverbend and Mesa Grove have no accessibility statement, so every feature is unknown. The seed test checks that neither statement is stretched into a step-free route, an elevator or a bathroom feature.
4. **Specific feature labels, no condition terms.** The labels name features only. A test rejects words such as disability, diagnosis or compliance in any label.
5. **Request limits raised, measured.** The largest valid form is now 47 fields (48 with an invalid Just me), exactly the old limit of 48, so `MAX_FORM_FIELDS` rose to **64**. Its worst-case saved search is **1,252 characters**, so `MAX_APPLIED_LENGTH` rose from 1,500 to **1,800** (548 spare; the test requires 300). The body is 1,783 bytes (3,027 worst case) against the unchanged 4 KB limit. The old "oversized" examples now use 2,300 characters and 70 fields.
6. **The accessibility section is a native disclosure**, like the other three, closed until used and opened when it holds a choice.
7. **Existing tests changed only where they hard-coded old shapes or limits:** the profile row shape, the form values, the table count (20), the oversize examples, the stale results hint (now "Filters for eligibility and financial assistance are planned"), and the family browser test's disclosure locator (now excludes the accessibility disclosure too). A small `profile-section__subheading--minor` style was added.

## Changed paths since `72b8be4`

- **New:** `prisma/migrations/20261204010000_listing_accessibility_facts/migration.sql`, `src/catalog/accessibility.js`, `test/catalog-accessibility.test.js`, `test/accessibility-filter-routes.test.js`, `test/browser/accessibility-filters.test.js`.
- **Modified:** `prisma/schema.prisma`, `prisma/seed-data.js`, `prisma/seed-apply.js`, `scripts/lib/seed-report.js`; `src/catalog/search.js`, `format.js`, `listing-record.js`, `profile.js`, `demo-catalog.js`, `database-catalog.js`; `src/routes/search.js` and `programs.js`; `views/partials/policy-filters.ejs`, `result-card.ejs`, `views/results.ejs`, `views/program.ejs`; `public/css/main.css`; `README.md` and this file; tests `catalog-profile`, `catalog-waits`, `catalog-search`, `program-routes`, `search-routes`, `transport-filter-routes`, `migration-constraints`, `seed-data`, `seed-report`, `db/foundation` and `browser/family-filters`.

## Verification (commands actually run on the final code)

All runs used PowerShell from `C:\Users\amber\Desktop\Projects\SteadRoute`, after `npx prisma generate`.

- **`npm run check`:** 66/66 files pass syntax checking, the schema is valid, and `npm test` passes **519/519** (0 failed, 0 skipped), up from 469:
  - 16 unit tests (`catalog-accessibility`): labels and groups without condition terms; unknown handling; scope and condition kept and dropped correctly; **Canyon Path's step-free entry leaving its bathroom features unknown**; **Desert Crossing's ground-floor room leaving its step-free route and elevator unknown**; scope and condition shown beside each fact; several required features with explicit inclusion (fictional records); every combined feature and independence; typed facts only; parsing with no condition fields read; the applied round trip; the largest combined form with headroom; broadening; wording;
  - 10 HTTP tests (`accessibility-filter-routes`) on the demo and on fictional test records, including multiple requirements, conditions, the largest form through a profile and back, and no choices in logs;
  - 21 migration rules for the scope, note and duplicate rules;
  - 3 seed consistency tests; the older tests listed above were adjusted.
- **Mutation check (scratchpad, not committed):** 19 deliberate defects (a conditional or unknown feature counted as confirmed, a refusal not excluding, a scope-less or note-less fact trusted, a ground-floor room implying a step-free route, step-free entry implying a bathroom feature, the scope or feature names dropped, the inclusion box ignored or not carried, a feature not carried, superseded rows used, a feature label made vague, and either request limit reverted) were each caught by the tests; none survived.
- **`npm run test:browser`:** **87/87** in headless Chrome, up from 79. Four keyboard-only journeys (1280 and 390 px, JavaScript on and off) follow the walkthrough, including opening the disclosure with Enter, the pending-change status only with JavaScript, the profile not echoing the choices, and Back to results restoring them with focus on the card. Layout checks of the open section at 320 and 1280 px (no overflow, targets at least 44 px, twelve checkboxes and nothing typed), a navigation audit with no choices in any URL, and no external requests or console errors.
- **Database tests without a database:** `node --test "test/db/*.test.js"` (no `.env`) skipped all **53** (4 new). `npm run test:db` still cancels because the local `.env` holds a placeholder `TEST_DATABASE_URL` (see Known gaps).

Database checks on a freshly started stand-in, stopped afterwards (PGlite 0.4.3 over `pglite-socket`, Prisma 7.10.1, two new in-memory databases on localhost ports 55432 and 55433, one pg connection per pool):
- `prisma migrate deploy` applied all seven migrations to both.
- **31/31 affected Prisma tests pass** (search catalog, profiles, waits, family, employment, transportation, accessibility and seed report), including 4 new: database and demo give identical accessibility facts and results for five requests; fictional rows written through Prisma prove several features with scopes and conditions, and refusals that exclude even with unconfirmed included; only the displayed version's facts apply; eight invalid rows and a duplicate feature each fail the named constraint.
- `prisma db seed` twice, then `scripts/verify-seed.js` (with the one-connection preload): idempotent (3/3 accessibility rows, 3 in the table; the other fact counts unchanged) and verification passed.
- **Demo and database parity over HTTP:** with `CATALOG_SOURCE=database` on port 3126, **57 of 57** searches were identical card by card to the in-memory demo (the earlier 47 plus 10 accessibility cases, including the largest combined form).

## Known gaps and limitations

- **Pre-existing test sensitivity.** Two `test/config.test.js` cases fail when Node starts with a lowercase drive letter in the working directory (`c:\…`, as the Bash tool does). They pass from PowerShell (`C:\…`). Unrelated and unchanged.
- **No real PostgreSQL run.** Nothing has run against real PostgreSQL or Neon. The older constraint tests in `npm run test:db` still share one client and have not run on the stand-in.
- **`npm run test:db` and the local `.env`.** The untracked `.env` holds a placeholder `TEST_DATABASE_URL`, so `npm run test:db` cancels rather than skips. Remove that line or point it at a disposable database. The untracked file was not edited.
- **Request-limit headroom.** 548 characters and 16 fields remain at the largest valid form, and the body has about 1,000 bytes of its 4 KB. Financial assistance, the last filter group, fits; any later group must re-measure.
- **Scopes are text.** A feature's scope is shown and never evaluated, so a feature confirmed for one room matches a request for it. Provider and reviewer editing (milestone 4) must require an honest scope.
- **Not a conformance claim.** The filters describe individual features from reviewed listings. They do not establish that any program is accessible, meets a standard, or suits a person, and nothing here was tested with assistive technology beyond keyboard use.
- **No confirmed bathroom, elevator or communication feature in the demo.** The seed states only what its reviewed wording supports; fictional test records cover the rest.
- **Typed facts and reviewed statements are entered separately.** The seed test keeps fixtures aligned; milestone 4 editing must keep them consistent.
- **Remaining policy group:** financial assistance; then comparison and saves.
- **Carried forward:** routes are never evaluated and transport charges are displayed, not compared; exceptions in employment and family notes are displayed, not evaluated; combined-household facts must be entered explicitly; a program covering only part of a child age band is only ever unconfirmed.
- **No SQL push-down.** Filters run in the application after the publication query.
- **A long filter panel.** All four sections are collapsible, but the panel is still long on narrow screens; provisional styling.
- **Workflows not built:** questions, applications, saves, reporting and sign-in.
- **POST trade-offs.** Results and profiles opened from results cannot be bookmarked, and reloading asks to resend the form.
- **Seeded fixtures expire in a database** on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI).
- **Browser coverage** is desktop Chrome emulation only.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Owner checkpoints the reviewed slice on `codex/policy-filters-accessibility`. Suggested commit message: `Add accessibility filters`.
2. Next milestone 2 slices: financial assistance (re-measure the request limits), then comparison of up to three programs. Saves depend on sign-in (milestone 3).
3. Real database evidence: configure an authorized development database and a disposable test database, then run `db:migrate`, `db:seed` twice, `db:verify`, `npm run test:db` (53 tests) and the app with `CATALOG_SOURCE=database`.

Not authorized by this slice: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
