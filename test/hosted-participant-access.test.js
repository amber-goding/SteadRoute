import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fixtures from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { CODE_LIFETIMES, createParticipantEnrollment } from "../src/auth/participant-enrollment.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { PRESENTER_COOKIE } from "../src/hosted/presenter.js";
import { WORKSTATION_COOKIE, WORKSTATION_GRANT_MS } from "../src/hosted/workstation.js";
import { address, facilityKey, web } from "./enrollment-fixture.js";
import { plain } from "./provider-review-fixture.js";
import { captureLogger } from "./helpers.js";
import { browser, hostedSurface } from "./hosted-fixture.js";

// Deployment plan H6 (PRD section 4, AC03): the hosted DOC address's participant access console. A Saguaro COIII, signed
// in with their own password in the presenter-authorized DOC browser, verifies identity and issues single-use activation
// and reset codes; the participant redeems them on the web address through Saguaro's facility entry and chooses their own
// password. Each case uses ONE disposable fictional database (PGlite by default, a disposable PostgreSQL schema with
// STEADROUTE_TEST_ENGINE=postgresql). The fictional supervisor and COIII are enrolled through the existing local demo
// workflow on that database; the hosted DOC and web compositions then serve in-process on 127.0.0.1 exactly as
// src/server.js builds them, after the real hosted startup guard. Time is the demo's explicit fixture clock. Nothing
// connects to a hosted service and no message is sent.
const { ids } = fixtures;
const SAGUARO = ids.facilities.saguaro;
const MESQUITE = ids.facilities.mesquite;
const C = ids.accounts.participantC;
const C_DOC = "A0007733";
const A_DOC = "000417A";
const B_DOC = "0090215";
const DOC_SESSION = "__Host-steadroute-doc-professional";
const WEB_SESSION = "__Host-steadroute-professional";
const PARTICIPANT_SESSION = "__Host-steadroute-participant";
const MINUTE = 60_000;
const CODE = /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){4}$/;
const consolePath = (facility) => `/staff/participant-access/${facility}`;
const formAction = (facility) => `staff-participant-access-${facility}`;
// A page's visible text: tags removed, entities decoded, white space collapsed.
const text = (html) => plain(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const issuedCode = (html) => /<code id="issued-code">([^<]+)<\/code>/.exec(html)?.[1] ?? null;
const consoleToken = (html, facility) =>
  new RegExp(`action="${consolePath(facility)}/codes">\\s*<input type="hidden" name="csrf" value="([^"]+)"`).exec(html)?.[1] ?? null;
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";

// A Saguaro supervisor and a Saguaro COIII, enrolled and approved through the existing workflow. The COIII has never
// signed in anywhere, so every session they hold below comes from the hosted DOC address.
async function scene(t, { logger } = {}) {
  const w = await web(t);
  const supervisor = await w.onboard(w.admin.session, address("sup.h6"), facilityKey("SUPERVISOR", "saguaro"), "Fictional H6 Supervisor");
  const officer = await w.invite(supervisor.session, address("officer.h6"), facilityKey("COIII", "saguaro"), "Fictional H6 Officer");
  await w.approve(supervisor.session, officer.id);
  const doc = await hostedSurface(t, w, "doc", { logger });
  const main = await hostedSurface(t, w, "web", { logger });
  const officerId = (await w.db.account.findUnique({ where: { organizationalEmail: officer.email } })).id;
  const assignment = await w.db.accessAssignment.findFirst({ where: { accountId: officerId, facilityId: SAGUARO, permissionGroup: "COIII" } });
  return { w, db: w.db, supervisor, officer, officerId, assignment, doc, main };
}

async function signIn(b, email, password) {
  const page = await b.get("/professional/sign-in");
  return b.post("/professional/sign-in", { csrf: csrfOf(page.html), email, password });
}
// The dedicated DOC browser, just authorized by the presenter (replacing any earlier grant), with the person signed in.
async function station(s, person, b = browser(s.doc.base)) {
  assert.equal((await b.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
  const result = await signIn(b, person.email, person.password);
  assert.equal(result.status, 303, result.html);
  return b;
}
async function openConsole(b, facility = SAGUARO) {
  const page = await b.get(consolePath(facility));
  assert.equal(page.status, 200, text(page.html).slice(0, 300));
  const csrf = consoleToken(page.html, facility);
  assert.ok(csrf, "the console offers its form");
  return { page, csrf };
}
const submit = (b, csrf, fields, facility = SAGUARO) => b.post(`${consolePath(facility)}/codes`, { csrf, ...fields });
async function issue(b, docNumber, purpose) {
  const { csrf } = await openConsole(b);
  const result = await submit(b, csrf, { docNumber, purpose, identityVerified: "yes" });
  assert.equal(result.status, 200, text(result.html).slice(0, 400));
  const code = issuedCode(result.html);
  assert.match(code ?? "", CODE);
  return { code, html: result.html };
}
// The participant's pages on the web address, at a facility entry (Saguaro unless named).
async function redeem(p, segment, { docNumber = C_DOC, code, password, confirmation = password, facility = SAGUARO }) {
  const page = await p.get(`/participant/${segment}/${facility}`);
  assert.equal(page.status, 200);
  return p.post(`/participant/${segment}/${facility}`, { csrf: csrfOf(page.html), docNumber, code, password, confirmation });
}
async function participantSignIn(p, password, docNumber = C_DOC) {
  const page = await p.get(`/participant/sign-in/${SAGUARO}`);
  return p.post(`/participant/sign-in/${SAGUARO}`, { csrf: csrfOf(page.html), docNumber, password });
}
const codes = (s) => s.db.participantAccessCode.findMany({ orderBy: [{ issuedAt: "asc" }, { id: "asc" }] });
const participant = (s, id) => s.db.account.findUnique({ where: { id }, include: { participantCredential: { include: { sessions: true } }, participantCodes: true, participantProfile: true } });
// Participants A and B with everything activation, reset or sign-in could change.
const others = async (s) => JSON.stringify([await participant(s, ids.accounts.participantA), await participant(s, ids.accounts.participantB)]);
// Labeled test fixture: a second, Mesquite COIII assignment on the officer's account. Enrollment issues roles only to new
// accounts, so no ordinary workflow adds one.
const addMesquiteAssignment = (s) => s.db.accessAssignment.create({ data: { accountId: s.officerId, permissionGroup: "COIII", scopeType: "FACILITY",
  facilityId: MESQUITE, status: "ACTIVE", grantedAt: s.w.now(), grantSource: "ACCOUNT", grantedById: ids.accounts.administrator,
  verificationReference: "Labeled H6 test fixture: a second facility assignment" } });

describe("hosted participant access console (H6)", () => {
  it("walks pending Participant C through activation at the DOC console, sign-in on the web address, then a reset that ends the old password and session", async (t) => {
    const capture = captureLogger();
    const s = await scene(t, { logger: capture.logger });
    const before = await others(s);
    const pending = await participant(s, C);
    assert.deepEqual([pending.status, pending.activatedAt, pending.participantCredential, pending.participantCodes], ["PENDING", null, null, []]);

    // The queue links the console; the console names the facility and the signed-in COIII, and shows no code yet.
    const b = await station(s, s.officer);
    const queue = await b.get(`/staff/queue/${SAGUARO}`);
    assert.equal(queue.status, 200);
    assert.match(queue.html, new RegExp(`<a class="action-link" href="${consolePath(SAGUARO)}">Participant account activation and password reset</a>`));
    const { page } = await openConsole(b);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(text(page.html), /Participant account access Saguaro[^·]*· Signed in as Fictional H6 Officer/);
    assert.match(text(page.html), /Never ask for or record a tablet PIN/);
    assert.match(page.html, /<input class="checkbox" type="checkbox" id="identity-verified" name="identityVerified" value="yes">/);
    assert.equal(issuedCode(page.html), null);
    assert.doesNotMatch(page.html, /Mesquite/);

    // Activation: shown once, stored only as a digest, recorded against the COIII's Saguaro assignment, 24 hours.
    const activation = await issue(b, C_DOC, "ACTIVATION");
    assert.match(text(activation.html), /Activation code issued For DOC number A0007733 at Saguaro/);
    assert.match(activation.html, new RegExp(`<code>/participant/activate/${SAGUARO}</code>`));
    let rows = await codes(s);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].accountId, rows[0].facilityId, rows[0].assignmentId, rows[0].purpose, rows[0].attempts, rows[0].endedAt],
      [C, SAGUARO, s.assignment.id, "ACTIVATION", 0, null]);
    assert.equal(+rows[0].issuedAt, +s.w.now());
    assert.equal(+rows[0].expiresAt - +rows[0].issuedAt, CODE_LIFETIMES.ACTIVATION);
    for (const form of [activation.code, activation.code.replaceAll("-", "")]) assert.equal(JSON.stringify(rows).includes(form), false, "only a digest is stored");
    const reread = await b.get(consolePath(SAGUARO));
    assert.equal(issuedCode(reread.html), null, "the code is not shown again");
    assert.equal(reread.html.includes(activation.code), false);

    // On the web address C uses Saguaro's facility entry, enters the code and chooses their own password.
    const p = browser(s.main.base);
    const entry = await p.get(`/participant/sign-in/${SAGUARO}`);
    assert.match(entry.html, new RegExp(`href="/participant/activate/${SAGUARO}">Activate with a staff code`));
    const first = "fictional copper meadow lantern";
    const activated = await redeem(p, "activate", { code: activation.code, password: first });
    assert.equal(activated.status, 200);
    assert.match(text(activated.html), /Participant account activated/);
    const active = await participant(s, C);
    assert.equal(active.status, "ACTIVE");
    assert.equal(+active.activatedAt, +s.w.now());
    assert.ok(active.participantCredential);
    assert.deepEqual([(await codes(s))[0].endReason], ["USED"]);
    assert.equal((await redeem(browser(s.main.base), "activate", { code: activation.code, password: "fictional second meadow" })).status, 400, "single use");

    // C signs in on the web address.
    const signedIn = await participantSignIn(p, first);
    assert.equal(signedIn.status, 303);
    assert.equal(signedIn.location, "/participant");
    assert.equal((await p.get("/participant")).status, 200);
    const oldSession = p.cookie(PARTICIPANT_SESSION);
    assert.ok(oldSession);
    assert.equal(await s.db.participantSession.count({ where: { accountId: C } }), 1);

    // Reset: 15 minutes, the same assignment recorded, redeemed at the facility entry in another browser.
    s.w.advance(MINUTE);
    const reset = await issue(b, C_DOC, "RESET");
    assert.match(text(reset.html), /Password reset code issued For DOC number A0007733/);
    assert.match(reset.html, new RegExp(`<code>/participant/reset/${SAGUARO}</code>`));
    rows = await codes(s);
    assert.equal(rows.length, 2);
    assert.deepEqual([rows[1].purpose, rows[1].assignmentId, rows[1].endedAt], ["RESET", s.assignment.id, null]);
    assert.equal(+rows[1].expiresAt - +rows[1].issuedAt, CODE_LIFETIMES.RESET);
    const kiosk = browser(s.main.base);
    const second = "fictional harbor willow signal";
    const done = await redeem(kiosk, "reset", { code: reset.code, password: second });
    assert.equal(done.status, 200);
    assert.match(text(done.html), /Password reset Your previous sessions have ended/);
    assert.equal(await s.db.participantSession.count({ where: { accountId: C } }), 0);

    // The earlier session and password stop working; only the new password signs in.
    const ended = await p.get("/participant", { cookie: `${PARTICIPANT_SESSION}=${oldSession}` });
    assert.equal(ended.status, 401);
    assert.match(text(ended.html), /Your session ended/);
    assert.equal((await participantSignIn(browser(s.main.base), first)).status, 401);
    const fresh = browser(s.main.base);
    assert.equal((await participantSignIn(fresh, second)).status, 303);
    assert.equal((await fresh.get("/participant")).status, 200);
    assert.equal((await redeem(browser(s.main.base), "reset", { code: reset.code, password: "fictional third harbor" })).status, 400, "single use");
    assert.equal(await others(s), before, "Participants A and B are unchanged");

    // No code, DOC number or password reached a log line; the console logs only the code type.
    const logs = capture.lines.join("\n");
    for (const secret of [activation.code, activation.code.replaceAll("-", ""), reset.code, reset.code.replaceAll("-", ""), C_DOC, first, second, encodeURIComponent(first), oldSession]) {
      assert.equal(logs.includes(secret), false, secret);
    }
    const events = capture.entries().filter((e) => e.message.startsWith("participant access code"));
    assert.deepEqual(events.map((e) => [e.message, e.purpose]), [["participant access code issued", "ACTIVATION"], ["participant access code issued", "RESET"]]);
    for (const event of events) assert.deepEqual(Object.keys(event).sort(), ["level", "message", "purpose", "time"]);
    assert.ok(capture.entries().some((e) => e.path?.endsWith("/codes") && e.method === "POST"), "the console's posts are logged by path only");
  });

  it("refuses another facility, a supervisor without a COIII assignment, the web address, presenter-only access, a browser without the grant and a missing identity confirmation, issuing nothing", async (t) => {
    const s = await scene(t);
    const before = await others(s);
    const pendingC = async () => JSON.stringify(await participant(s, C));
    const cBefore = await pendingC();
    const b = await station(s, s.officer);
    const session = b.cookie(DOC_SESSION);
    const { csrf } = await openConsole(b);

    // Identity verification, a code type and a DOC number are required: 400, the field named, no code.
    for (const [fields, message] of [
      [{ docNumber: C_DOC, purpose: "ACTIVATION" }, /Confirm that you verified the participant's identity using the facility process/],
      [{ docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: "no" }, /Confirm that you verified the participant's identity/],
      [{ docNumber: C_DOC, identityVerified: "yes" }, /Choose a code type/],
      [{ docNumber: C_DOC, purpose: "ADMINISTRATOR", identityVerified: "yes" }, /Choose a code type/],
      [{ docNumber: "", purpose: "ACTIVATION", identityVerified: "yes" }, /Enter the participant's DOC number/],
    ]) {
      const refused = await submit(b, csrf, fields);
      assert.equal(refused.status, 400, JSON.stringify(fields));
      assert.match(text(refused.html), message);
      assert.match(text(refused.html), /No code was issued/);
      assert.equal(issuedCode(refused.html), null);
      // The typed DOC number stays on the page to correct; the identity confirmation is never kept.
      if (fields.docNumber) assert.match(refused.html, new RegExp(`id="participant-doc"[^>]*value="${fields.docNumber}"`));
      assert.doesNotMatch(refused.html, /id="identity-verified"[^>]*checked/);
    }
    // A forged, empty or other-facility form token.
    for (const token of ["forged", "", actionToken(formAction(MESQUITE), session)]) {
      const refused = await submit(b, token, { docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: "yes" });
      assert.equal(refused.status, 403);
      assert.equal(issuedCode(refused.html), null);
    }
    // Code types that do not fit the participant at this facility: A is active at Saguaro without a password, B is at
    // Mesquite, C has no password to reset, and an unknown number. One answer for all of them.
    for (const [docNumber, purpose] of [[A_DOC, "ACTIVATION"], [A_DOC, "RESET"], [B_DOC, "ACTIVATION"], [B_DOC, "RESET"], [C_DOC, "RESET"], ["Z9999999", "ACTIVATION"]]) {
      const refused = await submit(b, csrf, { docNumber, purpose, identityVerified: "yes" });
      assert.equal(refused.status, 400, docNumber + " " + purpose);
      assert.match(text(refused.html), /No code was issued This code type isn't available for that participant at this facility\./);
      assert.equal(issuedCode(refused.html), null);
    }
    // Another facility's console, read or posted with a valid token for it from this session; a malformed facility.
    assert.equal((await b.get(consolePath(MESQUITE))).status, 403);
    const other = await submit(b, actionToken(formAction(MESQUITE), session), { docNumber: B_DOC, purpose: "ACTIVATION", identityVerified: "yes" }, MESQUITE);
    assert.equal(other.status, 403);
    assert.match(text(other.html), /This workspace isn't available/);
    assert.equal((await b.get("/staff/participant-access/not-a-facility")).status, 403);

    // A supervisor without a COIII assignment, signed in at the authorized DOC browser: no queue, no console, no code.
    const sup = await station(s, s.supervisor);
    const supSession = sup.cookie(DOC_SESSION);
    assert.equal((await sup.get(`/staff/coverage/${SAGUARO}`)).status, 200, "the supervisor's session is live");
    assert.equal((await sup.get(`/staff/queue/${SAGUARO}`)).status, 403);
    assert.equal((await sup.get(consolePath(SAGUARO))).status, 403);
    const supPost = await submit(sup, actionToken(formAction(SAGUARO), supSession), { docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: "yes" });
    assert.equal(supPost.status, 403);
    assert.match(text(supPost.html), /This workspace isn't available/);

    // Service level, on the DOC composition: the issuing staff member comes only from a verified DOC session started under
    // the current grant, and a caller cannot name one.
    const enrollment = s.doc.services.participantEnrollment;
    const saguaro = await s.doc.services.participantAuth.findFacility(SAGUARO);
    const request = { facility: saguaro, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: true };
    const local = await s.w.login(s.officer.email, s.officer.password);
    for (const [label, extra] of [
      ["the supervisor's DOC session", { staffSession: supSession }],
      ["a caller-named COIII", { staffId: s.officerId }],
      ["a named COIII beside a session", { staffId: s.officerId, staffSession: supSession }],
      ["the COIII's local session, not started under the grant", { staffSession: local.session }],
      ["the COIII's DOC session, ended when the grant was replaced", { staffSession: session }],
      ["not a session", { staffSession: "not-a-session" }],
    ]) assert.equal((await enrollment.issue({ ...request, ...extra })).status, "refused", label);

    // The web address serves no facility staff route, with the COIII's DOC cookies replayed, the presenter's cookie or
    // nothing. The presenter's console grants nothing at either address.
    const officer = await station(s, s.officer);
    const docSession = officer.cookie(DOC_SESSION);
    const token = actionToken(formAction(SAGUARO), docSession);
    const presenter = browser(s.main.base);
    assert.equal((await presenter.post("/demo-presenter/session", { key: s.main.secret })).status, 303);
    const presenterCookie = `${PRESENTER_COOKIE}=${presenter.cookie(PRESENTER_COOKIE)}`;
    const replayed = `${WORKSTATION_COOKIE}=${officer.cookie(WORKSTATION_COOKIE)}; ${DOC_SESSION}=${docSession}; ${WEB_SESSION}=${docSession}`;
    const body = { csrf: token, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: "yes" };
    const main = browser(s.main.base);
    for (const cookie of [replayed, presenterCookie, ""]) {
      for (const path of [consolePath(SAGUARO), "/staff", "/demo-staff"]) assert.equal((await main.get(path, { cookie })).status, 403, path);
      for (const path of [`${consolePath(SAGUARO)}/codes`, "/demo-staff/access-codes"]) assert.equal((await main.post(path, body, { cookie })).status, 403, path);
    }
    // The DOC address without this browser's grant: a fresh browser, the presenter's cookie, or the session cookie alone.
    const fresh = browser(s.doc.base);
    for (const cookie of ["", presenterCookie, `${DOC_SESSION}=${docSession}`]) {
      assert.equal((await fresh.get(consolePath(SAGUARO), { cookie })).status, 403);
      const refused = await fresh.post(`${consolePath(SAGUARO)}/codes`, body, { cookie });
      assert.equal(refused.status, 403);
      assert.match(text(refused.html), /DOC workstation required/);
    }
    // Participant pages, redemption included, are not served at the DOC address.
    for (const segment of ["activate", "reset", "sign-in"]) assert.equal((await officer.get(`/participant/${segment}/${SAGUARO}`)).status, 403, segment);
    // The grant without a session: after sign-out the page asks for sign-in and the old form gets "session ended".
    assert.equal((await officer.post("/professional/sign-out", { csrf: actionToken("professional-sign-out", docSession) })).status, 303);
    const signedOut = await officer.get(consolePath(SAGUARO), { cookie: `${WORKSTATION_COOKIE}=${officer.cookie(WORKSTATION_COOKIE)}; ${DOC_SESSION}=${docSession}` });
    assert.equal(signedOut.status, 303);
    assert.equal(signedOut.location, "/professional");
    const late = await officer.post(`${consolePath(SAGUARO)}/codes`, body, { cookie: `${WORKSTATION_COOKIE}=${officer.cookie(WORKSTATION_COOKIE)}; ${DOC_SESSION}=${docSession}` });
    assert.equal(late.status, 401);
    assert.match(text(late.html), /Your session ended/);

    assert.equal(await s.db.participantAccessCode.count(), 0, "no refused request issued a code");
    assert.equal(await pendingC(), cBefore, "Participant C is still pending, with no password or code");
    assert.equal(await others(s), before, "Participants A and B are unchanged");
  });

  it("issues nothing from a form opened before the COIII's Saguaro assignment is suspended; the session continues only for the facility still held, and ends with the last one", async (t) => {
    const s = await scene(t);
    const mesquite = await addMesquiteAssignment(s);
    const b = await station(s, s.officer);
    const session = b.cookie(DOC_SESSION);
    const saguaroForm = await openConsole(b);
    const mesquiteForm = await openConsole(b, MESQUITE);

    // The Saguaro supervisor suspends the COIII's Saguaro assignment through the existing coverage workflow (the local
    // approved-workstation services on the same database) while both forms are open.
    const supervisor = await s.w.login(s.supervisor.email, s.supervisor.password);
    await s.w.staff.change({ token: supervisor.session, scope: { facilityId: SAGUARO }, assignmentId: s.assignment.id, action: "suspend", reason: "Fictional H6 suspension while a form is open" });
    const stale = await submit(b, saguaroForm.csrf, { docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: "yes" });
    assert.equal(stale.status, 403);
    assert.match(text(stale.html), /This workspace isn't available/);
    assert.equal(issuedCode(stale.html), null);
    assert.equal(await s.db.participantAccessCode.count(), 0);
    assert.equal((await b.get(consolePath(SAGUARO))).status, 403);
    assert.equal((await b.get(`/staff/queue/${SAGUARO}`)).status, 403);
    assert.equal((await b.get(consolePath(MESQUITE))).status, 200, "the session continues for Mesquite");

    // Issuing re-checks the assignment inside the transaction that would write the code: given the live session
    // directly, it refuses Saguaro.
    const saguaro = await s.doc.services.participantAuth.findFacility(SAGUARO);
    const refused = await s.doc.services.participantEnrollment.issue({ staffSession: session, facility: saguaro, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: true });
    assert.equal(refused.status, "refused");

    // Labeled change: the Mesquite assignment ends too. The open Mesquite form now meets an ended session, which is deleted.
    await s.db.accessAssignment.update({ where: { id: mesquite.id }, data: { effectiveUntil: s.w.now() } });
    const ended = await submit(b, mesquiteForm.csrf, { docNumber: B_DOC, purpose: "RESET", identityVerified: "yes" }, MESQUITE);
    assert.equal(ended.status, 401);
    assert.match(text(ended.html), /Your session ended/);
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(session) } }), 0);
    assert.equal(await s.db.participantAccessCode.count(), 0);
    assert.equal((await participant(s, C)).status, "PENDING");
  });

  it("issues nothing from a form opened before the workstation is revoked or its grant expires, and the old session does not return when the browser is authorized again", async (t) => {
    const s = await scene(t);
    const saguaro = await s.doc.services.participantAuth.findFacility(SAGUARO);
    const body = { docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: "yes" };
    const b = await station(s, s.officer);
    const session = b.cookie(DOC_SESSION);
    const { csrf } = await openConsole(b);

    // The presenter revokes from another device while the form is open.
    const presenter = browser(s.doc.base);
    assert.equal((await presenter.post("/workstation/revoke", { secret: s.doc.secret })).status, 200);
    const stale = await submit(b, csrf, body);
    assert.equal(stale.status, 403);
    assert.match(text(stale.html), /DOC workstation required/);
    assert.equal(await s.db.professionalSession.count({ where: { tokenHash: tokenDigest(session) } }), 0, "the session ended with its grant");
    assert.equal((await s.doc.services.participantEnrollment.issue({ staffSession: session, facility: saguaro, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: true })).status, "refused");

    // Authorized again, the browser still holds the old session cookie: the page asks for sign-in and the form is refused.
    assert.equal((await b.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
    const page = await b.get(consolePath(SAGUARO));
    assert.equal(page.status, 303);
    assert.equal(page.location, "/professional");
    assert.equal((await submit(b, csrf, body)).status, 401);

    // A grant that expires while a form is open: the COIII signs in near the end of a two-hour grant.
    const late = browser(s.doc.base);
    assert.equal((await late.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
    s.w.advance(WORKSTATION_GRANT_MS - 5 * MINUTE);
    assert.equal((await signIn(late, s.officer.email, s.officer.password)).status, 303);
    const lateSession = late.cookie(DOC_SESSION);
    const lateForm = await openConsole(late);
    s.w.advance(5 * MINUTE);
    const expired = await submit(late, lateForm.csrf, body);
    assert.equal(expired.status, 403);
    assert.match(text(expired.html), /DOC workstation required/);
    assert.equal((await s.doc.services.participantEnrollment.issue({ staffSession: lateSession, facility: saguaro, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: true })).status, "refused");

    assert.equal(await s.db.participantAccessCode.count(), 0);
    assert.equal((await participant(s, C)).status, "PENDING");
  });

  it("re-checks the session and the facility assignment inside the issuing transaction, after every earlier check has passed", async (t) => {
    const s = await scene(t);
    await addMesquiteAssignment(s);
    const saguaro = await s.doc.services.participantAuth.findFacility(SAGUARO);
    const store = s.doc.services.participantStore;
    // Labeled test interposer: the real DOC store, with a change applied after the first checks and before the transaction
    // that would write the code. It stands in for a change landing between those two moments.
    const between = (change) => createParticipantEnrollment({ ...store, async withEnrollmentAccount(...args) {
      await change();
      return store.withEnrollmentAccount(...args);
    } }, { clock: () => s.w.now(), requireStaffSession: true });
    const request = (staffSession) => ({ staffSession, facility: saguaro, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: true });

    // The Saguaro assignment is suspended in between. The session still verifies (Mesquite remains), so only the
    // assignment re-check refuses.
    let b = await station(s, s.officer);
    const supervisor = await s.w.login(s.supervisor.email, s.supervisor.password);
    const suspend = () => s.w.staff.change({ token: supervisor.session, scope: { facilityId: SAGUARO }, assignmentId: s.assignment.id, action: "suspend", reason: "Fictional H6 suspension between checks" });
    assert.equal((await between(suspend).issue(request(b.cookie(DOC_SESSION)))).status, "refused");
    assert.equal(await s.db.participantAccessCode.count(), 0);
    assert.equal((await b.get(consolePath(MESQUITE))).status, 200, "the session was live throughout");
    const restore = await s.w.login(s.supervisor.email, s.supervisor.password);
    await s.w.staff.change({ token: restore.session, scope: { facilityId: SAGUARO }, assignmentId: s.assignment.id, action: "restore", reason: "Fictional H6 restoration", authorityConfirmed: true });

    // The workstation is revoked in between: the session ends with its grant, and the assignment is still current.
    b = await station(s, s.officer);
    const revoke = async () => assert.equal((await browser(s.doc.base).post("/workstation/revoke", { secret: s.doc.secret })).status, 200);
    assert.equal((await between(revoke).issue(request(b.cookie(DOC_SESSION)))).status, "refused");
    assert.equal(await s.db.participantAccessCode.count(), 0);

    // Control: nothing changes in between, and the same path issues a code recorded against the Saguaro assignment.
    b = await station(s, s.officer);
    const issued = await between(async () => {}).issue(request(b.cookie(DOC_SESSION)));
    assert.equal(issued.status, "ok");
    assert.deepEqual((await codes(s)).map((r) => [r.accountId, r.assignmentId, r.purpose]), [[C, s.assignment.id, "ACTIVATION"]]);
  });

  // Each scenario signs the COIII in at the authorized DOC browser so that one piece of their authority ends exactly ten
  // minutes after `start`, with everything else still current then. Returns the DOC session.
  const endingAuthority = [
    ["the facility COIII assignment", async (s) => {
      // The labeled Mesquite assignment keeps the session itself valid, so only the Saguaro assignment's end refuses.
      await addMesquiteAssignment(s);
      const b = await station(s, s.officer);
      // Labeled change: the Saguaro assignment's effective end, ten minutes from now.
      await s.db.accessAssignment.update({ where: { id: s.assignment.id }, data: { effectiveUntil: new Date(+s.w.now() + 10 * MINUTE) } });
      return b.cookie(DOC_SESSION);
    }],
    ["the workstation grant", async (s) => {
      // The presenter authorized the browser almost two hours ago; the COIII signs in ten minutes before it ends.
      const b = browser(s.doc.base);
      assert.equal((await b.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
      s.w.advance(WORKSTATION_GRANT_MS - 10 * MINUTE);
      assert.equal((await signIn(b, s.officer.email, s.officer.password)).status, 303);
      return b.cookie(DOC_SESSION);
    }],
    ["the session's 15-minute idle limit", async (s) => {
      const b = await station(s, s.officer);
      s.w.advance(5 * MINUTE); // no activity since sign-in
      return b.cookie(DOC_SESSION);
    }],
  ];
  for (const [kind, prepare] of endingAuthority) {
    it(`judges authority at a time read after the staff locks: when ${kind} runs out while issuing waits for them, nothing is issued and the previous code stays usable`, async (t) => {
      const s = await scene(t);
      const saguaro = await s.doc.services.participantAuth.findFacility(SAGUARO);
      const store = s.doc.services.participantStore;
      // Labeled test interposer: the real DOC store, with the fixture clock moved forward the moment the staff member's
      // session and assignment locks are held. It stands in for time spent waiting for those locks.
      const waiting = (ms) => createParticipantEnrollment({ ...store,
        withEnrollmentAccount: (agency, doc, work) => store.withEnrollmentAccount(agency, doc, (account, records) => work(account, { ...records,
          async lockStaff(...args) {
            await records.lockStaff(...args);
            s.w.advance(ms);
          } })) }, { clock: () => s.w.now(), requireStaffSession: true });
      const session = await prepare(s);
      const start = +s.w.now();
      const request = { staffSession: session, facility: saguaro, docNumber: C_DOC, purpose: "ACTIVATION", identityVerified: true };

      // Control: a one-minute wait, with authority still current at the decision time. The code is issued, and expires,
      // from that decision time rather than from when the request began.
      const control = await waiting(MINUTE).issue(request);
      assert.equal(control.status, "ok");
      let rows = await codes(s);
      assert.equal(rows.length, 1);
      assert.deepEqual([+rows[0].issuedAt, +rows[0].expiresAt, +control.expiresAt],
        [start + MINUTE, start + MINUTE + CODE_LIFETIMES.ACTIVATION, start + MINUTE + CODE_LIFETIMES.ACTIVATION]);

      // A replacement begins while authority is still current (every check before the locks passes), and the locks are
      // held only at the instant it ends.
      const refused = await waiting(9 * MINUTE).issue(request);
      assert.equal(refused.status, "refused");
      rows = await codes(s);
      assert.equal(rows.length, 1, "no new code was stored");
      assert.deepEqual([rows[0].endedAt, rows[0].endReason, rows[0].attempts], [null, null, 0], "the previous code was not replaced");

      // The previous code still works at Saguaro's web entry.
      const done = await redeem(browser(s.main.base), "activate", { code: control.code, password: "fictional quiet orchard ladder" });
      assert.equal(done.status, 200);
      assert.equal((await participant(s, C)).status, "ACTIVE");
      assert.deepEqual((await codes(s)).map((r) => r.endReason), ["USED"]);
    });
  }

  it("keeps the code rules through the hosted path: replacement, another facility's entry, the 24-hour and 15-minute expiry, and five wrong attempts", async (t) => {
    const s = await scene(t);
    let b = await station(s, s.officer);
    const replaced = (await issue(b, C_DOC, "ACTIVATION")).code;
    const current = (await issue(b, C_DOC, "ACTIVATION")).code;
    let rows = await codes(s);
    assert.deepEqual(rows.map((r) => r.endReason), ["REPLACED", null]);
    const p = browser(s.main.base);
    const password = "fictional amber river compass";
    assert.equal((await redeem(p, "activate", { code: replaced, password })).status, 400, "a replaced code");
    assert.equal((await redeem(p, "activate", { code: current, password, facility: MESQUITE })).status, 400, "Mesquite's entry");
    s.w.advance(CODE_LIFETIMES.ACTIVATION);
    assert.equal((await redeem(p, "activate", { code: current, password })).status, 400, "24 hours later");
    assert.equal((await participant(s, C)).status, "PENDING");

    // Five wrong codes end the code, not the account; a new code then works.
    b = await station(s, s.officer);
    const guessed = (await issue(b, C_DOC, "ACTIVATION")).code;
    for (let i = 0; i < 5; i++) assert.equal((await redeem(p, "activate", { code: "WRNG-WRNG-WRNG-WRNG-WRNG", password })).status, 400);
    rows = await codes(s);
    assert.deepEqual([rows.at(-1).attempts, rows.at(-1).endReason], [5, "ATTEMPTS"]);
    assert.equal((await redeem(p, "activate", { code: guessed, password })).status, 400);
    const working = (await issue(b, C_DOC, "ACTIVATION")).code;
    assert.equal((await redeem(p, "activate", { code: working, password })).status, 200);

    // A reset code expires at 15 minutes and changes nothing.
    const reset = (await issue(b, C_DOC, "RESET")).code;
    s.w.advance(CODE_LIFETIMES.RESET);
    assert.equal((await redeem(p, "reset", { code: reset, password: "fictional late reset phrase" })).status, 400);
    assert.equal((await participantSignIn(browser(s.main.base), password)).status, 303, "the chosen password still works");
  });
});
