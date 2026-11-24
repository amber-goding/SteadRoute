# SteadRoute

Owner: Amber Goding. Planning baseline prepared November 24, 2026.

SteadRoute helps people preparing for release compare Arizona reentry transitional housing and sober living programs. This repository holds the shared instructions, the complete approved PRD and screen figures, the implementation sequence and the application. Milestone 1 (the application foundation described below) is implemented and awaiting review; the research journey and all other workflows are not built yet. See `docs/BUILD_STATUS.md` for verified results and open gaps.

## Application (milestone 1 foundation)

One Node.js/Express application with EJS pages, plain CSS and Prisma/PostgreSQL. What works today: a provisional accessible homepage, static assets, `/health`, deliberate 404/403/500 pages, validated configuration, the initial people/scoped-access/catalog schema with one migration, and a repeatable fictional seed. Search, sign-in and every role workspace are not built; workspace URLs return 403 regardless of headers, cookies or query strings.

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
| `npm run dev` | Start with automatic restart on file changes (`node --watch`). |
| `npm start` | Start the server (documented entry point: `src/server.js`). Default `http://127.0.0.1:3000`. |
| `npm run check` | Syntax-check project files, validate the Prisma schema and run `npm test`. |
| `npm test` | Unit, HTTP, log-privacy, seed and migration-rule tests. The migration rules run on the in-process PGlite engine (PostgreSQL compiled to WebAssembly); no database service or browser is needed. |
| `npm run test:browser` | Keyboard and responsive-layout checks in Chrome at 320, 390, 768 and 1280 px. Screenshots go to `test-results/browser/` (untracked). |
| `npm run test:db` | Prisma-level database tests against a real PostgreSQL database. Runs only when `TEST_DATABASE_URL` points to a disposable, already-migrated database; otherwise every test is reported as skipped. |
| `npm run prisma:validate` / `npm run prisma:generate` | Validate the schema / regenerate the client. |
| `npm run db:migrate` | Apply committed migrations (`prisma migrate deploy`). |
| `npm run db:migrate:status` | Show migration status. |
| `npm run db:seed` | Upsert the fictional development records (safe to run repeatedly). |
| `npm run db:verify` | Read-only check of the seeded records and key invariants. Prints names, DOC numbers and roles only for the seed's own fictional records; anything else appears only as a count and fails verification. |

Database workflow against an authorized development database: `npm run db:migrate`, `npm run db:seed` (twice is fine), then `npm run db:verify`. The seed refuses to run when `NODE_ENV=production` or when the database already holds records not marked fictional, and it never deletes data. Every seeded grant is attributed: a fictional administrator (no credentials; stands in for the controlled setup command, which is not built yet) grants supervisors and the reviewer, who grant the rest. For `npm run test:db`, first migrate the disposable test database (`DATABASE_URL=<test url> npx prisma migrate deploy`), then set `TEST_DATABASE_URL`.

Server logs record request paths without query strings. Error logs keep the error name, code, call-site frames and a reference shown on the error page, never the error message.

### Health response

`GET /health` reports only checks the process performs. Today that is the database: `skipped` when `DATABASE_URL` is unset, `pass` after a `SELECT 1` succeeds, or `fail` with HTTP 503. Storage, email, scanning and scheduled jobs do not exist yet and are not listed.

### Layout

- `src/` server code: `server.js` (entry), `app.js` (Express app factory), `config.js`, `db.js`, `log-safety.js`, `routes/`, `middleware/`.
- `views/` EJS pages and partials. `public/` static assets served at `/assets`.
- `prisma/` schema, migrations, fictional seed. `scripts/` syntax check and seed verification (`scripts/lib/seed-report.js`). `test/` automated tests.
- `private-storage/` (untracked) is the default private file directory. Configuration rejects any location physically inside `public/` or `views/`, following symbolic links and Windows junctions, and checks again after creating the directory.

### Dependencies

| Package | Version | Why |
| --- | --- | --- |
| express | 5.3.0 | Approved web framework; current 5.x release with October 2026 security fixes. |
| ejs | 7.0.2 | Approved templating; same long-time maintainer; includes the v6 prototype-pollution mitigation. |
| helmet | 8.3.0 | Maintained security headers. The Content Security Policy is configured explicitly rather than relying on defaults. |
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

Milestone 1 (foundation) is implemented and awaiting review and an owner-approved checkpoint. Next is the tested core research journey with provisional accessible UI; then the owner reviews the three existing concepts and records a selection before styling expands across the remaining workspaces. Codex normally plans and reviews in Build & Prompts while Amber runs implementation prompts in Claude Code; either tool may switch roles through the shared handoff, with one implementation writer at a time. No service credentials are included. Configure secrets outside chat when required. Hosting provisioning, paid calls, commits and deployment require separate authorization. Do not create prompt history; keep concise current status and decisions instead.
