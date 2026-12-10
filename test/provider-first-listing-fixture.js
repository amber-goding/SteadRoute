import assert from "node:assert/strict";
import { ids } from "../prisma/seed-data.js";
import { editableValues, formStrings } from "../src/provider/listing-draft.js";
import { supportName } from "../src/provider/listing-reentry.js";
import { organizationChoiceKey } from "../src/services.js";
import { address, keyFor } from "./enrollment-fixture.js";
import { draftPath, evidenceFields, openRow, phoenixDay, send, shownSnapshot } from "./provider-review-fixture.js";

// Helpers for the first-time provider listing tests (service/HTTP and browser): fictional people acting through the real
// enrollment flow and routes against the real migrations on PGlite.
export const DAY = 24 * 60 * 60 * 1000;
export const ORG = ids.organizations.canyon;
export const DESERT_ORG = ids.organizations.desert;
export const CANYON = ids.programs.canyon;
export const CANYON_LOCATION = ids.programLocations.canyon;
export const NAME = "Canyon Path North Residence (fictional)";
export const PROGRAM = Object.freeze({ name: NAME, category: "SOBER_LIVING", city: "Kingman", postalCode: "86401", confirm: "yes" });
export const DETAILS = Object.freeze({
  summary: "A shared sober-living residence in Kingman for people returning from incarceration (fictional).",
  publicPhone: "928-555-0142", recurringState: "CONFIRMED", recurringAmount: "165", recurringPeriod: "WEEKLY", recurringBasis: "PER_PERSON",
});
export const DETAIL_GROUPS = ["summary", "publicPhone", "recurringCost"];

export const accountOf = async (w, person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
export const reentry = (w, over = {}) => ({
  reentryChoice: "ACCEPTS", [supportName("type")]: "PROVIDER_CONFIRMATION", [supportName("title")]: "Letter from the program office (fictional)",
  [supportName("url")]: "", [supportName("date")]: phoenixDay(w.now()), ...over,
});
export const json = (value) => JSON.stringify(value);

// An organization-wide Canyon Path manager and two organization-wide listing editors (enrolled through the real invitation,
// verification and grant flow), two designated reviewers, and a manager and editor whose authority is Canyon Path
// Residence only.
export async function firstTeam(w) {
  const reviewer = await w.onboard(w.admin.session, address("reviewer.first"), "DESIGNATED_REVIEWER", "Fictional First Reviewer");
  const reviewer2 = await w.onboard(w.admin.session, address("reviewer2.first"), "DESIGNATED_REVIEWER", "Fictional Second Reviewer");
  const enrollBy = (inviter) => async (email, choice, name) => {
    const pending = await w.invite(inviter.session, email, choice, name);
    await w.approve(reviewer.session, pending.id);
    await w.approve(inviter.session, pending.id);
    return { ...pending, ...await w.login(email, pending.password) };
  };
  const manager = await w.onboard(reviewer.session, address("manager.first"), organizationChoiceKey("PROVIDER_MANAGER", ORG), "Fictional Organization Manager");
  const editor = await enrollBy(manager)(address("editor.first"), organizationChoiceKey("LISTING_EDITOR", ORG), "Fictional Organization Editor");
  const editor2 = await enrollBy(manager)(address("editor2.first"), organizationChoiceKey("LISTING_EDITOR", ORG), "Fictional Second Editor");
  const programManager = await w.onboard(reviewer.session, address("pm.first"), keyFor("PROVIDER_MANAGER"), "Fictional Residence Manager");
  const programEditor = await enrollBy(programManager)(address("pe.first"), keyFor("LISTING_EDITOR"), "Fictional Residence Editor");
  return { reviewer, reviewer2, manager, editor, editor2, programManager, programEditor };
}

export const setupPath = (org = ORG) => `/provider/organizations/${org}/programs/new`;
export const record = (w, actor, over = {}, org = ORG) => send(w, setupPath(org), actor, { csrf: w.ptoken("program-new", org, actor.session), ...PROGRAM, ...over });
export async function placeOf(w, name = NAME) {
  const program = await w.db.program.findFirst({ where: { name }, include: { programLocations: { include: { location: true } } } });
  return program && { program: program.id, location: program.programLocations[0].id, row: program, place: program.programLocations[0] };
}
export const firstDraftPath = (place) => draftPath(place.program, place.location);
export const startFirst = (w, actor, place, kind = "first") => send(w, `${firstDraftPath(place)}/start`, actor, { csrf: w.ptoken("draft-start", place.location, actor.session), ...(kind ? { kind } : {}) });
export async function saveFirst(w, actor, place, over = {}) {
  const row = await openRow(w, place.location);
  return send(w, `${firstDraftPath(place)}/save`, actor, {
    csrf: w.ptoken("draft-save", place.location, actor.session), draftId: row.id, revision: String(row.revision), ...formStrings(editableValues(row)), ...over,
  });
}
export async function submitFirst(w, actor, place, { groups = DETAIL_GROUPS, whole = true, snapshot, attest = true } = {}) {
  const row = await openRow(w, place.location);
  const digest = whole ? snapshot ?? await shownSnapshot(w, actor, firstDraftPath(place)) : undefined;
  return send(w, `${firstDraftPath(place)}/submit`, actor, {
    csrf: w.ptoken("draft-submit", place.location, actor.session), draftId: row.id, revision: String(row.revision),
    ...(attest ? { attest: "yes" } : {}), ...(whole ? { whole: "yes" } : {}), ...(digest ? { snapshot: digest } : {}), ...evidenceFields(w, groups),
  });
}
// On failure, report the page's error summary (what was refused and why) rather than its header.
export const ok = (result, label = "") => assert.equal(result.status, 200, `${label} ${(/class="error-summary"[\s\S]{0,900}/.exec(result.html)?.[0] ?? result.html.slice(0, 600)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")}`);

