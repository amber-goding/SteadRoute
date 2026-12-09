import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomBytes } from "node:crypto";
import * as fixtures from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { createProfessionalAuth } from "../src/auth/professional-auth.js";
import { demoDocAccount } from "../src/auth/professional-enrollment.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { createDatabaseServices } from "../src/services.js";
import { StaffProblem } from "../src/staff/workspaces.js";
import { WORKSTATION_ATTEMPT_LIMIT, WORKSTATION_ATTEMPT_WINDOW_MS, WORKSTATION_COOKIE, WORKSTATION_GRANT_MS, createWorkstationGrants } from "../src/hosted/workstation.js";
import { address, facilityKey, keyFor, web } from "./enrollment-fixture.js";
import { team } from "./provider-draft-fixture.js";
import { grantEditor, plain } from "./provider-review-fixture.js";
import { authenticatorCode } from "./professional-fixtures.js";
import { captureLogger, hostedTestEnv, testConfig } from "./helpers.js";
import { browser, cookieAttributes, formValue, hostedSurface } from "./hosted-fixture.js";

// Deployment plan H3 (PRD section 5 hosted amendment, AC09): the hosted DOC address's presenter-authorized workstation
// grant, the DOC password-only exception for fictional facility staff, and the web address's refusal of DOC-only
// accounts before any authenticator challenge. Each case uses ONE disposable fictional database (PGlite by default,
// a disposable PostgreSQL schema with STEADROUTE_TEST_ENGINE=postgresql). Fictional people are enrolled through the
// existing local demo workflows (same shared builder, same database); the hosted DOC and web compositions then serve
// in-process on 127.0.0.1 exactly as src/server.js builds them. Time is the demo's explicit fixture clock. Nothing
// connects to a hosted service and no message is sent.
const SAGUARO = fixtures.ids.facilities.saguaro;
const MESQUITE = fixtures.ids.facilities.mesquite;
const CANYON = fixtures.ids.programs.canyon;
const DOC_SESSION = "__Host-steadroute-doc-professional";
const WEB_SESSION = "__Host-steadroute-professional";
const MINUTE = 60_000;
const NOT_SIGNED_IN = /We couldn(?:'|&#39;)t sign you in/;
const WORKSTATION_REQUIRED = /DOC workstation required[\s\S]*not the authorized demonstration workstation/;

// A Saguaro supervisor and a Saguaro COIII, enrolled and approved through the existing workflow. The COIII has never
// signed in anywhere, so every session they hold below comes from the hosted DOC address.
async function scene(t, { logger } = {}) {
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.h3"), facilityKey("SUPERVISOR", "saguaro"), "Fictional H3 Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.h3"), facilityKey("COIII", "saguaro"), "Fictional H3 Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc", { logger });
  const main = await hostedSurface(t, w, "web", { logger });
  const accountId = async (email) => (await w.db.account.findUnique({ where: { organizationalEmail: email } })).id;
  const counts = async () => ({ sessions: await w.db.professionalSession.count(), challenges: await w.db.professionalChallenge.count() });
  return { w, supervisor, officer, doc, main, accountId, counts };
}
const authorize = (b, secret) => b.post("/workstation/authorize", { secret });
async function signIn(b, email, password) {
  const page = await b.get("/professional/sign-in");
  return b.post("/professional/sign-in", { csrf: /name="csrf" value="([^"]+)"/.exec(page.html)?.[1] ?? "none", email, password });
}
// A browser the presenter has just authorized on the DOC address (replacing any earlier grant), with the person signed in.
async function signedIn(s, person, b = browser(s.doc.base)) {
  assert.equal((await authorize(b, s.doc.secret)).status, 303);
  const result = await signIn(b, person.email, person.password);
  assert.equal(result.status, 303, result.html);
  assert.equal(result.location, "/professional");
  return b;
}
// The person's hosted DOC sessions (started under a workstation grant), or with `all`, every professional session they hold
// (the local demo's own sessions included).
const sessionRows = (s, email, { all = false } = {}) => s.w.db.professionalSession.findMany({
  where: { credential: { account: { organizationalEmail: email } }, ...(!all && { workstationGrantHash: { not: null } }) },
});

describe("hosted DOC workstation grant", () => {
  it("authorizes one browser through the presenter's POST, stores only a digest, and keeps the secret and grant out of URLs, pages and logs", async (t) => {
    const capture = captureLogger();
    const s = await scene(t, { logger: capture.logger });
    const { secret } = s.doc;
    const b = browser(s.doc.base);

    const entry = await b.get("/");
    assert.equal(entry.status, 200);
    assert.match(plain(entry.html), /This browser is not authorized as the demonstration workstation/);
    assert.match(entry.html, /href="\/workstation"/);
    const presenter = await b.get("/workstation");
    assert.equal(presenter.status, 200);
    assert.equal(presenter.headers.get("cache-control"), "no-store");
    assert.match(presenter.html, /<form method="post" action="\/workstation\/authorize">/);
    assert.match(presenter.html, /<input class="input" type="password" id="workstation-secret" name="secret" autocomplete="off"/);
    assert.match(plain(presenter.html), /Authorization lasts 2 hours/);

    // Refused: a wrong or empty secret, and the right secret anywhere in a URL (only a POST body is read).
    for (const body of [{ secret: "not-the-setup-secret" }, { secret: "" }, {}]) {
      const refused = await b.post("/workstation/authorize", body);
      assert.equal(refused.status, 401);
      assert.deepEqual(refused.setCookies, []);
      assert.match(plain(refused.html), /That setup secret was not accepted\. Nothing changed\./);
    }
    assert.equal((await b.get(`/workstation/authorize?secret=${encodeURIComponent(secret)}`)).status, 404);
    assert.equal((await b.post(`/workstation/authorize?secret=${encodeURIComponent(secret)}`, {})).status, 401);
    assert.equal(await s.w.db.workstationGrant.count(), 0);

    const granted = await authorize(b, secret);
    assert.equal(granted.status, 303);
    assert.equal(granted.location, "/");
    assert.equal(granted.setCookies.length, 1);
    const [line] = granted.setCookies;
    assert.ok(line.startsWith(`${WORKSTATION_COOKIE}=`), line);
    const attributes = cookieAttributes(line);
    for (const required of ["Path=/", "HttpOnly", "Secure", "SameSite=Strict", `Max-Age=${WORKSTATION_GRANT_MS / 1000}`]) assert.ok(attributes.includes(required), required);
    assert.ok(!attributes.some((a) => /^Domain=/i.test(a)), "host-only");
    const token = b.cookie(WORKSTATION_COOKIE);
    const [grant] = await s.w.db.workstationGrant.findMany();
    assert.equal(grant.tokenHash, tokenDigest(token), "only the digest is stored");
    assert.equal(JSON.stringify(grant).includes(token), false);
    assert.equal(+grant.expiresAt - +grant.createdAt, WORKSTATION_GRANT_MS, "a two-hour grant");
    const shown = await b.get("/");
    assert.match(plain(shown.html), /This browser is the authorized demonstration workstation until/);
    assert.match(shown.html, /href="\/professional\/sign-in"/);

    // Authorizing a second browser replaces the first: one authorized browser at a time.
    const second = browser(s.doc.base);
    assert.equal((await authorize(second, secret)).status, 303);
    assert.equal(await s.w.db.workstationGrant.count(), 1);
    assert.match(plain((await b.get("/")).html), /not authorized/);
    assert.equal((await b.get("/professional/sign-in")).status, 403);
    assert.equal((await second.get("/professional/sign-in")).status, 200);

    // Nothing secret reached a page or a log line; the request log records paths only.
    const pages = [entry, presenter, shown].map((r) => r.html).join("\n");
    const logs = capture.lines.join("\n");
    for (const value of [secret, token, second.cookie(WORKSTATION_COOKIE), encodeURIComponent(secret)]) {
      assert.equal(pages.includes(value), false);
      assert.equal(logs.includes(value), false);
    }
    const events = capture.entries().map((e) => e.message);
    assert.ok(events.includes("DOC workstation grant issued") && events.includes("DOC workstation setup secret refused"), events.join(", "));
    const paths = capture.entries().filter((e) => e.path).map((e) => e.path);
    assert.ok(paths.includes("/workstation/authorize") && paths.every((p) => !p.includes("?")));
  });

  it("lets the Saguaro COIII sign in with their own password in the authorized browser, open Saguaro's queue and sign out, with no authenticator step", async (t) => {
    const s = await scene(t);
    const b = browser(s.doc.base);
    assert.equal((await authorize(b, s.doc.secret)).status, 303);
    const page = await b.get("/professional/sign-in");
    assert.equal(page.status, 200);
    assert.match(page.html, /<h1>DOC workstation sign-in<\/h1>/);
    assert.match(plain(page.html), /Facility COIIIs and supervisors sign in with their own fictional account and password/);
    assert.doesNotMatch(page.html, /authenticator/i);
    const result = await b.post("/professional/sign-in", { csrf: /name="csrf" value="([^"]+)"/.exec(page.html)[1], email: s.officer.email, password: s.officer.password });
    assert.equal(result.status, 303);
    assert.equal(result.location, "/professional");
    const sessionLine = result.setCookies.find((c) => c.startsWith(`${DOC_SESSION}=`));
    for (const required of ["Path=/", "HttpOnly", "Secure", "SameSite=Strict"]) assert.ok(cookieAttributes(sessionLine).includes(required), required);
    assert.equal(await s.w.db.professionalChallenge.count(), 0, "no authenticator challenge");
    const [row] = await sessionRows(s, s.officer.email);
    assert.equal(row.workstationOnly, true);
    assert.equal(row.workstationGrantHash, tokenDigest(b.cookie(WORKSTATION_COOKIE)), "the session is bound to this browser's grant");

    const home = await b.get("/professional");
    assert.equal(home.status, 303);
    assert.equal(home.location, `/staff/queue/${SAGUARO}`);
    const queue = await b.get(home.location);
    assert.equal(queue.status, 200);
    assert.match(queue.html, /<h1>Facility work queue<\/h1>/);
    assert.match(queue.html, /<strong>Saguaro Demonstration Facility \(fictional\)<\/strong> · Signed in as Fictional H3 Officer/);
    assert.doesNotMatch(queue.html, /Mesquite/);

    const signOut = await b.post("/professional/sign-out", { csrf: formValue(queue.html, "/professional/sign-out") });
    assert.equal(signOut.status, 303);
    assert.equal(signOut.location, "/professional/signed-out");
    assert.deepEqual(await sessionRows(s, s.officer.email), []);
    assert.match(plain((await b.get("/professional/signed-out")).html), /You've signed out/);
    assert.equal((await b.get(`/staff/queue/${SAGUARO}`)).location, "/professional", "the queue needs a new sign-in");
  });

  it("denies a fresh browser at the same DOC address, session replay without the grant, another facility and the web address", async (t) => {
    const s = await scene(t);
    const a = await signedIn(s, s.officer);
    const session = a.cookie(DOC_SESSION);
    const before = await s.counts();

    // A fresh browser at the same address: no sign-in page, no sign-in, no staff page.
    const fresh = browser(s.doc.base);
    for (const path of ["/professional/sign-in", "/professional", `/staff/queue/${SAGUARO}`, "/staff"]) {
      const response = await fresh.get(path);
      assert.equal(response.status, 403, path);
      assert.match(plain(response.html), WORKSTATION_REQUIRED, path);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(response.setCookies, [], path);
    }
    const post = await fresh.post("/professional/sign-in", { email: s.officer.email, password: s.officer.password, csrf: "x" });
    assert.equal(post.status, 403);
    // The officer's valid session cookie without the grant, and with an invented grant value.
    for (const cookie of [`${DOC_SESSION}=${session}`, `${DOC_SESSION}=${session}; ${WORKSTATION_COOKIE}=${randomBytes(32).toString("base64url")}`]) {
      for (const path of [`/staff/queue/${SAGUARO}`, "/professional", "/staff/queue"]) {
        const response = await fresh.get(path, { cookie });
        assert.equal(response.status, 403, `${path} with ${cookie.split("=")[0]}…`);
        assert.doesNotMatch(response.html, /Facility work queue/);
      }
    }
    assert.deepEqual(await s.counts(), before, "no session or challenge was created or removed");
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 200, "the authorized browser still works");

    // Another facility, and a supervisor-only page, in the authorized browser.
    for (const path of [`/staff/queue/${MESQUITE}`, `/staff/coverage/${SAGUARO}`, `/staff/coverage/${MESQUITE}`]) {
      const response = await a.get(path);
      assert.equal(response.status, 403, path);
      assert.match(plain(response.html), /This workspace isn't available/);
    }
    assert.deepEqual((await s.doc.services.staffWorkspaces.destinations(session)).queues.map((f) => f.id), [SAGUARO]);
    // The public enrollment pages (redeemed on the web address), participant activation and provider areas stay closed
    // even in the authorized browser. H5 serves enrollment management here, but a COIII has nothing to invite or decide.
    for (const path of ["/professional/access", "/professional/access/redeem", "/demo-staff", "/provider", "/participant", "/search"]) {
      assert.ok([403, 404].includes((await a.get(path)).status), path);
    }
    const manage = await a.get("/professional/access/manage");
    assert.equal(manage.status, 200);
    assert.doesNotMatch(manage.html, /action="\/professional\/access\/invite"|action="\/professional\/access\/recover"/);
    assert.match(plain(manage.html), /No cases currently require your action/);

    // The web address: the officer's correct password is refused before any authenticator challenge or session.
    const main = browser(s.main.base);
    const webPage = await main.get("/professional/sign-in");
    assert.equal(webPage.status, 200);
    assert.match(plain(webPage.html), /DOC facility staff sign in at the simulated DOC workstation instead/);
    for (const person of [s.officer, s.supervisor]) {
      const refused = await signIn(main, person.email, person.password);
      assert.equal(refused.status, 401);
      assert.match(refused.html, NOT_SIGNED_IN);
      assert.doesNotMatch(refused.html, /Set up your authenticator|setup key/i);
    }
    assert.deepEqual(await s.counts(), before, "no challenge or session on the web address");
    // (Enrollment management on the web address with a DOC session is covered in test/hosted-mailbox.test.js.)
    for (const path of [`/staff/queue/${SAGUARO}`, "/staff", "/demo-staff"]) {
      assert.equal((await main.get(path, { cookie: `${WORKSTATION_COOKIE}=${a.cookie(WORKSTATION_COOKIE)}; ${DOC_SESSION}=${session}; ${WEB_SESSION}=${session}` })).status, 403, path);
    }
    // Replayed to the web address as a main-site session, the DOC session is refused and ended (fails closed).
    const replay = await main.get("/professional", { cookie: `${WEB_SESSION}=${session}` });
    assert.equal(replay.status, 401);
    assert.match(plain(replay.html), /Your session ended/);
    assert.deepEqual(await sessionRows(s, s.officer.email), []);
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).location, "/professional");
  });

  it("ends a DOC session after 15 idle minutes, though the grant is still current", async (t) => {
    const s = await scene(t);
    const a = await signedIn(s, s.officer);
    const session = a.cookie(DOC_SESSION);
    s.w.advance(15 * MINUTE - 1);
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 200, "one millisecond before the idle limit");
    s.w.advance(1);
    const idle = await a.get(`/staff/queue/${SAGUARO}`);
    assert.equal(idle.status, 303);
    assert.equal(idle.location, "/professional");
    assert.equal((await a.post("/professional/continue", { csrf: actionToken("professional-continue", session) })).status, 303);
    const after = await a.get("/professional");
    assert.equal(after.status, 401, "an idle session cannot be continued");
    assert.match(plain(after.html), /Your session ended/);
    assert.equal((await a.get("/professional/sign-in")).status, 200, "the grant itself is still current");
    assert.deepEqual(await sessionRows(s, s.officer.email), [], "the idle session was ended");
  });

  it("ends a live DOC session when the grant expires, when the presenter revokes it, and when the COIII's assignment is suspended", async (t) => {
    const s = await scene(t);
    // Expiry: the session is kept active (Continue session every ten minutes) until the grant ends at two hours.
    const a = await signedIn(s, s.officer);
    const issued = (await s.w.db.workstationGrant.findFirst()).createdAt;
    const session = a.cookie(DOC_SESSION);
    const at = (minutes) => s.w.advance(+issued + minutes * MINUTE - +s.w.now());
    for (let minutes = 10; minutes <= 110; minutes += 10) {
      at(minutes);
      assert.equal((await a.post("/professional/continue", { csrf: actionToken("professional-continue", session) })).status, 303, `continue at ${minutes} min`);
    }
    at(119);
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 200, "still inside the grant");
    at(120);
    const expired = await a.get(`/staff/queue/${SAGUARO}`);
    assert.equal(expired.status, 403);
    assert.match(plain(expired.html), WORKSTATION_REQUIRED);
    assert.equal((await a.get("/professional/sign-in")).status, 403);
    assert.match(plain((await a.get("/")).html), /not authorized/);
    // The staff service refuses the same session on its own (and ends it), even if a route check were bypassed.
    await assert.rejects(s.doc.services.staffWorkspaces.destinations(session), (e) => e instanceof StaffProblem && e.kind === "session");
    assert.deepEqual(await sessionRows(s, s.officer.email), []);
    assert.equal((await s.doc.services.professionalAuth.start({ email: s.officer.email, password: s.officer.password, ip: "fictional", workstationGrant: a.cookie(WORKSTATION_COOKIE) })).status,
      "workstation", "an expired grant cannot start a session either");

    // Revocation: re-authorized, signed in, then the presenter revokes from another device.
    await signedIn(s, s.officer, a);
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 200);
    const presenter = browser(s.doc.base);
    const wrong = await presenter.post("/workstation/revoke", { secret: "not-the-setup-secret" });
    assert.equal(wrong.status, 401);
    assert.equal(await s.w.db.workstationGrant.count(), 1);
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 200, "a refused revocation changes nothing");
    const revoked = await presenter.post("/workstation/revoke", { secret: s.doc.secret });
    assert.equal(revoked.status, 200);
    assert.match(plain(revoked.html), /Revoked 1 workstation authorization\. Staff signed in under it are signed out\./);
    assert.equal(await s.w.db.workstationGrant.count(), 0);
    assert.deepEqual(await sessionRows(s, s.officer.email), [], "revoking ended the session in the same statement");
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 403);
    assert.equal((await a.get("/professional/sign-in")).status, 403);

    // Suspension: re-authorized and signed in; the Saguaro supervisor suspends the COIII's assignment through the
    // existing facility workflow (local approved workstation, same database). The next DOC request ends the session.
    a.jar.clear();
    await signedIn(s, s.officer, a);
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`)).status, 200);
    const assignment = await s.w.db.accessAssignment.findFirst({ where: { accountId: await s.accountId(s.officer.email) } });
    // Two simulated hours have passed, so the supervisor signs in again on the local workstation first.
    const { session: supervisorSession } = await s.w.login(s.supervisor.email, s.supervisor.password);
    const suspended = await s.w.post(s.w.inside, `/staff/coverage/${SAGUARO}/assignments/${assignment.id}/suspend`, supervisorSession,
      { csrf: s.w.token("suspend", assignment.id, supervisorSession), reason: "Fictional suspension during a live DOC session", authority: "yes" });
    assert.equal(suspended.status, 200);
    const after = await a.get(`/staff/queue/${SAGUARO}`);
    assert.equal(after.status, 303);
    assert.equal(after.location, "/professional");
    const ended = await a.get("/professional");
    assert.equal(ended.status, 401);
    assert.match(plain(ended.html), /Your session ended/);
    assert.deepEqual(await sessionRows(s, s.officer.email), []);
    const again = await signIn(a, s.officer.email, s.officer.password);
    assert.equal(again.status, 401, "a suspended COIII cannot sign in again");
  });

  it("guards a protected write: a supervisor suspends and restores a COIII in the authorized browser; the same write fails without the grant and after revocation", async (t) => {
    const s = await scene(t);
    const a = await signedIn(s, s.supervisor);
    const session = a.cookie(DOC_SESSION);
    const home = await a.get("/professional");
    assert.equal(home.status, 200);
    assert.match(home.html, new RegExp(`href="/staff/coverage/${SAGUARO}"`));
    assert.doesNotMatch(home.html, /\/provider|\/staff\/supervisors|href="\/professional\/access"/, "no links to areas closed on the DOC address");
    // H5: the supervisor's enrollment management (inviting COIIIs) is served here; the public enrollment page is not.
    assert.match(home.html, /href="\/professional\/access\/manage"/);
    assert.equal((await a.get(`/staff/coverage/${SAGUARO}`)).status, 200);
    const assignment = await s.w.db.accessAssignment.findFirst({ where: { accountId: await s.accountId(s.officer.email) } });
    const path = (action) => `/staff/coverage/${SAGUARO}/assignments/${assignment.id}/${action}`;
    const form = (action) => ({ csrf: actionToken(`staff-${action}-${assignment.id}`, session), reason: `Fictional ${action} check`, authority: "yes" });
    const state = async () => ({
      status: (await s.w.db.accessAssignment.findUnique({ where: { id: assignment.id } })).status,
      changes: await s.w.db.accessAssignmentChange.count({ where: { assignmentId: assignment.id } }),
    });

    const done = await a.post(path("suspend"), form("suspend"));
    assert.equal(done.status, 200);
    assert.match(plain(done.html), /Access suspended for Fictional H3 Officer/);
    const suspended = await state();
    assert.equal(suspended.status, "SUSPENDED");

    // The supervisor's valid session and a correct form token, from a browser without the grant: refused, unchanged.
    const fresh = browser(s.doc.base);
    const refused = await fresh.post(path("restore"), form("restore"), { cookie: `${DOC_SESSION}=${session}` });
    assert.equal(refused.status, 403);
    assert.match(plain(refused.html), WORKSTATION_REQUIRED);
    assert.deepEqual(await state(), suspended);

    const restored = await a.post(path("restore"), form("restore"));
    assert.equal(restored.status, 200);
    const active = await state();
    assert.equal(active.status, "ACTIVE");

    // After revocation the same write, from the formerly authorized browser, is refused and changes nothing.
    assert.equal((await browser(s.doc.base).post("/workstation/revoke", { secret: s.doc.secret })).status, 200);
    const late = await a.post(path("suspend"), form("suspend"));
    assert.equal(late.status, 403);
    assert.deepEqual(await state(), active);
    assert.deepEqual(await sessionRows(s, s.supervisor.email), []);
    // The service refuses the ended session directly too.
    await assert.rejects(s.doc.services.staffWorkspaces.change({ token: session, scope: { facilityId: SAGUARO }, assignmentId: assignment.id, action: "suspend", reason: "Fictional", authorityConfirmed: true }),
      (e) => e instanceof StaffProblem && e.kind === "session");
    assert.deepEqual(await state(), active);
  });

  it("rate-limits authorization and revocation attempts per network address, counting before the secret is compared", async (t) => {
    const capture = captureLogger();
    const s = await scene(t, { logger: capture.logger });
    const b = browser(s.doc.base);
    for (let attempt = 1; attempt <= WORKSTATION_ATTEMPT_LIMIT; attempt++) {
      const path = attempt % 2 ? "/workstation/authorize" : "/workstation/revoke";
      assert.equal((await b.post(path, { secret: `wrong secret ${attempt}` })).status, 401, `attempt ${attempt}`);
    }
    for (const path of ["/workstation/authorize", "/workstation/revoke"]) {
      const limited = await b.post(path, { secret: s.doc.secret });
      assert.equal(limited.status, 429, path);
      assert.match(plain(limited.html), /Too many attempts from this network\. Wait 15 minutes/);
      assert.deepEqual(limited.setCookies, []);
    }
    assert.equal(await s.w.db.workstationGrant.count(), 0, "the correct secret did not get through the limit");
    s.w.advance(WORKSTATION_ATTEMPT_WINDOW_MS);
    assert.equal((await authorize(b, s.doc.secret)).status, 303, "a new window allows the presenter again");
    assert.equal(await s.w.db.workstationGrant.count(), 1);
    const logs = capture.lines.join("\n");
    assert.match(logs, /DOC workstation attempt limit reached/);
    assert.equal(logs.includes(s.doc.secret), false);
  });

  it("keeps the exception to DOC-only staff: providers, reviewers, administrators and mixed-role accounts get no password-only sign-in on the DOC address and keep the authenticator on the web address", async (t) => {
    const s = await scene(t);
    const people = await team(s.w);
    const mixed = await s.w.onboard(s.supervisor.session, address("mixed.h3"), facilityKey("COIII", "saguaro"), "Fictional Mixed-Role COIII");
    await grantEditor(s.w, mixed);
    const administrator = { email: address("administrator"), password: s.w.adminPassword };
    const others = [people.reviewer, people.manager, people.editor, administrator, mixed];

    // DOC address, authorized browser: the same generic refusal, no challenge, no session.
    const a = browser(s.doc.base);
    assert.equal((await authorize(a, s.doc.secret)).status, 303);
    const before = await s.counts();
    for (const person of others) {
      const refused = await signIn(a, person.email, person.password);
      assert.equal(refused.status, 401, person.email);
      assert.match(refused.html, NOT_SIGNED_IN);
    }
    assert.deepEqual(await s.counts(), before);
    assert.equal(a.cookie(DOC_SESSION), null);

    // Web address: each of them is sent to the authenticator step (a challenge, never a password-only session).
    const main = browser(s.main.base);
    for (const person of others) {
      const result = await signIn(main, person.email, person.password);
      assert.equal(result.status, 303, person.email);
      assert.equal(result.location, "/professional/factor");
    }
    const workstationSessions = await s.w.db.professionalSession.count({ where: { workstationOnly: true, workstationGrantHash: { not: null } } });
    assert.equal(workstationSessions, 0);

    // A newly enrolled listing editor completes authenticator setup on the web address and reaches their program.
    const pending = await s.w.invite(people.manager.session, address("editor.h3"), keyFor("LISTING_EDITOR"), "Fictional H3 Editor");
    await s.w.approve(people.reviewer.session, pending.id);
    await s.w.approve(people.manager.session, pending.id);
    const editor = browser(s.main.base);
    assert.equal((await signIn(editor, pending.email, pending.password)).location, "/professional/factor");
    const factor = await editor.get("/professional/factor");
    assert.match(factor.html, /<h1>Set up your authenticator<\/h1>/);
    const key = /<code id="authenticator-setup-key">([^<]+)<\/code>/.exec(factor.html)?.[1]?.replaceAll(" ", "") ?? "";
    assert.ok(key, "the setup key is shown to the person setting up");
    const verified = await editor.post("/professional/factor", { csrf: formValue(factor.html, "/professional/factor"), method: "authenticator", code: authenticatorCode(key, s.w.now()) });
    assert.equal(verified.status, 200);
    assert.match(verified.html, /Save your recovery codes/);
    const webSession = editor.cookie(WEB_SESSION);
    assert.ok(webSession);
    const [row] = await sessionRows(s, pending.email, { all: true });
    assert.deepEqual([row.workstationOnly, row.workstationGrantHash], [false, null]);
    const home = await editor.get("/professional");
    assert.equal(home.location, `/provider/programs/${CANYON}`);
    assert.equal((await editor.get(home.location)).status, 200);

    // That authenticator session, replayed into the authorized DOC browser, is not a DOC session: it is ended.
    const replay = await a.get(`/staff/queue/${SAGUARO}`, { cookie: `${WORKSTATION_COOKIE}=${a.cookie(WORKSTATION_COOKIE)}; ${DOC_SESSION}=${webSession}` });
    assert.equal(replay.status, 303);
    assert.equal(replay.location, "/professional");
    assert.deepEqual(await sessionRows(s, pending.email, { all: true }), []);

    // A second authenticator session (next code step), presented straight to the DOC staff service: refused there too.
    s.w.advance(30_000);
    const again = browser(s.main.base);
    assert.equal((await signIn(again, pending.email, pending.password)).location, "/professional/factor");
    const second = await again.get("/professional/factor");
    assert.equal((await again.post("/professional/factor", { csrf: formValue(second.html, "/professional/factor"), method: "authenticator", code: authenticatorCode(key, s.w.now()) })).status, 303);
    await assert.rejects(s.doc.services.staffWorkspaces.destinations(again.cookie(WEB_SESSION)), (e) => e instanceof StaffProblem && e.kind === "session");
  });

  it("ends a DOC session presented with a grant it was not started under", async (t) => {
    const s = await scene(t);
    const a = await signedIn(s, s.officer);
    const own = a.cookie(DOC_SESSION);
    const grantCookie = `${WORKSTATION_COOKIE}=${a.cookie(WORKSTATION_COOKIE)}`;
    // Labeled fixture: a second grant row written directly (the presenter routes keep one grant at a time), and a
    // session started under it through the real sign-in service.
    const other = randomBytes(32).toString("base64url");
    await s.w.db.workstationGrant.create({ data: { tokenHash: tokenDigest(other), createdAt: s.w.now(), expiresAt: new Date(+s.w.now() + 30 * MINUTE) } });
    const started = await s.doc.services.professionalAuth.start({ email: s.supervisor.email, password: s.supervisor.password, ip: "fictional", workstationGrant: other });
    assert.equal(started.status, "ok");
    const response = await a.get("/professional", { cookie: `${grantCookie}; ${DOC_SESSION}=${started.token}` });
    assert.equal(response.status, 401);
    assert.match(response.html, /<h1>DOC workstation sign-in<\/h1>/);
    assert.match(plain(response.html), /Your session ended/);
    assert.deepEqual(await sessionRows(s, s.supervisor.email), [], "the foreign session was ended");
    assert.equal((await a.get(`/staff/queue/${SAGUARO}`, { cookie: `${grantCookie}; ${DOC_SESSION}=${own}` })).status, 200, "the browser's own session is untouched");
    // Without a grant token, hosted DOC sign-in does not even count an attempt.
    assert.deepEqual(await s.doc.services.professionalAuth.start({ email: s.officer.email, password: s.officer.password, ip: "fictional" }), { status: "workstation" });
  });
});

describe("pending web authenticator challenge", () => {
  it("discards a challenge whose mixed-role account becomes DOC-only after the password step: no setup key, no credential change, no recovery code used, no session", async (t) => {
    const s = await scene(t);
    const people = await team(s.w);
    // Two fictional mixed-role accounts (a Saguaro COIII who also holds a Canyon Path listing editor role), enrolled
    // through the existing workflow. A has never set up an authenticator; B sets one up on the web address first.
    const mixed = async (name) => {
      const person = await s.w.invite(s.supervisor.session, address(name), facilityKey("COIII", "saguaro"), `Fictional ${name}`);
      await s.w.approve(s.supervisor.session, person.id);
      await grantEditor(s.w, person);
      return person;
    };
    const A = await mixed("mixed.setup");
    const B = await mixed("mixed.confirmed");
    const setupKeyOf = (html) => /<code id="authenticator-setup-key">([^<]+)<\/code>/.exec(html)?.[1]?.replaceAll(" ", "") ?? null;
    const factorStep = async (b) => {
      const page = await b.get("/professional/factor");
      return { page, csrf: formValue(page.html, "/professional/factor") };
    };
    const enrolled = browser(s.main.base);
    assert.equal((await signIn(enrolled, B.email, B.password)).location, "/professional/factor");
    const setup = await factorStep(enrolled);
    const keyB = setupKeyOf(setup.page.html);
    const codesPage = await enrolled.post("/professional/factor", { csrf: setup.csrf, method: "authenticator", code: authenticatorCode(keyB, s.w.now()) });
    assert.equal(codesPage.status, 200);
    const recoveryCode = /<ul id="professional-recovery-codes">\s*<li><code>([^<]+)<\/code>/.exec(codesPage.html)[1];

    // Pending challenges, all started while each account is still mixed-role (eligible for the web address):
    // A1 is never displayed; A2 is displayed once (its setup key is legitimately shown then); B1 and B2 await a code.
    const start = async (person) => {
      const b = browser(s.main.base);
      assert.equal((await signIn(b, person.email, person.password)).location, "/professional/factor");
      return b;
    };
    const [a1, a2, b1, b2] = [await start(A), await start(A), await start(B), await start(B)];
    const a2Step = await factorStep(a2);
    const keyA = setupKeyOf(a2Step.page.html);
    assert.ok(keyA, "shown while the account was still eligible");
    const b1Step = await factorStep(b1);
    const b2Step = await factorStep(b2);
    assert.equal(setupKeyOf(b1Step.page.html), null, "B already has an authenticator");

    const ids = { A: await s.accountId(A.email), B: await s.accountId(B.email) };
    const snapshot = async () => JSON.stringify({
      credentials: await s.w.db.professionalCredential.findMany({ where: { accountId: { in: [ids.A, ids.B] } }, orderBy: { accountId: "asc" } }),
      recovery: await s.w.db.professionalRecoveryCode.findMany({ where: { accountId: { in: [ids.A, ids.B] } }, orderBy: [{ accountId: "asc" }, { digest: "asc" }] }),
      sessions: (await s.w.db.professionalSession.findMany({ where: { accountId: { in: [ids.A, ids.B] } } })).map((r) => r.tokenHash).sort(),
    });
    assert.equal(await s.w.db.professionalChallenge.count({ where: { accountId: { in: [ids.A, ids.B] } } }), 4);
    const before = await snapshot();

    // The Canyon Path manager suspends both editor roles through the existing colleague workflow (local approved
    // workstation, same database). Each account is now DOC-only: every current assignment is its Saguaro COIII role.
    for (const person of [A, B]) {
      const grant = await s.w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: person.email }, permissionGroup: "LISTING_EDITOR" } });
      const suspended = await s.w.post(s.w.inside, `/provider/programs/${CANYON}/colleagues/${grant.id}/suspend`, people.manager.session,
        { csrf: s.w.ptoken("suspend", grant.id, people.manager.session), reason: "Fictional: editor role ends during sign-in", version: "none" });
      assert.equal(suspended.status, 200, person.email);
    }
    s.w.advance(30_000); // a fresh authenticator step, so a correct code would otherwise be accepted

    // A1, displayed after the change: no setup key; the attempt has ended.
    const shown = await a1.get("/professional/factor");
    assert.equal(shown.status, 401);
    assert.equal(setupKeyOf(shown.html), null);
    assert.doesNotMatch(shown.html, /Set up your authenticator|authenticator-setup-key/);
    assert.match(plain(shown.html), /This sign-in attempt ended/);
    // A2, a correct code for the key it showed earlier: refused; A's authenticator is not confirmed.
    const confirmA = await a2.post("/professional/factor", { csrf: a2Step.csrf, method: "authenticator", code: authenticatorCode(keyA, s.w.now()) });
    assert.equal(confirmA.status, 401);
    assert.doesNotMatch(confirmA.html, /Save your recovery codes/);
    // B1, one of B's real recovery codes: refused, and the code stays unused.
    const recovery = await b1.post("/professional/factor", { csrf: b1Step.csrf, method: "recovery", code: recoveryCode });
    assert.equal(recovery.status, 401);
    // B2, a correct authenticator code: refused; B's last accepted step does not move.
    const code = await b2.post("/professional/factor", { csrf: b2Step.csrf, method: "authenticator", code: authenticatorCode(keyB, s.w.now()) });
    assert.equal(code.status, 401);
    for (const b of [a1, a2, b1, b2]) assert.equal(b.cookie(WEB_SESSION), null, "no session cookie");

    assert.equal(await snapshot(), before, "no credential, recovery code or session changed");
    const credentialA = await s.w.db.professionalCredential.findUnique({ where: { accountId: ids.A } });
    assert.deepEqual([credentialA.confirmedAt, credentialA.authenticatorCiphertext], [null, null]);
    assert.equal(await s.w.db.professionalRecoveryCode.count({ where: { accountId: ids.B, usedAt: null } }), 8);
    assert.equal(await s.w.db.professionalChallenge.count({ where: { accountId: { in: [ids.A, ids.B] } } }), 0, "every pending challenge was discarded");

    // A new web sign-in is refused before any challenge; the DOC address now signs them in without a phone.
    for (const person of [A, B]) assert.equal((await signIn(browser(s.main.base), person.email, person.password)).status, 401);
    assert.equal(await s.w.db.professionalChallenge.count({ where: { accountId: { in: [ids.A, ids.B] } } }), 0);
    const station = await signedIn(s, A);
    assert.equal((await station.get("/professional")).location, `/staff/queue/${SAGUARO}`);
    assert.equal((await station.get(`/staff/queue/${SAGUARO}`)).status, 200);
  });
});

describe("hosted workstation grant storage (migration 20261215120000)", () => {
  it("stores only 64-hex digests with a positive lifetime, lets only password-only sessions name a grant, and ends those sessions with it", async (t) => {
    const s = await scene(t);
    const a = await signedIn(s, s.officer);
    const grant = await s.w.db.workstationGrant.findFirst();
    const now = s.w.now().toISOString();
    const insert = (hash, created, expires) => s.w.db.$executeRawUnsafe("INSERT INTO hosted_workstation_grants (token_hash, created_at, expires_at) VALUES ($1, $2::timestamptz, $3::timestamptz)", hash, created, expires);
    await assert.rejects(insert(a.cookie(WORKSTATION_COOKIE).padEnd(64, "x").slice(0, 64), now, new Date(+s.w.now() + MINUTE).toISOString()), /hosted_workstation_grants_token_hash_check/);
    await assert.rejects(insert("b".repeat(64), now, now), /hosted_workstation_grants_lifetime_check/);
    const officerId = await s.accountId(s.officer.email);
    await assert.rejects(s.w.db.$executeRawUnsafe(`INSERT INTO professional_sessions (token_hash, account_id, revision, created_at, last_activity_at, workstation_only, workstation_grant_hash)
      VALUES ($1, $2::uuid, 1, $3::timestamptz, $3::timestamptz, false, $4)`, "c".repeat(64), officerId, now, grant.tokenHash), /professional_sessions_workstation_grant_check/);
    // Deleting the grant row (what revocation does) removes the session bound to it in the same statement.
    assert.equal((await sessionRows(s, s.officer.email)).length, 1);
    await s.w.db.workstationGrant.delete({ where: { tokenHash: grant.tokenHash } });
    assert.deepEqual(await sessionRows(s, s.officer.email), []);
  });
});

describe("hosted DOC exception rules", () => {
  it("refuses compositions that would misplace or combine the exceptions", async (t) => {
    const store = { isDemoFacilityOfficer: () => true };
    const key = randomBytes(32);
    assert.throws(() => createProfessionalAuth(store, { key, passwordOnlyAccount: demoDocAccount, exception: "elsewhere" }), /Unknown password-only exception scope/);
    assert.throws(() => createProfessionalAuth(store, { key, exception: "hosted-doc" }), /needs its account rule/);
    assert.throws(() => createProfessionalAuth(store, { key, isDemo: true, passwordOnlyAccount: demoDocAccount, exception: "hosted-doc" }), /cannot be combined/);
    assert.throws(() => createProfessionalAuth(store, { key, passwordOnlyAccount: demoDocAccount, exception: "hosted-doc", refuseAccount: demoDocAccount }), /cannot be combined/);
    assert.throws(() => createProfessionalAuth(store, { key, isDemo: true, passwordOnlyAccount: demoDocAccount, refuseAccount: demoDocAccount }), /authenticator sign-in/);
    const hostedDoc = createProfessionalAuth(store, { key, passwordOnlyAccount: demoDocAccount, exception: "hosted-doc" });
    assert.deepEqual([hostedDoc.hostedDoc, hostedDoc.isDemo, hostedDoc.mixedWorkstation, hostedDoc.workstationOnly], [true, false, false, false]);
    assert.equal(await hostedDoc.inspectChallenge(randomBytes(32).toString("base64url")), null, "no authenticator path on the DOC address");

    const getClient = async () => ({});
    for (const config of [null, testConfig(), testConfig(hostedTestEnv("web"))]) {
      assert.throws(() => createDatabaseServices({ getClient, mfaKey: key, passwordOnlyAccount: demoDocAccount, exception: "hosted-doc", config }), /only to the hosted fictional demonstration's DOC address/);
    }
    assert.throws(() => createDatabaseServices({ getClient, mfaKey: key, passwordOnlyAccount: demoDocAccount, refuseAccount: demoDocAccount }), /account refusal/);
    const w = await web(t);
    assert.throws(() => createWorkstationGrants({ db: w.db, secret: "short", consumeAttempt: async () => true, logger: console }), /setup secret/);
    assert.throws(() => createWorkstationGrants({ db: w.db, secret: "x".repeat(40), consumeAttempt: async () => true, logger: console, lifetimeMs: WORKSTATION_GRANT_MS + 1 }), /at most two hours/);
  });

  it("requires every scoped service to state its password-only rule (no silent default to the local exception)", async (t) => {
    const w = await web(t);
    const { createStaffWorkspaces } = await import("../src/staff/workspaces.js");
    const { createProviderWorkspaces } = await import("../src/provider/workspaces.js");
    const { createProfessionalEnrollment } = await import("../src/auth/professional-enrollment.js");
    assert.throws(() => createStaffWorkspaces({ db: w.db }), /password-only rule/);
    assert.throws(() => createProviderWorkspaces({ db: w.db }), /password-only rule/);
    assert.throws(() => createProfessionalEnrollment({ db: w.db, choices: [], deliver: () => {}, consumeAttempt: async () => true }), /password-only rule/);
  });
});
