# Build status

Updated November 24, 2026.

## Current handoff

**Ready for a local foundation commit on `codex/foundation` (reviewed at base `22d1ba0`).** Codex verified that the seed report hides non-fixture details and flags extra rows, the database rejects a second setup administrator grant even after revocation, and private storage refuses paths it cannot resolve.

Independent final checks: `npm run check` passed 27/27 syntax checks, Prisma schema validation and 130/130 tests. `npm run test:browser` passed 9/9. With a fresh in-memory PGlite database, Prisma migration deployment, status and schema comparison passed. After a local harness connection closed on the first repeatability attempt, a fresh run used separate loopback listeners for each step against one database: migration, both seed runs and verification passed with exactly 60 expected rows. Only the harness limited the driver pool for PGlite.

The 23 real-server cases remain unverified. Codex confirmed both database URL settings use the placeholder host, left the private configuration untouched, and ran the database test file without loading that configuration to confirm 23 explicit skips. Claude's mutation results remain separately reported below.

Existing milestone 0 previews are preserved for later selection. Open [the local review page](design-concepts/index.html). Desert Almanac, Wayfinder and Courtyard use the same fictional search, result cards, comparisons and seven-section profiles. ZIP 86442 within 10 miles reproduces the three wireframe programs. A fourth fictional program at 16 illustrative miles exercises unknown costs and comparison replacement. Saves and selections are held in memory for one preview.

## Before-commit repairs (second review)

1. **Seed-report scope and unexpected counts.** `scripts/lib/seed-report.js` now fails verification for any row in any table that is not a seed fixture, fictional or not, and reports it as a count only. Every related record it displays is checked against the fixture IDs, including a participant's agency, facility and primary COIII, an assignment's holder, grantor and scope, and a program-location's program, location and listing versions. A non-fixture record shows as `[not a seed fixture; not displayed]`, and problem messages name program-locations by fixture ID rather than by name. Regressions in `test/seed-report.test.js` (5 tests, previously 3):
   - a clean fixture-only database passes with no problems;
   - extra fictional rows fail with counts only;
   - a seeded participant whose COIII, agency and facility (and an assignment's grantor and scope, and a catalog program, location and version) point at non-fixture fictional records displays none of them.

   The Prisma-level case in `npm run test:db` now also adds an extra fictional account and expects an unexpected-row problem.
2. **A single setup-command administrator grant.** A partial unique index, `access_assignments_one_setup_command_grant` on `grant_source` WHERE `'SETUP_COMMAND'`, allows at most one bootstrap grant across all records, ever. A revoked bootstrap row stays as history, so it still blocks a second one. Later administrators must be granted by an attributable account (PRD §22 recovery uses a separately verified operator). The index is declared in `schema.prisma` through `partialIndexes`, and the migration's generated portion is byte-identical to `prisma migrate diff --from-empty` again. Regressions in `test/migration-constraints.test.js`:
   - a second setup grant is rejected by the index;
   - a new setup grant after the first was revoked is rejected;
   - a later administrator granted by the first administrator's account is accepted.

   There is also a Prisma-level case in `npm run test:db`, and the existing fixture test still requires exactly one bootstrap grant.
3. **Unverifiable storage paths are refused.** `physicalPath` in `src/config.js` now walks with `lstat`. Only ENOENT for an entry that does not exist counts as a missing descendant. A dangling or unresolvable link (`lstat` succeeds but `realpath` fails), any other `lstat`/`realpath`/`stat` error, or an existing ancestor that is not a directory raises `UnverifiablePathError`, and configuration refuses the path. The old code also treated a dangling junction as missing, because `existsSync` follows links, and fell back to the lexical path. A storage path that is an existing file is rejected as well. Regressions in `test/private-storage-path.test.js` (7 tests, previously 5):
   - a dangling junction, and a child path beneath it, are refused rather than resolved lexically;
   - a path through a file is refused;
   - a file used as the storage path is rejected;
   - a genuinely missing descendant is still accepted.

   Link cleanup now checks the link entry itself, so dangling links are removed too.

## Pre-commit review repairs (first review)

Codex's review (recorded here before this repair) independently reran `npm run check` (34/34) and `npm run test:browser` (9/9). It found that `npm run test:db` ran zero tests, applied the migration afresh in PGlite (14 tables), and asked for four repairs with focused regressions. Each is listed with the regression that now covers it.

1. **Log privacy.** The 500 handler logged `error.stack`, which begins with the error message. Error logs now keep only the error name, code, call-site frames (relative to the project) and the page reference (`src/log-safety.js`). The exact `Name: message` header is stripped first, so a multi-line message that contains a frame-like line cannot slip through. Failures after headers were sent no longer fall through to Express 5.3's default handler, which logs the full error object. They are logged safely and the connection is closed. Regression: `test/log-privacy.test.js` (7 tests). It checks that a message containing a connection string, name and DOC number reaches no log line, that query strings are absent, that `console.error` stays unused with Express's development logging active, and that a failed database health check logs no connection details.
2. **Fictional-only seed verification.** `db:verify` printed every participant and every access assignment in the database. The report (`scripts/lib/seed-report.js`) now queries person-level detail only for the seed's fixed IDs and only where the record is fictional, and checks again before printing. Non-fictional rows are reported as counts only and fail verification. Regressions: `test/seed-report.test.js` (3 tests, with a fake client that deliberately returns non-fictional rows), plus a Prisma-level case in `npm run test:db`.
3. **Physical private-storage path.** Validation was lexical. It now resolves the physical location, following symbolic links, Windows junctions and the nearest existing ancestor of a path not yet created. It rejects anything physically inside `public/` or `views/`, stores the validated physical path, and checks again in `src/server.js` after creating the directory. Regression: `test/private-storage-path.test.js` (5 tests). Junctions are created in a temporary directory outside the project and removed with `unlink`, which never touches their targets.
4. **Access-change attribution (PRD §17).** A new `grant_source` column (`ACCOUNT` or `SETUP_COMMAND`) and database rules now apply:
   - Every granted assignment names its granting account. The only exception is an administrator created by the setup command.
   - Suspensions and revocations record actor, time and a non-blank reason together.
   - No account grants itself.
   - Enabled participant capabilities name who changed them.

   The fixtures now follow a real authority chain. A fictional administrator (no credentials) grants the supervisors and the reviewer. Supervisors grant COIIIs at their own facility, the reviewer grants provider managers, and managers grant their program's editor and intake staff. A fictional Mesquite supervisor was added. Regressions: `test/seed-data.test.js` (7 tests, checking the PRD §3/§5 grant authority and timing of every fixture grant), 20 attribution cases in `test/migration-constraints.test.js`, and Prisma-level cases in `npm run test:db`.

The new PGlite test found a defect in repair 4 during this round. A grant with a time and a grantor but no `grant_source` was accepted, because `grant_source = 'ACCOUNT'` evaluates to NULL and a CHECK treats NULL as passing. Both branches now test `grant_source IS NOT NULL`. No other CHECK compares a nullable column with `=`; I audited each one.

`npm run test:db` used to skip the whole suite, and Node's summary then read "tests 0, skipped 0". Each database test now skips individually, so the summary reports all 22 as skipped.

Stale notes corrected: the AGENTS.md "Current state" paragraph, the README's starter-era title, setup, file list and "Begin coding" sections, and this file. My earlier note that CLAUDE.md still required concepts before implementation was wrong; CLAUDE.md already states the revised sequence.

## Milestone 1 outcome

- Express 5.3/EJS 7 application with an app factory (`src/app.js`), entry point (`src/server.js`), validated configuration (`src/config.js`), a lazy Prisma 7 client with the pg driver adapter (`src/db.js`), and structured logging. Logs record request paths without query strings and record errors without messages.
- Provisional, neutral, accessible homepage (skip link, landmarks, visible focus, 44px targets, fluid layout). The copy states truthfully that search and sign-in are not available and that no provider or agency has confirmed anything. No visual direction was selected.
- `GET /health` reports only the database check: skipped, pass, or fail with 503. Deliberate 404, 400 and 500 pages never show error details; 500 pages show a reference that matches the server log.
- Workspace prefixes (`/participant`, `/staff`, `/provider`, `/review`, `/admin`, `/workspace`) return 403 whatever the headers, cookies, query string or method. There is no role switch.
- Security headers: an explicit Content Security Policy with `'self'` only, `frame-ancestors 'none'`, nosniff, `no-referrer`, and `Permissions-Policy` disabling geolocation, camera and microphone. HSTS and `upgrade-insecure-requests` apply in production only.
- Private storage defaults to untracked `private-storage/` and is validated by its physical location; a location that cannot be verified is refused, as described above.
- Prisma schema and migration `20261124151502_foundation` covering PRD tables 1–11 plus three documented supporting tables: `agencies`, `participant_capability_changes` and `location_confidential_details`. The migration was edited in place during this pre-commit repair. It had only ever been applied to in-memory databases, and its generated portion is byte-identical to `prisma migrate diff --from-empty` output.
- Integrity enforced in the database (35 CHECK constraints plus keys and indexes):
  - Agency + DOC number is unique, and DOC numbers are text.
  - Roles go only to professional accounts, and profiles only to participant accounts.
  - Each role has a valid scope, with exactly one matching scope reference.
  - Grants, suspensions, revocations and capability changes are attributed. Only one setup-command (bootstrap) administrator grant can ever exist.
  - Unknown costs never become zero; confirmed costs are complete.
  - Research-only listings stay closed to inquiries and applications.
  - At most one published version exists per program-location; publication needs reviewer attribution.
  - Coordinates are complete pairs, and evidence is dated.
- Fictional seed: 60 rows across 14 tables with fixed IDs, matching the wireframe programs, and every root record is fictional. No seeded account has credentials. The seed refuses to run in production or alongside non-fictional records, and it never deletes data.
- Tooling: README commands, placeholder-only `.env.example`, `.npmrc` (exact pins, engine-strict), `.gitignore` entry for the generated client, `scripts/check-syntax.js`, and `scripts/verify-seed.js` with `scripts/lib/seed-report.js`.

Changed paths: modified `.gitignore`, `AGENTS.md` (the Current state paragraph only, on top of Codex's line), `README.md` and `docs/BUILD_STATUS.md`. New: `.env.example`, `.npmrc`, `package.json`, `package-lock.json`, `prisma.config.js`, `prisma/`, `src/`, `views/`, `public/`, `scripts/` and `test/`. Generated or ignored, not for commit: `node_modules/`, `src/generated/`, `test-results/` and `private-storage/`.

New dev dependency: `@electric-sql/pglite` 0.4.3 (April 2026, Apache-2.0, no dependencies). It is the same version Prisma already installs, so a single deduplicated copy exists. It runs the migration rules in `npm test` without a database service.

Deferred to later milestones by design: credentials, sessions, tokens, TOTP, recovery, the administrator setup command and saved programs (3); verification cases, holds, reports, forms and maintenance ownership (4); the remaining search filter facts and city/ZIP reference points (2); and later workflow tables. Service checks needed in milestone 3: the primary COIII holds current facility authority; no duplicate active assignments; effective dates are enforced at each action; the grantor's authority is checked when granting. The database guarantees attribution but not authority.

## Verification for the second repair round (commands actually run)

- `npm run check`: 27/27 files pass syntax checking, `prisma validate` reports the schema valid, and `npm test` passes **130/130** (0 failed, 0 skipped, 0 cancelled). That is 7 more than the previous 123: PGlite migration rules 70 (+3 setup-grant cases), private-storage path 7 (+2), seed report 5 (+2). `npm test` does not read `.env`.
- Mutation check (scratchpad script, outside the repo): each repair was reverted in turn and the matching regression run. All 5 mutations were caught: unexpected rows accepted again, related records displayed without the fixture check, the bootstrap-grant index dropped, the lexical fallback restored, and dangling links treated as missing. Every file was restored byte-identical.
- `prisma migrate diff --from-empty --to-schema prisma/schema.prisma` output matches the migration's generated portion exactly, and `npm run prisma:generate` regenerated the client.
- `npm run test:db`, an additional run outside the request. A `.env` was created locally at 16:44 UTC, after the previous round. Every line in it is the uncommented `.env.example` placeholder; no real values were inspected or printed, only key names and whether each value equals the placeholder. So `TEST_DATABASE_URL` points at the literal host `HOST`. The suite's setup hook could not reach it, all 23 tests were cancelled, and the exit code was 1: **not run**, and not a code failure. The same file run without `.env` (`node --test "test/db/*.test.js"`) reports 23 skipped, exit 0.
- Not rerun this round: `npm run test:browser` (no view, CSS or route change; 9/9 in the previous round) and the PGlite socket-harness Prisma flow (migrate, seed twice, verify). That flow last passed in the previous round, before the new index and the stricter report, so it was stale at Claude’s handoff. See the independent final checks above.

Database checks, by engine:

| Engine | What ran | Result |
| --- | --- | --- |
| PGlite 0.4.3 in-process (PostgreSQL 17.5 compiled to WebAssembly), via `npm test` | Real `migration.sql` applied to a fresh in-memory database; 70 cases covering identity, role/scope, attribution (including the single bootstrap grant), catalog facts, publication, coordinates and evidence | 70/70 pass; 14 tables, 35 CHECK constraints, no rows left after rollbacks |
| PGlite 0.4.3 over `pglite-socket` with Prisma 7.10.1 (scratchpad harness) | Not rerun this round | Previous round passed, but predates this round's migration index and report changes |
| Real PostgreSQL server (any version) or Neon | Nothing | Not run. The local `.env` holds placeholders only, and the installed PostgreSQL 18.6 is client-only |

Skipped or not-run tests: the 23 Prisma-level tests in `npm run test:db` did not run (cancelled with the placeholder `.env`, skipped without it). Nothing was skipped in `npm test`.

From earlier rounds and not repeated: `npm run test:browser` 9/9 (previous round), a manual `npm start` route check on port 3123, and visual inspection of screenshots at 320 and 1280 px (first round).

## Known gaps and limitations

- Not run against real PostgreSQL or Neon: migrate, two seed runs, verify, or the 23 `npm run test:db` cases. Neon's PostgreSQL version support was not checked. The migration uses no PostgreSQL 18-only features, and IDs are generated client-side.
- The local `.env` holds the uncommented `.env.example` placeholders for `DATABASE_URL` and `TEST_DATABASE_URL`, so `npm run test:db` fails to connect and `npm start` would report the database check as failed (503). Comment out those two lines until real values are configured. I did not modify `.env`.
- `npm audit`: 3 high-severity advisories, all GHSA-7589-6fvf-x4pw in `effect@3.20.0`, pinned by `@prisma/config`. Only the Prisma CLI uses it, on trusted config input. The only fix offered is a downgrade to Prisma 6.12, which was rejected. Revisit on the next Prisma 7 patch. This is unchanged by the PGlite addition.
- npm 11 allow-scripts withheld the install scripts of `prisma` and `@prisma/engines`. The CLI still works. Approving the scripts is left for review.
- `partialIndexes` is a Prisma preview feature, pinned with Prisma 7.10.1.
- Not covered by the private-storage check: a link placed inside `public/` that points into private storage. `public/` holds tracked files, and Express's static handler follows links.
- Node's default output for uncaught exceptions outside request handling (startup or shutdown code) still prints the message. Request errors and health checks are covered.
- The fictional administrator stands in for the controlled setup command, which is not built yet. It has no credentials and cannot sign in.
- Browser checks used desktop Chrome emulation only: no assistive technology, Safari/Firefox, physical tablets or proxy usability testing.

## Next task

1. Amber can commit the verified foundation and pending build-workflow documents on the feature branch. Suggested message: `Add milestone 1 application foundation`. Include only the reviewed paths and the placeholder example. Keep the local environment and generated files out of the checkpoint.
2. Real database evidence: the owner replaces the `.env` placeholders with an authorized development database (Neon direction) and a separate disposable test database. Then run `npm run db:migrate`, `npm run db:seed` twice and `npm run db:verify`, migrate the test database, and run `npm run test:db`. Expect all 23 tests to run.
3. Milestone 2, the tested fictional research journey with provisional accessible UI. It needs a permitted city/ZIP reference dataset (an open technical selection in DECISIONS.md) and extends `listing_versions` with the remaining filter facts using the same state-plus-nullable-value pattern.

Not authorized by this milestone: commits, pushes, deployment, service provisioning, paid calls, approving npm install scripts, and contact with real providers.

## Verification recorded by the preview milestone

- Ran `Get-Location`, `git status --short --branch`, `rg --files`, `node --check docs/design-concepts/catalog.js`, `node --check docs/design-concepts/preview.js` and `git diff --cached --name-only`. Both preview scripts passed syntax checking.
- Ran temporary browser checks with `node $taskFile`, using installed Chrome and bundled Playwright to open the local HTML files directly. All three directions passed layout and interaction checks at 1440×900, 768×1024, 390×844 and 320×740. The inspected search, results, comparison, detail, saved, empty and replacement states had no horizontal overflow. No external resource requests or page errors were observed in the tested flows.
- Exercised pending/apply/cancel, invalid destinations, strict budgets, explicit inclusion of unknowns, two- and three-program comparisons, fourth-choice cancellation/replacement, cost sorting, return navigation, temporary saves, source expansion and closed inquiry/application controls. Checked Tab, Enter, Space and Escape, skip navigation, visible focus and focus after closing a dialog. Sampled search text/background pairs met 4.5:1 and measured search/navigation controls were at least 44 CSS pixels high on desktop and phone.
- Visually inspected rendered desktop and phone captures of search, results, comparison and detail for all three directions. At phone widths the extra filter panel collapses and comparisons stack by topic. These are browser-emulation and design checks. Volunteer usability, assistive-technology testing, physical tablets, server permissions and integrations remain unverified.
