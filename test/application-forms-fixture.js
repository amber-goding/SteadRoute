import { ids } from "../prisma/seed-data.js";
import { page, send } from "./provider-review-fixture.js";

// Helpers for the application form tests (service/HTTP and browser): fictional editors and reviewers acting through the
// real routes against the real migrations on PGlite. Every question and person is fictional.
export const CANYON = ids.programs.canyon;
export const LOCATION = ids.programLocations.canyon;
export const DESERT = ids.programs.desert;
export const DESERT_LOCATION = ids.programLocations.desert;
export const RIVERBEND = ids.programs.riverbend;
export const RIVERBEND_LOCATION = ids.programLocations.riverbend;

export const QUESTIONS = Object.freeze({
  text: { type: "SHORT_TEXT", prompt: "Which city do you plan to work in after release?", help: "A city name is enough.", required: "yes" },
  choice: { type: "SINGLE_CHOICE", prompt: "Which move-in window works for you?", choices: "Within 2 weeks\nWithin a month\nNot sure yet", required: "yes" },
  yesno: { type: "YES_NO_UNSURE", prompt: "Can you attend a weekly house meeting?" },
  number: { type: "NUMBER", prompt: "How many weeks do you expect to stay?", numberMin: "1", numberMax: "52", numberUnit: "weeks" },
});

export const formPath = (program = CANYON, location = LOCATION) => `/provider/programs/${program}/forms/${location}`;
export const reviewPath = (versionId = "") => `/provider/form-reviews${versionId ? `/${versionId}` : ""}`;
export const openForm = (w, location = LOCATION) => w.db.applicationFormVersion.findFirst({ where: { programLocationId: location, status: { in: ["DRAFT", "IN_REVIEW"] } } });
export const publishedForm = (w, location = LOCATION) => w.db.applicationFormVersion.findFirst({ where: { programLocationId: location, status: "PUBLISHED" } });
export const questionsOf = (w, formVersionId) => w.db.applicationFormQuestion.findMany({ where: { formVersionId }, orderBy: { position: "asc" } });
export const pendingOf = (w, formVersionId) => w.db.applicationFormSubmission.findFirst({ where: { formVersionId, outcome: "PENDING" } });

// Row counts of the four form tables and the program-location's channel settings: what an action may have written.
export async function formState(w, location = LOCATION) {
  const [versions, questions, authors, submissions, place] = await Promise.all([
    w.db.applicationFormVersion.findMany({ orderBy: { id: "asc" }, select: { id: true, status: true, revision: true, publishedById: true } }),
    w.db.applicationFormQuestion.findMany({ orderBy: { id: "asc" } }),
    w.db.applicationFormAuthor.findMany({ orderBy: { id: "asc" }, select: { formVersionId: true, accountId: true, lastEditedAt: true } }),
    w.db.applicationFormSubmission.findMany({ orderBy: { id: "asc" }, select: { id: true, outcome: true, decidedById: true } }),
    w.db.programLocation.findUnique({ where: { id: location }, select: { inquiriesEnabled: true, applicationsEnabled: true, participationStatus: true } }),
  ]);
  return JSON.stringify({ versions, questions, authors, submissions, place });
}

// The hidden digest field a page carries (the editor's submit form or the reviewer's decision forms).
export const shownDigest = async (w, actor, path) => /name="digest" value="([0-9a-f]{64})"/.exec((await page(w, path, actor)).html)?.[1];

export async function startForm(w, actor, { program = CANYON, location = LOCATION, base } = {}) {
  const published = await publishedForm(w, location);
  return send(w, `${formPath(program, location)}/start`, actor, { csrf: w.ptoken("form-start", location, actor.session), base: base ?? published?.id ?? "none" });
}
async function formFields(w, action, actor, { program, location, revision, formId }) {
  const open = await openForm(w, location);
  return { csrf: w.ptoken(`form-${action}`, location, actor.session), formId: formId ?? open?.id ?? "", revision: String(revision ?? open?.revision ?? 1) };
}
export async function addQuestion(w, actor, question, { program = CANYON, location = LOCATION, revision, formId } = {}) {
  return send(w, `${formPath(program, location)}/questions`, actor, { ...await formFields(w, "add", actor, { program, location, revision, formId }), ...question });
}
export async function saveQuestion(w, actor, questionId, question, { program = CANYON, location = LOCATION, revision } = {}) {
  return send(w, `${formPath(program, location)}/questions/${questionId}`, actor, { ...await formFields(w, "save", actor, { program, location, revision }), ...question });
}
export async function removeQuestion(w, actor, questionId, { program = CANYON, location = LOCATION, revision } = {}) {
  return send(w, `${formPath(program, location)}/questions/${questionId}/remove`, actor, await formFields(w, "remove", actor, { program, location, revision }));
}
export async function moveQuestion(w, actor, questionId, direction, { program = CANYON, location = LOCATION, revision } = {}) {
  return send(w, `${formPath(program, location)}/questions/${questionId}/move`, actor, { ...await formFields(w, "move", actor, { program, location, revision }), direction });
}
export async function submitForm(w, actor, { program = CANYON, location = LOCATION, attest = true, digest, revision } = {}) {
  const shown = digest ?? await shownDigest(w, actor, formPath(program, location));
  return send(w, `${formPath(program, location)}/submit`, actor, {
    ...await formFields(w, "submit", actor, { program, location, revision }), digest: shown ?? "", ...(attest ? { attest: "yes" } : {}),
  });
}

// A decision form as the reviewer's page builds it (every field overridable). The page shows the digest only when the
// reviewer may decide, so a digest read from someone else's page (or from the database) can be passed in.
export const allChecks = { check_EXACT_QUESTIONS: "yes", check_NOT_SENSITIVE: "yes", check_HOUSING_PURPOSE: "yes" };
export async function decisionFields(w, actor, versionId, action, over = {}) {
  const pending = await pendingOf(w, versionId);
  return {
    csrf: w.ptoken(`form-${action}`, versionId, actor.session), submission: pending?.id ?? "", revision: String(pending?.submittedRevision ?? 1),
    digest: pending?.contentDigest ?? "", ...over,
  };
}
export async function publishForm(w, actor, versionId, over = {}) {
  return send(w, `${reviewPath(versionId)}/publish`, actor, { ...await decisionFields(w, actor, versionId, "publish"), ...allChecks, ...over });
}
export async function returnForm(w, actor, versionId, over = {}) {
  return send(w, `${reviewPath(versionId)}/return`, actor, { ...await decisionFields(w, actor, versionId, "return"), reason: "Fictional: please make question 2 optional", ...over });
}

export function assertStatus(result, status, label = "") {
  if (result.status !== status) {
    const summary = (/class="error-summary"[\s\S]{0,900}/.exec(result.html)?.[0] ?? result.html.slice(0, 600)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    throw new Error(`${label} expected ${status}, got ${result.status}: ${summary}`);
  }
}

// A first form with all four question types, started and submitted by the team's first editor.
export async function submittedFirstForm(w, people) {
  assertStatus(await startForm(w, people.editor), 200, "start");
  for (const q of Object.values(QUESTIONS)) assertStatus(await addQuestion(w, people.editor, q), 200, "add");
  assertStatus(await submitForm(w, people.editor), 200, "submit");
  return openForm(w);
}
