// A fictional world for the participant application-draft tests. ONE disposable database (PGlite by default) holds the
// local enrollment demo (w.inside: Canyon Path's provider team and designated reviewers acting through the real form
// routes) and the hosted web address (participants), composed exactly as src/server.js composes it after the real hosted
// startup guard. Canyon Path's first application form is drafted and submitted by one editor and published by a
// reviewer who didn't work on it, through the ordinary routes.
//
// LABELED TEST FIXTURES (written directly, because no management screen exists or the screen is tested elsewhere):
// participant passwords for A and B; the Saguaro facility's application setting on (facility settings management is
// not built); Canyon Path's application setting on (program participation-settings management is not built); and A's
// and B's own application permission on (the COIII capability page is tested in test/participant-capabilities.test.js).
// Time is the demo's explicit fixture clock: sessions, drafts and listing freshness all read it.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fixtures from "../prisma/seed-data.js";
import { hashParticipantPassword } from "../src/auth/secrets.js";
import { web } from "./enrollment-fixture.js";
import { plain, reviewTeam } from "./provider-review-fixture.js";
import { assertStatus, publishForm, publishedForm, questionsOf, submittedFirstForm } from "./application-forms-fixture.js";
import { browser, hostedSurface } from "./hosted-fixture.js";

const { ids } = fixtures;
export const CANYON = ids.programLocations.canyon;
export const DESERT = ids.programLocations.desert;
export const RIVERBEND = ids.programLocations.riverbend;
export const PARTICIPANT_SESSION = "__Host-steadroute-participant";
export const A = Object.freeze({ id: ids.accounts.participantA, doc: "000417A", facility: ids.facilities.saguaro, profile: fixtures.participantProfiles.find((p) => p.accountId === ids.accounts.participantA).id });
export const B = Object.freeze({ id: ids.accounts.participantB, doc: "0090215", facility: ids.facilities.mesquite, profile: fixtures.participantProfiles.find((p) => p.accountId === ids.accounts.participantB).id });

// A page's visible text: tags removed, entities decoded, white space collapsed.
export const text = (html) => plain(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A hidden field of the form whose action starts with `action`.
export const fieldIn = (html, action, name = "csrf") =>
  new RegExp(`<form[^>]*action="${escapeRe(action)}[^"]*"[^>]*>[\\s\\S]*?name="${name}" value="([^"]+)"`).exec(html)?.[1] ?? null;
const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "none";

export async function applicationScene(t, { logger } = {}) {
  const w = await web(t);
  const people = await reviewTeam(w);
  const main = await hostedSurface(t, w, "web", { logger });
  const passwords = {};
  for (const who of [A, B]) {
    passwords[who.id] = `fictional passphrase ${randomBytes(9).toString("hex")}`;
    await w.db.participantCredential.create({ data: { accountId: who.id, passwordHash: await hashParticipantPassword(passwords[who.id]) } });
  }
  await w.db.facility.update({ where: { id: ids.facilities.saguaro }, data: { applicationsEnabled: true } });
  await w.db.programLocation.update({ where: { id: CANYON }, data: { applicationsEnabled: true } });
  for (const [who, coiii] of [[A, ids.accounts.coiiiSaguaro], [B, ids.accounts.coiiiMesquite]]) {
    await w.db.participantCapability.updateMany({ where: { participantProfileId: who.profile, facilityId: who.facility }, data: { applicationsEnabled: true, lastChangedById: coiii, lastChangedAt: w.now() } });
  }
  const version = await submittedFirstForm(w, people);
  assertStatus(await publishForm(w, people.reviewer, version.id), 200, "publish the first form");
  const v1 = await publishedForm(w);
  return { w, db: w.db, people, main, passwords, v1, questions: await questionsOf(w, v1.id) };
}

// A participant's own browser on the hosted web address, signed in.
export async function participantAt(s, who = A) {
  const p = browser(s.main.base);
  const page = await p.get(`/participant/sign-in/${who.facility}`);
  const result = await p.post(`/participant/sign-in/${who.facility}`, { csrf: csrfOf(page.html), docNumber: who.doc, password: s.passwords[who.id] });
  assert.equal(result.status, 303, "participant sign-in");
  return p;
}

export const newPath = (location = CANYON) => `/participant/applications/new/${location}`;
export const draftPath = (id) => `/participant/applications/${id}`;

// Opens the start page and starts a draft on the version it shows (or on `form`). Returns the response.
export async function startDraft(p, { location = CANYON, form, page } = {}) {
  const shown = page ?? await p.get(newPath(location));
  return p.post(newPath(location), { csrf: fieldIn(shown.html, newPath(location)) ?? "none", form: form ?? fieldIn(shown.html, newPath(location), "form") ?? "" });
}

export const activeDraft = (s, who = A, location = CANYON) => s.db.participantApplicationDraft.findFirst({ where: { accountId: who.id, programLocationId: location, status: "DRAFT" } });
export const answersOf = (s, draftId) => s.db.participantApplicationAnswer.findMany({ where: { draftId }, orderBy: { id: "asc" } });

// The answers form exactly as the draft page builds it (token and revision from the page), with `answers` keyed by the
// question's position (1-based) replacing the shown values. A field set to null is left out.
export async function saveForm(s, p, draftId, answers = {}, { page, questions } = {}) {
  const shown = page ?? await p.get(draftPath(draftId));
  const qs = questions ?? (await s.db.applicationFormQuestion.findMany({ where: { formVersionId: (await s.db.participantApplicationDraft.findUnique({ where: { id: draftId } })).formVersionId }, orderBy: { position: "asc" } }));
  const body = { csrf: fieldIn(shown.html, draftPath(draftId)) ?? "none", revision: fieldIn(shown.html, draftPath(draftId), "revision") ?? "" };
  for (const q of qs) {
    const field = `q_${q.id}`;
    const typed = new RegExp(`name="${field}" type="text"[^>]*value="([^"]*)"`).exec(shown.html)?.[1];
    const checked = new RegExp(`name="${field}" value="([^"]*)" checked`).exec(shown.html)?.[1];
    body[field] = plain(typed ?? checked ?? "");
  }
  for (const [position, value] of Object.entries(answers)) {
    const q = qs[Number(position) - 1];
    if (value === null) delete body[`q_${q.id}`];
    else body[`q_${q.id}`] = value;
  }
  return body;
}
export const save = async (s, p, draftId, answers, options) => p.post(draftPath(draftId), await saveForm(s, p, draftId, answers, options));

// Row counts of every application table.
export async function tableCounts(db) {
  const tables = await db.$queryRaw`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename`;
  const counts = {};
  for (const { name } of tables) counts[name] = Number((await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${name}"`))[0].n);
  return counts;
}
// Every application-draft row, to show a refused action changed nothing.
export const draftState = async (s) => JSON.stringify([
  await s.db.participantApplicationDraft.findMany({ orderBy: { id: "asc" } }),
  await s.db.participantApplicationAnswer.findMany({ orderBy: { id: "asc" } }),
]);
