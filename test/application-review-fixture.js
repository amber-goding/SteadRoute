// A fictional world for the DOC application review tests (PRD sections 3, 6, 11 to 13; wireframes 11 and 12). It builds on
// the application scene (test/application-drafts-fixture.js: ONE disposable database, Canyon Path's first form published
// by a reviewer who didn't write it, the hosted web address for participants) and adds a Saguaro supervisor, a Saguaro
// COIII, the hosted DOC address and the helpers that take a participant's application from a draft to a COIII's
// submission into DOC review through the real routes.
//
// LABELED TEST FIXTURES: participant passwords; facility, program and capability settings written directly (their
// management screens are tested elsewhere or not built); the independence policy and a participant's current facility
// written directly (their workflows are not built); the explicit fixture clock. Application review authority is granted
// through the real supervisor coverage page. Nothing connects to a hosted service and nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fixtures from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { PLANNING_FIELDS } from "../src/participant/planning-fields.js";
import { WORKSTATION_COOKIE } from "../src/hosted/workstation.js";
import { address, facilityKey } from "./enrollment-fixture.js";
import { plain } from "./provider-review-fixture.js";
import { A, B, CANYON, PARTICIPANT_SESSION, applicationScene, draftPath, fieldIn, participantAt, save, startDraft, text } from "./application-drafts-fixture.js";
import { browser, hostedSurface } from "./hosted-fixture.js";

export { A, B, CANYON, PARTICIPANT_SESSION, draftPath, fieldIn, participantAt, text };
const { ids } = fixtures;
export const SAGUARO = ids.facilities.saguaro;
export const MESQUITE = ids.facilities.mesquite;
export const DOC_SESSION = "__Host-steadroute-doc-professional";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
// Distinctive fictional text, searched for wherever it must not appear.
export const MARKER = `fictional-application-review-${randomBytes(6).toString("hex")}`;
export const CITY = `Kingman ${MARKER}`;
export const WINDOW = "Within a month";
export const REASON = "Fictional reason: please name your planned employer in the city answer so the program can check the work schedule.";
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";
export const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const infoPath = (id) => `${draftPath(id)}/information`;
export const reviewPath = (id) => `${draftPath(id)}/review`;
export const changesPath = (id) => `${draftPath(id)}/changes`;
export const correctPath = (id) => `${draftPath(id)}/correct`;

// ---- The world: the application scene plus a Saguaro supervisor and COIII, and the hosted DOC address.
export async function scene(t, { logger } = {}) {
  const s = await applicationScene(t, { logger });
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.appreview"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Application Review Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.appreview"), facilityKey("COIII", "saguaro"), "Fictional Application Review Officer");
  await s.w.approve(supervisor.session, officer.id);
  s.doc = await hostedSurface(t, s.w, "doc", { logger });
  s.supervisor = supervisor;
  s.officer = officer;
  s.accountOf = async (person) => (await s.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
  s.officerId = await s.accountOf(officer);
  s.supervisorId = await s.accountOf(supervisor);
  return s;
}
// Another Saguaro COIII (no reassignment of anything).
export async function colleague(s, name = "colleague") {
  const person = await s.w.invite(s.supervisor.session, address(`${name}.appreview`), facilityKey("COIII", "saguaro"), `Fictional ${name} Reviewer`);
  await s.w.approve(s.supervisor.session, person.id);
  return { ...person, accountId: await s.accountOf(person) };
}
export async function mesquiteTeam(s) {
  const supervisor = await s.w.onboard(s.w.admin.session, address("sup.mesquite.appreview"), facilityKey("SUPERVISOR", "mesquite"), "Fictional Mesquite Application Supervisor");
  const officer = await s.w.invite(supervisor.session, address("officer.mesquite.appreview"), facilityKey("COIII", "mesquite"), "Fictional Mesquite Application Officer");
  await s.w.approve(supervisor.session, officer.id);
  return { supervisor, officer, officerId: await s.accountOf(officer) };
}
export const coiiiAssignment = async (s, accountId, facilityId = SAGUARO) =>
  (await s.db.accessAssignment.findFirst({ where: { accountId, facilityId, permissionGroup: "COIII" } })).id;

// ---- Staff browsers (hosted DOC address, presenter-authorized workstation). Authorizing a browser cancels any earlier
// browser's grant, so every staff browser in a case shares one presenter-authorized grant, as people taking turns at one
// authorized workstation would. A new grant is made only when the last is over an hour old.
export async function station(s, person) {
  const b = browser(s.doc.base);
  if (!s.grant || +s.w.now() - s.grant.at > HOUR) {
    const holder = browser(s.doc.base);
    assert.equal((await holder.post("/workstation/authorize", { secret: s.doc.secret })).status, 303);
    s.grant = { at: +s.w.now(), cookie: holder.cookie(WORKSTATION_COOKIE) };
  }
  b.jar.set(WORKSTATION_COOKIE, s.grant.cookie);
  const page = await b.get("/professional/sign-in");
  const result = await b.post("/professional/sign-in", { csrf: csrfOf(page.html), email: person.email, password: person.password });
  assert.equal(result.status, 303, result.html);
  return b;
}

// ---- Supervisor actions on the coverage page.
export async function coverageAction(s, action, assignmentId, reason = "Fictional: authorized facility application reviewer.", supervisor = s.supervisor, facility = SAGUARO) {
  const b = await station(s, supervisor);
  return b.post(`/staff/coverage/${facility}/assignments/${assignmentId}/${action}`, { csrf: actionToken(`staff-${action}-${assignmentId}`, b.cookie(DOC_SESSION)), reason });
}
export async function authorizeApplicationReview(s, accountId, options = {}) {
  const result = await coverageAction(s, "authorize-application-review", await coiiiAssignment(s, accountId, options.facility ?? SAGUARO), undefined, options.supervisor, options.facility);
  assert.equal(result.status, 200, text(result.html).slice(0, 300));
  return result;
}

// ---- Participant side.
const infoFormBody = async (p, draftId, { confirm = true } = {}) => {
  const shown = await p.get(infoPath(draftId));
  assert.equal(shown.status, 200, text(shown.html).slice(0, 300));
  const action = infoPath(draftId);
  const pairs = [["csrf", fieldIn(shown.html, action) ?? "none"], ["revision", fieldIn(shown.html, action, "revision") ?? ""], ["profileRevision", fieldIn(shown.html, action, "profileRevision") ?? ""]];
  for (const f of PLANNING_FIELDS) {
    const typed = new RegExp(`name="${f.key}" type="text"[^>]*value="([^"]*)"`).exec(shown.html)?.[1];
    const checked = new RegExp(`name="${f.key}" value="([^"]*)" checked`).exec(shown.html)?.[1];
    pairs.push([f.key, plain(typed ?? checked ?? "")]);
  }
  pairs.push(["release", /name="release" value="(\w+)" checked/.exec(shown.html)?.[1] ?? "none"]);
  if (confirm) pairs.push(["confirm", "yes"]);
  return pairs;
};
export async function confirmInformation(p, draftId, options) {
  return p.post(infoPath(draftId), await infoFormBody(p, draftId, options));
}
export async function startedDraft(s, p, who = A) {
  const result = await startDraft(p);
  assert.equal(result.status, 200, text(result.html).slice(0, 300));
  return (await s.db.participantApplicationDraft.findFirst({ where: { accountId: who.id, status: "DRAFT", correctsDraftId: null } })).id;
}
// A complete application: required questions answered and information confirmed.
export async function completeDraft(s, p, { city = CITY } = {}) {
  const draftId = await startedDraft(s, p);
  assert.equal((await save(s, p, draftId, { 1: city, 2: WINDOW, 4: "6" })).status, 200);
  assert.equal((await confirmInformation(p, draftId)).status, 200);
  return draftId;
}
export async function approve(p, draftId, { confirm = "yes", review } = {}) {
  const page = review ?? await p.get(reviewPath(draftId));
  assert.equal(page.status, 200, text(page.html).slice(0, 300));
  return p.post(reviewPath(draftId), { csrf: fieldIn(page.html, reviewPath(draftId)) ?? "none", revision: fieldIn(page.html, reviewPath(draftId), "revision") ?? "", ...(confirm ? { confirm } : {}) });
}
export const startCorrectionToken = (p, draftId) => actionToken(`application:correct:${draftId}`, p.cookie(PARTICIPANT_SESSION));
export const startCorrection = (p, draftId, csrf = startCorrectionToken(p, draftId)) => p.post(correctPath(draftId), { csrf });

// ---- Staff submission.
export const stepPath = (consentId, facility = SAGUARO) => `/staff/queue/${facility}/applications/${consentId}`;
export const submit = (b, consentId, facility = SAGUARO) =>
  b.post(`${stepPath(consentId, facility)}/submit`, { csrf: actionToken(`staff-submit-application-${consentId}`, b.cookie(DOC_SESSION)) });

// Takes Participant A's application from a draft to a COIII's submission into DOC review. `source`: an existing draft ID to
// approve and submit (a correction), or a new complete draft. Returns the application row, consent and review item.
export async function queuedApplication(s, { draftId, submitter = s.officer, city, p } = {}) {
  p ??= await participantAt(s);
  draftId ??= await completeDraft(s, p, { city });
  const approved = await approve(p, draftId);
  assert.equal(approved.status, 200, text(approved.html).slice(0, 400));
  const consent = await s.db.participantApplicationConsent.findFirst({ where: { draftId, status: "APPROVED" } });
  const b = await station(s, submitter);
  const submitted = await submit(b, consent.id);
  assert.equal(submitted.status, 200, text(submitted.html).slice(0, 400));
  const item = await s.db.applicationReviewItem.findUnique({ where: { draftId } });
  return { p, draftId, consent: await s.db.participantApplicationConsent.findUnique({ where: { id: consent.id } }), item };
}

// ---- Review requests.
export const itemPath = (itemId, facility = SAGUARO) => `/staff/queue/${facility}/application-reviews/${itemId}`;
export const decideToken = (b, itemId) => actionToken(`staff-decide-application-${itemId}`, b.cookie(DOC_SESSION));
export const decide = (b, itemId, { outcome = "return", reason = REASON, confirm = "yes" } = {}, facility = SAGUARO) =>
  b.post(`${itemPath(itemId, facility)}/decide`, { csrf: decideToken(b, itemId), outcome, reason, ...(confirm ? { confirm } : {}) });

// ---- Database views.
export const accessEvents = (s) => s.db.sensitiveAccessEvent.findMany({ orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
export const draftOf = (s, id) => s.db.participantApplicationDraft.findUnique({ where: { id } });
export const reviewState = async (s) => JSON.stringify([
  await s.db.participantApplicationDraft.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantApplicationAnswer.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantApplicationConsent.findMany({ orderBy: { id: "asc" } }),
  await s.db.applicationReviewItem.findMany({ orderBy: { id: "asc" } }),
  await s.db.applicationReviewDecision.findMany({ orderBy: { id: "asc" } }),
]);
export function setClock(s, instant) {
  const delta = +instant - +s.w.now();
  assert.ok(delta >= 0, "the fixture clock only moves forward");
  s.w.advance(delta);
}
export const countChanges = (before, after) => Object.fromEntries(Object.keys(after).filter((k) => after[k] !== before[k]).map((k) => [k, after[k] - before[k]]));

// Labeled test wrappers around the database client (PGlite has one connection, so nothing really contends): an armed
// hook runs once, inside the call's transaction, just before the first raw query whose SQL contains its text. It may move
// the clock (as a lock wait would) or write in the same transaction (as another transaction that committed before the
// lock was granted would appear).
function wrapClient(db, wrapTx) {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrapTx(tx)), options);
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
export function waitingClient(db) {
  let armed = null;
  const wrapTx = (tx) => new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === "$queryRaw" || prop === "$executeRaw") {
        return async (strings, ...values) => {
          if (armed && strings.join("?").includes(armed.text)) { const { run } = armed; armed = null; await run(target); }
          return value.call(target, strings, ...values);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { client: wrapClient(db, wrapTx), arm: (match, run) => { armed = { text: match, run }; }, fired: () => armed === null };
}
// Records the SQL text of every raw query (locks are raw queries), in order.
export function recordingClient(db) {
  const log = [];
  const wrapTx = (tx) => new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === "$queryRaw" || prop === "$executeRaw") return (strings, ...values) => { log.push(strings.join("?").replace(/\s+/g, " ")); return value.call(target, strings, ...values); };
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { client: wrapClient(db, wrapTx), log, clear: () => { log.length = 0; } };
}
export const position = (log, needle) => log.findIndex((sql) => sql.includes(needle));
