# Build status

Updated December 3, 2026.

## Current handoff

Milestone 2, slice 6 (transportation filters) is ready for the owner checkpoint on `codex/policy-filters-transportation`, based on `34f73e1`. The unrelated `outputs/` folder is outside the checkpoint.

**Independent Codex verification.** `npm run check` passed 469/469 (62 syntax checks and valid schema). `npm run test:browser` passed 79/79. All six migrations applied on fresh PGlite, 27/27 targeted Prisma tests passed, and verification passed after two seed runs. Eight HTTP searches agreed across the demo and the migrated database, including the optional charge, the strict weekly budget, conditional appointment rides and transit-pass independence. Real PostgreSQL remains unverified.

Existing milestone 0 previews are preserved for the later visual selection. Open [the local review page](design-concepts/index.html).

## A walkthrough to try (one browser walkthrough)

Run `npm run dev` and open `http://127.0.0.1:3000`. If a dev server is already running there, restart it; the code changed. The same journey is automated in `test/browser/transport-filters.test.js` (keyboard only, desktop and 390 px, JavaScript on and off).

1. Enter **86442**, choose **Within 25 miles** and select **Search programs**. Four fictional programs appear.
2. Open **Transportation** (Tab to its summary, press Enter), tick **Rides to work** and apply. Only Desert Crossing remains. Its card reads "Rides to work: Available. Optional charge, not in the weekly cost: amount not yet confirmed." with no flag, and its weekly cost is still $210 a week.
3. Untick **Rides to work**, tick **Rides to appointments** and apply. Nothing matches: Canyon Path offers appointment rides only by arrangement. The counted choices include "Also show programs whose transportation details are not confirmed (4 published programs)".
4. Tick **Also show programs whose transportation details are not confirmed** and apply. All four appear, each flagged "Transportation details not confirmed for appointment rides." Canyon Path's row reads "Depends on conditions. Charge not yet confirmed. Rides to appointments by arrangement with staff."
5. Untick appointment rides, tick **A transit pass** and **Public transit stops nearby**, and apply. Riverbend's card shows "Public transit nearby: Stops nearby. Routes to specific destinations were not checked." and "Transit pass: Not yet confirmed", and its flag names only a transit pass.
6. Select **View program** on Riverbend. Under **Services and accessibility**, "Transportation details" lists the four rows, and the page never shows your choices. Select **Back to results**: the same four programs, the pass and nearby-transit choices, the inclusion box and the open disclosure return, and focus lands on Riverbend's card.

Manual: I inspected the rendered desktop results page (`test-results/browser/transport-filters-desktop.png`, untracked): the panel, flags, card rows and applied summary read correctly and nothing overflows. No screen reader, physical tablet or volunteer test was run.

## Slice 6 outcome

- **Typed, version-scoped transportation facts** (PRD sections 10 and 16). The additive migration `20261203230000_listing_transport_facts` holds one row per listing version and topic: work rides, appointment rides, a transit pass, and public transit nearby. Each is AVAILABLE, NOT_AVAILABLE, CONDITIONAL (with a note) or UNKNOWN (a missing row is unknown). A row may also carry:
  - an **optional charge** for a ride or pass (not for nearby transit): none, charged with a confirmed amount and basis (per ride, week or month), charged with the amount not yet confirmed, or unknown;
  - **destinations served**, as public or generalized text;
  - a **restriction note**.

  Three CHECK constraints keep the charge consistent (an amount and basis together, 1 cent or more, only on an available or conditional ride or pass), destinations only on available or conditional facts, and notes as in the other typed tables. Committed migrations, reviewed statements and fictional labels are unchanged.
- **The request.** Four checkboxes in a collapsible **Transportation** section, plus **Also show programs whose transportation details are not confirmed**. Nothing is typed: no address, destination or route is asked for.
- **Matching uses typed values only.** Every selected choice needs a confirmed AVAILABLE fact. A confirmed NOT_AVAILABLE always excludes, even with unconfirmed details included. Unknown or conditional facts need the inclusion box, and each included card is flagged naming only what remains unconfirmed. The charge, destinations and note are shown, never matched. **The four topics are independent:** nearby transit never establishes a pass or a route, and a ride never implies another.
- **Charges stay separate from housing cost.** The weekly cost, the budget match and the cost sort never include a transport charge (tested: Desert Crossing matches a $210 budget with paid work rides, and fails $209.99). An unknown or unconfirmed price is never shown as free: "Charge not yet confirmed." for no information, "Optional charge, not in the weekly cost: amount not yet confirmed." for a charge without an amount, and "No extra charge." only when confirmed.
- **Integration.** Apply, Cancel, validation (typed choices and last results kept beside another field's error), counted broadening (include unconfirmed details, and remove each requirement separately), sorting and the profile round trip carry the choices. Cards show a row for each selected topic; profiles gain "Transportation details" (Services and accessibility) beside the preserved reviewed wording, with a note that charges are separate and that nearby transit is not a pass or a route.
- **Temporary and protected.** Choices live only in the POST body and the hidden applied field. They are not in URLs or logs (tested), searching only reads (tested with a read-only stand-in), and no page shows a confidential address or coordinate (tested against the seeded confidential detail).

## Implementation choices in this slice (for review)

1. **Charge columns on the fact row, not in housing cost.** `charge_state`, `charge_cents` and `charge_basis` keep optional transport prices apart from the listing's mandatory recurring cost, so nothing can add them to a budget by accident. Unknown stays a distinct state.
2. **A paid ride with no known amount is a confirmed ride.** Desert Crossing's reviewed wording says rides to work cost extra and the amount is not confirmed, so the seed stores AVAILABLE with a CHARGED charge and no amount.
3. **Seed rows only where a reviewed statement supports them** (four rows): Desert Crossing's paid work rides; Canyon Path's appointment rides by arrangement (CONDITIONAL); Riverbend's nearby transit (its wording says routes to specific destinations were not checked, so no pass or route is stated); and one explicit UNKNOWN pass row for Mesa Grove. The seed test checks that no pass or price is invented.
4. **Request limits raised, measured.** The largest valid form is now 35 fields (36 with an invalid Just me), and its worst-case saved search is **1,072 characters**, over the old limit of 1,000, so `MAX_APPLIED_LENGTH` rose to **1,500** and `MAX_FORM_FIELDS` to **48**. The body is 1,375 bytes (2,619 worst case) against the unchanged 4 KB limit. Measured: saved search 608 characters with real place names; 428 characters and 12 fields remain. The unit test requires that headroom, and the old "oversized" examples now use 1,600 characters and 60 fields.
5. **The transportation section is a native disclosure**, like the other two, closed until used and opened when it holds a choice.
6. **Existing tests changed only where they hard-coded old shapes or limits:** the profile row shape, the form values, the table count (19), the oversize examples, and the family browser test's disclosure locator (now excludes the transportation disclosure too).

## Changed paths since `34f73e1`

- **New:** `prisma/migrations/20261203230000_listing_transport_facts/migration.sql`, `src/catalog/transportation.js`, `test/catalog-transportation.test.js`, `test/transport-filter-routes.test.js`, `test/browser/transport-filters.test.js`.
- **Modified:** `prisma/schema.prisma`, `prisma/seed-data.js`, `prisma/seed-apply.js`, `scripts/lib/seed-report.js`; `src/catalog/search.js`, `format.js`, `listing-record.js`, `profile.js`, `demo-catalog.js`, `database-catalog.js`; `src/routes/search.js` and `programs.js`; `views/partials/policy-filters.ejs`, `result-card.ejs`, `views/results.ejs`, `views/program.ejs`; `README.md` and this file; tests `catalog-profile`, `catalog-waits`, `catalog-search`, `program-routes`, `search-routes`, `migration-constraints`, `seed-data`, `seed-report`, `db/foundation` and `browser/family-filters`.

## Verification (commands actually run on the final code)

All runs used PowerShell from `C:\Users\amber\Desktop\Projects\SteadRoute`, after `npx prisma generate`.

- **`npm run check`:** 62/62 files pass syntax checking, the schema is valid, and `npm test` passes **469/469** (0 failed, 0 skipped), up from 408:
  - 16 unit tests (`catalog-transportation`): unknown handling; charge normalization (never free, never half-known); destinations and notes; **Desert Crossing's paid work rides matching with the amount unknown and the weekly cost unchanged**; **Canyon Path's appointment rides by arrangement needing inclusion**; **Riverbend's nearby transit leaving a pass unconfirmed**; a confirmed pass with its charge, destinations and restriction; every combined requirement; typed facts only; parsing; the applied round trip; the largest combined form with headroom; broadening; wording;
  - 13 HTTP tests (`transport-filter-routes`) on the demo and on fictional test records, including combined requirements, the largest form through a profile and back, confidential details absent, and no choices in logs;
  - 29 migration rules for the charge, destination and note rules, duplicates and missing versions;
  - 3 seed consistency tests; the older tests listed above were adjusted.
- **Mutation check (scratchpad, not committed):** 19 deliberate defects (conditional or unknown counted as a match, a refusal not excluding, nearby transit implying a pass, an unknown or unconfirmed price shown as free, a half-known charge trusted, a paid ride failing to match, destinations dropped, the inclusion box ignored or not carried, superseded rows used, and either request limit reverted) were each caught by the tests; none survived.
- **`npm run test:browser`:** **79/79** in headless Chrome, up from 71. Four keyboard-only journeys (1280 and 390 px, JavaScript on and off) follow the walkthrough, including opening the disclosure with Enter, the pending-change status only with JavaScript, the profile not echoing the choices, and Back to results restoring them with focus on the card. Layout checks of the open section at 320 and 1280 px (no overflow, targets at least 44 px, five checkboxes and nothing typed), a navigation audit with no choices in any URL, and no external requests or console errors.
- **Database tests without a database:** `node --test "test/db/*.test.js"` skipped **49** (4 new). `npm run test:db` still cancels because the local `.env` holds a placeholder `TEST_DATABASE_URL` (see Known gaps).

Database checks on a freshly started stand-in, stopped afterwards (PGlite 0.4.3 over `pglite-socket`, Prisma 7.10.1, two new in-memory databases on localhost ports 55432 and 55433, one pg connection per pool):
- `prisma migrate deploy` applied all six migrations to both.
- **27/27 affected Prisma tests pass** (search catalog, profiles, waits, family, employment, transportation and seed report), including 4 new: database and demo give identical transportation facts and results for five requests; fictional rows written through Prisma prove a confirmed pass with its price, destinations and restriction, a combined requirement, and refusals that exclude even with unconfirmed included; only the displayed version's facts apply; twelve invalid rows and a duplicate topic each fail the named constraint.
- `prisma db seed` twice, then `scripts/verify-seed.js` (with the one-connection preload): idempotent (4/4 transportation rows, 4 in the table; employment, family and wait counts unchanged) and verification passed.
- **Demo and database parity over HTTP:** with `CATALOG_SOURCE=database` on port 3126, **47 of 47** searches were identical card by card to the in-memory demo (the earlier 36 plus 11 transportation cases, including the largest combined form).

## Known gaps and limitations

- **Pre-existing test sensitivity.** Two `test/config.test.js` cases fail when Node starts with a lowercase drive letter in the working directory (`c:\…`, as the Bash tool does). They pass from PowerShell (`C:\…`). Unrelated and unchanged.
- **No real PostgreSQL run.** Nothing has run against real PostgreSQL or Neon. The older constraint tests in `npm run test:db` still share one client and have not run on the stand-in.
- **`npm run test:db` and the local `.env`.** The untracked `.env` holds a placeholder `TEST_DATABASE_URL`, so `npm run test:db` cancels rather than skips. Remove that line or point it at a disposable database. The untracked file was not edited.
- **Request-limit headroom is finite.** 428 characters and 12 fields remain at the largest valid form; the next filter groups (accessibility, financial assistance) add checkboxes, and must re-measure.
- **No confirmed pass, priced ride or refusal in the demo.** The seed states only what its reviewed wording supports; fictional test records cover the rest.
- **Routes are never evaluated.** Destinations and restrictions are shown as reviewed text. The filter never claims a route suits a destination, and nearby transit is not a pass.
- **Charges are displayed, not compared.** There is no transport-cost filter or sort; optional charges stay beside the fact.
- **Typed facts and reviewed statements are entered separately.** The seed test keeps fixtures aligned; milestone 4 editing must keep them consistent, and must keep destinations to public or generalized text.
- **Remaining policy groups:** accessibility and financial assistance; then comparison and saves.
- **Carried forward:** exceptions in employment and family notes are displayed, not evaluated; combined-household facts must be entered explicitly; a program covering only part of a child age band is only ever unconfirmed.
- **No SQL push-down.** Filters run in the application after the publication query.
- **A long filter panel.** All three sections are collapsible, but the panel is still long on narrow screens; provisional styling.
- **Workflows not built:** questions, applications, saves, reporting and sign-in.
- **POST trade-offs.** Results and profiles opened from results cannot be bookmarked, and reloading asks to resend the form.
- **Seeded fixtures expire in a database** on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI).
- **Browser coverage** is desktop Chrome emulation only.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Owner checkpoints the reviewed transportation slice on `codex/policy-filters-transportation`. Suggested commit message: `Add transportation filters`.
2. Next milestone 2 slices: accessibility and financial assistance (re-measure the request limits), then comparison of up to three programs. Saves depend on sign-in (milestone 3).
3. Real database evidence: configure an authorized development database and a disposable test database, then run `db:migrate`, `db:seed` twice, `db:verify`, `npm run test:db` (49 tests) and the app with `CATALOG_SOURCE=database`.

Not authorized by this slice: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
