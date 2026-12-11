// Answers to a published application form's questions (PRD section 11 "Application experience"). Pure rules shared by
// the participant's draft pages and the store: how a posted answer is read and checked against its exact question,
// what a saved draft still needs, and whether two sets of answers are the same.
//
// A blank answer is simply not answered yet: a draft can be saved with required questions blank, and the page lists
// them. An answer that is filled in but doesn't fit its question (a number outside its bounds, a choice that isn't
// listed, text that is too long or has hidden characters) is an error, and nothing is saved until it is fixed. The
// database checks the same rules again (participant_application_answers_guard).
import { FIXED_ANSWERS } from "../provider/application-forms.js";

export const ANSWER_LIMITS = Object.freeze({ text: 300, numberMax: 1_000_000 });
// Control characters (including line breaks) and bidirectional overrides, as for form prompts.
const UNSAFE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;

// The form field that carries one question's answer, and the element ID its label and error link point at.
export const answerField = (question) => `q_${question.id}`;
export const answerAnchor = (question) => `q-${question.id}`;

// A stored answer row as the value it represents: text, or a whole number.
const storedValue = (row) => (row.answerNumber ?? null) !== null ? row.answerNumber : row.answerText;

// Saved answers keyed by question ID, from answer rows.
export function answerMap(rows) {
  return new Map(rows.map((row) => [row.questionId, storedValue(row)]));
}

// The answer as the participant reads it back (a number with its unit).
export function answerText(question, value) {
  if (value === undefined || value === null) return null;
  if (question.questionType === "NUMBER") return `${value.toLocaleString("en-US")}${question.numberUnit ? ` ${question.numberUnit}` : ""}`;
  return String(value);
}

// The saved answers as form values (strings), for showing the form again.
export function formValues(questions, saved) {
  const values = {};
  for (const q of questions) {
    const value = saved.get(q.id);
    values[q.id] = value === undefined || value === null ? "" : String(value);
  }
  return values;
}

function bounds(q) {
  return { min: q.numberMin ?? 0, max: q.numberMax ?? ANSWER_LIMITS.numberMax };
}

// Reads every question's answer from a posted form. Returns `values` (what to show again, as typed), `answers` (a Map of
// question ID to the value to store, without blank answers) and `errors` ([{ field, message }], field = the element ID),
// in question order. Fields for questions this version doesn't have are ignored.
export function readAnswers(questions, body) {
  const values = {};
  const answers = new Map();
  const errors = [];
  questions.forEach((q, index) => {
    const raw = body?.[answerField(q)];
    const number = index + 1;
    const fail = (message) => errors.push({ field: answerAnchor(q), message: `Question ${number}: ${message}` });
    if (raw !== undefined && typeof raw !== "string") {
      values[q.id] = "";
      fail("Enter a single answer.");
      return;
    }
    const typed = (raw ?? "").replace(/\r\n?/g, "\n");
    values[q.id] = typed.slice(0, 2 * ANSWER_LIMITS.text);
    const trimmed = typed.trim();
    if (trimmed === "") return;
    if (q.questionType === "SHORT_TEXT") {
      const length = [...trimmed].length;
      if (length > ANSWER_LIMITS.text) fail(`Shorten your answer to ${ANSWER_LIMITS.text} characters or fewer. It has ${length} characters now.`);
      else if (UNSAFE.test(trimmed)) fail("Your answer has line breaks or hidden formatting characters that can't be saved. Retype it on one line.");
      else answers.set(q.id, trimmed);
    } else if (q.questionType === "SINGLE_CHOICE") {
      if (q.choices.includes(typed)) answers.set(q.id, typed);
      else fail("Choose one of the listed answers.");
    } else if (q.questionType === "YES_NO_UNSURE") {
      if (FIXED_ANSWERS.includes(typed)) answers.set(q.id, typed);
      else fail(`Choose ${FIXED_ANSWERS.join(", ").replace(/, ([^,]+)$/, " or $1")}.`);
    } else if (q.questionType === "NUMBER") {
      const { min, max } = bounds(q);
      const range = `from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}`;
      if (!/^\d{1,7}$/.test(trimmed)) fail(`Enter a whole number ${range}, using digits only.`);
      else if (Number(trimmed) < min || Number(trimmed) > max) fail(`Enter a whole number ${range}.`);
      else answers.set(q.id, Number(trimmed));
    }
  });
  return { values, answers, errors };
}

// Whether two answer maps hold exactly the same answers.
export function sameAnswers(a, b) {
  if (a.size !== b.size) return false;
  for (const [id, value] of a) if (b.get(id) !== value) return false;
  return true;
}

// The required questions a set of saved answers leaves blank, in order, with their number.
export function missingRequired(questions, saved) {
  const missing = [];
  questions.forEach((q, index) => {
    if (q.required && (saved.get(q.id) ?? null) === null) missing.push({ number: index + 1, question: q });
  });
  return missing;
}

// A short, factual summary of a saved draft's answers: no completion percentage (PRD section 11).
export function progressSummary(questions, saved) {
  const missing = missingRequired(questions, saved).length;
  const answered = questions.filter((q) => (saved.get(q.id) ?? null) !== null).length;
  const required = missing === 0 ? "Every required question has an answer." : `${missing} required ${missing === 1 ? "answer" : "answers"} still needed.`;
  return { missing, answered, total: questions.length, text: `${required} ${answered} of ${questions.length} ${questions.length === 1 ? "question" : "questions"} answered.` };
}
