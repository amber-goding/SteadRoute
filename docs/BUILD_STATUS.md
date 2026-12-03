# Build status

Updated December 3, 2026.

## Current handoff

Milestone 2, slice 2 (program details and sort choices) is ready for the owner to commit on `codex/program-details-sorting`, based on `d6282ca`. Claude Code implemented and repaired the slice. Unrelated `outputs/` files are outside this checkpoint.

**Independent review after repairs, December 3.** Codex inspected all four fixes and reran `npm run check` (46 files, valid schema, 246/246 tests) and `npm run test:browser` (41/41). On a fresh PGlite database, both final migrations applied, eight targeted Prisma search/profile tests passed, two seed runs and seed verification succeeded, and database-backed HTTP results matched the demo for A–Z, review order, profile dates and Back to results. The multi-rejection Prisma constraint test still fails as written on the socket stand-in. With fresh connections, all six invalid writes failed the named constraint and both valid controls succeeded. Real PostgreSQL remains unverified.

**Review decision (Codex, December 3).** Keep the additive `listing_facts` migration and its per-version display statements. Future strict filters need typed facts.

**Repairs to Codex's four "Before commit" findings:**

1. **Review date.** Review labels and the "most recently reviewed" sort now use the version's recorded `reviewedAt` through `reviewDate()`. The day-60 check still uses `lastValidConfirmationAt`, now through its own `confirmationDate()`.
   - Cards show "Reviewed <date>".
   - Profiles show the review date and, in a separate "Last confirmed" row, the confirmation date with who confirmed it.
   - Tests cover listings whose review and confirmation dates order differently, including an old review kept current by a recent confirmation and a recent review that cannot save an expired confirmation.
   - The Desert Crossing fixture now has an older review (Nov 5) than its confirmation (Nov 19), so the demo shows the case.
2. **Automatic order versus explicit A to Z.** The sort control's first option is the automatic order, labeled "Nearest first (automatic)" with a destination or "Program name, A to Z (automatic)" without one. "Program name (A to Z)" is always offered as its own explicit choice. It is now stored with or without a destination, so choosing it and adding a ZIP in one Apply keeps alphabetical order. The applied summary marks the automatic order the same way. With JavaScript, the automatic option relabels as a destination is typed or cleared.
3. **Questions, applications and intake wording.**
   - The Applications row now states the SteadRoute application channel setting, then the program's reported intake status. It never describes a not-accepting, waitlist-only or unknown status as acceptance. It uses the same intake wording in every channel state, and it matches the header and overview intake labels.
   - Questions and Applications each carry their own participant-permission note, shown only when that channel is on. The facility must allow the channel and the COIII must turn it on for the participant, separately from the other channel.
   - Reporting text is unchanged and identical for every program.
4. **Whitespace-only statements.** The `listing_facts_statement_check` constraint now requires a confirmed or conditional statement to contain a character outside the whitespace set JavaScript's `trim()` removes. That is the test the profile uses, so the database and display agree. It covers tabs, line feeds, carriage returns, no-break and other Unicode spaces, line and paragraph separators, and the byte order mark. An unknown fact must still have a null statement; empty and tab-only statements are rejected. The constraint uses ASCII `\uXXXX` escapes. I edited it in the still-uncommitted migration file rather than adding a fix-up migration. Only disposable stand-in databases ever applied the earlier draft; recreate any database that did.

Existing milestone 0 previews are preserved for the later visual selection. Open [the local review page](design-concepts/index.html).

## A walkthrough to try

Run `npm run dev` and open `http://127.0.0.1:3000`. If a dev server is already running there, restart it or just open the page; the fixtures changed.

1. Select **Browse all programs**. The summary ends "Sort: Program name, A to Z (automatic)". Enter **86442** in the destination field. With JavaScript, the first sort option changes to "Nearest first (automatic)".
2. Set **Sort results by** to **Program name (A to Z)** and select **Apply filters**. Within 10 miles you get Canyon Path, Desert Crossing, then Riverbend: alphabetical, not nearest first. The summary ends "Sort: Program name (A to Z)".
3. Select **View program** on Riverbend Transition House, then **Back to results**. The same alphabetical order returns, scrolled to Riverbend, and one Tab reaches its **View program** button.
4. Change the radius to **25 miles**, choose **Most recently reviewed** and apply. Desert Crossing comes last and its card says "Reviewed Nov 5, 2026". Open its profile: **Review date** says Nov 5, while **Last confirmed** says Nov 19 by the provider, which is why it is still listed. Its **Applications** row says the application channel is off and the program reports waitlist only.
5. Optional: open Riverbend's profile. Source addresses appear as text, not links, and the internal rates excerpt does not appear. Mesa Grove shows the one excerpt a reviewer marked displayable.

## Slice 2 outcome

- **Sort choices** (PRD section 10). A **Sort results by** control sits in the filter panel, so the sort is part of the applied search. Apply, Cancel changes, validation errors, broadening, View program and Back to results all keep it.
  - The automatic order is nearest first with a destination and program name without one, and it follows the destination as it changes. It is labeled "(automatic)" in the control and in the summary.
  - Program name (A to Z), weekly cost (low to high) and most recently reviewed are explicit choices. They stay as chosen when a destination is added or removed.
  - Nearest first is offered only with a destination and is never a stored choice.
  - Weekly cost uses the same weekly amount the budget compares (`comparableWeeklyCents`, a range's upper bound). Unknown and conditional costs go last.
  - Most recently reviewed orders by the recorded review date, newest first, with unknown dates last.
  - Equal values break by program name, then program-location ID.
  - A sort never changes which programs match. An unrecognized sort value is a validation error that keeps the typed values and the last applied results.
- **Program profiles** (wireframe 04). Each program-location has one page at `/programs/<program-location ID>`.
  - Seven sections with section links: overview, eligibility, costs, daily rules, services and accessibility, questions and applications, and sources and reporting.
  - The profile shows recurring cost (weekly amount, basis and original billing), upfront charges, listing type, intake status, the review date, the last valid confirmation, the publication date and the displayed version's evidence.
  - Reviewed facts belong to the displayed listing version. A missing or unknown fact reads "Not yet confirmed". Conditional facts are tagged.
  - The website and phone appear as plain text, as do evidence addresses.
- **Questions, applications and reporting.**
  - A research listing has no participating provider, so nothing can be sent to it. A paused program says new questions and applications are on hold.
  - For a participating program, each row states whether that SteadRoute channel is on or off. The Applications row also states the reported intake status, in the same words as the header and overview.
  - A participant-permission note (facility plus COIII, separate for each channel) appears only for a channel that is on.
  - The page says sign-in, questions and applications are not built yet. Reporting reads the same for every program and does not depend on any channel. No inert buttons are shown.
- **Back to results.** View program is a POST form carrying the applied search, including the sort, in a hidden field. The profile's Back to results posts it back with `intent=back`. The form action ends in `#result-<id>`, which scrolls to the program's card. With JavaScript, focus moves to the card heading; without it, Chrome continues keyboard navigation from there. A profile opened directly shows **Browse all programs** instead.
- **Visibility on direct requests.** A direct profile request uses exactly the search rule: `PUBLISHED`, Arizona, and earlier than the last valid confirmation plus 60 days. It is checked with one clock reading per request. Both catalog sources filter in their own lookup, and `findVisibleProfile` checks again. Malformed or uppercase IDs, unknown IDs, draft-only, superseded-only, unpublished and non-Arizona program-locations, and expired listings all get the same 404 page.
- **Privacy.** Confidential location details are never selected or loaded. The database lookup never selects source excerpts or original values; it fetches displayable excerpts in a second query. Source addresses are kept only for public webpages and documents. Profile pages are sent with `Cache-Control: no-store`. No URL carries criteria.

## Implementation choices in this slice (for review)

1. **`listing_facts` table and migration** (kept by Codex's December 3 decision). Each row is one listing version plus one topic (13-value enum), with a `FactState` and a public statement.
   - The CHECK constraint: an UNKNOWN fact has a null statement; CONFIRMED and CONDITIONAL facts need a statement with a visible character.
   - A topic can have only one row per version, and a missing row means unknown.
   - These are display statements. The filter slice must add typed, queryable values (PRD section 16).
2. **The automatic order is the empty option**, labeled "(automatic)" for the current form. Explicit choices, including program name, are stored as chosen. Nearest first is never stored, so it can never apply without a destination.
3. **The review date is `reviewedAt`.** The card label, the profile and the sort use `reviewDate()`; expiry uses `confirmationDate()`. A listing can be current (confirmed) without a review date in memory, but not in the database, because `PUBLISHED` requires `reviewed_at`. Such a listing shows "Review date not recorded" and sorts last.
4. **Conditional costs sort as unknown**, consistent with the budget filter.
5. **POST navigation.** A profile opened from results cannot open in a new tab or be bookmarked with its context. Reloading asks to resend the form, and the browser's Back button may too. The in-page Back to results is the supported route; `GET /programs/<id>` always works.
6. **No inert controls**, as in slice 1. Wireframe 04's disabled buttons are replaced by text.
7. **Reentry acceptance is a stored fact for each version.**
8. **Fixture changes.**
   - The seed has 29 fictional facts.
   - Mesa Grove's evidence excerpt is displayable; Riverbend's stays internal.
   - Desert Crossing's version is reviewed and published Nov 5, with the provider's confirmation on Nov 19; its evidence record is dated Nov 5. Every confirmation date, and so every documented day-60 boundary, is unchanged (Jan 18, 2027, 17:00 UTC).
9. **Catalogs must provide `getProfile`.** `createApp` refuses a catalog without it.
10. **The availability record changed shape.** Each channel is `{ channelOn, text, permission }`, replacing `available` and the single `participantStep`. `channelOn` describes the SteadRoute setting only, not acceptance.
11. **The migration was edited in place** for the whitespace rule, as explained under repair 4.

## Changed paths since `d6282ca`

- **New:**
  - `prisma/migrations/20261125120000_listing_facts/migration.sql`
  - `src/catalog/profile.js` and `src/routes/programs.js`
  - `views/program.ejs`, `views/program-unavailable.ejs` and `views/partials/profile-fact.ejs`
  - `test/catalog-profile.test.js`, `test/program-routes.test.js` and `test/browser/profile.test.js`
- **Modified:**
  - `prisma/schema.prisma` (comment only in this round), `prisma/seed-data.js` and `prisma/seed-apply.js`
  - `scripts/lib/seed-report.js`
  - `src/app.js` and `src/routes/search.js`
  - `src/catalog/search.js`, `costs.js`, `freshness.js`, `format.js`, `demo-catalog.js` and `database-catalog.js`
  - `views/results.ejs`, `views/partials/result-card.ejs` and `views/home.ejs`
  - `public/css/main.css` and `public/js/search-form.js`
  - `README.md` and this file
  - tests: `catalog-search`, `search-routes`, `migration-constraints`, `seed-report`, `db/foundation`, and in this round `browser/search` (three summary labels)
- **Touched by the December 3 repairs:** `src/catalog/freshness.js`, `format.js`, `search.js` and `profile.js`; `src/routes/search.js`; `views/results.ejs`, `views/program.ejs` and `views/partials/result-card.ejs`; `public/js/search-form.js`; `prisma/migrations/20261125120000_listing_facts/migration.sql`, `prisma/schema.prisma` and `prisma/seed-data.js`; and the tests listed below.

## Verification of the December 3 repairs (commands actually run on the final code)

All test runs used PowerShell from `C:\Users\amber\Desktop\Projects\SteadRoute`; see the first known gap.

Automated:
- **`npm run check`:** 46/46 files pass syntax checking, the schema is valid, and `npm test` passes **246/246** (0 failed, 0 skipped, 0 cancelled), up from 234. The 12 new tests:
  - 7 migration rules: tab-and-newline, line-break and carriage-return, and no-break/ideographic/byte-order-mark statements rejected; visible text between tabs and newlines accepted; an empty and a tab-only unknown statement rejected; and a loop showing the database rejects a stated fact made of each of the 25 characters `trim()` removes and accepts four characters it keeps (zero-width space, U+0085, `x`, `.`);
  - 1 sort test where review and confirmation dates disagree (review order, review label, confirmation label, expiry by confirmation);
  - 1 profile test with each intake status under the channel on and off;
  - 3 HTTP tests: explicit A to Z with a new ZIP in one Apply, through a profile and back; the application channel with all four intake statuses rendered, checking that the header, overview and Applications row agree; and independent question and application permissions.

  Rewritten in place: the unknown-review-date sort test (now reachable in results), the automatic-versus-explicit sort test, the broadening test (explicit A to Z survives losing the destination), the availability permission test, the sort-options HTTP test, the review-order HTTP test (Desert Crossing last), and the card and profile date labels.
- **`npm run test:browser`:** **41/41** in headless Chrome 157.0.8103.79, 0 skipped, up from 37. The four new journeys run at 1280 and 390 px with JavaScript on and off. Each starts from statewide results, types 86442, chooses Program name (A to Z) with arrow keys and applies once. It checks alphabetical order and the explicit summary, opens Riverbend's profile, returns, and checks the same order, the sort value and that the next Tab reaches Riverbend's button. With JavaScript the automatic option relabels while typing; without it the label is unchanged until Apply, which also confirms scripts were off.
- **Database tests without a database:** `node --test "test/db/*.test.js"` reports all **32** as skipped (one new).
- **Mutation check** (scratchpad scripts): 7 of 7 reintroduced faults caught, with each file restored byte for byte and the `git diff` unchanged afterwards. The faults:
  - the review date read from the confirmation date (5 failing tests);
  - expiry counted from the review date (8);
  - explicit A to Z dropped without a destination (3);
  - the automatic order labeled like the explicit choice (3);
  - the application channel described as acceptance (2);
  - one combined permission for both channels (3);
  - the statement check reverted to `btrim()` (4).

Database checks on the stand-in: PGlite 0.4.3 over `pglite-socket` 0.1.3, with Prisma 7.10.1 and `@prisma/adapter-pg`. The harness was recreated in the scratchpad, on localhost ports 55432 and 55433, with a preload limiting pg pools to one connection, and was stopped afterwards. It was run twice; the second run used fresh databases after the final migration bytes.
- `prisma migrate deploy` applied both migrations to both fresh databases.
- The 8 affected Prisma tests, selected by name, pass 8/8: the 3 search catalog tests, the 4 profile tests, and the new test where review and confirmation disagree in the database (Canyon is excluded by an expired confirmation despite a recent review; Riverbend is kept by a recent confirmation despite an old review; the review order is Mesa, Desert, Riverbend).
- `prisma db seed` twice, then `node scripts/verify-seed.js`: idempotent (29/29 facts), and verification passed.
- **Fact constraint through Prisma:** run as written in `test/db/foundation.test.js`, the test fails on this stand-in with "Cannot read properties of null (reading 'id')" after its first expected rejection. This is the socket desync already documented for constraint-error tests on one client. A scratchpad probe ran the same eight cases with a fresh Prisma client each: all eight behaved as designed, with six rejected by `listing_facts_statement_check` and visible text and a null unknown accepted. The test has not run on real PostgreSQL.
- **App against the database:** on the first run, with `CATALOG_SOURCE=database` on port 3126, `/health` passed. The review order and labels matched the demo (Desert Crossing last, "Reviewed Nov 5, 2026"). Statewide results showed "(automatic)". A to Z with a ZIP in one Apply stayed alphabetical through a profile and back, while the automatic option with a ZIP gave nearest first. Desert Crossing's profile showed the review date, the last confirmation, the channel-off and waitlist wording, and the reporting text. That app run used the earlier migration bytes, before only the regex's encoding changed; the final bytes were then migrated, tested and seeded as above.

Correction made during this round: the first version of the new regex held the Unicode space characters as literal, invisible bytes in the migration and two test files, because escapes were decoded on the way in. Every one was replaced with an ASCII `\uXXXX` escape. The migration-rule loop was rerun to confirm PostgreSQL reads the escapes correctly, and the earlier PGlite probe, which had in effect tested the literal characters, was not relied on.

Previous round, before these repairs: 234/234 tests, 37/37 browser checks, 7/7 targeted Prisma tests on the stand-in, 12/12 mutation faults caught. Codex independently reran the first two on December 3.

## Known gaps and limitations

- **Pre-existing test sensitivity.** Two `test/config.test.js` cases fail when Node starts with a lowercase drive letter in the working directory (`c:\…`, as the Bash tool does). They pass from PowerShell (`C:\…`). This is unrelated to this slice and was not changed.
- **No real PostgreSQL run.** The Prisma-level fact constraint test has not passed as written on any engine; see the stand-in note above. Nothing has run against real PostgreSQL or Neon.
- **Facts are display statements only.** Detailed policy filters need typed, queryable values.
- **Workflows not built:** questions, applications, saves, reporting and sign-in. Comparison follows the filter slice.
- **No street address on profiles.** Profiles show the city only, even where `Location.publicAddress` could be published.
- **POST trade-offs** for results and profiles opened from results; see choice 5.
- **Seeded fixtures expire in a database.** They leave search and profiles on January 18, 2027 at 17:00 UTC; the in-memory demo is unaffected.
- **Not rerun from milestone 1:** `npm audit` (3 high-severity advisories through the Prisma CLI), and npm withheld the Prisma install scripts.
- **Browser coverage** is desktop Chrome emulation only: no assistive technology, Safari or Firefox, physical tablets or proxy users.
- **Local configuration.** The local `.env` still holds placeholder database URLs.
- **Outdated AGENTS.md paragraph.** Its "Current state" paragraph still describes milestone 1 as awaiting a checkpoint.

## Next task

1. Owner checkpoints the reviewed slice on `codex/program-details-sorting`. Suggested commit message: `Add program profiles and sort choices`.
2. Next milestone 2 slice: detailed policy filters (restrictions, family, employment, transportation, accessibility, financial assistance, intake) with typed facts, then comparison of up to three programs. Saves depend on sign-in (milestone 3).
3. Real database evidence: configure an authorized development database and a disposable test database, then run `db:migrate`, `db:seed` twice, `db:verify`, `npm run test:db` (32 tests) and the app with `CATALOG_SOURCE=database`.

Not authorized by this slice: staging, commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
