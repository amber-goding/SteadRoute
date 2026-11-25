# Build status

Updated November 24, 2026.

## Current handoff

Milestone 2, slice 1 (public housing search → results) is ready for the owner to commit on `codex/housing-search`, based on `0055b12`. Program details, detailed policy filters, saves, comparison and alternative sort orders are later work.

**Independent review after repairs, November 24.** Codex inspected all three fixes and reran `npm run check` (41 files, valid schema, 192/192 tests), `npm run test:browser` (25/25), and all three Prisma search tests on a freshly migrated local PGlite database (3/3). No tests were skipped in these runs. Both listing types disappear from results and counts at day 60. Invalid budgets preserve prior results. Search, Apply, Cancel and broadening keep criteria out of navigation URLs with JavaScript on and off. Real PostgreSQL remains unverified.

Existing milestone 0 previews are preserved for later selection. Open [the local review page](design-concepts/index.html). Desert Almanac, Wayfinder and Courtyard use the same fictional search, result cards, comparisons and seven-section profiles. ZIP 86442 within 10 miles reproduces the three wireframe programs. A fourth fictional program at 16 illustrative miles exercises unknown costs and comparison replacement. Saves and selections are held in memory for one preview.

## Review repairs (November 24)

1. **Day-60 freshness (PRD section 9), in both catalog sources.**
   - A listing appears only while the current time is earlier than its last valid confirmation plus 60 days (`src/catalog/freshness.js`). From that moment it is left out of the results, every broadening count and the unmapped-location note. A published listing without a confirmation date never appears. Provider-managed and research listings follow the same rule.
   - The check runs at the search action and does not depend on a scheduled job. The shared search service checks every listing from either source, and the database source also filters in its query (confirmation later than now minus 60 days). Each request reads the catalog's clock once (`catalog.now()`), so results and counts agree.
   - The demo stays reproducible. The in-memory demo source checks freshness as of a fixed simulated date, November 24, 2026 at 19:00 UTC (`DEMO_AS_OF`), and the page says so. Without it, every fixture (confirmed November 19, 2026 at 17:00 UTC) would disappear on January 18, 2027. The database source uses the real clock. Tests give both sources fixed clocks.
   - Search hides an expired listing without changing its `PUBLISHED` status. Day-30 requests, weekly reminders, unpublishing records and reviewer reinstatement remain milestone 4.
2. **Strict weekly budget.** Accepted: dollars with optional cents (one or two digits), an optional leading `$`, and commas only between groups of three digits, such as `200`, `175.50`, `1,200` and `$1,200.50`. Malformed values such as `20,00`, `2 00`, `1,2000`, `12,00.50`, `200,` and `1 200` are rejected instead of having characters stripped. The error explains the format. The field keeps exactly what was typed, nothing new is applied, and the last applied results stay visible under "From your last applied search".
3. **No criteria in URLs.**
   - The homepage search, Apply filters, Cancel changes and each broadening choice submit POST forms to `/search`. Cancel changes is now a submit button. It shows the applied search again, read from the hidden `applied` field in the form body, which is validated like the visible fields and ignored if malformed or over 500 characters. With no applied search, Cancel returns to the homepage (303). Each broadening choice is a small form of hidden fields with a button styled as a link.
   - `GET /search` shows all of Arizona and ignores any query string. No link, form action or asset URL on the search pages carries criteria. Form bodies are limited to 4 KB and 20 fields.
   - Keyboard and no-JavaScript use still work. The pending-changes message remains a JavaScript enhancement. The error summary's HTML `autofocus` attribute focuses it with or without JavaScript.
   - Fixed along the way: after an all-of-Arizona search, a failed or cancelled submission lost that search, because its empty `applied` value read as "nothing applied". An empty value now means all of Arizona, and a regression test covers it.

Files changed in this round, all within the uncommitted slice:
- New: `src/catalog/freshness.js`.
- Code: `src/catalog/search.js`, `demo-catalog.js` and `database-catalog.js`; `src/routes/search.js`; `src/app.js` (now requires a catalog clock).
- Views and assets: `views/home.ejs`, `views/results.ejs`, `views/partials/demo-notice.ejs`, `public/css/main.css` and a comment in `public/js/search-form.js`.
- Documentation: `README.md` and this file.
- Tests: `test/catalog-search.test.js`, `test/search-routes.test.js`, `test/app.test.js`, `test/browser/search.test.js` and `test/db/foundation.test.js`.

## A search to try

Run `npm run dev` and open `http://127.0.0.1:3000`; if a dev server is already running there, as one was during this session, just open the page. Enter **86442**, keep **Within 10 miles**, enter **200** as the maximum weekly cost and select **Search programs**. The results show two fictional programs, nearest first: Canyon Path Residence (about 2 miles, $175 a week, $150 deposit) and Riverbend Transition House (about 4 miles, $150 a week, $100 entry fee). The summary reads "Within 10 miles of ZIP 86442 · Up to $200 a week · Sort: Nearest first", and the address bar shows only `/search`. Change the budget to **20,00** and select **Apply filters**: the error keeps `20,00`, and the same two results stay. Clear the budget and apply again to add Desert Crossing Living at $210 a week, billed $910 per calendar month. Then try **Phoenix** to see a search with no matches and the broadening choices. The demo notice gives the simulated freshness date, Nov 24, 2026.

## Milestone 2, slice 1 outcome

- **Pages.** `/` is the search-first homepage (wireframe 01) and `/search` the results page (wireframe 02), with filters beside the results on wide screens and stacked above them on narrow screens. A "Go to results" link appears on narrow screens. Styling stays provisional and neutral.
- **Applied explicitly.** City or ZIP, a radius of 5, 10, 25 or 50 miles (default 10, as in the wireframe), a maximum weekly cost, and an "include unconfirmed costs" choice change nothing until the form is submitted. An applied-search summary (criteria plus sort) sits above the results, separate from the editable form. With JavaScript, unapplied edits show as "Changes waiting to be applied". "Cancel changes" is a submit button that returns to the applied search, so it works without JavaScript.
- **Search rules.** All rules live in `src/catalog/search.js`, `costs.js` and `freshness.js`, shared by both catalog sources:
  - Only `PUBLISHED` Arizona listings appear, and only before day 60 after their last valid confirmation.
  - Distance is haversine straight-line distance from the reference point, filtered on the exact value (inclusive) and displayed rounded ("About 8 miles"). A listing without public coordinates cannot satisfy a radius.
  - The weekly cost uses the PRD conversions (daily × 7, every two weeks ÷ 2, every four weeks ÷ 4, calendar month × 12 ÷ 52), rounded to the nearest cent. The budget compares that same rounded amount, inclusively, using a range's upper bound.
  - Unknown, conditional or incomplete costs never satisfy a budget and are never treated as zero. They appear only if the person ticks the inclusion box, and then carry a visible flag.
  - Upfront charges and the original billing basis are shown separately.
  - Sort is nearest first with a destination, otherwise program name, with ties broken by name, then program-location ID.
- **Criteria preserved.**
  - On a validation error, the fields keep exactly what was typed. An error summary (focused on load, with links to the fields) explains each problem, and the results from the last applied search stay visible, labeled as such. The form carries that search in a hidden `applied` field, validated like any other input.
  - On an empty result, the criteria stay applied, and explicit choices offer a wider radius, inclusion of unconfirmed costs, removal of the budget, or all of Arizona, each with a count of matching published programs. Each choice is a small POST form.
- **Catalog sources.** Both produce the same public-only listing shape (`listing-record.js`):
  - `demo` serves the seed fixtures from memory (`demo-catalog.js`), so `npm run dev` works without a database, and checks freshness as of its labeled simulated date. It is the default outside production and refused in production.
  - `database` (`database-catalog.js`) selects published Arizona versions confirmed within the last 60 days by the real clock, with an explicit public field list; confidential location fields are never selected. Choose it with `CATALOG_SOURCE=database`; it is the default and required in production.
- **Demo reference points.** Fifteen labeled, hand-entered approximate points: nine Arizona cities, including Bullhead City, and six ZIP codes, including 86442 (`reference-points.js`). The pages say they are not an official dataset. Fixture coordinates were aligned so the programs sit about 2, 4, 8 and 16 miles from ZIP 86442, as in the wireframes and previews. Desert Crossing's confidential fixture point was moved next to the reference point, so any leak into distance results would be caught.
- **Privacy.** Criteria travel only in POST bodies, never in URLs. Search pages are sent with `Cache-Control: no-store`, request logs record only the path (never a query string or form body), and nothing is stored server-side. No device location is used. Confidential locations never enter the listing shape.

Changed paths since `0055b12`:
- Modified: `.env.example` (`CATALOG_SOURCE`), `README.md`, `prisma/seed-data.js` (coordinates), `prisma/seed.js` (uses `seed-apply.js`), `public/css/main.css`, `src/app.js`, `src/config.js`, `src/server.js`, the error and home views, the layout partials, and tests (`app`, `browser/pages`, `config`, `db/foundation`, `helpers`).
- Deleted: `src/routes/pages.js` (the old homepage route, replaced by `src/routes/search.js`).
- New: `src/catalog/` (9 files, including `freshness.js` from the review repairs), `src/routes/search.js`, `public/js/search-form.js`, `prisma/seed-apply.js`, `views/results.ejs`, four partials (`search-fields`, `result-card`, `error-summary`, `demo-notice`), `test/catalog-search.test.js`, `test/search-routes.test.js` and `test/browser/search.test.js`.

## Implementation choices in this slice (for review)

1. **Catalog source setting.** Your local `.env` holds the placeholder database URL, and the brief asked for the demo to work through `npm run dev`. So `CATALOG_SOURCE` defaults to the in-memory fictional fixtures outside production, rather than switching to the database whenever `DATABASE_URL` is set. Production refuses the demo source.
2. **Demo reference points in code.** Choosing a permitted city/ZIP dataset is still open in DECISIONS.md. Demo points in code avoid a table and a migration that the real dataset may reshape.
3. **Rounding.** The weekly amount is rounded to the nearest cent (halves up), and the budget compares that same displayed amount, so a person never sees a price that disagrees with the filter. $910 a month converts to exactly $210.00.
4. **Conditional costs** count as unconfirmed for the budget, consistent with the schema's `CONDITIONAL` meaning.
5. **Unknown distance.** There is no separate "include unmapped programs" control. Distance searches exclude them, and the "all of Arizona" broadening choice includes them; an empty-result note says when such programs exist. The fixtures have none.
6. **Search submits with POST** (changed by the review repairs). Criteria stay out of the address bar and browser history. The trade-offs: results cannot be bookmarked or shared as a link, reloading a results page asks to resend the form, and going Back to one may ask the same, because pages are sent with `no-store`. Search forms carry no CSRF token because a search changes nothing on the server; every state-changing form from milestone 3 on will need one.
7. **Day 60 is exact elapsed time.** A listing is hidden from exactly 60 × 24 hours after its stored confirmation time. Arizona does not observe daylight saving time, so this falls 60 calendar days later in Arizona time, at the confirmation's time of day rather than at midnight. If milestone 4's unpublishing job should use a day boundary instead, search and the job should share the change in `freshness.js`.
8. **The database source filters twice.** Its query leaves out expired listings, and the shared search service checks again, so an expired listing stays hidden even if one layer changes.
9. **Simulated demo date.** A fixed, labeled date keeps the fictional demo and its documented searches reproducible. It applies only to the in-memory demo source, which production refuses; the database source always uses the real clock.

## Verification (commands actually run on the final code)

Automated:
- `npm run check`: 41/41 files pass syntax checking, the Prisma schema is valid, and `npm test` passes **192/192** (0 failed, 0 skipped, 0 cancelled). The review repairs added 13 tests (7 unit, 6 HTTP) and revised others; the slice now has 39 search unit tests and 21 HTTP tests. The unit tests cover:
  - every billing conversion, including **$910/month = $210/week**, rounding, and the filter agreeing with the displayed amount;
  - budget boundaries ($210.00 included, $209.99 excluded), a range's upper bound, a $0 budget, and upfront charges kept out;
  - budget formats: `$1,200.50`, `1,200`, `$ 200` and surrounding spaces accepted; 19 malformed inputs rejected, including `20,00`, `2 00`, `1,2000`, `12,00.50` and `1 200`;
  - day-60 freshness: a provider and a research listing one millisecond before day 60 (shown) and exactly at day 60 (hidden), each listing's own clock, broadening counts that leave expired listings out, a missing confirmation date, a required clock, the database cutoff, and the demo's simulated date (the fixtures would expire January 18, 2027, 17:00 UTC);
  - unknown, conditional and malformed costs; unmapped listings;
  - radius boundaries (9.99 miles in and 10.01 out at 10, and a 10.4-mile listing shown as "About 10 miles" excluded), wireframe distances, and public versus confidential coordinates;
  - publication and Arizona filtering against every non-published status and a Nevada listing; the demo catalog serving published versions only; the database query's filters, cutoff and field list;
  - sorting and tie-breaks, broadening choices and counts, form validation, repeated parameters, and the round trip of the hidden `applied` value.

  The HTTP tests cover POST search; `GET /search` ignoring criteria in the URL; Cancel, including a return to all of Arizona and a 303 to the homepage when nothing is applied; invalid places and malformed budgets keeping the typed values and the last results; `$1,200.50` applying; tampered or oversized `applied` values; form bodies with too many fields or over 4 KB (refused with a 4xx and a 413); and no criteria in any link, form action or asset URL. They also run day 60 through the demo catalog at controlled times just before and at expiry, and through the database catalog with a fixed clock, including an expired row that the search service still hides.
- `npm run test:browser`: **25/25** in headless Chrome 157.0.8103.79, 0 skipped (9 page checks and 16 search checks, up from 19 in total). Search, Apply then Cancel, no matches then broadening, and invalid input (`20,00`, then `Atlantis` for two errors) each run with JavaScript enabled and disabled, using only the keyboard, with a visible focus outline on the controls used. A check that only the JavaScript enhancement announces pending edits confirms that scripts were really off. In both modes, focus starts on the error summary, its link moves focus to the field, and the typed values and last applied results remain. Every navigation request was recorded (the test requires more than 40, including more than 20 POSTs). None had a query string or named a criterion, and every search submission was a POST to `/search`. Also covered: the JavaScript pending-change marker, the narrow-screen jump link, and results, no-match, error and home states at 320, 390, 768 and 1280 px (no horizontal overflow, text at least 16 px, targets at least 44 px, filters beside results at 1280 px and above them at 390 px or less). No external requests or console, CSP or script errors occurred.
- Database tests without a database (`node --test "test/db/*.test.js"`, which does not load `.env`): all **26** Prisma-level tests reported as skipped (25 before, plus the day-60 query test). `npm run test:db` itself was not run; with the placeholder `.env` it cannot connect.
- Temporary scripts in the session scratchpad (outside the repository):
  - Mutation check, rerun on the final code: all 6 reintroduced faults were caught, every file was restored byte for byte, and `git status` was unchanged afterwards. The faults: freshness removed from search (8 failing tests), the database query without the cutoff (2), the old character-stripping budget parser (2), the results form submitting with GET (1), the homepage form submitting with GET (2), and Cancel treated as Apply (1).
  - A focus probe found that Chrome focuses the error summary through `autofocus` with JavaScript disabled. The browser test now asserts this in both modes.
  - POST smoke checks against the database-backed app (see the table below).

Manual:
- Inspected screenshots from the final browser run. `search-no-matches-desktop.png` shows the link-style broadening buttons with counts, the simulated-date notice and the Cancel changes button. `search-error-320.png` shows both errors, the typed `Atlantis` and `lots`, and the last applied results labeled as such. Earlier in the slice, `npm run dev` on port 3124 and a screenshot review led to the 320 px "Go to results" fix.
- Port 3000 still has the SteadRoute `node --watch` dev server that this session did not start. It reloaded the changes and was left running.

Database checks, by engine:

| Engine | What ran | Result |
| --- | --- | --- |
| PGlite 0.4.3 in-process (PostgreSQL 17.5 compiled to WebAssembly), via `npm test` | Migration integrity rules | 70/70 pass (the schema did not change) |
| PGlite 0.4.3 over `pglite-socket`, with Prisma 7.10.1 and `@prisma/adapter-pg` (scratchpad harness, localhost only, stopped afterwards; a harness-only preload limits pg pools to one connection) | On a freshly migrated test database, the 3 Prisma-level search catalog tests, filtered by name. On a second database, `prisma migrate deploy`, one seed run, then the app with `CATALOG_SOURCE=database` on port 3125, exercised by POST requests | All 3 tests pass. The database catalog returns exactly the demo catalog's listings. Its query keeps all four fixtures (provider and research) one millisecond before day 60 and returns none at day 60 or a day later, and a fresh confirmation brings back only that listing. Drafts and a published Nevada listing never appear. Migration and seed passed. The app's `/health` reported the database check as passed. 86442, 10 miles and $200 returned Canyon Path and Riverbend; `$1,200.50` applied; `20,00` and `2 00` each kept the typed value and those two results; Cancel returned to the applied search; Phoenix offered two broadening forms; Cancel with nothing applied redirected home (303); a query string on `GET /search` was ignored. No URL on those pages carried criteria |
| Real PostgreSQL server or Neon | Nothing | Not run. No authorized database is configured |

Skipped or not run: none of the 26 Prisma-level tests in `npm run test:db` has run against real PostgreSQL. On the stand-in, only the 3 affected search catalog tests ran; tests that expect constraint errors desynchronize the socket stand-in, and the migration's integrity rules run in-process in `npm test` instead. Nothing was skipped in `npm test` or `npm run test:browser`.

## Known gaps and limitations

- **Freshness maintenance is not built (milestone 4).** Search hides listings from day 60, but nothing yet requests confirmation at day 30, sends weekly reminders, records unpublishing or requires reviewer reinstatement, and an expired listing's status stays `PUBLISHED`. The PRD's block on new submissions for overdue listings also waits for those workflows.
- **Seeded fixtures expire in a database.** With `CATALOG_SOURCE=database`, the fixtures leave search on January 18, 2027 at 17:00 UTC, and reseeding does not refresh their confirmation dates. The in-memory demo is unaffected because of its simulated date.
- **POST trade-offs.** Results cannot be bookmarked or shared as links, and reloading asks to resend the form. Search forms carry no CSRF token because a search changes nothing; state-changing forms from milestone 3 must add one.
- The reference points are approximate demonstration data, not a permitted city/ZIP dataset (an open decision). Unknown places produce an explanation, never a guess.
- Not in this slice: alternative sorts (program name, weekly cost, most recently reviewed), detailed policy filters, program profiles with sources and reporting, saves (which need sign-in from milestone 3), comparison of up to three programs, the View/Save/Compare card actions, and additional charges (not yet modeled in the schema). The cards show no inert buttons for these.
- Nothing has run against real PostgreSQL or Neon, so database evidence comes only from the PGlite engines.
- The local `.env` still holds the placeholder `DATABASE_URL` and `TEST_DATABASE_URL`. Search works because the catalog defaults to the demo source, but `/health` reports a database failure (503) and `npm run test:db` cannot connect.
- Unchanged from milestone 1 (not rerun): `npm audit` reports 3 high-severity advisories (GHSA-7589-6fvf-x4pw in `effect@3.20.0` via the Prisma CLI); npm withheld the Prisma install scripts; `partialIndexes` is a preview feature; browser checks are desktop Chrome emulation only (no assistive technology, Safari/Firefox, physical tablets or proxy users).
- The AGENTS.md "Current state" paragraph still describes milestone 1 as awaiting a checkpoint. It was left for Build & Prompts to update.

## Next task

1. Owner checkpoints the reviewed search slice on `codex/housing-search`. Suggested commit message: `Add public housing search and results`.
2. Next milestone 2 slice: the program profile page (overview, eligibility, costs, daily rules, services and accessibility, questions and applications, sources and reporting), reached from the result cards, plus alternative sort orders. After that come the detailed policy filters (a migration adding facts in the state-plus-nullable-value pattern) and comparison of up to three programs. Saves depend on sign-in (milestone 3).
3. Real database evidence: replace the `.env` placeholders with an authorized development database and a disposable test database. Then run `db:migrate`, `db:seed` twice, `db:verify` and `npm run test:db` (26 tests), and the app with `CATALOG_SOURCE=database`.

Not authorized by this slice: commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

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
