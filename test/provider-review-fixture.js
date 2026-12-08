import { ids } from "../prisma/seed-data.js";
import { editableValues, formStrings } from "../src/provider/listing-draft.js";
import { EVIDENCE_PARTS, REQUIRED_CHECKS, evidenceFieldName } from "../src/provider/listing-review.js";
import { address } from "./enrollment-fixture.js";
import { team } from "./provider-draft-fixture.js";

// Helpers for the publication review tests (service/HTTP and browser): fictional editors and reviewers acting
// through the real routes against the real migrations on PGlite.
export const CANYON = ids.programs.canyon;
export const LOCATION = ids.programLocations.canyon;
export const RIVERBEND = ids.programs.riverbend;
export const RIVERBEND_LOCATION = ids.programLocations.riverbend;
export const ADMIN = ids.accounts.administrator;
const ADMIN_REVIEWER = ids.accounts.reviewer;
export const FIXTURE = { status: "ACTIVE", grantedAt: new Date("2026-12-01T00:00:00Z"), grantSource: "ACCOUNT", grantedById: ADMIN, verificationReference: "Fictional test fixture" };

export const plain = (html) => html.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
export const draftPath = (program = CANYON, location = LOCATION) => `/provider/programs/${program}/listing/${location}/draft`;
export const reviewPath = (versionId = "") => `/provider/reviews${versionId ? `/${versionId}` : ""}`;
// The calendar day in Arizona (UTC-7, no daylight saving time) for a date.
export const phoenixDay = (date) => new Date(+date - 7 * 3600 * 1000).toISOString().slice(0, 10);

export const COST = Object.freeze({ recurringState: "CONFIRMED", recurringAmount: "180", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON" });
export const UPFRONT = Object.freeze({ upfrontState: "CONFIRMED", upfrontAmount: "200", upfrontNote: "Deposit" });

export async function page(w, path, actor, origin = w.inside) {
  const response = await w.get(origin, path, actor?.session);
  return { status: response.status, location: response.headers.get("location"), html: response.status === 303 ? "" : plain(await response.text()) };
}
export async function send(w, path, actor, body, origin = w.inside) {
  const response = await w.post(origin, path, actor?.session, body);
  const raw = await response.text();
  return { status: response.status, html: plain(raw), raw };
}

// The digest of the exact-version snapshot a page shows (its hidden form field), read from the page as a browser
// form would send it back. A whole-listing confirmation or review is made against this value.
export async function shownSnapshot(w, actor, path) {
  const result = await page(w, path, actor);
  return /name="snapshot" value="([0-9a-f]{64})"/.exec(result.html)?.[1];
}

// Records (or replaces) a version's typed reentry acceptance, with its reviewer and support. Pass nulls for UNKNOWN.
export async function setReentry(w, versionId, over = {}) {
  const data = {
    acceptance: "ACCEPTS", conditions: null, reviewedById: ADMIN_REVIEWER, reviewedAt: new Date("2026-11-19T17:00:00.000Z"),
    supportSourceType: "PROVIDER_CONFIRMATION", supportTitle: "Office confirmation of reentry acceptance (fictional)", supportUrl: null, supportDatedAt: new Date("2026-11-19T17:00:00.000Z"), ...over,
  };
  return w.db.listingReentryFact.upsert({ where: { listingVersionId: versionId }, update: data, create: { listingVersionId: versionId, ...data } });
}
export const NO_REENTRY_SUPPORT = Object.freeze({ conditions: null, reviewedById: null, reviewedAt: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null });

export async function reviewTeam(w) {
  const people = await team(w);
  const reviewer2 = await w.onboard(w.admin.session, address("reviewer2.reviews"), "DESIGNATED_REVIEWER", "Fictional Second Reviewer");
  return { ...people, reviewer2 };
}
// An editor assignment for an existing professional (an explicit combination of roles), verified like a real grant.
export async function grantEditor(w, person, program = CANYON) {
  const account = (await w.db.accessAssignment.findFirst({ where: { account: { organizationalEmail: person.email } } })).accountId;
  await w.db.accessAssignment.create({ data: { ...FIXTURE, accountId: account, permissionGroup: "LISTING_EDITOR", scopeType: "PROGRAM", programId: program } });
  return account;
}

export const openRow = (w, location = LOCATION) => w.db.listingVersion.findFirst({ where: { programLocationId: location, status: { in: ["DRAFT", "IN_REVIEW"] } } });
export const publishedRow = (w, location = LOCATION) => w.db.listingVersion.findFirst({ where: { programLocationId: location, status: "PUBLISHED" } });
export const submissionsOf = (w, versionId) => w.db.listingSubmission.findMany({ where: { listingVersionId: versionId }, orderBy: { submittedRevision: "asc" } });

export async function startDraft(w, actor, { program = CANYON, location = LOCATION } = {}) {
  return send(w, `${draftPath(program, location)}/start`, actor, { csrf: w.ptoken("draft-start", location, actor.session) });
}
// Saves values over the open draft's current values (a complete valid form).
export async function saveDraft(w, actor, over = {}, { program = CANYON, location = LOCATION, revision } = {}) {
  const row = await openRow(w, location);
  return send(w, `${draftPath(program, location)}/save`, actor, {
    csrf: w.ptoken("draft-save", location, actor.session), draftId: row.id, revision: String(revision ?? row.revision), ...formStrings(editableValues(row)), ...over,
  });
}
// Evidence form fields for the given groups.
export function evidenceFields(w, groups, over = {}) {
  const out = {};
  for (const key of groups) {
    Object.assign(out, {
      [evidenceFieldName(key, "type")]: "PROVIDER_CONFIRMATION", [evidenceFieldName(key, "title")]: `Rate sheet from the program office for ${key} (fictional)`,
      [evidenceFieldName(key, "url")]: "", [evidenceFieldName(key, "date")]: phoenixDay(w.now()),
    });
  }
  return { ...out, ...over };
}
// Submits the open draft. `groups` names the field groups that need new evidence entries; everything is overridable.
export async function submit(w, actor, { groups = ["recurringCost"], program = CANYON, location = LOCATION, over = {}, attest = true, whole = false, snapshot, csrf, draftId, revision } = {}) {
  const row = await openRow(w, location);
  // A whole-listing confirmation carries the snapshot digest the page showed (override it to test a stale one).
  const digest = whole ? snapshot ?? await shownSnapshot(w, actor, draftPath(program, location)) : undefined;
  return send(w, `${draftPath(program, location)}/submit`, actor, {
    csrf: csrf ?? w.ptoken("draft-submit", location, actor.session), draftId: draftId ?? row?.id, revision: String(revision ?? row?.revision ?? 1),
    ...(attest ? { attest: "yes" } : {}), ...(whole ? { whole: "yes" } : {}), ...(digest ? { snapshot: digest } : {}), ...evidenceFields(w, groups, over),
  });
}
// A started and edited draft submitted for review by the team's first editor.
export async function submitted(w, people, { over = COST, groups = ["recurringCost"], whole = false } = {}) {
  assertOk(await startDraft(w, people.editor));
  assertOk(await saveDraft(w, people.editor, over));
  const result = await submit(w, people.editor, { groups, whole });
  assertOk(result);
  return openRow(w);
}
function assertOk(result) {
  if (result.status !== 200) throw new Error(`expected 200, got ${result.status}: ${result.html.slice(0, 400)}`);
}

// The draft lifecycle's two confirmation forms: withdraw the submission in review, discard the open draft. Everything is
// derived from the database the way the confirmation page builds it, and overridable. A field set to null is left out.
export const lifecyclePath = (action, program = CANYON, location = LOCATION) => `${draftPath(program, location)}/${action}`;
const present = (body) => Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null && value !== undefined));
export const WITHDRAW_REASON = "Fictional: the amount needs another check with the office";
export async function withdraw(w, actor, { reason = WITHDRAW_REASON, confirm = true, csrf, draftId, submissionId, revision, program = CANYON, location = LOCATION, over = {} } = {}) {
  const row = await openRow(w, location);
  const pending = row ? await w.db.listingSubmission.findFirst({ where: { listingVersionId: row.id, outcome: "PENDING" } }) : null;
  return send(w, lifecyclePath("withdraw", program, location), actor, present({
    csrf: csrf ?? w.ptoken("draft-withdraw", location, actor.session), draftId: draftId ?? row?.id ?? "", submissionId: submissionId ?? pending?.id ?? "",
    revision: String(revision ?? pending?.submittedRevision ?? row?.revision ?? 1), reason, confirm: confirm ? "yes" : null, ...over,
  }));
}
export const DISCARD_REASON = "Fictional: this change is not needed any more";
export async function discard(w, actor, { reason = DISCARD_REASON, confirm = true, csrf, draftId, revision, program = CANYON, location = LOCATION, over = {} } = {}) {
  const row = await openRow(w, location);
  return send(w, lifecyclePath("discard", program, location), actor, present({
    csrf: csrf ?? w.ptoken("draft-discard", location, actor.session), draftId: draftId ?? row?.id ?? "", revision: String(revision ?? row?.revision ?? 1),
    reason, confirm: confirm ? "yes" : null, ...over,
  }));
}

export const allChecks = (extra = {}) => ({ ...Object.fromEntries(REQUIRED_CHECKS.map((key) => [`check_${key}`, "yes"])), ...extra });
export async function review(w, actor, versionId) { return page(w, reviewPath(versionId), actor); }
export async function publishChanges(w, actor, versionId, { checks = allChecks(), csrf, submission, revision, snapshot } = {}) {
  const pending = await w.db.listingSubmission.findFirst({ where: { listingVersionId: versionId, outcome: "PENDING" } });
  const latest = pending ?? (await w.db.listingSubmission.findFirst({ where: { listingVersionId: versionId }, orderBy: { submittedRevision: "desc" } }));
  // A whole-listing review carries the snapshot digest the detail page showed (override it to test a stale one).
  const digest = checks.check_WHOLE_LISTING_REVIEW === "yes" ? snapshot ?? await shownSnapshot(w, actor, reviewPath(versionId)) : undefined;
  return send(w, `${reviewPath(versionId)}/publish`, actor, {
    csrf: csrf ?? w.ptoken("review-publish", versionId, actor.session), submission: submission ?? latest.id, revision: String(revision ?? latest.submittedRevision), ...(digest ? { snapshot: digest } : {}), ...checks,
  });
}
export async function returnChanges(w, actor, versionId, { reason = "Please confirm the weekly amount with the office.", csrf, submission, revision } = {}) {
  const latest = await w.db.listingSubmission.findFirst({ where: { listingVersionId: versionId }, orderBy: { submittedRevision: "desc" } });
  return send(w, `${reviewPath(versionId)}/request-changes`, actor, {
    csrf: csrf ?? w.ptoken("review-changes", versionId, actor.session), submission: submission ?? latest.id, revision: String(revision ?? latest.submittedRevision), reason,
  });
}
export { EVIDENCE_PARTS };
