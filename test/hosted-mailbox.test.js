import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHash } from "node:crypto";
import * as fixtures from "../prisma/seed-data.js";
import { applyMigrations } from "../scripts/lib/migrations.js";
import { createPgliteDatabase } from "../scripts/lib/professional-demo.js";
import { ADMINISTRATOR_EMAIL, initializeHostedDemo } from "../scripts/lib/hosted-init.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { createLogger } from "../src/logger.js";
import { facilityChoiceKey } from "../src/services.js";
import { AccessProblem } from "../src/auth/professional-enrollment.js";
import { OutboxRefusal, createDemoOutbox } from "../src/hosted/outbox.js";
import { PRESENTER_ATTEMPT_LIMIT, PRESENTER_ATTEMPT_WINDOW_MS, PRESENTER_COOKIE, PRESENTER_SESSION_MS } from "../src/hosted/presenter.js";
import { WORKSTATION_COOKIE } from "../src/hosted/workstation.js";
import { authenticatorCode } from "./professional-fixtures.js";
import { plain } from "./provider-review-fixture.js";
import { fixtureDatabase } from "./postgresql-harness.js";
import { captureLogger, startTestServer } from "./helpers.js";
import { browser, cookieAttributes, formValue, hostedSurface, recordMigrationHistory } from "./hosted-fixture.js";

// Deployment plan H5 (D4): the hosted fictional demonstration's simulated outbox and presenter mailbox. Each case starts
// from ONE disposable fictional database (PGlite by default; a disposable PostgreSQL schema with
// STEADROUTE_TEST_ENGINE=postgresql), migrated with the checked-in migrations and initialized by the real H4 command
// with Prisma's migration history recorded as a labeled test fixture. The hosted web and DOC compositions serve
// in-process on 127.0.0.1 exactly as src/server.js builds them, on an explicit fixture clock. People act through the
// ordinary pages: the administrator completes real authenticator setup on the web address, the presenter opens the
// mailbox with the web service's key, and the DOC browser is authorized with the DOC service's own secret. No email is
// sent and nothing connects to a hosted service.
const RUN_AT = "2027-03-10T15:30:00.000Z";
const PASSPHRASE = "fictional h5 administrator passphrase";
const WEB_SESSION = "__Host-steadroute-professional";
const DOC_SESSION = "__Host-steadroute-doc-professional";
const WEB_FORM = "__Host-steadroute-enrollment-form";
const DOC_FORM = "__Host-steadroute-doc-enrollment-form";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const { ids } = fixtures;
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const CANYON = ids.programs.canyon;
const EVIDENCE = { evidence: "Fictional facility roster checked", contact: "Fictional facility office" };
const silent = createLogger({ silent: true });
const PASSING = async () => ({ status: "pass" });
const HOSTED_PASSING = async () => ({ schema: { status: "pass" }, fictionalData: { status: "pass" } });
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A page's visible text: tags removed, entities decoded, white space collapsed.
const text = (html) => plain(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const address = (name) => `${name}@fictional-demo.example`;
const person = (name, label) => ({ email: address(name), password: `fictional ${name} passphrase`, name: `Fictional ${label}` });

async function signIn(b, email, password) {
  const page = await b.get("/professional/sign-in");
  return b.post("/professional/sign-in", { csrf: /name="csrf" value="([^"]+)"/.exec(page.html)?.[1] ?? "none", email, password });
}
const setupKeyOf = (html) => /<code id="authenticator-setup-key">([^<]+)<\/code>/.exec(html)?.[1]?.replaceAll(" ", "") ?? null;

// A hosted baseline from the real H4 command, both hosted addresses, the administrator signed in on the web address
// with a real authenticator, the presenter signed in to the mailbox, and the DOC browser authorized.
async function scene(t, { logger = silent } = {}) {
  const store = await (fixtureDatabase() ?? createPgliteDatabase)();
  t.after(store.close);
  await applyMigrations(store.exec);
  await recordMigrationHistory(store.db);
  let time = Date.parse(RUN_AT);
  const w = { db: store.db, now: () => new Date(time), advance: (ms) => { time += ms; } };
  const report = await initializeHostedDemo({ db: w.db, clock: w.now, readAdminPassword: async () => PASSPHRASE });
  assert.equal(report.status, "initialized");
  const web = await hostedSurface(t, w, "web", { logger });
  const doc = await hostedSurface(t, w, "doc", { logger });
  const s = { w, db: w.db, web, doc, adminKey: null };
  s.admin = await adminSignIn(s);
  s.presenter = browser(web.base);
  assert.equal((await s.presenter.post("/demo-presenter/session", { key: web.secret })).status, 303);
  s.station = browser(doc.base);
  assert.equal((await s.station.post("/workstation/authorize", { secret: doc.secret })).status, 303);
  return s;
}

// The administrator's hosted web sign-in: password, then the authenticator (set up on first use).
async function adminSignIn(s, b = browser(s.web.base)) {
  s.w.advance(31_000); // a fresh authenticator time step
  const started = await signIn(b, ADMINISTRATOR_EMAIL, PASSPHRASE);
  assert.equal(started.location, "/professional/factor");
  const factor = await b.get("/professional/factor");
  s.adminKey = setupKeyOf(factor.html) ?? s.adminKey;
  const done = await b.post("/professional/factor", { csrf: formValue(factor.html, "/professional/factor"), method: "authenticator", code: authenticatorCode(s.adminKey, s.w.now()) });
  assert.ok([200, 303].includes(done.status), done.html.slice(0, 300));
  assert.ok(b.cookie(WEB_SESSION));
  return b;
}

// Any authenticator-eligible person's hosted web sign-in (authenticator set up on first use). Returns the browser.
async function webSignIn(s, who) {
  s.w.advance(31_000);
  const b = browser(s.web.base);
  const started = await signIn(b, who.email, who.password);
  assert.equal(started.location, "/professional/factor", started.html.slice(0, 300));
  const factor = await b.get("/professional/factor");
  const key = setupKeyOf(factor.html);
  assert.ok(key, "first web sign-in sets up the authenticator");
  const done = await b.post("/professional/factor", { csrf: formValue(factor.html, "/professional/factor"), method: "authenticator", code: authenticatorCode(key, s.w.now()) });
  assert.equal(done.status, 200);
  assert.ok(b.cookie(WEB_SESSION));
  return b;
}

// Labeled test fixture: a platform reviewer role written directly onto an existing account, which then holds a web
// role beside its facility role. Enrollment issues roles only to new accounts, so no ordinary workflow does this.
const addReviewerRole = (s, accountId) => s.db.accessAssignment.create({ data: { accountId, permissionGroup: "DESIGNATED_REVIEWER", scopeType: "PLATFORM",
  status: "ACTIVE", grantedAt: s.w.now(), grantSource: "ACCOUNT", grantedById: ids.accounts.administrator,
  verificationReference: "Labeled H5 test fixture: a second role on an existing account" } });

// Enrollment management pages, as a signed-in browser posts them.
async function invite(b, who, choice) {
  const page = await b.get("/professional/access/manage");
  assert.equal(page.status, 200, page.html.slice(0, 300));
  return b.post("/professional/access/invite", { csrf: formValue(page.html, "/professional/access/invite"), email: who.email, name: who.name, choice });
}
async function decide(b, id, decision = "approve") {
  const page = await b.get("/professional/access/manage");
  return b.post("/professional/access/review", { csrf: formValue(page.html, "/professional/access/review"), id, decision, ...EVIDENCE });
}
async function recover(b, fields) {
  const page = await b.get("/professional/access/manage");
  return b.post("/professional/access/recover", { csrf: formValue(page.html, "/professional/access/recover"), ...EVIDENCE, ...fields });
}
// The recipient's own browser on the web address: the account link page, then the passphrase.
async function redeem(base, code, password) {
  const b = browser(base);
  const page = await b.get("/professional/access/redeem");
  assert.equal(page.status, 200);
  return b.post("/professional/access/redeem", { csrf: formValue(page.html, "/professional/access/redeem"), token: code, password, confirmation: password });
}
async function requestReset(base, email) {
  const b = browser(base);
  const page = await b.get("/professional/access");
  return b.post("/professional/access/reset", { csrf: formValue(page.html, "/professional/access/reset"), email });
}

// The presenter opens the newest message for a recipient: its mailbox row, then the message page.
async function openMessage(presenter, recipient) {
  const box = await presenter.get("/demo-presenter/mailbox");
  assert.equal(box.status, 200, box.html.slice(0, 300));
  const row = new RegExp(`href="/demo-presenter/mailbox/([0-9a-f-]{36})">([^<]+) for ${escape(recipient)}</a>`).exec(box.html);
  assert.ok(row, `a message for ${recipient} is listed`);
  const page = await presenter.get(`/demo-presenter/mailbox/${row[1]}`);
  assert.equal(page.status, 200);
  return {
    id: row[1], kind: row[2], box: box.html, html: page.html, page,
    link: /href="(\/professional\/access\/redeem#[A-Za-z0-9_-]{43})"/.exec(page.html)?.[1] ?? null,
    code: /Manual code: <code>([A-Za-z0-9_-]{43})<\/code>/.exec(page.html)?.[1] ?? null,
  };
}
const caseFor = (s, recipient, purpose) => s.db.professionalAccessCase.findFirst({ where: { recipient, purpose }, orderBy: { createdAt: "desc" } });
const accountOf = (s, email) => s.db.account.findUnique({ where: { organizationalEmail: email }, include: { professionalCredential: true, accessAssignments: true } });

// The full rehearsal: a Saguaro supervisor invited and approved on web, then a Saguaro COIII invited by that
// supervisor on the DOC address and approved there. Every link is redeemed on the web address.
async function enrollSupervisor(s, supervisor = person("supervisor.h5", "H5 Supervisor")) {
  assert.equal((await invite(s.admin, supervisor, facilityChoiceKey("SUPERVISOR", SAGUARO))).status, 200);
  const message = await openMessage(s.presenter, supervisor.email);
  assert.equal((await redeem(s.web.base, message.code, supervisor.password)).status, 200);
  assert.match(plain((await decide(s.admin, (await caseFor(s, supervisor.email, "INVITE")).id)).html), /Decision recorded/);
  return supervisor;
}
async function enrollOfficer(s, supervisor, officer = person("officer.h5", "H5 Officer")) {
  assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");
  assert.equal((await invite(s.station, officer, facilityChoiceKey("COIII", SAGUARO))).status, 200);
  const message = await openMessage(s.presenter, officer.email);
  assert.equal((await redeem(s.web.base, message.code, officer.password)).status, 200);
  assert.match(plain((await decide(s.station, (await caseFor(s, officer.email, "INVITE")).id)).html), /Decision recorded/);
  return officer;
}

describe("hosted presenter mailbox: enrollment through ordinary screens", () => {
  it("rehearses the hosted journey: the administrator invites and approves a supervisor on web, the supervisor invites a COIII on doc, and the presenter opens each simulated message on web", async (t) => {
    const s = await scene(t);
    const supervisor = person("supervisor.h5", "H5 Supervisor");
    const officer = person("officer.h5", "H5 Officer");

    // The administrator's web workspace offers enrollment management, which offers facility supervisors but not COIIIs.
    assert.match((await s.admin.get("/professional")).html, /href="\/professional\/access\/manage"/);
    const manage = await s.admin.get("/professional/access/manage");
    assert.match(manage.html, new RegExp(`value="${facilityChoiceKey("SUPERVISOR", SAGUARO)}"`));
    assert.doesNotMatch(manage.html, new RegExp(`value="${facilityChoiceKey("COIII", SAGUARO)}"`));
    const invited = await invite(s.admin, supervisor, facilityChoiceKey("SUPERVISOR", SAGUARO));
    assert.equal(invited.status, 200);
    assert.match(plain(invited.html), /If eligible, the recipient can find an account link in their fictional mailbox/);

    // The presenter opens the simulated message on web. The code is the case's single-use value.
    const supCase = await caseFor(s, supervisor.email, "INVITE");
    const message = await openMessage(s.presenter, supervisor.email);
    assert.equal(message.kind, "Invitation");
    assert.match(text(message.box), /Simulated delivery\. No email was sent/);
    assert.match(text(message.box), /Link not used yet/);
    assert.match(text(message.html), /Simulated delivery\. No email was sent/);
    assert.equal(message.page.headers.get("cache-control"), "no-store");
    assert.equal(message.link, `/professional/access/redeem#${message.code}`);
    assert.equal(tokenDigest(message.code), supCase.tokenHash);
    const stored = await s.db.demoOutboxMessage.findUnique({ where: { accessCaseId: supCase.id } });
    assert.deepEqual([stored.recipient, stored.purpose, +stored.createdAt, +stored.expiresAt], [supervisor.email, "INVITE", +supCase.createdAt, +supCase.createdAt + DAY]);

    // Redemption on web sets the passphrase and verifies the address. It signs no one in and approves nothing.
    const sessions = await s.db.professionalSession.count();
    const redeemed = await redeem(s.web.base, message.code, supervisor.password);
    assert.equal(redeemed.status, 200);
    assert.match(plain(redeemed.html), /Email verified\. Your account is pending an independent review and role assignment/);
    assert.equal(await s.db.professionalSession.count(), sessions);
    assert.deepEqual(redeemed.setCookies.filter((line) => /professional=/.test(line)), []);
    const pending = await accountOf(s, supervisor.email);
    assert.deepEqual([pending.status, pending.accessAssignments.length], ["PENDING", 0]);
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).status, 401, "a redeemed but unapproved supervisor cannot sign in at the DOC address");
    const used = await openMessage(s.presenter, supervisor.email);
    assert.equal(used.code, null, "a used link is no longer shown");
    assert.match(plain(used.html), /This link has been used, replaced or cancelled, and no longer works/);
    const usedRead = await s.web.services.presenterMailbox.read(used.id);
    assert.deepEqual([usedRead.usable, "link" in usedRead, "manualCode" in usedRead], [false, false, false], "the mailbox service no longer returns a used link or code at all");

    // The administrator approves on web; the supervisor then signs in phone-free in the authorized DOC browser.
    assert.match(plain((await decide(s.admin, supCase.id)).html), /Decision recorded/);
    const grant = (await accountOf(s, supervisor.email)).accessAssignments;
    assert.deepEqual(grant.map((g) => [g.permissionGroup, g.facilityId, g.status, g.grantedById]), [["SUPERVISOR", SAGUARO, "ACTIVE", ids.accounts.administrator]]);
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");
    const home = await s.station.get("/professional");
    assert.match(home.html, /href="\/professional\/access\/manage"/);
    assert.match(home.html, new RegExp(`href="/staff/coverage/${SAGUARO}"`));

    // On the DOC address the supervisor invites a Saguaro COIII through the ordinary enrollment page.
    const docManage = await s.station.get("/professional/access/manage");
    assert.equal(docManage.status, 200);
    assert.match(docManage.html, new RegExp(`value="${facilityChoiceKey("COIII", SAGUARO)}"`));
    assert.doesNotMatch(docManage.html, new RegExp(`value="${facilityChoiceKey("COIII", MESQUITE)}"|value="${facilityChoiceKey("SUPERVISOR", SAGUARO)}"`));
    assert.doesNotMatch(docManage.html, /Lost authenticator/, "no DOC account has an authenticator to recover");
    const docInvited = await invite(s.station, officer, facilityChoiceKey("COIII", SAGUARO));
    assert.equal(docInvited.status, 200);
    assert.match(plain(docInvited.html), /If eligible, the recipient can find an account link in their fictional mailbox/);
    assert.doesNotMatch(docInvited.html, /href="\/professional\/access"/, "no link to a page the DOC address does not serve");

    // The DOC address does not redeem links; the presenter opens the message on web and the COIII redeems it there.
    const officerMessage = await openMessage(s.presenter, officer.email);
    assert.equal(officerMessage.kind, "Invitation");
    assert.equal((await s.station.get("/professional/access/redeem")).status, 403);
    assert.equal((await s.station.post("/professional/access/redeem", { token: officerMessage.code, password: officer.password, confirmation: officer.password, csrf: "x" })).status, 403);
    assert.equal((await caseFor(s, officer.email, "INVITE")).status, "ISSUED");
    assert.match(plain((await redeem(s.web.base, officerMessage.code, officer.password)).html), /Email verified/);

    // The supervisor approves at the DOC address; the COIII signs in there and opens Saguaro's queue, not Mesquite's.
    assert.match(plain((await decide(s.station, (await caseFor(s, officer.email, "INVITE")).id)).html), /Decision recorded/);
    const officerGrant = (await accountOf(s, officer.email)).accessAssignments;
    const supervisorId = (await accountOf(s, supervisor.email)).id;
    assert.deepEqual(officerGrant.map((g) => [g.permissionGroup, g.facilityId, g.status, g.grantedById]), [["COIII", SAGUARO, "ACTIVE", supervisorId]]);
    const home2 = await s.station.get("/professional");
    await s.station.post("/professional/sign-out", { csrf: formValue(home2.html, "/professional/sign-out") });
    assert.equal((await signIn(s.station, officer.email, officer.password)).location, "/professional");
    assert.equal((await s.station.get("/professional")).location, `/staff/queue/${SAGUARO}`);
    assert.equal((await s.station.get(`/staff/queue/${SAGUARO}`)).status, 200);
    assert.equal((await s.station.get(`/staff/queue/${MESQUITE}`)).status, 403);
    // Neither new account can sign in on the web address.
    for (const who of [supervisor, officer]) assert.equal((await signIn(browser(s.web.base), who.email, who.password)).status, 401);
  });

  it("recovers access: a public password reset redeemed on web ends the DOC session; a supervisor's verified email change at the DOC address; authenticator recovery refused for an account that has none", async (t) => {
    const s = await scene(t);
    const supervisor = await enrollSupervisor(s);
    const officer = await enrollOfficer(s, supervisor);
    const home = await s.station.get("/professional");
    await s.station.post("/professional/sign-out", { csrf: formValue(home.html, "/professional/sign-out") });
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");

    // A public reset request on web. Ineligible addresses get the same answer and no message.
    const before = await s.db.demoOutboxMessage.count();
    for (const email of [address("nobody.h5"), "someone@example.com"]) {
      const answer = await requestReset(s.web.base, email);
      assert.equal(answer.status, 200);
      assert.match(plain(answer.html), /If the address is eligible, check its fictional mailbox for a password-reset link/);
    }
    assert.equal(await s.db.demoOutboxMessage.count(), before);
    assert.equal((await requestReset(s.web.base, supervisor.email)).status, 200);
    const reset = await openMessage(s.presenter, supervisor.email);
    assert.equal(reset.kind, "Password reset");
    const resetRow = await s.db.demoOutboxMessage.findUnique({ where: { id: reset.id } });
    assert.equal(+resetRow.expiresAt - +resetRow.createdAt, 15 * MINUTE);
    const newPassword = "fictional h5 supervisor replacement passphrase";
    const updated = await redeem(s.web.base, reset.code, newPassword);
    assert.match(plain(updated.html), /Account updated\. Previous sessions ended\. Sign in again/);
    // The supervisor's DOC session ended; the old passphrase is refused and the new one works.
    assert.match(plain((await s.station.get("/professional")).html), /Your session ended/);
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).status, 401);
    assert.equal((await signIn(s.station, supervisor.email, newPassword)).location, "/professional");

    // At the DOC address the supervisor records a verified email change for their COIII. The message goes to the
    // replacement address and is redeemed on web.
    const replacement = address("officer.h5.new");
    const recorded = await recover(s.station, { email: officer.email, purpose: "EMAIL", replacement });
    assert.match(plain(recorded.html), /Verification recorded\. The recipient must confirm the link in their fictional mailbox/);
    const change = await openMessage(s.presenter, replacement);
    assert.equal(change.kind, "Verified email change");
    const officerPassword = "fictional h5 officer replacement passphrase";
    assert.match(plain((await redeem(s.web.base, change.code, officerPassword)).html), /Account updated/);
    const moved = browser(s.doc.base);
    assert.equal((await moved.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
    assert.equal((await signIn(moved, officer.email, officer.password)).status, 401);
    assert.equal((await signIn(moved, replacement, officerPassword)).location, "/professional");

    // On web, the administrator cannot record authenticator recovery for a DOC-only supervisor (it has no authenticator):
    // no message, no credential change, no session ended.
    const supervisorBefore = (await accountOf(s, supervisor.email)).professionalCredential;
    const messages = await s.db.demoOutboxMessage.count();
    s.admin = await adminSignIn(s);
    const refused = await recover(s.admin, { email: supervisor.email, purpose: "FACTOR" });
    assert.equal(refused.status, 403);
    assert.match(plain(refused.html), /This action is unavailable/);
    assert.equal(await s.db.demoOutboxMessage.count(), messages);
    assert.deepEqual((await accountOf(s, supervisor.email)).professionalCredential, supervisorBefore);
  });
});

describe("hosted presenter mailbox: enrollment authority by address", () => {
  it("lets a mixed-role supervisor use only their web roles on web; facility supervisor enrollment needs the authorized DOC workstation, and an open web form fails once their last web role ends", async (t) => {
    const s = await scene(t);
    const supervisor = await enrollSupervisor(s);
    const officer = await enrollOfficer(s, supervisor);
    // A second COIII invited at the DOC workstation and redeemed on web, awaiting the supervisor's decision.
    const waiting = person("waiting.h5", "H5 Waiting Officer");
    assert.equal((await invite(s.station, waiting, facilityChoiceKey("COIII", SAGUARO))).status, 200);
    assert.match(plain((await redeem(s.web.base, (await openMessage(s.presenter, waiting.email)).code, waiting.password)).html), /Email verified/);
    const waitingCase = await caseFor(s, waiting.email, "INVITE");
    assert.equal(waitingCase.status, "REVIEW");

    // The account becomes mixed-role (labeled fixture), so it gets no password-only DOC access (H3).
    const supervisorId = (await accountOf(s, supervisor.email)).id;
    const reviewerRole = await addReviewerRole(s, supervisorId);
    assert.match(text((await s.station.get("/professional")).html), /Your session ended/);
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).status, 401);

    // On web the mixed-role account signs in with the authenticator. Enrollment management offers its reviewer
    // authority only: no facility role, and not the waiting COIII's enrollment.
    const mixed = await webSignIn(s, supervisor);
    assert.match((await mixed.get("/professional")).html, /href="\/professional\/access\/manage"/);
    const manage = await mixed.get("/professional/access/manage");
    assert.equal(manage.status, 200);
    assert.match(manage.html, new RegExp(`value="PROVIDER_MANAGER-${CANYON}"`));
    assert.doesNotMatch(manage.html, /value="(?:COIII|SUPERVISOR)-/, "no facility staff role is offered on web");
    assert.doesNotMatch(manage.html, new RegExp(escape(waiting.email)), "the COIII's enrollment is not offered for a decision on web");
    const panel = await s.web.services.professionalEnrollment.list(mixed.cookie(WEB_SESSION));
    assert.ok(panel.invitations.length > 0 && panel.invitations.every((c) => ["PLATFORM", "PROGRAM", "ORGANIZATION"].includes(c.scopeType)));
    assert.equal(panel.cases.some((c) => c.id === waitingCase.id), false);
    // The form stays open in this browser for the rest of the case. Each post carries this browser's valid form token for
    // its action (the page renders no review form when no case is offered), so only the service's checks can refuse it.
    const post = (action, body) => mixed.post(`/professional/access/${action}`, { csrf: actionToken(`professional-access-${action}`, mixed.cookie(WEB_FORM)), ...body });
    const counts = async () => JSON.stringify({ cases: await s.db.professionalAccessCase.count(), messages: await s.db.demoOutboxMessage.count(), grants: await s.db.accessAssignment.count() });
    const refusedAll = async (attempts) => {
      for (const [action, body] of attempts) {
        const refused = await post(action, body);
        assert.equal(refused.status, 403, `${action} ${body.decision ?? body.choice ?? body.purpose}`);
        assert.match(plain(refused.html), /This action is unavailable/);
      }
    };

    // Facility supervisor actions posted from web are refused inside the service, even with a valid form: inviting a
    // COIII, deciding the waiting COIII's enrollment, and recording the active COIII's email recovery.
    const before = await counts();
    const officerBefore = await accountOf(s, officer.email);
    await refusedAll([
      ["invite", { email: address("viaweb.h5"), name: "Fictional Web COIII", choice: facilityChoiceKey("COIII", SAGUARO) }],
      ["review", { id: waitingCase.id, decision: "approve", ...EVIDENCE }],
      ["review", { id: waitingCase.id, decision: "reject" }],
      ["recover", { email: officer.email, purpose: "EMAIL", replacement: address("officer.viaweb"), ...EVIDENCE }],
    ]);
    assert.equal(await counts(), before);
    assert.equal((await caseFor(s, waiting.email, "INVITE")).status, "REVIEW");
    assert.deepEqual(await accountOf(s, officer.email), officerBefore);

    // Its reviewer role works on web: it invites a provider manager.
    const manager = person("manager.h5", "H5 Manager");
    assert.equal((await post("invite", { email: manager.email, name: manager.name, choice: `PROVIDER_MANAGER-${CANYON}` })).status, 200);
    const managerCase = await caseFor(s, manager.email, "INVITE");
    assert.deepEqual([managerCase.status, managerCase.inviterId], ["ISSUED", supervisorId]);

    // The reviewer role ends (labeled direct change) while the form is still open. The account is DOC-only again, so the
    // web address refuses every management read and action from that session, the supervisor actions included.
    await s.db.accessAssignment.update({ where: { id: reviewerRole.id }, data: { effectiveUntil: s.w.now() } });
    const after = await counts();
    await refusedAll([
      ["invite", { email: address("late.manager.h5"), name: "Fictional Late Manager", choice: `PROVIDER_MANAGER-${CANYON}` }],
      ["invite", { email: address("late.coiii.h5"), name: "Fictional Late COIII", choice: facilityChoiceKey("COIII", SAGUARO) }],
      ["review", { id: waitingCase.id, decision: "approve", ...EVIDENCE }],
      ["review", { id: managerCase.id, decision: "revoke" }],
      ["recover", { email: officer.email, purpose: "EMAIL", replacement: address("officer.late"), ...EVIDENCE }],
    ]);
    assert.equal(await counts(), after);
    assert.equal((await caseFor(s, manager.email, "INVITE")).status, "ISSUED", "its earlier invitation is not revoked from web either");
    await assert.rejects(s.web.services.professionalEnrollment.list(mixed.cookie(WEB_SESSION)), AccessProblem);
    assert.equal((await mixed.get("/professional/access/manage")).status, 403);

    // DOC supervisor enrollment of COIIIs is unchanged: at the authorized DOC workstation the supervisor approves the
    // waiting COIII.
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");
    assert.match(plain((await decide(s.station, waitingCase.id)).html), /Decision recorded/);
    const grant = (await accountOf(s, waiting.email)).accessAssignments;
    assert.deepEqual(grant.map((g) => [g.permissionGroup, g.facilityId, g.status, g.grantedById]), [["COIII", SAGUARO, "ACTIVE", supervisorId]]);
  });

  it("keeps an outstanding DOC-issued COIII invitation out of web management after its inviter gains a web role; an inviter lists and revokes an invitation only where their current authority for it applies", async (t) => {
    const s = await scene(t);
    const supervisor = await enrollSupervisor(s);
    const supervisorId = (await accountOf(s, supervisor.email)).id;
    // The supervisor invites a Saguaro COIII at the DOC workstation; the invitation stays outstanding (not redeemed).
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");
    const outstanding = person("outstanding.h5", "H5 Outstanding Officer");
    assert.equal((await invite(s.station, outstanding, facilityChoiceKey("COIII", SAGUARO))).status, 200);
    const coiiiCase = await caseFor(s, outstanding.email, "INVITE");
    assert.deepEqual([coiiiCase.status, coiiiCase.inviterId], ["ISSUED", supervisorId]);
    assert.match((await s.station.get("/professional/access/manage")).html, new RegExp(escape(outstanding.email)), "listed for its inviter at the DOC workstation");

    // The inviter gains a web reviewer role (labeled fixture) and signs in on web with the authenticator.
    const reviewerRole = await addReviewerRole(s, supervisorId);
    const mixed = await webSignIn(s, supervisor);
    const webForm = () => actionToken("professional-access-review", mixed.cookie(WEB_FORM));
    // Web management omits the COIII invitation, on the page and in the service read.
    const manage = await mixed.get("/professional/access/manage");
    assert.equal(manage.status, 200);
    assert.doesNotMatch(manage.html, new RegExp(escape(outstanding.email)));
    assert.equal((await s.web.services.professionalEnrollment.list(mixed.cookie(WEB_SESSION))).cases.some((c) => c.id === coiiiCase.id), false);
    // Revoking it from web is refused, leaving the case and its link intact.
    const refused = await mixed.post("/professional/access/review", { csrf: webForm(), id: coiiiCase.id, decision: "revoke" });
    assert.equal(refused.status, 403);
    assert.match(plain(refused.html), /This action is unavailable/);
    assert.deepEqual(await s.db.professionalAccessCase.findUnique({ where: { id: coiiiCase.id } }), coiiiCase);
    const intact = await openMessage(s.presenter, outstanding.email);
    assert.equal(tokenDigest(intact.code), coiiiCase.tokenHash, "the presenter's message still offers the working link");

    // An invitation the inviter's web role covers is listed and revocable on web.
    const manager = person("manager.h5", "H5 Manager");
    const csrfInvite = actionToken("professional-access-invite", mixed.cookie(WEB_FORM));
    assert.equal((await mixed.post("/professional/access/invite", { csrf: csrfInvite, email: manager.email, name: manager.name, choice: `PROVIDER_MANAGER-${CANYON}` })).status, 200);
    const managerCase = await caseFor(s, manager.email, "INVITE");
    const listed = await mixed.get("/professional/access/manage");
    assert.match(listed.html, new RegExp(escape(manager.email)));
    assert.doesNotMatch(listed.html, new RegExp(escape(outstanding.email)));
    const webRevoked = await mixed.post("/professional/access/review", { csrf: webForm(), id: managerCase.id, decision: "revoke" });
    assert.equal(webRevoked.status, 200);
    assert.match(plain(webRevoked.html), /Decision recorded/);
    const managerAfter = await s.db.professionalAccessCase.findUnique({ where: { id: managerCase.id } });
    assert.deepEqual([managerAfter.status, managerAfter.tokenHash], ["REVOKED", null]);
    assert.deepEqual(await s.db.professionalAccessCase.findUnique({ where: { id: coiiiCase.id } }), coiiiCase, "the COIII invitation is still untouched");

    // Once the reviewer role ends (labeled direct change), the inviter is DOC-only again. At the authorized DOC
    // workstation, where the COIII invitation's authority applies, it is listed and the inviter revokes it.
    await s.db.accessAssignment.update({ where: { id: reviewerRole.id }, data: { effectiveUntil: s.w.now() } });
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");
    const docManage = await s.station.get("/professional/access/manage");
    assert.match(docManage.html, new RegExp(escape(outstanding.email)));
    assert.doesNotMatch(docManage.html, new RegExp(escape(manager.email)), "a revoked invitation is no longer listed");
    const docRevoked = await decide(s.station, coiiiCase.id, "revoke");
    assert.equal(docRevoked.status, 200);
    assert.match(plain(docRevoked.html), /Decision recorded/);
    const coiiiAfter = await s.db.professionalAccessCase.findUnique({ where: { id: coiiiCase.id } });
    assert.deepEqual([coiiiAfter.status, coiiiAfter.tokenHash], ["REVOKED", null]);
    assert.match(plain((await redeem(s.web.base, intact.code, outstanding.password)).html), /This action is unavailable/, "the revoked link no longer works");
  });
});

describe("hosted presenter mailbox: links and delivery", () => {
  it("refuses expired, reused and replaced links; purges expired messages at the next read or delivery", async (t) => {
    const s = await scene(t);
    const first = person("first.h5", "H5 First Supervisor");

    // An invitation replaced by a second one: the first link no longer works and is marked so; the second works once.
    await invite(s.admin, first, facilityChoiceKey("SUPERVISOR", SAGUARO));
    const old = await openMessage(s.presenter, first.email);
    s.w.advance(MINUTE);
    await invite(s.admin, first, facilityChoiceKey("SUPERVISOR", SAGUARO));
    const box = await s.presenter.get("/demo-presenter/mailbox");
    assert.match(plain(box.html), /Link not used yet[\s\S]*Link used, replaced or cancelled/, "newest first: the new link, then the replaced one");
    assert.equal((await s.presenter.get(`/demo-presenter/mailbox/${old.id}`)).html.includes(old.code), false);
    // A used, replaced or cancelled link no longer matches any case; an expired one is refused as expired.
    const unavailable = /This action is unavailable/;
    const expired = /This link is unavailable or expired/;
    assert.match(plain((await redeem(s.web.base, old.code, first.password)).html), unavailable);
    const current = await openMessage(s.presenter, first.email);
    assert.notEqual(current.code, old.code);
    assert.match(plain((await redeem(s.web.base, current.code, first.password)).html), /Email verified/);
    const credential = (await accountOf(s, first.email)).professionalCredential;
    assert.match(plain((await redeem(s.web.base, current.code, "fictional h5 second attempt passphrase")).html), unavailable, "a used link cannot be used again");
    assert.deepEqual((await accountOf(s, first.email)).professionalCredential, credential);

    // A day-old invitation: refused at its expiry instant, never shown, and deleted at the next mailbox read.
    const late = person("late.h5", "H5 Late Supervisor");
    await invite(s.admin, late, facilityChoiceKey("SUPERVISOR", MESQUITE));
    const lateMessage = await openMessage(s.presenter, late.email);
    const lateRow = await s.db.demoOutboxMessage.findUnique({ where: { id: lateMessage.id } });
    s.w.advance(+lateRow.expiresAt - +s.w.now() - 1);
    // (The presenter's 30-minute session has long ended; it signs in again.)
    assert.equal((await s.presenter.post("/demo-presenter/session", { key: s.web.secret })).status, 303);
    assert.match(plain((await s.presenter.get("/demo-presenter/mailbox")).html), new RegExp(escape(late.email)), "listed one millisecond before expiry");
    s.w.advance(1);
    assert.equal(await s.db.demoOutboxMessage.count({ where: { id: lateMessage.id } }), 1, "still stored until the next read or delivery");
    const missing = await s.presenter.get(`/demo-presenter/mailbox/${lateMessage.id}`);
    assert.equal(missing.status, 404);
    assert.match(plain(missing.html), /Message not found/);
    assert.doesNotMatch(plain((await s.presenter.get("/demo-presenter/mailbox")).html), new RegExp(escape(late.email)));
    assert.equal(await s.db.demoOutboxMessage.count({ where: { expiresAt: { lte: s.w.now() } } }), 0, "the read deleted every expired message");
    assert.match(plain((await redeem(s.web.base, lateMessage.code, late.password)).html), expired);
    assert.equal(await s.db.account.count({ where: { organizationalEmail: late.email } }), 0);

    // A password reset lasts 15 minutes. An expired message is also deleted by the next delivery, without a read.
    s.admin = await adminSignIn(s);
    await requestReset(s.web.base, ADMINISTRATOR_EMAIL);
    const reset = await openMessage(s.presenter, ADMINISTRATOR_EMAIL);
    const adminCredential = (await accountOf(s, ADMINISTRATOR_EMAIL)).professionalCredential;
    s.w.advance(15 * MINUTE);
    assert.match(plain((await redeem(s.web.base, reset.code, "fictional h5 late reset passphrase")).html), expired);
    assert.deepEqual((await accountOf(s, ADMINISTRATOR_EMAIL)).professionalCredential, adminCredential);
    assert.equal(await s.db.demoOutboxMessage.count({ where: { id: reset.id } }), 1);
    s.admin = await adminSignIn(s);
    await invite(s.admin, person("next.h5", "H5 Next Supervisor"), facilityChoiceKey("SUPERVISOR", MESQUITE));
    assert.equal(await s.db.demoOutboxMessage.count({ where: { id: reset.id } }), 0, "the delivery deleted the expired reset message");
  });

  it("deletes expired messages and their codes when a message is opened directly, keeping unexpired ones", async (t) => {
    const s = await scene(t);
    const early = person("early.h5", "H5 Early Supervisor");
    const later = person("later.h5", "H5 Later Supervisor");
    await invite(s.admin, early, facilityChoiceKey("SUPERVISOR", SAGUARO));
    const earlyMessage = await openMessage(s.presenter, early.email);
    s.w.advance(12 * 60 * MINUTE);
    s.admin = await adminSignIn(s);
    await invite(s.admin, later, facilityChoiceKey("SUPERVISOR", MESQUITE));
    const laterRow = await s.db.demoOutboxMessage.findFirst({ where: { recipient: later.email } });
    // At the early invitation's expiry instant. Signing in to the console does not touch the outbox, and nothing has
    // listed the mailbox or delivered a message since the early message expired.
    const earlyRow = await s.db.demoOutboxMessage.findUnique({ where: { id: earlyMessage.id } });
    s.w.advance(+earlyRow.expiresAt - +s.w.now());
    assert.equal((await s.presenter.post("/demo-presenter/session", { key: s.web.secret })).status, 303);
    assert.equal(await s.db.demoOutboxMessage.count({ where: { manualCode: earlyMessage.code } }), 1, "the expired code is still stored before the read");
    const direct = await s.presenter.get(`/demo-presenter/mailbox/${earlyMessage.id}`);
    assert.equal(direct.status, 404);
    assert.match(text(direct.html), /Message not found/);
    assert.doesNotMatch(direct.html, new RegExp(escape(earlyMessage.code)));
    assert.equal(await s.db.demoOutboxMessage.count({ where: { manualCode: earlyMessage.code } }), 0, "opening it directly deleted the expired code");
    assert.equal(await s.db.demoOutboxMessage.count({ where: { expiresAt: { lte: s.w.now() } } }), 0);
    // The unexpired message is untouched and still opens with its working link.
    assert.deepEqual(await s.db.demoOutboxMessage.findUnique({ where: { id: laterRow.id } }), laterRow);
    const kept = await s.presenter.get(`/demo-presenter/mailbox/${laterRow.id}`);
    assert.equal(kept.status, 200);
    assert.ok(kept.html.includes(`Manual code: <code>${laterRow.manualCode}</code>`));
    assert.match(plain((await redeem(s.web.base, laterRow.manualCode, later.password)).html), /Email verified/);
  });

  it("cancels the link and stores nothing when delivery fails, and accepts fictional-demo.example recipients only", async (t) => {
    const s = await scene(t);
    const failing = person("failing.h5", "H5 Failing Supervisor");
    // Labeled test fixture: a trigger that makes every outbox insert fail, standing in for a database failure.
    await s.db.$executeRawUnsafe(`CREATE FUNCTION h5_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated outbox failure (test fixture)'; END $$`);
    await s.db.$executeRawUnsafe(`CREATE TRIGGER h5_fail_outbox BEFORE INSERT ON demo_outbox_messages FOR EACH ROW EXECUTE FUNCTION h5_fail_outbox()`);
    const failed = await invite(s.admin, failing, facilityChoiceKey("SUPERVISOR", SAGUARO));
    assert.equal(failed.status, 403);
    assert.match(plain(failed.html), /The fictional message could not be stored, so its link was cancelled\. Request a new one/);
    const cancelled = await caseFor(s, failing.email, "INVITE");
    assert.deepEqual([cancelled.status, cancelled.tokenHash], ["REVOKED", null]);
    assert.equal(await s.db.demoOutboxMessage.count(), 0);
    assert.match(plain((await s.presenter.get("/demo-presenter/mailbox")).html), /No unexpired messages/);
    await s.db.$executeRawUnsafe("DROP TRIGGER h5_fail_outbox ON demo_outbox_messages");
    await s.db.$executeRawUnsafe("DROP FUNCTION h5_fail_outbox()");
    assert.equal((await invite(s.admin, failing, facilityChoiceKey("SUPERVISOR", SAGUARO))).status, 200);
    assert.match(plain((await redeem(s.web.base, (await openMessage(s.presenter, failing.email)).code, failing.password)).html), /Email verified/);

    // The invitation page refuses an address outside the reserved domain before anything is issued.
    const cases = await s.db.professionalAccessCase.count();
    const outside = await invite(s.admin, { email: "real.person@example.com", name: "Not fictional" }, facilityChoiceKey("SUPERVISOR", SAGUARO));
    assert.equal(outside.status, 403);
    assert.match(plain(outside.html), /use a fictional organizational address/);
    assert.equal(await s.db.professionalAccessCase.count(), cases);

    // The outbox's own refusal, whatever calls it: nothing is stored for any of these.
    const outbox = createDemoOutbox({ db: s.db, logger: silent, clock: s.w.now });
    const issued = await caseFor(s, failing.email, "INVITE");
    const now = s.w.now();
    const valid = { id: issued.id, recipient: address("valid.h5"), purpose: "INVITE", token: "A".repeat(43), createdAt: now, expiresAt: new Date(+now + DAY) };
    const stored = await s.db.demoOutboxMessage.count();
    const refusals = [
      { recipient: "real.person@example.com" }, { recipient: "Valid.H5@Fictional-Demo.Example" }, { recipient: "valid@sub.fictional-demo.example" },
      { recipient: "valid@fictional-demo.example.com" }, { recipient: "valid@fictional-demo.example\n" }, { recipient: ["valid@fictional-demo.example"] },
      { purpose: "WELCOME" }, { token: "short" }, { expiresAt: now }, { createdAt: new Date(+now + 2 * DAY) }, { id: "not-a-case" },
    ];
    for (const change of refusals) {
      await assert.rejects(outbox.deliver({ ...valid, ...change }), OutboxRefusal, JSON.stringify(change));
    }
    assert.equal(await s.db.demoOutboxMessage.count(), stored);

    // The database repeats the rules for any writer.
    const insert = (row) => s.db.$executeRawUnsafe(`INSERT INTO demo_outbox_messages (id, access_case_id, recipient, purpose, link, manual_code, created_at, expires_at)
      VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`, issued.id, row.recipient, row.purpose, row.link, row.code, now.toISOString(), row.expires);
    const good = { recipient: address("db.h5"), purpose: "INVITE", code: "B".repeat(43), link: `/professional/access/redeem#${"B".repeat(43)}`, expires: new Date(+now + DAY).toISOString() };
    await assert.rejects(insert({ ...good, recipient: "real.person@example.com" }), /demo_outbox_messages_recipient_check/);
    await assert.rejects(insert({ ...good, purpose: "WELCOME" }), /demo_outbox_messages_purpose_check/);
    await assert.rejects(insert({ ...good, link: "https://elsewhere.invalid/#x" }), /demo_outbox_messages_link_check/);
    await assert.rejects(insert({ ...good, code: "C".repeat(42) + "!", link: `/professional/access/redeem#${"C".repeat(42)}!` }), /demo_outbox_messages_manual_code_check/);
    await assert.rejects(insert({ ...good, expires: now.toISOString() }), /demo_outbox_messages_lifetime_check/);
    await assert.rejects(s.db.$executeRawUnsafe("INSERT INTO demo_presenter_sessions (token_hash, created_at, expires_at) VALUES ($1, now(), now() + interval '1 minute')", "x".repeat(64)), /demo_presenter_sessions_token_hash_check/);
    assert.equal(await s.db.demoOutboxMessage.count(), stored);
    // A message is deleted with its case.
    const withCase = await caseFor(s, failing.email, "INVITE");
    await s.db.demoOutboxMessage.deleteMany({});
    await outbox.deliver({ ...valid, id: withCase.id });
    await s.db.professionalAccessCase.delete({ where: { id: withCase.id } });
    assert.equal(await s.db.demoOutboxMessage.count(), 0);
  });
});

describe("hosted presenter mailbox: access", () => {
  it("requires the presenter key: no mailbox content, cookie or session without it; constant-time key check with a Secure, HttpOnly, host-only cookie and only a keyed digest stored", async (t) => {
    const s = await scene(t);
    const supervisor = person("supervisor.h5", "H5 Supervisor");
    await invite(s.admin, supervisor, facilityChoiceKey("SUPERVISOR", SAGUARO));
    const messageId = (await s.db.demoOutboxMessage.findFirst()).id;
    const sessions = await s.db.presenterSession.count();
    const refusedPage = (response, label) => {
      assert.equal(response.status, 401, label);
      assert.equal(response.headers.get("cache-control"), "no-store", label);
      assert.deepEqual(response.setCookies, [], label);
      assert.match(response.html, /<label for="presenter-key">Presenter key<\/label>/, label);
      assert.doesNotMatch(response.html, new RegExp(escape(supervisor.email)), label);
    };
    // No cookie, and a forged cookie value.
    for (const cookie of ["", `${PRESENTER_COOKIE}=${"A".repeat(43)}`, `${PRESENTER_COOKIE}=not-a-token`]) {
      const anonymous = browser(s.web.base);
      refusedPage(await anonymous.get("/demo-presenter/mailbox", { cookie }), `mailbox with "${cookie}"`);
      refusedPage(await anonymous.get(`/demo-presenter/mailbox/${messageId}`, { cookie }), `message with "${cookie}"`);
    }
    // Wrong keys: a near miss, the DOC workstation secret, the MFA key, empty and overlong.
    const nearMiss = s.web.secret.slice(0, -1) + (s.web.secret.endsWith("A") ? "B" : "A");
    for (const key of [nearMiss, s.doc.secret, s.web.config.professionalMfaKey, "", s.web.secret.repeat(20)]) {
      const response = await browser(s.web.base).post("/demo-presenter/session", { key });
      refusedPage(response, `key of length ${key.length}`);
      assert.match(plain(response.html), /That presenter key was not accepted/);
    }
    assert.equal(await s.db.presenterSession.count(), sessions);

    // The right key: a short-lived Secure, HttpOnly, SameSite=Strict, host-only __Host- cookie; only a keyed digest stored.
    const b = browser(s.web.base);
    const accepted = await b.post("/demo-presenter/session", { key: s.web.secret });
    assert.equal(accepted.status, 303);
    assert.equal(accepted.location, "/demo-presenter/mailbox");
    const launcher = await b.get("/demo-presenter/workspaces");
    assert.equal(launcher.status, 200);
    assert.match(launcher.html, /Walk through an application/);
    assert.match(launcher.html, /professional\/access\/redeem/);
    assert.ok(!launcher.html.includes(s.web.secret));
    assert.match(launcher.html, /href="\/participant"/);
    assert.match(launcher.html, /href="\/professional"/);
    assert.doesNotMatch(launcher.html, /Manual code|demo-presenter\/mailbox\//);
    assert.equal((await browser(s.web.base).get("/demo-presenter/workspaces")).status, 401);
    const line = accepted.setCookies.find((l) => l.startsWith(`${PRESENTER_COOKIE}=`));
    const attributes = cookieAttributes(line);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", `Max-Age=${PRESENTER_SESSION_MS / 1000}`]) assert.ok(attributes.includes(flag), flag);
    assert.ok(!attributes.some((a) => /^Domain=/i.test(a)), "host-only");
    assert.ok(PRESENTER_COOKIE.startsWith("__Host-"));
    const token = b.cookie(PRESENTER_COOKIE);
    const rows = await s.db.presenterSession.findMany();
    assert.equal(rows.length, sessions + 1);
    for (const row of rows) {
      assert.notEqual(row.tokenHash, token);
      assert.notEqual(row.tokenHash, tokenDigest(token));
      assert.notEqual(row.tokenHash, createHash("sha256").update(s.web.secret).digest("hex"));
    }
    assert.equal((await b.get("/demo-presenter/mailbox")).status, 200);
    assert.equal(accepted.location.includes(s.web.secret), false);

    // The presenter cookie grants nothing else on web: no workspace, enrollment management or provider page.
    const onlyPresenter = { cookie: `${PRESENTER_COOKIE}=${token}` };
    const professional = await browser(s.web.base).get("/professional", onlyPresenter);
    assert.equal(professional.status, 200);
    assert.match(professional.html, /<h1>Professional sign-in<\/h1>/);
    const manage = await browser(s.web.base).get("/professional/access/manage", onlyPresenter);
    assert.equal(manage.status, 403);
    assert.match(plain(manage.html), /Sign in to manage enrollment and recovery/);
    const provider = await browser(s.web.base).get("/provider", onlyPresenter);
    assert.notEqual(provider.status, 200);
    // Nor on the DOC address, even when presented as a workstation grant; the console does not exist there.
    for (const cookie of [`${PRESENTER_COOKIE}=${token}`, `${WORKSTATION_COOKIE}=${token}`]) {
      for (const path of ["/professional/sign-in", `/staff/queue/${SAGUARO}`, "/professional/access/manage"]) {
        assert.equal((await browser(s.doc.base).get(path, { cookie })).status, 403, `${path} with ${cookie.split("=")[0]}`);
      }
    }
    // The DOC setup secret is separate: the presenter key does not authorize a DOC browser.
    assert.equal((await browser(s.doc.base).post("/workstation/authorize", { secret: s.web.secret })).status, 401);
  });

  it("is absent outside the hosted web address and enrollment refuses the other address's sessions", async (t) => {
    const s = await scene(t);
    // The DOC address and the standard profile have no presenter console, whatever is sent.
    for (const [method, path] of [["GET", "/demo-presenter/mailbox"], ["POST", "/demo-presenter/session"], ["GET", "/demo-presenter"]]) {
      const response = method === "GET" ? await s.station.get(path) : await s.station.post(path, { key: s.web.secret });
      assert.equal(response.status, 404, `doc ${method} ${path}`);
      assert.deepEqual(response.setCookies.filter((l) => l.startsWith(PRESENTER_COOKIE)), []);
    }
    // Even a presenter mailbox handed to the DOC address's app is not mounted there.
    const injected = await startTestServer({ config: s.doc.config, logger: silent, checkDatabase: PASSING, checkHosted: HOSTED_PASSING,
      ...s.doc.services, presenterMailbox: s.web.services.presenterMailbox });
    t.after(injected.close);
    const presenterSession = s.presenter.cookie(PRESENTER_COOKIE);
    assert.equal((await fetch(injected.baseUrl + "/demo-presenter/mailbox", { headers: { Cookie: `${PRESENTER_COOKIE}=${presenterSession}` } })).status, 404);
    assert.equal((await fetch(injected.baseUrl + "/demo-presenter/session", { method: "POST", body: new URLSearchParams({ key: s.web.secret }), redirect: "manual" })).status, 404);
    const standard = await startTestServer();
    t.after(standard.close);
    for (const path of ["/demo-presenter/mailbox", "/demo-presenter"]) assert.equal((await fetch(standard.baseUrl + path)).status, 404, `standard ${path}`);
    assert.equal((await fetch(standard.baseUrl + "/demo-presenter/session", { method: "POST", body: new URLSearchParams({ key: s.web.secret }) })).status, 404);

    // The DOC address does not serve the public request, reset or redemption pages.
    for (const path of ["/professional/access", "/professional/access/redeem"]) assert.equal((await s.station.get(path)).status, 403, path);
    for (const path of ["/professional/access/register", "/professional/access/reset", "/professional/access/redeem"]) {
      assert.equal((await s.station.post(path, { email: ADMINISTRATOR_EMAIL, csrf: "x" })).status, 403, path);
    }
    assert.equal(await s.db.demoOutboxMessage.count(), 0);

    // A supervisor's DOC session presented to the web address's enrollment pages, with a valid form token: the session
    // check refuses it and nothing is issued.
    const supervisor = await enrollSupervisor(s);
    assert.equal((await signIn(s.station, supervisor.email, supervisor.password)).location, "/professional");
    const docSession = s.station.cookie(DOC_SESSION);
    const cases = await s.db.professionalAccessCase.count();
    const replay = browser(s.web.base);
    await replay.get("/professional/access");
    const webForm = replay.cookie(WEB_FORM);
    assert.ok(webForm);
    const refused = await replay.post("/professional/access/invite", {
      csrf: actionToken("professional-access-invite", webForm), email: address("viaweb.h5"), name: "Fictional", choice: facilityChoiceKey("COIII", SAGUARO),
    }, { cookie: `${WEB_FORM}=${webForm}; ${WEB_SESSION}=${docSession}` });
    assert.equal(refused.status, 403);
    assert.match(plain(refused.html), /This action is unavailable/);
    assert.equal(await s.db.professionalAccessCase.count(), cases);

    // The administrator's web session presented at the DOC address as its staff cookie, in the authorized browser with a
    // valid form token: refused, and the session is ended (failing closed, as in H3). Nothing is issued.
    const adminSession = s.admin.cookie(WEB_SESSION);
    const adminId = ids.accounts.administrator;
    assert.ok(await s.db.professionalSession.count({ where: { accountId: adminId } }));
    const station = browser(s.doc.base);
    assert.equal((await station.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
    assert.equal((await station.get("/professional/access/manage")).status, 403, "no DOC staff session");
    const docForm = station.cookie(DOC_FORM);
    assert.ok(docForm);
    const docAdmin = await station.post("/professional/access/invite", {
      csrf: actionToken("professional-access-invite", docForm), email: address("viadoc.h5"), name: "Fictional", choice: facilityChoiceKey("SUPERVISOR", SAGUARO),
    }, { cookie: `${WORKSTATION_COOKIE}=${station.cookie(WORKSTATION_COOKIE)}; ${DOC_FORM}=${docForm}; ${DOC_SESSION}=${adminSession}` });
    assert.equal(docAdmin.status, 403);
    assert.match(plain(docAdmin.html), /This action is unavailable/);
    assert.equal(await s.db.professionalAccessCase.count(), cases);
    assert.equal(await s.db.professionalSession.count({ where: { accountId: adminId } }), 0);
  });

  it("rate-limits key attempts per network address, counting before the key is compared", async (t) => {
    const s = await scene(t);
    // The scene's own presenter sign-in used one attempt in this window. Start a fresh window.
    s.w.advance(PRESENTER_ATTEMPT_WINDOW_MS - (+s.w.now() % PRESENTER_ATTEMPT_WINDOW_MS));
    for (let attempt = 0; attempt < PRESENTER_ATTEMPT_LIMIT; attempt++) {
      assert.equal((await browser(s.web.base).post("/demo-presenter/session", { key: `wrong ${attempt}` })).status, 401);
    }
    const limited = await browser(s.web.base).post("/demo-presenter/session", { key: s.web.secret });
    assert.equal(limited.status, 429, "the right key is refused once the allowance is used");
    assert.match(plain(limited.html), /Too many attempts from this network/);
    assert.deepEqual(limited.setCookies, []);
    s.w.advance(PRESENTER_ATTEMPT_WINDOW_MS);
    assert.equal((await browser(s.web.base).post("/demo-presenter/session", { key: s.web.secret })).status, 303);
  });

  it("ends a presenter session at 30 minutes, at sign-out, and when the key is rotated", async (t) => {
    const s = await scene(t);
    const b = browser(s.web.base);
    assert.equal((await b.post("/demo-presenter/session", { key: s.web.secret })).status, 303);
    const token = b.cookie(PRESENTER_COOKIE);
    const replay = { cookie: `${PRESENTER_COOKIE}=${token}` };
    s.w.advance(PRESENTER_SESSION_MS - 1);
    assert.equal((await browser(s.web.base).get("/demo-presenter/mailbox", replay)).status, 200, "one millisecond before expiry");
    s.w.advance(1);
    const expired = await browser(s.web.base).get("/demo-presenter/mailbox", replay);
    assert.equal(expired.status, 401);
    assert.match(expired.html, /Presenter key/);
    // The next sign-in deletes expired sessions.
    const again = browser(s.web.base);
    assert.equal((await again.post("/demo-presenter/session", { key: s.web.secret })).status, 303);
    assert.equal(await s.db.presenterSession.count({ where: { expiresAt: { lte: s.w.now() } } }), 0);

    // Sign-out deletes the session; the copied cookie no longer works.
    const copied = { cookie: `${PRESENTER_COOKIE}=${again.cookie(PRESENTER_COOKIE)}` };
    const count = await s.db.presenterSession.count();
    const out = await again.post("/demo-presenter/sign-out", {});
    assert.equal(out.status, 200);
    assert.match(plain(out.html), /You've signed out of the presenter mailbox/);
    assert.ok(out.setCookies.some((l) => l.startsWith(`${PRESENTER_COOKIE}=;`)), "the cookie is cleared");
    assert.equal(await s.db.presenterSession.count(), count - 1);
    assert.equal((await browser(s.web.base).get("/demo-presenter/mailbox", copied)).status, 401);

    // A rotated key (a new web service on the same database with another key) ends every earlier session.
    const live = browser(s.web.base);
    assert.equal((await live.post("/demo-presenter/session", { key: s.web.secret })).status, 303);
    const rotated = await hostedSurface(t, s.w, "web");
    assert.notEqual(rotated.secret, s.web.secret);
    const carried = { cookie: `${PRESENTER_COOKIE}=${live.cookie(PRESENTER_COOKIE)}` };
    assert.equal((await browser(rotated.base).get("/demo-presenter/mailbox", carried)).status, 401);
    assert.equal((await browser(rotated.base).post("/demo-presenter/session", { key: s.web.secret })).status, 401, "the old key is refused");
    assert.equal((await browser(rotated.base).post("/demo-presenter/session", { key: rotated.secret })).status, 303);
  });
});

describe("hosted presenter mailbox: log privacy", () => {
  it("never logs the presenter key, its cookie, a DOC secret, a link code or a passphrase", async (t) => {
    const capture = captureLogger();
    const s = await scene(t, { logger: capture.logger });
    const wrongKey = "a wrong fictional presenter key";
    await browser(s.web.base).post("/demo-presenter/session", { key: wrongKey });
    const supervisor = await enrollSupervisor(s);
    const officer = await enrollOfficer(s, supervisor);
    await requestReset(s.web.base, supervisor.email);
    const reset = await openMessage(s.presenter, supervisor.email);
    const replacement = "fictional h5 log replacement passphrase";
    await redeem(s.web.base, reset.code, replacement);
    const codes = (await s.db.demoOutboxMessage.findMany()).map((m) => m.manualCode);
    assert.ok(codes.length >= 3);
    const secrets = {
      presenterKey: s.web.secret, wrongKey, workstationSecret: s.doc.secret, mfaKey: s.web.config.professionalMfaKey, presenterCookie: s.presenter.cookie(PRESENTER_COOKIE),
      workstationCookie: s.station.cookie(WORKSTATION_COOKIE), adminPassphrase: PASSPHRASE, supervisorPassphrase: supervisor.password,
      officerPassphrase: officer.password, replacement, ...Object.fromEntries(codes.map((code, i) => [`code${i}`, code])),
    };
    const text = capture.lines.join("");
    for (const [name, value] of Object.entries(secrets)) {
      assert.ok(value && value.length >= 12, name);
      assert.equal(text.includes(value), false, `${name} appears in the log`);
      assert.equal(text.includes(encodeURIComponent(value)), false, `${name} (URL-encoded) appears in the log`);
    }
    for (const email of [supervisor.email, officer.email]) assert.equal(text.includes(email), false, "no recipient address is logged");
    const entries = capture.entries();
    const messages = entries.map((e) => e.message);
    for (const expected of ["Simulated message stored in the presenter mailbox", "Presenter mailbox key refused", "Presenter mailbox session started"]) {
      assert.ok(messages.includes(expected), expected);
    }
    assert.ok(entries.filter((e) => e.message === "Simulated message stored in the presenter mailbox").every((e) => Object.keys(e).sort().join() === "level,message,purpose,time"));
    const paths = entries.filter((e) => e.message === "request").map((e) => e.path);
    // The request log records each path relative to its router's mount point, never a query string or fragment.
    assert.ok(paths.includes("/redeem") && paths.some((p) => /^\/mailbox\/[0-9a-f-]{36}$/.test(p)), JSON.stringify([...new Set(paths)]));
  });
});
