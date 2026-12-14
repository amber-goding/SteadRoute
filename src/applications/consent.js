// Shared rules for a participant's approval of an application and its entry into facility review (PRD sections 11,
// 12 and 23). Used by the participant store (approval, Make changes) and the facility staff submission service. The
// 24-hour window, "still usable" test and review clock are the same ones questions use (src/inquiries/consent.js):
// approval is exactly the original 24 hours, timely queue entry preserves consent through review delays, and the review
// due time is fixed at queue entry.
import { createHash } from "node:crypto";
import { PLANNING_KEYS } from "../participant/planning-fields.js";

export { CONSENT_WINDOW_MS, consentUsable, reviewDueAt } from "../inquiries/consent.js";

// The question types an application can carry today. A form that asks for anything else, such as a document, cannot be
// approved or submitted: staff-assisted attachments, scanning and safe preview are not built, and no consent may
// claim an attachment that was never reviewed. The form builder offers no such type yet (FormQuestionType), so this is
// the check a later document-request type must pass before it can reach a participant's approval.
export const SUPPORTED_QUESTION_TYPES = Object.freeze(["SHORT_TEXT", "SINGLE_CHOICE", "YES_NO_UNSURE", "NUMBER"]);

// The questions of a form version that this build cannot collect, in order. Empty: the application needs no documents.
export const unsupportedRequirements = (questions) => questions.filter((q) => !SUPPORTED_QUESTION_TYPES.includes(q.questionType));

const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);

// SHA-256 of exactly what the participant approved: the recipient program-location, the pinned form version, the
// confirmed information (each planning field and the release date with its certainty), every answer by question ID
// (sorted, so the order a database returns rows in never matters) and the attachment versions (always none for now).
// Stored with the consent and compared again at queue entry, beside the draft revision, so altered content, another
// form version or a different recipient can never be submitted under it.
export function applicationDigest({ programLocationId, formVersionId, info, answers, attachments = [] }) {
  const information = PLANNING_KEYS.map((key) => info.values[key] ?? null);
  const release = [day(info.release.date), info.release.certainty ?? null];
  const given = [...answers].filter(([, value]) => value !== null && value !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify([programLocationId, formVersionId, information, release, given, attachments]), "utf8").digest("hex");
}

// What keeps an application from being approved or submitted, from facts alone (no clock, no other table): the
// participant's confirmation of their information, every required question answered, and no document this build can't
// collect. `draft` is a shaped draft (src/participant/application-store.js) with its questions and saved answers.
// Returns [{ key, text }] in plain wording, empty when complete.
export function incompleteReasons(draft) {
  const reasons = [];
  if (draft.info.confirmedRevision === null) reasons.push({ key: "information", text: "You haven't confirmed your information for this application." });
  draft.questions.forEach((q, index) => {
    if (q.required && (draft.saved.get(q.id) ?? null) === null) reasons.push({ key: `question-${q.id}`, text: `Question ${index + 1} needs an answer: ${q.prompt}` });
  });
  const documents = unsupportedRequirements(draft.questions);
  if (documents.length) reasons.push({ key: "documents", text: "This application form asks for something SteadRoute can't collect yet, such as a document. It can't be approved or sent." });
  return reasons;
}
