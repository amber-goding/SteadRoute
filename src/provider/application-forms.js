// Provider application forms (PRD section 11 "Controlled form builder", AC12, table 13, wireframes 13 and 15).
//
// A listing editor for the program drafts one program-location's form from four controlled, non-sensitive question
// types, saves it question by question, and submits the exact version for review. A designated reviewer who neither
// submitted nor authored any of it previews exactly that version and either returns it with a reason or publishes it.
// A published version replaces the earlier published version, which stays readable by ID; neither ever changes again.
//
// Every function takes the caller's (Serializable) transaction and an actor the workspace service has already verified
// for the role, and reads again everything it decides on. Forms bind the exact version ID and revision, so a stale page
// writes nothing. Nothing here reads or writes participation, inquiry or application settings: publishing a form turns
// on no channel, and participants see no form in this build.
import { createHash, randomUUID } from "node:crypto";
import { StaffProblem, changed, denied, idPattern, reasonText } from "../staff/common.js";

export const QUESTION_TYPES = Object.freeze({
  SHORT_TEXT: "Short text",
  SINGLE_CHOICE: "Single choice",
  YES_NO_UNSURE: "Yes, no or unsure",
  NUMBER: "Number",
});
export const FIXED_ANSWERS = Object.freeze(["Yes", "No", "Unsure"]);
export const QUESTION_LIMITS = Object.freeze({ prompt: 200, help: 300, choice: 100, choicesMin: 2, choicesMax: 10, unit: 30, numberMax: 1_000_000, questions: 30 });
// What a reviewer confirms to publish (the database requires exactly these three, on exactly the submitted questions).
export const REVIEW_CHECKS = Object.freeze({
  EXACT_QUESTIONS: "I read every question, its answer type and its choices exactly as shown on this page",
  NOT_SENSITIVE: "No question asks for sensitive information, such as health, disability or access needs, substance use or treatment, criminal-history details, identity or account numbers, or date of birth",
  HOUSING_PURPOSE: "Each question is needed for this program's housing decision and asks for no more than that",
});
export const CHECK_KEYS = Object.freeze(Object.keys(REVIEW_CHECKS));
// Each missing check is named on its own, so the error summary's links can be told apart.
const MISSING_CHECK = Object.freeze({
  EXACT_QUESTIONS: "Confirm that you read every question exactly as shown, or return the form with a reason.",
  NOT_SENSITIVE: "Confirm that no question asks for sensitive information, or return the form with a reason.",
  HOUSING_PURPOSE: "Confirm that each question is needed for the housing decision, or return the form with a reason.",
});
export const SENSITIVE_NOTE = "Sensitive questions, such as health, disability or access needs, substance use or treatment, criminal-history details, identity or account numbers, or date of birth, need a documented housing purpose and a separately authorized reviewer. That route isn't built yet, so don't add them here.";
export const CHANNELS_OFF = "Publishing a form doesn't turn on applications: the program-location's application setting is unchanged, and participants can't see or answer this form yet.";

const OPEN = ["DRAFT", "IN_REVIEW"];
const UNSAFE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;
const idOf = (value) => (typeof value === "string" && idPattern.test(value) ? value.toLowerCase() : null);
const revisionOf = (value) => (typeof value === "string" && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null);
const digestPattern = /^[0-9a-f]{64}$/;
const invalid = (fields) => new StaffProblem("invalid", "Check the highlighted fields.", fields);

// ---- Question rules (pure) -------------------------------------------------------------------------------------

const QUESTION_FIELDS = Object.freeze(["type", "prompt", "help", "required", "choices", "numberMin", "numberMax", "numberUnit"]);
const text = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "");
const oneLine = (value, limit, field, errors, label) => {
  const trimmed = value.trim();
  if (Array.from(trimmed).length > limit) errors[field] = `Use ${limit} characters or fewer.`;
  else if (UNSAFE.test(trimmed)) errors[field] = `Enter ${label} on one line, without control characters.`;
  return trimmed;
};
const wholeNumber = (value, field, errors) => {
  const raw = value.trim();
  if (!raw) return null;
  if (!/^\d{1,7}$/.test(raw) || Number(raw) > QUESTION_LIMITS.numberMax) {
    errors[field] = `Enter a whole number from 0 to ${QUESTION_LIMITS.numberMax.toLocaleString("en-US")}, or leave it blank.`;
    return null;
  }
  return Number(raw);
};

// A question from the add or edit form. Returns { values, errors } with errors keyed by form field name. Settings that
// belong to another type are refused rather than silently dropped, so nothing typed disappears.
export function parseQuestion(body) {
  const errors = {};
  const raw = {};
  for (const name of QUESTION_FIELDS) {
    const value = body?.[name];
    if (value !== undefined && typeof value !== "string") { errors[name] = "Enter a single value."; raw[name] = ""; } else raw[name] = text(value);
  }
  const type = Object.hasOwn(QUESTION_TYPES, raw.type) ? raw.type : null;
  if (!type && !errors.type) errors.type = "Choose the kind of answer.";
  const prompt = oneLine(raw.prompt, QUESTION_LIMITS.prompt, "prompt", errors, "the question");
  if (!prompt && !errors.prompt) errors.prompt = "Enter the question.";
  const help = oneLine(raw.help, QUESTION_LIMITS.help, "help", errors, "the hint");
  const lines = raw.choices.split("\n").map((line) => line.trim()).filter(Boolean);
  const unit = oneLine(raw.numberUnit, QUESTION_LIMITS.unit, "numberUnit", errors, "the unit");
  const values = { questionType: type, prompt, helpText: help || null, required: raw.required === "yes", choices: [], numberMin: null, numberMax: null, numberUnit: null };

  if (type === "SINGLE_CHOICE") {
    if (lines.length < QUESTION_LIMITS.choicesMin || lines.length > QUESTION_LIMITS.choicesMax) {
      errors.choices = `Enter ${QUESTION_LIMITS.choicesMin} to ${QUESTION_LIMITS.choicesMax} choices, one per line.`;
    } else if (lines.some((line) => Array.from(line).length > QUESTION_LIMITS.choice)) {
      errors.choices = `Keep each choice to ${QUESTION_LIMITS.choice} characters or fewer.`;
    } else if (lines.some((line) => UNSAFE.test(line))) {
      errors.choices = "Enter each choice on its own line, without control characters.";
    } else if (new Set(lines.map((line) => line.toLowerCase())).size !== lines.length) {
      errors.choices = "Each choice must be different.";
    }
    values.choices = lines;
  } else if (lines.length && !errors.choices) {
    errors.choices = "Choices apply only to a single-choice question. Clear them, or choose Single choice.";
  }

  if (type === "NUMBER") {
    values.numberMin = wholeNumber(raw.numberMin, "numberMin", errors);
    values.numberMax = wholeNumber(raw.numberMax, "numberMax", errors);
    if (values.numberMin !== null && values.numberMax !== null && values.numberMin > values.numberMax) errors.numberMax = "The largest number can't be less than the smallest.";
    values.numberUnit = unit || null;
  } else {
    for (const name of ["numberMin", "numberMax", "numberUnit"]) {
      if (raw[name].trim() && !errors[name]) errors[name] = "Number settings apply only to a number question. Clear this, or choose Number.";
    }
  }
  return { values, errors };
}

// What was typed in a question form, as safe strings for redisplay.
export function echoQuestion(body) {
  const out = {};
  for (const name of QUESTION_FIELDS) out[name] = typeof body?.[name] === "string" ? body[name].slice(0, 2000) : "";
  out.required = body?.required === "yes";
  return out;
}

// A stored question as the form fields that edit it.
export const questionStrings = (q) => ({
  type: q.questionType, prompt: q.prompt, help: q.helpText ?? "", required: q.required, choices: q.choices.join("\n"),
  numberMin: q.numberMin === null ? "" : String(q.numberMin), numberMax: q.numberMax === null ? "" : String(q.numberMax), numberUnit: q.numberUnit ?? "",
});

// The participant-facing answer a question asks for, in words.
export function answerDescription(q) {
  if (q.questionType === "SHORT_TEXT") return "A short written answer";
  if (q.questionType === "YES_NO_UNSURE") return `One of: ${FIXED_ANSWERS.join(", ")}`;
  if (q.questionType === "SINGLE_CHOICE") return `One of: ${q.choices.join(", ")}`;
  const unit = q.numberUnit ? ` (${q.numberUnit})` : "";
  if (q.numberMin !== null && q.numberMax !== null) return `A whole number from ${q.numberMin} to ${q.numberMax}${unit}`;
  if (q.numberMin !== null) return `A whole number of at least ${q.numberMin}${unit}`;
  if (q.numberMax !== null) return `A whole number up to ${q.numberMax}${unit}`;
  return `A whole number${unit}`;
}

const contentOf = (q) => [q.questionType, q.prompt, q.helpText ?? null, q.required, [...q.choices], q.numberMin ?? null, q.numberMax ?? null, q.numberUnit ?? null];

// The SHA-256 of exactly what a version asks, in order, bound to the version and revision. The editor's submit form and
// the reviewer's decision form carry it, so a change to anything shown makes the page stale.
export function contentDigest(version, questions) {
  const ordered = [...questions].sort((a, b) => a.position - b.position);
  return createHash("sha256").update(JSON.stringify([version.id, version.revision, ordered.map((q) => [q.questionKey, q.position, ...contentOf(q)])])).digest("hex");
}

// Whether two question lists ask exactly the same thing in the same order (versions and revisions aside).
const sameQuestions = (a, b) => JSON.stringify(a.map((q) => [q.questionKey, ...contentOf(q)])) === JSON.stringify(b.map((q) => [q.questionKey, ...contentOf(q)]));

// Each question of `questions` against the base version's: new, changed (wording, type, settings or required), moved
// (same content, new place) or unchanged; plus the base questions that were removed.
export function compareQuestions(base, questions) {
  const byKey = new Map(base.map((q, index) => [q.questionKey, { q, index }]));
  const rows = questions.map((q, index) => {
    const before = byKey.get(q.questionKey);
    if (!before) return { question: q, change: "new" };
    if (JSON.stringify(contentOf(before.q)) !== JSON.stringify(contentOf(q))) return { question: q, change: "changed", before: before.q };
    return { question: q, change: before.index === index ? "unchanged" : "moved" };
  });
  const kept = new Set(questions.map((q) => q.questionKey));
  return { rows, removed: base.filter((q) => !kept.has(q.questionKey)) };
}
export const CHANGE_LABELS = Object.freeze({ new: "New question", changed: "Changed", moved: "Moved", unchanged: "Unchanged from the published version" });

// ---- Reads -----------------------------------------------------------------------------------------------------

const QUESTION_SELECT = {
  id: true, questionKey: true, position: true, questionType: true, prompt: true, helpText: true, required: true, choices: true, numberMin: true, numberMax: true, numberUnit: true,
};
const VERSION_SELECT = {
  id: true, programLocationId: true, versionNumber: true, status: true, baseVersionId: true, revision: true, startedAt: true, lastEditedAt: true, publishedAt: true, supersededAt: true,
  startedBy: { select: { displayName: true } }, lastEditedBy: { select: { displayName: true } }, publishedBy: { select: { displayName: true } },
  baseVersion: { select: { versionNumber: true } },
};
const questionsOf = (tx, formVersionId) => tx.applicationFormQuestion.findMany({ where: { formVersionId }, orderBy: { position: "asc" }, select: QUESTION_SELECT });
const openFormOf = (tx, programLocationId) => tx.applicationFormVersion.findFirst({ where: { programLocationId, status: { in: OPEN } }, select: VERSION_SELECT });
const publishedFormOf = (tx, programLocationId) => tx.applicationFormVersion.findFirst({ where: { programLocationId, status: "PUBLISHED" }, select: VERSION_SELECT });
const latestSubmission = (tx, formVersionId) => tx.applicationFormSubmission.findFirst({
  where: { formVersionId }, orderBy: { submittedRevision: "desc" },
  select: { id: true, outcome: true, submittedRevision: true, submittedAt: true, decidedAt: true, decisionReason: true, submittedBy: { select: { displayName: true } }, decidedBy: { select: { displayName: true } } },
});
const versionView = (v) => v && {
  id: v.id, number: v.versionNumber, status: v.status, revision: v.revision, baseNumber: v.baseVersion?.versionNumber ?? null,
  startedBy: v.startedBy.displayName, startedAt: v.startedAt, lastEditedBy: v.lastEditedBy?.displayName ?? null, lastEditedAt: v.lastEditedAt,
  publishedBy: v.publishedBy?.displayName ?? null, publishedAt: v.publishedAt, supersededAt: v.supersededAt,
};
const withAnswers = (questions) => questions.map((q) => ({ ...q, typeLabel: QUESTION_TYPES[q.questionType], answer: answerDescription(q) }));

// The program-location row a form belongs to: in the program the caller is authorized for, or denied.
async function placeOf(tx, program, locationId) {
  if (!idPattern.test(locationId)) throw denied();
  const row = await tx.programLocation.findFirst({
    where: { id: locationId.toLowerCase(), programId: program.id },
    select: { id: true, participationStatus: true, applicationsEnabled: true, location: { select: { city: true, state: true } } },
  });
  if (!row) throw denied();
  return { id: row.id, city: row.location.city, state: row.location.state, participation: row.participationStatus, applications: row.applicationsEnabled };
}

// A short summary per location for the listing responsibilities page.
export async function formSummary(tx, programLocationId) {
  const [published, open] = await Promise.all([publishedFormOf(tx, programLocationId), openFormOf(tx, programLocationId)]);
  const count = published ? await tx.applicationFormQuestion.count({ where: { formVersionId: published.id } }) : 0;
  const returned = open?.status === "DRAFT" ? (await latestSubmission(tx, open.id))?.outcome === "RETURNED" : false;
  return {
    published: published && { number: published.versionNumber, publishedAt: published.publishedAt, questions: count },
    open: open && { number: open.versionNumber, status: open.status, returned },
  };
}

// Everything the editor's form page shows for one location. Reading changes nothing.
export async function formPage(tx, program, locationId) {
  const place = await placeOf(tx, program, locationId);
  const [published, open] = await Promise.all([publishedFormOf(tx, place.id), openFormOf(tx, place.id)]);
  const publishedQuestions = published ? await questionsOf(tx, published.id) : [];
  let draft = null;
  if (open) {
    const questions = await questionsOf(tx, open.id);
    const latest = await latestSubmission(tx, open.id);
    const base = open.baseVersionId ? await questionsOf(tx, open.baseVersionId) : [];
    const comparison = compareQuestions(base, questions);
    draft = {
      ...versionView(open), questions: withAnswers(questions), digest: contentDigest(open, questions),
      changes: comparison.rows.map((r) => r.change), removed: withAnswers(comparison.removed),
      unchanged: Boolean(open.baseVersionId) && sameQuestions(base, questions),
      returned: open.status === "DRAFT" && latest?.outcome === "RETURNED" ? { reason: latest.decisionReason, by: latest.decidedBy?.displayName ?? null, at: latest.decidedAt } : null,
      submitted: open.status === "IN_REVIEW" && latest ? { by: latest.submittedBy.displayName, at: latest.submittedAt } : null,
      full: questions.length >= QUESTION_LIMITS.questions,
    };
  }
  const history = await tx.applicationFormVersion.findMany({
    where: { programLocationId: place.id, status: { in: ["PUBLISHED", "SUPERSEDED"] } }, orderBy: { versionNumber: "desc" }, select: VERSION_SELECT,
  });
  return {
    location: place, researchOnly: place.participation === "RESEARCH_ONLY",
    published: published && { ...versionView(published), questions: withAnswers(publishedQuestions) },
    draft, history: history.map(versionView),
  };
}

// One question of the open draft, for its edit page.
export async function questionPage(tx, program, locationId, questionId) {
  const page = await formPage(tx, program, locationId);
  const id = idOf(questionId);
  const question = id && page.draft?.questions.find((q) => q.id === id);
  return { ...page, question: question ?? null };
}

// One version of this location's form by ID (any status), read-only. A version of another location is refused like any
// other record the caller can't open.
export async function formVersion(tx, program, locationId, versionId) {
  const place = await placeOf(tx, program, locationId);
  const id = idOf(versionId);
  if (!id) throw denied();
  const version = await tx.applicationFormVersion.findFirst({ where: { id, programLocationId: place.id }, select: VERSION_SELECT });
  if (!version) throw denied();
  const questions = await questionsOf(tx, version.id);
  return { location: place, version: { ...versionView(version), questions: withAnswers(questions) } };
}

// ---- Editing -----------------------------------------------------------------------------------------------------

// Records that the actor changed this draft's content (they can't decide it) and moves the revision on, only if it is
// still the revision the editor's page was built from.
async function touch(tx, actor, draft, now) {
  const { count } = await tx.applicationFormVersion.updateMany({
    where: { id: draft.id, status: "DRAFT", revision: draft.revision },
    data: { revision: draft.revision + 1, lastEditedById: actor.id, lastEditedAt: now },
  });
  if (count !== 1) throw changed("This form changed while it was being saved. Nothing was saved.");
  await tx.applicationFormAuthor.upsert({
    where: { formVersionId_accountId: { formVersionId: draft.id, accountId: actor.id } },
    create: { formVersionId: draft.id, accountId: actor.id, firstEditedAt: now, lastEditedAt: now },
    update: { lastEditedAt: now },
  });
}

// The open DRAFT named by the editor's form, exactly at the revision the page showed.
async function editableDraft(tx, place, { formId, revision }) {
  const open = await openFormOf(tx, place.id);
  if (!open) throw changed("This form has no open draft any more. Nothing was saved.");
  if (idOf(formId) !== open.id) throw changed("The draft this page was opened for is no longer the open draft. Nothing was saved.");
  if (open.status !== "DRAFT") throw changed("This form is in review and locked against editing. Nothing was saved.");
  if (revisionOf(revision) !== open.revision) throw changed("Someone saved this form after you opened it. Review the saved form below, then make your change again. Nothing was saved.");
  return open;
}

// Starts the one open draft: a copy of the published version's questions (same question keys), or an empty first form.
// The page says which kind it offered, so a page opened before a publication can't start the other kind.
export async function startForm(tx, actor, program, locationId, now, { base }) {
  const place = await placeOf(tx, program, locationId);
  if (place.participation === "RESEARCH_ONLY") throw changed("This is a reviewed research listing. It doesn't take applications, so it has no application form.");
  if (await openFormOf(tx, place.id)) throw changed("A draft of this form is already open. Nothing new was started.");
  const published = await publishedFormOf(tx, place.id);
  const expected = idOf(base) ?? (base === "none" ? "none" : null);
  if (expected !== (published?.id ?? "none")) throw changed("The published form changed after this page was loaded. Nothing was started.");
  const last = await tx.applicationFormVersion.findFirst({ where: { programLocationId: place.id }, orderBy: { versionNumber: "desc" }, select: { versionNumber: true } });
  const draft = await tx.applicationFormVersion.create({ data: {
    programLocationId: place.id, versionNumber: (last?.versionNumber ?? 0) + 1, status: "DRAFT", baseVersionId: published?.id ?? null, revision: 1, startedById: actor.id, startedAt: now,
  } });
  if (published) {
    const questions = await questionsOf(tx, published.id);
    if (questions.length) {
      await tx.applicationFormQuestion.createMany({ data: questions.map(({ id, ...q }) => ({ ...q, formVersionId: draft.id })) });
    }
  }
  await tx.applicationFormAuthor.create({ data: { formVersionId: draft.id, accountId: actor.id, firstEditedAt: now, lastEditedAt: now } });
  return { number: draft.versionNumber, baseNumber: published?.versionNumber ?? null, place };
}

export async function addQuestion(tx, actor, program, locationId, now, form) {
  const place = await placeOf(tx, program, locationId);
  const draft = await editableDraft(tx, place, form);
  const { values, errors } = parseQuestion(form.body);
  if (Object.keys(errors).length) throw invalid(errors);
  const count = await tx.applicationFormQuestion.count({ where: { formVersionId: draft.id } });
  if (count >= QUESTION_LIMITS.questions) throw changed(`This form already has ${QUESTION_LIMITS.questions} questions, the most it can have. Nothing was added.`);
  await tx.applicationFormQuestion.create({ data: { ...values, formVersionId: draft.id, questionKey: randomUUID(), position: count + 1 } });
  await touch(tx, actor, draft, now);
  return { number: draft.versionNumber, prompt: values.prompt, position: count + 1 };
}

async function draftQuestion(tx, draft, questionId) {
  const id = idOf(questionId);
  const question = id && await tx.applicationFormQuestion.findFirst({ where: { id, formVersionId: draft.id }, select: QUESTION_SELECT });
  if (!question) throw changed("That question is no longer on this draft. Nothing was saved.");
  return question;
}

export async function saveQuestion(tx, actor, program, locationId, now, form) {
  const place = await placeOf(tx, program, locationId);
  const draft = await editableDraft(tx, place, form);
  const question = await draftQuestion(tx, draft, form.questionId);
  const { values, errors } = parseQuestion(form.body);
  if (Object.keys(errors).length) throw invalid(errors);
  if (JSON.stringify(contentOf({ ...question })) === JSON.stringify(contentOf(values))) return { unchanged: true, prompt: question.prompt, position: question.position };
  await tx.applicationFormQuestion.update({ where: { id: question.id }, data: values });
  await touch(tx, actor, draft, now);
  return { unchanged: false, prompt: values.prompt, position: question.position };
}

export async function removeQuestion(tx, actor, program, locationId, now, form) {
  const place = await placeOf(tx, program, locationId);
  const draft = await editableDraft(tx, place, form);
  const question = await draftQuestion(tx, draft, form.questionId);
  await tx.applicationFormQuestion.delete({ where: { id: question.id } });
  // Close the gap in order, lowest first, so each position is free when it is taken.
  const later = await tx.applicationFormQuestion.findMany({ where: { formVersionId: draft.id, position: { gt: question.position } }, orderBy: { position: "asc" }, select: { id: true, position: true } });
  for (const row of later) await tx.applicationFormQuestion.update({ where: { id: row.id }, data: { position: row.position - 1 } });
  await touch(tx, actor, draft, now);
  return { prompt: question.prompt };
}

export async function moveQuestion(tx, actor, program, locationId, now, form) {
  const place = await placeOf(tx, program, locationId);
  const draft = await editableDraft(tx, place, form);
  const question = await draftQuestion(tx, draft, form.questionId);
  const up = form.direction === "up";
  if (!up && form.direction !== "down") throw denied();
  const neighbour = await tx.applicationFormQuestion.findFirst({ where: { formVersionId: draft.id, position: question.position + (up ? -1 : 1) }, select: { id: true, position: true } });
  if (!neighbour) throw changed(`That question is already ${up ? "first" : "last"}. Nothing was moved.`);
  // Swap through a free position so the one-question-per-position rule holds at every step.
  const free = (await tx.applicationFormQuestion.count({ where: { formVersionId: draft.id } })) + 1;
  await tx.applicationFormQuestion.update({ where: { id: question.id }, data: { position: free } });
  await tx.applicationFormQuestion.update({ where: { id: neighbour.id }, data: { position: question.position } });
  await tx.applicationFormQuestion.update({ where: { id: question.id }, data: { position: neighbour.position } });
  await touch(tx, actor, draft, now);
  return { prompt: question.prompt, position: neighbour.position };
}

// Submits the exact draft the editor was shown (ID, revision and the digest of its questions) for review, with the
// editor's attestation. A draft with no questions, or one that asks exactly what the published version asks, can't go.
export async function submitForm(tx, actor, program, locationId, now, form) {
  const place = await placeOf(tx, program, locationId);
  const draft = await editableDraft(tx, place, form);
  const questions = await questionsOf(tx, draft.id);
  if (!questions.length) throw changed("Add at least one question before submitting this form. Nothing was submitted.");
  if (draft.baseVersionId && sameQuestions(await questionsOf(tx, draft.baseVersionId), questions)) {
    throw changed("This draft asks exactly what the published version asks, so there is nothing to review. Nothing was submitted.");
  }
  const digest = contentDigest(draft, questions);
  if (form.digest !== digest) throw changed("The questions shown to you are not the ones saved now. Read the form below again, then submit it. Nothing was submitted.");
  if (form.body?.attest !== "yes") {
    throw invalid({ attest: "Confirm that these questions are accurate, needed for this program's housing decision, and not sensitive." });
  }
  const { count } = await tx.applicationFormVersion.updateMany({ where: { id: draft.id, status: "DRAFT", revision: draft.revision }, data: { status: "IN_REVIEW" } });
  if (count !== 1) throw changed("This form changed while it was being submitted. Nothing was submitted.");
  await tx.applicationFormSubmission.create({ data: {
    formVersionId: draft.id, submittedRevision: draft.revision, submittedById: actor.id, submittedAt: now, contentDigest: digest, attestationConfirmed: true,
  } });
  return { number: draft.versionNumber, questions: questions.length };
}

// ---- Review ------------------------------------------------------------------------------------------------------

const PLACE_SELECT = {
  id: true, participationStatus: true, applicationsEnabled: true, location: { select: { city: true, state: true } },
  program: { select: { id: true, name: true, organization: { select: { legalName: true, publicName: true } } } },
};
const placeView = (p) => ({
  program: p.program.name, organization: p.program.organization.publicName ?? p.program.organization.legalName, city: p.location.city, state: p.location.state,
  applications: p.applicationsEnabled, participation: p.participationStatus,
});

export async function reviewQueue(tx) {
  const select = {
    id: true, outcome: true, submittedAt: true, decidedAt: true, decisionReason: true, submittedBy: { select: { displayName: true } }, decidedBy: { select: { displayName: true } },
    formVersion: { select: { id: true, versionNumber: true, baseVersionId: true, programLocation: { select: PLACE_SELECT }, _count: { select: { questions: true } } } },
  };
  const row = (s) => ({
    versionId: s.formVersion.id, number: s.formVersion.versionNumber, first: !s.formVersion.baseVersionId, questions: s.formVersion._count.questions, ...placeView(s.formVersion.programLocation),
    submittedBy: s.submittedBy.displayName, submittedAt: s.submittedAt, outcome: s.outcome, decidedBy: s.decidedBy?.displayName ?? null, decidedAt: s.decidedAt, reason: s.decisionReason,
  });
  const pending = await tx.applicationFormSubmission.findMany({ where: { outcome: "PENDING" }, orderBy: [{ submittedAt: "asc" }, { id: "asc" }], select });
  const decided = await tx.applicationFormSubmission.findMany({ where: { outcome: { not: "PENDING" } }, orderBy: [{ decidedAt: "desc" }, { id: "desc" }], take: 10, select });
  return { pending: pending.map(row), decided: decided.map(row) };
}

async function loadCase(tx, versionId) {
  const id = idOf(versionId);
  if (!id) throw denied();
  const version = await tx.applicationFormVersion.findUnique({ where: { id }, select: { ...VERSION_SELECT, programLocation: { select: PLACE_SELECT } } });
  if (!version) throw denied();
  const submissions = await tx.applicationFormSubmission.findMany({
    where: { formVersionId: version.id }, orderBy: { submittedRevision: "desc" },
    select: {
      id: true, outcome: true, submittedRevision: true, submittedById: true, submittedAt: true, contentDigest: true, decidedAt: true, decisionReason: true, confirmedChecks: true,
      submittedBy: { select: { displayName: true } }, decidedBy: { select: { displayName: true } },
    },
  });
  // A version nobody has submitted is an editor's unfinished work: reviewers don't read it.
  if (!submissions.length) throw denied();
  const authors = await tx.applicationFormAuthor.findMany({ where: { formVersionId: version.id }, orderBy: { firstEditedAt: "asc" }, select: { accountId: true, account: { select: { displayName: true } } } });
  const pending = version.status === "IN_REVIEW" ? submissions.find((s) => s.outcome === "PENDING" && s.submittedRevision === version.revision) ?? null : null;
  return { version, submissions, authors, pending };
}

const OWN_SUBMISSION = "You submitted this form, so another designated reviewer must decide it. An author cannot approve their own form.";
const OWN_AUTHOR = "You worked on this form version (you started it or changed its questions), so another designated reviewer must decide it. An author cannot approve their own form.";
const ownReason = (actor, pending, authors) => (pending?.submittedById === actor.id ? OWN_SUBMISSION : authors.some((a) => a.accountId === actor.id) ? OWN_AUTHOR : null);

// The reviewer's page: the exact questions of the version (as a participant would be asked them), what changed from the
// published version it replaces, who authored and submitted it, and its decision history. Reading changes nothing.
export async function reviewDetail(tx, actor, versionId) {
  const { version, submissions, authors, pending } = await loadCase(tx, versionId);
  const questions = await questionsOf(tx, version.id);
  const base = version.baseVersionId ? await questionsOf(tx, version.baseVersionId) : [];
  const comparison = compareQuestions(base, questions);
  // Only a version waiting for review has a decision someone else must make.
  const own = pending ? ownReason(actor, pending, authors) : null;
  return {
    version: versionView(version), place: placeView(version.programLocation), first: !version.baseVersionId,
    questions: withAnswers(questions).map((q, i) => ({ ...q, change: version.baseVersionId ? comparison.rows[i].change : "new", before: comparison.rows[i].before ? withAnswers([comparison.rows[i].before])[0] : null })),
    removed: withAnswers(comparison.removed),
    digest: contentDigest(version, questions),
    authors: authors.map((a) => a.account.displayName),
    pending: pending && { id: pending.id, revision: pending.submittedRevision, submittedBy: pending.submittedBy.displayName, submittedAt: pending.submittedAt },
    own, canDecide: Boolean(pending) && !own,
    history: submissions.map((s) => ({
      outcome: s.outcome, revision: s.submittedRevision, submittedBy: s.submittedBy.displayName, submittedAt: s.submittedAt, decidedBy: s.decidedBy?.displayName ?? null, decidedAt: s.decidedAt, reason: s.decisionReason,
    })),
  };
}

// The pending submission a decision form names, refused when anything has moved on: a decided or different submission,
// another revision, changed questions, or a reviewer who submitted or authored the version.
async function pendingFor(tx, actor, { versionId, submissionId, revision, digest }) {
  const { version, submissions, authors, pending } = await loadCase(tx, versionId);
  if (!pending) {
    throw changed(version.status === "DRAFT"
      ? "This form is no longer waiting for review: it was returned to its editors. Nothing was decided."
      : "This form is no longer waiting for review. It was already decided. Nothing was decided again.");
  }
  if (idOf(submissionId) !== pending.id || revisionOf(revision) !== pending.submittedRevision) {
    throw changed("This form was submitted again after your page was loaded. Open it again to see what is waiting for review. Nothing was decided.");
  }
  const questions = await questionsOf(tx, version.id);
  const current = contentDigest(version, questions);
  if (typeof digest !== "string" || !digestPattern.test(digest) || digest !== pending.contentDigest || current !== pending.contentDigest) {
    throw changed("The questions shown to you are not exactly the version that was submitted. Read the form on this page again. Nothing was decided.");
  }
  const own = ownReason(actor, pending, authors);
  if (own) throw changed(own);
  return { version, pending, questions, submissions };
}

export async function returnForm(tx, actor, now, form) {
  const { version, pending } = await pendingFor(tx, actor, form);
  const reason = reasonText(form.reason);
  if (!reason) throw invalid({ reason: "Enter a reason of up to 500 characters on one line, so the editors know what to change." });
  const returned = await tx.applicationFormVersion.updateMany({ where: { id: version.id, status: "IN_REVIEW", revision: pending.submittedRevision }, data: { status: "DRAFT", revision: pending.submittedRevision + 1 } });
  if (returned.count !== 1) throw changed("This form changed while it was being decided. Nothing was decided.");
  const decided = await tx.applicationFormSubmission.updateMany({ where: { id: pending.id, outcome: "PENDING" }, data: { outcome: "RETURNED", decidedById: actor.id, decidedAt: now, decisionReason: reason } });
  if (decided.count !== 1) throw changed("This form changed while it was being decided. Nothing was decided.");
  return { number: version.versionNumber, program: version.programLocation.program.name };
}

// Publishes exactly the submitted questions after the reviewer confirms each check. The version it replaces becomes
// SUPERSEDED in the same transaction and stays readable by ID; nothing else changes, including the application setting.
export async function publishForm(tx, actor, now, form) {
  const { version, pending } = await pendingFor(tx, actor, form);
  const errors = {};
  for (const key of CHECK_KEYS) if (form.body?.[`check_${key}`] !== "yes") errors[key] = MISSING_CHECK[key];
  if (Object.keys(errors).length) throw invalid(errors);
  const published = await publishedFormOf(tx, version.programLocationId);
  if ((published?.id ?? null) !== (version.baseVersionId ?? null)) {
    throw changed("The published form changed after this version was started, so it can't replace it. Return it with a reason. Nothing was published.");
  }
  if (published) {
    const superseded = await tx.applicationFormVersion.updateMany({ where: { id: published.id, status: "PUBLISHED" }, data: { status: "SUPERSEDED", supersededAt: now } });
    if (superseded.count !== 1) throw changed("The published form changed while this was being decided. Nothing was published.");
  }
  const live = await tx.applicationFormVersion.updateMany({
    where: { id: version.id, status: "IN_REVIEW", revision: pending.submittedRevision }, data: { status: "PUBLISHED", publishedById: actor.id, publishedAt: now },
  });
  if (live.count !== 1) throw changed("This form changed while it was being decided. Nothing was published.");
  const decided = await tx.applicationFormSubmission.updateMany({
    where: { id: pending.id, outcome: "PENDING" },
    data: { outcome: "PUBLISHED", decidedById: actor.id, decidedAt: now, reviewedDigest: pending.contentDigest, confirmedChecks: [...CHECK_KEYS] },
  });
  if (decided.count !== 1) throw changed("This form changed while it was being decided. Nothing was published.");
  return { number: version.versionNumber, previous: published?.versionNumber ?? null, program: version.programLocation.program.name };
}
