# Railway fictional demo deployment plan

Prepared December 8, 2026 on `codex/railway-demo-preparation` (HEAD `4ea8d5c`) by Claude (Sonnet 5.5) for Codex review and Amber's decisions. **Planning and local verification only.** No application code, dependency, schema, authentication behavior, service, account, charge, message, commit or deployment was changed or created. Amber's target is recorded in [DECISIONS.md](DECISIONS.md#hosted-fictional-capstone-demo-target---december-8-2026).

## Approval status

Amber approved the corrected design on December 8. This decision supersedes proposal-stage approval language below. The next implementation task is H0. Provisioning, spending, destructive resets and rollout require separate authorization.

## Codex review - December 8

The runtime-wiring gap is confirmed by reading `src/server.js` and `src/app.js`; this is a planning checkpoint, not deployment readiness. The following recommendations supersede the original recommendations for D3/D8, D7 and D5 below. None is approved merely by being written here.

- **D1/D3/D8: two surfaces, with a mandatory presenter-controlled DOC gate.** A public `doc` address plus a server surface flag does not establish an approved workstation: anyone with credentials could visit that address from another computer. Keep the server-configured surface split, and require a separate, short-lived, revocable server-issued workstation grant before DOC sign-in and on every protected DOC operation. The presenter enables a dedicated demo browser through a rate-limited secret exchange; the secret never enters a URL or log. Store the grant server-side and its opaque credential in a Secure, HttpOnly, host-only cookie. Staff still use individual passwords, current facility permissions and existing session limits. Expiry/revocation must deny even an otherwise valid staff session; valid staff credentials or a replayed staff cookie without the workstation grant must fail on the DOC address itself as well as on `web`. This demonstrates a presenter-authorized browser context, not verified device identity, onsite networking or actual DOC approval. Provider/reviewer/admin accounts cannot use the DOC exception. PRD §5/AC09 must record this hosted-fictional-only extension if Amber approves it; standard and future real deployments retain their rules.
- **D2: recommend hosted administrator MFA**, using a desktop TOTP generator if Amber wants no phone during presentation. This keeps the local designated-administrator exception local. A desktop generator supplies a real second-factor code; it is not an application bypass.
- **D4: keep the simulated outbox and protected presenter console.** It handles fictional recipients only and sends no real email. Presenter access and DOC workstation authorization use separate credentials and grant no application role.
- **D7: controlled fixture reset, not an in-place freshness refresh.** Recommend a separately authorized reset/recreation of the fictional rehearsal dataset with coherent confirmation, review and support dates and explicit simulation labeling. Do not merely advance live listing confirmation timestamps before a presentation. Warn that a reset removes the current fictional work, and invalidate sessions and one-time credentials so restoration cannot silently revive access. No automatic reset at startup or deploy.
- **D6/D9: external resources remain separately authorized.** Neon Free is a reasonable rehearsal target for the real PostgreSQL checks. Railway Hobby has a $5 minimum with additional usage possible; the two-service $5 estimate is unmeasured. Amber chooses the spending ceiling before subscribing/provisioning. A configured hard usage limit can take the demo offline; verify its scope in the dashboard. Code approval alone authorizes no account, project, charge or deploy.
- **D5 can wait until rollout.** Recommend a reviewed GitHub commit with automatic deployments disabled for the rehearsal, rather than uploading an arbitrary working tree. Railway repository authorization and the initial deployment remain separate actions.
- **D10 and the test harness are engineering details**, not additional product-policy decisions. Retain pinned versions unless a justified change is needed. Continue the existing Claude writer/Codex reviewer handoff; extra Opus reviews and research subagents are not prerequisites (AGENTS.md requires owner authorization for delegation).

Codex independently checked the current Railway pricing, usage controls, GitHub autodeploy controls, Config as Code deprecation, edge-header docs and Neon plan page. Claude's 48 preflight test results below remain reported evidence and were not rerun for this documentation review. `git diff --check` passed. No application code or infrastructure changed.

## 1 Scope and boundaries

- **Target (Amber, December 8):** a hosted **fictional** capstone demonstration with participant, DOC and provider workspaces on Railway, with Neon PostgreSQL. It is not a real DOC deployment, a production data store, provider participation or a tablet delivery path. Real DOC enforcement, managed workstations, real mail and real data still need their own authorizations (AGENTS.md; PRD §5, §22).
- Hosted data must stay visibly fictional and separate from any future production data (PRD §22 "keep one authoritative database and separate development/demo data").
- Provider, reviewer and every non-exempt professional account keep MFA. The December 4 password-only exceptions stay local until Amber approves the exact changes in [§4.3](#43-exact-proposed-changes-to-the-local-only-exceptions).
- Evidence is labeled **verified locally (new)**, **previously reported**, **documentation (read, not exercised)** or **unverified**.

## 2 Recommended design (one design)

**One Railway project and one environment (`demo`), two always-on services built from the same repository and image, one Neon project holding one fictional database.**

| Piece | Recommendation |
| --- | --- |
| `web` service (public surface) | Public research and comparison, participant sign-in and workspace, provider/reviewer/administrator workspaces (MFA), enrollment redemption, presenter console. Migrations run here, as the pre-deploy command. |
| `doc` service (simulated approved-workstation surface) | The same code started with `HOSTED_DEMO_SURFACE=doc`. Serves only `/health`, assets, the DOC sign-in and facility staff routes (COIII and supervisor workspaces, enrollment of COIIIs, DB-backed participant activation and reset console). Its own generated domain. |
| Context decision | Made by **server configuration** (`HOSTED_DEMO_SURFACE`), never by a header, cookie, hostname or form field. This is the hosted analog of the local two-listener simulation and of the DECISIONS.md "agency-controlled entry". |
| Database | Dedicated fictional Neon project. Keep a clean fictional baseline and one live rehearsal database used by both services. Restore or recreate only with Amber's explicit authorization (§5). Use direct connections with `sslmode=verify-full`. |
| Profile switch | New `DEPLOYMENT_PROFILE=hosted-fictional-demo` (default `standard` = today's behavior). It requires `NODE_ENV=production`, so cookies, HSTS, the view cache and the production refusals of local demo variables all stay on. |
| Data guard | At startup the profile refuses to run unless every agency, facility, account, organization and location is `is_fictional` (the seed's own test, reused). |
| Mailbox | Database-backed simulated outbox plus a **presenter console** behind a separate random key. Never public. The local file mailbox and loopback demo are not started on Railway. |
| Setup/config | Railway dashboard service settings (documented checklist), not `railway.json`: Railway has deprecated Config as Code (see §3 G12). |

Rejected alternatives: (a) one service with a client-held "workstation cookie": the context would depend on something the browser holds and can copy, unlike an agency-controlled entry; (b) hosting the loopback demo or its PGlite database: it is single-process, resets on exit, binds loopback only and its mailbox writes tokens to local files.

## 3 Audit findings

### 3.1 What is wired where (code read)

| Workflow | Ordinary server (`npm start`, `src/server.js`, production/database mode) | Local-only runtime |
| --- | --- | --- |
| Search, results, profiles, comparison | Yes (database catalog is required in production) | Demo catalog in `npm run dev` |
| Participant sign-in, sessions, saved programs | Yes, database store | In-memory store in `npm run dev` |
| Participant activation and reset by staff | **No path.** Codes are issued only by `demoStaffRouter`, which is mounted only with the in-memory demo store and a hard-coded in-memory officer ID (`src/routes/demo-staff.js:25`; `src/app.js:84-86`). The service `participantEnrollment.issue` itself checks a database COIII assignment (`src/auth/participant-enrollment.js:35`, `database-store.js:52`), so it can be reused. | Legacy workstation listener (`DEMO_ENROLLMENT_STAFF_PASSWORD`) |
| Professional sign-in with MFA | Mounted only if `PROFESSIONAL_MFA_KEY` is set, and then **only the `/professional` router** with no workspaces (`src/server.js:56-59`, `src/app.js:88-91`) | n/a |
| Professional enrollment, recovery, COIII/supervisor workspaces, provider workspaces, publication review, drafts and proposals | **No.** `src/server.js` never passes `professionalEnrollment`, `staffWorkspaces` or `providerWorkspaces`; `src/app.js:60-77` also requires `isDemo`, non-production and the demo catalog | `npm run demo:professionals` (PGlite, in memory, loopback, port 3002) |
| Participant sign-in beside the professional workspaces | n/a | **Not together.** `scripts/professional-demo.js:26-27` passes no `participantAuth`, so participants cannot sign in in that demo |
| Credentials for any seeded account | None. Seeded accounts have no credentials (`prisma/seed-data.js:6-10`). The only creation paths are the enrollment redemption (demo-only) and the demo script's direct administrator credential insert (`scripts/lib/professional-demo.js:55`) | |

So there are three disjoint local runtimes and **no runtime that serves all three workspaces on a real database.** Today a production deployment could show public research and a participant sign-in page that nobody can activate.

### 3.2 Evidence-backed gaps

| ID | Gap | Evidence | Closed by |
| --- | --- | --- | --- |
| G1 | No composition root serves participant, DOC, provider, reviewer and administrator workspaces on a real database | §3.1 table | H2 |
| G2 | Hosted context cannot be decided by loopback checks | `isLocalBrowser` requires a loopback socket and host (`src/auth/browser-tokens.js:12-15`); `professional.js:41`, `app.js:68,81` use it | H3 |
| G3 | Seeded accounts have no credentials; no controlled first-administrator command exists | seed header; README Commands ("not built yet") | H4 |
| G4 | Seed refuses `NODE_ENV=production` (`prisma/seed.js:21`), but the hosted app must run in production mode | code | H4 (separate guarded command; `seed.js` unchanged) |
| G5 | No visible "fictional" label in database mode: the notice depends on `catalogIsDemo` (`views/partials/demo-notice.ejs`). `noindex` is already in `top.ejs:8` | code | H1 |
| G6 | The database catalog uses the real clock. All four current published fictional listings were last validly confirmed Nov 19, 2026 and reach day 60 on **Jan 18, 2027 at 17:00 UTC**. Desert Crossing's Nov 5 date is its review/publication date, not its confirmation date. The hosted demo decays on the real clock | Codex imported the actual `listingVersions` fixtures and computed all four expiry instants; `database-catalog.js`; PRD §9 | H4 (controlled fictional fixture reset; see Codex review) |
| G7 | The rate limiter keys on `req.ip` and nothing sets `trust proxy`, so behind Railway every visitor shares the edge's address and the 60-per-15-minute network bucket | `src/routes/participant.js:66`, `professional.js:81`, `professional-enrollment.js:49-58`; `grep "trust proxy"` finds nothing. Railway documents `X-Real-IP` (client IP) but **not** `X-Forwarded-For` | H1 |
| G8 | Simulated mailbox writes token links to local files in a per-run directory (`scripts/professional-demo.js:15-23`); two services and a redeploy would lose or split them | code | H5 |
| G9 | `.env.example` uses `sslmode=require`; the installed driver (pg 8.23.1 / pg-connection-string 2.14.1) treats it as `verify-full` and prints a security warning about a future libpq-semantics change | new local check, §11 | H1 (use `verify-full`) |
| G10 | `prisma` is a devDependency, `postinstall` runs `prisma generate`, and pre-deploy would run `prisma migrate deploy`. Prisma's docs warn that platforms pruning devDependencies need `prisma` in `dependencies`; Railpack's install, pruning and NODE_ENV-at-build behavior are **not stated** in its docs | `package.json`; docs | H1, then confirm on first build |
| G11 | `createEnrollmentDemo` (the fixture behind all provider/staff tests) hard-codes PGlite (`scripts/lib/professional-demo.js:41-47`), so no race test ever had two connections | code; BUILD_STATUS limitations | H0 |
| G12 | Railway Config as Code (`railway.json`) is **deprecated**: existing files stop being read **2027-01-01** and new services cannot opt in; the replacement is `.railway/railway.ts` | Railway docs (§13) | Use dashboard settings now (§6) |
| G13 | Migrations have run only from empty on PGlite. Only `20261206120000_capability_delegations` backfills existing rows (window-function `UPDATE`, then `SET NOT NULL`); it has never run over populated tables. Ten migrations define or replace trigger functions, and four drop and re-add a CHECK constraint in the same file (re-adding validates existing rows) | new static scan, §11 | H0 |
| G14 | Seeded facility settings (Saguaro inquiries on / applications off; Mesquite both on) are set only by the local demo script (`scripts/lib/professional-demo.js:52-53`) because facility-settings management is not built | code | H4 |
| G15 | The local PostgreSQL 18.6 install on this computer is incomplete (`psql`/`initdb` present, `share/postgres.bki` missing, no service, no Docker), so **no real PostgreSQL was available to run any database check in this task** | new local check, §11 | Decision D9 |

## 4 Phone-free hosted DOC access

### 4.1 Invariants (all preserved)

Individual email-and-password sign-in; current facility scope on every request; 15-minute idle and 8-hour absolute limits with password re-sign-in; denial of other facilities; denial in the outside context even for a valid session; no authenticator or phone for DOC staff; provider, reviewer and every other professional keep MFA; no shared or hard-coded staff passwords; hosted data fictional.

### 4.2 Design

1. Two services share one database. Server configuration selects the routes. On `doc`, require a valid server-issued workstation grant before staff sign-in and on each protected request. On `web`, refuse DOC-only staff sign-in before creating an MFA challenge or session. Test this explicitly because removing the password-only predicate alone routes a valid password into the usual MFA setup.
2. The `doc` sign-in accepts only accounts matching today's `demoDocAccount` predicate (fictional, every current assignment SUPERVISOR or COIII at a facility). Provider, reviewer and administrator accounts get the same generic "couldn't sign you in" and use the main site.
3. DOC accounts are created by the existing enrollment flow (supervisor invites COIIIs on `doc`; administrator invites supervisors on `web`), redeemed by a link that sets a 12-64 character, common-password-checked passphrase. No password is set in environment variables.
4. Cookies are host-only with the `__Host-` prefix on both services (Secure, Path=/, no Domain). Browsers therefore never carry a DOC cookie to `web`.
5. A DOC session token sent to `web` anyway (for example by a script) is rejected and deleted: `readSession` deletes a `workstationOnly` session whose method is invalid (`src/auth/professional-auth.js:138-143`). `verifiedActor` refuses it without deleting (`professional-actor.js:12-15`). Fails closed. The AC09 "same active session" proof is therefore an automated replay (§8), not a manual browser step.
6. The `doc` pages carry a persistent banner: "Simulated approved DOC workstation. Fictional demonstration; this connection is not a verified DOC entry."

### 4.3 Exact proposed changes to the local-only exceptions

Nothing below is implemented. Each needs Amber's approval (D3) and PRD §5/AC09 wording to change with it.

| # | Where (today) | Today | Proposed |
| --- | --- | --- | --- |
| 1 | `src/config.js` (new, near :195-213) | `DEMO_ENROLLMENT_STAFF_PASSWORD` demands the demo catalog, a loopback host and non-production | **Unchanged and still refused in production.** Add `DEPLOYMENT_PROFILE` (`standard` \| `hosted-fictional-demo`) and `HOSTED_DEMO_SURFACE` (`web` \| `doc`). Profile requires `NODE_ENV=production`, database catalog, `DATABASE_URL`, `PROFESSIONAL_MFA_KEY` and, on `web`, `HOSTED_DEMO_PRESENTER_KEY` |
| 2 | `src/auth/browser-tokens.js` and the workstation guard | Loopback socket and loopback hostname | Preserve the local check. Hosted requires both the configured DOC service and a current server-side grant for the presenting browser (§4.4). A service name, hostname or request assertion alone cannot authorize staff access. |
| 3 | `src/app.js:60-92` | Staff, provider and enrollment routers mount only when `professionalAuth.isDemo`, non-production and demo catalog; DOC gate uses `isLocalBrowser` | New hosted branch: `doc` mounts DOC routers behind `workstationContext`; `web` mounts provider, reviewer, administrator and enrollment routers with MFA sessions only. Existing local branch untouched |
| 4 | `src/routes/professional.js:41` and `:14` | Demo auth is 403 off loopback; cookies use `demo-enroll-`/`demo-doc-` prefixes | Hosted uses `workstationContext` for the 403 and the `__Host-` prefix |
| 5 | `src/auth/professional-auth.js:31` | Throws when `passwordOnlyAccount && !isDemo` | Replace the boolean with an explicit exception scope `local-demo` \| `hosted-demo-doc`; still throws for any other combination, and for `hosted-demo-doc` unless the profile guard passed |
| 6 | `professional-auth.js:60-69, 138-140`; `professional-actor.js:14` | Password-only start and session validity use `passwordOnlyAccount` | Same predicate, supplied per surface: `demoDocAccount` on `doc`; **none** on `web` |
| 7 | `src/staff/workspaces.js:30`, `src/provider/workspaces.js:41` | `passwordOnlyAccount` **defaults** to `demoDocAccount` | Remove the default so every composition states it (a missing argument can no longer silently enable the exception) |
| 8 | `src/auth/professional-enrollment.js:21-28` `designatedDemoAdministrator`, `passwordOnlyDemoAccounts` | One server-designated fictional administrator is password-only at the local workstation | **Not extended to hosted** by this plan (D2). Hosted administrator uses MFA |
| 9 | `src/server.js:52-59` | Legacy in-memory workstation or MFA-only `/professional` | New hosted composition (H2) builds all services from the Prisma client; the in-memory demo store, loopback listener and PGlite are never imported on Railway |
| 10 | `src/routes/demo-staff.js` | Participant activation only for the in-memory officer ID | New database-backed router on `doc`, authorized by a current COIII facility assignment through the existing `participantEnrollment.issue` |
| 11 | New startup guard | none | Refuse to start the hosted profile unless every agency, facility, account, organization and location is fictional; re-checked by the init command |

**Still denied in hosted (tests required):** another facility's queue; a non-fictional account; a mixed-role account (COIII plus provider or administrator); a pending, suspended or expired account or assignment; an expired idle or absolute session; any DOC route on `web`; any provider, reviewer, administrator or participant route on `doc`; request headers, `Host`, `X-Forwarded-*`, cookies or form fields that claim a surface, role or facility.

### 4.4 Simulated versus real

| Shown by the hosted demo (server-configured separate entry) | **Not** shown or verified |
| --- | --- |
| The application responds to a server-designated DOC context and denies the same credentials, sessions and routes in the outside context | That ADCRR's network, gateway or managed devices can tell an onsite workstation from a remote connection |
| Individual sign-in, facility scope, session limits, suspension and expiry enforced on every request | That DOC approves password-only sign-in, the workstation, the network path or the vendor tablet |
| No phone or authenticator is needed by the DOC user in the app | That personal-phone, home-access or telecommuting rules are met (ADCRR DO 513 §1.7.7, DO 520 §§3.2-3.5, DO 102 §6 as cited in DECISIONS.md) |

The DOC address is publicly reachable. Before the talk, the presenter authorizes one dedicated browser profile through a rate-limited exchange. Require a separate DOC setup secret and keep the short-lived, revocable grant server-side. Only an opaque credential travels in a secure host-only cookie. Check the grant on sign-in and each protected request, even during an active staff session. A fresh browser at the same address must be denied. This exercises browser authorization in the simulation. Actual managed-device and onsite network enforcement require agency validation.

### 4.5 Administrator, provider and reviewer access

Provider, reviewer and administrator accounts sign in on `web` with MFA. Use separate browser profiles for the editor and reviewer and complete MFA privately just before their scenes. An existing authenticator can supply the codes. A custom code generator is unnecessary for the walkthrough.

## 5 Data, initialization, mailbox and participants

- **Initialization (H4)** uses a separate, guarded command against the dedicated fictional database. Prepare and verify the fictional baseline, apply facility settings, then initialize the administrator through controlled setup and complete MFA. Enrollment, verification and role assignment for demonstration staff follow the usual workflows. Keep the existing production seed refusal.
- **Freshness and repetition (D7).** Rehearse with a baseline whose fictional review, support and confirmation dates make sense together. Keep normal expiry and publication rules during the demo. Any destructive reset requires Amber's separate approval and invalidates old sessions, workstation grants and one-time codes across both services. Redeploying preserves rehearsal work.
- **Participant used for the handoff.** Seeded Participant C (`A0007733`) is pending at Saguaro. In H6 the verified Saguaro COIII issues C a single-use activation code. The participant uses the facility link on `web`, chooses their own password, then signs in. Bookmark `/participant/sign-in/<Saguaro facility ID>` for the presenter. The normal database-backed entry expects a facility-provided link. A and B are already active and have no password, so neither is eligible for activation or reset. Use the ordinary rules without changing their records. Once C is active, repeat rehearsals can start with sign-in.
- **Mailbox (H5).** New table `demo_outbox` (recipient, purpose, link and manual code, expiry, created time), written by the enrollment `deliver` hook, **fictional `@fictional-demo.example` recipients only** (`demoEmail` already enforces this), purged after expiry. Read only through `/demo-presenter/mailbox` on `web`, which requires a separate random `HOSTED_DEMO_PRESENTER_KEY` (32 or more characters, sealed variable), exchanged for a short HttpOnly cookie, compared in constant time, rate-limited, `no-store`, absent unless the hosted profile is on. It grants no application role. Tokens are never written to logs (the logger records paths only).
- **Visible labeling (H1).** A fictional-demonstration banner on every page in the hosted profile (database mode currently shows none), `X-Robots-Tag: noindex` and `/robots.txt` disallow beside the existing meta tag.

## 6 Build, start, migration, health, proxy, cookie and storage specification

| Concern | Specification | Status |
| --- | --- | --- |
| Node | `engines.node` is `^24.11.0 || ^26.0.0`; Railpack reads `engines.node` (docs). Confirm the resolved version in the first build log | Documentation; unverified |
| Install/build | Railpack default. Build command `npm ci && npx prisma generate` set explicitly in the dashboard; move `prisma` to `dependencies` (G10, D10) so the CLI exists at pre-deploy | Unverified until first build |
| Start | `node src/server.js` (not `npm start`, which loads `.env` through `--env-file-if-exists`; harmless on Railway but unnecessary) | Verified locally to boot (§11) |
| Pre-deploy (web only) | `npm run db:migrate` (`prisma migrate deploy`), a separate container with the service variables, no volumes, no retry; a non-zero exit stops the deployment (docs). `doc` has none and refuses to start if the latest migration is not applied (H1 schema guard) | Documentation |
| Migration connection | Direct Neon URL. Prisma's schema engine does not support PgBouncer pooling and takes a 10-second advisory lock; Neon says migrations use the direct URL. Prisma 7 removed `directUrl`, so `prisma.config.js` (currently `url: process.env.DATABASE_URL`) must read a dedicated migration variable first | Docs; H1 change |
| Runtime connection | Same direct URL: two services times the adapter's default pool of 10 is far below Neon's `max_connections` (901 at 2 CU). Pooled URL is not needed and Neon's docs do not state Serializable/`FOR UPDATE` behavior through it (code uses 7 raw statements, `FOR UPDATE`/`FOR SHARE` and Serializable transactions, no session-level SQL, no advisory locks, no LISTEN) | Code scan verified (§11) |
| SSL | `?sslmode=verify-full` (Neon recommends it; `require` triggers a driver security warning, verified locally). Omit `channel_binding` | G9 |
| PORT/host | `PORT` is injected; production default host is `0.0.0.0` (verified by `loadConfig`); invalid `PORT` is refused | Verified locally |
| Health | `/health` returns 200 `{"status":"ok"}` or **503** when the database check fails (3 s query timeout, 5 s connect timeout). Railway checks only at deploy, from `healthcheck.railway.app`, any 2xx, default 300 s. Nothing filters by hostname on `/health` | Verified locally (503, no host filter) |
| Neon cold start | Compute suspends after 5 idle minutes and resumes in "a few hundred milliseconds" (docs; longer after 7 idle days). Do not add an external uptime ping: it would burn the free 100 CU-hours | Documentation; measure at rehearsal |
| HTTPS/proxy | TLS ends at Railway's edge (docs); `X-Forwarded-Proto` is always `https`; client IP is `X-Real-IP`. Do **not** set Express `trust proxy` (X-Forwarded-For is undocumented). Add `clientIp(req)`: validated `X-Real-IP` in the hosted profile, else the socket address. Test at rehearsal that a client-supplied `X-Real-IP` is replaced; if it is not, fall back to per-account limits only | Docs; H1; unverified |
| Cookies | `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Strict`, host-only, on both services; HSTS and CSP already present in production | Headers verified locally (§11); cookie flags by existing tests |
| Private storage | `PRIVATE_STORAGE_DIR` is created at startup on Railway's ephemeral disk; no uploads are built, so no volume or object store is needed. Volumes mount only at runtime. An S3-compatible adapter is future work (PRD §22) | Verified to start locally |
| Variables (per service, sealed where secret) | `NODE_ENV=production`, `DEPLOYMENT_PROFILE`, `HOSTED_DEMO_SURFACE`, `DATABASE_URL`, migration connection on the migration runner, shared `PROFESSIONAL_MFA_KEY`. Use separate secrets for the mailbox on `web` and workstation authorization on `doc`. Refuse to start the hosted service if its required secret is missing. Keep local `DEMO_*` settings off Railway. | |
| Railway settings | Entered in the dashboard from a checklist (G12); revisit `.railway/railway.ts` later (its pre-deploy and timeout keys are not stated in the docs read) | |

## 7 Bounded implementation steps

Each step is one prompt to Claude Code (Sonnet 5.5 unless noted), ends with its tests and a stop condition, and does not provision anything. No step edits `prisma/seed.js`, weakens a gate or touches PRD requirements without the decision it names.

| Step | Outcome | Main paths | Tests / stop |
| --- | --- | --- | --- |
| **H0** Real-PostgreSQL harness (needs D9 to provision/use Neon) | The existing provider/staff/enrollment suites run against real PostgreSQL through an injected database factory; new two-connection race tests; a populated-database upgrade rehearsal | `scripts/lib/professional-demo.js` (database factory), `test/db/*` | Run affected files when an authorized database is available; report unperformed checks accurately. Sonnet High, with Codex review |
| **H1** Hosted baseline (no auth change) | `DEPLOYMENT_PROFILE`, `clientIp`, fictional banner, robots, schema guard and health detail, `prisma` in dependencies, `MIGRATION_DATABASE_URL`, `verify-full` examples | `src/config.js`, `src/app.js`, `src/routes/health.js`, `views/partials`, `prisma.config.js`, `package.json`, `.env.example` | Config refusal matrix, header tests, `npm run check`. Sonnet Medium |
| **H2** Hosted composition root | One entry builds participant, enrollment, staff and provider services from the Prisma client; local demo shares the builder; no behavior change locally | new `src/hosted/`, `src/server.js`, `scripts/lib/professional-demo.js` | Existing suites still pass; hosted app serves every workspace on a test database. Sonnet High |
| **H3** Hosted DOC exception (needs revised D3/D8 approval) | The surface split and mandatory presenter-controlled workstation grant described in the Codex review | `src/app.js`, `src/routes/professional.js`, `src/auth/browser-tokens.js`, `professional-auth.js`, `staff/workspaces.js`, `provider/workspaces.js`, PRD §5/AC09 | Denial matrix including DOC-address access without a grant, revoked/expired grants and valid staff-session replay on both surfaces. Codex review required |
| **H4** Initialization (needs D2, D7) | Guarded fictional baseline, coherent fixture dates, first administrator and facility settings (§5) | new script, `scripts/lib/` | Verify a fresh baseline and safe reruns. Refuse non-fictional targets and preserve work between deployments. Sonnet High |
| **H5** Presenter console and outbox (needs D4) | `demo_outbox` migration, `deliver` hook, `/demo-presenter/mailbox` | `prisma/migrations`, `src/hosted/`, views | Key required; fictional recipients only; expiry purge; no tokens in logs; rate limit |
| **H6** Database-backed participant activation console | COIII on `doc` issues activation and reset codes through `participantEnrollment.issue` | new router, views | Authorization by current facility assignment; other facility refused; suspension takes effect mid-session |
| **H7** Smoke script and runbook | Hosted checks, deployment settings and the following three-workspace walkthrough | `scripts/`, `README.md`, `docs/` | Rehearse the walkthrough against a local hosted-profile instance sharing one database across both entries |
| **H8** Provisioning and rehearsal (needs D5, D6, D9 and explicit authorization at the time) | Neon project and branches, Railway project and services, variables, first deploy, §8 hosted checks, rollback drill | none in the repository | Record real results in BUILD_STATUS; stop |

Recommended order: H0 (can run before any hosting spend if a PostgreSQL is available), H1, H2, H3, H4, H5, H6, H7, H8. H5 and H6 may swap.

## 8 Acceptance checks

**Automated before provisioning (PGlite and real PostgreSQL where H0 allows)**

1. Hosted profile refuses to start on a non-fictional row, without `PROFESSIONAL_MFA_KEY`, with any `DEMO_*` variable, on `NODE_ENV` other than production, or with a `web` surface missing the presenter key.
2. Surface isolation: every DOC route is closed on `web`; every provider, reviewer, administrator and participant route is closed on `doc`; `/health` and assets work on both.
3. DOC denial matrix of §4.3, plus idle (15 min) and absolute (8 h) expiry boundaries on explicit clocks, and mid-session suspension.
4. AC09: the same fictional officer succeeds only in the presenter-authorized browser at the DOC address. Check a fresh browser on that address, an expired or revoked grant during a live session, the main site's sign-in and another facility's queue. All must deny access. A staff session alone cannot open the queue on either service.
5. Provider and reviewer accounts cannot use password-only sign-in on either surface; an administrator account cannot sign in on `doc`.
6. Outbox: presenter key required, fictional recipients only, expired rows purged, no token in captured logs.
7. Races on real PostgreSQL with two or more concurrent connections, one winner and no partial write each: draft save at one revision; publication and withdrawal of one submission; two reviewers deciding; enrollment redemption of one single-use token; TOTP step and recovery-code reuse; `consumeAttempt` at the limit; participant capability change from a stale revision; Serializable conflict exhaustion (`P2034`) ending as the documented "request changed" message.
8. Populated-database upgrade: build the database at the previous commit's migrations with data created through the previous commit's flows, apply the new migrations, run `prisma migrate diff --exit-code --from-config-datasource --to-schema prisma/schema.prisma` (0 means no drift; Prisma 7 flag names from the docs) and the seed report; specifically include several `participant_capability_changes` rows per capability for the `20261206120000` backfill.
9. Existing gates stay green: `npm run check`, relevant browser files.

**Hosted (H8, after authorization)**

10. `scripts/hosted-smoke.js` against both domains: HSTS, CSP, noindex, banner, cookie flags, closed areas, health 200, spoofed `X-Forwarded-*` and `X-Real-IP` ignored or replaced.
11. First request after Neon suspension succeeds (no 500) and its latency is recorded; deploy with a deliberately failing migration stops before rollout.
12. Walkthrough with the presenter script: administrator MFA, invite and approve a supervisor on `web`; supervisor and COIII on `doc`; participant activation and sign-in; reviewer and provider journey; keyboard and 390 px check of the banner and presenter console.
13. Rollback drill (§9) and a usage readout (§10).

### Presenter walkthrough for the hosted rehearsal

Prepare separate browser profiles for the participant, Saguaro COIII, Canyon Path editor and designated SteadRoute reviewer. Enroll the fictional professionals in advance. Authorize the DOC browser offscreen and bookmark the participant's Saguaro entry. Keep the protected fictional mailbox, credentials and MFA setup off the projector. Use a tablet-sized browser window on the laptop for the participant. Widen it briefly to show the library computer layout.

1. **DOC.** The COIII signs in with their own password and opens Saguaro's facility queue. Its rows are labeled examples. Demonstrate the same DOC address in a fresh, unauthorized browser. For first activation, the COIII verifies fictional Participant C's identity and issues a code. The participant chooses their own password in their own browser. For repeat runs, use the already activated participant.
2. **Participant.** Sign in, search ZIP `86442` within 25 miles, and set the visitor-wait maximum to 14 days. Compare Canyon Path Residence with Riverbend Transition House and save Canyon Path. Tighten the maximum to 7 days. Canyon Path still qualifies. The shortlist is private.
3. **Provider and publication review.** The Canyon Path editor proposes changing the visitor wait from 7 to 12 days, records dated fictional support and submits. Rerun the participant's 7-day search. Canyon Path still qualifies. A different designated SteadRoute reviewer reads the evidence and approves publication.
4. **Participant again.** Rerun the same search. Canyon Path drops out at 7 days and returns at 12. Its saved profile shows the new published wait. The shortlist keeps a reference to the program. Sign in again if five minutes of inactivity elapsed, then sign out at the end.

Pass the sequence through ordinary entry points on the same data. The only participant-specific handoff shown here is staff-assisted access. Publication shares a reviewed program policy. A save creates no provider contact or DOC task. Application delivery, provider decisions and release approvals belong to later workflows.

## 9 Rollback and recovery

- **Application:** Railway "Rollback" redeploys the selected earlier deployment's source and variables (image retention 72 hours on Hobby, per the docs read). It does not touch the database. Every migration to date is additive or replaces a guard, so the previous build should run on the newer schema; the H8 drill must prove this for the latest two migrations rather than assume it.
- **Fictional data:** an authorized restore discards current rehearsal changes. Keep both services closed during restoration, apply required migrations, invalidate restored sessions, workstation grants and one-time credentials, and verify the coherent baseline before reopening (§5).
- **Failed migration:** the pre-deploy step stops the rollout (docs). Prisma then records a failed migration and blocks further `migrate deploy` (P3009). Recovery per Prisma's docs is `migrate resolve --rolled-back` after fixing, or, simpler here, reset `live` from `golden` and redeploy.
- **Kill switch:** remove the `doc` and `web` deployments (stops serving) or remove the public domains. Rotate `HOSTED_DEMO_PRESENTER_KEY` after any suspected exposure. Rotating `PROFESSIONAL_MFA_KEY` invalidates every enrolled authenticator, so it is a reset-from-golden event.
- **Never** point a rollback, init or reset at any non-fictional database; the init guard refuses.

## 10 Costs and external actions requiring approval

| Item | Figure (published, read December 8, 2026) | Note |
| --- | --- | --- |
| Railway Hobby | $5/month minimum including $5 of usage, with additional usage billed | Two-service usage is unmeasured. Agree on the budget before provisioning and check the dashboard limits. A compute hard limit takes workloads offline. [Railway cost controls](https://docs.railway.com/pricing/cost-control) |
| Railway Free (alternative) | $0, no card, services sleep, 1 project with up to 3 services | Reported by the documentation read; sleeping adds cold starts to every demo, so not recommended |
| Neon Free | $0; 100 CU-hours and 1 GB per project; compute suspends at 5 idle minutes; exceeding quota suspends compute (connections fail) or fails writes | A card for Free is **not stated**. Upgrade path: Launch is usage-based (no monthly minimum), $0.106/CU-hour, $0.35/GB-month |
| Domains | $0 with generated `*.up.railway.app` domains | A custom domain adds registrar cost and a DNS change, which need separate authorization |
| Email, object storage, AI | $0: none used | Not needed for this demo |
| Account and permission actions | Create Neon and Railway accounts/projects; authorize Railway to read the GitHub repository (or upload by CLI); set variables | Each needs your explicit go-ahead at H8 |
| Git and remote | GitHub-triggered deploys would need a push to `origin` (`github.com/amber-goding/SteadRoute`) and Railway's GitHub authorization | You run Git; nothing was staged, committed or pushed |

## 11 Preflight evidence

**New in this task (PowerShell/Git Bash on this computer, December 8, 2026)**

| Check | Result |
| --- | --- |
| `git status`, branch, HEAD | Branch `codex/railway-demo-preparation`, HEAD `4ea8d5c`; only `outputs/` untracked at start; no tracked file changed by the preflight |
| `.env` inspection (variable names only; values never printed) | Contains `DATABASE_URL` and `TEST_DATABASE_URL`, both the verbatim `.env.example` placeholders (`USER`, `PASSWORD`, host `HOST`, `DATABASE`/`DATABASE_TEST`). **No real database is configured locally**, so `npm run test:db` would only report a connection failure and was not run |
| `npm run check:syntax` | 154/154 |
| `npm run prisma:validate`, `prisma --version` | Valid; Prisma 7.10.1; log line "Loaded Prisma config from prisma.config.js" (the Prisma docs mention a `prisma7.config.ts` name for 7.10+; this installed version loads `prisma.config.js`) |
| `node --test test/config.test.js test/server-entry.test.js test/app.test.js test/doc-workstation.test.js test/private-storage-path.test.js` | 48/48, 0 failed, cancelled or skipped |
| Production boot smoke (`node src/server.js`, clean environment, unreachable placeholder database, loopback bind) | Starts with `environment: production, catalog: database`; `/health` **503** `{"status":"unavailable","checks":{"database":{"status":"fail"}}}` in 5 ms after the first probe; `/` 200; `/search` 500 (database unreachable; error page); `/participant` 200; `/professional/sign-in`, `/staff/queue`, `/demo-staff`, `/provider`, `/professional/access/redeem`, `/review`, `/admin` all **403**; unknown path 404; every response carries HSTS (`max-age=31536000; includeSubDomains`) and a CSP; static CSS `Cache-Control: public, max-age=3600`; spoofed `X-Forwarded-For`/`X-Real-IP` had no effect on `/health` |
| `loadConfig` matrix | Production default host `0.0.0.0`, port 3000, catalog `database`. Refused: no `DATABASE_URL`; `CATALOG_SOURCE=demo`; `DEMO_ENROLLMENT_STAFF_PASSWORD`; `DEMO_SAGUARO_PASSWORD`; `PORT=abc`. Accepted: a valid 32-byte base64url `PROFESSIONAL_MFA_KEY` |
| Driver SSL parsing (installed `pg` 8.23.1) | `sslmode=require`, `prefer`, `verify-full` all parse to TLS on; `require`, `prefer` and `verify-ca` print a SECURITY WARNING that they are aliases for `verify-full` and will change in pg v9 |
| Source scans | No `trust proxy`, `X-Forwarded` or `req.protocol` use; `req.ip` feeds all rate limits; 7 raw SQL statements, `FOR UPDATE`/`FOR SHARE` only inside transactions, no advisory locks, `SET`, LISTEN/NOTIFY or `search_path` anywhere in `src`; the only hostname use is `isLocalBrowser` |
| Migration scan (23 migrations, 2,640 SQL lines) | No extensions, roles/grants, `CONCURRENTLY`, `SECURITY DEFINER` or `LOCK`; 17 `CREATE FUNCTION` lines in 10 files, 13 `CREATE TRIGGER` lines, 131 single-line `ADD CONSTRAINT … CHECK` matches; one populated-data step (`20261206120000`, backfill then `SET NOT NULL`); two enum `ADD VALUE` statements isolated in their own file (`20261212120000`); four `DROP CONSTRAINT`s, each re-added by name in the same file (checked) |
| Local real PostgreSQL attempt | `initdb` failed: `C:/Program Files/PostgreSQL/18/share/postgres.bki` does not exist (command-line-tools-only install). Nothing was repaired or installed; the failed scratch directory was removed |
| Cleanup | Scratch scripts are under the session scratchpad, outside the repository; no listener or process remains |

**Previously reported, not rerun:** `npm run check` 1296/1296 and syntax 154/154 at the waiting-period slice, `test/migration-constraints.test.js` 624/624, Codex's independent 717/717 and 20/20 browser runs (BUILD_STATUS.md). All on PGlite.

**Not run (unverified):** any check on a real PostgreSQL or Neon (migrations from empty or populated, seed, `test:db`, two-connection races, Serializable retry, pooled-connection behavior); Railpack's install/prune/NODE_ENV behavior; pre-deploy against Neon; Railway's client-IP header handling; Neon cold-start behavior against the 5 s connection and 3 s health timeouts; the full browser suite; any screen reader, tablet or volunteer test.

## 12 Owner decisions (for Amber, after Codex review)

| ID | Decision | Recommendation |
| --- | --- | --- |
| D1 | Adopt the two-surface design (§2) | Yes |
| D2 | Hosted administrator access: (a) MFA with a desktop TOTP helper, (b) extend the designated-administrator password-only exception to the `doc` surface (PRD §5/AC09 change; the administrator is not DOC staff), (c) do not host administrator workflows | (a) |
| D3 | Approve the hosted DOC exception exactly as listed in §4.3 (rows 1-7, 9-11) and the PRD §5/AC09 wording change | Yes, with the denial matrix as the gate |
| D4 | Mailbox: database outbox with a presenter console, or real email to controlled inboxes (needs an email provider and real mailboxes; fictional addresses cannot receive mail) | Outbox plus presenter console |
| D5 | Source for the first rehearsal | Use the same reviewed GitHub commit for both services with automatic deployments disabled. Obtain rollout authorization separately. |
| D6 | Spend: Railway Hobby ($5/month plus any overage, hard limit set), Neon Free; generated domains only | Approve both, no custom domain |
| D7 | Repeatable fictional baseline | Use coherent dated fixtures and the ordinary expiry rules. Require separate approval before resetting demo data (§5). |
| D8 | How the hosted DOC entry recognizes the demo workstation | Require a presenter-authorized browser grant in addition to the server-configured entry and each staff member's own credentials (§4.4). |
| D9 | How to obtain a real PostgreSQL for H0: Neon rehearsal branch (needs the Neon project authorization) or completing the local PostgreSQL install | Neon, because the target is Neon (and PostgreSQL 18 is its default) |
| D10 | Dependency change: move `prisma` to `dependencies`; add `MIGRATION_DATABASE_URL` to `prisma.config.js` | Yes |

## 13 Sources and verification status

Documentation facts below were gathered on December 8, 2026 by read-only research subagents summarizing the official pages; I did not re-read the pages myself, and "not stated" means the pages read were silent. Treat them as items to confirm at H8.

- **Railway:** Infrastructure as Code and Config as Code deprecation (https://docs.railway.com/infrastructure-as-code, https://docs.railway.com/config-as-code/reference); pre-deploy (https://docs.railway.com/deployments/pre-deploy-command); healthchecks (https://docs.railway.com/deployments/healthchecks); headers and TLS (https://docs.railway.com/networking/public-networking/specs-and-limits); rollback and retention (https://docs.railway.com/deployments/reference); variables (https://docs.railway.com/variables); pricing (https://docs.railway.com/reference/pricing/plans); Railpack Node provider (https://railpack.com/languages/node).
- **Neon:** plans (https://neon.com/docs/introduction/plans), pooling (https://neon.com/docs/connect/connection-pooling), branching (https://neon.com/docs/introduction/branching), secure connections (https://neon.com/docs/connect/connect-securely), Prisma guide (https://neon.com/docs/guides/prisma), compatibility and Postgres versions (https://neon.com/docs/reference/compatibility: 14-19 supported, 18 default). Not stated: card requirement for Free, Serializable through the pooler, `adapter-pg` guidance.
- **Prisma 7 docs** (https://www.prisma.io/docs/orm/v7/...): `migrate deploy` (10-second advisory lock, no shadow database, no drift detection), `directUrl` removed in v7, no automatic `.env` loading, interactive transaction defaults (`maxWait` 2,000 ms, `timeout` 5,000 ms, `P2034` retry), `migrate diff --exit-code` flags, failed-migration recovery, and the instruction to put `prisma` in `dependencies` where platforms prune devDependencies. The docs now default to Prisma 8 (release candidate); this project stays on the pinned 7.10.1.
